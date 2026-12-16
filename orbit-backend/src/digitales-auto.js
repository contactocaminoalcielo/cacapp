// Digitales automáticos (migración 251).
//
//   fotos de la familia ──► memorial + short se generan solos (job, cada 10 min)
//                      ──► el agente Director mira fotogramas, deja observaciones
//                          y redacta la descripción con la que se va a publicar
//                      ──► una persona aprueba ──► se publica sola
//                          (memorial → Instagram · short → YouTube, por cine-api)
//                      ──► el envío por plantilla ya existente toma los enlaces.
//
// El video conmemorativo NO pasa por aquí: lo produce y lo publica cine-orbit.
// El dictamen del Director es una opinión visible al aprobar; hoy no aprueba ni
// frena nada por sí solo.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pool, log } from './db.js'
import { llamarClaude } from './ia.js'
import {
  cargarConfigDigitales, uuidOrNull, generarMemorial, aprobarMemorial, encolarRender,
} from './digitales.js'
import { publicarInstagram, igConfigurado } from './digitales-ig.js'

const DATA_DIR = process.env.MEMORIAL_DATA_DIR || '/data/memoriales'
const MAX_FOTOS = 6
const AUTO = ['MEMORIAL', 'SHORT']

const limpio = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max)
const mapaDe = cfg => (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}

// ── Short: qué fotos y qué textos lleva ─────────────────────────────────────
// `filas` = servicio_recordatorios vivos del servicio. Van primero las fotos del
// propio short, luego las del video y después el resto, sin repetir. Cada foto
// se acompaña de la «Cualidad» que la familia escribió en su misma posición.
export function armarShort(filas, mapa = {}, fraseDefecto = 'Siempre en nuestro corazón') {
  const peso = f => (f.rec === String(mapa.SHORT || '') ? 0 : f.rec === String(mapa.VIDEO || '') ? 1 : 2)
  const orden = [...filas].sort((a, b) => peso(a) - peso(b))
  const photos = [], captions = []
  let frase = ''
  for (const f of orden) {
    const urls = [...(Array.isArray(f.imagenes_cliente_urls) ? f.imagenes_cliente_urls : []), f.imagen_cliente_url]
    const cual = Array.isArray(f.datos_cliente?.Cualidad) ? f.datos_cliente.Cualidad : []
    urls.forEach((u, i) => {
      if (typeof u !== 'string' || !/^https:\/\//i.test(u) || photos.includes(u) || photos.length >= MAX_FOTOS) return
      photos.push(u)
      const c = limpio(cual[i], 200)
      captions.push(c.length <= 42 ? c : '')   // una cualidad es corta; un párrafo no cabe sobre la foto
    })
    if (!frase) {
      const fr = (Array.isArray(f.datos_cliente?.['Frase o leyenda']) ? f.datos_cliente['Frase o leyenda'] : [])
        .map(t => limpio(t, 400)).find(t => t && t.length <= 110)
      if (fr) frase = fr
    }
  }
  return { photos, captions, frase: frase || fraseDefecto }
}

export async function generarShort({ servicioId, personalId, auto = false }) {
  if (!uuidOrNull(servicioId)) return { status: 422, body: { error: 'Servicio inválido' } }
  const client = await pool.connect()
  let piezaId, payload
  try {
    await client.query('BEGIN')
    const cfg = await cargarConfigDigitales(client)
    const mapa = mapaDe(cfg)
    const { rows: [svc] } = await client.query(
      `SELECT s.estado, s.fecha_imagenes_recibidas,
              to_char(s.fecha_ingreso, 'FMDD · FMMM · YYYY') AS fecha_texto, m.nombre AS mascota
       FROM public.servicios s JOIN public.mascotas m ON m.id_mascota = s.mascota_id
       WHERE s.id = $1 FOR UPDATE OF s`, [servicioId])
    const fuera = e => client.query('ROLLBACK').then(() => ({ status: e[0], body: { error: e[1] } }))
    if (!svc) return fuera([404, 'Servicio no encontrado'])
    if (svc.estado === 'CANCELADO') return fuera([422, 'El servicio está cancelado.'])
    if (!svc.fecha_imagenes_recibidas) return fuera([422, 'Aún no se han recibido las imágenes del cliente.'])

    const { rows: filas } = await client.query(
      `SELECT sr.recordatorio_id::text AS rec, sr.estado, sr.imagen_cliente_url, sr.imagenes_cliente_urls, sr.datos_cliente
       FROM public.servicio_recordatorios sr
       WHERE sr.servicio_id = $1 AND COALESCE(sr.origen, '') <> 'REMOVIDO'
       ORDER BY sr.created_at`, [servicioId])
    const delShort = filas.filter(f => f.rec === String(mapa.SHORT || ''))
    if (delShort.length && delShort.every(f => f.estado === 'NA')) return fuera([422, 'El cliente indicó que no desea el short.'])

    const { rows: [previa] } = await client.query(
      `SELECT estado FROM public.piezas_digitales WHERE servicio_id = $1 AND tipo = 'SHORT'`, [servicioId])
    if (previa && ['PUBLICADO', 'PUBLICANDO', 'GENERANDO'].includes(previa.estado))
      return fuera([409, previa.estado === 'GENERANDO' ? 'El short ya se está generando.' : 'El short ya está publicado. Descártalo antes de volver a generarlo.'])

    const partes = armarShort(filas.filter(f => f.estado !== 'NA'), mapa, limpio(cfg.short_frase, 110) || undefined)
    if (!partes.photos.length) return fuera([422, 'No hay fotos del cliente para armar el short.'])

    const { rows: [up] } = await client.query(
      `INSERT INTO public.piezas_digitales
         (servicio_id, tipo, plataforma, estado, mascota_nombre, fecha_texto, formato, intentos, generado_por, generado_auto)
       VALUES ($1, 'SHORT', 'YOUTUBE', 'GENERANDO', $2, $3, '1080x1920', 1, $4, $5)
       ON CONFLICT (servicio_id, tipo) DO UPDATE SET
         estado = 'GENERANDO', plataforma = 'YOUTUBE', mascota_nombre = EXCLUDED.mascota_nombre,
         fecha_texto = EXCLUDED.fecha_texto, formato = EXCLUDED.formato,
         intentos = public.piezas_digitales.intentos + 1, generado_por = EXCLUDED.generado_por,
         generado_auto = EXCLUDED.generado_auto, url_publica = NULL, archivo_path = NULL,
         revision_ia = NULL, revision_ia_en = NULL, alerta = NULL, descripcion = NULL,
         error = NULL, updated_at = now()
       RETURNING id`,
      [servicioId, svc.mascota, svc.fecha_texto, uuidOrNull(personalId), auto])
    piezaId = up.id
    payload = { compositionId: 'Short', name: svc.mascota, date: svc.fecha_texto, ...partes }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }

  encolarRender(piezaId, payload).catch(err => log('[digitales-auto] render short ERROR', err.message))
  return { status: 200, body: { ok: true, id: piezaId, estado: 'GENERANDO' } }
}

// ── Job: generar solos al llegar las fotos ──────────────────────────────────
// Un servicio entra una sola vez por pieza: si la generación se rechaza queda
// una pieza en ERROR con el motivo (visible en Digitales) y no se reintenta sola.
export async function jobGenerarDigitales({ dryRun = false } = {}) {
  const cfg = await cargarConfigDigitales()
  if (cfg.auto_generar_activo !== true) return { activo: false, generados: [] }
  const desde = Date.parse(cfg.auto_generar_desde)
  if (!Number.isFinite(desde)) return { activo: false, error: 'auto_generar_desde no es una fecha válida', generados: [] }
  const mapa = mapaDe(cfg)
  const max = Math.min(10, Math.max(1, parseInt(cfg.auto_generar_max_por_corrida) || 2))

  const { rows } = await pool.query(
    `SELECT s.id AS servicio_id, t.tipo
     FROM public.servicios s
     CROSS JOIN (VALUES ('MEMORIAL', $2::uuid), ('SHORT', $3::uuid)) AS t(tipo, rec)
     WHERE s.fecha_imagenes_recibidas >= $1 AND s.estado <> 'CANCELADO' AND t.rec IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.servicio_recordatorios sr
                   WHERE sr.servicio_id = s.id AND sr.recordatorio_id = t.rec
                     AND COALESCE(sr.origen, '') <> 'REMOVIDO' AND sr.estado <> 'NA')
       AND NOT EXISTS (SELECT 1 FROM public.piezas_digitales p WHERE p.servicio_id = s.id AND p.tipo = t.tipo)
       AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e
                       WHERE e.servicio_id = s.id AND COALESCE(e.estado, 'ENVIADO') = 'ENVIADO')
     ORDER BY s.fecha_imagenes_recibidas, s.id, t.tipo
     LIMIT $4`,
    [new Date(desde), uuidOrNull(mapa.MEMORIAL), uuidOrNull(mapa.SHORT), max * 2])
  if (dryRun) return { activo: true, dry: true, generados: rows }

  const generados = []
  for (const { servicio_id: servicioId, tipo } of rows) {
    let r
    try {
      r = tipo === 'MEMORIAL'
        ? await generarMemorial({ servicioId, personalId: null })
        : await generarShort({ servicioId, personalId: null, auto: true })
    } catch (e) { r = { status: 500, body: { error: e.message } } }
    if (r.status === 200) {
      await pool.query(`UPDATE public.piezas_digitales SET generado_auto = true WHERE id = $1`, [r.body.id])
    } else {
      await pool.query(
        `INSERT INTO public.piezas_digitales (servicio_id, tipo, plataforma, estado, error, generado_auto)
         VALUES ($1, $2, $3, 'ERROR', $4, true) ON CONFLICT (servicio_id, tipo) DO NOTHING`,
        [servicioId, tipo, tipo === 'MEMORIAL' ? 'INSTAGRAM' : 'YOUTUBE',
          ('No se generó solo: ' + (r.body?.error || 'error')).slice(0, 500)])
    }
    generados.push({ servicio_id: servicioId, tipo, ok: r.status === 200, error: r.status === 200 ? undefined : r.body?.error })
  }
  if (generados.length) log('[digitales-auto] generación automática', JSON.stringify(generados))
  return { activo: true, generados }
}

// ── Descripciones ───────────────────────────────────────────────────────────
// Sin IA también hay variedad: aperturas × cierres × etiquetas al azar. Sirve de
// respaldo cuando la revisión con IA está apagada o falla.
const APERTURAS = [
  'Hoy recordamos a {m} con todo el cariño que dejó a su paso.',
  '{m} llenó de alegría cada rincón de su hogar.',
  'Hay huellas que no se borran. Las de {m} son de esas.',
  'Gracias, {m}, por tantos días de compañía y ternura.',
  'El amor de {m} sigue presente en cada recuerdo.',
  '{m} fue familia, y la familia se queda para siempre.',
  'Un homenaje sencillo para {m}, que dio tanto sin pedir nada.',
  'Quienes conocieron a {m} saben cuánto amor cabía en su mirada.',
]
const CIERRES = [
  'Siempre en nuestro corazón. 🕊️',
  'Su recuerdo camina con nosotros. 🐾',
  'Que su memoria sea abrigo y consuelo. 🤍',
  'Acompañamos a su familia con respeto y cariño. 🕊️',
  'Hasta siempre, con gratitud. 🐾',
  'Un abrazo a quienes hoy lo extrañan. 🤍',
]
const ETIQUETAS = ['#MascotasQueDejanHuella', '#AmorDeMascota', '#HuellasEnElCorazon', '#SiempreContigo',
  '#HomenajeAMascotas', '#Bogota', '#Perros', '#Gatos', '#FamiliaMultiespecie']

export function descripcionDePlantilla(mascota, tipo, azar = Math.random) {
  const elige = arr => arr[Math.floor(azar() * arr.length) % arr.length]
  const extra = [...ETIQUETAS].sort(() => azar() - 0.5).slice(0, 3)
  const tags = ['#CaminoAlCielo', ...(tipo === 'SHORT' ? ['#Shorts'] : []), ...extra]
  return `${elige(APERTURAS).replaceAll('{m}', mascota || 'esta mascota')}\n${elige(CIERRES)}\n\n${tags.join(' ')}`
}

const ENFOQUES = ['la gratitud por los años compartidos', 'la compañía incondicional', 'la huella que deja en su familia',
  'los momentos alegres y cotidianos', 'el descanso y la paz', 'el vínculo único entre una mascota y su hogar',
  'la ternura de los pequeños gestos', 'el recuerdo que acompaña y consuela']

const SISTEMA = `Eres el Director del equipo audiovisual de Camino al Cielo, funeraria de mascotas en Bogotá.
Revisas piezas conmemorativas (memorial y short) antes de que una persona las apruebe y se publiquen en redes.
Tono de la marca: cálido, sobrio y respetuoso; nunca comercial ni dramático.
Respondes SOLO con un objeto JSON válido, sin texto alrededor.`

export function promptDirector({ tipo, mascota, textos = [], enfoque }) {
  const red = tipo === 'SHORT' ? 'YouTube Shorts' : 'Instagram'
  return `Pieza: ${tipo === 'SHORT' ? 'short vertical' : 'memorial'} de «${mascota}», para ${red}.
Recibes fotogramas de la pieza ya terminada, en orden.
Textos que aparecen en pantalla: ${textos.length ? textos.map(t => `«${t}»`).join(' · ') : '(solo el nombre)'}

Revisa, mirando los fotogramas:
1. Ortografía y tildes de los textos en pantalla (el nombre propio de la mascota se respeta tal cual).
2. Que la mascota se vea completa y bien: ni cortada, ni oscura, ni borrosa, ni tapada por un texto.
3. Que ningún texto se salga del cuadro o quede ilegible.
4. Si aparece alguna persona (rostro o cuerpo reconocible) en las imágenes.

Luego redacta la descripción para publicar en ${red}: 2 a 3 frases breves centradas en ${enfoque},
nombrando a ${mascota}, sin mencionar a la familia por nombre, sin datos personales, sin la causa de la muerte
y sin vender nada. Máximo 2 emojis. Termina con una línea aparte de 4 o 5 etiquetas que incluya #CaminoAlCielo${tipo === 'SHORT' ? ' y #Shorts' : ''}.
No empieces con «En memoria de» ni con «Hoy».

Formato exacto:
{"veredicto":"APROBAR" o "REVISAR","observaciones":["hasta 4 frases cortas y concretas; vacío si todo está bien"],"personas":true o false,"descripcion":"texto"}`
}

// Lee la respuesta del Director. Cualquier cosa que no sea el JSON esperado se
// descarta entera: es preferible «sin revisión» a un dictamen inventado.
export function leerDictamen(texto) {
  const m = /\{[\s\S]*\}/.exec(String(texto || ''))
  if (!m) return null
  let j
  try { j = JSON.parse(m[0]) } catch { return null }
  if (!['APROBAR', 'REVISAR'].includes(j.veredicto)) return null
  const observaciones = (Array.isArray(j.observaciones) ? j.observaciones : [])
    .map(o => limpio(o, 220)).filter(Boolean).slice(0, 4)
  const descripcion = typeof j.descripcion === 'string' ? j.descripcion.trim().slice(0, 1500) : ''
  return {
    veredicto: observaciones.length ? j.veredicto : 'APROBAR',
    observaciones, personas: j.personas === true, descripcion,
  }
}

const correr = (cmd, args, ms = 60000) => new Promise((resolve, reject) => {
  const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = '', err = ''
  const t = setTimeout(() => { c.kill('SIGKILL'); reject(new Error(cmd + ' tardó demasiado')) }, ms)
  c.stdout.on('data', d => { out += d }); c.stderr.on('data', d => { err += d })
  c.on('error', e => { clearTimeout(t); reject(e) })
  c.on('close', code => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(err.slice(-300) || `${cmd} salió con ${code}`)) })
})

// Fotogramas repartidos por la pieza, reducidos (540 px de ancho) para que la
// revisión cueste poco. Devuelve bloques de imagen listos para Claude.
export async function fotogramas(archivo, n = 4) {
  const dur = parseFloat(await correr('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', archivo]))
  if (!(dur > 0)) throw new Error('No se pudo leer la duración del video')
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'director-'))
  try {
    const bloques = []
    for (let i = 0; i < n; i++) {
      const t = (dur * (i + 0.7) / n).toFixed(2)
      const out = path.join(dir, `${i}.jpg`)
      await correr('ffmpeg', ['-v', 'error', '-y', '-ss', t, '-i', archivo, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '5', out])
      bloques.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await fs.promises.readFile(out)).toString('base64') } })
    }
    return bloques
  } finally { fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

async function textosEnPantalla(pieza) {
  if (pieza.tipo !== 'SHORT') return [pieza.mascota_nombre, pieza.fecha_texto].filter(Boolean)
  const cfg = await cargarConfigDigitales()
  const { rows } = await pool.query(
    `SELECT sr.recordatorio_id::text AS rec, sr.imagen_cliente_url, sr.imagenes_cliente_urls, sr.datos_cliente
     FROM public.servicio_recordatorios sr
     WHERE sr.servicio_id = $1 AND COALESCE(sr.origen, '') <> 'REMOVIDO' AND sr.estado <> 'NA'
     ORDER BY sr.created_at`, [pieza.servicio_id])
  const p = armarShort(rows, mapaDe(cfg), limpio(cfg.short_frase, 110) || undefined)
  return [pieza.mascota_nombre, ...p.captions.filter(Boolean), p.frase].filter(Boolean)
}

// Piezas recién generadas: descripción siempre; dictamen del Director solo si
// la revisión con IA está encendida. Una pieza se revisa una sola vez.
export async function revisarPendientes({ max = 2 } = {}) {
  const cfg = await cargarConfigDigitales()
  const conIA = cfg.revision_ia_activa === true && !!process.env.CLAUDE_KEY
  const { rows } = await pool.query(
    `SELECT id, servicio_id, tipo, mascota_nombre, fecha_texto, archivo_path, descripcion
     FROM public.piezas_digitales
     WHERE estado = 'GENERADO' AND tipo = ANY($1) AND archivo_path IS NOT NULL
       AND (descripcion IS NULL OR ($2 AND revision_ia IS NULL))
     ORDER BY generado_en NULLS LAST LIMIT $3`, [AUTO, conIA, max])
  const hechos = []
  for (const p of rows) {
    let dictamen = null
    if (conIA) {
      try {
        const imagenes = await fotogramas(path.join(DATA_DIR, p.archivo_path))
        const enfoque = ENFOQUES[Math.floor(Math.random() * ENFOQUES.length)]
        const prompt = promptDirector({ tipo: p.tipo, mascota: p.mascota_nombre, textos: await textosEnPantalla(p), enfoque })
        const leido = leerDictamen(await llamarClaude({
          system: SISTEMA, content: [...imagenes, { type: 'text', text: prompt }], maxTokens: 1500, canal: 'DIGITALES',
        }))
        dictamen = leido || { veredicto: 'SIN_REVISION', observaciones: ['El agente no devolvió un dictamen legible.'], personas: false, descripcion: '' }
      } catch (e) {
        log('[digitales-auto] Director ERROR', p.id, e.message)
        dictamen = { veredicto: 'SIN_REVISION', observaciones: [('No se pudo revisar: ' + e.message).slice(0, 220)], personas: false, descripcion: '' }
      }
    }
    const descripcion = p.descripcion || dictamen?.descripcion || descripcionDePlantilla(p.mascota_nombre, p.tipo)
    const { descripcion: _d, ...guardado } = dictamen || {}
    await pool.query(
      `UPDATE public.piezas_digitales
       SET descripcion = $2,
           revision_ia = COALESCE($3::jsonb, revision_ia),
           revision_ia_en = CASE WHEN $3::jsonb IS NULL THEN revision_ia_en ELSE now() END,
           alerta = CASE WHEN $4 THEN 'Aparecen personas en las imágenes. Míralo antes de aprobar.' ELSE alerta END,
           updated_at = now()
       WHERE id = $1 AND estado = 'GENERADO'`,
      [p.id, descripcion, dictamen ? JSON.stringify(guardado) : null, dictamen?.personas === true])
    hechos.push({ id: p.id, tipo: p.tipo, veredicto: dictamen?.veredicto || null })
  }
  return hechos
}

export async function guardarDescripcion({ id, descripcion, otra = false }) {
  const { rows: [p] } = await pool.query(
    `SELECT estado, tipo, mascota_nombre FROM public.piezas_digitales WHERE id = $1`, [id])
  if (!p) return { status: 404, body: { error: 'Pieza no encontrada' } }
  if (!['GENERADO', 'APROBADO'].includes(p.estado))
    return { status: 422, body: { error: 'La descripción solo se cambia antes de publicar.' } }
  const texto = otra ? descripcionDePlantilla(p.mascota_nombre, p.tipo) : String(descripcion || '').trim()
  if (!texto || texto.length > 2000) return { status: 422, body: { error: 'Escribe una descripción de hasta 2000 caracteres.' } }
  await pool.query(`UPDATE public.piezas_digitales SET descripcion = $2, updated_at = now() WHERE id = $1`, [id, texto])
  return { status: 200, body: { ok: true, descripcion: texto } }
}

// Un solo «Aprobar»: el memorial se aprueba y sale a Instagram; el short queda
// aprobado y la pantalla lo manda a YouTube por cine-api (que es quien tiene la
// cuenta del canal). Si Instagram no está configurado, queda aprobado y se avisa.
export async function aprobarYPublicar({ id, personalId }) {
  const { rows: [p] } = await pool.query(`SELECT tipo, estado FROM public.piezas_digitales WHERE id = $1`, [id])
  if (!p) return { status: 404, body: { error: 'Pieza no encontrada' } }
  if (p.tipo === 'SHORT') {
    if (!['GENERADO', 'APROBADO'].includes(p.estado))
      return { status: 422, body: { error: 'Solo se aprueba un short ya generado.' } }
    await pool.query(
      `UPDATE public.piezas_digitales SET estado = 'APROBADO', aprobado_por = $2, aprobado_en = now(), updated_at = now() WHERE id = $1`,
      [id, uuidOrNull(personalId)])
    return { status: 200, body: { ok: true, siguiente: 'YOUTUBE' } }
  }
  if (p.tipo !== 'MEMORIAL') return { status: 422, body: { error: 'El video se aprueba en Videos.' } }
  const a = await aprobarMemorial({ id, personalId })
  if (a.status !== 200) return a
  if (!igConfigurado())
    return { status: 200, body: { ok: true, publicado: false, aviso: 'Aprobado. Instagram no está conectado: publícalo a mano y pega el enlace.' } }
  const pub = await publicarInstagram({ id, personalId })
  if (pub.status !== 200)
    return { status: 200, body: { ok: true, publicado: false, aviso: 'Aprobado, pero Instagram no lo recibió: ' + (pub.body?.error || 'error') } }
  return { status: 200, body: { ok: true, publicado: true, ...pub.body } }
}
