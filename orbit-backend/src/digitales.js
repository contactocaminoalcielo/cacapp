// Digitales — piezas digitales publicables por servicio (evolución de memorial.js).
// MEMORIAL: Herbario nocturno → revisión privada. VIDEO y SHORT tienen sus propias colas.
// Envío al cliente: registrado en digitales_envios + marca ENTREGADO los
// servicio_recordatorios digitales correspondientes.
// Diseño: docs/Modulo_Digitales_Diseno.md · Migración: 035_digitales.sql
import { fotoUnica, fechaLarga } from '../memorial/datos.mjs'
import { normalizarAjuste } from '../memorial/encuadre.mjs'
import { coordinar, lote, restantes } from '../memorial/noche.mjs'
import { photobooksNocturnos, ejecutarPhotobook } from './photobook/index.js'
import { candidatosSQL, corte, iniciarCola } from '../memorial/cola.mjs'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { pool, log } from './db.js'
import { medirEtapa } from './rendimiento.js'
import { estadoIG, permisoSQL } from './ig-permisos.js'
import { accesoFamilia, corteFamilia, enlaceFamilia, validarEnlace, codigoFamilia, leerCodigo, verificaCodigo } from './entrega-memorial.js'
import {
  enviarPlantillaGenerica, consultarEstadoMensajeOperativo, transporteWhatsAppOperativo,
} from './whatsapp.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const RENDER_ENTRY = path.join(__dirname, '..', 'memorial', 'render.mjs')
const APP_ROOT = path.join(__dirname, '..')
const DATA_DIR = process.env.MEMORIAL_DATA_DIR || '/data/memoriales'
// Sin respaldo fijo: un secreto conocido dejaría firmar enlaces a cualquiera (SEC-110).
const SIGN_SECRET = process.env.MEMORIAL_SIGN_SECRET || process.env.JWT_SECRET
if (!SIGN_SECRET) throw new Error('Falta MEMORIAL_SIGN_SECRET o JWT_SECRET')
// Base pública del API (nginx /api → backend) — para URLs que Meta debe poder descargar.
const PUBLIC_API_BASE = process.env.PUBLIC_API_BASE || 'https://orbit.orbitacac.com/api'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export function uuidOrNull(v) {
  if (!v) return null
  const s = String(v)
  return UUID_RE.test(s) ? s : null
}

const TIPOS = ['MEMORIAL', 'VIDEO', 'SHORT']

const CONFIG_DEFAULTS = {
  activo: true,
  planes_excluidos: ['ANGEL', 'DESAMPARADO'],
  formato: '1080x1350',
  frase: 'Siempre en nuestro corazón',
}

async function cargarConfig(client) {
  const cfg = { ...CONFIG_DEFAULTS }
  const { rows } = await client.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = 'MEMORIAL'`
  )
  rows.forEach(r => { cfg[r.clave] = r.valor })
  return cfg
}

export async function cargarConfigDigitales(client = pool) {
  const cfg = {}
  const { rows } = await client.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = 'DIGITALES'`
  )
  rows.forEach(r => { cfg[r.clave] = r.valor })
  return cfg
}

// El cliente carga una foto por recordatorio: la del memorial es la del
// recordatorio mapeado en recordatorios_tipo.MEMORIAL. Si ese recordatorio no
// trae foto, se cae a la primera imagen que haya enviado.
async function recordatorioMemorial(client) {
  const cfg = await cargarConfigDigitales(client)
  const mapa = (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}
  return uuidOrNull(mapa.MEMORIAL)
}

// Fragmento reutilizable: foto del servicio, priorizando la del memorial.
// `pRec` es el placeholder ($1, $2…) que lleva el recordatorio del memorial.
function fotoLateral(pRec) {
  return `LEFT JOIN LATERAL (
         SELECT COALESCE(NULLIF(sr.imagen_cliente_url,''), sr.imagenes_cliente_urls[1]) AS foto_url,
                CASE WHEN sr.recordatorio_id = ${pRec}::uuid
                  THEN COALESCE(NULLIF(sr.imagen_cliente_url,''), sr.imagenes_cliente_urls[1]) END AS foto_memorial
         FROM public.servicio_recordatorios sr
         WHERE sr.servicio_id = s.id
           AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado <> 'NA'
           AND (NULLIF(sr.imagen_cliente_url,'') IS NOT NULL
                OR COALESCE(array_length(sr.imagenes_cliente_urls, 1), 0) > 0)
         ORDER BY (sr.recordatorio_id = ${pRec}::uuid) DESC NULLS LAST, sr.created_at ASC
         LIMIT 1
       ) f ON true`
}

// El cliente puede decir "no deseo este recordatorio" en el portal de imágenes:
// esa fila queda en `servicio_recordatorios.estado = 'NA'` (ver imagenes.js). Un
// digital declinado NO se genera ni se envía, pero SÍ se muestra en el módulo
// como "el cliente no lo desea" — antes desaparecía sin explicación del pipeline
// y seguía apareciendo con botón "Generar" en Por generar.
// Un recordatorio cuenta como declinado solo si TODAS sus filas vivas están en
// 'NA' (un servicio puede llevar el mismo recordatorio dos veces).
function declinadosLateral(pRecIds, alias = 'na') {
  return `LEFT JOIN LATERAL (
         SELECT array_agg(x.rid::text) AS rec_ids
         FROM (
           SELECT sr.recordatorio_id AS rid
           FROM public.servicio_recordatorios sr
           WHERE sr.servicio_id = s.id
             AND sr.recordatorio_id = ANY(${pRecIds}::uuid[])
             AND COALESCE(sr.origen, '') <> 'REMOVIDO'
           GROUP BY sr.recordatorio_id
           HAVING COUNT(*) FILTER (WHERE sr.estado <> 'NA') = 0
         ) x
       ) ${alias} ON true`
}

// ¿El cliente declinó el memorial de este servicio? (mismo criterio que arriba)
async function memorialDeclinado(client, servicioId, recMemorial) {
  if (!uuidOrNull(recMemorial)) return false
  const { rows } = await client.query(
    `SELECT COUNT(*) > 0 AND COUNT(*) FILTER (WHERE sr.estado <> 'NA') = 0 AS declinado
     FROM public.servicio_recordatorios sr
     WHERE sr.servicio_id = $1
       AND sr.recordatorio_id = $2::uuid
       AND COALESCE(sr.origen, '') <> 'REMOVIDO'`,
    [servicioId, recMemorial]
  )
  return rows[0]?.declinado === true
}

async function fotoDelServicio(client, servicioId, recMemorial, automatico) {
  if (!uuidOrNull(recMemorial)) return null
  const { rows } = await client.query(
    `SELECT sr.id,sr.imagen_cliente_url,sr.imagenes_cliente_urls
     FROM public.servicio_recordatorios sr
     WHERE sr.servicio_id=$1 AND sr.recordatorio_id=$2::uuid
       AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado <> 'NA'
       AND (NOT $3::boolean OR sr.estado='EN_PROCESO')
     FOR SHARE OF sr`,
    [servicioId,recMemorial,automatico]
  )
  return fotoUnica(rows,servicioId)
}

// ── Enlace firmado del archivo (para <video> y descarga sin header de auth) ──
function firmarToken(id, ttlSec = 6 * 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const h = crypto.createHmac('sha256', SIGN_SECRET).update(`${id}.${exp}`).digest('hex').slice(0, 32)
  return `${exp}.${h}`
}
function verificarToken(id, t) {
  if (!t) return false
  const [exp, h] = String(t).split('.')
  if (!exp || !h) return false
  if (parseInt(exp) * 1000 < Date.now()) return false
  const good = crypto.createHmac('sha256', SIGN_SECRET).update(`${id}.${exp}`).digest('hex').slice(0, 32)
  try { return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(good)) } catch { return false }
}
function urlArchivo(id) {
  return `/digitales/${id}/archivo?t=${firmarToken(id)}`
}
// URL absoluta con TTL largo — Meta descarga el video desde aquí al publicar el Reel.
export function urlArchivoAbsoluta(id, ttlSec, aprobado) {
  const t = firmarToken(`ig:${id}:${aprobado}`, ttlSec)
  return `${PUBLIC_API_BASE}/digitales/${id}/archivo?ig=${encodeURIComponent(aprobado)}&t=${t}`
}

// ── Normalización de enlaces de YouTube (video/short hechos en Canva) ──
export function normalizarYoutube(url) {
  const s = String(url || '').trim()
  let m = s.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,20})/i)
  if (m) return `https://www.youtube.com/shorts/${m[1]}`
  m = s.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/i)
  if (m) return `https://www.youtube.com/watch?v=${m[1]}`
  m = s.match(/youtube\.com\/(?:watch\?(?:[^#]*&)?v=|live\/|embed\/)([A-Za-z0-9_-]{6,20})/i)
  if (m) return `https://www.youtube.com/watch?v=${m[1]}`
  return null
}

// "Copiar enlace" de Instagram agrega ?utm_source=...&igsh=... (~50 chars) que
// desbordan el límite de 1024 del cuerpo de la plantilla HSM de Meta (#132005:
// texto de la plantilla + parámetros). Canonizar deja la URL en ~43 chars.
export function limpiarUrlInstagram(url) {
  const s = String(url || '').trim()
  const m = s.match(/instagram\.com\/(reel|p|tv)\/([A-Za-z0-9_-]+)/i)
  if (m) return `https://www.instagram.com/${m[1].toLowerCase()}/${m[2]}/`
  if (/instagram\.com/i.test(s)) return s.split(/[?#]/)[0]
  return s
}

// Lo ya terminado (enviados, memoriales declinados) se recorta a los N más
// recientes para que la respuesta no crezca sin fin. Lo PENDIENTE nunca se recorta.
const TOPE_HISTORIAL = 1000

// ── Candidatos a memorial: imagen lista, plan no excluido, sin memorial activo ──
export async function listarCandidatos() {
  const client = await pool.connect()
  try {
    const cfg = await cargarConfig(client)
    const excl = Array.isArray(cfg.planes_excluidos) ? cfg.planes_excluidos : []
    const recMemorial = await recordatorioMemorial(client)
    const { rows } = await client.query(
      `SELECT s.id AS servicio_id,
              to_char(s.fecha_imagenes_recibidas, 'YYYY-MM-DD') AS fecha_imagenes,
              m.nombre AS mascota, COALESCE(al.vip, false) AS aliado_vip, p.codigo AS plan_codigo, p.nombre AS plan_nombre,
              TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario,
              COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.telefono), ''), NULLIF(TRIM(c.telefono2), '')) AS telefono,
              f.foto_url, f.foto_memorial, mem.ajuste_foto,
              COALESCE(d.declinado, false) AS memorial_declinado
       FROM public.servicios s
       JOIN public.mascotas m       ON m.id_mascota = s.mascota_id
       LEFT JOIN public.clientes c  ON c.id_cliente = m.cliente_id
       LEFT JOIN public.aliados al   ON al.id_aliado = s.aliado_origen_id
       LEFT JOIN public.planes p    ON p.id = s.plan_id
       LEFT JOIN public.piezas_digitales mem
         ON mem.servicio_id = s.id AND mem.tipo = 'MEMORIAL'
       ${fotoLateral('$2')}
       LEFT JOIN LATERAL (
         SELECT COUNT(*) > 0 AND COUNT(*) FILTER (WHERE sr.estado <> 'NA') = 0 AS declinado
         FROM public.servicio_recordatorios sr
         WHERE sr.servicio_id = s.id
           AND sr.recordatorio_id = $2::uuid
           AND COALESCE(sr.origen, '') <> 'REMOVIDO'
       ) d ON true
       WHERE s.fecha_imagenes_recibidas IS NOT NULL
         AND s.estado <> 'CANCELADO'
         AND (p.codigo IS NULL OR NOT (p.codigo = ANY($1::text[])))
         AND (mem.id IS NULL OR mem.estado IN ('ERROR', 'DESCARTADO'))
       -- fecha_imagenes_recibidas es DATE: hasta ~30 servicios comparten el mismo
       -- día. Sin desempate, el orden entre empatados es arbitrario (ver listarServicios).
       ORDER BY COALESCE(d.declinado, false) ASC, s.fecha_imagenes_recibidas DESC,
                s.created_at DESC, s.id DESC`,
      [excl, recMemorial]
    )
    // Los "por generar" son trabajo pendiente: van TODOS. Antes un LIMIT 300
    // cortaba los más viejos sin avisar. Solo se recorta la cola de declinados
    // (historia, no trabajo), que vienen al final por el ORDER BY.
    let declinados = 0
    return rows.filter(r => !r.memorial_declinado || ++declinados <= TOPE_HISTORIAL)
  } finally { client.release() }
}

// ── Vista principal: servicios con sus piezas digitales, esperadas y envíos ──
export async function listarServicios() {
  const client = await pool.connect()
  try {
    const cfg = await cargarConfigDigitales(client)
    const mapa = (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}
    const recIds = TIPOS.map(t => mapa[t]).filter(Boolean)
    const tipoPorRec = {}
    TIPOS.forEach(t => { if (mapa[t]) tipoPorRec[mapa[t]] = t })

    const { rows: todos } = await client.query(
      `SELECT s.id AS servicio_id,
              to_char(s.fecha_imagenes_recibidas, 'YYYY-MM-DD') AS fecha_imagenes,
              s.estado AS estado_servicio, s.created_at AS ig_ingreso, ${permisoSQL} AS ig_autorizado,
              EXISTS (SELECT 1 FROM public.servicio_recordatorios sr WHERE sr.servicio_id=s.id
                AND sr.recordatorio_id=$2 AND sr.origen IS DISTINCT FROM 'REMOVIDO'
                AND sr.estado NOT IN ('NA','ENTREGADO')) AS ig_pendiente,
              m.nombre AS mascota, COALESCE(al.vip, false) AS aliado_vip,
              TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario,
              COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.telefono), ''), NULLIF(TRIM(c.telefono2), '')) AS telefono,
              p.codigo AS plan_codigo, p.nombre AS plan_nombre,
              f.foto_url, f.foto_memorial,
              COALESCE(e.rec_ids, '{}') AS rec_ids,
              COALESCE(na.rec_ids, '{}') AS rec_ids_na,
              EXISTS (SELECT 1 FROM public.digitales_envios de
                       WHERE de.servicio_id = s.id
                         AND COALESCE(de.estado, 'ENVIADO') = 'ENVIADO') AS enviado
       FROM public.servicios s
       JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
       LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
       LEFT JOIN public.aliados al  ON al.id_aliado = s.aliado_origen_id
       LEFT JOIN public.planes p   ON p.id = s.plan_id
       ${fotoLateral('$2')}
       LEFT JOIN LATERAL (
         SELECT array_agg(DISTINCT sr.recordatorio_id::text) AS rec_ids
         FROM public.servicio_recordatorios sr
         WHERE sr.servicio_id = s.id
           AND sr.recordatorio_id = ANY($1::uuid[])
           AND sr.estado <> 'NA'
           AND COALESCE(sr.origen, '') <> 'REMOVIDO'
       ) e ON true
       ${declinadosLateral('$1')}
       WHERE s.estado <> 'CANCELADO'
         AND s.fecha_imagenes_recibidas IS NOT NULL
         AND (e.rec_ids IS NOT NULL
              OR na.rec_ids IS NOT NULL
              OR EXISTS (SELECT 1 FROM public.piezas_digitales pd WHERE pd.servicio_id = s.id))
       -- fecha_imagenes_recibidas es DATE: ~27 servicios comparten cada día y sin
       -- desempate el orden entre ellos es arbitrario. Desempate estable.
       ORDER BY s.fecha_imagenes_recibidas DESC, s.created_at DESC, s.id DESC`,
      [recIds.length ? recIds : ['00000000-0000-0000-0000-000000000000'], uuidOrNull(mapa.MEMORIAL)]
    )
    // 🩸 2026-10-16 — Había un LIMIT 1000 sobre TODO: al pasar de 1000 servicios
    // los más viejos se caían de la pantalla, y los más viejos son justo los
    // pendientes que llevan más tiempo esperando (antes, con el LIMIT 200, ya se
    // perdió seguimiento así). Ahora lo que no se ha enviado va SIEMPRE completo;
    // solo el historial de enviados se recorta a los TOPE_HISTORIAL más recientes,
    // que es lo que hace crecer la respuesta sin fin.
    let enviados = 0
    const servicios = todos.filter(s => !s.enviado || ++enviados <= TOPE_HISTORIAL)

    const ids = servicios.map(s => s.servicio_id)
    let piezas = [], envios = []
    if (ids.length) {
      const [pz, ev] = await Promise.all([
        client.query(
          `SELECT id, servicio_id, tipo, estado, plataforma, mascota_nombre, fecha_texto,
                  formato, archivo_path, error, url_publica, ig_permalink, aprobado_por, control_auto, publicado_auto, ajuste_foto,
                  generado_en, aprobado_en, publicado_en, updated_at
           FROM public.piezas_digitales
           WHERE servicio_id = ANY($1::uuid[])`,
          [ids]
        ),
        client.query(
          `SELECT de.id, de.servicio_id, de.canal, de.telefono, de.enlaces, de.mensaje, de.enviado_en,
                  de.estado, de.error, de.plantilla,
                  TRIM(COALESCE(per.nombre,'') || ' ' || COALESCE(per.apellido,'')) AS enviado_por_nombre
           FROM public.digitales_envios de
           LEFT JOIN public.personal per ON per.id = de.enviado_por
           WHERE de.servicio_id = ANY($1::uuid[])
           ORDER BY de.enviado_en DESC`,
          [ids]
        ),
      ])
      piezas = pz.rows
      envios = ev.rows
    }

    const porServicio = Object.fromEntries(servicios.map(s => [s.servicio_id, s]))
    const controles = await client.query(
      'SELECT servicio_id,tipo,estado,detalle,actualizado FROM public.calidad_digital WHERE servicio_id=ANY($1::uuid[])',[ids])
    for (const c of controles.rows) (porServicio[c.servicio_id].controles ??= []).push(c)
    servicios.forEach(s => {
      s.esperadas = TIPOS.filter(t => (s.rec_ids || []).includes(String(mapa[t] || '')))
      // Declinados por el cliente: se informan aparte de `esperadas` para que no
      // entren en el progreso ni en la elección de plantilla de envío.
      s.declinadas = TIPOS.filter(t =>
        (s.rec_ids_na || []).includes(String(mapa[t] || '')) && !s.esperadas.includes(t))
      delete s.rec_ids
      delete s.rec_ids_na
      delete s.enviado
      s.piezas = []
      s.envios = []
    })
    piezas.forEach(p => {
      p.archivo_url = p.archivo_path && !['PENDIENTE','GENERANDO','ERROR'].includes(p.estado)
        ? urlArchivo(p.id)+'&v='+(Date.parse(p.generado_en)||0) : null
      const s = porServicio[p.servicio_id]
      const enCola = s?.ig_autorizado && p.control_auto?.publicar && !p.error && p.estado==='APROBADO'
      if (s && !enCola && p.estado !== 'PUBLICANDO' && !p.url_publica && corteFamilia(p) && s.esperadas.includes('MEMORIAL')) {
        p.url_entrega = s.ig_autorizado && p.ig_permalink ? p.ig_permalink :
          fs.existsSync(path.join(DATA_DIR,p.archivo_path)) ? enlaceFamilia(SIGN_SECRET,PUBLIC_API_BASE,p) : null
      }
      delete p.aprobado_por
      p.aprobado_agente=p.control_auto?.aprobado===true
      if(p.tipo==='MEMORIAL' && p.control_auto?.foto?.version===1){
        const {aplicado,sombras,luces,nitidez}=p.control_auto.foto
        p.mejora_foto={aplicado,sombras,luces,nitidez}
      }
      delete p.control_auto
      delete p.archivo_path
      // Un intento fallido de un digital que el cliente declinó después no es un
      // error pendiente: manda lo que dijo el cliente (yuca: ERROR del 12-jul y
      // memorial declinado; se quedaba en "Con error" para siempre).
      if (!s || (p.estado === 'ERROR' && s.declinadas.includes(p.tipo))) return
      s.piezas.push(p)
    })
    envios.forEach(e => porServicio[e.servicio_id]?.envios.push(e))

    return {
      servicios,
      ...estadoIG(),
      plantillas: {
        mensaje_cliente: typeof cfg.mensaje_cliente === 'string' ? cfg.mensaje_cliente : '',
        caption_instagram: typeof cfg.caption_instagram === 'string' ? cfg.caption_instagram : '',
      },
      // Nombre conservado en la respuesta para clientes antiguos; ahora incluye
      // el transporte real (`GHL` o `META`).
      zolutium: infoEnvioAutomatico(cfg),
    }
  } finally { client.release() }
}

// ── Generar memorial (render async en segundo plano) ──
const FORMATOS = ['1080x1350', '1080x1920']

// Las solicitudes manuales persisten con el encuadre elegido. Solo el
// coordinador puede pasar de PENDIENTE a GENERANDO con el turno adquirido.
export async function generarMemorial({ servicioId, personalId, formato, ajuste, fallido=false }) {
  return prepararMemorial({ servicioId, personalId, formato, ajuste, fallido })
}

async function prepararMemorial({ servicioId, personalId, formato: formatoReq, ajuste, automatico=false, reserva=null, fallido=false, rescateAnterior=false }) {
  const ejecutar=automatico||!!reserva||rescateAnterior
  const estado=ejecutar?'GENERANDO':'PENDIENTE'
  const actor = uuidOrNull(personalId)
  const ajusteNorm = normalizarAjuste(ajuste)   // null si no se envió → conserva el guardado
  const client = await pool.connect()
  let piezaId = null, payload = null
  try {
    await client.query('BEGIN')
    const cfg = await cargarConfig(client)
    if (cfg.activo === false) { await client.query('ROLLBACK'); return { status: 422, body: { error: 'El módulo de memoriales está desactivado.' } } }
    const excl = Array.isArray(cfg.planes_excluidos) ? cfg.planes_excluidos : []

    const { rows: svcRows } = await client.query(
      `SELECT s.id, s.estado, s.fecha_imagenes_recibidas,
              s.created_at, to_char(s.fecha_ingreso,'YYYY-MM-DD') AS ingreso,
              m.nombre AS mascota, p.codigo AS plan_codigo
       FROM public.servicios s
       JOIN public.mascotas m ON m.id_mascota = s.mascota_id
       LEFT JOIN public.planes p ON p.id = s.plan_id
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [servicioId]
    )
    const svc = svcRows[0]
    if (!svc) { await client.query('ROLLBACK'); return { status: 404, body: { error: 'Servicio no encontrado' } } }
    if (svc.estado === 'CANCELADO') { await client.query('ROLLBACK'); return { status: 422, body: { error: 'El servicio está cancelado.' } } }
    if (!svc.fecha_imagenes_recibidas) { await client.query('ROLLBACK'); return { status: 422, body: { error: 'Aún no se han recibido las imágenes del cliente.' } } }
    if (svc.plan_codigo && excl.includes(svc.plan_codigo)) { await client.query('ROLLBACK'); return { status: 422, body: { error: `El plan ${svc.plan_codigo} no lleva memorial.` } } }

    // El cliente pudo declinar el memorial en el portal de imágenes. La UI ya no
    // ofrece "Generar" en ese caso, pero una pestaña vieja (o la PWA en caché)
    // sí puede llamar aquí: la decisión se valida contra la DB.
    const recMemorial = await recordatorioMemorial(client)
    if (await memorialDeclinado(client, servicioId, recMemorial)) {
      await client.query('ROLLBACK')
      return { status: 422, body: { error: 'El cliente indicó que no desea el memorial.' } }
    }

    const rechazar = async error => {
      await client.query('ROLLBACK')
      return {status:422, body:{error}}
    }
    if (ejecutar && restantes(Date.now())<13*60) return await rechazar('Fuera del turno nocturno.')
    if (svc.estado==='ENTREGADO' || (await client.query(
      "SELECT 1 FROM public.digitales_envios WHERE servicio_id=$1 AND COALESCE(estado,'ENVIADO')='ENVIADO' LIMIT 1",
      [servicioId])).rowCount) return await rechazar('Servicio ya entregado.')
    const desde=corte(cfg)
    if(rescateAnterior && !(await client.query(`SELECT 1 FROM public.piezas_digitales p WHERE p.servicio_id=$1
       AND ${rescatable} FOR UPDATE OF p`,[servicioId])).rowCount)return await rechazar('El intento anterior ya cambió.')
    if (fallido && !(await client.query("SELECT 1 FROM public.piezas_digitales WHERE servicio_id=$1 AND tipo='MEMORIAL' AND estado='ERROR' AND publicacion_media_id IS NULL AND url_publica IS NULL AND ig_permalink IS NULL FOR UPDATE",[servicioId])).rowCount)
      return await rechazar('El memorial cambió. Actualiza su estado.')
    if (automatico && (!desde || !svc.created_at || +new Date(svc.created_at)<Date.parse(desde))) return await rechazar('Fuera de la cola automática.')
    svc.fecha_texto=fechaLarga(svc.ingreso)
    if (!svc.mascota?.trim() || !svc.fecha_texto) return await rechazar('Revisar nombre y fecha de ingreso.')
    const foto = await fotoDelServicio(client, servicioId, recMemorial, automatico||rescateAnterior)
    if (!foto) { await client.query('ROLLBACK'); return { status: 422, body: { error: 'Se necesita una foto confirmada del memorial de este servicio.' } } }

    if (ajuste?.fotoVista && ajuste.fotoVista!==foto.photo)
      return await rechazar('La foto del memorial cambió. Actualiza el pedido y vuelve a encuadrar.')

    const frase = typeof cfg.frase === 'string' ? cfg.frase : CONFIG_DEFAULTS.frase
    const formato = FORMATOS.includes(formatoReq) ? formatoReq
      : (FORMATOS.includes(cfg.formato) ? cfg.formato : CONFIG_DEFAULTS.formato)
    const compositionId = formato === '1080x1920' ? 'MemorialVertical' : 'Memorial'

    const fuente=lote(JSON.stringify([foto.itemId,foto.photo,svc.mascota,svc.ingreso]))
    if(reserva){
      if(reserva.fuente!==fuente)return await rechazar('Cambió la foto o el servicio. Revisa el encuadre antes de generar.')
      const {rowCount}=await client.query(
        "SELECT 1 FROM public.piezas_digitales WHERE servicio_id=$1 AND tipo='MEMORIAL' AND estado='PENDIENTE' AND control_auto=$2::jsonb FOR UPDATE",
        [servicioId,reserva])
      if(!rowCount)return await rechazar('El turno cambió o se retiró.')
    }
    const control=rescateAnterior?{rescateAnterior:true,fuente}:ejecutar?{fuente,controlRender:1}:{colaNocturna:true,fuente,version:crypto.randomUUID()}
    const { rows: up } = await client.query(
      `INSERT INTO public.piezas_digitales
         (servicio_id, tipo, plataforma, estado, mascota_nombre, fecha_texto, formato, ajuste_foto, intentos, generado_por, generado_en, error, control_auto)
       VALUES ($1, 'MEMORIAL', 'INSTAGRAM', $8, $2, $3, $4, $6::jsonb, $10, $5, NULL, NULL, $9::jsonb)
       ON CONFLICT (servicio_id, tipo) DO UPDATE SET
         estado = EXCLUDED.estado,
         mascota_nombre = EXCLUDED.mascota_nombre,
         fecha_texto = EXCLUDED.fecha_texto,
         formato = EXCLUDED.formato,
         ajuste_foto = COALESCE($6::jsonb, public.piezas_digitales.ajuste_foto),
         intentos = public.piezas_digitales.intentos + $10,
         generado_por = EXCLUDED.generado_por,
         aprobado_por = NULL, aprobado_en = NULL, publicacion_media_id = NULL, control_auto=EXCLUDED.control_auto,
         error = NULL,
         updated_at = now()
       WHERE NOT $7::boolean AND piezas_digitales.estado NOT IN ('GENERANDO','PUBLICANDO','PUBLICADO')
         AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=$1 AND coalesce(e.estado,'ENVIADO')='ENVIADO')
       RETURNING id, ajuste_foto`,
      [servicioId, svc.mascota, svc.fecha_texto, formato, actor, ajusteNorm ? JSON.stringify(ajusteNorm) : null, automatico, estado, control, ejecutar?1:0]
    )
    if(!up.length) return await rechazar('El memorial ya existe o está en proceso.')
    piezaId = up[0].id
    await client.query("DELETE FROM public.calidad_digital WHERE servicio_id=$1 AND tipo='MEMORIAL'",[servicioId])
    const ajusteEfectivo = up[0].ajuste_foto || {}
    payload = { rescateAnterior, name: svc.mascota, date: svc.ingreso, ...foto, frase, compositionId, ...normalizarAjuste(ajusteEfectivo) }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }

  // El turno se libera al cerrar el proceso, nunca al iniciar la promesa.
  if(ejecutar)await runRender(piezaId,payload)
  return {status:200,body:{ok:true,id:piezaId,estado}}
}

// Tope duro del proceso hijo. `render.mjs` aplica su propio timeout dos veces
// (selectComposition y renderMedia), pero eso solo protege lo que ya arrancó: si
// el Chrome headless se cuelga antes, el hijo no cierra NUNCA — y sin 'close' la
// fila se queda en GENERANDO para siempre y, peor, la cola entera se para detrás
// de ella. Margen sobre los dos timeouts + el arranque.
//
// 🩸 2026-09-07 (tarde) — el tope de 360 s se volvió MÁS CORTO QUE UN RENDER el
// mismo día en que los renders pasaron a prioridad baja (ver MEMORIAL_NICE abajo).
// Medido en prod con un lote de 14: cuatro murieron a los 360 s EXACTOS, uno a
// uno cada 6 minutos, y el único que llegó tardó 322 s — 38 s de margen. Contra
// el histórico de la base, un memorial solo tardaba 31-72 s (4-sep: 5 piezas,
// todas bajo 72 s con la espera incluida). No estaban colgados: el tope llegaba
// antes que el final. Un render que tarda de más no es un fallo, así que el tope
// se pone donde de verdad significa "esto se colgó" y no "hoy hay cola".
const RENDER_TIMEOUT_MS = parseInt(process.env.MEMORIAL_TIMEOUT_MS || '300000') || 300000
const RENDER_HARD_MS = parseInt(process.env.MEMORIAL_HARD_TIMEOUT_MS) || (RENDER_TIMEOUT_MS * 2 + 120000)

// Matar un render cancelado, ENTERO.
// `child.kill()` mata solo al `node render.mjs`. Pero quien se come la máquina
// son sus NIETOS: Remotion abre varios Chrome headless y un ffmpeg, y esos
// sobrevivían al padre. Medido el 7-sep tras cuatro cancelaciones: 53 procesos
// chrome zombie y 144 MB de basura en /tmp. Y mientras el cadáver del render
// cancelado seguía quemando CPU, el siguiente de la cola ya había arrancado —
// así que la garantía de "uno a la vez" se rompía justo después de cada fallo,
// que es cuando más falta hace. Con `detached: true` el hijo es líder de grupo
// y el PID en negativo se lo lleva todo por delante.
function matarGrupo(child) {
  try { process.kill(-child.pid, 'SIGKILL') }
  catch { try { child.kill('SIGKILL') } catch { /* ya murió */ } }
}

// Basura que deja Remotion cuando el render no termina por su cuenta: el bundle
// de webpack, el perfil de Chrome y los assets descargados. Al terminar bien los
// borra él; al morir de un SIGKILL, no. Solo se tocan los de más de 30 min: el
// tope duro es menor que eso, así que ninguno puede ser de un render vivo.
const TMP_BASURA = /^(remotion-webpack-bundle-|puppeteer_dev_chrome_profile-|remotion-v[\d.]+-assets)/
async function limpiarTemporalesViejos() {
  try {
    const tmp = os.tmpdir()
    const corte = Date.now() - 30 * 60 * 1000
    let n = 0
    for (const nombre of await fs.promises.readdir(tmp)) {
      if (!TMP_BASURA.test(nombre)) continue
      const ruta = path.join(tmp, nombre)
      try {
        if ((await fs.promises.stat(ruta)).mtimeMs > corte) continue
        await fs.promises.rm(ruta, { recursive: true, force: true })
        n++
      } catch { /* otro proceso lo tiene o ya no está */ }
    }
    if (n) log(`[digitales] ${n} temporal(es) de renders cancelados borrados`)
  } catch (e) { log('[digitales] limpiarTemporalesViejos ERROR', e.message) }
}

async function runRender(piezaId, payload) {
  const inicioRender = Date.now()
  await fs.promises.mkdir(DATA_DIR, { recursive: true })
  const outPath = path.join(DATA_DIR, `${piezaId}.mp4`)
  // `detached` NO es para desatender al hijo (seguimos leyendo su stdout y
  // esperando su 'close'): es para que sea LÍDER DE SU GRUPO de procesos, y así
  // poder matar de un golpe a él y a todos sus nietos. Ver el kill del guardia.
  const child = spawn('node', [RENDER_ENTRY, JSON.stringify({ ...payload, outPath })], {
    cwd: APP_ROOT, env: process.env, detached: true,
  })

  // 🩸 2026-09-07 — UN SOLO render dejaba Orbit inservible. Remotion abre Chrome
  // headless (varios procesos) y un ffmpeg codificando video; en un VPS de 6
  // núcleos que además sirve la app, la base y el agente de WhatsApp, eso se lo
  // come todo. Medido ese día con un lote de 14 memoriales en cola: carga 31,9,
  // CPU libre 0 %, `kcompactd` clavado al 100 % y `/health` del backend tardando
  // 18,3 SEGUNDOS (la base respondía en 4 ms — el cuello era la CPU, no la DB).
  //
  // Bajarle la prioridad al hijo lo arregló en el acto: /health volvió a 0,01 s
  // y la CPU libre subió a 16 %. El render tarda algo más y a nadie le importa:
  // es un proceso de fondo, y la alternativa es que la operación se pare.
  //
  // Los Chrome y el ffmpeg que abre Remotion HEREDAN este nivel al nacer, así
  // que basta con ponérselo al padre aquí. Si fallara —permisos, otro sistema—
  // se sigue: es una mejora, no un requisito para renderizar.
  //
  // ⚠️ 2026-09-07 (tarde) — estuvo en 19 unas horas y fue DEMASIADO: 19 es el
  // suelo absoluto, así que contra una máquina llena el render se queda con las
  // sobras. Medido: recibía 2,2 de los 6 núcleos y el memorial pasó de ~50 s a
  // 322 s, justo encima del tope que lo mataba. 10 sigue cediendo el paso a
  // Orbit (que es lo que arregló el /health de 18,3 s a 0,01 s) sin matar de
  // hambre al render.
  const NICE_RENDER = parseInt(process.env.MEMORIAL_NICE || '10')
  try {
    os.setPriority(child.pid, Number.isFinite(NICE_RENDER) ? NICE_RENDER : 19)
  } catch (e) {
    log('[digitales] no se pudo bajar la prioridad del render:', e.message)
  }
  let out = '', err = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { err += d })

  await new Promise((resolve) => {
    let cerrado = false
    const terminar = async (ok, error, control) => {
      if (cerrado) return          // 'error' y 'close' pueden llegar los dos
      cerrado = true
      clearTimeout(guardia)
      try {
        if (ok) {
          await pool.query(
            `UPDATE public.piezas_digitales SET estado='GENERADO', archivo_path=$2, generado_en=now(),
             control_auto=$3::jsonb,error=NULL,updated_at=now() WHERE id=$1 AND estado='GENERANDO'`,
            [piezaId, `${piezaId}.mp4`, control ? JSON.stringify({fuente:control.fuente,digest:control.digest,item:payload.itemId,foto:control.foto,
              rescateAnterior:payload.rescateAnterior===true,
              renderSeconds:Math.max(1,Math.round((Date.now()-inicioRender)/1000))}) : null]
          )
          log('[digitales] memorial generado', piezaId)
        } else {
          await pool.query(
            `UPDATE public.piezas_digitales SET estado='ERROR', error=$2, updated_at=now() WHERE id=$1`,
            [piezaId, (error || 'El render falló').slice(0, 500)]
          )
          log('[digitales] render ERROR', piezaId, error)
        }
      } catch (e) { log('[digitales] update post-render ERROR', e.message) }
      resolve()
    }

    let agotado = false
    const guardia = setTimeout(() => {
      agotado = true
      matarGrupo(child)
      limpiarTemporalesViejos()
      // Conservar el candado hasta 'close', incluso al cancelar el grupo.
    }, RENDER_HARD_MS)

    // spawn puede fallar sin llegar a arrancar (ENOENT, memoria). Sin este
    // manejador, el evento 'error' del EventEmitter se convierte en excepción.
    child.on('error', (e) => terminar(false, `No se pudo lanzar el render: ${e.message}`))

    child.on('close', (code) => {
      if (agotado) return terminar(false, 'Se canceló el render por tiempo agotado. Revisa antes de reintentar.')
      let ok = false, error = null, control = null
      try {
        const last = out.trim().split('\n').pop() || '{}'
        const j = JSON.parse(last)
        ok = j.ok === true; error = j.error || null; control=j.control
      } catch { error = (err || `exit ${code}`).slice(0, 500) }
      terminar(ok && fs.existsSync(outPath), error, control)
    })
  })
}

// ── Renders huérfanos de un reinicio ──
// Al arrancar, NINGÚN render puede estar en curso: la cola vive en memoria y se
// fue con el proceso anterior. Así que toda pieza en GENERANDO es huérfana de un
// reinicio (un deploy, un OOM, el pool agotado) y se quedaba así PARA SIEMPRE:
// la UI solo pintaba el spinner "Generando el video…" sin un solo botón, y
// `listarCandidatos` excluye al servicio de "Por generar" mientras la pieza no
// esté en ERROR/DESCARTADO — no había forma de rescatarla desde Orbit.
// Se quedaron 7 memoriales así (3 el 19-ago, el día del deploy de plantillas).
// Se marcan ERROR para que aparezca el botón "Regenerar". NO se reencolan solas
// a propósito: un render son ~157 s de CPU y, si lo que tumbó al backend fue el
// propio render, el reintento automático deja el contenedor en bucle de caídas.
let temporizadorHerbario
// Solo fallos del motor anterior, nunca una publicación a conciliar. Al reservar
// el turno se marca la intervención en la misma transacción que toma la pieza.
const rescatable=`p.tipo='MEMORIAL' AND p.estado='ERROR' AND p.control_auto IS NULL
  AND p.error LIKE 'No se pudo procesar la foto o el audio.%'
  AND p.url_publica IS NULL AND p.ig_permalink IS NULL AND p.publicacion_media_id IS NULL
  AND p.aprobado_en IS NULL AND NOT EXISTS(SELECT 1 FROM public.calidad_digital q
    WHERE q.servicio_id=p.servicio_id AND q.tipo=p.tipo AND q.estado IN ('SUBIENDO','PUBLICADO','VERIFICAR','APROBADO'))`
async function memorialesNocturnos(){
  const cfg=await cargarConfig(pool)
  if(cfg.activo===false)return []
  const desde=corte(cfg)
  const rec=await recordatorioMemorial(pool)
  const {rows}=await pool.query(`SELECT p.servicio_id AS id,p.generado_por,p.formato,p.control_auto,
    s.fecha_imagenes_recibidas AS received FROM public.piezas_digitales p
    JOIN public.servicios s ON s.id=p.servicio_id
    WHERE p.tipo='MEMORIAL' AND p.estado='PENDIENTE' AND p.control_auto->>'colaNocturna'='true'`)
  if(rec){
    const anteriores=await pool.query(`SELECT p.servicio_id AS id,p.generado_por,p.formato,
      s.fecha_imagenes_recibidas AS received,true AS rescatar
      FROM public.piezas_digitales p JOIN public.servicios s ON s.id=p.servicio_id
      WHERE ${rescatable} AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_imagenes_recibidas IS NOT NULL
        AND EXISTS(SELECT 1 FROM public.servicio_recordatorios r WHERE r.servicio_id=s.id AND r.recordatorio_id=$1
          AND r.estado='EN_PROCESO' AND r.origen IS DISTINCT FROM 'REMOVIDO')
        AND NOT EXISTS(SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id AND coalesce(e.estado,'ENVIADO')='ENVIADO')`,[rec])
    rows.push(...anteriores.rows)
  }
  if(desde&&rec){
    const auto=await pool.query(candidatosSQL,[rec,desde,Array.isArray(cfg.planes_excluidos)?cfg.planes_excluidos:[]])
    rows.push(...auto.rows)
  }
  return rows.map(p=>({...p,tipo:'MEMORIAL',lote:lote(p.id),fecha:+new Date(p.received)}))
}

export async function ejecutarMemorial(p){
  const reserva=p.control_auto
  const r=await prepararMemorial({servicioId:p.id,personalId:p.generado_por,formato:p.formato,
    automatico:!reserva&&!p.rescatar,reserva,rescateAnterior:!!p.rescatar})
  if(r.status===200)return true
  if(p.rescatar)await pool.query(`UPDATE public.piezas_digitales p SET control_auto='{"revision":true}'::jsonb,error=$2
    WHERE p.servicio_id=$1 AND ${rescatable}`,[p.id,r.body.error])
  if(reserva)await pool.query(`UPDATE public.piezas_digitales SET estado='ERROR',error=$3,updated_at=now()
    WHERE servicio_id=$1 AND tipo='MEMORIAL' AND estado='PENDIENTE' AND control_auto=$2::jsonb`,
    [p.id,reserva,r.body.error])
  return false
}

export async function siguienteMemorial(){
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return
  return coordinar({
    memoriales: async () => [...await memorialesNocturnos(), ...await photobooksNocturnos()],
    ejecutar: p => p.tipo === 'PHOTOBOOK' ? ejecutarPhotobook(p) : ejecutarMemorial(p),
    log,
  })
}

export async function recuperarRendersHuerfanos() {
  try {
    const { rowCount } = await pool.query(
      `UPDATE public.piezas_digitales
          SET estado = 'ERROR',
              error  = 'El servidor se reinició mientras se generaba el memorial. Vuelve a intentarlo.',
              updated_at = now()
        WHERE estado = 'GENERANDO'`
    )
    if (rowCount) log(`[digitales] ${rowCount} render(s) huérfano(s) de un reinicio → ERROR`)
  } catch (e) { log('[digitales] recuperarRendersHuerfanos ERROR', e.message) }
  // Mismo motivo: lo que dejaron a medias los renders que no cerraron solos.
  await limpiarTemporalesViejos()
  if (process.env.STUDIO_NOCHE_UNICA !== 'true') temporizadorHerbario ??= iniciarCola({siguiente:siguienteMemorial,log})
}

export async function aprobarMemorial({ id, personalId, generadoEn }) {
  const actor = uuidOrNull(personalId)
  if (!actor || typeof generadoEn !== 'string' || !Number.isFinite(Date.parse(generadoEn)))
    return {status:409,body:{error:'Actualiza la bandeja y revisa el último corte.'}}
  const { rows } = await pool.query(`SELECT estado FROM public.piezas_digitales WHERE id = $1`, [id])
  if (!rows[0]) return { status: 404, body: { error: 'Pieza no encontrada' } }
  if (!['GENERADO', 'APROBADO'].includes(rows[0].estado))
    return { status: 422, body: { error: 'Solo se aprueba un memorial ya generado.' } }
  const aprobada = await pool.query(
    `UPDATE public.piezas_digitales SET estado='APROBADO', aprobado_por=$2, aprobado_en=now(), updated_at=now()
       WHERE id=$1 AND tipo='MEMORIAL' AND estado='GENERADO' AND url_publica IS NULL
         AND archivo_path IS NOT NULL AND date_trunc('milliseconds',generado_en)=$3::timestamptz`,
    [id, actor, new Date(generadoEn)]
  )
  if (!aprobada.rowCount) return {status:409,body:{error:'El memorial cambió. Actualiza la bandeja.'}}
  return { status: 200, body: { ok: true } }
}

// Registro manual del enlace de una pieza ya publicada (fallback del memorial
// cuando no hay publicación automática; también corrige un enlace equivocado).
export async function publicarManual({ id, personalId, url }) {
  const actor = uuidOrNull(personalId)
  const { rows } = await pool.query(`SELECT estado, plataforma, tipo, url_publica FROM public.piezas_digitales WHERE id = $1`, [id])
  if (!rows[0]) return { status: 404, body: { error: 'Pieza no encontrada' } }

  let final = (url || '').trim()
  if (rows[0].plataforma === 'YOUTUBE') {
    final = normalizarYoutube(final)
    if (!final) return { status: 422, body: { error: 'Pega un enlace de YouTube válido.' } }
  } else if (!/^https?:\/\//i.test(final)) {
    return { status: 422, body: { error: 'El enlace no es válido (https://…).' } }
  } else {
    final = limpiarUrlInstagram(final)
  }

  // Conciliar una publicación confirmada o de resultado incierto, nunca saltarse la revisión.
  if (rows[0].tipo === 'MEMORIAL' && !rows[0].url_publica) {
    const cfg = estadoIG()
    if (!actor || !cfg.ig_configurado || !/^https:\/\/(www\.)?instagram\.com\/(reel|p|tv)\/[\w-]+\/?$/.test(final))
      return {status:422,body:{error:'Verifica el enlace de Instagram y la configuración.'}}
    const r = await pool.query(
      `UPDATE public.piezas_digitales p SET estado='PUBLICADO', ig_permalink=$2, error=NULL,
         publicado_por=$3, publicado_en=coalesce(publicado_en,now()), updated_at=now()
       FROM public.servicios s JOIN public.mascotas m ON m.id_mascota=s.mascota_id
       WHERE p.id=$1 AND p.servicio_id=s.id AND p.tipo='MEMORIAL' AND p.url_publica IS NULL
         AND p.publicacion_media_id IS NOT NULL AND (p.aprobado_por IS NOT NULL OR p.control_auto->>'aprobado'='true') AND p.aprobado_en>=p.generado_en
         AND (p.estado='PUBLICADO' OR (p.estado='PUBLICANDO' AND p.updated_at<now()-interval '30 minutes'))
         AND s.created_at>=$4::timestamptz AND s.estado NOT IN ('CANCELADO','ENTREGADO')
         AND ${permisoSQL}`,[id,final,actor,cfg.ig_desde])
    return r.rowCount ? {status:200,body:{ok:true}} : {status:409,body:{error:'Este memorial no admite corregir el enlace de Instagram.'}}
  }

  await pool.query(
    `UPDATE public.piezas_digitales
     SET estado='PUBLICADO', url_publica=$2, publicado_auto=false,
         publicado_por=$3, publicado_en=now(), updated_at=now()
     WHERE id=$1`,
    [id, final, actor]
  )
  return { status: 200, body: { ok: true } }
}

// VIDEO/SHORT hechos en Canva: registrar el enlace de YouTube crea (o actualiza)
// la pieza directamente en PUBLICADO — no pasan por el pipeline de render.
export async function registrarEnlace({ servicioId, tipo, url, personalId }) {
  const actor = uuidOrNull(personalId)
  if (!['VIDEO', 'SHORT'].includes(tipo))
    return { status: 422, body: { error: 'Tipo de pieza inválido (VIDEO o SHORT).' } }
  const final = normalizarYoutube(url)
  if (!final) return { status: 422, body: { error: 'Pega un enlace de YouTube válido (watch, youtu.be o shorts).' } }

  const { rows: svc } = await pool.query(
    `SELECT m.nombre AS mascota
     FROM public.servicios s JOIN public.mascotas m ON m.id_mascota = s.mascota_id
     WHERE s.id = $1`,
    [servicioId]
  )
  if (!svc[0]) return { status: 404, body: { error: 'Servicio no encontrado' } }

  const { rows } = await pool.query(
    `INSERT INTO public.piezas_digitales
       (servicio_id, tipo, plataforma, estado, mascota_nombre, formato, url_publica, publicado_auto, publicado_por, publicado_en)
     VALUES ($1, $2, 'YOUTUBE', 'PUBLICADO', $3, NULL, $4, false, $5, now())
     ON CONFLICT (servicio_id, tipo) DO UPDATE SET
       estado = 'PUBLICADO',
       url_publica = EXCLUDED.url_publica,
       publicado_auto = false,
       publicado_por = EXCLUDED.publicado_por,
       publicado_en = now(),
       error = NULL,
       updated_at = now()
     RETURNING id, tipo, estado, url_publica`,
    [servicioId, tipo, svc[0].mascota, final, actor]
  )
  return { status: 200, body: { ok: true, pieza: rows[0] } }
}

export async function descartarPieza({ id }) {
  const { rows } = await pool.query(`SELECT id FROM public.piezas_digitales WHERE id = $1`, [id])
  if (!rows[0]) return { status: 404, body: { error: 'Pieza no encontrada' } }
  const r = await pool.query(`UPDATE public.piezas_digitales SET estado='DESCARTADO', updated_at=now()
    WHERE id=$1 AND estado NOT IN ('PUBLICANDO','PUBLICADO','GENERANDO')
      AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=piezas_digitales.servicio_id
        AND coalesce(e.estado,'ENVIADO')='ENVIADO')`, [id])
  if (!r.rowCount) return {status:409,body:{error:'La pieza está en proceso o ya se publicó.'}}
  return { status: 200, body: { ok: true } }
}

// ── Envío automático por el transporte operativo (plantillas aprobadas) ─────
// Dos plantillas según lo que el PLAN del servicio lleva (mismo criterio que la UI):
//   plantilla_completos → los 3 digitales: {{1}} video, {{2}} short, {{3}} memorial
//   plantilla_memorial  → solo memorial:   {{1}} memorial
// Si el cliente declinó una pieza en el portal ("no deseo este recordatorio"), el
// plan sigue siendo el mismo: se usa la misma plantilla y en el parámetro de esa
// pieza va `TEXTO_DECLINADO` en vez del enlace (decisión David 2026-07-31, releva
// la del 2026-07-09 que mandaba estas combinaciones al envío manual). Meta acepta
// cualquier texto en un parámetro; lo que NO acepta es un parámetro vacío.
// Cualquier otra combinación (planes raros sin memorial, piezas sueltas) sigue
// yendo por envío manual.
// `texto` y `cubre` describen la plantilla YA APROBADA en Meta y deben editarse
// a la par de ella (la API de GHL no expone el cuerpo, así que no hay forma de
// derivarlos):
//   texto → espejo del cuerpo aprobado, con {{n}} donde van los bodyParams. Es lo
//           que se guarda como evidencia; sin él la evidencia miente (el cliente
//           recibe la plantilla, no el texto que arma Orbit).
//   cubre → ids de recordatorio que la plantilla entrega con enlace FIJO escrito
//           en su cuerpo (audio, herramientas de duelo, tarjeta de oración…).
//           Sin él esos digitales quedan PENDIENTE aunque el cliente ya los tenga.
// Lo que el cliente ve donde iría el enlace de una pieza que él mismo declinó.
// Configurable en config_operativa (DIGITALES.texto_declinado) por si hay que
// ajustar el tono sin desplegar. Un parámetro de plantilla NO puede ir vacío ni
// llevar saltos de línea o tabs — Meta rechaza el envío.
const TEXTO_DECLINADO_DEFAULT = '(no lo solicitaste)'

function textoDeclinado(cfg) {
  const v = typeof cfg.texto_declinado === 'string' ? cfg.texto_declinado.replace(/\s+/g, ' ').trim() : ''
  return v || TEXTO_DECLINADO_DEFAULT
}

function plantillaCfg(v) {
  if (!(v && typeof v === 'object' && typeof v.nombre === 'string' && v.nombre.trim())) return null
  return {
    nombre: v.nombre.trim(),
    idioma: v.idioma || 'es_MX',
    categoria: v.categoria || 'UTILITY',
    texto: typeof v.texto === 'string' && v.texto ? v.texto : null,
    cubre: Array.isArray(v.cubre) ? v.cubre.filter(uuidOrNull) : [],
  }
}

// Resuelve el espejo del cuerpo aprobado con los valores reales de {{1}}, {{2}}…
function resolverTextoPlantilla(texto, bodyParams) {
  return bodyParams.reduce(
    (t, val, i) => t.replaceAll(`{{${i + 1}}}`, val ?? ''),
    texto
  )
}

function infoEnvioAutomatico(cfg) {
  const usar = cfg.usar_plantilla === true || cfg.usar_plantilla === 'true'
  const completos = plantillaCfg(cfg.plantilla_completos)
  const memorial = plantillaCfg(cfg.plantilla_memorial)
  const transporte = transporteWhatsAppOperativo()
  const credencial = transporte === 'META'
    ? !!process.env.WHATSAPP_ACCESS_TOKEN
    : !!process.env.GHL_TOKEN
  return {
    activo: usar && !!(completos || memorial) && credencial,
    transporte,
    plantilla_completos: completos?.nombre || null,
    plantilla_memorial: memorial?.nombre || null,
    // ¿Está espejado en Orbit el cuerpo aprobado en Meta? Sin él, ni la vista
    // previa ni la evidencia muestran la plantilla: solo el resumen de enlaces.
    cuerpo_cargado: {
      completos: !!completos?.texto,
      memorial: !!memorial?.texto,
    },
  }
}

// Marca ENTREGADO en servicio_recordatorios los digitales cuyos enlaces se enviaron:
// los de las piezas producidas (tiposEnviados) + los de enlace fijo que la plantilla
// entrega en su propio cuerpo (recIdsFijos).
async function marcarDigitalesEntregados(client, servicioId, tiposEnviados, recIdsFijos = []) {
  const cfg = await cargarConfigDigitales(client)
  const mapa = (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}
  const recIds = [...new Set([...tiposEnviados.map(t => mapa[t]), ...recIdsFijos].filter(Boolean))]
  if (!recIds.length) return
  await client.query(
    `UPDATE public.servicio_recordatorios
     SET estado = 'ENTREGADO'
     WHERE servicio_id = $1
       AND recordatorio_id = ANY($2::uuid[])
       AND estado <> 'NA'
       AND COALESCE(origen, '') <> 'REMOVIDO'`,
    [servicioId, recIds]
  )
}

/**
 * Fase de preparación del envío automático: todas las lecturas y validaciones,
 * la elección de plantilla y el armado de `bodyParams` + texto final.
 *
 * Está separada del envío para que la vista previa del módulo muestre EXACTAMENTE
 * lo que va a salir (mismo cuerpo, mismos parámetros resueltos) en vez de un
 * resumen aparte que puede divergir de la plantilla aprobada en Meta.
 *
 * Devuelve `{ error, status }` cuando el servicio no se puede enviar, o el
 * paquete listo para `enviarPlantillaGenerica`.
 */
export async function prepararEnvioAutomatico({ servicioId, telefono, ignorarEnvioPrevio = false, sinFoto = null, vista = null }, db = pool) {
  if (!uuidOrNull(servicioId)) return { status: 422, error: 'Servicio inválido' }

  // 1) Lecturas y validaciones (sin transacción: el envío es una llamada de red)
  const cfg = await cargarConfigDigitales(db)
  const envioAuto = infoEnvioAutomatico(cfg)
  if (!envioAuto.activo) return { status: 409, error: 'El envío automático de WhatsApp no está configurado (plantilla / credencial del transporte).' }
  const mapa = (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}

  const { rows: svcRows } = await db.query(
    `SELECT s.id, s.estado, ${permisoSQL} AS permiso_ig,
            m.nombre AS mascota,
            TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario,
            COALESCE(NULLIF(TRIM(c.whatsapp), ''), NULLIF(TRIM(c.telefono), ''), NULLIF(TRIM(c.telefono2), '')) AS telefono
     FROM public.servicios s
     JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
     LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE s.id = $1`,
    [servicioId]
  )
  const svc = svcRows[0]
  if (!svc) return { status: 404, error: 'Servicio no encontrado' }
  if (svc.estado === 'CANCELADO') return { status: 422, error: 'El servicio está cancelado.' }

  const destino = (telefono || '').trim() || svc.telefono
  if (!destino) return { status: 422, error: 'El cliente no tiene un teléfono de WhatsApp registrado.' }

  // Un solo envío exitoso por servicio, sin importar si fue automático o si
  // una persona usó antes el fallback manual. Contar solo META/Zolutium deja
  // una carrera: el operador copia los enlaces y el cron los vuelve a mandar.
  const { rows: previos } = await db.query(
    `SELECT 1 FROM public.digitales_envios
     WHERE servicio_id = $1 AND estado = 'ENVIADO' LIMIT 1`,
    [servicioId]
  )
  if (previos.length && !ignorarEnvioPrevio) return { status: 409, error: 'Este servicio ya tiene un envío exitoso registrado.' }

  // 2) Piezas del servicio: qué lleva (esperadas + creadas) y qué está publicado
  const recIds = TIPOS.map(t => mapa[t]).filter(Boolean)
    // Una fila por recordatorio del plan, con la marca de declinado (todas sus
    // filas vivas en 'NA' — un servicio puede llevar el mismo recordatorio dos veces)
  const leerPlan = () => db.query(
      `SELECT sr.recordatorio_id::text AS rec_id,
              COUNT(*) FILTER (WHERE sr.estado <> 'NA') = 0 AS declinado
       FROM public.servicio_recordatorios sr
       WHERE sr.servicio_id = $1
         AND sr.recordatorio_id = ANY($2::uuid[])
         AND COALESCE(sr.origen, '') <> 'REMOVIDO'
       GROUP BY sr.recordatorio_id`,
      [servicioId, recIds.length ? recIds : ['00000000-0000-0000-0000-000000000000']]
    )
  const leerPiezas = () => db.query(
      `SELECT id,servicio_id,tipo,estado,url_publica,ig_permalink,aprobado_por,control_auto,
              archivo_path,generado_en,aprobado_en,error FROM public.piezas_digitales
       WHERE servicio_id = $1 AND estado <> 'DESCARTADO'`,
      [servicioId]
    )
  const [{ rows: espRows }, { rows: piezasTodas }] = db === pool
    ? await Promise.all([leerPlan(), leerPiezas()])
    : [await leerPlan(), await leerPiezas()]
  const esperadasRec = espRows.filter(r => !r.declinado).map(r => r.rec_id)
  const declinadasRec = espRows.filter(r => r.declinado).map(r => r.rec_id)
  // Mismo criterio que listarServicios: el intento fallido de un digital
  // declinado no cuenta como pieza viva.
  const piezas = piezasTodas.filter(p =>
    !(p.estado === 'ERROR' && declinadasRec.includes(String(mapa[p.tipo] || ''))))
  // Piezas vivas: las que hay que tener publicadas y las que se registran como enviadas.
  const tipos = TIPOS.filter(t =>
    esperadasRec.includes(String(mapa[t] || '')) || piezas.some(p => p.tipo === t))
  // Declinadas por el cliente: no se producen ni se marcan entregadas, pero sí
  // cuentan para saber qué plantilla corresponde (el plan no cambió).
  const declinadas = TIPOS.filter(t =>
    declinadasRec.includes(String(mapa[t] || '')) && !tipos.includes(t))
  const tiposPlan = TIPOS.filter(t => tipos.includes(t) || declinadas.includes(t))
  const urls = Object.fromEntries(
    piezas.filter(p => p.estado === 'PUBLICADO' && p.url_publica)
      .map(p => [p.tipo, limpiarUrlInstagram(p.url_publica)]))
  // Estos enlaces solo se resuelven en la vista y la confirmación humanas.
  if (vista && !urls.MEMORIAL && esperadasRec.includes(String(mapa.MEMORIAL))) {
    const p=piezas.find(x=>x.tipo==='MEMORIAL')
    if (corteFamilia(p) && p.estado!=='PUBLICANDO' &&
        !(svc.permiso_ig && p.control_auto?.publicar && p.estado==='APROBADO' && !p.error)) {
      if (svc.permiso_ig && p.ig_permalink) urls.MEMORIAL=p.ig_permalink
      else if (fs.existsSync(path.join(DATA_DIR,p.archivo_path))) urls.MEMORIAL=PUBLIC_API_BASE+'/m/'+codigoFamilia(SIGN_SECRET,p,vista)
    }
  }

  // Cierre sin fotos (migr. 227): la familia nunca mandó la foto y el memorial
  // no se va a hacer. Va con `sinFoto` en lugar del enlace y NO se marca
  // ENTREGADO (no se entregó nada). Solo si de verdad no hay memorial publicado.
  const textoSinFoto = typeof sinFoto === 'string' ? sinFoto.replace(/\s+/g, ' ').trim() : ''
  const sinFotoTipos = textoSinFoto && tipos.includes('MEMORIAL') && !urls.MEMORIAL ? ['MEMORIAL'] : []
  if (sinFoto && !sinFotoTipos.length) {
    return { status: 422, error: 'El memorial ya está publicado o el servicio no lo lleva: no aplica el envío sin foto.' }
  }
  const tiposEnvio = tipos.filter(t => !sinFotoTipos.includes(t))

  const faltantes = tiposEnvio.filter(t => !urls[t])
  if (!tipos.length) return { status: 422, error: 'Este servicio no lleva piezas digitales.' }
  if (faltantes.length) return { status: 422, error: `Faltan piezas por publicar: ${faltantes.join(', ')}.` }

  // 3) Elegir plantilla según lo que lleva el plan; las declinadas van con texto
  // en vez de enlace (un parámetro vacío hace que Meta rechace el envío).
  const sinEnlace = textoDeclinado(cfg)
  const param = (t) => urls[t]
    || (declinadas.includes(t) ? sinEnlace : null)
    || (sinFotoTipos.includes(t) ? textoSinFoto : null)
  let plantilla = null, bodyParams = []
  if (tiposPlan.length === 3) {
    plantilla = plantillaCfg(cfg.plantilla_completos)
    bodyParams = [param('VIDEO'), param('SHORT'), param('MEMORIAL')]
  } else if (tiposPlan.length === 1 && tiposPlan[0] === 'MEMORIAL') {
    plantilla = plantillaCfg(cfg.plantilla_memorial)
    bodyParams = [param('MEMORIAL')]
  }
  if (!plantilla) {
    return { status: 422, error: `La combinación de piezas (${tiposPlan.join(' + ')}) no coincide con ninguna plantilla aprobada — usa el envío manual.` }
  }
  // Un parámetro vacío hace que Meta rechace el envío de forma asíncrona (queda
  // ENVIADO en GHL y `failed` en Meta): mejor no mandarlo.
  if (bodyParams.some(p => !p)) {
    return { status: 422, error: 'Faltan enlaces para armar la plantilla — usa el envío manual.' }
  }

  const enlaces = tiposEnvio.map(t => ({ tipo: t, url: urls[t] }))
  // La evidencia debe ser lo que el cliente REALMENTE recibe: el cuerpo de la
  // plantilla aprobada (que trae los enlaces fijos), no el resumen que arma Orbit.
  const mensaje = plantilla.texto
    ? resolverTextoPlantilla(plantilla.texto, bodyParams)
    : construirMensajeCliente(cfg, svc.mascota, enlaces, [
        ...declinadas.map(t => ({ tipo: t, texto: sinEnlace })),
        ...sinFotoTipos.map(t => ({ tipo: t, texto: textoSinFoto })),
      ])

  return {
    ok: true, cfg, envioAuto, svc, destino,
    corteMemorial: piezas.find(p=>p.tipo==='MEMORIAL')?.aprobado_en,
    // `tipos` = lo que se entrega de verdad (lo que se marca ENTREGADO).
    plantilla, bodyParams, mensaje, enlaces, tipos: tiposEnvio, declinadas, tiposPlan, sinFotoTipos,
  }
}

/**
 * `sinFoto` (texto) + `notaSinFoto`: lo usa SOLO el cierre sin fotos (migr. 227).
 * El memorial sale con ese texto en vez del enlace y, si Meta acepta, su ítem
 * pasa a NA con la nota — en la misma transacción que la evidencia del envío,
 * para que el cierre sin ruta del Ecogrupal (trigger sobre los ítems) lo vea.
 */
function firmarVista(prep,vista,actor) {
  return crypto.createHmac('sha256',SIGN_SECRET).update(JSON.stringify(['whatsapp-v1',vista,actor,prep.svc.id,
    prep.destino,prep.plantilla.nombre,prep.mensaje,prep.bodyParams])).digest('hex')
}

export async function confirmarWhatsApp({servicioId,personalId,telefono,vista,firma}){
  if(!uuidOrNull(personalId)||!uuidOrNull(servicioId)||!Number.isSafeInteger(vista)||vista>Date.now()||
      Date.now()-vista>600000||typeof firma!=='string'||!/^[a-f0-9]{64}$/.test(firma))
    return {status:409,body:{error:'Actualiza y confirma la vista previa de WhatsApp.'}}
  const db=await pool.connect()
  const clave='whatsapp-digitales:'+servicioId
  try{
    if(!(await db.query('SELECT pg_try_advisory_lock(hashtext($1)) ok',[clave])).rows[0].ok)
      return {status:409,body:{error:'Ya hay una entrega en curso.'}}
    // El candado se mantiene en esta sesión hasta después de registrar el envío.
    return await enviarAutomatico({servicioId,personalId,telefono,vista,firma}, db)
  }finally{try{await db.query('SELECT pg_advisory_unlock(hashtext($1))',[clave])}finally{db.release()}}
}
export async function enviarAutomatico({ servicioId, personalId, videoEsperado, telefono, sinFoto = null, notaSinFoto = null, vista=null, firma }, reserva = null) {
  const actor = uuidOrNull(personalId)
  const prep = await prepararEnvioAutomatico({ servicioId, telefono, sinFoto, vista }, reserva ?? pool)
  if (!prep.ok) return { status: prep.status, body: { error: prep.error } }
  if(vista && (!actor || firma!==firmarVista(prep,vista,actor)))
    return {status:409,body:{error:'Los enlaces o el mensaje cambiaron. Vuelve a revisar antes de enviar.'}}
  if(vista && prep.mensaje.length>LIMITE_META)
    return {status:422,body:{error:'La plantilla supera el límite. Usa la entrega manual.'}}
  if(videoEsperado && !prep.enlaces.some(x=>x.tipo==='VIDEO' && x.url===videoEsperado))
    return {status:409,body:{error:'El video cambió antes del envío.'}}
  const { envioAuto, svc, destino, plantilla, bodyParams, mensaje, enlaces, tipos, sinFotoTipos, cfg } = prep

  // 4) Envío (red) → luego evidencia atómica, mismo patrón que reportes grupales
  let envioOk = null, envioErr = null
  try {
    envioOk = await medirEtapa('digitales_whatsapp', () => enviarPlantillaGenerica({
      db: reserva ?? pool,
      telefono: destino,
      nombre: svc.propietario || '',
      plantillaNombre: plantilla.nombre,
      idioma: plantilla.idioma,
      category: plantilla.categoria,
      mensaje,
      bodyParams,
      personalId: actor,
      // GHL rutea por la línea del último entrante del contacto. En Meta directo
      // se usa explícitamente la línea configurada para este proceso.
    }))
  } catch (e) {
    envioErr = (e.message || 'Error enviando por WhatsApp').slice(0, 900)
    log('[digitales] enviarAutomatico ERROR', servicioId, envioErr)
  }

  // GHL requiere consulta diferida. Meta directo devuelve el wamid al aceptar y
  // actualiza delivered/read/failed por webhook.
  if (envioOk) {
    try {
      if (envioOk.proveedor === 'GHL') await new Promise(r => setTimeout(r, 5000))
      const est = await consultarEstadoMensajeOperativo(envioOk)
      if (est?.status === 'failed') {
        envioErr = `Meta rechazó el envío: ${est.error || 'sin detalle'}`.slice(0, 900)
        log('[digitales] enviarAutomatico META RECHAZO', servicioId, envioErr)
      }
    } catch (e) {
      // Si la verificación falla no bloquea: se conserva el envío como exitoso.
      log('[digitales] verificación post-envío falló (se asume enviado)', e.message)
    }
  }
  const exito = !!envioOk && !envioErr

  const client = reserva ?? await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: env } = await client.query(
      `INSERT INTO public.digitales_envios
         (servicio_id, canal, telefono, enlaces, mensaje, enviado_por, estado, error, plantilla, message_id, contact_id)
       VALUES ($1, $11, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, enviado_en, estado`,
      [servicioId, destino, JSON.stringify(enlaces), mensaje, actor,
       exito ? 'ENVIADO' : 'ERROR', envioErr, plantilla.nombre,
       envioOk?.messageId || null, envioOk?.contactId || null,
       envioAuto.transporte === 'META' ? 'WHATSAPP_META' : 'ZOLUTIUM']
    )
    if (exito) await marcarDigitalesEntregados(client, servicioId, tipos, plantilla.cubre)
    if (exito && sinFotoTipos.length) {
      const mapa = (cfg.recordatorios_tipo && typeof cfg.recordatorios_tipo === 'object') ? cfg.recordatorios_tipo : {}
      const recIds = sinFotoTipos.map(t => mapa[t]).filter(Boolean)
      if (recIds.length) {
        await client.query(
          `UPDATE public.servicio_recordatorios
              SET estado = 'NA',
                  notas = concat_ws(E'\n', NULLIF(notas, ''), $3::text)
            WHERE servicio_id = $1
              AND recordatorio_id = ANY($2::uuid[])
              AND estado IN ('PENDIENTE', 'EN_PROCESO', 'LISTO')
              AND COALESCE(origen, '') <> 'REMOVIDO'`,
          [servicioId, recIds, notaSinFoto || 'Sin foto de la familia: se envió sin memorial.']
        )
      }
    }
    await client.query('COMMIT')
    if (!exito) return { status: 502, body: { error: `El envío falló: ${envioErr}` } }
    return { status: 200, body: { ok: true, envio: env[0], enlaces, plantilla: plantilla.nombre } }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { if (!reserva) client.release() }
}

// Meta cuenta el cuerpo de la plantilla YA resuelto con los parámetros: pasarse
// hace que rechace el envío de forma asíncrona (#132005, ver migración 040).
const LIMITE_META = 1024

/**
 * Lo que el cliente va a recibir, sin enviar nada. Usa la MISMA preparación que
 * `enviarAutomatico`, así que el texto de la vista previa es literalmente el que
 * sale: si aquí se ve un resumen de enlaces en vez de la plantilla, es porque el
 * espejo del cuerpo (`texto`) no está cargado en config_operativa — y entonces
 * eso mismo es lo que queda como evidencia del envío.
 */
export async function previsualizarEnvio({ servicioId, telefono, personalId }) {
  const vista=Date.now()
  const prep = await prepararEnvioAutomatico({ servicioId, telefono, ignorarEnvioPrevio: true, vista })
  if (!prep.ok) return { status: 200, body: { ok: false, motivo: prep.error } }

  const { plantilla, bodyParams, mensaje, destino, tipos, declinadas, tiposPlan } = prep
  // Orden de los parámetros según la plantilla elegida (mismo que arma el envío).
  const orden = tiposPlan.length === 3 ? ['VIDEO', 'SHORT', 'MEMORIAL'] : ['MEMORIAL']

  return {
    status: 200,
    body: {
      ok: true,
      plantilla: {
        nombre: plantilla.nombre,
        idioma: plantilla.idioma,
        // false → el cuerpo aprobado en Meta no está espejado en Orbit y lo de
        // abajo es solo el resumen de enlaces, no la plantilla real.
        cuerpo_cargado: !!plantilla.texto,
      },
      telefono: destino,
      texto: mensaje,
      vista, firma: firmarVista(prep,vista,uuidOrNull(personalId)),
      corte_memorial: prep.corteMemorial,
      caracteres: mensaje.length,
      limite: LIMITE_META,
      parametros: orden.map((t, i) => ({
        n: i + 1,
        tipo: t,
        valor: bodyParams[i],
        declinado: declinadas.includes(t),
      })),
      tipos,
      declinadas,
    },
  }
}

/**
 * Envía únicamente servicios que quedaron COMPLETAMENTE listos después de la
 * fecha de activación. El corte evita que al encender el job se disparen los
 * históricos que llevan semanas publicados y requieren revisión humana.
 *
 * La selección es conservadora: si hubo cualquier envío exitoso (incluso
 * manual), si falta una URL, si la combinación no tiene plantilla o si no hay
 * teléfono, el servicio no se toca.
 */
export async function jobEnviosDigitales({ dryRun = false } = {}) {
  const cfg = await cargarConfigDigitales(pool)
  if (cfg.envio_automatico_activo !== true) {
    return { ok: true, activo: false, candidatos: 0, enviados: 0, errores: [] }
  }

  const desde = new Date(String(cfg.envio_automatico_desde || ''))
  if (!Number.isFinite(desde.getTime())) {
    throw new Error('DIGITALES.envio_automatico_desde no es una fecha válida')
  }
  const limite = Math.max(1, Math.min(20, parseInt(cfg.envio_automatico_max_por_corrida, 10) || 5))

  const lock = await pool.connect()
  let adquirido = false
  try {
    const { rows: [r] } = await lock.query(
      `SELECT pg_try_advisory_lock(hashtext('orbit:digitales:envio-automatico')) AS ok`
    )
    adquirido = !!r?.ok
    if (!adquirido) return { ok: true, activo: true, omitido: 'Ya hay otra corrida activa', candidatos: 0, enviados: 0, errores: [] }

    const { servicios } = await listarServicios()
    const candidatos = servicios.filter(s => {
      if (!s.telefono || s.envios.some(e => e.estado === 'ENVIADO')) return false

      const piezasVivas = s.piezas.filter(p => p.estado !== 'DESCARTADO')
      const tiposVivos = [...new Set([...(s.esperadas || []), ...piezasVivas.map(p => p.tipo)])]
      const tiposPlan = [...new Set([...tiposVivos, ...(s.declinadas || [])])]
      const combinacionValida = tiposPlan.length === 3
        || (tiposPlan.length === 1 && tiposPlan[0] === 'MEMORIAL')
      if (!tiposVivos.length || !combinacionValida) return false

      const publicadas = piezasVivas.filter(p => p.estado === 'PUBLICADO' && p.url_publica)
      if (tiposVivos.some(t => !publicadas.some(p => p.tipo === t))) return false

      const listoEn = Math.max(...publicadas
        .filter(p => tiposVivos.includes(p.tipo))
        .map(p => new Date(p.publicado_en || p.updated_at || 0).getTime()))
      return Number.isFinite(listoEn) && listoEn >= desde.getTime()
    }).slice(0, limite)

    if (dryRun) {
      return {
        ok: true, activo: true, dry_run: true, desde: desde.toISOString(),
        candidatos: candidatos.length, enviados: 0, errores: [],
        servicios: candidatos.map(s => s.servicio_id),
      }
    }

    const enviados = []
    const errores = []
    for (const s of candidatos) {
      try {
        const r = await enviarAutomatico({ servicioId: s.servicio_id, personalId: null, telefono: s.telefono })
        if (r.status === 200 && r.body?.ok) enviados.push(s.servicio_id)
        else errores.push({ servicio_id: s.servicio_id, error: r.body?.error || `HTTP ${r.status}` })
      } catch (e) {
        errores.push({ servicio_id: s.servicio_id, error: String(e.message || e).slice(0, 500) })
      }
    }
    return {
      ok: errores.length === 0,
      activo: true,
      desde: desde.toISOString(),
      candidatos: candidatos.length,
      enviados: enviados.length,
      errores,
    }
  } finally {
    if (adquirido) {
      await lock.query(`SELECT pg_advisory_unlock(hashtext('orbit:digitales:envio-automatico'))`).catch(() => {})
    }
    lock.release()
  }
}

// Texto legible que queda en la evidencia y en la conversación de GHL
// (lo que el cliente ve lo define la plantilla aprobada en Meta).
function construirMensajeCliente(cfg, mascota, enlaces, declinadas = []) {
  const labels = { MEMORIAL: 'Memorial', VIDEO: 'Video conmemorativo', SHORT: 'Short' }
  // Las declinadas también van en la evidencia: la plantilla las nombra con el
  // texto de relleno, así que omitirlas haría que la evidencia mienta.
  const links = [
    ...enlaces.map(e => `• ${labels[e.tipo] || e.tipo}: ${e.url}`),
    ...declinadas.map(d => `• ${labels[d.tipo] || d.tipo}: ${d.texto}`),
  ].join('\n')
  const base = typeof cfg.mensaje_cliente === 'string' && cfg.mensaje_cliente
    ? cfg.mensaje_cliente
    : 'Hola 💛 Te compartimos los recuerdos digitales de {mascota}:\n\n{enlaces}\n\nCamino al Cielo 🕊️'
  return base.replaceAll('{mascota}', mascota || '').replaceAll('{enlaces}', links)
}

// ── Envío al cliente: registro + marca ENTREGADO en servicio_recordatorios ──
export async function registrarEnvio({ servicioId, personalId, telefono, mensaje, canal, enlaceMemorial, validar = false }) {
  const actor = uuidOrNull(personalId)
  const canalFinal = canal === 'ZOLUTIUM' ? 'ZOLUTIUM' : 'WHATSAPP_MANUAL'
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const conflicto = async error => {
      await client.query('ROLLBACK')
      return {status:409,body:{error}}
    }
    const {rows:[servicio]} = await client.query(
      `SELECT s.id, ${permisoSQL} AS ig_autorizado FROM public.servicios s
       JOIN public.mascotas m ON m.id_mascota=s.mascota_id
       WHERE s.id=$1 AND s.estado<>'CANCELADO' FOR UPDATE OF s`, [servicioId])
    if (!servicio || !actor) return await conflicto('Servicio o responsable no disponible.')
    const enviados = await client.query(`SELECT 1 FROM public.digitales_envios WHERE servicio_id=$1
      AND coalesce(estado,'ENVIADO')='ENVIADO'`,[servicioId])
    if (enviados.rowCount) return await conflicto('La entrega ya se registró.')
    const {rows:piezas} = await client.query(
      `SELECT id,servicio_id,tipo,estado,url_publica,ig_permalink,archivo_path,aprobado_por,control_auto,aprobado_en,generado_en
       FROM public.piezas_digitales WHERE servicio_id=$1 AND estado<>'DESCARTADO' ORDER BY tipo FOR UPDATE`,[servicioId])
    const {rows:plan} = await client.query(
      `SELECT r.tipo, bool_or(sr.estado<>'NA') AS activa FROM public.config_operativa c
       CROSS JOIN LATERAL jsonb_each_text(c.valor) AS r(tipo,rec)
       JOIN public.servicio_recordatorios sr ON sr.recordatorio_id::text=r.rec
       WHERE c.modulo='DIGITALES' AND c.clave='recordatorios_tipo' AND sr.servicio_id=$1
         AND sr.origen IS DISTINCT FROM 'REMOVIDO' GROUP BY r.tipo`,[servicioId])
    const esperadas = plan.filter(r=>r.activa && TIPOS.includes(r.tipo)).map(r=>r.tipo)
    const enlaces = []
    for (const p of piezas) {
      if (plan.some(r=>r.tipo===p.tipo && !r.activa)) continue
      if (p.tipo==='MEMORIAL' && !p.url_publica) {
        const publico = servicio.ig_autorizado && p.ig_permalink && p.ig_permalink===enlaceMemorial
        const privado = validarEnlace(SIGN_SECRET,PUBLIC_API_BASE,p,enlaceMemorial) && fs.existsSync(path.join(DATA_DIR,p.archivo_path))
        if (!esperadas.includes(p.tipo) || p.estado==='PUBLICANDO' || !corteFamilia(p) || (!publico && !privado) ||
            typeof mensaje!=='string' || !mensaje.includes(enlaceMemorial) || (privado && /instagram\.com\/(reel|p|tv)\//i.test(mensaje)))
          return await conflicto('Actualiza la bandeja y revisa el enlace del memorial antes de registrar la entrega.')
        enlaces.push({tipo:p.tipo,url:enlaceMemorial})
      } else if (p.estado==='PUBLICADO' && p.url_publica) {
        enlaces.push({tipo:p.tipo,url:p.url_publica})
      } else return await conflicto('Hay piezas pendientes de aprobación o publicación.')
    }
    if (!enlaces.length || esperadas.some(t=>!enlaces.some(e=>e.tipo===t)) ||
        (enlaceMemorial && !enlaces.some(e=>e.tipo==='MEMORIAL' && e.url===enlaceMemorial)))
      return await conflicto('Verifica todas las piezas del pedido.')
    if (validar) {
      await client.query('ROLLBACK')
      return {status:200,body:{ok:true}}
    }

    const { rows: env } = await client.query(
      `INSERT INTO public.digitales_envios (servicio_id, canal, telefono, enlaces, mensaje, enviado_por)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       RETURNING id, enviado_en`,
      [servicioId, canalFinal, (telefono || '').trim() || null, JSON.stringify(enlaces), mensaje || null, actor]
    )

    // Los digitales enviados quedan ENTREGADOS en producción/entrega/certificado.
    await marcarDigitalesEntregados(client, servicioId, enlaces.map(e => e.tipo))
    await client.query('COMMIT')
    return { status: 200, body: { ok: true, envio: env[0], enlaces } }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }
}

// ── Servir el archivo (enlace firmado; sin JWT para que funcione en <video>) ──
export async function servirCorto(req,res){
  const codigo=req.params.codigo
  const meta=leerCodigo(codigo)
  res.setHeader('Cache-Control','private, no-store')
  if(!meta)return res.status(403).end('Enlace vencido o no disponible.')
  const {rows}=await pool.query(`SELECT id,servicio_id,tipo,estado,archivo_path,aprobado_por,aprobado_en,generado_en,control_auto
     FROM public.piezas_digitales WHERE tipo='MEMORIAL' AND right(id::text,4)=$1 AND aprobado_en IS NOT NULL`,[meta.sufijo])
  const p=rows.find(p=>verificaCodigo(SIGN_SECRET,p,codigo))
  if(!p)return res.status(403).end('Enlace vencido o no disponible.')
  const familia=enlaceFamilia(SIGN_SECRET,PUBLIC_API_BASE,p,meta.emitido).split('?familia=')[1]
  return servirArchivo({params:{id:p.id},query:{familia,dl:req.query.dl},headers:req.headers},res)
}

export async function servirArchivo(req, res) {
  const { id } = req.params
  const ig = req.query.ig
  const familiar = req.query.familia !== undefined
  if (familiar) {
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
    res.setHeader('Referrer-Policy','no-referrer')
    if (!uuidOrNull(id) || ig !== undefined || req.query.t !== undefined) return res.status(403).end()
  } else if (!verificarToken(ig ? `ig:${id}:${ig}` : id, req.query.t)) return res.status(403).end('Forbidden')
  if (ig) {
    if (!estadoIG().ig_configurado) return res.status(403).end()
    const permiso = await pool.query(
      `SELECT 1 FROM public.piezas_digitales p JOIN public.servicios s ON s.id=p.servicio_id
       JOIN public.mascotas m ON m.id_mascota=s.mascota_id
       WHERE p.id=$1 AND p.tipo='MEMORIAL' AND p.estado='PUBLICANDO'
         AND date_trunc('milliseconds',p.aprobado_en)=$2::timestamptz
         AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND ${permisoSQL}`,[id,ig])
    if (!permiso.rowCount) return res.status(403).end()
  }
  const { rows } = await pool.query(familiar ?
    `SELECT p.id,p.tipo,p.estado,p.servicio_id,p.archivo_path,p.aprobado_por,p.control_auto,p.aprobado_en,p.generado_en
     FROM public.piezas_digitales p JOIN public.servicios s ON s.id=p.servicio_id
     WHERE p.id=$1 AND s.estado<>'CANCELADO' AND EXISTS (
       SELECT 1 FROM public.servicio_recordatorios sr JOIN public.config_operativa c
       ON c.modulo='DIGITALES' AND c.clave='recordatorios_tipo' AND c.valor->>'MEMORIAL'=sr.recordatorio_id::text
       WHERE sr.servicio_id=s.id AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado<>'NA')` :
    `SELECT archivo_path FROM public.piezas_digitales WHERE id = $1`, [id])
  if (familiar && !accesoFamilia(SIGN_SECRET,rows[0],req.query.familia))
    return res.status(403).end('Enlace vencido o no disponible.')
  const ap = rows[0]?.archivo_path
  if (!ap) return res.status(404).end('No encontrado')
  const full = path.join(DATA_DIR, ap)
  if (!fs.existsSync(full)) return res.status(404).end('Archivo no disponible')

  const size = fs.statSync(full).size
  if (req.query.dl) res.setHeader('Content-Disposition', `attachment; filename="memorial_${id}.mp4"`)
  res.setHeader('Content-Type', 'video/mp4')
  res.setHeader('Accept-Ranges', 'bytes')

  const range = req.headers.range
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range)
    if (!m || Number(m[1]) >= size || (m[2] && Number(m[2]) < Number(m[1]))) {
      res.setHeader('Content-Range', `bytes */${size}`)
      return res.status(416).end()
    }
    const start = parseInt(m[1])
    const end = m[2] ? Math.min(parseInt(m[2]),size-1) : size - 1
    res.status(206)
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)
    res.setHeader('Content-Length', end - start + 1)
    fs.createReadStream(full, { start, end }).pipe(res)
  } else {
    res.setHeader('Content-Length', size)
    fs.createReadStream(full).pipe(res)
  }
}
