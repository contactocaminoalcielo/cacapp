// Reglas puras del pago de comisiones a veterinarias con comprobante (migr. 243).
// Sin imports de la app: lo prueban los tests con node:test.
//
// REGLA DEL VALOR (la misma que valida `registrar_pago_comision` en la base):
//   · El valor pagado se reparte entre las comisiones ELEGIDAS de la más vieja
//     a la más nueva; cada una recibe como máximo lo que tiene pendiente.
//   · Si alcanza para todas, todas quedan PAGADAS. Si no, la última que toca
//     queda PARCIAL (sigue pendiente lo que falta) y las siguientes no reciben.
//   · Un valor MAYOR que lo pendiente de las elegidas se rechaza: no existe
//     «saldo a favor» de comisión, y esa plata no tendría a dónde ir.
//   · Lo que se guarda es exactamente lo repartido: suma de líneas = valor.

export const METODOS_PAGO_COMISION = [
  { k: 'TRANSFERENCIA', label: 'Transferencia bancaria' },
  { k: 'NEQUI',         label: 'Nequi' },
  { k: 'DAVIPLATA',     label: 'Daviplata' },
]

export const etiquetaMetodoComision = k =>
  METODOS_PAGO_COMISION.find(m => m.k === k)?.label || k || '—'

// Pesos enteros: la plata de las comisiones no lleva centavos, y comparar
// 49999.999 con 50000 es lo que hace que un pago «no cuadre» sin razón.
const pesos = n => Math.round(Number(n) || 0)

// Lo que ESCRIBE una persona en «Valor pagado», en formato colombiano: el punto
// separa miles y la coma los decimales. «50.000», «$ 50.000», «1.234.567» y
// «50000» son lo mismo que se ve en el comprobante. Con Number() a secas,
// «50.000» se leía como CINCUENTA pesos. Una coma seguida de 1-2 dígitos al
// final son centavos (se redondea); seguida de 3 («50,000») se toma como miles,
// que es como lo escribe quien copia el valor de un pantallazo en inglés.
// Devuelve un entero ≥ 0, o NaN si el texto no es un número.
export function parsearPesos(texto) {
  if (typeof texto === 'number') return Number.isFinite(texto) ? Math.max(0, Math.round(texto)) : NaN
  const t = String(texto ?? '').replace(/[\s$]/g, '').replace(/COP/i, '')
  if (t === '') return 0
  const m = t.match(/^(.*),(\d{1,2})$/)
  const entero = (m ? m[1] : t).replace(/[.,]/g, '')
  if (!/^\d+$/.test(entero)) return NaN
  const n = Number(entero + (m ? '.' + m[2] : ''))
  return Math.round(n)
}

// Valor pagado: número (ya parseado) o texto de la persona.
const valorPesos = v => {
  const n = parsearPesos(v)
  return Number.isFinite(n) ? n : 0
}

// Lo que la empresa todavía le debe a la vet por un servicio. La comisión
// DESCONTADA del cobro nunca se debe (la vet ya se la quedó al cobrar).
export function pendienteComision(s) {
  if (!s || s.comision_descontada) return 0
  return Math.max(0, pesos(s.comision_aliado) - pesos(s.comision_pagada))
}

// Orden del reparto: fecha de ingreso ascendente y, a igual fecha, el id (para
// que dos pantallas repartan igual el mismo pago).
function ordenReparto(a, b) {
  const fa = String(a.fecha_ingreso || ''), fb = String(b.fecha_ingreso || '')
  if (fa !== fb) return fa < fb ? -1 : 1
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0
}

// servicios: los elegidos (con id, fecha_ingreso, comision_aliado, comision_pagada,
// comision_descontada). Devuelve { lineas, totalPendiente, sobrante } donde
// cada línea es { servicio_id, monto, pendiente, parcial }. `sobrante` > 0
// significa que el valor excede lo pendiente.
export function repartirPago(valor, servicios) {
  let resto = valorPesos(valor)
  const ordenados = [...(servicios || [])].sort(ordenReparto)
  const lineas = []
  let totalPendiente = 0
  for (const s of ordenados) {
    const pendiente = pendienteComision(s)
    totalPendiente += pendiente
    if (pendiente <= 0 || resto <= 0) continue
    const monto = Math.min(pendiente, resto)
    resto -= monto
    lineas.push({ servicio_id: s.id, monto, pendiente, parcial: monto < pendiente })
  }
  return { lineas, totalPendiente, sobrante: Math.max(0, resto) }
}

// Valida el formulario completo antes de subir nada. Devuelve el texto del
// primer problema o null si está listo para guardar.
export function validarPagoComision({ valor, fecha, hoy, metodo, pagadoPor, archivo, servicios }) {
  const v = valorPesos(valor)
  if (!servicios || servicios.length === 0) return 'Elige al menos una comisión a pagar.'
  if (!(v > 0)) return 'Escribe el valor pagado.'
  if (!fecha) return 'Escribe la fecha del pago.'
  if (hoy && fecha > hoy) return 'La fecha del pago no puede ser futura.'
  if (!METODOS_PAGO_COMISION.some(m => m.k === metodo)) return 'Elige el método de pago.'
  if (!pagadoPor) return 'Elige quién hizo el pago (responsable).'
  if (!archivo) return 'Adjunta el comprobante de la transferencia.'
  const { lineas, totalPendiente, sobrante } = repartirPago(v, servicios)
  if (sobrante > 0)
    return `El valor pagado supera lo pendiente de las comisiones elegidas (${totalPendiente}). Elige más comisiones o corrige el valor.`
  if (lineas.length === 0) return 'Las comisiones elegidas no tienen saldo pendiente.'
  const suma = lineas.reduce((a, l) => a + l.monto, 0)
  if (suma !== v) return 'El reparto no coincide con el valor pagado.'
  return null
}

// Etiqueta de cada forma en que una comisión quedó pagada (libro comisiones_aliados).
export function etiquetaViaComision(via) {
  return via === 'CRUCE_REGISTRO'  ? 'Cruce al registrar:'
       : via === 'CRUCE_RECIBO'    ? 'Cruce en recibo:'
       : via === 'LIQUIDACION'     ? 'Liquidado:'
       : via === 'PAGO_REGISTRADO' ? 'Pagado con comprobante:'
       : ''
}

// ── Filtro de la pestaña Comisiones (reporte Orbit dic-2026: «encontrar más
// fácilmente las comisiones pendientes y las que ya están pagas») ───────────
// Por SERVICIO: PENDIENTES = todavía se le debe algo a la vet; PAGADAS = nada
// (descontada al cobrar, o pagada aparte); TODAS = sin filtro.
export const FILTROS_COMISION = ['PENDIENTES', 'PAGADAS', 'TODAS']

export function comisionEnFiltro(s, filtro) {
  if (filtro === 'PENDIENTES') return pendienteComision(s) > 0
  if (filtro === 'PAGADAS') return pendienteComision(s) <= 0
  return true
}

/**
 * Veterinarias que tienen al menos un servicio en el filtro. Con PENDIENTES,
 * de la que más se le debe a la que menos (lo urgente arriba).
 * @param {Array<{aliado, servicios}>} grupos
 */
export function filtrarGruposComision(grupos, filtro) {
  const out = (grupos || []).filter(g => (g.servicios || []).some(s => comisionEnFiltro(s, filtro)))
  if (filtro === 'PENDIENTES') {
    const debe = g => g.servicios.reduce((a, s) => a + pendienteComision(s), 0)
    return out.map(g => [g, debe(g)]).sort((a, b) => b[1] - a[1]).map(([g]) => g)
  }
  return out
}

/** Cuántos servicios caen en cada filtro (para los chips). */
export function conteoFiltrosComision(grupos) {
  let pendientes = 0, pagadas = 0
  for (const g of grupos || []) for (const s of g.servicios || []) {
    if (pendienteComision(s) > 0) pendientes++
    else pagadas++
  }
  return { PENDIENTES: pendientes, PAGADAS: pagadas, TODAS: pendientes + pagadas }
}
