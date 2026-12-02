// Ingresos ADICIONALES del técnico (migración 244) — acceso a datos.
//
// Las reglas viven en `ingresosAdicionales.js` (puro, con pruebas). Aquí solo
// se habla con la DB. Toda escritura va por RPC (SECURITY DEFINER): la tabla
// no tiene políticas de escritura para el navegador, así el valor de un
// ingreso no se puede cambiar después — se anula y se registra otro.
import { db } from '@/lib/supabase'
import { prefijoSoporteIngreso } from '@/lib/ingresosAdicionales'

const SEL_INGRESO = `
  id, tecnico_id, valor, metodo, tipo, concepto, pagador, referencia, soporte_path,
  servicio_id, aliado_id, fecha, registrado_por, registrado_en, estado,
  validado_por, validado_en, validacion_nota, validado_al_cerrar,
  anulado_por, anulado_en, anulado_motivo, cuadre_id,
  aplicado_en, aplicado_por, aplicado_novedad_id,
  servicio:servicio_id ( id, fecha_ingreso, mascotas:mascota_id ( nombre ) ),
  aliado:aliado_id ( nombre ),
  registrador:registrado_por ( nombre, apellido ),
  validador:validado_por ( nombre, apellido ),
  aplicador:aplicado_por ( nombre, apellido )`

/**
 * Ingresos de un técnico. Por defecto: todo lo que aún no está en un cuadre
 * CERRADO (pendiente de cuadrar, incluidos los anulados para ver el rastro)
 * más los últimos `recientes` ya cuadrados. Siempre con order: un limit sin
 * order devuelve filas al azar.
 */
export async function listarIngresosTecnico(tecnicoId, { recientes = 20 } = {}) {
  if (!tecnicoId) return []
  const [abiertos, cuadrados] = await Promise.all([
    db.from('tecnico_ingresos_adicionales').select(SEL_INGRESO)
      .eq('tecnico_id', tecnicoId).is('cuadre_id', null)
      .order('registrado_en', { ascending: false }).limit(200),
    db.from('tecnico_ingresos_adicionales').select(SEL_INGRESO)
      .eq('tecnico_id', tecnicoId).not('cuadre_id', 'is', null)
      .order('registrado_en', { ascending: false }).limit(recientes),
  ])
  if (abiertos.error) throw abiertos.error
  if (cuadrados.error) throw cuadrados.error
  return [...(abiertos.data || []), ...(cuadrados.data || [])]
}

export async function registrarIngresoAdicional(f) {
  const { data, error } = await db.rpc('registrar_ingreso_adicional', {
    p_tecnico_id:      f.tecnicoId,
    p_valor:           f.valor,
    p_metodo:          f.metodo,
    p_tipo:            f.tipo,
    p_concepto:        f.concepto,
    p_soporte_path:    f.soportePath || null,
    p_servicio_id:     f.servicioId || null,
    p_aliado_id:       f.aliadoId || null,
    p_pagador:         f.pagador || null,
    p_referencia:      f.referencia || null,
    p_idempotency_key: f.idempotencyKey || null,
    p_actor_id:        f.actorId || null,
    // false la primera vez: si hay riesgo de doble conteo la RPC no guarda y
    // devuelve { requiere_confirmacion, advertencia } para mostrarla antes.
    p_confirmar_advertencia: !!f.confirmarAdvertencia,
  })
  if (error) throw error
  return data
}

export async function validarIngresoAdicional(id, nota = null, actorId = null) {
  const { data, error } = await db.rpc('validar_ingreso_adicional', {
    p_ingreso_id: id, p_nota: nota || null, p_actor_id: actorId,
  })
  if (error) throw error
  return data
}

export async function anularIngresoAdicional(id, motivo, actorId = null) {
  const { data, error } = await db.rpc('anular_ingreso_adicional', {
    p_ingreso_id: id, p_motivo: motivo, p_actor_id: actorId,
  })
  if (error) throw error
  return data
}

/**
 * Aplica el ingreso al pago de su servicio de referencia (David, 2-dic-2026):
 * abona el valor, deja la novedad PAGO_RECIBIDO y lo amarra a ella.
 */
export async function aplicarIngresoAdicional(id, actorId = null) {
  const { data, error } = await db.rpc('aplicar_ingreso_adicional', {
    p_ingreso_id: id, p_actor_id: actorId,
  })
  if (error) throw error
  return data
}

/** Ingresos por id (las filas del cuadre traen solo el id). */
export async function ingresosPorId(ids = []) {
  const unicos = [...new Set(ids.filter(Boolean))]
  if (!unicos.length) return []
  const out = []
  for (let i = 0; i < unicos.length; i += 80) {
    const { data, error } = await db.from('tecnico_ingresos_adicionales')
      .select(SEL_INGRESO).in('id', unicos.slice(i, i + 80))
    if (error) throw error
    out.push(...(data || []))
  }
  return out
}

/**
 * Abre el soporte en una pestaña nueva con URL firmada (las publicUrl viejas
 * apuntan al Supabase Cloud muerto). La ventana se abre ANTES del await o el
 * navegador la bloquea. No se decodifica nada dentro de la app (OOM Android).
 */
export async function abrirSoporteIngreso(path) {
  if (!path) return false
  return abrirEnVentana(window.open('', '_blank'), path)
}

/**
 * Lo mismo desde una fila del cuadre, que solo trae el id del ingreso. La
 * ventana se abre primero (antes de cualquier await) y luego se busca la ruta.
 * Devuelve false si el ingreso no tiene soporte (efectivo sin foto).
 */
export async function abrirSoporteDeIngresoId(id) {
  if (!id) return false
  const w = window.open('', '_blank')
  try {
    const { data } = await db.from('tecnico_ingresos_adicionales')
      .select('soporte_path').eq('id', id).maybeSingle()
    if (!data?.soporte_path) { if (w) w.close(); return false }
    return abrirEnVentana(w, data.soporte_path)
  } catch {
    if (w) w.close()
    return false
  }
}

async function abrirEnVentana(w, path) {
  try {
    const { data } = await db.storage.from('evidencias').createSignedUrl(path, 600)
    if (!data?.signedUrl) { if (w) w.close(); return false }
    if (w) w.location = data.signedUrl
    else window.open(data.signedUrl, '_blank', 'noopener')
    return true
  } catch {
    if (w) w.close()
    return false
  }
}

/**
 * Subida desde coordinación (escritorio: sin stash ni pantalla liviana, eso es
 * del celular). Misma carpeta que usa el técnico: `comprobantes/ingreso_<id>/`.
 */
export async function subirSoporteIngreso(tecnicoId, file) {
  const tipo = (file?.type || '').toLowerCase()
  if (!(tipo.startsWith('image/') || tipo === 'application/pdf'))
    throw new Error('El soporte debe ser una imagen o un PDF.')
  if (/hei[cf]/.test(tipo)) throw new Error('Formato HEIC no soportado: usa JPG o PDF.')
  if (file.size > 25 * 1024 * 1024) throw new Error('El archivo supera 25 MB.')
  const ext  = tipo === 'application/pdf' ? 'pdf' : (tipo.split('/')[1] || 'jpg')
  // Exactamente la carpeta que exige la RPC (misma que la app del técnico).
  const path = `${prefijoSoporteIngreso(tecnicoId)}${Date.now()}_${crypto.randomUUID().slice(0, 8)}.${ext}`
  const { error } = await db.storage.from('evidencias')
    .upload(path, file, { upsert: false, contentType: file.type || undefined })
  if (error) throw new Error('No se pudo subir el soporte: ' + error.message)
  return path
}

/**
 * Busca el servicio de referencia por nombre de mascota (cualquier técnico,
 * cualquier fecha: un saldo viejo puede ser de antes del corte). `!inner` es
 * obligatorio: sin él PostgREST ignora el filtro sobre el embebido y devuelve
 * servicios que no coinciden.
 */
export async function buscarServiciosReferencia(termino) {
  const q = String(termino || '').trim()
  if (q.length < 2) return []
  const { data, error } = await db.from('servicios')
    .select('id, fecha_ingreso, estado, valor_total, valor_pagado, mascotas!inner ( nombre, clientes:cliente_id ( nombre, apellido ) )')
    .neq('estado', 'CANCELADO')
    .ilike('mascotas.nombre', `%${q}%`)
    .order('fecha_ingreso', { ascending: false })
    .limit(8)
  if (error) throw error
  return data || []
}

export async function buscarVeterinariasReferencia(termino) {
  const q = String(termino || '').trim()
  if (q.length < 2) return []
  const { data, error } = await db.from('aliados')
    .select('id_aliado, nombre')
    .ilike('nombre', `%${q}%`)
    .order('nombre')
    .limit(8)
  if (error) throw error
  return data || []
}
