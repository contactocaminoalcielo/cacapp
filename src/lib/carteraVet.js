// src/lib/carteraVet.js — carga desde la DB la cartera pendiente de una o varias
// veterinarias (el cálculo vive en carteraVetCalculo.js, sin DB, con pruebas).
//
// Se usa ANTES de aceptar un servicio de una vet: la tarjeta y la revisión de la
// solicitud en el Tablero, la elección del aliado en Registro y «¿Referido por una
// veterinaria?» del Kanban. Lee siempre de la DB (nunca de un snapshot de la
// pantalla): un `valor_pagado` viejo ya escondió plata una vez.
import { db, dbIn, dbTodo } from '@/lib/supabase'
import { FECHA_CORTE } from '@/lib/constants'
import { hoyLocalISO } from '@/lib/utils'
import { cargarPagoServicios } from '@/lib/pagoAdicionales'
import { agruparCarteraVets, UMBRAL_SALDO, CARTERA_VACIA } from '@/lib/carteraVetCalculo'

export { NIVEL_CARTERA, CARTERA_VACIA } from '@/lib/carteraVetCalculo'

const COLS_DETALLE = 'id, aliado_origen_id, estado, estado_pago, fecha_ingreso, valor_total, valor_pagado, ' +
  'comision_descontada, comision_aliado, comision_pagada, es_alcaldia, ' +
  'mascotas ( nombre ), planes ( nombre ), aliados:aliado_origen_id ( nombre, modalidad_comision )'

// Mismo tamaño de lote que `dbIn`: más ids revientan la URL (414).
const LOTE = 60

/**
 * Cartera pendiente de varias veterinarias a la vez.
 * @returns {Promise<Record<string, object>>} por id_aliado (toda vet pedida trae su
 *          resumen, vacío si no debe nada) — ver resumirCarteraVet
 */
export async function cargarCarteraVets(aliadoIds) {
  const ids = [...new Set((aliadoIds || []).filter(Boolean))]
  if (!ids.length) return {}

  // 1. Todo lo de esas vets desde el corte, con lo mínimo para saber si tiene saldo.
  //    Por lotes de vets (URL) y cada lote con `dbTodo` (el servidor corta en 1000 sin
  //    avisar). PostgREST no compara dos columnas: el saldo (valor_total − valor_pagado)
  //    se mira aquí, NO con la marca `estado_pago` (un COMPLETO puede tener saldo).
  const base = []
  for (let i = 0; i < ids.length; i += LOTE) {
    const lote = ids.slice(i, i + LOTE)
    base.push(...await dbTodo(() => db.from('servicios')
      .select('id, valor_total, valor_pagado')
      .in('aliado_origen_id', lote)
      .neq('estado', 'CANCELADO')
      .gte('fecha_ingreso', FECHA_CORTE)
      .order('fecha_ingreso', { ascending: true })
      .order('id', { ascending: true })))
  }
  const conSaldo = base
    .filter(s => (Number(s.valor_total) || 0) - (Number(s.valor_pagado) || 0) >= UMBRAL_SALDO)
    .map(s => s.id)
  if (!conSaldo.length) return Object.fromEntries(ids.map(id => [id, CARTERA_VACIA]))

  // 2. Solo los que deben algo: el detalle, sus recibos y el reparto por concepto
  //    (el mismo cálculo de la carta de entrega y Producción, migr. 216/217).
  const [svcs, recibos, pagos] = await Promise.all([
    dbIn('servicios', COLS_DETALLE, 'id', conSaldo),
    dbIn('recibos_tecnico', 'servicio_id, tipo, created_at, estado, pago_aplicado', 'servicio_id', conSaldo),
    cargarPagoServicios(conSaldo),
  ])
  return agruparCarteraVets({ ids, svcs, recibos, pagos, hoy: hoyLocalISO(), corte: FECHA_CORTE })
}

/** Cartera de una sola veterinaria (vacía si no se pide ninguna). */
export async function cargarCarteraVet(aliadoId) {
  if (!aliadoId) return CARTERA_VACIA
  return (await cargarCarteraVets([aliadoId]))[aliadoId] || CARTERA_VACIA
}
