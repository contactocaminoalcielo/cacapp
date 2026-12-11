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

// ── Seguimiento en el tablero (migr. 248) ────────────────────────────────────
import { etapaTraslado, mensajeAvisoTraslado, PASOS_TRASLADO } from '../src/lib/trasladosCalculo.js'

test('etapa del traslado: sin técnico → sin avisar → por recoger → en camino → entregada', () => {
  const base = { estado: 'PROGRAMADO', tecnico_id: null, avisado_en: null, recogido_en: null }
  assert.equal(etapaTraslado(base).clave, 'SIN_TECNICO')
  assert.equal(etapaTraslado({ ...base, tecnico_id: 't1' }).clave, 'POR_AVISAR')
  assert.equal(etapaTraslado({ ...base, tecnico_id: 't1', avisado_en: '2026-12-11T15:00:00Z' }).clave, 'POR_RECOGER')
  assert.equal(etapaTraslado({ ...base, tecnico_id: 't1', recogido_en: '2026-12-11T16:00:00Z' }).clave, 'EN_CAMINO')
  assert.equal(etapaTraslado({ ...base, tecnico_id: 't1', estado: 'REALIZADO' }).clave, 'ENTREGADO')
  // Los pasos cumplidos caben en la lista que se pinta.
  assert.equal(etapaTraslado({ ...base, estado: 'REALIZADO' }).paso, PASOS_TRASLADO.length)
})

test('etapa: sin la 248 no se acusa a nadie de «sin avisar»', () => {
  const t = { estado: 'PROGRAMADO', tecnico_id: 't1', avisado_en: null, sin_registro_aviso: true }
  assert.equal(etapaTraslado(t).clave, 'POR_RECOGER')
})

test('etapa: atrasado solo si pasó la hora programada y nadie la recogió', () => {
  const ahora = Date.parse('2026-12-11T18:00:00Z')
  const t = { estado: 'PROGRAMADO', tecnico_id: 't1', avisado_en: 'x', fecha_programada: '2026-12-11T17:00:00Z' }
  assert.equal(etapaTraslado(t, ahora).atrasado, true)
  assert.equal(etapaTraslado({ ...t, fecha_programada: '2026-12-11T19:00:00Z' }, ahora).atrasado, false)
  assert.equal(etapaTraslado({ ...t, fecha_programada: null }, ahora).atrasado, false)
  assert.equal(etapaTraslado({ ...t, recogido_en: '2026-12-11T17:30:00Z' }, ahora).atrasado, false)   // ya va en camino
})

test('mensaje al técnico: trae el viaje y no habla de plata', () => {
  const m = mensajeAvisoTraslado({
    t: { tipo: 'DEVOLUCION', origen: 'Cuarto frío', destino: 'Calle 1 # 2-3', ciudad: 'Chía', motivo: 'La familia la quiere en casa', valor: 40000 },
    mascota: 'LUNA', especie: 'Canino', pesoKg: 12, cliente: 'Ana Pérez', contacto: '3001234567', programado: 'vie, 12 dic, 3:00 p. m.',
  })
  assert.match(m, /Devolución a la familia/)
  assert.match(m, /Mascota: LUNA \(Canino\) - 12 kg/)
  assert.match(m, /Recoger en: Cuarto frío/)
  assert.match(m, /Entregar en: Calle 1 # 2-3, Chía/)
  assert.match(m, /Programado: vie, 12 dic/)
  assert.doesNotMatch(m, /40000|40\.000|cobr/i)
  // Bogotá no se repite como ciudad; lo que falta no deja líneas «undefined».
  const b = mensajeAvisoTraslado({ t: { tipo: 'OTRO', destino: 'Clínica X', ciudad: 'Bogotá' }, mascota: 'TOBY' })
  assert.match(b, /Entregar en: Clínica X\n/)
  assert.doesNotMatch(b, /undefined|null/)
})
