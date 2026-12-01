import test from 'node:test'
import assert from 'node:assert/strict'
import {
  pendienteComision, repartirPago, validarPagoComision, etiquetaMetodoComision, etiquetaViaComision,
} from '../src/lib/pagoComisionesCalculo.js'

const svc = (id, fecha, comision, pagada = 0, descontada = false) =>
  ({ id, fecha_ingreso: fecha, comision_aliado: comision, comision_pagada: pagada, comision_descontada: descontada })

test('pendiente: comisión menos lo pagado; la descontada nunca se debe', () => {
  assert.equal(pendienteComision(svc('a', '2026-11-01', 50000)), 50000)
  assert.equal(pendienteComision(svc('a', '2026-11-01', 50000, 20000)), 30000)
  assert.equal(pendienteComision(svc('a', '2026-11-01', 50000, 60000)), 0)
  assert.equal(pendienteComision(svc('a', '2026-11-01', 50000, 0, true)), 0)
  assert.equal(pendienteComision(null), 0)
})

test('reparto exacto: todas quedan pagadas', () => {
  const r = repartirPago(80000, [svc('b', '2026-11-05', 30000), svc('a', '2026-11-01', 50000)])
  assert.deepEqual(r.lineas.map(l => [l.servicio_id, l.monto, l.parcial]), [['a', 50000, false], ['b', 30000, false]])
  assert.equal(r.sobrante, 0)
  assert.equal(r.totalPendiente, 80000)
})

test('pago menor: de la más vieja a la más nueva, la última queda parcial', () => {
  const r = repartirPago(60000, [svc('c', '2026-11-09', 40000), svc('a', '2026-11-01', 50000), svc('b', '2026-11-05', 30000)])
  assert.deepEqual(r.lineas.map(l => [l.servicio_id, l.monto, l.parcial]), [['a', 50000, false], ['b', 10000, true]])
  assert.equal(r.sobrante, 0)
})

test('pago mayor que lo pendiente: queda sobrante (se rechaza)', () => {
  const r = repartirPago(100000, [svc('a', '2026-11-01', 50000, 10000)])
  assert.equal(r.lineas[0].monto, 40000)
  assert.equal(r.sobrante, 60000)
})

test('las ya pagadas o descontadas no reciben nada', () => {
  const r = repartirPago(30000, [svc('a', '2026-11-01', 50000, 50000), svc('b', '2026-11-02', 20000, 0, true), svc('c', '2026-11-03', 30000)])
  assert.deepEqual(r.lineas.map(l => l.servicio_id), ['c'])
})

test('misma fecha: desempata por id (dos pantallas reparten igual)', () => {
  const r = repartirPago(10000, [svc('z', '2026-11-01', 10000), svc('m', '2026-11-01', 10000)])
  assert.equal(r.lineas[0].servicio_id, 'm')
})

test('pesos enteros: los decimales no rompen el cuadre', () => {
  const r = repartirPago('50000.4', [svc('a', '2026-11-01', 49999.6)])
  assert.equal(r.lineas[0].monto, 50000)
  assert.equal(r.sobrante, 0)
})

test('validar: pide cada dato y bloquea fecha futura y sobrepago', () => {
  const base = {
    valor: 50000, fecha: '2026-12-01', hoy: '2026-12-01', metodo: 'NEQUI',
    pagadoPor: 'p1', archivo: { name: 'x.jpg' }, servicios: [svc('a', '2026-11-01', 50000)],
  }
  assert.equal(validarPagoComision(base), null)
  assert.match(validarPagoComision({ ...base, servicios: [] }), /al menos una/)
  assert.match(validarPagoComision({ ...base, valor: 0 }), /valor/)
  assert.match(validarPagoComision({ ...base, fecha: '2026-12-02' }), /futura/)
  assert.match(validarPagoComision({ ...base, metodo: 'EFECTIVO' }), /método/)
  assert.match(validarPagoComision({ ...base, pagadoPor: '' }), /responsable/)
  assert.match(validarPagoComision({ ...base, archivo: null }), /comprobante/)
  assert.match(validarPagoComision({ ...base, valor: 70000 }), /supera/)
  assert.match(validarPagoComision({ ...base, servicios: [svc('a', '2026-11-01', 50000, 50000)] }), /supera|saldo/)
  // Pago parcial: válido.
  assert.equal(validarPagoComision({ ...base, valor: 20000 }), null)
})

test('etiquetas', () => {
  assert.equal(etiquetaMetodoComision('NEQUI'), 'Nequi')
  assert.equal(etiquetaMetodoComision('TRANSFERENCIA'), 'Transferencia bancaria')
  assert.equal(etiquetaViaComision('PAGO_REGISTRADO'), 'Pagado con comprobante:')
  assert.equal(etiquetaViaComision('LIQUIDACION'), 'Liquidado:')
})
