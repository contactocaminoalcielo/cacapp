import test from 'node:test'
import assert from 'node:assert/strict'
import { calcularPagoServicio } from '../src/lib/pagoAdicionalesCalculo.js'
import {
  clasificarServicioCartera, resumirCarteraVet, agruparCarteraVets, nivelCartera, mesesPorFacturar,
  NIVEL_CARTERA, UMBRAL_SALDO, DIAS_GRACIA_FACTURACION, CARTERA_VACIA,
} from '../src/lib/carteraVetCalculo.js'

// Forma de producción: servicio de vet de descuento inmediato con recibo a la vet.
const HOY = '2026-12-15'
const CORTE = '2026-06-09'
const aliado = (modalidad = 'DESCUENTO_INMEDIATO') => ({ nombre: 'Clínica X', modalidad_comision: modalidad })
const svc = (extra = {}) => ({
  id: 's1', aliado_origen_id: 'vet-1', estado: 'EN_CUARTO_FRIO', estado_pago: 'PENDIENTE',
  fecha_ingreso: '2026-11-10', valor_total: 126750, valor_pagado: 0, comision_descontada: true,
  comision_aliado: 42250, comision_pagada: 0, es_alcaldia: false,
  aliados: aliado(), ...extra,
})
const reciboVet = { tipo: 'VETERINARIA', created_at: '2026-11-10T15:00:00Z', pago_aplicado: 0 }
const reciboCli = { tipo: 'CLIENTE', created_at: '2026-11-10T15:00:00Z', pago_aplicado: 0 }
const memopet = (extra = {}) => ({ id: 'm1', origen: 'ADICIONAL', estado: 'LISTO', precio_cobrado: 26000, created_at: '2026-11-20T10:00:00Z', recordatorios: { nombre: 'Memopet' }, ...extra })
const fmSvc = extra => svc({ comision_descontada: false, comision_aliado: 0, aliados: aliado('FACTURACION_MENSUAL'), ...extra })

const clasif = (s, recibos = [reciboVet], adicionales = [], hoy = HOY) =>
  clasificarServicioCartera({ svc: s, recibos, pago: calcularPagoServicio({ svc: s, adicionales, recibos }), hoy, corte: CORTE })
const fila = (s, recibos = [], adicionales = []) => ({ svc: s, recibos, pago: calcularPagoServicio({ svc: s, adicionales, recibos }) })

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

test('último recibo VETERINARIA seguido de uno CLIENTE: manda el último, lo paga el propietario', () => {
  const cli = { ...reciboCli, created_at: '2026-11-12T09:00:00Z' }
  assert.equal(clasif(svc(), [reciboVet, cli]).cuenta, null)
  // Y al revés (CLIENTE primero, luego VETERINARIA) sí es de la vet.
  const vet = { ...reciboVet, created_at: '2026-11-12T09:00:00Z' }
  assert.equal(clasif(svc(), [reciboCli, vet]).cuenta, 'PENDIENTE')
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

test('cancelado, cortesía, antes del corte o sin vet: nunca cuentan; la Alcaldía SÍ', () => {
  assert.equal(clasif(svc({ estado: 'CANCELADO' })).cuenta, null)
  assert.equal(clasif(svc({ estado_pago: 'CORTESIA' })).cuenta, null)
  assert.equal(clasif(svc({ fecha_ingreso: '2026-06-01' })).cuenta, null)
  assert.equal(clasif(svc({ aliado_origen_id: null })).cuenta, null)
  assert.equal(clasif(svc({ es_alcaldia: true })).cuenta, 'PENDIENTE')   // la paga la vet (David, 2-dic)
})

test('saldo de redondeo (< umbral) no alarma', () => {
  const c = clasif(svc({ valor_total: 126750, valor_pagado: 126750 - (UMBRAL_SALDO - 1) }))
  assert.equal(c.cuenta, null)
})

test('facturación mensual: mes en curso aparte; meses cerrados (pasada la gracia) son mora', () => {
  assert.equal(clasif(fmSvc({ fecha_ingreso: '2026-12-01' }), []).cuenta, 'EN_CURSO')
  assert.equal(clasif(fmSvc({ fecha_ingreso: '2026-11-28' }), []).cuenta, 'PENDIENTE')
  assert.equal(clasif(fmSvc({ fecha_ingreso: '2026-10-28' }), []).cuenta, 'PENDIENTE')
  // Facturación mensual la paga SIEMPRE la vet, aunque el recibo haya salido a nombre del cliente.
  assert.equal(clasif(fmSvc({ fecha_ingreso: '2026-11-28' }), [reciboCli]).cuenta, 'PENDIENTE')
})

test(`gracia de facturación: el mes anterior sigue «por facturar» hasta el día ${DIAS_GRACIA_FACTURACION} inclusive`, () => {
  const nov = fmSvc({ fecha_ingreso: '2026-11-20' })
  assert.equal(clasif(nov, [], [], '2026-12-01').cuenta, 'EN_CURSO')    // día 1
  assert.equal(clasif(nov, [], [], '2026-12-10').cuenta, 'EN_CURSO')    // día 10
  assert.equal(clasif(nov, [], [], '2026-12-11').cuenta, 'PENDIENTE')   // día 11
  // Dos meses atrás nunca tiene gracia.
  assert.equal(clasif(fmSvc({ fecha_ingreso: '2026-10-20' }), [], [], '2026-12-01').cuenta, 'PENDIENTE')
  // Cambio de año: el 5 de enero, diciembre sigue por facturar.
  assert.deepEqual(mesesPorFacturar('2027-01-05'), ['2027-01', '2026-12'])
  assert.deepEqual(mesesPorFacturar('2027-01-11'), ['2027-01'])
  assert.deepEqual(mesesPorFacturar(''), [])
})

test('facturación mensual a domicilio (bruto): la vet debe el NETO, sin la comisión aún no pagada', () => {
  // 169.000 bruto, comisión 42.250 sin descontar → la vet debe 126.750.
  const c = clasif(fmSvc({ valor_total: 169000, comision_aliado: 42250 }), [])
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.equal(c.saldo, 126750)
  assert.match(c.motivo, /neto sin comisión/)
  // Si a la vet ya se le pagaron 10.000 de comisión, solo se restan los 32.250 que faltan.
  assert.equal(clasif(fmSvc({ valor_total: 169000, comision_aliado: 42250, comision_pagada: 10000 }), []).saldo, 136750)
  // Con la comisión ya descontada (valor_total neto) no se resta otra vez.
  assert.equal(clasif(fmSvc({ valor_total: 126750, comision_aliado: 42250, comision_descontada: true }), []).saldo, 126750)
  // Nunca por debajo de 0: si lo que queda es solo la comisión, no hay cartera.
  assert.equal(clasif(fmSvc({ valor_total: 169000, valor_pagado: 126750, comision_aliado: 42250 }), []).cuenta, null)
})

test('crédito acumulado sin recibo, ya en cuarto frío: cuenta', () => {
  const c = clasif(svc({ comision_descontada: false, aliados: aliado('CREDITO_ACUMULADO') }), [])
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.match(c.motivo, /Crédito acumulado/)
})

test('sin el cálculo por concepto NO se cuenta con el saldo completo: queda incompleto', () => {
  const c = clasificarServicioCartera({ svc: svc({ valor_total: 152750 }), recibos: [reciboVet], hoy: HOY, corte: CORTE })
  assert.equal(c.cuenta, null)
  assert.equal(c.incompleto, true)
  const r = resumirCarteraVet([{ svc: svc(), recibos: [reciboVet], pago: null }], { hoy: HOY, corte: CORTE })
  assert.equal(r.cantidad, 0)
  assert.equal(r.incompletos, 1)
})

test('pagos sin concepto en un servicio con adicionales: el saldo queda marcado para confirmar', () => {
  // Plan neto 126.750 + Memopet 26.000; la vet abonó 100.000 en Finanzas SIN concepto.
  const s = svc({ valor_total: 152750, valor_pagado: 100000, estado_pago: 'PARCIAL' })
  const c = clasif(s, [reciboVet], [memopet()])
  assert.equal(c.cuenta, 'PENDIENTE')
  assert.equal(c.pagosSinConcepto, true)
  const r = resumirCarteraVet([fila(s, [reciboVet], [memopet()])], { hoy: HOY, corte: CORTE })
  assert.equal(r.hayPagosSinConcepto, true)
  assert.equal(r.pendientes[0].pagosSinConcepto, true)
  // Sin adicionales, un abono sin concepto es simplemente un abono al plan: no hay duda.
  assert.equal(clasif(svc({ valor_pagado: 50000 })).pagosSinConcepto, false)
})

test('resumen: cantidad, saldo y nivel solo con los pendientes; lo por facturar aparte y lo viejo primero', () => {
  const filas = [
    fila(fmSvc({ id: 'b', fecha_ingreso: '2026-11-20' })),
    fila(fmSvc({ id: 'a', fecha_ingreso: '2026-10-05', valor_total: 99000 })),
    fila(fmSvc({ id: 'c', fecha_ingreso: '2026-12-01' })),
    fila(fmSvc({ id: 'd', estado: 'INGRESADO' })),
  ]
  const r = resumirCarteraVet(filas, { hoy: HOY, corte: CORTE })
  assert.equal(r.cantidad, 2)
  assert.equal(r.nivel, NIVEL_CARTERA.ROJO)
  assert.equal(r.saldo, 99000 + 126750)
  assert.deepEqual(r.pendientes.map(p => p.id), ['a', 'b'])
  assert.equal(r.cantidadEnCurso, 1)
  assert.equal(r.saldoEnCurso, 126750)
  assert.equal(r.incompletos, 0)
})

test('varias vets: agrupa por vet, ignora recibos ANULADOS y respeta el umbral', () => {
  const s1 = svc({ id: 's1', aliado_origen_id: 'vet-1' })                       // recibo VET vigente
  const s2 = svc({ id: 's2', aliado_origen_id: 'vet-1', fecha_ingreso: '2026-11-12' })
  const s3 = svc({ id: 's3', aliado_origen_id: 'vet-2', comision_descontada: false })   // solo recibo VET ANULADO
  const s4 = svc({ id: 's4', aliado_origen_id: 'vet-2', valor_pagado: 126750 - 500 })   // 500 de redondeo
  const recibos = [
    { ...reciboVet, servicio_id: 's1', estado: 'EMITIDO' },
    { ...reciboVet, servicio_id: 's2', estado: 'EMITIDO' },
    { ...reciboVet, servicio_id: 's3', estado: 'ANULADO' },
    { ...reciboVet, servicio_id: 's4', estado: 'EMITIDO' },
  ]
  const vigentes = id => recibos.filter(r => r.servicio_id === id && r.estado !== 'ANULADO')
  const pagos = Object.fromEntries([s1, s2, s3, s4].map(s => [s.id, calcularPagoServicio({ svc: s, recibos: vigentes(s.id) })]))
  const out = agruparCarteraVets({ ids: ['vet-1', 'vet-2', 'vet-3'], svcs: [s1, s2, s3, s4], recibos, pagos, hoy: HOY, corte: CORTE })
  assert.equal(out['vet-1'].cantidad, 2)
  assert.equal(out['vet-1'].nivel, NIVEL_CARTERA.ROJO)
  assert.equal(out['vet-1'].saldo, 2 * 126750)
  // vet-2: el recibo anulado no cuenta (sin recibo ni descuento → propietario) y el otro es redondeo.
  assert.equal(out['vet-2'].cantidad, 0)
  assert.equal(out['vet-2'].nivel, NIVEL_CARTERA.NINGUNO)
  // vet-3 no tiene servicios con saldo: resumen vacío, no undefined.
  assert.equal(out['vet-3'], CARTERA_VACIA)
})
