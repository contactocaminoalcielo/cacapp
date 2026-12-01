import test from 'node:test'
import assert from 'node:assert/strict'
import { calcularPagoServicio } from '../src/lib/pagoAdicionalesCalculo.js'
import {
  clasificarServicioCartera, resumirCarteraVet, nivelCartera, NIVEL_CARTERA, UMBRAL_SALDO,
} from '../src/lib/carteraVetCalculo.js'

// Forma de producción: servicio de vet de descuento inmediato con recibo a la vet.
const HOY = '2026-12-01'
const CORTE = '2026-06-09'
const aliado = (modalidad = 'DESCUENTO_INMEDIATO') => ({ nombre: 'Clínica X', modalidad_comision: modalidad })
const svc = (extra = {}) => ({
  id: 's1', aliado_origen_id: 'vet-1', estado: 'EN_CUARTO_FRIO', estado_pago: 'PENDIENTE',
  fecha_ingreso: '2026-11-10', valor_total: 126750, valor_pagado: 0, comision_descontada: true,
  aliados: aliado(), ...extra,
})
const reciboVet = { tipo: 'VETERINARIA', created_at: '2026-11-10T15:00:00Z', pago_aplicado: 0 }
const reciboCli = { tipo: 'CLIENTE', created_at: '2026-11-10T15:00:00Z', pago_aplicado: 0 }
const memopet = (extra = {}) => ({ id: 'm1', origen: 'ADICIONAL', estado: 'LISTO', precio_cobrado: 26000, created_at: '2026-11-20T10:00:00Z', recordatorios: { nombre: 'Memopet' }, ...extra })

const clasif = (s, recibos = [reciboVet], adicionales = []) =>
  clasificarServicioCartera({ svc: s, recibos, pago: calcularPagoServicio({ svc: s, adicionales, recibos }), hoy: HOY, corte: CORTE })

test('nivel: 1 pendiente es amarillo, 2 o más rojo, 0 nada', () => {
  assert.equal(nivelCartera(0), NIVEL_CARTERA.NINGUNO)
  assert.equal(nivelCartera(1), NIVEL_CARTERA.AMARILLO)
  assert.equal(nivelCartera(2), NIVEL_CARTERA.ROJO)
  assert.equal(nivelCartera(7), NIVEL_CARTERA.ROJO)
})

test('recibo a la veterinaria sin pagar: cuenta con todo el saldo del servicio', () => {
  const c = clasif(svc())
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.equal(c.saldo, 126750)
  assert.match(c.motivo, /Recibo a la veterinaria/)
})

test('los adicionales NO entran al saldo de la vet (solo plan + recategorización)', () => {
  // 152.750 = plan neto 126.750 + Memopet 26.000 del portal, nada pagado.
  const c = clasif(svc({ valor_total: 152750 }), [reciboVet], [memopet()])
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.equal(c.saldo, 126750)
})

test('el adicional que el propietario le pagó a la vet tampoco cuenta', () => {
  const c = clasif(svc({ valor_total: 152750 }), [reciboVet], [memopet({ pago_en_veterinaria: true })])
  assert.equal(c.saldo, 126750)
})

test('la vet pagó el plan y solo falta un adicional del propietario: NO es cartera de la vet', () => {
  const c = clasif(svc({ valor_total: 152750, valor_pagado: 126750, estado_pago: 'PARCIAL' }), [reciboVet], [memopet()])
  assert.equal(c.cuenta, null)
})

test('recategorización: COMPLETO con saldo porque el valor subió después de pagar SÍ cuenta', () => {
  // Pagó 99.000, se recategorizó por peso a 169.000 y la marca quedó en COMPLETO.
  const c = clasif(svc({ valor_total: 169000, valor_pagado: 99000, estado_pago: 'COMPLETO' }))
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.equal(c.saldo, 70000)
  assert.match(c.motivo, /abonó 99\.000/)
})

test('el propietario paga (último recibo CLIENTE): no es deuda de la clínica', () => {
  const c = clasif(svc({ comision_descontada: false }), [reciboCli])
  assert.equal(c.cuenta, null)
})

test('sin recibo y sin descuento: lo paga el propietario', () => {
  const c = clasif(svc({ comision_descontada: false }), [])
  assert.equal(c.cuenta, null)
})

test('servicio que aún no se recoge: no está pendiente de pago', () => {
  assert.equal(clasif(svc({ estado: 'INGRESADO' }), []).cuenta, null)
  assert.equal(clasif(svc({ estado: 'EN_RECOGIDA' }), []).cuenta, null)
  // Pero si ya hay recibo (el técnico pasó), cuenta aunque el estado no se haya movido.
  assert.equal(clasif(svc({ estado: 'EN_RECOGIDA' }), [reciboVet]).cuenta, 'PENDIENTE')
})

test('cancelado, cortesía, antes del corte o sin vet: nunca cuentan', () => {
  assert.equal(clasif(svc({ estado: 'CANCELADO' })).cuenta, null)
  assert.equal(clasif(svc({ estado_pago: 'CORTESIA' })).cuenta, null)
  assert.equal(clasif(svc({ fecha_ingreso: '2026-06-01' })).cuenta, null)
  assert.equal(clasif(svc({ aliado_origen_id: null })).cuenta, null)
})

test('saldo de redondeo (< umbral) no alarma', () => {
  const c = clasif(svc({ valor_total: 126750, valor_pagado: 126750 - (UMBRAL_SALDO - 1) }))
  assert.equal(c.cuenta, null)
})

test('facturación mensual: el mes en curso va aparte; los meses cerrados sí son mora', () => {
  const fm = extra => svc({ comision_descontada: false, aliados: aliado('FACTURACION_MENSUAL'), ...extra })
  assert.equal(clasif(fm({ fecha_ingreso: '2026-12-01' }), []).cuenta, 'EN_CURSO')
  assert.equal(clasif(fm({ fecha_ingreso: '2026-11-28' }), []).cuenta, 'PENDIENTE')
  // Facturación mensual la paga SIEMPRE la vet, aunque el recibo haya salido a nombre del cliente.
  assert.equal(clasif(fm({ fecha_ingreso: '2026-11-28' }), [reciboCli]).cuenta, 'PENDIENTE')
})

test('crédito acumulado sin recibo, ya en cuarto frío: cuenta', () => {
  const c = clasif(svc({ comision_descontada: false, aliados: aliado('CREDITO_ACUMULADO') }), [])
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.match(c.motivo, /Crédito acumulado/)
})

test('resumen: cantidad, saldo y nivel solo con los pendientes; lo del mes aparte y lo viejo primero', () => {
  const fm = aliado('FACTURACION_MENSUAL')
  const filas = [
    { svc: svc({ id: 'b', fecha_ingreso: '2026-11-20', aliados: fm, comision_descontada: false }), recibos: [] },
    { svc: svc({ id: 'a', fecha_ingreso: '2026-10-05', aliados: fm, comision_descontada: false, valor_total: 99000 }), recibos: [] },
    { svc: svc({ id: 'c', fecha_ingreso: '2026-12-01', aliados: fm, comision_descontada: false }), recibos: [] },
    { svc: svc({ id: 'd', estado: 'INGRESADO', aliados: fm, comision_descontada: false }), recibos: [] },
  ].map(f => ({ ...f, pago: calcularPagoServicio({ svc: f.svc, recibos: f.recibos }) }))
  const r = resumirCarteraVet(filas, { hoy: HOY, corte: CORTE })
  assert.equal(r.cantidad, 2)
  assert.equal(r.nivel, NIVEL_CARTERA.ROJO)
  assert.equal(r.saldo, 99000 + 126750)
  assert.deepEqual(r.pendientes.map(p => p.id), ['a', 'b'])
  assert.equal(r.cantidadEnCurso, 1)
  assert.equal(r.saldoEnCurso, 126750)
})

test('sin pago precalculado, el saldo es el del servicio completo', () => {
  const c = clasificarServicioCartera({ svc: svc(), recibos: [reciboVet], hoy: HOY, corte: CORTE })
  assert.equal(c.saldo, 126750)
})
