// src/lib/trasladosCalculo.js — reglas de los traslados adicionales, sin DB (migr. 246).
//
// Un traslado es un viaje EXTRA de un servicio: devolverle la mascota a la familia,
// volverla a entrar al cuarto frío, llevarla a otra sede. Se cobra aparte y vive
// dentro del servicio (nunca como un servicio nuevo: eso inflaba los conteos).
// Sin imports a propósito: lo prueban tests/traslados.test.mjs con node.

const num = v => Number(v) || 0

export const TIPOS_TRASLADO = {
  DEVOLUCION: { label: 'Devolución a la familia',        corto: 'Devolución', icono: '🏠' },
  REINGRESO:  { label: 'Reingreso al cuarto frío',       corto: 'Reingreso',  icono: '❄️' },
  TRASLADO:   { label: 'Traslado a otra sede o clínica', corto: 'Traslado',   icono: '🏥' },
  OTRO:       { label: 'Otro traslado',                  corto: 'Otro',       icono: '🚐' },
}

export const ESTADOS_TRASLADO = {
  PROGRAMADO: { label: 'Programado', bg: '#FEF3C7', color: '#92400E' },
  REALIZADO:  { label: 'Realizado',  bg: '#DCFCE7', color: '#166534' },
  ANULADO:    { label: 'Anulado',    bg: '#F3F4F6', color: '#6B7280' },
}

const sinTildes = s => String(s || '').toLowerCase().trim()
  .replace(/[áàä]/g, 'a').replace(/[éèë]/g, 'e').replace(/[íìï]/g, 'i')
  .replace(/[óòö]/g, 'o').replace(/[úùü]/g, 'u')

/**
 * Valor sugerido del traslado: la tarifa de la ciudad según el vehículo (igual que
 * en el Registro). Bogotá o una ciudad sin tarifa → 0: lo escribe coordinación.
 * @param {Array<{ciudad, tarifa_moto, tarifa_camioneta}>} tarifas
 */
export function tarifaTraslado(tarifas, ciudad, vehiculo) {
  const c = sinTildes(ciudad)
  if (!c || c === 'bogota') return 0
  const t = (tarifas || []).find(x => sinTildes(x.ciudad) === c)
  if (!t) return 0
  return num(vehiculo === 'MOTO' ? t.tarifa_moto : t.tarifa_camioneta)
}

/** Traslados que cuentan (los anulados no se cobran ni se reconocen). */
export const trasladosVigentes = lista => (lista || []).filter(t => t && t.estado !== 'ANULADO')

/**
 * Liquidación al cancelar el servicio (David, 9-dic-2026): se le devuelve a la
 * familia todo lo pagado MENOS lo que se retiene — los traslados (automático) y
 * los días de cuarto frío y el servicio (a mano).
 * @returns {{ traslados, cuartoFrio, servicio, retenido, pagado, aFavor, porCobrar }}
 */
export function liquidacionCancelacion({ traslados = [], cargoCuartoFrio = 0, cargoServicio = 0, pagado = 0 } = {}) {
  const t  = trasladosVigentes(traslados).reduce((s, x) => s + num(x.valor), 0)
  const cf = Math.max(0, Math.round(num(cargoCuartoFrio)))
  const sv = Math.max(0, Math.round(num(cargoServicio)))
  const retenido = t + cf + sv
  const p = num(pagado)
  return {
    traslados: t,
    cuartoFrio: cf,
    servicio: sv,
    retenido,
    pagado: p,
    aFavor:    Math.max(0, p - retenido),
    porCobrar: Math.max(0, retenido - p),
  }
}

/**
 * ¿Hace falta liquidar al cancelar? Si hay un traslado vigente o ya hay plata
 * pagada, sí: hay algo que cobrar o que devolver. Si no, se cancela como siempre.
 */
export function requiereLiquidacion({ traslados = [], pagado = 0 } = {}) {
  return trasladosVigentes(traslados).length > 0 || num(pagado) > 0
}

/** Lo abonado a cada traslado: Σ PAGO_RECIBIDO atados a él (migr. 246). */
export function abonosPorTraslado(novedades = []) {
  const m = {}
  for (const n of novedades || []) {
    if (!n?.traslado_id || n.tipo_novedad !== 'PAGO_RECIBIDO') continue
    m[n.traslado_id] = (m[n.traslado_id] || 0) + num(n.valor_ajuste)
  }
  return m
}

/** Nombre del traslado para conceptos de pago y chips. */
export function nombreTraslado(t) {
  const tipo = TIPOS_TRASLADO[t?.tipo]?.corto || 'Traslado'
  return `Traslado · ${tipo}${t?.destino ? ` → ${t.destino}` : ''}`
}
