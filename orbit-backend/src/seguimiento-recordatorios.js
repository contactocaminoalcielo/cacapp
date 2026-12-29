// LÍNEA DE TIEMPO de los recordatorios para la familia (migr. 268).
//
// Página pública /#/recordatorios/CODIGO + un WhatsApp en cada etapa. Qué etapa
// es cada una, la regla del 70 % y los textos viven en
// seguimiento-recordatorios-reglas.js (puro, con pruebas).
//
// El estado cambia desde el navegador (Producción, Tablero, app del mensajero) y
// el backend no se entera: un job cada 5 minutos LEE el estado real, sella la hora
// de cada etapa y avisa. La página hace la misma lectura al abrirse, así que
// nunca muestra algo más viejo que la base.
//
// Garantías:
//   · Una etapa = una fila de `seguimiento_avisos` (UNIQUE) reclamada ANTES de ir
//     a Meta. Si el estado se devuelve y vuelve, la fila ya está: no se repite.
//   · Lo que queda a medias pasa a ERROR y solo lo repite una persona. Se
//     reintenta solo únicamente lo que Meta CONTESTÓ que rechazaba.
//   · El primer aviso REEMPLAZA al aviso de plazo de siempre; si el seguimiento
//     no aplica o está apagado, sale el de siempre (imagenes.js).
import sharp from 'sharp'
import { pool, log } from './db.js'
import { enviarPlantillaGenerica } from './whatsapp.js'
import { LINEA_WA_ID, LINEA_WA_NUMERO } from './linea-wa.js'
import {
  CONFIG_DEFAULTS, ETAPAS, reglas, plantillaDe, llevaSeguimiento, soloPlanta, etapasCumplidas, etapaActual,
  decidirAviso, variablesDe, mensajeDe, nombreMascota, vistaPublica, diaBogota,
} from './seguimiento-recordatorios-reglas.js'

const MOD = 'SEGUIMIENTO_RECORDATORIOS'
const TAG = '[seguimiento]'
const CODIGO = /^[0-9a-f]{32}$/
const INTERRUMPIDO = 'Envío interrumpido: revisa en la bandeja si le llegó antes de repetirlo'

export async function cargarConfigSeguimiento() {
  const cfg = { ...CONFIG_DEFAULTS }
  const { rows } = await pool.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = $1`, [MOD])
  rows.forEach(r => { cfg[r.clave] = r.valor })
  return cfg
}

/** Todo lo que hace falta de cada servicio, en UNA consulta. Se le agrega el WHERE. */
const LECTURA = `
  SELECT s.id AS servicio_id, s.recordatorios_anticipados, p.tipo_proceso,
         -- Compostaje con los recordatorios ya entregados y la planta pendiente
         -- (migr. 271): esta página es la de los recordatorios, y esos ya llegaron.
         CASE WHEN x.parcial THEN 'ENTREGADO' ELSE s.estado END AS estado, x.parcial,
         m.nombre AS mascota, c.whatsapp,
         TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario,
         e.estado AS entrega_estado, e.tomada_en, e.aceptada_en,
         (e.aceptada_en < now() - interval '3 hours') AS ruta_vieja,
         (s.fecha_entrega_real < public.fn_hoy_bogota() - 2) AS entrega_vieja,
         s.fecha_listo,
         -- Sin hora registrada se usa el mediodía, pero nunca antes de haber salido.
         LEAST(now(), GREATEST((COALESCE(e.fecha_realizada + COALESCE(e.hora_realizada, time '12:00'),
                                s.fecha_entrega_real + time '12:00') AT TIME ZONE 'America/Bogota'),
                                e.tomada_en, e.aceptada_en)) AS entregado_real,
         sg.codigo, sg.plazo, sg.recibidas_en, sg.diseno_en, sg.casi_listos_en, sg.listos_en,
         sg.con_mensajero_en, sg.en_ruta_en, sg.entregados_en,
         (SELECT COALESCE(json_agg(json_build_object('estado', sr.estado, 'origen', sr.origen,
                   'categoria', r.categoria, 'recolecta_tecnico', COALESCE(r.recolecta_tecnico, false),
                  'requiere_imagen', COALESCE(r.requiere_imagen, false), 'planta', r.nombre ILIKE 'planta compostaje%')), '[]'::json)
            FROM public.servicio_recordatorios sr
            JOIN public.recordatorios r ON r.id = sr.recordatorio_id
           WHERE sr.servicio_id = s.id) AS items,
         (SELECT COALESCE(json_agg(json_build_object('etapa', a.etapa, 'estado', a.estado,
                   -- Meta contestó que lo rechazaba: no salió nada, se puede repetir.
                   'reintentable', a.estado = 'ERROR' AND a.intentos < 3
                     AND a.error LIKE 'Meta %' AND a.error NOT LIKE '%No se pudo contactar%'
                     AND a.error !~ 'Error 5[0-9][0-9]'
                     AND a.updated_at < now() - interval '1 hour')), '[]'::json)
            FROM public.seguimiento_avisos a WHERE a.servicio_id = s.id) AS avisos,
         (SELECT (extract(epoch FROM now() - max(a.fecha_envio)) / 60)::float8
            FROM public.seguimiento_avisos a WHERE a.servicio_id = s.id AND a.estado = 'ENVIADO') AS minutos
    FROM public.servicios s
    JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
    LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
    LEFT JOIN public.planes p   ON p.id = s.plan_id
   CROSS JOIN LATERAL (SELECT s.entrega_parcial_en IS NOT NULL
                          AND s.estado NOT IN ('ENTREGADO', 'CANCELADO') AS parcial) x
    -- Puede haber dos entregas (migr. 271): una sola fila por servicio.
    LEFT JOIN LATERAL (SELECT * FROM public.entregas en WHERE en.servicio_id = s.id
                        ORDER BY (x.parcial AND en.es_parcial) DESC, en.created_at DESC LIMIT 1) e ON true
    LEFT JOIN public.seguimiento_recordatorios sg ON sg.servicio_id = s.id`

// Espejo de `soloPlanta` (reglas) en SQL, para el servicio `s` con su plan `p`.
const PIEZAS_DE_S = `FROM public.servicio_recordatorios sr JOIN public.recordatorios r ON r.id = sr.recordatorio_id
  WHERE sr.servicio_id = s.id AND sr.origen <> 'REMOVIDO' AND sr.estado <> 'NA'
    AND r.recolecta_tecnico IS NOT TRUE AND r.categoria IN ('fisico', 'digital')`
const SOLO_PLANTA = `(p.tipo_proceso = 'COMPOSTAJE_INDIVIDUAL'
  AND EXISTS (SELECT 1 ${PIEZAS_DE_S} AND r.nombre ILIKE 'planta compostaje%')
  AND NOT EXISTS (SELECT 1 ${PIEZAS_DE_S} AND r.requiere_imagen))`
const MOTIVO_PLANTA = 'Solo recibe la planta: no envía fotografías'

/**
 * Entró por su planta y después agregó algo con fotos: se borra su línea de tiempo
 * (nadie tiene ese enlace: solo si no se le ha avisado nada) para que entre de nuevo
 * cuando lleguen las fotos, con su confirmación y su plazo.
 */
const soltarPlantas = (servicioId = null) => pool.query(
  `DELETE FROM public.seguimiento_recordatorios g
    USING public.servicios s LEFT JOIN public.planes p ON p.id = s.plan_id
    WHERE s.id = g.servicio_id AND ($1::uuid IS NULL OR s.id = $1::uuid)
      AND EXISTS (SELECT 1 FROM public.seguimiento_avisos a WHERE a.servicio_id = s.id AND a.etapa = 1 AND a.motivo = $2)
      AND NOT EXISTS (SELECT 1 FROM public.seguimiento_avisos a WHERE a.servicio_id = s.id AND a.estado <> 'OMITIDO')
      AND NOT ${SOLO_PLANTA}`, [servicioId, MOTIVO_PLANTA])

const leer = async (donde, params) => (await pool.query(`${LECTURA} ${donde}`, params)).rows

/**
 * Sella la hora de las etapas que se acaban de cumplir y borra la de las que
 * dejaron de cumplirse (un ítem que volvió a pendiente, una entrega devuelta).
 * Devuelve { cumplidas, fechas }.
 */
async function sincronizar(d, r) {
  const cumplidas = etapasCumplidas(d, r)
  const ahora = new Date()
  // `fecha_listo` puede ser de una vuelta anterior: solo vale si es de este pedido.
  const listo = d.fecha_listo && d.recibidas_en && d.fecha_listo >= d.recibidas_en ? d.fecha_listo : null
  const real = { 4: listo, 5: d.tomada_en, 6: d.aceptada_en, 7: d.entregado_real }
  const fechas = {}
  const cambios = {}
  for (const e of ETAPAS) {
    const guardada = d[e.columna]
    if (e.n === 1 || (cumplidas[e.n] && guardada)) { fechas[e.n] = guardada; continue }
    if (cumplidas[e.n]) cambios[e.columna] = fechas[e.n] = real[e.n] || ahora
    else if (guardada) cambios[e.columna] = null
  }
  // Las horas vienen de fuentes distintas: ninguna etapa puede quedar después de
  // la siguiente («Listos 3:05, con el mensajero 3:02»).
  let tope = null
  for (const e of [...ETAPAS].reverse()) {
    if (!fechas[e.n]) continue
    if (tope && fechas[e.n] > tope) {
      fechas[e.n] = tope
      if (cambios[e.columna]) cambios[e.columna] = tope
    }
    tope = fechas[e.n]
  }
  const cols = Object.keys(cambios)   // salen de ETAPAS, nunca de la petición
  if (cols.length && d.codigo) {
    await pool.query(
      `UPDATE public.seguimiento_recordatorios
          SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now()
        WHERE servicio_id = $1`, [d.servicio_id, ...cols.map(c => cambios[c])])
  }
  return { cumplidas, fechas }
}

async function omitir(servicioId, etapas, motivo) {
  if (!etapas.length) return
  await pool.query(
    `INSERT INTO public.seguimiento_avisos (servicio_id, etapa, estado, motivo)
     SELECT $1, n, 'OMITIDO', $3 FROM unnest($2::int[]) n
     ON CONFLICT (servicio_id, etapa) DO NOTHING`, [servicioId, etapas, motivo])
}

/** Manda UN aviso. Reclama la fila antes de la red; nunca marca ENVIADO lo que no salió. */
async function enviar(d, n, cfg, personalId = null) {
  const planta = soloPlanta(d)
  const plantilla = plantillaDe(cfg, n, planta)
  if (!plantilla) return { enviado: false, motivo: 'sin_plantilla' }
  const destino = validoWa(d.whatsapp)
  if (!destino) {
    await omitir(d.servicio_id, [n], 'Sin WhatsApp válido')
    return { enviado: false, motivo: 'sin_whatsapp' }
  }
  const { rows: [k] } = await pool.query(
    `INSERT INTO public.seguimiento_avisos (servicio_id, etapa, estado)
     VALUES ($1, $2, 'ENVIANDO')
     ON CONFLICT (servicio_id, etapa) DO UPDATE SET estado = 'ENVIANDO', updated_at = now()
      WHERE public.seguimiento_avisos.estado = 'ERROR'
     RETURNING id`, [d.servicio_id, n])
  if (!k) return { enviado: false, motivo: 'ya_enviado' }

  const datos = { mascota: nombreMascota(d.mascota), plazo: d.plazo, planta }
  const mensaje = mensajeDe(n, datos)
  let res
  try {
    res = await enviarPlantillaGenerica({
      telefono: destino, nombre: d.propietario || '',
      plantillaNombre: plantilla.nombre, idioma: plantilla.idioma, category: plantilla.categoria,
      mensaje, bodyParams: variablesDe(n, datos),
      buttonParams: [d.codigo],
      fromNumberId: LINEA_WA_ID,
      // NULL desde el job: con un id puesto el agente se calla 10 minutos, y la
      // familia puede contestar a este mensaje con preguntas.
      personalId: uuidOrNull(personalId),
    })
  } catch (e) {
    await pool.query(
      `UPDATE public.seguimiento_avisos
          SET estado = 'ERROR', error = $2, mensaje = $3, whatsapp_destino = $4,
              intentos = intentos + 1, updated_at = now()
        WHERE id = $1`, [k.id, String(e.message || '').slice(0, 500), mensaje, destino])
    log(TAG, 'ERROR enviando', d.servicio_id, 'etapa', n, e.message)
    return { enviado: false, motivo: 'error_envio', error: e.message }
  }
  // 🔒 Ya salió. Va fuera del try: si esta anotación falla, la fila queda en
  // ENVIANDO y termina «interrumpida», jamás reenviada sola.
  await pool.query(
    `UPDATE public.seguimiento_avisos
        SET estado = 'ENVIADO', fecha_envio = now(), mensaje_id = $2, mensaje = $3,
            whatsapp_destino = $4, linea_wa = $5, enviado_por = $6,
            error = NULL, intentos = intentos + 1, updated_at = now()
      WHERE id = $1`,
    [k.id, res?.messageId || null, mensaje, destino, LINEA_WA_NUMERO, uuidOrNull(personalId)])
  return { enviado: true, mensaje_id: res?.messageId || null }
}

/** Sincroniza un servicio y, si toca y es hora, manda su aviso. */
async function procesar(d, cfg, r, { enHorario }) {
  if (d.estado === 'CANCELADO') return { motivo: 'cancelado' }
  const { cumplidas } = await sincronizar(d, r)
  // El último aviso dice «con esto finaliza tu pedido»: espera a la planta.
  if (d.parcial) return { motivo: 'entrega_parcial' }
  if (!enHorario) return { motivo: 'fuera_de_horario' }
  const actual = etapaActual(cumplidas)
  const vencida = (actual === 6 && d.ruta_vieja === true) || (actual === 7 && d.entrega_vieja === true)
  const x = decidirAviso({ actual, avisos: d.avisos, minutos: d.minutos, espacio: r.espacio, vencida })
  if (!x.enviar) {
    await omitir(d.servicio_id, x.omitir, 'La etapa ya había pasado cuando se iba a avisar')
    return { motivo: 'nada' }
  }
  const e = await enviar(d, x.enviar, cfg)
  // Primero el envío: si falta la plantilla no se descarta nada, espera completo.
  if (e.motivo !== 'sin_plantilla') {
    await omitir(d.servicio_id, x.omitir, `Salió el aviso de la etapa ${x.enviar}, más reciente`)
  }
  return e
}

async function dentroDeHorario(r) {
  const { rows: [h] } = await pool.query(
    `SELECT extract(hour FROM now() AT TIME ZONE 'America/Bogota')::int AS hora`)
  return h.hora >= r.desde && h.hora < r.hasta
}

/**
 * La familia terminó el portal de fotos: abre su línea de tiempo y manda el primer
 * aviso (si es de noche, el job lo manda en la mañana).
 * Devuelve false si el seguimiento no aplica → quien llama manda el aviso de plazo
 * de siempre. true = el seguimiento se hace cargo, y el otro NO debe salir.
 */
export async function iniciarSeguimiento({ servicioId, plazo = null }) {
  const cfg = await cargarConfigSeguimiento()
  const r = reglas(cfg)
  if (!r.activo || !plantillaDe(cfg, 1)) return false
  const [previo] = await leer('WHERE s.id = $1', [servicioId])
  if (!previo || previo.estado === 'CANCELADO' || !llevaSeguimiento(previo.items) || !validoWa(previo.whatsapp)) return false
  // Solo la planta: no hubo fotos que confirmar. El job le abre su línea de tiempo.
  if (soloPlanta(previo)) return false
  // Sin plazo solo hay una frase cierta: la del compostaje que recibe al final.
  if (!plazo && previo.tipo_proceso !== 'COMPOSTAJE_INDIVIDUAL') return false
  await soltarPlantas(servicioId)

  await pool.query(
    `INSERT INTO public.seguimiento_recordatorios (servicio_id, plazo) VALUES ($1, $2)
     ON CONFLICT (servicio_id) DO UPDATE SET plazo = COALESCE(EXCLUDED.plazo, public.seguimiento_recordatorios.plazo)`,
    [servicioId, plazo])
  // Desde aquí el seguimiento ya es el dueño: si algo falla, el job lo retoma.
  try {
    const [d] = await leer('WHERE s.id = $1', [servicioId])
    await procesar(d, cfg, r, { enHorario: await dentroDeHorario(r) })
  } catch (e) { log(TAG, 'el primer aviso queda para el job', servicioId, e.message) }
  return true
}

/**
 * El job (cada 5 min). `dryRun`: no escribe ni envía; dice en qué etapa van los
 * servicios con fotos de los últimos 15 días y qué mensaje les correspondería —
 * corre aunque esté apagado, para revisar antes de encender.
 */
let corriendo = false
export async function jobSeguimientoRecordatorios({ dryRun = false } = {}) {
  if (corriendo) return { ocupado: true }
  corriendo = true
  try {
    const cfg = await cargarConfigSeguimiento()
    const r = reglas(cfg)
    if (dryRun) return await ensayo(cfg, r)
    if (!r.activo) return { activo: false }
    if (!r.arranque) { log(TAG, 'SIN arranque_desde — no envía'); return { activo: true, motivo: 'sin_arranque_desde' } }

    // Lo que quedó a medias en una corrida que se cayó: no se sabe si salió.
    const { rowCount: interrumpidos } = await pool.query(
      `UPDATE public.seguimiento_avisos SET estado = 'ERROR', error = $1, updated_at = now()
        WHERE estado = 'ENVIANDO' AND updated_at < now() - interval '30 minutes'`, [INTERRUMPIDO])

    // Los que solo reciben la planta no envían fotos: entran apenas empieza su
    // compostaje. Los que ya estaban listos no, para no avisarles tarde.
    await soltarPlantas()
    await pool.query(
      `WITH nuevos AS (
         INSERT INTO public.seguimiento_recordatorios (servicio_id)
         SELECT s.id FROM public.servicios s JOIN public.planes p ON p.id = s.plan_id
          WHERE s.estado IN ('EN_CUARTO_FRIO', 'EN_PROCESO', 'EN_PRODUCCION')
            AND s.updated_at < now() - interval '10 minutes'
            AND ${SOLO_PLANTA}
         ON CONFLICT (servicio_id) DO NOTHING
         RETURNING servicio_id)
       INSERT INTO public.seguimiento_avisos (servicio_id, etapa, estado, motivo)
       SELECT servicio_id, 1, 'OMITIDO', $1 FROM nuevos`, [MOTIVO_PLANTA])

    // Fotos que no entraron por el portal (las cargó el equipo) o servicios que
    // ganaron un físico después. Su etapa 1 queda OMITIDA: no se le confirma a la
    // familia un envío que no hizo, ni se repite el aviso de plazo. Los 10 minutos
    // son para no adelantarse a `iniciarSeguimiento`.
    await pool.query(
      `WITH nuevos AS (
         INSERT INTO public.seguimiento_recordatorios (servicio_id, recibidas_en)
         SELECT s.id, LEAST(now(), (s.fecha_imagenes_recibidas + time '12:00') AT TIME ZONE 'America/Bogota')
           FROM public.servicios s
          WHERE s.fecha_imagenes_recibidas > $1::date
            AND s.fecha_imagenes_recibidas > public.fn_hoy_bogota() - 60
            AND s.estado NOT IN ('ENTREGADO', 'CANCELADO')
            AND s.updated_at < now() - interval '10 minutes'
            AND EXISTS (SELECT 1 FROM public.servicio_recordatorios sr
                          JOIN public.recordatorios r ON r.id = sr.recordatorio_id
                         WHERE sr.servicio_id = s.id AND r.categoria = 'fisico'
                           AND r.recolecta_tecnico IS NOT TRUE
                           AND sr.origen <> 'REMOVIDO' AND sr.estado <> 'NA')
         ON CONFLICT (servicio_id) DO NOTHING
         RETURNING servicio_id)
       INSERT INTO public.seguimiento_avisos (servicio_id, etapa, estado, motivo)
       SELECT servicio_id, 1, 'OMITIDO', 'Las fotos no llegaron por el portal' FROM nuevos`, [r.arranque])

    const enHorario = await dentroDeHorario(r)
    const filas = await leer(
      `WHERE sg.servicio_id IS NOT NULL AND s.estado <> 'CANCELADO'
         AND sg.recibidas_en > now() - interval '240 days'
         AND NOT EXISTS (SELECT 1 FROM public.seguimiento_avisos f
                          WHERE f.servicio_id = s.id AND f.etapa = 7
                            AND (f.estado IN ('ENVIADO', 'OMITIDO') OR f.intentos >= 3))
       ORDER BY sg.recibidas_en`, [])
    const res = { activo: true, en_curso: filas.length, enviados: 0, errores: 0, sin_plantilla: 0, interrumpidos, en_horario: enHorario }
    for (const d of filas) {
      try {
        const e = await procesar(d, cfg, r, { enHorario: enHorario && res.enviados + res.errores < r.tope })
        if (e.enviado) res.enviados++
        else if (e.motivo === 'error_envio') res.errores++
        else if (e.motivo === 'sin_plantilla') res.sin_plantilla++
      } catch (e) {
        res.errores++
        log(TAG, 'ERROR', d.servicio_id, e.message)
      }
    }
    if (res.enviados || res.errores || res.sin_plantilla || interrumpidos) log(TAG, JSON.stringify(res))
    return res
  } finally { corriendo = false }
}

async function ensayo(cfg, r) {
  const filas = await leer(
    `WHERE s.fecha_imagenes_recibidas > public.fn_hoy_bogota() - 15 AND s.estado <> 'CANCELADO'
     ORDER BY s.fecha_imagenes_recibidas DESC LIMIT 100`, [])
  const muestra = filas.filter(d => llevaSeguimiento(d.items)).map(d => {
    const planta = soloPlanta(d)
    const n = etapaActual(etapasCumplidas(d, r))
    return {
      servicio_id: d.servicio_id, estado: d.estado, etapa: n,
      whatsapp_valido: !!validoWa(d.whatsapp), plantilla: plantillaDe(cfg, n, planta)?.nombre || null,
      // El plazo se fija al recibir las fotos; sin él la etapa 1 no se puede redactar aquí.
      mensaje: n === 1 && !d.plazo ? null : mensajeDe(n, { mascota: nombreMascota(d.mascota), plazo: d.plazo, planta }),
    }
  })
  return { activo: r.activo, dry_run: true, servicios: muestra.length, muestra }
}

/**
 * «Relanzar» de /automatizaciones: solo el aviso de la etapa en la que va AHORA
 * (decir «ya están listos» cuando ya se entregaron confundiría). Quien llama ya
 * comprobó que la fila es relanzable: a medias, con error, o que Meta no entregó.
 */
export async function relanzarAvisoSeguimiento({ servicioId, etapa, personalId }) {
  const cfg = await cargarConfigSeguimiento()
  const r = reglas(cfg)
  if (!r.activo) return { enviado: false, motivo: 'apagado' }
  const [d] = await leer('WHERE s.id = $1 AND sg.servicio_id IS NOT NULL', [servicioId])
  if (!d) return { enviado: false, motivo: 'sin_servicio' }
  if (d.estado === 'CANCELADO') return { enviado: false, motivo: 'cancelado' }
  if (etapaActual(etapasCumplidas(d, r)) !== Number(etapa)) return { enviado: false, motivo: 'etapa_superada' }
  if (!plantillaDe(cfg, etapa, soloPlanta(d))) return { enviado: false, motivo: 'sin_plantilla' }
  await pool.query(
    `UPDATE public.seguimiento_avisos
        SET estado = 'ERROR', error = COALESCE(error, 'No entregado: se relanza a mano'), updated_at = now()
      WHERE servicio_id = $1 AND etapa = $2 AND estado IN ('ENVIANDO', 'ENVIADO')`, [servicioId, Number(etapa)])
  return enviar(d, Number(etapa), cfg, personalId)
}

// ─── Página pública ─────────────────────────────────────────────────────────
/** Los ítems con lo que solo necesita la página (el job no los lee). */
const itemsDe = async servicioId => (await pool.query(
  `SELECT sr.estado, sr.origen, sr.cantidad, sr.entregado_anticipado, r.categoria,
          COALESCE(r.recolecta_tecnico, false) AS recolecta_tecnico,
          COALESCE(r.requiere_imagen, false) AS requiere_imagen, r.nombre ILIKE 'planta compostaje%' AS planta,
          COALESCE(NULLIF(trim(r.nombre_cliente), ''), r.nombre) AS nombre,
          COALESCE(sr.imagen_cliente_url, sr.imagenes_cliente_urls[1]) AS imagen
     FROM public.servicio_recordatorios sr
     JOIN public.recordatorios r ON r.id = sr.recordatorio_id
    WHERE sr.servicio_id = $1
    ORDER BY r.nombre, sr.id`, [servicioId])).rows

// Solo las fotos que la familia subió por su portal, en nuestro almacenamiento.
const FOTO_PROPIA = /^https:\/\/db\.orbitacac\.com\/storage\/v1\/object\/public\/fotos-clientes\/[\w./%-]+$/
// En estas piezas la familia escoge UN retrato; en las demás puede venir cualquier foto.
const RETRATO = /memopet|cristal|portarretrato|cofre|coj[ií]n/i

function fotoDe(items) {
  const con = items.filter(i => i.origen !== 'REMOVIDO' && FOTO_PROPIA.test(i.imagen || '') && !i.imagen.includes('..'))
  return (con.find(i => RETRATO.test(i.nombre)) || con[0])?.imagen || null
}

const FOTO_ENTREGA = /^https:\/\/db\.orbitacac\.com\/storage\/v1\/object\/public\/evidencias\/entregas\/[\w./%-]+$/

/** Los festivos y recesos que pueden tocar este pedido. */
const festivosDesde = async dia => (await pool.query(
  `SELECT fecha::text AS fecha, ausencia_id FROM public.festivos
    WHERE fecha BETWEEN $1::date AND $1::date + 200 ORDER BY fecha`, [dia])).rows

const entregaDe = async servicioId => {
  const { rows: [e] } = await pool.query(
    `SELECT foto_entrega_url AS foto, hora_realizada IS NOT NULL AS con_hora
       FROM public.entregas WHERE servicio_id = $1 AND estado = 'ENTREGADA'
      ORDER BY created_at DESC LIMIT 1`, [servicioId])
  const foto = e?.foto && FOTO_ENTREGA.test(e.foto) && !e.foto.includes('..') ? e.foto : null
  return { foto, conHora: !!e?.con_hora }
}

async function reducir(url, medida) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
    if (!r.ok || Number(r.headers.get('content-length')) > 25e6) return { status: 404 }
    const imagen = await sharp(Buffer.from(await r.arrayBuffer())).rotate()
      .resize(medida).webp({ quality: 80 }).toBuffer()
    return { status: 200, imagen }
  } catch (e) {
    // Un formato que no se puede leer (HEIC): la página muestra la huella.
    console.warn(TAG, 'foto no disponible:', e.message)
    return { status: 404 }
  }
}

/** La foto que tomó el mensajero, solo si está encendida y el pedido se entregó. */
export async function fotoEntregaSeguimiento({ codigo }) {
  const cod = String(codigo || '').toLowerCase()
  if (!CODIGO.test(cod) || !reglas(await cargarConfigSeguimiento()).fotoEntrega) return { status: 404 }
  const { rows: [s] } = await pool.query(
    `SELECT s.id FROM public.seguimiento_recordatorios sg JOIN public.servicios s ON s.id = sg.servicio_id
      WHERE sg.codigo = $1 AND (s.estado = 'ENTREGADO' OR s.entrega_parcial_en IS NOT NULL)`, [cod])
  const url = s && (await entregaDe(s.id)).foto
  return url ? reducir(url, { width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true }) : { status: 404 }
}

/** La foto de la mascota, reducida. → { status, imagen? } */
export async function fotoSeguimiento({ codigo }) {
  const cod = String(codigo || '').toLowerCase()
  if (!CODIGO.test(cod)) return { status: 404 }
  const { rows: [s] } = await pool.query(
    `SELECT s.id FROM public.seguimiento_recordatorios sg JOIN public.servicios s ON s.id = sg.servicio_id
      WHERE sg.codigo = $1 AND s.estado <> 'CANCELADO'`, [cod])
  const url = s && fotoDe(await itemsDe(s.id))
  return url ? reducir(url, { width: 480, height: 480, fit: 'cover', position: 'attention' }) : { status: 404 }
}

export async function datosSeguimiento({ codigo }) {
  const cod = String(codigo || '').toLowerCase()
  if (!CODIGO.test(cod)) return { status: 404, body: { ok: false, error: 'no_encontrado' } }
  const [d] = await leer('WHERE sg.codigo = $1', [cod])
  if (!d) return { status: 404, body: { ok: false, error: 'no_encontrado' } }
  const r = reglas(await cargarConfigSeguimiento())
  const { cumplidas, fechas } = await sincronizar(d, r)
  const [items, festivos, entrega] = await Promise.all([
    itemsDe(d.servicio_id), festivosDesde(diaBogota(d.recibidas_en)), entregaDe(d.servicio_id)])
  return { status: 200, body: { ok: true, ...vistaPublica({
    mascota: d.mascota, estado: d.estado, plazo: d.plazo, cumplidas, fechas, items, foto: !!fotoDe(items),
    parcial: d.parcial, tipo: d.tipo_proceso, anticipados: d.recordatorios_anticipados, festivos, entrega: { foto: r.fotoEntrega && entrega.foto, conHora: entrega.conHora },
  }) } }
}

/**
 * Meta no acepta el «#» en el enlace del botón: el botón llega a
 * /api/portal/seguimiento-ir/CODIGO y de ahí se redirige a la página.
 */
export function destinoSeguimiento(codigo) {
  const base = (process.env.APP_URL || 'https://orbit.orbitacac.com').replace(/\/+$/, '')
  const cod = String(codigo || '').toLowerCase()
  return `${base}/#/recordatorios/${CODIGO.test(cod) ? cod : ''}`
}

function validoWa(v) {
  const s = String(v || '').trim()
  return s.replace(/\D/g, '').length >= 10 ? s : null
}

function uuidOrNull(v) {
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(v || '')) ? String(v) : null
}
