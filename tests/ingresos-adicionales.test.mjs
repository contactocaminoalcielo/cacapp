import test from 'node:test'
import assert from 'node:assert/strict'
import {
  validarIngreso, exigeSoporte, valorNumerico, estadoVisibleIngreso, puedeAnularIngreso,
  resumenIngresosCuadre, desfaseIngresosBorrador, esFilaIngreso, etiquetaTipoIngreso,
  VALOR_MAXIMO_INGRESO, recogidoServiciosCuadre, advertenciaIngreso, prefijoSoporteIngreso,
  carpetaSoporteIngreso, digitalesPorValidar,
} from '../src/lib/ingresosAdicionales.js'

const BASE = { valor: '150.000', tipo: 'SALDO_SERVICIO', metodo: 'EFECTIVO', concepto: 'Saldo de LUNA, lo pagó la señora Marta', servicioId: 'svc-luna' }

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

test('valor con centavos se rechaza con mensaje claro (no se vuelve 15 millones)', () => {
  assert.ok(Number.isNaN(valorNumerico('150000,00')))
  assert.ok(Number.isNaN(valorNumerico('150.000,5')))
  assert.ok(Number.isNaN(valorNumerico('150000.50')))
  assert.equal(valorNumerico('150.000'), 150000)        // separador de miles
  assert.equal(valorNumerico('1,250,000'), 1250000)
  assert.match(validarIngreso({ ...BASE, valor: '150000,00' }), /sin centavos/)
})

test('recogido de servicios = total_cobrado − ingresos (app, Finanzas y PDF)', () => {
  const items = [
    { servicio_id: 's1', total_cobrado: 300000, efectivo: 300000, digital: 0 },
    { es_ingreso_adicional: true, ingreso_adicional_id: 'i1', total_cobrado: 150000, efectivo: 150000, digital: 0 },
  ]
  assert.equal(recogidoServiciosCuadre(450000, items), 300000)
  assert.equal(recogidoServiciosCuadre('450000', undefined), 450000)   // detalle aún sin cargar
  assert.equal(recogidoServiciosCuadre(null, []), 0)
})

test('advertencia de doble conteo: solo cuando la RPC pidió confirmación', () => {
  assert.equal(advertenciaIngreso({ id: 'x', ya_existia: false }), null)
  assert.equal(advertenciaIngreso(null), null)
  assert.match(advertenciaIngreso({ requiere_confirmacion: true, advertencia: 'SERVICIO_SIN_CUADRAR' }), /no se ha cuadrado.*NO lo registres/)
  assert.match(advertenciaIngreso({ requiere_confirmacion: true, advertencia: 'SERVICIO_SIN_RECIBO' }), /no tiene recibo/)
  assert.match(advertenciaIngreso({ requiere_confirmacion: true, advertencia: 'OTRA' }), /dos veces/)
})

test('soporte: carpeta exacta del técnico', () => {
  assert.equal(prefijoSoporteIngreso('t1'), 'comprobantes/ingreso_t1/')
  assert.equal(`comprobantes/${carpetaSoporteIngreso('t1')}/`, prefijoSoporteIngreso('t1'))  // ComprobanteUploader
  const nequi = { ...BASE, metodo: 'NEQUI', tecnicoId: 't1' }
  assert.equal(validarIngreso({ ...nequi, soportePath: 'comprobantes/ingreso_t1/123.jpg' }), null)
  assert.match(validarIngreso({ ...nequi, soportePath: 'comprobantes/servicio-x/123.jpg' }), /Vuelve a subir/)
})

test('digitales por validar: bloquean el cierre solo si están en el borrador', () => {
  const ingresos = [
    { id: 'a', estado: 'REGISTRADO', metodo: 'NEQUI',     cuadre_id: null },
    { id: 'b', estado: 'REGISTRADO', metodo: 'EFECTIVO',  cuadre_id: null },   // se valida al cerrar
    { id: 'c', estado: 'VALIDADO',   metodo: 'TRANSFERENCIA', cuadre_id: null },
    { id: 'd', estado: 'REGISTRADO', metodo: 'OTRO',      cuadre_id: null },   // fuera del borrador
    { id: 'e', estado: 'ANULADO',    metodo: 'NEQUI',     cuadre_id: null },
  ]
  const items = ['a', 'b', 'c'].map(id => ({ es_ingreso_adicional: true, ingreso_adicional_id: id }))
  assert.deepEqual(digitalesPorValidar(ingresos, items).map(i => i.id), ['a'])
  assert.deepEqual(digitalesPorValidar(ingresos).map(i => i.id), ['a', 'd'])
})

test('saldo de otro servicio exige el servicio; aplicar al pago solo validado y una vez (David, 2-dic)', async () => {
  const { validarIngreso, puedeAplicarIngreso, puedeAnularIngreso } = await import('../src/lib/ingresosAdicionales.js')
  const base = { valor: '80000', tipo: 'SALDO_SERVICIO', metodo: 'EFECTIVO', concepto: 'Saldo de ROCKY' }
  assert.match(validarIngreso(base), /servicio/)
  assert.equal(validarIngreso({ ...base, ref: { servicioId: 's1' } }), null)
  assert.equal(validarIngreso({ ...base, servicioId: 's1' }), null)
  assert.equal(validarIngreso({ ...base, tipo: 'ABONO' }), null)   // el abono suelto sigue sin exigirlo

  assert.equal(puedeAplicarIngreso({ estado: 'REGISTRADO', servicio_id: 's1' }), false)
  assert.equal(puedeAplicarIngreso({ estado: 'VALIDADO', servicio_id: null }), false)
  assert.equal(puedeAplicarIngreso({ estado: 'VALIDADO', servicio_id: 's1' }), true)
  assert.equal(puedeAplicarIngreso({ estado: 'VALIDADO', servicio_id: 's1', aplicado_en: '2026-12-02' }), false)
  assert.equal(puedeAnularIngreso({ estado: 'VALIDADO', servicio_id: 's1', aplicado_en: '2026-12-02' }, { esCoordinacion: true }), false)
})
