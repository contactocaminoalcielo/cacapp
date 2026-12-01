import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validarIngreso, exigeSoporte, valorNumerico, estadoVisibleIngreso, puedeAnularIngreso,
  resumenIngresosCuadre, desfaseIngresosBorrador, esFilaIngreso, etiquetaTipoIngreso,
  VALOR_MAXIMO_INGRESO,
} from '../src/lib/ingresosAdicionales.js'

const BASE = { valor: '150.000', tipo: 'SALDO_SERVICIO', metodo: 'EFECTIVO', concepto: 'Saldo de LUNA, lo pagó la señora Marta' }

test('efectivo con concepto: se guarda sin soporte', () => {
  assert.equal(validarIngreso(BASE), null)
})

test('todo lo que no es efectivo exige soporte, también OTRO', () => {
  for (const m of ['TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'OTRO']) {
    assert.equal(exigeSoporte(m), true, m)
    assert.match(validarIngreso({ ...BASE, metodo: m }), /comprobante/)
    assert.equal(validarIngreso({ ...BASE, metodo: m, soportePath: 'comprobantes/ingreso_x/1.jpg' }), null)
  }
  assert.equal(exigeSoporte('efectivo'), false)
})

test('valor: cero, vacío o con un cero de más no pasan', () => {
  assert.match(validarIngreso({ ...BASE, valor: '' }), /valor/)
  assert.match(validarIngreso({ ...BASE, valor: '0' }), /valor/)
  assert.match(validarIngreso({ ...BASE, valor: VALOR_MAXIMO_INGRESO + 1 }), /digitación/)
  assert.equal(valorNumerico('$ 1.250.000'), 1250000)
  assert.equal(valorNumerico(99.6), 100)
  assert.equal(valorNumerico('abc'), 0)
})

test('concepto y tipo obligatorios; no se guarda a mitad de la subida', () => {
  assert.match(validarIngreso({ ...BASE, concepto: 'pago' }), /concepto/)
  assert.match(validarIngreso({ ...BASE, tipo: 'RARO' }), /de qué/)
  assert.match(validarIngreso({ ...BASE, metodo: 'BITCOIN' }), /medio/)
  assert.match(validarIngreso({ ...BASE, subiendoSoporte: true }), /subir/)
})

test('estado visible: cuadre cerrado gana sobre validado; anulado gana sobre todo', () => {
  assert.equal(estadoVisibleIngreso({ estado: 'REGISTRADO' }), 'REGISTRADO')
  assert.equal(estadoVisibleIngreso({ estado: 'VALIDADO' }), 'VALIDADO')
  assert.equal(estadoVisibleIngreso({ estado: 'VALIDADO', cuadre_id: 'c1' }), 'CUADRADO')
  assert.equal(estadoVisibleIngreso({ estado: 'ANULADO' }), 'ANULADO')
})

test('anular: el técnico solo lo suyo sin validar; coordinación hasta que se cierre', () => {
  const ing = { id: 'i1', tecnico_id: 't1', estado: 'REGISTRADO', cuadre_id: null }
  assert.equal(puedeAnularIngreso(ing, { personalId: 't1' }), true)
  assert.equal(puedeAnularIngreso(ing, { personalId: 't2' }), false)
  assert.equal(puedeAnularIngreso({ ...ing, estado: 'VALIDADO' }, { personalId: 't1' }), false)
  assert.equal(puedeAnularIngreso({ ...ing, estado: 'VALIDADO' }, { esCoordinacion: true }), true)
  assert.equal(puedeAnularIngreso({ ...ing, cuadre_id: 'c1', estado: 'VALIDADO' }, { esCoordinacion: true }), false)
  assert.equal(puedeAnularIngreso({ ...ing, estado: 'ANULADO' }, { esCoordinacion: true }), false)
})

test('resumen del cuadre: solo las filas de ingreso, separadas por medio', () => {
  const items = [
    { servicio_id: 's1', total_cobrado: 300000, efectivo: 300000, digital: 0 },
    { es_ingreso_adicional: true, ingreso_adicional_id: 'i1', total_cobrado: 150000, efectivo: 150000, digital: 0 },
    { es_ingreso_adicional: true, ingreso_adicional_id: 'i2', total_cobrado: 80000, efectivo: 0, digital: 80000 },
    { es_entrega: true, servicio_id: 's2', total_cobrado: 50000, efectivo: 50000, digital: 0 },
  ]
  assert.deepEqual(resumenIngresosCuadre(items), { n: 2, total: 230000, efectivo: 150000, digital: 80000 })
  assert.equal(esFilaIngreso(items[0]), false)
  assert.equal(esFilaIngreso(items[3]), false)
  assert.deepEqual(resumenIngresosCuadre([]), { n: 0, total: 0, efectivo: 0, digital: 0 })
})

test('desfase con el borrador: faltan los nuevos hasta su fecha; anulados dentro bloquean', () => {
  const ingresos = [
    { id: 'i1', estado: 'VALIDADO',   fecha: '2026-11-28', cuadre_id: null },   // en el borrador
    { id: 'i2', estado: 'REGISTRADO', fecha: '2026-11-30', cuadre_id: null },   // nuevo, no está
    { id: 'i3', estado: 'REGISTRADO', fecha: '2026-12-02', cuadre_id: null },   // después de "hasta": al siguiente
    { id: 'i4', estado: 'ANULADO',    fecha: '2026-11-29', cuadre_id: null },   // anulado y estaba dentro
    { id: 'i5', estado: 'ANULADO',    fecha: '2026-11-29', cuadre_id: null },   // anulado, nunca entró
    { id: 'i6', estado: 'VALIDADO',   fecha: '2026-11-10', cuadre_id: 'c0' },   // ya cerrado en otro
  ]
  const items = [
    { es_ingreso_adicional: true, ingreso_adicional_id: 'i1' },
    { es_ingreso_adicional: true, ingreso_adicional_id: 'i4' },
    { servicio_id: 's1' },
  ]
  const { faltan, anulados } = desfaseIngresosBorrador(ingresos, items, '2026-11-30')
  assert.deepEqual(faltan.map(i => i.id), ['i2'])
  assert.deepEqual(anulados.map(i => i.id), ['i4'])
})

test('etiquetas de tipo', () => {
  assert.equal(etiquetaTipoIngreso('CARTERA_VETERINARIA'), 'Cartera de veterinaria')
  assert.equal(etiquetaTipoIngreso('X'), 'Otro')
})
