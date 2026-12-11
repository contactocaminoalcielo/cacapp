// src/lib/traslados.js — traslados adicionales del servicio y cancelación con
// liquidación (migr. 246). Todo lo que mueve plata pasa por las RPC de la base
// (SECURITY DEFINER, solo coordinación): aquí solo se llaman y se leen.
import { db } from '@/lib/supabase'

export * from '@/lib/trasladosCalculo'

const COLS_BASE = 'id, servicio_id, tipo, origen, destino, ciudad, vehiculo, motivo, valor, tecnico_id, fecha_programada, estado, realizado_en, anulado_en, anulado_motivo, created_at, ' +
  'tecnico:tecnico_id(nombre, apellido), registrador:registrado_por(nombre, apellido)'
// `recogido_en` llega con la 247: sin ella, la lectura cae a COLS_BASE.
const COLS = COLS_BASE + ', recogido_en'

/**
 * Error de una RPC en palabras de la pantalla: las funciones lanzan
 * 'CODIGO: texto para coordinación' y aquí se queda solo el texto.
 */
export function mensajeTraslado(err) {
  const m = String(err?.message || err || 'Error desconocido')
  if (/asignar_tecnico_traslado|marcar_traslado_avisado/i.test(m) && /does not exist|schema cache|could not find/i.test(m))
    return 'Falta aplicar la migración 248 en la base de datos.'
  if (/servicio_traslados|registrar_traslado_servicio|cancelar_servicio_con_liquidacion|function .* does not exist|schema cache/i.test(m))
    return 'Falta aplicar la migración 246 en la base de datos.'
  const i = m.indexOf(': ')
  return /^[A-Z_]+: /.test(m) ? m.slice(i + 2) : m
}

/** Traslados de un servicio, del más viejo al más nuevo (con lo abonado a cada uno). */
export async function cargarTraslados(servicioId) {
  if (!servicioId) return []
  const leer = cols => db.from('servicio_traslados').select(cols)
    .eq('servicio_id', servicioId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  const [primera, { data: pagos }] = await Promise.all([
    leer(COLS),
    db.from('novedades_servicio').select('traslado_id, valor_ajuste')
      .eq('servicio_id', servicioId)
      .eq('tipo_novedad', 'PAGO_RECIBIDO')
      .not('traslado_id', 'is', null),
  ])
  let { data, error } = primera
  if (error && /recogido_en/.test(error.message || '')) ({ data, error } = await leer(COLS_BASE))
  if (error) throw new Error(mensajeTraslado(error))
  const abonado = {}
  for (const p of pagos || []) abonado[p.traslado_id] = (abonado[p.traslado_id] || 0) + (Number(p.valor_ajuste) || 0)
  return (data || []).map(t => ({ ...t, abonado: abonado[t.id] || 0 }))
}

async function rpc(nombre, args) {
  const { data, error } = await db.rpc(nombre, args)
  if (error) throw new Error(mensajeTraslado(error))
  return data
}

export function registrarTraslado({ servicioId, tipo, origen, destino, ciudad, vehiculo, motivo, valor,
  tecnicoId, fechaProgramada, pagado, metodo }) {
  return rpc('registrar_traslado_servicio', {
    p_servicio_id:      servicioId,
    p_tipo:             tipo,
    p_destino:          destino,
    p_motivo:           motivo,
    p_valor:            Number(valor) || 0,
    p_origen:           origen || null,
    p_ciudad:           ciudad || null,
    p_vehiculo:         vehiculo || null,
    p_tecnico_id:       tecnicoId || null,
    p_fecha_programada: fechaProgramada || null,
    p_pagado:           !!pagado,
    p_metodo:           pagado ? metodo : null,
  })
}

export function marcarTrasladoRealizado({ trasladoId, tecnicoId, realizadoEn }) {
  return rpc('marcar_traslado_realizado', {
    p_traslado_id:  trasladoId,
    p_tecnico_id:   tecnicoId || null,
    p_realizado_en: realizadoEn || null,
  })
}

/** El técnico recogió la mascota y va al destino (migr. 247). En una devolución, sale del cuarto frío. */
export function marcarTrasladoRecogido({ trasladoId }) {
  return rpc('marcar_traslado_recogido', { p_traslado_id: trasladoId })
}

/**
 * Traslados PROGRAMADOS del técnico, con la mascota y la familia, para su app.
 * Nunca lanza: si falla (p. ej. la 247 aún no está), devuelve [] y la app sigue.
 */
export async function cargarTrasladosTecnico(tecnicoId) {
  if (!tecnicoId) return []
  const { data, error } = await db.from('servicio_traslados')
    .select(`id, servicio_id, tipo, origen, destino, ciudad, vehiculo, motivo, fecha_programada, recogido_en, created_at,
      servicios:servicio_id ( id, estado,
        mascotas:mascota_id ( nombre, peso_kg, especies ( nombre ),
          clientes:cliente_id ( nombre, apellido, whatsapp, telefono, telefono2 ) ) )`)
    .eq('tecnico_id', tecnicoId)
    .eq('estado', 'PROGRAMADO')
    .order('fecha_programada', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
  if (error) { console.warn('[traslados] no se pudieron leer los del técnico:', error.message); return [] }
  return data || []
}

// ── Tablero (migr. 248) ──────────────────────────────────────────────────────
const COLS_TABLERO = `id, servicio_id, tipo, origen, destino, ciudad, vehiculo, motivo, valor, tecnico_id,
  fecha_programada, estado, recogido_en, realizado_en, created_at,
  tecnico:tecnico_id ( nombre, apellido ),
  servicios:servicio_id ( id, estado,
    mascotas:mascota_id ( nombre, peso_kg, especies ( nombre ),
      clientes:cliente_id ( nombre, apellido, whatsapp, telefono, telefono2 ) ) )`

/**
 * Traslados que el tablero sigue: todos los PROGRAMADOS y los REALIZADOS desde
 * `desdeIso` (hoy), con la mascota, la familia y lo abonado a cada uno.
 * Nunca lanza: si falla devuelve null y el tablero sigue sin la franja.
 * Sin la 248 lee igual, pero marca `sin_registro_aviso` (no se sabe a quién se avisó).
 */
export async function cargarTrasladosTablero(desdeIso) {
  const leer = cols => db.from('servicio_traslados').select(cols)
    .or(`estado.eq.PROGRAMADO,and(estado.eq.REALIZADO,realizado_en.gte."${desdeIso}")`)
    .order('fecha_programada', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  let { data, error } = await leer(COLS_TABLERO + ', avisado_en')
  let sinAviso = false
  if (error && /avisado_en/.test(error.message || '')) {
    sinAviso = true
    ;({ data, error } = await leer(COLS_TABLERO))
  }
  if (error) { console.warn('[traslados] no se pudo leer el tablero:', error.message); return null }
  const lista = data || []
  const abonado = {}
  if (lista.length) {
    const { data: pagos } = await db.from('novedades_servicio').select('traslado_id, valor_ajuste')
      .in('traslado_id', lista.map(t => t.id))
      .eq('tipo_novedad', 'PAGO_RECIBIDO')
    for (const p of pagos || []) abonado[p.traslado_id] = (abonado[p.traslado_id] || 0) + (Number(p.valor_ajuste) || 0)
  }
  return lista.map(t => ({
    ...t,
    avisado_en: t.avisado_en ?? null,
    sin_registro_aviso: sinAviso,
    abonado: abonado[t.id] || 0,
  }))
}

/** Asignar o cambiar el técnico de un traslado que nadie ha recogido (borra el «avisado»). */
export function asignarTecnicoTraslado({ trasladoId, tecnicoId }) {
  return rpc('asignar_tecnico_traslado', { p_traslado_id: trasladoId, p_tecnico_id: tecnicoId || null })
}

/** Coordinación le mandó el WhatsApp al técnico («se mandó», no «se recibió»). */
export function marcarTrasladoAvisado({ trasladoId }) {
  return rpc('marcar_traslado_avisado', { p_traslado_id: trasladoId })
}

export function anularTraslado({ trasladoId, motivo }) {
  return rpc('anular_traslado', { p_traslado_id: trasladoId, p_motivo: motivo })
}

export function cancelarConLiquidacion({ servicioId, motivo, observacion, cargoCuartoFrio, cargoServicio, nota }) {
  return rpc('cancelar_servicio_con_liquidacion', {
    p_servicio_id:       servicioId,
    p_motivo:            motivo,
    p_observacion:       observacion || null,
    p_cargo_cuarto_frio: Number(cargoCuartoFrio) || 0,
    p_cargo_servicio:    Number(cargoServicio) || 0,
    p_nota:              nota || null,
  })
}

export function registrarDevolucionDinero({ servicioId, monto, metodo, nota }) {
  return rpc('registrar_devolucion_dinero', {
    p_servicio_id: servicioId,
    p_monto:       Number(monto) || 0,
    p_metodo:      metodo,
    p_nota:        nota || null,
  })
}

/**
 * Liquidación guardada de un servicio cancelado (o null si se canceló sin
 * liquidación, o si la 246 aún no está aplicada).
 */
export async function cargarLiquidacion(servicioId) {
  if (!servicioId) return null
  const { data, error } = await db.from('servicios')
    .select('valor_total, valor_pagado, valor_devuelto, cancel_liquidada_en, cancel_valor_antes, cancel_cargo_traslados, cancel_cargo_cuarto_frio, cancel_cargo_servicio, cancel_liquidacion_nota')
    .eq('id', servicioId).maybeSingle()
  if (error || !data?.cancel_liquidada_en) return null
  return data
}
