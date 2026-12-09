import test from 'node:test'
import assert from 'node:assert/strict'
import {
  tarifaTraslado, liquidacionCancelacion, requiereLiquidacion, abonosPorTraslado, nombreTraslado,
} from '../src/lib/trasladosCalculo.js'
import { calcularPagoServicio } from '../src/lib/pagoAdicionalesCalculo.js'

const TARIFAS = [
  { ciudad: 'Chía', tarifa_moto: 15000, tarifa_camioneta: 30000 },
  { ciudad: 'Soacha', tarifa_moto: 12000, tarifa_camioneta: 25000 },
]

test('tarifa del traslado: ciudad × vehículo; Bogotá o sin tarifa = 0', () => {
  assert.equal(tarifaTraslado(TARIFAS, 'Chía', 'MOTO'), 15000)
  assert.equal(tarifaTraslado(TARIFAS, 'chia', 'CAMIONETA'), 30000)
  assert.equal(tarifaTraslado(TARIFAS, 'Bogotá', 'MOTO'), 0)
  assert.equal(tarifaTraslado(TARIFAS, 'Tunja', 'MOTO'), 0)
  assert.equal(tarifaTraslado(TARIFAS, 'Soacha', ''), 25000)   // sin vehículo → camioneta
})

test('liquidación: devuelve lo pagado menos traslados + cuarto frío + servicio', () => {
  const r = liquidacionCancelacion({
    traslados: [{ valor: 40000, estado: 'REALIZADO' }, { valor: 99999, estado: 'ANULADO' }],
    cargoCuartoFrio: 30000, cargoServicio: 50000, pagado: 250000,
  })
  assert.equal(r.traslados, 40000)       // el anulado no cuenta
  assert.equal(r.retenido, 120000)
  assert.equal(r.aFavor, 130000)
  assert.equal(r.porCobrar, 0)
})

test('liquidación: si se retiene más de lo pagado, queda por cobrar', () => {
  const r = liquidacionCancelacion({ traslados: [{ valor: 40000, estado: 'PROGRAMADO' }], cargoCuartoFrio: '20000', pagado: 0 })
  assert.equal(r.retenido, 60000)
  assert.equal(r.porCobrar, 60000)
  assert.equal(r.aFavor, 0)
})

test('liquidación: cargos negativos o vacíos cuentan como 0', () => {
  const r = liquidacionCancelacion({ cargoCuartoFrio: -5000, cargoServicio: '', pagado: 10000 })
  assert.equal(r.retenido, 0)
  assert.equal(r.aFavor, 10000)
})

test('requiere liquidación solo con traslado vigente o con plata pagada', () => {
  assert.equal(requiereLiquidacion({ traslados: [], pagado: 0 }), false)
  assert.equal(requiereLiquidacion({ traslados: [{ estado: 'ANULADO', valor: 1 }], pagado: 0 }), false)
  assert.equal(requiereLiquidacion({ traslados: [{ estado: 'PROGRAMADO', valor: 0 }], pagado: 0 }), true)
  assert.equal(requiereLiquidacion({ traslados: [], pagado: 5000 }), true)
})

test('abonos por traslado: solo PAGO_RECIBIDO atados', () => {
  const m = abonosPorTraslado([
    { traslado_id: 't1', tipo_novedad: 'PAGO_RECIBIDO', valor_ajuste: 20000 },
    { traslado_id: 't1', tipo_novedad: 'PAGO_RECIBIDO', valor_ajuste: 5000 },
    { traslado_id: 't1', tipo_novedad: 'NOTA', valor_ajuste: 999 },
    { traslado_id: null, tipo_novedad: 'PAGO_RECIBIDO', valor_ajuste: 7000 },
  ])
  assert.deepEqual(m, { t1: 25000 })
  assert.equal(nombreTraslado({ tipo: 'DEVOLUCION', destino: 'Casa' }), 'Traslado · Devolución → Casa')
})

test('pago por concepto: el traslado lo debe la familia aunque la vet pague el plan', () => {
  const svc = { valor_total: 140000, valor_pagado: 100000, aliado_origen_id: 'vet-1', comision_descontada: true,
    aliados: { nombre: 'Clínica X', modalidad_comision: 'DESCUENTO_INMEDIATO' } }
  const r = calcularPagoServicio({
    svc,
    recibos: [{ tipo: 'VETERINARIA', created_at: '2026-12-01T10:00:00Z' }],
    traslados: [{ id: 't1', tipo: 'DEVOLUCION', destino: 'Casa', valor: 40000, estado: 'PROGRAMADO', created_at: '2026-12-05T10:00:00Z' }],
  })
  const t = r.conceptos.find(c => c.tipo === 'TRASLADO')
  assert.equal(t.pendiente, 40000)
  assert.equal(r.pendientePropietario, 40000)
  assert.equal(r.saldoVeterinaria, 0)
})

test('pago por concepto: un traslado pagado y uno anulado no quedan pendientes', () => {
  const r = calcularPagoServicio({
    svc: { valor_total: 140000, valor_pagado: 140000 },
    traslados: [
      { id: 't1', tipo: 'DEVOLUCION', destino: 'Casa', valor: 40000, estado: 'REALIZADO', created_at: '2026-12-05' },
      { id: 't2', tipo: 'OTRO', destino: 'X', valor: 10000, estado: 'ANULADO', created_at: '2026-12-06' },
    ],
    abonosTraslado: { t1: 40000 },
  })
  assert.equal(r.conceptos.filter(c => c.tipo === 'TRASLADO').length, 1)
  assert.equal(r.pendienteConceptos, 0)
})
