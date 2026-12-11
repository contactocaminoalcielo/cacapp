import test from 'node:test'
import assert from 'node:assert/strict'
import {
  pendienteComision, repartirPago, validarPagoComision, etiquetaMetodoComision, etiquetaViaComision, parsearPesos,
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
  const r = repartirPago(50000.4, [svc('a', '2026-11-01', 49999.6)])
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

test('parsear valor en formato colombiano: el punto es de miles', () => {
  assert.equal(parsearPesos('50.000'), 50000)
  assert.equal(parsearPesos('$ 50.000'), 50000)
  assert.equal(parsearPesos('1.234.567'), 1234567)
  assert.equal(parsearPesos('50000'), 50000)
  assert.equal(parsearPesos('50,000'), 50000)     // copiado de un pantallazo en inglés
  assert.equal(parsearPesos('50.000,50'), 50001)  // centavos: se redondea
  assert.equal(parsearPesos('50000,4'), 50000)
  assert.equal(parsearPesos(' 80.000 COP '), 80000)
  assert.equal(parsearPesos(''), 0)
  assert.equal(parsearPesos(42000), 42000)
  assert.ok(Number.isNaN(parsearPesos('cincuenta')))
  assert.ok(Number.isNaN(parsearPesos('50.000-')))
})

test('«50.000» reparte cincuenta MIL, no cincuenta pesos', () => {
  const r = repartirPago('50.000', [svc('a', '2026-11-01', 80000)])
  assert.equal(r.lineas[0].monto, 50000)
  assert.equal(validarPagoComision({
    valor: '50.000', fecha: '2026-12-01', hoy: '2026-12-01', metodo: 'NEQUI',
    pagadoPor: 'p1', archivo: { name: 'x.jpg' }, servicios: [svc('a', '2026-11-01', 80000)],
  }), null)
})

test('pendiente redondeado: un resto de centavos NO cuenta como pendiente', () => {
  // 50.000,40 de comisión con 50.000 pagados: queda $0,40 → no debe abrir un modal vacío
  assert.equal(pendienteComision(svc('a', '2026-11-01', 50000.4, 50000)), 0)
  assert.equal(pendienteComision(svc('a', '2026-11-01', 49999.6, 0)), 50000)
  assert.equal(pendienteComision(svc('a', '2026-11-01', '50000.00', '20000.00')), 30000)
})

// ── Filtro de la pestaña Comisiones ──────────────────────────────────────────
import { comisionEnFiltro, filtrarGruposComision, conteoFiltrosComision } from '../src/lib/pagoComisionesCalculo.js'

test('filtro de comisiones: pendientes, pagadas y todas, por servicio', () => {
  const grupos = [
    { aliado: { nombre: 'Al día' }, servicios: [svc('a1', '2026-11-01', 20000, 0, true), svc('a2', '2026-11-02', 15000, 15000)] },
    { aliado: { nombre: 'Debe poco' }, servicios: [svc('b1', '2026-11-03', 10000), svc('b2', '2026-11-04', 8000, 0, true)] },
    { aliado: { nombre: 'Debe mucho' }, servicios: [svc('c1', '2026-11-05', 50000, 10000)] },
  ]
  assert.equal(comisionEnFiltro(grupos[1].servicios[0], 'PENDIENTES'), true)
  assert.equal(comisionEnFiltro(grupos[1].servicios[1], 'PENDIENTES'), false)
  assert.equal(comisionEnFiltro(grupos[1].servicios[1], 'PAGADAS'), true)
  // Con pendiente: la que más se debe primero; la vet al día no sale
  assert.deepEqual(filtrarGruposComision(grupos, 'PENDIENTES').map(g => g.aliado.nombre), ['Debe mucho', 'Debe poco'])
  // Pagadas: toda vet con al menos un servicio sin deuda
  assert.deepEqual(filtrarGruposComision(grupos, 'PAGADAS').map(g => g.aliado.nombre), ['Al día', 'Debe poco'])
  assert.equal(filtrarGruposComision(grupos, 'TODAS').length, 3)
  assert.deepEqual(conteoFiltrosComision(grupos), { PENDIENTES: 2, PAGADAS: 3, TODAS: 5 })
})

// ── Cruce con la cartera de la vet (migr. 249) ──────────────────────────────
import { planCruce, maximoCruce, repartirAbonoCartera } from '../src/lib/pagoComisionesCalculo.js'

const deuda = (id, fecha, saldoVet) => ({ id, fecha_ingreso: fecha, saldoVet })

test('cruce: el tope es el menor de los dos lados', () => {
  assert.equal(maximoCruce([svc('a', '2026-11-01', 50000), svc('b', '2026-11-02', 30000)], [deuda('x', '2026-10-01', 60000)]), 60000)
  assert.equal(maximoCruce([svc('a', '2026-11-01', 50000)], [deuda('x', '2026-10-01', 200000)]), 50000)
  assert.equal(maximoCruce([svc('a', '2026-11-01', 50000, 0, true)], [deuda('x', '2026-10-01', 200000)]), 0)   // descontada: no se debe
})

test('cruce total: los dos lados suman lo mismo y lo último queda parcial', () => {
  const p = planCruce({
    valor: 60000,
    comisiones: [svc('b', '2026-11-05', 30000), svc('a', '2026-11-01', 50000)],
    cartera: [deuda('x', '2026-10-01', 60000)],
  })
  assert.equal(p.problema, null)
  assert.deepEqual(p.lineasComision.map(l => [l.servicio_id, l.monto, l.parcial]), [['a', 50000, false], ['b', 10000, true]])
  assert.deepEqual(p.lineasCartera.map(l => [l.servicio_id, l.monto, l.parcial]), [['x', 60000, false]])
})

test('cruce parcial: la cartera se abona de lo más viejo a lo más nuevo', () => {
  const r = repartirAbonoCartera(70000, [deuda('y', '2026-10-09', 50000), deuda('x', '2026-10-01', 40000)])
  assert.deepEqual(r.lineas.map(l => [l.servicio_id, l.monto, l.parcial]), [['x', 40000, false], ['y', 30000, true]])
  assert.equal(r.sobrante, 0)
  const p = planCruce({ valor: '20.000', comisiones: [svc('a', '2026-11-01', 50000)], cartera: [deuda('x', '2026-10-01', 40000)] })
  assert.equal(p.problema, null)
  assert.equal(p.lineasComision[0].monto, 20000)
  assert.equal(p.lineasCartera[0].monto, 20000)
})

test('cruce: no deja pasar del tope ni cruzar sin los dos lados', () => {
  const com = [svc('a', '2026-11-01', 50000)], car = [deuda('x', '2026-10-01', 40000)]
  assert.match(planCruce({ valor: 45000, comisiones: com, cartera: car }).problema, /supera/)
  assert.match(planCruce({ valor: 10000, comisiones: [], cartera: car }).problema, /comisión/)
  assert.match(planCruce({ valor: 10000, comisiones: com, cartera: [] }).problema, /servicio pendiente/)
  assert.match(planCruce({ valor: 0, comisiones: com, cartera: car }).problema, /valor/)
  assert.match(planCruce({ valor: 10000, comisiones: com, cartera: car, fecha: '2026-12-12', hoy: '2026-12-11' }).problema, /futura/)
})

test('etiquetas del cruce', () => {
  assert.equal(etiquetaMetodoComision('CRUCE_CARTERA'), 'Cruce con cartera')
  assert.equal(etiquetaViaComision('CRUCE_CARTERA'), 'Cruzada con cartera:')
})
