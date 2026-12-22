// ENVÍO AUTOMÁTICO DE CERTIFICADOS (migr. 261).
//
// Pedido de David (22-dic-2026): «una vez corresponda el envío de los
// certificados, realízalo por medio de la línea de familias y deja el registro».
//
//   · GRUPALES: el lote del 3er día hábil ya lo arma /jobs/grupales a las 6:45.
//     Desde `hora_desde` se genera el PDF y se envía con `enviarReporte`, la
//     misma función del botón: mismas validaciones, evidencia e historial.
//   · INDIVIDUALES: `gracia_minutos` después de finalizar el proceso en Tenjo.
//     `enviarCertificadoIndividual` sirve al job Y al botón, así ninguno repite
//     lo que ya mandó el otro.
//
// 🪤 Nunca dos veces: se RECLAMA antes de ir a Meta. Si el proceso se cae entre
// «salió» y «quedó guardado», la reclama queda puesta y el automático no insiste;
// lo retoma una persona.
import { pool, log } from './db.js'
import { renderPdf } from './pdf.js'
import { cargarConfigGrupales } from './reglas-grupales.js'
import { construirReporteDeLote, marcarGenerado, enviarReporte } from './grupales.js'
import { enviarDocumentoOperativo } from './whatsapp.js'
import { LINEA_WA_ID, LINEA_WA_NUMERO } from './linea-wa.js'
import {
  generarHTMLCremacionGrupal, generarHTMLCompostajeGrupal, generarHTMLIndividual,
  fechaProcesoColectiva, certificableIndividual,
} from './pdf-plantillas/certificados-proceso.js'

const TAG = '[certificados/auto]'
const API = process.env.PUBLIC_API_BASE || 'https://orbit.orbitacac.com/api'
const MAX_INTENTOS = 3
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ─── Configuración ──────────────────────────────────────────────────────────
export async function cargarReglas(modulo) {
  const { rows } = await pool.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = $1`, [modulo])
  return reglas(Object.fromEntries(rows.map(r => [r.clave, r.valor])))
}

/** Acotadas: un valor raro en la config no puede disparar un envío masivo. */
export function reglas(cfg = {}) {
  const n = (v, def, min, max) => {
    const x = parseInt(v)
    return Math.min(Math.max(Number.isNaN(x) ? def : x, min), max)
  }
  const arranque = String(cfg.arranque_desde ?? '').replace(/"/g, '')
  return {
    activo:   cfg.activo === true || cfg.activo === 'true',
    arranque: /^\d{4}-\d{2}-\d{2}$/.test(arranque) ? arranque : null,
    hora:     n(cfg.hora_desde, 14, 8, 19),
    gracia:   n(cfg.gracia_minutos, 60, 0, 1440),
    tope:     n(cfg.max_envios_por_corrida, 20, 1, 100),
  }
}

// ─── PDF ────────────────────────────────────────────────────────────────────
const escapar = v => typeof v === 'string'
  ? v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  : Array.isArray(v) ? v.map(escapar)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, escapar(x)]))
  : v

// Solo de la impresión: márgenes de hoja, y ni una fila ni la firma se parten.
const CSS_HOJA = `<style>
  @page { size: A4; margin: 10mm 14mm; }
  @media print { body { margin: 0; padding: 0; max-width: none; } }
  tr, .firma, .sig-area, .footer { break-inside: avoid; }
  .firma, .sig-area { break-before: avoid; } .footer { break-before: avoid; }
</style>`

/** Si se pasa por poco de una hoja, se encoge para que el pie no quede solo en la segunda. */
async function ajustarAUnaHoja(page) {
  await page.emulateMediaType('print')
  await page.setViewport({ width: 688, height: 1047 })   // el A4 menos los márgenes
  await page.evaluate(() => {
    const alto = document.body.scrollHeight
    if (alto > 1035 && alto < 1035 / 0.75) document.body.style.zoom = String(1035 / alto)
  })
}

export const imprimirCertificado = html =>
  renderPdf({ html: html.replace('</head>', `${CSS_HOJA}</head>`), formato: 'A4', preparar: ajustarAUnaHoja })

/** Imprime y guarda el PDF. Devuelve el enlace del que Meta lo descarga. */
async function guardarPdf(html, nombre) {
  const archivo = await imprimirCertificado(html)
  const { rows: [r] } = await pool.query(
    `INSERT INTO public.certificados_pdf (nombre, archivo) VALUES ($1, $2) RETURNING id`, [nombre, archivo])
  return `${API}/certificados/pdf/${r.id}`
}

export async function leerPdf(id) {
  if (!UUID.test(String(id || ''))) return null
  const { rows: [r] } = await pool.query(
    `SELECT nombre, archivo FROM public.certificados_pdf WHERE id = $1`, [id])
  return r || null
}

// ─── Grupales ───────────────────────────────────────────────────────────────
/** Los HTML de un reporte: el del lote (sin Alcaldía) y el propio de cada una de la Alcaldía. */
export function htmlsDeReporte({ lote, items }) {
  const aServicios = xs => escapar(xs.map(i => ({
    mascota: i.mascota_nombre || '-', cliente: i.propietario_nombre || '-',
    peso_kg: i.peso_kg, fecha_proceso: i.fecha_vencimiento || null,
  })))
  const activos = items.filter(i => i.estado !== 'EXCLUIDO')
  const l = escapar({ ...lote })
  // La cremación colectiva fue una sola: la fecha sale de TODO el lote.
  l.fecha_proceso = fechaProcesoColectiva(aServicios(activos), { ...l, fecha_proceso: null })
  const generar = servicios => (lote.tipo_proceso === 'CREMACION_GRUPAL'
    ? generarHTMLCremacionGrupal : generarHTMLCompostajeGrupal)({ lote: l, servicios, coordinador: null })
  const normales = activos.filter(i => !i.es_alcaldia)
  return {
    delLote: normales.length ? generar(aServicios(normales)) : null,
    propios: Object.fromEntries(activos.filter(i => i.es_alcaldia).map(i => [i.id, generar(aServicios([i]))])),
  }
}

// Qué ítems puede mandar el automático. Lo que falló se reintenta con una hora de
// por medio y 3 veces en total. $1 = arranque_desde.
const ITEMS_ENVIABLES = `
  SELECT i.id, i.reporte_id
    FROM public.reportes_grupales_items i
    JOIN public.reportes_grupales r ON r.id = i.reporte_id
    JOIN public.lotes_grupales l    ON l.id = r.lote_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, max(e.created_at) AS ultimo
        FROM public.reportes_grupales_envios e
       WHERE e.item_id = i.id AND e.estado = 'ERROR'
    ) f ON true
   WHERE l.estado = 'COMPLETADO'
     AND l.fecha_completado >= $1::date
     AND l.fecha_completado <= public.fn_hoy_bogota()
     -- El certificado lleva UNA fecha, la última del lote: si alguna mascota
     -- todavía no cumple, el lote entero espera. Nunca sale con fecha futura.
     AND NOT EXISTS (SELECT 1 FROM public.reportes_grupales_items x
                      WHERE x.reporte_id = i.reporte_id AND x.estado <> 'EXCLUIDO'
                        AND x.fecha_vencimiento > public.fn_hoy_bogota())
     AND i.estado IN ('PENDIENTE', 'VALIDADO', 'VENCIDO', 'ERROR')
     AND i.datos_completos
     AND i.reclamado_en IS NULL
     AND f.n < ${MAX_INTENTOS}
     AND (f.ultimo IS NULL OR f.ultimo < now() - interval '1 hour')`

async function generarEnServidor(reporteId) {
  // Primero se refrescan nombres, teléfonos y exclusiones: el ítem es una foto
  // del servicio y pudo corregirse en la mañana.
  const client = await pool.connect()
  let lote
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT l.* FROM public.lotes_grupales l
         JOIN public.reportes_grupales r ON r.lote_id = l.id WHERE r.id = $1`, [reporteId])
    lote = rows[0]
    await construirReporteDeLote(client, lote, { config: await cargarConfigGrupales(client) })
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }

  const { rows: items } = await pool.query(
    `SELECT id, estado, mascota_nombre, propietario_nombre, peso_kg, es_alcaldia,
            fecha_vencimiento::text AS fecha_vencimiento
       FROM public.reportes_grupales_items WHERE reporte_id = $1 ORDER BY created_at, id`, [reporteId])
  const { rows: [l] } = await pool.query(
    `SELECT numero_lote, tipo_proceso, entidad_externa, duracion_proceso,
            fecha_completado::text AS fecha_completado, fecha_envio::text AS fecha_envio
       FROM public.lotes_grupales WHERE id = $1`, [lote.id])

  const { delLote, propios } = htmlsDeReporte({ lote: l, items })
  const pdfUrl = delLote ? await guardarPdf(delLote, `Certificado ${l.numero_lote}.pdf`) : null
  const pdfUrls = {}
  for (const [id, html] of Object.entries(propios)) {
    pdfUrls[id] = await guardarPdf(html, `Certificado ${l.numero_lote}.pdf`)
  }
  await marcarGenerado({ reporteId, personalId: null, body: { storage_path: pdfUrl, items_pdf: pdfUrls } })
  return { pdfUrl, pdfUrls }
}

async function enviarGrupales({ r, dryRun }) {
  const { rows } = await pool.query(
    `${ITEMS_ENVIABLES} ORDER BY l.fecha_completado, i.reporte_id, i.id LIMIT ${r.tope}`, [r.arranque])
  const res = { candidatos: rows.length, enviados: 0, errores: 0 }
  if (dryRun) return res
  const porReporte = new Map()
  rows.forEach(i => porReporte.set(i.reporte_id, [...(porReporte.get(i.reporte_id) || []), i.id]))
  for (const [reporteId, items] of porReporte) {
    try {
      const { pdfUrl, pdfUrls } = await generarEnServidor(reporteId)
      const e = await enviarReporte({
        reporteId, personalId: null, automatico: true,
        body: { items, pdf_url: pdfUrl, pdf_urls: pdfUrls },
      })
      res.enviados += e.body?.enviados || 0
      res.errores  += e.body?.errores?.length || 0
    } catch (e) {
      res.errores++
      log(TAG, 'ERROR reporte', reporteId, e.message)
    }
  }
  return res
}

// ─── Individuales ───────────────────────────────────────────────────────────
async function datosIndividual(servicioId) {
  const { rows: [d] } = await pool.query(
    `SELECT s.id, s.estado, m.nombre AS mascota, es.nombre AS especie,
            c.nombre, c.apellido, c.whatsapp, p.nombre AS plan, p.tipo_proceso,
            (SELECT max(li.fecha_fin_proceso) FROM public.lotes_tenjo_items li
              WHERE li.servicio_id = s.id AND li.estado = 'PROCESADO') AS fin,
            (SELECT max(t.fecha_completado)::date::text FROM public.traslados_tenjo t
              WHERE t.servicio_id = s.id AND t.estado = 'COMPLETADO') AS traslado
       FROM public.servicios s
       JOIN public.mascotas m       ON m.id_mascota = s.mascota_id
       LEFT JOIN public.especies es ON es.id = m.especie_id
       LEFT JOIN public.clientes c  ON c.id_cliente = m.cliente_id
       JOIN public.planes p         ON p.id = s.plan_id
      WHERE s.id = $1`, [servicioId])
  return d || null
}

/** La misma forma que recibe el generador del navegador. */
export function comoTraslado(d) {
  return {
    fecha_completado: d.traslado,
    servicios: {
      estado: d.estado,
      planes: { nombre: d.plan, tipo_proceso: d.tipo_proceso },
      mascotas: { nombre: d.mascota, especies: { nombre: d.especie }, clientes: { nombre: d.nombre, apellido: d.apellido } },
      lotes_tenjo_items: d.fin ? [{ estado: 'PROCESADO', fecha_fin_proceso: new Date(d.fin).toISOString() }] : [],
    },
  }
}

/**
 * Envía el certificado individual de un servicio y deja el registro.
 * `reenvio` es la única forma de mandarlo otra vez.
 */
export async function enviarCertificadoIndividual({ servicioId, personalId = null, reenvio = false, automatico = false }) {
  const no = (status, error, extra = {}) => ({ status, body: { ok: false, error, ...extra } })
  if (!UUID.test(String(servicioId || ''))) return no(400, 'Servicio inválido')
  const d = await datosIndividual(servicioId)
  if (!d) return no(404, 'Servicio no encontrado')
  const traslado = comoTraslado(d)
  if (!certificableIndividual(traslado.servicios)) {
    return no(422, 'El servicio todavía no tiene certificado individual: falta finalizar el proceso, o está cancelado.')
  }

  // Un ENVIANDO de hace más de 10 minutos se cayó a mitad. Queda anotado, y solo
  // una persona puede volver a intentarlo.
  await pool.query(
    `UPDATE public.certificados_individuales_envios
        SET estado = 'ERROR', interrumpido = true, updated_at = now(),
            error = 'Envío interrumpido: revisa en la bandeja si salió antes de repetirlo'
      WHERE servicio_id = $1 AND estado = 'ENVIANDO' AND updated_at < now() - interval '10 minutes'`, [servicioId])

  const { rows: [envio] } = await pool.query(
    `INSERT INTO public.certificados_individuales_envios
       (servicio_id, automatico, es_reenvio, enviado_por, destino, linea_wa)
     SELECT $1::uuid, $2::boolean, $3::boolean, $4::uuid, $5::text, $6::text
      WHERE $3::boolean OR NOT EXISTS (
              SELECT 1 FROM public.certificados_emitidos ce
               WHERE ce.servicio_id = $1::uuid AND ce.enviado_whatsapp)
     ON CONFLICT DO NOTHING
     RETURNING id`,
    [servicioId, automatico, !!reenvio, personalId, d.whatsapp, LINEA_WA_NUMERO])
  if (!envio) return no(409, 'Ya se había enviado, o se está enviando en este momento.', { ya_enviado: true })

  const mascota = d.mascota || 'su mascota'
  const propietario = `${d.nombre || ''} ${d.apellido || ''}`.trim()
  let r, pdfUrl = null
  try {
    if (String(d.whatsapp || '').replace(/\D/g, '').length < 10) throw new Error('No hay un WhatsApp válido en la ficha del cliente')
    pdfUrl = await guardarPdf(generarHTMLIndividual({ traslado: escapar(traslado) }), `Certificado ${mascota}.pdf`)
    const proceso = d.tipo_proceso === 'COMPOSTAJE_INDIVIDUAL' ? 'compostaje individual' : 'cremación individual'
    r = await enviarDocumentoOperativo({
      telefono: d.whatsapp, nombre: propietario, mascota, pdfUrl,
      pdfFilename: `Certificado ${mascota}.pdf`, tipoDocumento: 'CERTIFICADO',
      mensaje: `Hola ${propietario.split(' ')[0]}, le compartimos el certificado de ${proceso} de *${mascota}*. — Camino al Cielo 🕊️`,
      fromNumberId: LINEA_WA_ID, personalId,
    })
  } catch (e) {
    await pool.query(
      `UPDATE public.certificados_individuales_envios
          SET estado = 'ERROR', error = $2, pdf_url = $3, updated_at = now() WHERE id = $1`,
      [envio.id, String(e.message || '').slice(0, 500), pdfUrl])
    log(TAG, 'ERROR individual', servicioId, e.message)
    return no(502, e.message)
  }

  // Ya salió. Si algo falla de aquí en adelante la fila queda en ENVIANDO, y por
  // eso el automático no lo repite.
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE public.certificados_individuales_envios
          SET estado = 'ENVIADO', message_id = $2, pdf_url = $3, updated_at = now() WHERE id = $1`,
      [envio.id, r?.messageId || null, pdfUrl])
    // La marca que lee Certificados para pasar el botón a «Reenviar».
    const { rowCount } = await client.query(
      `UPDATE public.certificados_emitidos SET enviado_whatsapp = true, fecha_envio_wa = now()
        WHERE id = (SELECT id FROM public.certificados_emitidos WHERE servicio_id = $1
                     ORDER BY enviado_whatsapp DESC NULLS LAST, created_at DESC LIMIT 1)`, [servicioId])
    if (!rowCount) {
      await client.query(
        `INSERT INTO public.certificados_emitidos (servicio_id, tipo, generado_por, enviado_whatsapp, fecha_envio_wa)
         VALUES ($1, $2, $3, true, now())`, [servicioId, d.tipo_proceso, personalId])
    }
    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    log(TAG, 'ENVIADO PERO SIN GUARDAR', servicioId, e.message)
    return no(500, 'El WhatsApp sí salió, pero no quedó registrado. No lo envíes otra vez.')
  } finally { client.release() }
  return { status: 200, body: { ok: true, message_id: r?.messageId || null } }
}

async function enviarIndividuales({ r, dryRun }) {
  const { rows } = await pool.query(
    `SELECT s.id
       FROM public.servicios s
       JOIN public.planes p ON p.id = s.plan_id
      CROSS JOIN LATERAL (
        SELECT max(li.fecha_fin_proceso) AS en FROM public.lotes_tenjo_items li
         WHERE li.servicio_id = s.id AND li.estado = 'PROCESADO'
      ) fin
       LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE e.estado = 'ERROR') AS n, max(e.updated_at) AS ultimo,
               bool_or(e.estado IN ('ENVIANDO', 'ENVIADO') OR e.interrumpido) AS no_tocar
          FROM public.certificados_individuales_envios e WHERE e.servicio_id = s.id
      ) f ON true
      WHERE p.tipo_proceso IN ('CREMACION_INDIVIDUAL', 'COMPOSTAJE_INDIVIDUAL')
        AND s.estado <> 'CANCELADO'
        AND (fin.en AT TIME ZONE 'America/Bogota')::date >= $1::date
        AND fin.en <= now() - make_interval(mins => $2::int)
        AND NOT EXISTS (SELECT 1 FROM public.certificados_emitidos ce
                         WHERE ce.servicio_id = s.id AND ce.enviado_whatsapp)
        AND NOT COALESCE(f.no_tocar, false)
        AND f.n < ${MAX_INTENTOS}
        AND (f.ultimo IS NULL OR f.ultimo < now() - interval '1 hour')
      ORDER BY fin.en LIMIT $3`, [r.arranque, r.gracia, r.tope])
  const res = { candidatos: rows.length, enviados: 0, errores: 0 }
  if (dryRun) return res
  for (const s of rows) {
    try {
      const e = await enviarCertificadoIndividual({ servicioId: s.id, automatico: true })
      if (e.body.ok) res.enviados++
      else if (!e.body.ya_enviado) res.errores++
    } catch (e) { res.errores++; log(TAG, 'ERROR individual', s.id, e.message) }
  }
  return res
}

// ─── Job (cada 10 min, 8:00 a 20:00) ────────────────────────────────────────
let corriendo = false
export async function jobCertificados({ dryRun = false } = {}) {
  if (corriendo) return { ocupado: true }
  corriendo = true
  try {
    const hora = new Date().getHours()
    const correr = async (modulo, fn, aplicaHora) => {
      const r = await cargarReglas(modulo)
      if (!dryRun && !r.activo) return { apagado: true }
      if (!r.arranque) return { motivo: 'sin_arranque_desde' }
      if (!dryRun && (hora < (aplicaHora ? r.hora : 8) || hora >= 20)) return { fuera_de_horario: true }
      return fn({ r, dryRun })
    }
    const res = {
      grupales:     await correr('CERT_GRUPALES_AUTO', enviarGrupales, true),
      individuales: await correr('CERT_INDIVIDUALES_AUTO', enviarIndividuales, false),
      dry_run: dryRun,
    }
    log(TAG, JSON.stringify(res))
    return res
  } finally { corriendo = false }
}
