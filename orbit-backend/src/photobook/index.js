// Photobook automático (Orbit Studio) — rutas y cola de generación.
//
// Pedido de David, 2026-12-21: «se reciben las imágenes seleccionadas por el
// cliente y Orbit nos genera el PDF ya listo para imprimir, con las fotos
// totalmente acomodadas, mejoradas de calidad, brillo y ajustes necesarios […]
// Orbit generaría 2 versiones para elegir una».
//
// El recorrido de un trabajo:
//   1. fotos.js     baja las fotos del portal y las mejora
//   2. curador.js   la IA dice dónde está la mascota y de qué va cada foto
//   3. motor.js     arma el libro en dos acomodos (A y B)
//   4. pdf.js       imprime, por cada versión: el libro página a página, el
//                   PLIEGO de imprenta (32 × 45, 2 caras) y una lámina de vista
//
// Va en una cola de UNO: un libro son ~30 fotos en memoria y seis renders de
// Chromium; dos a la vez dejarían al backend sin aire para lo demás.
//
// Nadie imprime sin mirar: el trabajo termina en LISTO con las dos versiones y
// una persona escoge (POST …/elegir). El estado del recordatorio en Producción
// NO se toca desde aquí.
import fs from 'fs'
import path from 'path'
import { pool, log } from '../db.js'
import { renderPdf, renderImagen } from '../pdf.js'
import { FUENTES_CSS, LOGO } from '../pdf-recursos.js'
import { componer, altoLamina, LAMINA, MIN_FOTOS, PLIEGO } from './motor.js'
import { descargar, preparar, esUrlDeFotos } from './fotos.js'
import { curar } from './curador.js'

const MOD = '[photobook]'
const DIR = process.env.STUDIO_DATA_DIR || path.join(process.env.MEMORIAL_DATA_DIR || '/data/memoriales', '..', 'studio')
const RENDER_MS = Number(process.env.STUDIO_RENDER_MS || 180000)
const ES_PHOTOBOOK = /photo\s*book|fotolibro|foto aventura|álbum|album/i   // el mismo patrón de src/lib/studio.js
const ARCHIVOS = {
  'A-lamina.jpg': 'image/jpeg', 'A-libro.pdf': 'application/pdf', 'A-pliego.pdf': 'application/pdf',
  'B-lamina.jpg': 'image/jpeg', 'B-libro.pdf': 'application/pdf', 'B-pliego.pdf': 'application/pdf',
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const VARIANTES = ['A', 'B']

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
    return { activo: true, nivel: 'equilibrado', instrucciones: '' }
  }
}

async function datosDelItem(srId) {
  const { rows } = await pool.query(
    `SELECT sr.id, sr.imagenes_cliente_urls, r.nombre AS recordatorio,
            m.nombre AS mascota, e.nombre AS especie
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

// ─── El trabajo ──────────────────────────────────────────────────────────────
async function generar(id) {
  const { rows } = await pool.query(`SELECT servicio_recordatorio_id FROM public.studio_trabajos WHERE id = $1`, [id])
  if (!rows[0]) return
  const item = await datosDelItem(rows[0].servicio_recordatorio_id)
  if (!item) throw new Error('El recordatorio ya no existe')
  const urls = (item.imagenes_cliente_urls || []).filter(esUrlDeFotos)
  const avisos = []

  // 1) Bajar y mejorar. Una foto que no se puede leer no detiene el libro.
  const fotos = []
  for (let i = 0; i < urls.length; i++) {
    await marcar(id, { estado: 'GENERANDO', progreso: `Mejorando las fotos (${i + 1} de ${urls.length})` })
    try {
      fotos.push({ id: i + 1, ...(await preparar(await descargar(urls[i]))) })
    } catch (e) {
      avisos.push(`La foto ${i + 1} no se pudo usar: ${e.message}`)
      log(MOD, id, `foto ${i + 1} descartada:`, e.message)
    }
  }
  if (fotos.length < MIN_FOTOS)
    throw new Error(`Solo ${fotos.length} foto${fotos.length === 1 ? '' : 's'} se pudo usar y el photobook necesita al menos ${MIN_FOTOS}`)

  // 2) Curador.
  const cfg = await configCurador()
  await marcar(id, { progreso: cfg.activo ? 'El Curador está mirando las fotos' : 'Curador apagado: encuadre centrado' })
  const lecturas = await curar(fotos, {
    ...cfg, mascota: item.mascota, especie: item.especie,
    alAvanzar: (n, t) => marcar(id, { progreso: `El Curador está mirando las fotos (${n} de ${t})` }).catch(() => {}),
  })
  fotos.forEach((f, i) => Object.assign(f, lecturas[i]))
  const sinIa = lecturas.filter(l => l.origen !== 'ia').length
  if (!cfg.activo) avisos.push('El Curador está apagado: las fotos van con encuadre centrado y sin capítulos.')
  else if (sinIa) avisos.push(`${sinIa} foto${sinIa === 1 ? '' : 's'} sin lectura de la IA: va${sinIa === 1 ? '' : 'n'} con encuadre centrado. Revísala${sinIa === 1 ? '' : 's'}.`)

  // 3) y 4) Dos acomodos, tres archivos cada uno.
  fs.mkdirSync(carpeta(id), { recursive: true })
  const recursos = { fuentesCss: FUENTES_CSS, logo: LOGO }
  const versiones = {}
  for (const v of VARIANTES) {
    await marcar(id, { progreso: `Armando la versión ${v}` })
    const libro = componer({ fotos, variante: v, datos: { nombre: item.mascota }, recursos })
    const guardar = (nombre, buf) => fs.promises.writeFile(path.join(carpeta(id), `${v}-${nombre}`), buf)
    await guardar('lamina.jpg', await renderImagen({ html: libro.lamina, ancho: LAMINA.ancho, alto: altoLamina(libro.paginas.length), timeoutMs: RENDER_MS }))
    await marcar(id, { progreso: `Imprimiendo la versión ${v}` })
    await guardar('libro.pdf', await renderPdf({ html: libro.html, timeoutMs: RENDER_MS }))
    await guardar('pliego.pdf', await renderPdf({ html: libro.pliego, timeoutMs: RENDER_MS }))
    const cortes = libro.informe.filter(x => x.perdida > 0.15)
    const flojas = libro.informe.filter(x => x.dpi < 150)
    versiones[v] = {
      paginas: libro.paginas.length,
      plan: libro.paginas.map(p => ({ n: p.n, tipo: p.layout || p.tipo, cap: p.cap || null, fotos: p.fotos.map(f => f.id) })),
      sobrantes: libro.sobrantes.map(f => f.id),
      cortes: cortes.map(x => ({ pag: x.pag, foto: x.foto })),
      baja_resolucion: flojas.map(x => ({ pag: x.pag, foto: x.foto, dpi: x.dpi })),
    }
  }
  if (versiones.A.sobrantes.length)
    avisos.push(`Llegaron ${fotos.length} fotos y caben ${fotos.length - versiones.A.sobrantes.length}: quedaron por fuera las de menor nota.`)

  await marcar(id, {
    estado: 'LISTO', progreso: null, error: null,
    resultado: {
      mascota: item.mascota, fotos: fotos.length, recibidas: urls.length, avisos, versiones,
      pliego_mm: [PLIEGO.w, PLIEGO.h], curador: { activo: cfg.activo, nivel: cfg.nivel, sin_lectura: sinIa },
    },
  })
  log(MOD, id, `listo: ${fotos.length} fotos, ${versiones.A.paginas} páginas`)
  await borrarAnteriores(rows[0].servicio_recordatorio_id, id)
}

/** Cada libro pesa ~40 MB: al terminar uno nuevo se borran los archivos de los anteriores del mismo ítem. */
async function borrarAnteriores(srId, actual) {
  try {
    const { rows } = await pool.query(
      `SELECT id FROM public.studio_trabajos WHERE servicio_recordatorio_id = $1 AND id <> $2`, [srId, actual])
    for (const r of rows) await fs.promises.rm(carpeta(r.id), { recursive: true, force: true })
  } catch (e) { log(MOD, 'limpieza:', e.message) }
}

// ─── Cola de uno ─────────────────────────────────────────────────────────────
const cola = []
let ocupado = false
async function atender() {
  if (ocupado) return
  ocupado = true
  try {
    for (let id; (id = cola.shift());) {
      try { await generar(id) }
      catch (e) {
        log(MOD, id, 'falló:', e.message)
        await marcar(id, { estado: 'ERROR', progreso: null, error: String(e.message || e).slice(0, 500) }).catch(() => {})
      }
    }
  } finally { ocupado = false }
}

/** Al arrancar: lo que quedó a medias por un reinicio se marca, no se deja colgado. */
export async function recuperarPhotobooks() {
  try {
    const { rowCount } = await pool.query(
      `UPDATE public.studio_trabajos
          SET estado = 'ERROR', progreso = NULL, updated_at = now(),
              error = 'El servidor se reinició mientras se generaba. Vuelve a generar.'
        WHERE estado IN ('EN_COLA', 'GENERANDO')`)
    if (rowCount) log(MOD, `${rowCount} trabajo(s) a medias marcados como error`)
  } catch (e) {
    // Sin la migración 257 la tabla no existe: el resto del backend sigue igual.
    log(MOD, 'recuperación omitida:', e.message)
  }
}

// ─── Rutas ───────────────────────────────────────────────────────────────────
/** POST /studio/photobook/generar  { sr_id } */
export async function generarPhotobook(req, res) {
  const srId = String(req.body?.sr_id || '')
  if (!UUID.test(srId)) return res.status(400).json({ error: 'Falta el recordatorio' })
  try {
    const item = await datosDelItem(srId)
    if (!item) return res.status(404).json({ error: 'Ese recordatorio no existe' })
    if (!ES_PHOTOBOOK.test(item.recordatorio || ''))
      return res.status(422).json({ error: 'Por ahora Orbit Studio solo genera el photobook' })
    const n = (item.imagenes_cliente_urls || []).filter(esUrlDeFotos).length
    if (n < MIN_FOTOS)
      return res.status(422).json({ error: `Hay ${n} foto${n === 1 ? '' : 's'} y el photobook necesita al menos ${MIN_FOTOS}` })
    const { rows } = await pool.query(
      `INSERT INTO public.studio_trabajos (servicio_recordatorio_id, pieza, estado, progreso, creado_por)
       VALUES ($1, 'photobook', 'EN_COLA', 'En cola', $2)
       ON CONFLICT (servicio_recordatorio_id) WHERE estado IN ('EN_COLA', 'GENERANDO') DO NOTHING
       RETURNING id`,
      [srId, req.personal.id]
    )
    if (!rows[0]) return res.status(409).json({ error: 'Ese photobook ya se está generando' })
    cola.push(rows[0].id)
    atender()
    res.json({ ok: true, id: rows[0].id })
  } catch (e) {
    log(MOD, 'generar:', e.message)
    res.status(500).json({ error: 'No se pudo iniciar la generación' })
  }
}

/** GET /studio/photobook/:id/archivo/:nombre  → A-lamina.jpg · A-libro.pdf · A-pliego.pdf (y B-…) */
export async function archivoPhotobook(req, res) {
  const { id, nombre } = req.params
  if (!UUID.test(id) || !ARCHIVOS[nombre]) return res.status(404).json({ error: 'No existe' })
  const ruta = path.join(carpeta(id), nombre)
  if (!fs.existsSync(ruta)) return res.status(404).json({ error: 'Ese archivo ya no está. Vuelve a generar.' })
  res.setHeader('Content-Type', ARCHIVOS[nombre])
  res.setHeader('Cache-Control', 'private, max-age=3600')
  if (req.query.descargar) res.setHeader('Content-Disposition', `attachment; filename="photobook-${nombre}"`)
  fs.createReadStream(ruta).pipe(res)
}

/** POST /studio/photobook/:id/elegir  { variante: 'A' | 'B' } */
export async function elegirPhotobook(req, res) {
  const { id } = req.params
  const variante = String(req.body?.variante || '')
  if (!UUID.test(id) || !VARIANTES.includes(variante)) return res.status(400).json({ error: 'Elige la versión A o la B' })
  try {
    const { rowCount } = await pool.query(
      `UPDATE public.studio_trabajos
          SET elegida = $2, elegida_por = $3, elegida_at = now(), updated_at = now()
        WHERE id = $1 AND estado = 'LISTO'`,
      [id, variante, req.personal.id]
    )
    if (!rowCount) return res.status(409).json({ error: 'Ese photobook todavía no está listo' })
    res.json({ ok: true })
  } catch (e) {
    log(MOD, 'elegir:', e.message)
    res.status(500).json({ error: 'No se pudo guardar la elección' })
  }
}
