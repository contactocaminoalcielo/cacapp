// src/lib/carteraVetCalculo.js — cartera pendiente de UNA veterinaria, sin DB.
//
// REPORTE ORBIT 1-dic (Tablero, urgencia ALTA): antes de aceptar un servicio nuevo de
// una veterinaria, el equipo tiene que ver si esa vet ya debe servicios. 🟡 uno
// pendiente · 🔴 dos o más. Informa, NO bloquea: el equipo decide si autoriza.
//
// ¿Qué es «un servicio pendiente de pago de la veterinaria»? Todas estas a la vez:
//   1. Es de esa vet (`aliado_origen_id`), no está CANCELADO ni es CORTESÍA, y es del
//      corte en adelante (FECHA_CORTE: lo anterior no se opera, ver corte_datos_9_junio).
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
//      servicios con la de productos (pedido expreso del reporte).
//   5. Facturación mensual: los servicios del MES EN CURSO todavía no se han
//      facturado, así que no son mora. Se muestran aparte («en el mes») y no suben el
//      nivel de la alerta; los de meses ya cerrados sí cuentan.
//   El saldo se DERIVA de `valor_total − valor_pagado`, nunca de la marca
//   `estado_pago` (ver estado_pago_marca_vieja en memory/: un COMPLETO puede tener
//   saldo si el valor subió después de cobrar — esa recategorización SÍ cuenta).
// Sin imports de alias (@/...) a propósito: lo prueban tests/cartera-vet.test.mjs con node.
import { calcularPagoServicio, veterinariaPagaPlan } from './pagoAdicionalesCalculo.js'

const num = v => Number(v) || 0

// Por debajo de esto es redondeo (comisiones con decimales, netos con centavos), no
// deuda: no vale la pena alarmar al equipo por $400.
export const UMBRAL_SALDO = 1000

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
 * Clasifica UN servicio para la cartera de su veterinaria.
 * @param {object} p
 * @param {object} p.svc     servicios: id, aliado_origen_id, estado, estado_pago, fecha_ingreso,
 *                           valor_total, valor_pagado, comision_descontada,
 *                           aliados { nombre, modalidad_comision }
 * @param {object} p.pago    resultado de calcularPagoServicio (si no viene, se calcula sin adicionales)
 * @param {Array}  p.recibos recibos_tecnico NO anulados del servicio: tipo, created_at, pago_aplicado
 * @param {string} p.hoy     'YYYY-MM-DD' en hora de Bogotá (hoyLocalISO)
 * @param {string} p.corte   FECHA_CORTE ('YYYY-MM-DD'); opcional
 * @returns {{ cuenta: 'PENDIENTE'|'EN_CURSO'|null, saldo: number, motivo: string }}
 */
export function clasificarServicioCartera({ svc, pago = null, recibos = [], hoy = '', corte = '' } = {}) {
  const nada = { cuenta: null, saldo: 0, motivo: '' }
  if (!svc?.aliado_origen_id) return nada
  if (svc.estado === 'CANCELADO' || svc.estado_pago === 'CORTESIA') return nada
  const fecha = String(svc.fecha_ingreso || '').slice(0, 10)
  if (corte && fecha && fecha < corte) return nada

  // 2. ¿Lo paga la veterinaria? Facturación mensual: SIEMPRE la vet, sea cual sea el
  // tipo de recibo (regla de David, migr. 068: el técnico recoge cero y el aliado paga
  // con la factura del mes — ver recibo_fact_mensual_recogido_cero en memory/).
  const modalidad = svc.aliados?.modalidad_comision || ''
  if (modalidad !== 'FACTURACION_MENSUAL' && !veterinariaPagaPlan(svc, recibos)) return nada

  // 3. ¿Ya se recogió (y por tanto se cobró o se debió cobrar)?
  if (!recibos.length && SIN_RECOGER.includes(svc.estado)) return nada

  // 4. Solo el saldo del servicio: sin recordatorios ni adicionales.
  const p = pago || calcularPagoServicio({ svc, recibos })
  const saldo = Math.round(num(p.saldoPlan))
  if (saldo < UMBRAL_SALDO) return nada

  const ultimo =[...recibos].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
  const partes = []
  if (ultimo?.tipo === 'VETERINARIA') partes.push('Recibo a la veterinaria')
  else if (MODALIDAD_TEXTO[modalidad]) partes.push(MODALIDAD_TEXTO[modalidad])
  if (num(svc.valor_pagado) > 0) partes.push(`abonó ${Math.round(num(svc.valor_pagado)).toLocaleString('es-CO')}`)
  const motivo = partes.join(' · ')

  // 5. Facturación mensual del mes en curso: aún no se ha facturado.
  const mesHoy = String(hoy || '').slice(0, 7)
  if (modalidad === 'FACTURACION_MENSUAL' && mesHoy && fecha.slice(0, 7) === mesHoy)
    return { cuenta: 'EN_CURSO', saldo, motivo }
  return { cuenta: 'PENDIENTE', saldo, motivo }
}

/**
 * Resume la cartera de una veterinaria a partir de sus servicios ya clasificables.
 * @param {Array<{ svc, pago, recibos }>} filas
 * @returns {{ cantidad, saldo, nivel, pendientes: Array, enCurso: Array, cantidadEnCurso, saldoEnCurso }}
 */
export function resumirCarteraVet(filas = [], { hoy = '', corte = '' } = {}) {
  const pendientes = [], enCurso = []
  for (const f of filas) {
    const c = clasificarServicioCartera({ ...f, hoy, corte })
    if (!c.cuenta) continue
    const fila = { ...f.svc, saldoVet: c.saldo, motivo: c.motivo }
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
  }
}

/** Resumen vacío (vet sin cartera, o mientras carga). */
export const CARTERA_VACIA = Object.freeze({
  cantidad: 0, saldo: 0, nivel: NIVEL_CARTERA.NINGUNO, pendientes: [], enCurso: [], cantidadEnCurso: 0, saldoEnCurso: 0,
})
