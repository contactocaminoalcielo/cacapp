// src/lib/carteraVetCalculo.js — cartera pendiente de UNA veterinaria, sin DB.
//
// REPORTE ORBIT 1-dic (Tablero, urgencia ALTA): antes de aceptar un servicio nuevo de
// una veterinaria, el equipo tiene que ver si esa vet ya debe servicios. 🟡 uno
// pendiente · 🔴 dos o más. Informa, NO bloquea: el equipo decide si autoriza.
//
// ¿Qué es «un servicio pendiente de pago de la veterinaria»? Todas estas a la vez:
//   1. Es de esa vet (`aliado_origen_id`), no está CANCELADO ni es CORTESÍA, y es del
//      corte en adelante (FECHA_CORTE: lo anterior no se opera, ver corte_datos_9_junio).
//      Los de la ALCALDÍA (`servicios.es_alcaldia`, migr. 199) quedan fuera: los paga
//      la Alcaldía, no la clínica (PROVISIONAL hasta que David confirme quién paga).
//   2. El plan lo paga la VETERINARIA y no el propietario. Se decide con
//      `veterinariaPagaPlan` (la misma regla que la carta de entrega, Producción y la
//      app del mensajero): manda el último recibo del técnico (VETERINARIA vs
//      CLIENTE); sin recibo, la comisión descontada o la modalidad de facturación
//      mensual / crédito acumulado. Excepción: con FACTURACIÓN MENSUAL lo paga
//      siempre la vet (migr. 068). Un servicio referido que paga el propietario NO
//      es deuda de la clínica, aunque tenga saldo.
//   3. Ya es cobrable: el técnico pasó (hay recibo) o el servicio salió de
//      INGRESADO / EN_RECOGIDA. Un servicio que aún no se recoge no se ha cobrado,
//      no está «pendiente».
//   4. El saldo que cuenta es SOLO el del servicio (plan + recategorizaciones por peso
//      o cambio de plan, que suben `valor_total`): es `saldoPlan` del cálculo por
//      concepto (pagoAdicionalesCalculo, migr. 216/217). Los recordatorios y
//      adicionales NO cuentan —ni los que debe el propietario ni los que el
//      propietario le pagó a la vet—, para que no se confunda la cartera de
//      servicios con la de productos (pedido expreso del reporte). Sin ese cálculo no
//      se adivina: el servicio se salta y el resumen queda `incompleto`.
//   5. Facturación mensual: la vet debe el NETO (migr. 020; el cuadre cobra al aliado
//      `valor_a_cobrar − comisión`). Recogida a domicilio deja `comision_descontada =
//      false` y `valor_total` en BRUTO (Registro solo descuenta en CLINICA_ALIADA), así
//      que ahí se resta la comisión aún no pagada (`comision_aliado − comision_pagada`,
//      migr. 166), nunca por debajo de 0.
//   6. Facturación mensual: lo que todavía no se ha facturado no es mora. El mes en
//      curso, y el mes ANTERIOR hasta el día DIAS_GRACIA_FACTURACION inclusive (la
//      factura del mes cerrado sale los primeros días), se muestran aparte («por
//      facturar») y no suben el nivel de la alerta.
//   El saldo se DERIVA de `valor_total − valor_pagado`, nunca de la marca
//   `estado_pago` (ver estado_pago_marca_vieja en memory/: un COMPLETO puede tener
//   saldo si el valor subió después de cobrar — esa recategorización SÍ cuenta).
// Sin imports de alias (@/...) a propósito: lo prueban tests/cartera-vet.test.mjs con node.
import { veterinariaPagaPlan } from './pagoAdicionalesCalculo.js'

const num = v => Number(v) || 0

// Por debajo de esto es redondeo (comisiones con decimales, netos con centavos), no
// deuda: no vale la pena alarmar al equipo por $400.
export const UMBRAL_SALDO = 1000

// Hasta este día del mes (inclusive) el mes ANTERIOR de una vet de facturación mensual
// sigue «por facturar»: el día 1 todo el mes cerrado saldría en mora y 🔴 en falso.
export const DIAS_GRACIA_FACTURACION = 10

export const NIVEL_CARTERA = {
  NINGUNO:  'NINGUNO',
  AMARILLO: 'AMARILLO',   // 1 servicio pendiente
  ROJO:     'ROJO',       // 2 o más
}

// Estados en los que el servicio todavía no se ha recogido (y por tanto no se ha cobrado).
const SIN_RECOGER = ['INGRESADO', 'EN_RECOGIDA']

export function nivelCartera(cantidad) {
  const n = num(cantidad)
  return n >= 2 ? NIVEL_CARTERA.ROJO : n === 1 ? NIVEL_CARTERA.AMARILLO : NIVEL_CARTERA.NINGUNO
}

const MODALIDAD_TEXTO = {
  FACTURACION_MENSUAL: 'Facturación mensual',
  CREDITO_ACUMULADO:   'Crédito acumulado',
  DESCUENTO_INMEDIATO: 'Descuento inmediato',
}

/**
 * Meses ('YYYY-MM') que una vet de facturación mensual todavía no ha recibido facturados.
 * Pura aritmética de texto sobre la fecha LOCAL (`hoyLocalISO`): nada de Date/UTC, que
 * de noche en Bogotá ya es «mañana» y movería el corte un día.
 */
export function mesesPorFacturar(hoy) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(hoy || ''))
  if (!m) return []
  const anio = +m[1], mes = +m[2], dia = +m[3]
  const actual = `${m[1]}-${m[2]}`
  if (dia > DIAS_GRACIA_FACTURACION) return [actual]
  const anterior = mes === 1 ? `${anio - 1}-12` : `${m[1]}-${String(mes - 1).padStart(2, '0')}`
  return [actual, anterior]
}

/**
 * Clasifica UN servicio para la cartera de su veterinaria.
 * @param {object} p
 * @param {object} p.svc     servicios: id, aliado_origen_id, estado, estado_pago, fecha_ingreso,
 *                           valor_total, valor_pagado, comision_descontada, comision_aliado,
 *                           comision_pagada, es_alcaldia, aliados { nombre, modalidad_comision }
 * @param {object} p.pago    resultado de calcularPagoServicio. Sin él NO se cuenta (incompleto).
 * @param {Array}  p.recibos recibos_tecnico NO anulados del servicio: tipo, created_at, pago_aplicado
 * @param {string} p.hoy     'YYYY-MM-DD' en hora de Bogotá (hoyLocalISO)
 * @param {string} p.corte   FECHA_CORTE ('YYYY-MM-DD'); opcional
 * @returns {{ cuenta: 'PENDIENTE'|'EN_CURSO'|null, saldo: number, motivo: string,
 *             incompleto?: boolean, pagosSinConcepto?: boolean }}
 */
export function clasificarServicioCartera({ svc, pago = null, recibos = [], hoy = '', corte = '' } = {}) {
  const nada = { cuenta: null, saldo: 0, motivo: '' }
  if (!svc?.aliado_origen_id) return nada
  if (svc.estado === 'CANCELADO' || svc.estado_pago === 'CORTESIA') return nada
  if (svc.es_alcaldia === true) return nada   // lo paga la Alcaldía (provisional, ver arriba)
  const fecha = String(svc.fecha_ingreso || '').slice(0, 10)
  if (corte && fecha && fecha < corte) return nada

  // 2. ¿Lo paga la veterinaria? Facturación mensual: SIEMPRE la vet, sea cual sea el
  // tipo de recibo (regla de David, migr. 068: el técnico recoge cero y el aliado paga
  // con la factura del mes — ver recibo_fact_mensual_recogido_cero en memory/).
  const modalidad = svc.aliados?.modalidad_comision || ''
  const esFM = modalidad === 'FACTURACION_MENSUAL'
  if (!esFM && !veterinariaPagaPlan(svc, recibos)) return nada

  // 3. ¿Ya se recogió (y por tanto se cobró o se debió cobrar)?
  if (!recibos.length && SIN_RECOGER.includes(svc.estado)) return nada

  // 4. Solo el saldo del servicio, sin recordatorios ni adicionales. Sin el reparto por
  // concepto no se puede separar: mejor decir «no se pudo calcular» que colar adicionales.
  if (!pago) return { ...nada, incompleto: true }
  let saldo = Math.round(num(pago.saldoPlan))

  // 5. Facturación mensual en bruto: la vet debe el neto.
  const comisionPendiente = esFM && svc.comision_descontada !== true
    ? Math.max(0, num(svc.comision_aliado) - num(svc.comision_pagada)) : 0
  saldo = Math.max(0, saldo - Math.round(comisionPendiente))
  if (saldo < UMBRAL_SALDO) return nada

  const ultimo = [...recibos].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
  const partes = []
  if (ultimo?.tipo === 'VETERINARIA') partes.push('Recibo a la veterinaria')
  else if (MODALIDAD_TEXTO[modalidad]) partes.push(MODALIDAD_TEXTO[modalidad])
  if (comisionPendiente > 0) partes.push('neto sin comisión')
  if (num(svc.valor_pagado) > 0) partes.push(`abonó ${Math.round(num(svc.valor_pagado)).toLocaleString('es-CO')}`)
  const motivo = partes.join(' · ')

  // Pagos sin concepto (abonos viejos fuera del recibo) en un servicio que además tiene
  // adicionales: uno de esos pagos pudo ser el adicional, así que el saldo del plan es
  // dudoso. Mismo criterio que el «confirmar» de pagoAdicionalesCalculo (regla 5).
  const tieneConceptos = (pago.conceptos || []).some(c => num(c.precio) > 0)
  const sinConcepto = num(pago.pagosSinConcepto) > 0 && tieneConceptos

  // 6. Facturación mensual aún no facturada.
  const cuenta = esFM && mesesPorFacturar(hoy).includes(fecha.slice(0, 7)) ? 'EN_CURSO' : 'PENDIENTE'
  return { cuenta, saldo, motivo, pagosSinConcepto: sinConcepto }
}

/**
 * Resume la cartera de una veterinaria a partir de sus servicios ya clasificables.
 * @param {Array<{ svc, pago, recibos }>} filas
 * @returns {{ cantidad, saldo, nivel, pendientes, enCurso, cantidadEnCurso, saldoEnCurso,
 *             incompletos, hayPagosSinConcepto }}
 */
export function resumirCarteraVet(filas = [], { hoy = '', corte = '' } = {}) {
  const pendientes = [], enCurso = []
  let incompletos = 0, hayPagosSinConcepto = false
  for (const f of filas) {
    const c = clasificarServicioCartera({ ...f, hoy, corte })
    if (c.incompleto) incompletos++
    if (!c.cuenta) continue
    if (c.pagosSinConcepto) hayPagosSinConcepto = true
    const fila = { ...f.svc, saldoVet: c.saldo, motivo: c.motivo, pagosSinConcepto: !!c.pagosSinConcepto }
    ;(c.cuenta === 'PENDIENTE' ? pendientes : enCurso).push(fila)
  }
  // Lo más viejo primero: es lo que más urge cobrar.
  const porFecha = (a, b) => String(a.fecha_ingreso || '').localeCompare(String(b.fecha_ingreso || '')) || String(a.id).localeCompare(String(b.id))
  pendientes.sort(porFecha); enCurso.sort(porFecha)
  const suma = arr => arr.reduce((s, x) => s + x.saldoVet, 0)
  return {
    cantidad: pendientes.length,
    saldo: suma(pendientes),
    nivel: nivelCartera(pendientes.length),
    pendientes,
    enCurso,
    cantidadEnCurso: enCurso.length,
    saldoEnCurso: suma(enCurso),
    incompletos,
    hayPagosSinConcepto,
  }
}

/** Resumen vacío (vet sin cartera, o mientras carga). */
export const CARTERA_VACIA = Object.freeze({
  cantidad: 0, saldo: 0, nivel: NIVEL_CARTERA.NINGUNO, pendientes: [], enCurso: [],
  cantidadEnCurso: 0, saldoEnCurso: 0, incompletos: 0, hayPagosSinConcepto: false,
})

/**
 * Arma la cartera de VARIAS vets con lo que trajo la DB (sin DB aquí, para probarlo):
 * descarta recibos ANULADOS, agrupa por vet y resume cada una. Toda vet pedida trae
 * su resumen (vacío si no debe nada).
 * @param {object} p
 * @param {string[]} p.ids      id_aliado pedidos
 * @param {Array}    p.svcs     servicios con saldo (detalle)
 * @param {Array}    p.recibos  recibos_tecnico de esos servicios (con `estado`)
 * @param {object}   p.pagos    { [servicio_id]: calcularPagoServicio(...) }
 */
export function agruparCarteraVets({ ids = [], svcs = [], recibos = [], pagos = {}, hoy = '', corte = '' } = {}) {
  const recibosPor = {}
  for (const r of recibos) if (r.estado !== 'ANULADO') (recibosPor[r.servicio_id] ||= []).push(r)
  const filasPor = {}
  for (const svc of svcs) {
    (filasPor[svc.aliado_origen_id] ||= []).push({ svc, pago: pagos[svc.id] || null, recibos: recibosPor[svc.id] || [] })
  }
  const out = {}
  for (const id of ids) out[id] = filasPor[id] ? resumirCarteraVet(filasPor[id], { hoy, corte }) : CARTERA_VACIA
  return out
}
