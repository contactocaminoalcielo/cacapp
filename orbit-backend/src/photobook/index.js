// Orbit Studio. Cola de un pedido a la vez. Las tres propuestas comparten la
// selección de la familia y la lectura del Curador. Producción decide aparte.
import fs from 'fs'
import { cpus, loadavg } from 'node:os'
import { exclusivo, lote, restantes, MARGEN_PHOTOBOOK } from '../../memorial/noche.mjs'
import { transaccion } from '../arte/pedidos.js'
import { nocturna } from '../noche/cola.js'
import { permiteTaller, priorizar } from '../noche/urgencias.js'
import { createHash } from 'node:crypto'
import path from 'path'
import { pool, log } from '../db.js'
import { variantes, CANTIDAD, medidas } from './oficiales.js'
import { generarOficiales } from './imprenta.js'
import { esFotoDelPedido } from './fotos.js'
import { leerConReintentos } from './reintentos.js'
import { curar } from './curador.js'

const MOD = '[photobook]'
const DIR = process.env.STUDIO_DATA_DIR || path.join(process.env.MEMORIAL_DATA_DIR || '/data/memoriales', '..', 'studio')
const ES_PHOTOBOOK = /photo\s*book|fotolibro|foto aventura|álbum|album/i   // el mismo patrón de src/lib/studio.js
// Los trabajos antiguos A/B se pueden consultar y elegir mientras sigan disponibles.
const formatos = { 'lamina.jpg': 'image/jpeg', 'pliego.pdf': 'application/pdf' }
const disponibles = ['A', ...variantes]
const ARCHIVOS = new Map(disponibles.flatMap(v =>
  Object.entries(formatos).map(([tipo, mime]) => [v + '-' + tipo, mime])))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const carpeta = id => path.join(DIR, id)

async function marcar(id, campos) {
  const claves = Object.keys(campos)
  await pool.query(
    `UPDATE public.studio_trabajos SET ${claves.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
    [id, ...claves.map(c => (c === 'resultado' ? JSON.stringify(campos[c]) : campos[c]))]
  )
}

/** Lo que el equipo configuró en Studio › Agentes para el Curador. */
async function configCurador() {
  try {
    const { rows } = await pool.query(`SELECT valor FROM public.studio_config WHERE clave = 'agentes'`)
    const c = rows[0]?.valor?.equipo?.curador
    return { activo: c?.activo !== false, nivel: c?.nivel || 'equilibrado', instrucciones: String(c?.instrucciones || '').slice(0, 1500) }
  } catch {
    return { activo: process.env.STUDIO_NOCHE_UNICA !== 'true', nivel: 'equilibrado', instrucciones: '' }
  }
}

async function datosDelItem(srId) {
  const { rows } = await pool.query(
    `SELECT sr.id, sr.servicio_id, sr.imagenes_cliente_urls, concat_ws(' ', r.nombre, r.nombre_cliente) AS recordatorio,
            (SELECT o.oferta_id FROM public.oferta_respuestas o
              WHERE o.servicio_recordatorio_id = sr.id AND o.servicio_id = s.id LIMIT 1) AS oferta,
            m.nombre AS mascota, e.nombre AS especie, sr.estado, sr.origen,
            s.fecha_imagenes_recibidas, s.estado AS estado_servicio
       FROM public.servicio_recordatorios sr
       JOIN public.recordatorios r ON r.id = sr.recordatorio_id
       JOIN public.servicios s     ON s.id = sr.servicio_id
       LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
       LEFT JOIN public.especies e ON e.id = m.especie_id
      WHERE sr.id = $1`,
    [srId]
  )
  return rows[0] || null
}

// Cada sustitución del portal tiene una URL nueva. El identificador evita
// registrar direcciones de la familia en el informe accesible desde Studio.
function fuente(item) {
  return createHash('sha256').update(JSON.stringify([item.id, item.mascota, item.imagenes_cliente_urls])).digest('hex')
}

const indicesValidos = (indices, fotos) => Array.isArray(indices) && indices.length === CANTIDAD &&
  new Set(indices).size === CANTIDAD && indices.every(i => Number.isInteger(i) && i >= 0 && i < fotos.length)

// ─── El trabajo ──────────────────────────────────────────────────────────────
async function generar(id, { servicio_recordatorio_id: srId, resultado }, progreso) {
  const inicio = performance.now()
  const inicioUTC = new Date().toISOString()
  const reintentos = []
  const automatico = resultado.automatico === true
  const item = await datosDelItem(srId)
  if (!item) throw new Error('El recordatorio ya no existe')
  if (['CANCELADO', 'ENTREGADO'].includes(item.estado_servicio) || item.origen === 'REMOVIDO' ||
      !ES_PHOTOBOOK.test(item.recordatorio || '') || /memorial|short|video|youtube/i.test(item.recordatorio))
    throw new Error('Este pedido ya no está disponible para diseño.')
  if (!item.mascota?.trim()) throw new Error('Completa el nombre de la mascota para la portada.')
  if (resultado.urgente && (!['PENDIENTE', 'EN_PROCESO'].includes(item.estado) ||
      !await permiteTaller(pool, item.servicio_id)))
    throw new Error('Verifica el estado y la autorización del servicio antes de generar el photobook.')
  const avisos = []
  const actuales = item.imagenes_cliente_urls || []
  // La selección manual conserva solo los índices y una huella del pedido.
  // Al retomar la cola se verifican de nuevo las fotos y el estado.
  if (automatico && (!item.fecha_imagenes_recibidas || !['PENDIENTE', 'EN_PROCESO'].includes(item.estado) ||
      actuales.length !== CANTIDAD)) throw new Error('Revisa el estado y las 29 fotos del pedido.')
  if (!automatico && (resultado.fuente !== fuente(item) ||
      (!['PENDIENTE', 'EN_PROCESO'].includes(item.estado) && resultado.estadoInicial !== item.estado)))
    throw new Error('El pedido cambió desde la selección. Revisa y vuelve a programar el photobook.')
  const indices = automatico ? actuales.map((_, i) => i) : resultado.indices
  if (!indicesValidos(indices, actuales) || indices.some(i => !esFotoDelPedido(actuales[i], item)))
    throw new Error('Revisa que las 29 fotos del pedido estén disponibles en el portal.')
  const seleccion = indices.map(indice => ({ indice, url: actuales[indice] }))

  // No entregar una versión incompleta si falla una descarga o el revelado.
  const fotos = []
  await progreso?.('curador', 'Comprobando la selección y las 29 fotos del pedido.')
  for (const { indice, url } of seleccion) {
    await marcar(id, { estado: 'GENERANDO', progreso: 'Mejorando las fotos (' + (fotos.length + 1) + ' de ' + seleccion.length + ')' })
    try {
      const foto = await leerConReintentos(url, async (intento, causa) => {
        reintentos.push({ foto: indice + 1, intento, causa })
        log(MOD, id, 'foto', indice + 1, 'intento', intento, causa)
        await marcar(id, { progreso: `Reintentando la foto ${indice + 1} (intento ${intento} de 3)` })
      })
      fotos.push({ id: indice + 1, ...foto })
    } catch (e) {
      const numero = indice + 1
      log(MOD, id, 'No se pudo preparar la foto', numero, e.motivo || e.name)
      const fallo = new Error('No se pudo abrir la foto ' + numero + '. Revisa la imagen antes de volver a programar.')
      if (e.temporal) fallo.fotoTemporal = numero
      throw fallo
    }
  }

  const preparadas = performance.now()
  const cfg = await configCurador()
  if (cfg.activo) await progreso?.('curador', 'Localizando los rostros y comprobando el encuadre.')
  await marcar(id, { progreso: cfg.activo ? 'El Curador está mirando las fotos' : 'Curador apagado: encuadre centrado' })
  const lecturas = await curar(fotos, {
    ...cfg, mascota: item.mascota, especie: item.especie,
    alAvanzar: (n, t) => marcar(id, { progreso: `El Curador está mirando las fotos (${n} de ${t})` }).catch(() => {}),
  })
  fotos.forEach((f, i) => Object.assign(f, lecturas[i]))
  const sinIa = lecturas.filter(l => l.origen !== 'ia').length
  if (!cfg.activo) avisos.push('El Curador está apagado. Revisa los encuadres centrados antes de imprimir.')
  else if (sinIa) avisos.push(`${sinIa} foto${sinIa === 1 ? '' : 's'} sin lectura de la IA: va${sinIa === 1 ? '' : 'n'} con encuadre centrado. Revísala${sinIa === 1 ? '' : 's'}.`)

  const analizadas = performance.now()
  await fs.promises.mkdir(carpeta(id), { recursive: true })
  await progreso?.('director', 'Preparando las tres propuestas oficiales y sus portadas.')
  const versiones = await generarOficiales({
    fotos, nombre: item.mascota, carpeta: carpeta(id),
    progreso: async texto => {
      await marcar(id, { progreso: texto })
      await progreso?.(texto.startsWith('Armando') ? 'maquetador' : 'preprensa', texto)
    },
  })

  await progreso?.('revisor', 'Verificando el pedido, los pliegos y las vistas previas.')
  const final = await datosDelItem(item.id)
  if (!final || fuente(item) !== fuente(final) || final.origen === 'REMOVIDO' ||
      ['CANCELADO', 'ENTREGADO'].includes(final.estado_servicio) ||
      (final.estado !== item.estado && !['PENDIENTE', 'EN_PROCESO'].includes(final.estado)))
    throw new Error('Cambiaron las fotos o el nombre durante la generación. Actualiza el pedido y vuelve a generar.')
  const archivos = await Promise.all(variantes.flatMap(v => ['pliego.pdf', 'lamina.jpg']
    .map(tipo => fs.promises.stat(path.join(carpeta(id), v + '-' + tipo)))))
  const fin = performance.now()
  const metricas = {
    inicio_utc: inicioUTC, reintentos, reprogramaciones: resultado.reprogramaciones || 0,
    duracion_ms: Math.round(fin - inicio), fotos_ms: Math.round(preparadas - inicio),
    curador_ms: Math.round(analizadas - preparadas), imprenta_ms: Math.round(fin - analizadas),
    bytes: archivos.reduce((total, a) => total + a.size, 0),
  }
  await marcar(id, {
    estado: 'LISTO', progreso: null, error: null,
    resultado: {
      ...(resultado.urgente ? { urgente: true } : {}),
      automatico, metricas, fuente: fuente(item), mascota: item.mascota, fotos: fotos.length, recibidas: actuales.length, avisos, versiones,
      seleccion: fotos.map(f => f.id), ajustes: fotos.map(f => f.ajuste),
      pliego_mm: medidas, guias_corte: 3, curador: { activo: cfg.activo, nivel: cfg.nivel, sin_lectura: sinIa },
    },
  })
  log(MOD, id, `listo: ${fotos.length} fotos, ${variantes.length} diseños`)
  await borrarAnteriores(srId, id)
}

/** Cada libro pesa ~40 MB: al terminar uno nuevo se borran los archivos de los anteriores del mismo ítem. */
async function borrarAnteriores(srId, actual) {
  try {
    const { rows } = await pool.query(
      `SELECT id FROM public.studio_trabajos WHERE servicio_recordatorio_id = $1 AND pieza = 'photobook'
          AND estado IN ('LISTO','ERROR') AND created_at < (SELECT created_at FROM public.studio_trabajos WHERE id = $2)`, [srId, actual])
    for (const r of rows) await fs.promises.rm(carpeta(r.id), { recursive: true, force: true })
  } catch (e) { log(MOD, 'limpieza:', e.message) }
}

// El coordinador nocturno conserva el bloqueo compartido mientras se genera
// el pedido. Solo el código del servidor ve los identificadores internos.
export async function photobooksNocturnos() {
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return []
  try {
    const { rows } = await pool.query(
      `SELECT t.id, sr.servicio_id, t.created_at
         FROM public.studio_trabajos t
         JOIN public.servicio_recordatorios sr ON sr.id = t.servicio_recordatorio_id
        WHERE t.pieza = 'photobook' AND t.estado = 'EN_COLA'
          AND NOT (t.resultado @> '{"urgente":true}'::jsonb)
          AND COALESCE((t.resultado->>'reintentar_desde')::timestamptz, '-infinity') <= now()
        ORDER BY t.created_at, t.id`)
    return rows.map(r => ({ id: r.id, lote: lote(r.servicio_id), fecha: +new Date(r.created_at), tipo: 'PHOTOBOOK' }))
  } catch (e) {
    // Si falta la tabla de Studio, las demás piezas siguen funcionando.
    if (e.code !== '42P01') log(MOD, 'consulta nocturna:', e.code || e.name)
    return []
  }
}

export async function ejecutarPhotobook({ id }) {
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return false
  return procesarLibroNocturno(id)
}

// El coordinador mantiene la exclusión. Para adelantar una versión se exige
// también la marca persistida en ESA fila por el pedido del productor.
export async function procesarLibroNocturno(id, progreso, urgente = false) {
  if (urgente !== true && restantes(Date.now()) < MARGEN_PHOTOBOOK) return false
  const { rows } = await pool.query(
    `UPDATE public.studio_trabajos SET estado = 'GENERANDO', progreso = 'Revisando las fotos', updated_at = now()
      WHERE id = $1 AND pieza = 'photobook' AND estado = 'EN_COLA'
        ${urgente === true ? `AND resultado @> '{"urgente":true}'::jsonb` : ''}
        AND COALESCE((resultado->>'reintentar_desde')::timestamptz, '-infinity') <= now()
      RETURNING servicio_recordatorio_id, resultado`, [id])
  if (!rows[0]) return false
  return procesarReserva(id, rows[0], progreso)
}

async function procesarReserva(id, reserva, progreso) {
  try {
    await generar(id, reserva, progreso)
    return true
  } catch (e) {
    // Solo antes del Curador: no repetir llamadas de IA ni una impresión ya terminada.
    if (e.fotoTemporal && !reserva.resultado.reprogramaciones) {
      const desde = new Date(Date.now() + 5 * 60000).toISOString()
      await marcar(id, {
        estado: 'EN_COLA', progreso: 'Reintento pendiente para la foto ' + e.fotoTemporal,
        resultado: { ...reserva.resultado, reprogramaciones: 1, reintentar_desde: desde },
      })
      log(MOD, id, 'reprogramado por foto', e.fotoTemporal, desde)
      return false
    }
    log(MOD, id, 'falló:', e.message)
    await fs.promises.rm(carpeta(id), { recursive: true, force: true }).catch(() => {})
    await marcar(id, { estado: 'ERROR', progreso: null, error: String(e.message || e).slice(0, 500) })
    return false
  }
}

/** Los pedidos programados sin iniciar sobreviven al reinicio. */
export async function recuperarPhotobooks() {
  // Otra réplica de la API puede reiniciarse con el trabajador en plena
  // composición. Sólo el dueño del turno puede conciliar ese intento.
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return
  try {
    const { rowCount } = await pool.query(
      `UPDATE public.studio_trabajos
          SET estado = 'ERROR', progreso = NULL, updated_at = now(),
              error = 'El servidor se reinició mientras se generaba. Vuelve a generar.'
        WHERE pieza = 'photobook' AND (estado = 'GENERANDO' OR
              (estado = 'EN_COLA' AND resultado->>'automatico' IS DISTINCT FROM 'true'
                AND NOT (resultado ? 'indices' AND resultado ? 'fuente')))`)
    if (rowCount) log(MOD, `${rowCount} trabajo(s) a medias marcados como error`)
  } catch (e) {
    // Sin la migración 257 la tabla no existe: el resto del backend sigue igual.
    log(MOD, 'recuperación omitida:', e.message)
  }
}

// Con el planificador anterior, la API comparte el candado de los motores.
// La cola única usa exclusivamente el proceso del taller, también de día.
let sondeoUrgentes
let ocupado = false
async function siguienteUrgente() {
  if (ocupado || nocturna()) return
  ocupado = true
  try {
    const { rows: [trabajo] } = await pool.query(
      `SELECT id FROM public.studio_trabajos
        WHERE pieza='photobook' AND estado='EN_COLA' AND resultado @> '{"urgente":true}'::jsonb
          AND COALESCE((resultado->>'reintentar_desde')::timestamptz, '-infinity') <= now()
        ORDER BY updated_at, id LIMIT 1`)
    if (!trabajo) return
    await exclusivo('/turnos', async () => {
      const { bavail, bsize } = await fs.promises.statfs('/turnos')
      if (bavail * bsize < 10 * 1024**3 || loadavg()[0] >= Math.max(2, cpus().length * 1.5)) return
      await procesarLibroNocturno(trabajo.id, undefined, true)
    })
  } catch (e) { log(MOD, 'urgente:', e.code || e.name) }
  finally { ocupado = false }
}

export function iniciarPhotobooksUrgentes() {
  if (nocturna() || sondeoUrgentes) return
  sondeoUrgentes = setInterval(siguienteUrgente, 15000).unref()
  void siguienteUrgente()
}

const prioridad = 'Generación prioritaria solicitada'
async function reservarLibro(db, item, actor, seleccion, trabajoId) {
  // La selección y cualquier reintento siguen en la misma fila, incluso si el
  // usuario abrió una pestaña antes de que terminara el turno anterior.
  if (trabajoId) {
    const { rows } = await db.query(
      `UPDATE public.studio_trabajos
          SET resultado=(resultado - 'reintentar_desde') || '{"urgente":true}'::jsonb,
              progreso=$3, updated_at=now()
        WHERE id=$1 AND servicio_recordatorio_id=$2 AND pieza='photobook' AND estado='EN_COLA'
          AND NOT (resultado @> '{"urgente":true}'::jsonb)
        RETURNING id, resultado`, [trabajoId, item.id, prioridad])
    return rows[0]
  }
  const { rows } = await db.query(
    `INSERT INTO public.studio_trabajos (servicio_recordatorio_id, pieza, estado, progreso, creado_por, resultado)
     VALUES ($1, 'photobook', 'EN_COLA', $4, $2, $3::jsonb)
     ON CONFLICT (servicio_recordatorio_id) WHERE estado IN ('EN_COLA', 'GENERANDO') DO NOTHING
     RETURNING id, resultado`,
    [item.id, actor, JSON.stringify(seleccion), seleccion.urgente ? prioridad : 'En cola nocturna'])
  return rows[0]
}

async function reservarUrgente(item, actor, seleccion, trabajoId) {
  // El libro y la tarea de turno se confirman juntos. Un conflicto no debe
  // dejar una orden sin motor ni alterar el turno que sigue vigente.
  const conflicto = new Error('La reserva cambió.')
  try {
    return await transaccion(pool, async db => {
      const trabajo = await reservarLibro(db, item, actor, seleccion, trabajoId)
      if (!trabajo || (nocturna() && !await priorizar(db, {
        linea: item.id, tipo: 'PHOTOBOOK', version: trabajo.id, manual: !trabajo.resultado.automatico, actor,
      }))) throw conflicto
      return trabajo
    })
  } catch (e) {
    if (e === conflicto) return null
    throw e
  }
}

// ─── Rutas ───────────────────────────────────────────────────────────────────
/** POST /studio/photobook/generar  { sr_id, indices?, urgente?, trabajo_id? } */
export async function generarPhotobook(req, res) {
  const srId = String(req.body?.sr_id || '')
  if (!UUID.test(srId)) return res.status(400).json({ error: 'Falta el recordatorio' })
  const { urgente = false, trabajo_id: trabajoId } = req.body
  if (typeof urgente !== 'boolean' || (trabajoId !== undefined &&
      (!urgente || typeof trabajoId !== 'string' || !UUID.test(trabajoId) || req.body.indices !== undefined)))
    return res.status(400).json({ error: 'Verifica la versión y la selección del photobook.' })
  try {
    const item = await datosDelItem(srId)
    if (!item) return res.status(404).json({ error: 'Ese recordatorio no existe' })
    if (['CANCELADO', 'ENTREGADO'].includes(item.estado_servicio) || item.origen === 'REMOVIDO')
      return res.status(409).json({ error: 'Este pedido ya no está disponible.' })
    if (!ES_PHOTOBOOK.test(item.recordatorio || '') || /memorial|short|video|youtube/i.test(item.recordatorio))
      return res.status(422).json({ error: 'Por ahora Orbit Studio solo genera el photobook' })
    if (!item.mascota?.trim()) return res.status(422).json({ error: 'Completa el nombre de la mascota para la portada.' })
    if (urgente && !['PENDIENTE', 'EN_PROCESO'].includes(item.estado))
      return res.status(409).json({ error: 'Solo se puede adelantar un pedido pendiente o en proceso.' })
    if (urgente && !await permiteTaller(pool, item.servicio_id))
      return res.status(403).json({ error: 'Verifica la autorización para utilizar las fotos de este servicio.' })
    let seleccion
    if (!trabajoId) {
      const urls = item.imagenes_cliente_urls || []
      const indices = req.body.indices ?? urls.map((_, i) => i)
      if (!indicesValidos(indices, urls))
        return res.status(422).json({ error: 'Selecciona exactamente 29 fotos del pedido.' })
      const invalida = indices.find(i => !esFotoDelPedido(urls[i], item))
      if (invalida !== undefined) return res.status(422).json({ error: 'Revisa la foto ' + (invalida + 1) + '. Debe pertenecer a este pedido del portal.' })
      seleccion = { automatico: false, indices, fuente: fuente(item), estadoInicial: item.estado, ...(urgente ? { urgente } : {}) }
    }
    const trabajo = urgente
      ? await reservarUrgente(item, req.personal.id, seleccion, trabajoId)
      : await reservarLibro(pool, item, req.personal.id, seleccion)
    if (!trabajo) return res.status(409).json({ error: 'Ese photobook ya está en cola, ha cambiado o está en generación. Actualiza el pedido.' })
    if (urgente && sondeoUrgentes) void siguienteUrgente()
    res.json({ ok: true, id: trabajo.id })
  } catch (e) {
    log(MOD, 'generar:', e.message)
    res.status(500).json({ error: 'No se pudo iniciar la generación' })
  }
}

/** GET /studio/photobook/:id/archivo/:nombre → lámina o pliego elegido */
export async function archivoPhotobook(req, res) {
  const { id } = req.params
  // Las pestañas abiertas con el cliente anterior también deben pasar por
  // la elección y recibir únicamente el pliego de imprenta.
  const nombre = req.params.nombre.replace(/-libro\.pdf$/, '-pliego.pdf')
  if (!UUID.test(id) || !ARCHIVOS.has(nombre)) return res.status(404).json({ error: 'No existe' })
  const ruta = path.join(carpeta(id), nombre)
  if (nombre.endsWith('-pliego.pdf')) {
    try {
      const { rows } = await pool.query(
        "SELECT servicio_recordatorio_id, resultado->>'fuente' AS fuente FROM public.studio_trabajos WHERE id = $1 AND estado = 'LISTO' AND elegida = $2",
        [id, nombre.split('-')[0]])
      if (!rows[0]) return res.status(409).json({ error: 'Elige este diseño antes de descargar su pliego.' })
      if (rows[0].fuente) {
        const item = await datosDelItem(rows[0].servicio_recordatorio_id)
        if (!item || fuente(item) !== rows[0].fuente)
          return res.status(409).json({ error: 'El pedido cambió. Vuelve a generar y revisar el photobook antes de imprimir.' })
      }
    } catch { return res.status(500).json({ error: 'No se pudo verificar el diseño elegido.' }) }
  }
  if (!fs.existsSync(ruta)) return res.status(404).json({ error: 'Ese archivo ya no está. Vuelve a generar.' })
  res.setHeader('Content-Type', ARCHIVOS.get(nombre))
  res.setHeader('Cache-Control', 'private, no-store')
  if (req.query.descargar) res.setHeader('Content-Disposition', `attachment; filename="photobook-${nombre}"`)
  fs.createReadStream(ruta).on('error', () => res.destroy()).pipe(res)
}

/** POST /studio/photobook/:id/elegir  { variante } */
export async function elegirPhotobook(req, res) {
  const { id } = req.params
  const variante = String(req.body?.variante || '')
  if (!UUID.test(id) || !disponibles.includes(variante)) return res.status(400).json({ error: 'Elige uno de los diseños del pedido' })
  try {
    const { rowCount } = await pool.query(
      `UPDATE public.studio_trabajos
          SET elegida = $2, elegida_por = $3, elegida_at = now(), updated_at = now()
        WHERE id = $1 AND estado = 'LISTO' AND (resultado->'versiones') ? $2::text`,
      [id, variante, req.personal.id]
    )
    if (!rowCount) return res.status(409).json({ error: 'Ese diseño no está disponible en este pedido' })
    res.json({ ok: true })
  } catch (e) {
    log(MOD, 'elegir:', e.message)
    res.status(500).json({ error: 'No se pudo guardar la elección' })
  }
}
