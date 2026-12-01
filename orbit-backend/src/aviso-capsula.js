// AVISO DE LA CÁPSULA DE LOS RECUERDOS al propietario (migr. 245).
//
// REPORTE ORBIT 2026-12-01: cuando el técnico registra la recogida e indica que
// entregó la Cápsula de los Recuerdos, la familia recibe por WhatsApp qué
// contiene, con una foto informativa, y que se dejó el mismo día en el lugar de
// la recolección (si fue en una veterinaria, que la pida allí). El texto y a
// quién se le escribe viven en aviso-capsula-reglas.js (puro, con pruebas).
//
// 🪤 La señal: el recibo del técnico GUARDADO con «Entrega de recordatorios
// básicos» marcada Y la «Cápsula de recuerdos» del plan en ENTREGADO (la pone el
// trigger de la migr. 147 con esa misma casilla). El checklist de la recogida
// NO se guarda, no sirve (memory/alerta_pendientes_del_tecnico.md). El recibo se
// guarda desde el navegador y el backend no se entera: por eso un job cada 10
// minutos de día, como el aviso de tiempos. Lo de la noche sale a las 7:00.
//
// Garantías (las mismas del aviso de tiempos, migr. 214):
//   · UNA fila por servicio (UNIQUE) reclamada ANTES de la red: dos corridas a
//     la vez no mandan dos veces. Un ENVIANDO huérfano no se reintenta solo
//     (preferimos un aviso perdido a uno duplicado); se relanza a mano desde
//     /automatizaciones.
//   · `arranque_desde` (se fija al encender): nada de recogidas viejas.
//   · `horas_max_atraso`: un recibo de hace días no dispara «se dejó el mismo día».
//   · Nunca al personal ni a una veterinaria como si fuera la familia.
//   · Sin plantilla, sin imagen o sin transporte META no toca ninguna fila.
import { pool, log } from './db.js'
import { enviarPlantillaGenerica, transporteWhatsAppOperativo } from './whatsapp.js'
import { lineaDePublico, numeroDeLinea } from './linea-wa.js'
import {
  CONFIG_DEFAULTS, reglas, plantillaAviso, variables, mensajeCompleto, decidirDestino,
} from './aviso-capsula-reglas.js'

const MOD = 'AVISO_CAPSULA'
const TAG = '[aviso-capsula]'

export async function cargarConfigAvisoCapsula() {
  const cfg = { ...CONFIG_DEFAULTS }
  const { rows } = await pool.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = $1`, [MOD])
  rows.forEach(r => { cfg[r.clave] = r.valor })
  return cfg
}

/**
 * La cápsula del PLAN (o VIP) ya entregada. Un adicional comprado aparte no
 * cuenta: ese no lo deja el técnico en la recogida. Se compara sin tildes
 * porque el catálogo la tiene como «Cápsula de recuerdos».
 */
const CAPSULA_ENTREGADA = `
  EXISTS (SELECT 1 FROM public.servicio_recordatorios sr
            JOIN public.recordatorios r ON r.id = sr.recordatorio_id
           WHERE sr.servicio_id = s.id
             AND sr.origen IN ('PLAN', 'VIP')
             AND sr.estado = 'ENTREGADO'
             AND lower(translate(r.nombre, 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) LIKE '%capsula%')`

/** El recibo que declara la entrega (`->>` cubre el booleano y el texto 'true'). */
const RECIBO_CON_ENTREGA = `
  rt.estado = 'GUARDADO' AND rt.datos_form->>'entrega_rec_basicos' = 'true'`

/**
 * Servicios con la entrega declarada dentro de la ventana y sin aviso (o con
 * uno en ERROR de menos de 3 intentos).
 * $1 horas · $2 arranque (date o null) · $3 tope
 */
const CANDIDATOS = `
  SELECT rt.servicio_id, min(rt.created_at) AS fecha_entrega
    FROM public.recibos_tecnico rt
    JOIN public.servicios s ON s.id = rt.servicio_id
   WHERE ${RECIBO_CON_ENTREGA}
     AND rt.created_at >= now() - make_interval(hours => $1::int)
     AND ($2::date IS NULL OR (rt.created_at AT TIME ZONE 'America/Bogota')::date >= $2::date)
     AND s.estado <> 'CANCELADO'
     AND ${CAPSULA_ENTREGADA}
     AND NOT EXISTS (
       SELECT 1 FROM public.avisos_capsula a
        WHERE a.servicio_id = s.id
          AND (a.estado <> 'ERROR' OR a.intentos >= 3))
   GROUP BY rt.servicio_id
   ORDER BY min(rt.created_at) ASC
   LIMIT $3`

/** Lo que el mensaje necesita de UN servicio, leído en el momento de enviar. */
async function datosServicio(servicioId) {
  const { rows: [d] } = await pool.query(
    `SELECT s.estado, m.nombre AS mascota, c.whatsapp,
            TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario,
            rec.tipo_lugar, a.nombre AS clinica,
            ent.recibo_id, ent.fecha_entrega,
            ${CAPSULA_ENTREGADA} AS capsula_entregada,
            -- ¿El número de la «familia» es de alguien del equipo o de una clínica?
            (length(public.wa_tel10(c.whatsapp::text)) = 10 AND EXISTS (
               SELECT 1 FROM public.personal p
                WHERE p.activo = true
                  AND public.wa_tel10(p.whatsapp::text) = public.wa_tel10(c.whatsapp::text))) AS es_personal,
            (length(public.wa_tel10(c.whatsapp::text)) = 10 AND EXISTS (
               SELECT 1 FROM public.aliados x
                WHERE public.wa_tel10(x.whatsapp::text) = public.wa_tel10(c.whatsapp::text)
                   OR public.wa_tel10(x.telefono::text) = public.wa_tel10(c.whatsapp::text))) AS es_aliado
       FROM public.servicios s
       JOIN public.mascotas m        ON m.id_mascota = s.mascota_id
       LEFT JOIN public.clientes c   ON c.id_cliente = m.cliente_id
       LEFT JOIN public.aliados a    ON a.id_aliado  = s.aliado_origen_id
       -- La recogida que se HIZO; si hay varias, la última.
       LEFT JOIN LATERAL (
         SELECT r.tipo_lugar FROM public.recogidas r
          WHERE r.servicio_id = s.id
          ORDER BY (r.fecha_realizada IS NULL), r.created_at DESC
          LIMIT 1) rec ON true
       LEFT JOIN LATERAL (
         SELECT rt.id AS recibo_id, rt.created_at AS fecha_entrega
           FROM public.recibos_tecnico rt
          WHERE rt.servicio_id = s.id AND ${RECIBO_CON_ENTREGA}
          ORDER BY rt.created_at
          LIMIT 1) ent ON true
      WHERE s.id = $1`, [servicioId])
  return d || null
}

/**
 * ¿Hay foto para la cabecera? La URL de la config, o el archivo asignado a la
 * plantilla en Plantillas → Datos PARA EL AGENTE DE ESA LÍNEA — el mismo que
 * busca `cabeceraDe` al enviar (whatsapp-plantillas.js): uno asignado en la
 * WABA de veterinarias no le sirve a esta.
 */
async function hayImagen(r, plantilla, linea) {
  if (r.imagenUrl) return true
  const { rows } = await pool.query(
    `SELECT 1 FROM public.whatsapp_plantilla_cabecera c
      WHERE c.plantilla = $1 AND c.idioma = $2
        AND c.agente_id IN (SELECT id FROM public.agente_wa WHERE $3 = ANY(phone_number_ids))
        AND (c.material_id IS NOT NULL OR NULLIF(btrim(c.url), '') IS NOT NULL)
      LIMIT 1`, [plantilla.nombre, plantilla.idioma, linea])
  return rows.length > 0
}

/** La línea de FAMILIAS (lanza si no está: no hay por dónde salir). */
async function lineaFamilias() {
  try { return await lineaDePublico(pool, 'CLIENTE') }
  catch (e) { log(TAG, 'sin línea de familias —', e.message); return null }
}

/**
 * Manda el aviso de UN servicio. Reclama la fila antes de la red; nunca marca
 * ENVIADO lo que no salió. Lo usan el job y el «relanzar» de /automatizaciones.
 */
export async function enviarAvisoCapsula({ servicioId, config = null, personalId = null }) {
  if (!uuidOrNull(servicioId)) return { enviado: false, motivo: 'no_encontrado' }
  const cfg = config || await cargarConfigAvisoCapsula()
  const r = reglas(cfg)
  const plantilla = plantillaAviso(cfg)
  if (!plantilla) return { enviado: false, motivo: 'sin_plantilla' }
  // El puente de GHL no sabe mandar una cabecera de imagen: fallar antes de
  // reclamar la fila, no después (si no, quedaría un ERROR por cada familia).
  if (transporteWhatsAppOperativo() !== 'META') return { enviado: false, motivo: 'sin_meta' }
  // La línea de FAMILIAS, leída del agente (no de una constante): la plantilla
  // vive en esa WABA (memory/recibo_linea_por_destinatario.md).
  const linea = await lineaFamilias()
  if (!linea) return { enviado: false, motivo: 'sin_linea_familias' }
  if (!await hayImagen(r, plantilla, linea)) return { enviado: false, motivo: 'sin_imagen' }

  const d = await datosServicio(servicioId)
  if (!d) return { enviado: false, motivo: 'no_encontrado' }

  // Reclamar: nueva → ENVIANDO; una en ERROR se retoma. Cualquier otra = ya está.
  const { rows: [k] } = await pool.query(
    `INSERT INTO public.avisos_capsula (servicio_id, recibo_id, tipo_lugar, fecha_entrega, estado)
     VALUES ($1, $2, $3, $4, 'ENVIANDO')
     ON CONFLICT (servicio_id) DO UPDATE
        SET estado = 'ENVIANDO', tipo_lugar = EXCLUDED.tipo_lugar, updated_at = now()
      WHERE public.avisos_capsula.estado = 'ERROR'
     RETURNING id`, [servicioId, d.recibo_id || null, d.tipo_lugar || null, d.fecha_entrega || null])
  if (!k) return { enviado: false, motivo: 'ya_enviado' }

  if (d.estado === 'CANCELADO') { await excluir(k.id, 'Servicio cancelado'); return { enviado: false, motivo: 'cancelado' } }
  // Se vuelve a mirar al enviar: si alguien desmarcó la casilla o el ítem
  // dejó de estar entregado entre la corrida y el envío, no se dice lo que no es.
  if (!d.recibo_id || !d.capsula_entregada) {
    await excluir(k.id, 'Ya no figura la entrega de la cápsula en el recibo')
    return { enviado: false, motivo: 'sin_entrega' }
  }
  const dest = decidirDestino({
    whatsapp: d.whatsapp, mascota: d.mascota, esPersonal: d.es_personal, esAliado: d.es_aliado,
  })
  if (dest.excluir) { await excluir(k.id, dest.excluir); return { enviado: false, motivo: 'excluido', error: dest.excluir } }

  const bodyParams = variables({ mascota: d.mascota, tipoLugar: d.tipo_lugar, clinica: d.clinica })
  const mensaje = mensajeCompleto(...bodyParams)
  try {
    const res = await enviarPlantillaGenerica({
      telefono:        dest.destino,
      nombre:          d.propietario || '',
      plantillaNombre: plantilla.nombre,
      idioma:          plantilla.idioma,
      category:        plantilla.categoria,
      mensaje,
      bodyParams,
      fromNumberId:    linea,
      // Con la URL de la config, Meta baja la foto de ahí; sin ella (null) se
      // usa el archivo asignado a la cabecera en Plantillas → Datos.
      cabecera:        r.imagenUrl ? { url: r.imagenUrl, mime: 'image/jpeg' } : null,
      // NULL desde el job: con un id puesto el agente se calla 10 minutos, y la
      // familia suele contestar a este mensaje con preguntas.
      personalId:      uuidOrNull(personalId),
    })
    await pool.query(
      `UPDATE public.avisos_capsula
          SET estado = 'ENVIADO', fecha_envio = now(), mensaje_id = $2, mensaje = $3,
              whatsapp_destino = $4, linea_wa = $5, enviado_por = $6,
              error = NULL, intentos = intentos + 1, updated_at = now()
        WHERE id = $1`,
      [k.id, res?.messageId || null, mensaje, dest.destino, numeroDeLinea(linea) || linea, uuidOrNull(personalId)])
    return { enviado: true, mensaje_id: res?.messageId || null }
  } catch (e) {
    await pool.query(
      `UPDATE public.avisos_capsula
          SET estado = 'ERROR', error = $2, mensaje = $3, intentos = intentos + 1, updated_at = now()
        WHERE id = $1`, [k.id, String(e.message || '').slice(0, 500), mensaje])
    log(TAG, 'ERROR enviando', servicioId, e.message)
    return { enviado: false, motivo: 'error_envio', error: e.message }
  }
}

async function excluir(id, motivo) {
  await pool.query(
    `UPDATE public.avisos_capsula
        SET estado = 'EXCLUIDO', motivo_exclusion = $2, updated_at = now()
      WHERE id = $1`, [id, motivo])
}

/**
 * El job (cada 10 min, 7:00 a 20:00, todos los días).
 * `dryRun`: no escribe ni envía; devuelve los candidatos con el texto que
 * recibirían y a quién — sirve para revisar los mensajes ANTES de encender el
 * flujo, por eso corre aunque esté apagado y sin `arranque_desde`.
 */
export async function jobAvisoCapsula({ dryRun = false } = {}) {
  const cfg = await cargarConfigAvisoCapsula()
  const r = reglas(cfg)
  const res = { activo: r.activo, candidatos: 0, enviados: 0, excluidos: 0, errores: 0, dry_run: dryRun }

  if (!dryRun) {
    if (!r.activo) return res
    if (!r.arranque) { log(TAG, 'SIN arranque_desde — no envía'); return { ...res, motivo: 'sin_arranque_desde' } }
  }

  const { rows: candidatos } = await pool.query(CANDIDATOS, [r.horas, r.arranque, r.tope])
  res.candidatos = candidatos.length

  if (dryRun) {
    const muestra = []
    for (const c of candidatos) {
      const d = await datosServicio(c.servicio_id)
      if (!d) continue
      const dest = decidirDestino({
        whatsapp: d.whatsapp, mascota: d.mascota, esPersonal: d.es_personal, esAliado: d.es_aliado,
      })
      muestra.push({
        servicio_id: c.servicio_id, tipo_lugar: d.tipo_lugar || null,
        fecha_entrega: c.fecha_entrega, excluido: dest.excluir || null,
        mensaje: dest.excluir ? null : mensajeCompleto(...variables({ mascota: d.mascota, tipoLugar: d.tipo_lugar, clinica: d.clinica })),
      })
    }
    const plantilla = plantillaAviso(cfg)
    const linea = await lineaFamilias()
    return {
      ...res, plantilla: plantilla?.nombre || null, imagen_url: r.imagenUrl, linea,
      imagen_lista: plantilla && linea ? await hayImagen(r, plantilla, linea) : false, muestra,
    }
  }

  if (!candidatos.length) return res

  const plantilla = plantillaAviso(cfg)
  if (!plantilla) {
    log(TAG, 'SIN PLANTILLA aprobada —', candidatos.length, 'aviso(s) esperan. Correr crear-plantilla-aviso-capsula.mjs estado.')
    return { ...res, sin_plantilla: candidatos.length }
  }
  if (transporteWhatsAppOperativo() !== 'META') {
    log(TAG, 'El transporte no es META: la plantilla con imagen no puede salir por GHL.')
    return { ...res, sin_meta: candidatos.length }
  }
  const linea = await lineaFamilias()
  if (!linea) return { ...res, sin_linea: candidatos.length }
  if (!await hayImagen(r, plantilla, linea)) {
    log(TAG, 'SIN IMAGEN para la cabecera —', candidatos.length, 'aviso(s) esperan. Poner AVISO_CAPSULA.imagen_url o asignarla en Plantillas → Datos.')
    return { ...res, sin_imagen: candidatos.length }
  }

  for (const c of candidatos) {
    const e = await enviarAvisoCapsula({ servicioId: c.servicio_id, config: cfg })
    if (e.enviado) res.enviados++
    else if (e.motivo === 'error_envio') res.errores++
    else if (['excluido', 'cancelado', 'sin_entrega'].includes(e.motivo)) res.excluidos++
  }
  if (res.candidatos) log(TAG, JSON.stringify(res))
  return res
}

function uuidOrNull(value) {
  if (!value) return null
  const s = String(value)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s) ? s : null
}
