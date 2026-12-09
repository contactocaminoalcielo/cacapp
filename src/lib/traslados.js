// src/lib/traslados.js — traslados adicionales del servicio y cancelación con
// liquidación (migr. 246). Todo lo que mueve plata pasa por las RPC de la base
// (SECURITY DEFINER, solo coordinación): aquí solo se llaman y se leen.
import { db } from '@/lib/supabase'

export * from '@/lib/trasladosCalculo'

const COLS = 'id, servicio_id, tipo, origen, destino, ciudad, vehiculo, motivo, valor, tecnico_id, fecha_programada, estado, realizado_en, anulado_en, anulado_motivo, created_at, ' +
  'tecnico:tecnico_id(nombre, apellido), registrador:registrado_por(nombre, apellido)'

/**
 * Error de una RPC en palabras de la pantalla: las funciones lanzan
 * 'CODIGO: texto para coordinación' y aquí se queda solo el texto.
 */
export function mensajeTraslado(err) {
  const m = String(err?.message || err || 'Error desconocido')
  if (/servicio_traslados|registrar_traslado_servicio|cancelar_servicio_con_liquidacion|function .* does not exist|schema cache/i.test(m))
    return 'Falta aplicar la migración 246 en la base de datos.'
  const i = m.indexOf(': ')
  return /^[A-Z_]+: /.test(m) ? m.slice(i + 2) : m
}

/** Traslados de un servicio, del más viejo al más nuevo (con lo abonado a cada uno). */
export async function cargarTraslados(servicioId) {
  if (!servicioId) return []
  const [{ data, error }, { data: pagos }] = await Promise.all([
    db.from('servicio_traslados').select(COLS)
      .eq('servicio_id', servicioId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    db.from('novedades_servicio').select('traslado_id, valor_ajuste')
      .eq('servicio_id', servicioId)
      .eq('tipo_novedad', 'PAGO_RECIBIDO')
      .not('traslado_id', 'is', null),
  ])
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
