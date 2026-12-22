// Operaciones críticas de Reportes Grupales — transaccionales e idempotentes.
// Toda escritura que afecta estado/evidencia pasa por aquí (no por React),
// cerrando la ventana de inconsistencia del flujo anterior.
import { pool, log } from './db.js'
import { cargarConfigGrupales, validarItem, mensajeReporte, etiquetaProceso } from './reglas-grupales.js'
import {
  enviarWhatsAppOperativo, enviarPlantillaOperativa, transporteWhatsAppOperativo,
} from './whatsapp.js'

const ITEM_ACTIVOS = ['PENDIENTE', 'VALIDADO', 'ENVIADO', 'REENVIADO', 'VENCIDO', 'ERROR']

function uuidOrNull(value) {
  if (!value) return null
  const s = String(value)
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s) ? s : null
}

// ─── Servicios de un lote, con todo lo necesario para validar ────────────────
async function serviciosDelLote(client, loteId) {
  const { rows } = await client.query(
    `SELECT s.id              AS servicio_id,
            s.estado,
            s.fecha_ingreso   AS fecha_base,
            m.nombre          AS mascota_nombre,
            m.peso_kg,
            TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')) AS propietario_nombre,
            c.whatsapp        AS canal_destino,
            p.codigo          AS plan_codigo,
            p.tipo_proceso,
            s.es_alcaldia
     FROM public.servicios s
     JOIN public.mascotas m       ON m.id_mascota = s.mascota_id
     LEFT JOIN public.clientes c  ON c.id_cliente = m.cliente_id
     LEFT JOIN public.planes p    ON p.id = s.plan_id
     WHERE s.lote_id = $1`,
    [loteId]
  )
  return rows
}

async function evento(client, { reporteId, itemId = null, servicioId = null, tipo, detalle = {}, actor = null }) {
  await client.query(
    `INSERT INTO public.reportes_grupales_eventos (reporte_id, item_id, servicio_id, tipo_evento, detalle, actor)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [reporteId, itemId, servicioId, tipo, JSON.stringify(detalle), actor]
  )
}

// ─── Recalcular rollups + estado del reporte ─────────────────────────────────
async function recomputarReporte(client, reporteId) {
  const { rows } = await client.query(
    `SELECT estado, datos_completos FROM public.reportes_grupales_items WHERE reporte_id = $1`,
    [reporteId]
  )
  const total    = rows.length
  const enviados = rows.filter(r => ['ENVIADO', 'REENVIADO'].includes(r.estado)).length
  const conError = rows.filter(r => r.estado === 'ERROR').length

  const { rows: rep } = await client.query(`SELECT estado FROM public.reportes_grupales WHERE id = $1`, [reporteId])
  let estado = rep[0]?.estado || 'PENDIENTE'
  const pendientesEnviables = rows.filter(r => ['PENDIENTE', 'VALIDADO', 'VENCIDO'].includes(r.estado)).length

  if (total > 0 && enviados === total)               estado = 'ENVIADO'
  else if (enviados > 0 && pendientesEnviables > 0)  estado = 'ENVIADO_PARCIAL'
  else if (estado === 'PENDIENTE' && enviados === 0 && conError > 0) estado = 'ERROR'

  await client.query(
    `UPDATE public.reportes_grupales
     SET total_items = $2, enviados = $3, con_error = $4, estado = $5
     WHERE id = $1`,
    [reporteId, total, enviados, conError, estado]
  )
  return { total, enviados, conError, estado }
}

/**
 * Construye (o re-sincroniza) el reporte de un lote COMPLETADO y sus ítems.
 * Idempotente: respeta ítems ya enviados, refresca validaciones de los pendientes,
 * marca EXCLUIDO los que dejaron de corresponder (cambio de plan / cancelado).
 * Devuelve { reporteId, creados, actualizados, excluidos }.
 */
export async function construirReporteDeLote(client, lote, { generadoPor = null, config = null } = {}) {
  const actorId = uuidOrNull(generadoPor)
  config = config || await cargarConfigGrupales(client)
  const sla = parseInt(config.sla_dias_habiles) || 3

  // 1. Upsert del reporte (1:1 con el lote)
  const { rows: repRows } = await client.query(
    `INSERT INTO public.reportes_grupales (lote_id, tipo_proceso, estado, generado_por)
     VALUES ($1, $2, 'PENDIENTE', $3)
     ON CONFLICT (lote_id) DO UPDATE SET updated_at = now()
     RETURNING id`,
    [lote.id, lote.tipo_proceso, actorId]
  )
  const reporteId = repRows[0].id

  const servicios = await serviciosDelLote(client, lote.id)
  let creados = 0, actualizados = 0, excluidos = 0

  for (const svc of servicios) {
    const { validacion, datos_completos, motivo_exclusion } = validarItem(svc, lote, config)

    // Vencimiento por destinatario (SLA desde fecha_ingreso, con festivos)
    const { rows: vRows } = await client.query(
      `SELECT public.fn_sumar_dias_habiles($1::date, $2::int) AS venc`,
      [svc.fecha_base, sla]
    )
    const fechaVenc = vRows[0]?.venc || null

    // ¿Ya existe el ítem?
    const { rows: exist } = await client.query(
      `SELECT id, estado FROM public.reportes_grupales_items
       WHERE reporte_id = $1 AND servicio_id = $2`,
      [reporteId, svc.servicio_id]
    )

    if (!exist[0]) {
      // Evitar que entre un servicio que ya está activo en OTRO reporte (criterio #8)
      const { rows: enOtro } = await client.query(
        `SELECT 1 FROM public.reportes_grupales_items
         WHERE servicio_id = $1 AND reporte_id <> $2 AND estado = ANY($3)`,
        [svc.servicio_id, reporteId, ITEM_ACTIVOS]
      )
      if (enOtro[0]) { excluidos++; continue }

      const estadoItem = motivo_exclusion ? 'EXCLUIDO' : (datos_completos ? 'VALIDADO' : 'PENDIENTE')
      const { rows: ins } = await client.query(
        `INSERT INTO public.reportes_grupales_items
           (reporte_id, servicio_id, mascota_nombre, propietario_nombre, canal_destino,
            plan_codigo, peso_kg, fecha_base, fecha_vencimiento, estado, validacion, datos_completos, motivo_exclusion,
            es_alcaldia)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14)
         RETURNING id`,
        [reporteId, svc.servicio_id, svc.mascota_nombre, svc.propietario_nombre, svc.canal_destino,
         svc.plan_codigo, svc.peso_kg, svc.fecha_base, fechaVenc, estadoItem,
         JSON.stringify(validacion), datos_completos, motivo_exclusion, svc.es_alcaldia === true]
      )
      creados++
      await evento(client, { reporteId, itemId: ins[0].id, servicioId: svc.servicio_id,
        tipo: 'CREADO', detalle: { datos_completos, motivo_exclusion, generado_por_raw: generadoPor || null }, actor: actorId })
    } else {
      // No tocar los ya enviados; refrescar validación de los demás
      if (['ENVIADO', 'REENVIADO'].includes(exist[0].estado)) { actualizados++; continue }
      let nuevoEstado = exist[0].estado
      if (motivo_exclusion) nuevoEstado = 'EXCLUIDO'
      else if (exist[0].estado === 'EXCLUIDO') nuevoEstado = datos_completos ? 'VALIDADO' : 'PENDIENTE'
      else if (exist[0].estado !== 'VENCIDO') nuevoEstado = datos_completos ? 'VALIDADO' : 'PENDIENTE'

      await client.query(
        `UPDATE public.reportes_grupales_items
         SET mascota_nombre=$2, propietario_nombre=$3, canal_destino=$4, plan_codigo=$5, peso_kg=$6,
             fecha_base=$7, fecha_vencimiento=$8, estado=$9, validacion=$10::jsonb,
             datos_completos=$11, motivo_exclusion=$12, es_alcaldia=$13
         WHERE id=$1`,
        [exist[0].id, svc.mascota_nombre, svc.propietario_nombre, svc.canal_destino, svc.plan_codigo, svc.peso_kg,
         svc.fecha_base, fechaVenc, nuevoEstado, JSON.stringify(validacion), datos_completos, motivo_exclusion,
         svc.es_alcaldia === true]
      )
      if (motivo_exclusion && exist[0].estado !== 'EXCLUIDO') {
        excluidos++
        await evento(client, { reporteId, itemId: exist[0].id, servicioId: svc.servicio_id,
          tipo: 'EXCLUIDO_CAMBIO_PLAN', detalle: { motivo_exclusion, generado_por_raw: generadoPor || null }, actor: actorId })
      }
      actualizados++
    }
  }

  // Ancla del reporte = el vencimiento más próximo de sus ítems activos
  await client.query(
    `UPDATE public.reportes_grupales r
     SET fecha_base = sub.min_base, fecha_vencimiento = sub.min_venc
     FROM (SELECT MIN(fecha_base) AS min_base, MIN(fecha_vencimiento) AS min_venc
           FROM public.reportes_grupales_items
           WHERE reporte_id = $1 AND estado <> 'EXCLUIDO') sub
     WHERE r.id = $1`,
    [reporteId]
  )
  await recomputarReporte(client, reporteId)
  return { reporteId, creados, actualizados, excluidos }
}

export async function agregarServicioAReporteGrupal({ servicioId, personalId }) {
  if (!servicioId) return { status: 422, body: { ok: false, error: 'servicio_id requerido' } }
  const actorId = uuidOrNull(personalId)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const { rows: servicios } = await client.query(
      `SELECT s.id, s.estado, s.lote_id, p.tipo_proceso, p.nombre AS plan_nombre
       FROM public.servicios s
       JOIN public.planes p ON p.id = s.plan_id
       WHERE s.id = $1
       FOR UPDATE OF s`,
      [servicioId]
    )
    const servicio = servicios[0]

    if (!servicio) {
      await client.query('ROLLBACK')
      return { status: 404, body: { ok: false, error: 'Servicio no encontrado' } }
    }

    if (!['CREMACION_GRUPAL', 'COMPOSTAJE_GRUPAL'].includes(servicio.tipo_proceso)) {
      await client.query('ROLLBACK')
      return {
        status: 422,
        body: { ok: false, error: 'El servicio no pertenece a un proceso grupal reportable' },
      }
    }

    if (servicio.estado === 'CANCELADO') {
      await client.query('ROLLBACK')
      return { status: 422, body: { ok: false, error: 'No se puede reportar un servicio cancelado' } }
    }

    const { rows: reporteExistente } = await client.query(
      `SELECT r.id AS reporte_id, r.estado AS reporte_estado, l.id AS lote_id, l.numero_lote
       FROM public.reportes_grupales_items i
       JOIN public.reportes_grupales r ON r.id = i.reporte_id
       JOIN public.lotes_grupales l ON l.id = r.lote_id
       WHERE i.servicio_id = $1
         AND i.estado = ANY($2::text[])
       LIMIT 1`,
      [servicioId, ITEM_ACTIVOS]
    )

    if (reporteExistente[0]) {
      await client.query('COMMIT')
      return {
        status: 200,
        body: {
          ok: true,
          ya_en_reporte: true,
          reporte_id: reporteExistente[0].reporte_id,
          lote_id: reporteExistente[0].lote_id,
          numero_lote: reporteExistente[0].numero_lote,
          estado: reporteExistente[0].reporte_estado,
        },
      }
    }

    let lote = null
    let loteCreado = false

    if (servicio.lote_id) {
      const { rows: lotesActuales } = await client.query(
        `SELECT * FROM public.lotes_grupales WHERE id = $1 FOR UPDATE`,
        [servicio.lote_id]
      )
      lote = lotesActuales[0]

      if (!lote) {
        await client.query('ROLLBACK')
        return { status: 409, body: { ok: false, error: 'El servicio apunta a un lote inexistente' } }
      }

      if (lote.estado !== 'COMPLETADO') {
        await client.query('ROLLBACK')
        return {
          status: 409,
          body: {
            ok: false,
            error: `El servicio ya pertenece al lote ${lote.numero_lote}, pero ese lote esta ${lote.estado}. Completalo antes de generar reporte.`,
          },
        }
      }
    } else {
      const { rows: lotesDisponibles } = await client.query(
        `SELECT l.*
         FROM public.lotes_grupales l
         LEFT JOIN public.reportes_grupales r ON r.lote_id = l.id
         WHERE l.tipo_proceso = $1
           AND l.estado = 'COMPLETADO'
           AND (r.id IS NULL OR r.estado = 'PENDIENTE')
         ORDER BY COALESCE(l.fecha_completado, l.fecha_proceso) DESC, l.created_at DESC
         LIMIT 1
         FOR UPDATE OF l`,
        [servicio.tipo_proceso]
      )
      lote = lotesDisponibles[0]

      if (!lote) {
        await client.query('LOCK TABLE public.lotes_grupales IN SHARE ROW EXCLUSIVE MODE')
        const { rows: conteo } = await client.query(
          `SELECT COUNT(*)::int AS total
           FROM public.lotes_grupales
           WHERE EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM NOW())`
        )
        const numeroLote = `L-${new Date().getFullYear()}-${String((conteo[0]?.total || 0) + 1).padStart(3, '0')}`
        const { rows: nuevo } = await client.query(
          `INSERT INTO public.lotes_grupales
           (numero_lote, tipo_proceso, fecha_proceso, fecha_completado, estado, cantidad_mascotas, coordinador_id)
         VALUES ($1, $2, CURRENT_DATE, CURRENT_DATE, 'COMPLETADO', 0, $3)
         RETURNING *`,
          [numeroLote, servicio.tipo_proceso, actorId]
        )
        lote = nuevo[0]
        loteCreado = true
      }

      await client.query(`UPDATE public.servicios SET lote_id = $2 WHERE id = $1`, [servicioId, lote.id])
    }

    const { rows: conteoServicios } = await client.query(
      `SELECT COUNT(*)::int AS total FROM public.servicios WHERE lote_id = $1`,
      [lote.id]
    )
    await client.query(
      `UPDATE public.lotes_grupales SET cantidad_mascotas = $2 WHERE id = $1`,
      [lote.id, conteoServicios[0]?.total || 0]
    )

    // El servicio quedó vinculado a un lote COMPLETADO: reflejarlo en la
    // operación igual que el botón "Completar lote" de LotesGrupales. Sin esto
    // el servicio se queda EN_CUARTO_FRIO para siempre (su lote ya no vuelve a
    // completarse) y el cuarto frío lo sigue contando en custodia — al
    // 2026-07-10 había 124 servicios represados así en el Kanban.
    await client.query(
      `UPDATE public.servicios SET estado = 'EN_PRODUCCION'
       WHERE id = $1
         AND estado NOT IN ('EN_PRODUCCION','LISTO','EN_ENTREGA','ENTREGADO','CANCELADO')`,
      [servicioId]
    )
    const { rows: cfAbiertos } = await client.query(
      `SELECT id, estado, nevera_codigo FROM public.cuarto_frio
       WHERE servicio_id = $1 AND fecha_salida IS NULL
       FOR UPDATE`,
      [servicioId]
    )
    if (cfAbiertos.length) {
      await client.query(
        `UPDATE public.cuarto_frio SET estado = 'TRASLADADO', fecha_salida = now()
         WHERE id = ANY($1::uuid[])`,
        [cfAbiertos.map((r) => r.id)]
      )
      for (const cf of cfAbiertos) {
        await client.query(
          `INSERT INTO public.cuarto_frio_movimientos
             (cuarto_frio_id, personal_id, tipo, nevera_anterior, nevera_nueva, estado_anterior, estado_nuevo, notas)
           VALUES ($1, $2, 'SALIDA_TENJO', $3, NULL, $4, 'TRASLADADO', $5)`,
          [cf.id, actorId, cf.nevera_codigo || null, cf.estado,
           `Salida registrada al vincular el servicio al lote ${lote.numero_lote} (COMPLETADO) desde Control grupal`]
        )
      }
    }

    const resultado = await construirReporteDeLote(client, lote, { generadoPor: actorId })
    await evento(client, {
      reporteId: resultado.reporteId,
      servicioId,
      tipo: 'SERVICIO_AGREGADO_DESDE_CONTROL',
      detalle: { numero_lote: lote.numero_lote, lote_creado: loteCreado, actor_raw: personalId || null },
      actor: actorId,
    })

    await client.query('COMMIT')
    return {
      status: 200,
      body: {
        ok: true,
        reporte_id: resultado.reporteId,
        lote_id: lote.id,
        numero_lote: lote.numero_lote,
        lote_creado: loteCreado,
        ...resultado,
      },
    }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}

/** Endpoint: marcar reporte GENERADO con el PDF ya producido y subido. */
export async function marcarGenerado({ reporteId, personalId, body = {} }) {
  const actorId = uuidOrNull(personalId)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(`SELECT * FROM public.reportes_grupales WHERE id=$1 FOR UPDATE`, [reporteId])
    const rep = rows[0]
    if (!rep) { await client.query('ROLLBACK'); return { status: 404, body: { error: 'Reporte no encontrado' } } }

    await client.query(
      `UPDATE public.reportes_grupales
       SET storage_path = COALESCE($2, storage_path),
           estado = CASE WHEN estado = 'PENDIENTE' THEN 'GENERADO' ELSE estado END,
           pdf_generado_en = now(), generado_por = COALESCE(generado_por, $3)
       WHERE id = $1`,
      [reporteId, body.storage_path || null, actorId]
    )
    // Certificado propio de cada mascota de la Alcaldía (migr. 199): { itemId: url }
    for (const [itemId, url] of Object.entries(body.items_pdf || {})) {
      if (!uuidOrNull(itemId) || typeof url !== 'string' || !url) continue
      await client.query(
        `UPDATE public.reportes_grupales_items SET storage_path = $3
          WHERE id = $1 AND reporte_id = $2 AND es_alcaldia`,
        [itemId, reporteId, url]
      )
    }
    await evento(client, { reporteId, tipo: 'GENERADO', detalle: { storage_path: body.storage_path, items_pdf: body.items_pdf || null, actor_raw: personalId || null }, actor: actorId })
    await client.query('COMMIT')
    return { status: 200, body: { ok: true } }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }
}

/**
 * Endpoint: enviar el reporte a los destinatarios (o reenviar).
 * body: { pdf_url, pdf_urls?: {itemId: url}, items?: [itemId], fromNumber?, reenvio?: bool, motivo?, mensajes?: {itemId: texto} }
 * - No envía ítems con datos incompletos (criterio #10).
 * - Idempotente: salta los ya ENVIADO salvo reenvío explícito con motivo (criterio #7).
 * - Cada intento (éxito o error) queda persistido (criterios #5, #6).
 * - Una mascota de la Alcaldía (migr. 199) recibe SOLO su certificado propio
 *   (`pdf_urls[itemId]` o el guardado en su ítem); el del lote nunca le sale.
 */
export async function enviarReporte({ reporteId, personalId, body = {}, automatico = false }) {
  const actorId = uuidOrNull(personalId)
  const pool0 = pool
  const { rows: repRows } = await pool0.query(`SELECT * FROM public.reportes_grupales WHERE id=$1`, [reporteId])
  const rep = repRows[0]
  if (!rep) return { status: 404, body: { error: 'Reporte no encontrado' } }

  const pdfUrl = body.pdf_url || null
  if (body.reenvio && !body.motivo?.trim())
    return { status: 422, body: { error: 'El reenvío requiere un motivo.' } }

  const { rows: lotes } = await pool0.query(`SELECT * FROM public.lotes_grupales WHERE id=$1`, [rep.lote_id])
  const lote = lotes[0]

  const config = await cargarConfigGrupales(pool0)
  const usarPlantilla = config.usar_plantilla === true || config.usar_plantilla === 'true'
  const canalOperativo = transporteWhatsAppOperativo() === 'META'
    ? 'WHATSAPP_META' : 'WHATSAPP_ZOLUTIUM'

  // ítems objetivo
  const filtro = body.items?.length ? `AND id = ANY($2)` : ``
  const params = body.items?.length ? [reporteId, body.items] : [reporteId]
  const { rows: items } = await pool0.query(
    `SELECT * FROM public.reportes_grupales_items WHERE reporte_id = $1 ${filtro}`, params
  )

  const resumen = { enviados: 0, omitidos: [], errores: [] }

  for (const item of items) {
    const yaEnviado = ['ENVIADO', 'REENVIADO'].includes(item.estado)
    if (yaEnviado && !body.reenvio) { resumen.omitidos.push({ mascota: item.mascota_nombre, motivo: 'Ya enviado' }); continue }
    if (item.estado === 'EXCLUIDO') { resumen.omitidos.push({ mascota: item.mascota_nombre, motivo: item.motivo_exclusion || 'Excluido' }); continue }
    if (!item.datos_completos)      { resumen.omitidos.push({ mascota: item.mascota_nombre, motivo: 'Datos incompletos' }); continue }

    const pdfItem = item.es_alcaldia
      ? (body.pdf_urls?.[item.id] || item.storage_path || null)
      : (pdfUrl || rep.storage_path || null)
    if (!pdfItem) {
      resumen.omitidos.push({ mascota: item.mascota_nombre,
        motivo: item.es_alcaldia ? 'Falta su certificado propio (Alcaldía): regenera el reporte' : 'No hay PDF generado para enviar' })
      continue
    }

    // Candado (migr. 261): el automático y una persona pueden coincidir. Se reclama
    // ANTES de ir a Meta. Una reclama vieja es un envío que se cayó a mitad: no se
    // sabe si salió, y solo una persona puede retomarlo.
    const { rowCount: reclamado } = await pool0.query(
      `UPDATE public.reportes_grupales_items SET reclamado_en = now()
        WHERE id = $1
          AND (reclamado_en IS NULL OR (NOT $2::boolean AND reclamado_en < now() - interval '10 minutes'))
          AND ($3::boolean OR estado NOT IN ('ENVIADO', 'REENVIADO'))`,
      [item.id, automatico, !!body.reenvio])
    if (!reclamado) { resumen.omitidos.push({ mascota: item.mascota_nombre, motivo: 'Ya se envió o se está enviando' }); continue }

    const mensaje = body.mensajes?.[item.id] || mensajeReporte(item, lote)

    // Envío (red, fuera de transacción) → luego se persiste atómicamente
    let envioOk = null, envioErr = null
    try {
      if (usarPlantilla && config.plantilla_nombre) {
        // Fuera de la ventana de 24h: plantilla aprobada (HSM) con PDF de cabecera
        envioOk = await enviarPlantillaOperativa({
          telefono: item.canal_destino,
          propietario: item.propietario_nombre,
          petName: item.mascota_nombre,                 // {{contact.name_pets}} = solo mascota
          plantillaNombre: config.plantilla_nombre,
          idioma: config.plantilla_idioma || 'es_MX',
          pdfUrl: pdfItem,
          pdfFilename: `Certificado ${etiquetaProceso(lote.tipo_proceso)} ${item.mascota_nombre}.pdf`,
          personalId: actorId,
        })
      } else {
        // La línea operativa es fija; `body.fromNumber` se descarta a propósito
        // para que la pantalla no pueda sacar un certificado por otra empresa.
        envioOk = await enviarWhatsAppOperativo({
          telefono: item.canal_destino, nombre: item.propietario_nombre,
          mensaje, pdfUrl: pdfItem,
          pdfFilename: `Certificado ${etiquetaProceso(lote.tipo_proceso)} ${item.mascota_nombre}.pdf`,
          personalId: actorId,
        })
      }
    } catch (e) { envioErr = e.message }

    const client = await pool0.connect()
    try {
      await client.query('BEGIN')
      if (envioOk) {
        await client.query(
          `INSERT INTO public.reportes_grupales_envios
             (item_id, reporte_id, servicio_id, canal, destino, pdf_url, message_id, contact_id,
              estado, es_reenvio, motivo_reenvio, enviado_por, automatico)
           VALUES ($1,$2,$3,$11,$4,$5,$6,$7,'ENVIADO',$8,$9,$10,$12)`,
          [item.id, reporteId, item.servicio_id, item.canal_destino, pdfItem,
           envioOk.messageId, envioOk.contactId, !!body.reenvio, body.reenvio ? body.motivo.trim() : null, actorId,
           canalOperativo, automatico]
        )
        await client.query(
          `UPDATE public.reportes_grupales_items SET estado=$2, enviado_en=now(), reclamado_en=NULL WHERE id=$1`,
          [item.id, body.reenvio ? 'REENVIADO' : 'ENVIADO']
        )
        await evento(client, { reporteId, itemId: item.id, servicioId: item.servicio_id,
          tipo: body.reenvio ? 'REENVIO' : 'ENVIADO',
          detalle: { message_id: envioOk.messageId, contact_id: envioOk.contactId, motivo: body.motivo || null, actor_raw: personalId || null }, actor: actorId })
        // Marcar el recordatorio de certificado/reporte como ENTREGADO en el tablero de Producción
        await client.query(
          `UPDATE public.servicio_recordatorios sr
           SET estado = 'ENTREGADO', fecha_fin_prod = COALESCE(sr.fecha_fin_prod, CURRENT_DATE)
           FROM public.recordatorios r
           WHERE sr.recordatorio_id = r.id
             AND sr.servicio_id = $1
             AND sr.estado <> 'ENTREGADO'
             AND COALESCE(sr.origen, '') <> 'REMOVIDO'
             AND r.categoria = 'digital'
             AND (r.nombre ILIKE '%certificad%' OR r.nombre ILIKE '%reporte%')`,
          [item.servicio_id]
        )
        resumen.enviados++
      } else {
        await client.query(
          `INSERT INTO public.reportes_grupales_envios
             (item_id, reporte_id, servicio_id, canal, destino, pdf_url, estado, error, es_reenvio, motivo_reenvio, enviado_por, automatico)
           VALUES ($1,$2,$3,$10,$4,$5,'ERROR',$6,$7,$8,$9,$11)`,
          [item.id, reporteId, item.servicio_id, item.canal_destino, pdfItem, envioErr,
           !!body.reenvio, body.reenvio ? body.motivo?.trim() : null, actorId,
           canalOperativo, automatico]
        )
        await client.query(`UPDATE public.reportes_grupales_items SET estado='ERROR', reclamado_en=NULL WHERE id=$1`, [item.id])
        await evento(client, { reporteId, itemId: item.id, servicioId: item.servicio_id,
          tipo: 'ERROR', detalle: { error: envioErr, actor_raw: personalId || null }, actor: actorId })
        resumen.errores.push({ mascota: item.mascota_nombre, error: envioErr })
      }
      await recomputarReporte(client, reporteId)
      await client.query('COMMIT')
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {})
      resumen.errores.push({ mascota: item.mascota_nombre, error: 'Error persistiendo envío: ' + e.message })
    } finally { client.release() }
  }

  log('[grupales/enviar]', rep.id, JSON.stringify(resumen))
  return { status: 200, body: resumen }
}

/**
 * Historial de envíos de certificados grupales e individuales (migr. 261) con el acuse de Meta cruzado
 * (Certificados › Historial). «Enviado» NO es «le llegó»: el acuse llega por el
 * webhook a whatsapp_mensajes (sent → delivered → read, o failed), igual que en
 * Automatizaciones. `soloAlcaldia` deja solo las mascotas del proyecto de la
 * Alcaldía (migr. 199); `pdf_url` es el archivo exacto que se mandó.
 */
export async function historialEnvios({ soloAlcaldia = false, limite = 200 } = {}) {
  const tope = Math.min(Math.max(parseInt(limite) || 200, 1), 500)
  const { rows } = await pool.query(
    `WITH e AS (
       SELECT e.id, e.created_at, e.estado, e.error, e.es_reenvio, e.motivo_reenvio,
              e.pdf_url, e.message_id, e.destino, e.automatico, e.enviado_por, false AS individual,
              i.mascota_nombre, i.propietario_nombre, i.es_alcaldia, rg.tipo_proceso, lg.numero_lote
         FROM public.reportes_grupales_envios e
         JOIN public.reportes_grupales_items i ON i.id = e.item_id
         JOIN public.reportes_grupales rg      ON rg.id = e.reporte_id
         LEFT JOIN public.lotes_grupales lg    ON lg.id = rg.lote_id
       UNION ALL
       SELECT k.id, k.created_at, k.estado, k.error, k.es_reenvio, NULL,
              k.pdf_url, k.message_id, k.destino, k.automatico, k.enviado_por, true,
              m.nombre, TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,'')), false, p.tipo_proceso, NULL
         FROM public.certificados_individuales_envios k
         JOIN public.servicios s     ON s.id = k.servicio_id
         JOIN public.planes p        ON p.id = s.plan_id
         JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
         LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     )
     SELECT e.*, pe.nombre AS enviado_por_nombre,
            wm.estado AS acuse, wm.estado_en AS acuse_en, wm.error AS acuse_error
       FROM e
       LEFT JOIN public.personal pe ON pe.id = e.enviado_por
       LEFT JOIN LATERAL (
         SELECT m.estado, m.estado_en, m.error
           FROM public.whatsapp_mensajes m
          WHERE e.message_id IS NOT NULL AND m.wa_message_id = e.message_id
          ORDER BY m.estado_en DESC NULLS LAST
          LIMIT 1
       ) wm ON true
      WHERE ($1::boolean = false OR e.es_alcaldia)
      ORDER BY e.created_at DESC
      LIMIT $2`,
    [soloAlcaldia === true, tope]
  )
  return rows
}

/**
 * Cambio de plan (criterio #11): permitir + sacar del lote grupal + alerta.
 * - Si el servicio está en un lote grupal, limpia servicios.lote_id.
 * - Si tenía un ítem activo en un reporte, lo marca EXCLUIDO con evento.
 * - Crea una alerta operativa (dedupe NULL para que el job no la auto-resuelva).
 * Idempotente y transaccional. Llamado desde Kanban al confirmar el cambio.
 */
export async function desvincularServicioDeGrupal({ servicioId, personalId, motivo = 'Cambio de plan', manual = false }) {
  const actorId = uuidOrNull(personalId)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const { rows: svcRows } = await client.query(
      `SELECT s.id, s.lote_id, m.nombre AS mascota
       FROM public.servicios s
       JOIN public.mascotas m ON m.id_mascota = s.mascota_id
       WHERE s.id = $1 FOR UPDATE OF s`, [servicioId]
    )
    const svc = svcRows[0]
    if (!svc) { await client.query('ROLLBACK'); return { status: 404, body: { error: 'Servicio no encontrado' } } }

    // ¿El lote actual es grupal? (solo entonces lo desvinculamos)
    let eraGrupal = false
    if (svc.lote_id) {
      const { rows: lg } = await client.query(
        `SELECT id, tipo_proceso, numero_lote FROM public.lotes_grupales WHERE id = $1`, [svc.lote_id]
      )
      eraGrupal = !!lg[0]
      if (eraGrupal) {
        await client.query(`UPDATE public.servicios SET lote_id = NULL WHERE id = $1`, [servicioId])
        // Actualizar el conteo del lote del que se retiró (svc.lote_id sigue siendo el viejo)
        const { rows: cnt } = await client.query(
          `SELECT COUNT(*)::int AS total FROM public.servicios WHERE lote_id = $1`, [svc.lote_id]
        )
        await client.query(
          `UPDATE public.lotes_grupales SET cantidad_mascotas = $2 WHERE id = $1`, [svc.lote_id, cnt[0]?.total || 0]
        )
      }
    }

    // Excluir ítem(s) activo(s) en reportes
    const { rows: items } = await client.query(
      `SELECT id, reporte_id FROM public.reportes_grupales_items
       WHERE servicio_id = $1 AND estado = ANY($2)`,
      [servicioId, ITEM_ACTIVOS]
    )
    for (const it of items) {
      await client.query(
        `UPDATE public.reportes_grupales_items
         SET estado = 'EXCLUIDO', motivo_exclusion = $2 WHERE id = $1`,
        [it.id, motivo]
      )
      await evento(client, { reporteId: it.reporte_id, itemId: it.id, servicioId,
        tipo: manual ? 'RETIRADO_DE_LOTE_MANUAL' : 'EXCLUIDO_CAMBIO_PLAN',
        detalle: { motivo, manual, actor_raw: personalId || null }, actor: actorId })
      await recomputarReporte(client, it.reporte_id)
    }

    // Alerta solo para cambios NO intencionales (cambio de plan). El retiro manual
    // es deliberado, así que no genera alerta. clave_dedupe NULL → no auto-resuelve.
    if (!manual && (eraGrupal || items.length)) {
      await client.query(
        `INSERT INTO public.alertas_operativas
           (servicio_id, lote_id, modulo_origen, tipo_alerta, prioridad, mensaje, accion_recomendada, clave_dedupe, metadata)
         VALUES ($1, NULL, 'REPORTES_GRUPALES', 'CAMBIO_PLAN', 'ALTA', $2, $3, NULL, $4::jsonb)`,
        [servicioId,
         `${svc.mascota} cambió de plan y se sacó del lote grupal — revisar reclasificación`,
         'Confirmar el nuevo proceso y, si aplica, reasignar a otro lote',
         JSON.stringify({ mascota: svc.mascota, motivo, items_excluidos: items.length })]
      )
    }

    await client.query('COMMIT')
    return { status: 200, body: { desvinculado: eraGrupal, items_excluidos: items.length } }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally { client.release() }
}
