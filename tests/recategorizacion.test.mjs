import test from 'node:test'
import assert from 'node:assert/strict'
import {
  esRecatSoloComision, etiquetaRango, fmtKg, rangoPorPrecio, pesoDeDescripcion,
  armarRecategorizacion, infoRecategorizacion, textoCambioRango, textoCambioPeso,
  textoCortoRango, lineasRecategorizacion,
} from '../src/lib/recategorizacion.js'

// Catálogo de muestra con la forma de `planes_precios` (precios de ECO_GRUPAL / BÁSICO).
const FILAS = [
  { plan_id: 1, rango_nombre: 'PETIT',   precio: 79000 },
  { plan_id: 1, rango_nombre: 'FELINO',  precio: 99000 },
  { plan_id: 1, rango_nombre: '1-10KG',  precio: 109000 },
  { plan_id: 1, rango_nombre: '11-20KG', precio: 139000 },
  { plan_id: 2, rango_nombre: '1-10KG',  precio: 189000 },
  { plan_id: 2, rango_nombre: '11-20KG', precio: 219000 },
  // Dos bandas con el mismo precio en el plan 3: el precio no identifica la banda.
  { plan_id: 3, rango_nombre: 'FELINO',  precio: 150000 },
  { plan_id: 3, rango_nombre: '1-10KG',  precio: 150000 },
]

test('solo comisión: «comisi…» sin «valor»; el rango y el peso no lo confunden', () => {
  assert.equal(esRecatSoloComision('💼 Comisión del aliado recalculada (el precio no cambió) (Básico, 6.16 kg): comisión $ 1 → $ 2.'), true)
  assert.equal(esRecatSoloComision('⚖️ Precio recategorizado por nuevo peso (Básico, 12.5 kg): rango 1-10 kg → 11-20 kg · peso 10.5 → 12.5 kg · valor $ 1 → $ 2 · comisión $ 1 → $ 2.'), false)
  assert.equal(esRecatSoloComision(null), false)
})

test('etiquetaRango', () => {
  assert.equal(etiquetaRango('11-20KG'), '11-20 kg')
  assert.equal(etiquetaRango('PETIT'), 'Petit (<1 kg)')
  assert.equal(etiquetaRango('FELINO'), 'Felino (tarifa fija)')
  assert.equal(etiquetaRango(null), null)
  assert.equal(etiquetaRango('OTRO'), 'OTRO')
})

test('fmtKg escribe con coma y sin ceros de sobra', () => {
  assert.equal(fmtKg(12.5), '12,5 kg')
  assert.equal(fmtKg('11'), '11 kg')
  assert.equal(fmtKg(0), null)
  assert.equal(fmtKg(null), null)
})

test('rangoPorPrecio: la banda cobrada, solo si el precio la identifica sin dudas', () => {
  assert.equal(rangoPorPrecio(FILAS, 1, 109000), '1-10KG')
  assert.equal(rangoPorPrecio(FILAS, '2', '219000'), '11-20KG')   // ids y precios como texto
  assert.equal(rangoPorPrecio(FILAS, 1, 139000.4), '11-20KG')      // tolerancia de medio peso
  assert.equal(rangoPorPrecio(FILAS, 1, 189000), null)             // precio de OTRO plan
  assert.equal(rangoPorPrecio(FILAS, 3, 150000), null)             // ambiguo: no adivina
  assert.equal(rangoPorPrecio(FILAS, 1, 0), null)
  assert.equal(rangoPorPrecio(null, 1, 109000), null)
})

test('pesoDeDescripcion lee el formato fijo de aplicarRecalculoPorPeso', () => {
  assert.equal(pesoDeDescripcion('⚖️ Precio recategorizado por nuevo peso (Básico, 12.5 kg): valor $ 1 → $ 2.'), 12.5)
  assert.equal(pesoDeDescripcion('🐾 Precio recategorizado por cambio de especie (Eco-grupal, 2 kg): valor …'), 2)
  assert.equal(pesoDeDescripcion('nota cualquiera'), null)
})

test('armarRecategorizacion no escribe lo que no se sabe', () => {
  assert.deepEqual(
    armarRecategorizacion({ pesoAntes: null, pesoDespues: '11.1', rangoAntes: '1-10KG', rangoDespues: '11-20KG',
      valorPlanAntes: 189000, valorPlanDespues: 219000, motivo: 'peso', origen: 'KANBAN' }),
    { peso_despues_kg: 11.1, rango_antes: '1-10KG', rango_despues: '11-20KG',
      valor_plan_antes: 189000, valor_plan_despues: 219000, motivo: 'peso', origen: 'KANBAN' })
  assert.deepEqual(armarRecategorizacion({}), {})
})

test('infoRecategorizacion: novedad de la 241 (estructurada)', () => {
  const info = infoRecategorizacion({
    id: 'n1',
    descripcion: '⚖️ Precio recategorizado por nuevo peso (Básico, 12.3 kg): rango 1-10 kg → 11-20 kg · valor $ 189.000 → $ 219.000.',
    valor_antes: 189000, valor_despues: '219000',
    recategorizacion: { peso_antes_kg: 10.5, peso_despues_kg: 12.3, rango_antes: '1-10KG', rango_despues: '11-20KG',
      valor_plan_antes: 189000, valor_plan_despues: 219000, motivo: 'peso', origen: 'GESTION' },
    revisado_en: null,
  })
  assert.equal(info.estructurado, true)
  assert.equal(info.soloComision, false)
  assert.equal(textoCambioRango(info), '1-10 kg → 11-20 kg')
  assert.equal(textoCambioPeso(info), '10,5 kg → 12,3 kg')
  assert.equal(textoCortoRango(info), '1-10 → 11-20 kg')
  assert.equal(info.valorDespues, 219000)
  assert.equal(info.revisadoEn, null)
  const lineas = lineasRecategorizacion(info)
  assert.equal(lineas[0], 'Rango: 1-10 kg → 11-20 kg')
  assert.equal(lineas[1], 'Peso: 10,5 kg → 12,3 kg')
  assert.match(lineas[2], /^Valor del plan: /)
  assert.match(lineas[3], /^Valor a cobrar: /)
  assert.equal(lineas[4], 'Desde: Gestión › Mascotas')
})

test('infoRecategorizacion: novedad vieja (sin detalle) → solo lo que hay, sin inventar rango', () => {
  const info = infoRecategorizacion({
    descripcion: '⚖️ Precio recategorizado por nuevo peso (Básico, 38.26 kg): valor $ 1 → $ 2.',
    valor_antes: 1, valor_despues: 2,
    revisor: null,
  })
  assert.equal(info.estructurado, false)
  assert.equal(info.rangoAntes, null)
  assert.equal(info.rangoDespues, null)
  assert.equal(info.pesoDespues, 38.26)
  assert.equal(textoCambioRango(info), null)
  assert.equal(textoCortoRango(info), null)
  assert.equal(textoCambioPeso(info), '→ 38,26 kg')
  assert.deepEqual(lineasRecategorizacion(info).map(l => l.split(':')[0]), ['Peso', 'Valor a cobrar'])
})

test('rango: sin el anterior, mismo rango, PETIT/FELINO', () => {
  assert.equal(textoCambioRango({ rangoAntes: null, rangoDespues: '11-20KG' }), '→ 11-20 kg')
  assert.equal(textoCortoRango({ rangoAntes: null, rangoDespues: '11-20KG' }), '→ 11-20 kg')
  assert.equal(textoCambioRango({ rangoAntes: '11-20KG', rangoDespues: '11-20KG' }), '11-20 kg (mismo rango)')
  assert.equal(textoCortoRango({ rangoAntes: '11-20KG', rangoDespues: '11-20KG' }), '11-20 kg (mismo rango)')
  assert.equal(textoCambioRango({ rangoAntes: 'PETIT', rangoDespues: 'FELINO' }), 'Petit (<1 kg) → Felino (tarifa fija)')
  assert.equal(textoCortoRango({ rangoAntes: 'PETIT', rangoDespues: 'FELINO' }), 'Petit → Felino')
  assert.equal(textoCortoRango({ rangoAntes: 'PETIT', rangoDespues: '1-10KG' }), 'Petit → 1-10')
  assert.equal(textoCambioRango(null), null)
})

test('validación: revisor y fecha', () => {
  const info = infoRecategorizacion({
    descripcion: '⚖️ … (Básico, 12 kg): valor $ 1 → $ 2.',
    recategorizacion: { rango_despues: '11-20KG' },
    revisado_en: '2026-12-01T15:00:00Z',
    revisor: { nombre: 'Ana', apellido: 'Gómez' },
  })
  assert.equal(info.revisadoEn, '2026-12-01T15:00:00Z')
  assert.equal(info.revisor, 'Ana Gómez')
  // pesoDespues cae al texto cuando el detalle no lo trae
  assert.equal(info.pesoDespues, 12)
})

test('motivo especie se reconoce también en novedades viejas', () => {
  assert.equal(infoRecategorizacion({ descripcion: '🐾 Precio recategorizado por cambio de especie (Básico, 2 kg): valor …' }).motivo, 'especie')
  assert.equal(infoRecategorizacion({ descripcion: '⚖️ Precio recategorizado por nuevo peso (Básico, 2 kg): valor …' }).motivo, 'peso')
})

test('rango anterior: manda la ficha; si el cobrado no coincide se guardan los dos', async () => {
  const { elegirRangoAntes } = await import('../src/lib/recategorizacion.js')
  assert.deepEqual(elegirRangoAntes('1-10KG', '1-10KG'),
    { rangoAntes: '1-10KG', rangoAntesCobrado: null, rangoAntesFicha: null })
  assert.deepEqual(elegirRangoAntes('1-10KG', null),
    { rangoAntes: '1-10KG', rangoAntesCobrado: null, rangoAntesFicha: null })
  assert.deepEqual(elegirRangoAntes(null, '11-20KG'),
    { rangoAntes: '11-20KG', rangoAntesCobrado: null, rangoAntesFicha: null })
  assert.deepEqual(elegirRangoAntes(null, null),
    { rangoAntes: null, rangoAntesCobrado: null, rangoAntesFicha: null })
  // La ficha decía 11-20 kg pero el servicio estaba COBRADO como 1-10 kg.
  const e = elegirRangoAntes('1-10KG', '11-20KG')
  assert.deepEqual(e, { rangoAntes: '11-20KG', rangoAntesCobrado: '1-10KG', rangoAntesFicha: '11-20KG' })

  const guardado = armarRecategorizacion({ ...e, rangoDespues: '21-35KG', pesoDespues: 22 })
  assert.equal(guardado.rango_antes, '11-20KG')
  assert.equal(guardado.rango_antes_cobrado, '1-10KG')
  assert.equal(guardado.rango_antes_ficha, '11-20KG')

  const info = infoRecategorizacion({ descripcion: '⚖️ … (Básico, 22 kg): valor …', recategorizacion: guardado })
  assert.equal(textoCambioRango(info), '11-20 kg → 21-35 kg (cobrado como 1-10 kg)')
  assert.equal(textoCortoRango(info), '11-20 → 21-35 kg')
  // Sin diferencia no hay nota.
  assert.equal(textoCambioRango({ rangoAntes: '1-10KG', rangoDespues: '11-20KG' }), '1-10 kg → 11-20 kg')
})

test('sin_detalle (bundle viejo, la DB lo rellena): se puede validar pero no trae rango', () => {
  const info = infoRecategorizacion({
    descripcion: '⚖️ Precio recategorizado por nuevo peso (Básico, 12 kg): valor $ 1 → $ 2.',
    recategorizacion: { sin_detalle: true }, revisado_en: null,
  })
  assert.equal(info.estructurado, true)
  assert.equal(info.sinDetalle, true)
  assert.equal(textoCambioRango(info), null)
  assert.equal(textoCambioPeso(info), '→ 12 kg')
})

test('mensajeAvisoPropietario: texto completo con rango cobrado y omisiones', async () => {
  const { mensajeAvisoPropietario } = await import('../src/lib/recategorizacion.js')
  const info = infoRecategorizacion({
    tipo_novedad: 'RECATEGORIZACION_PESO', valor_antes: 189000, valor_despues: 219000,
    descripcion: 'x', recategorizacion: {
      rango_antes: '1-10KG', rango_despues: '11-20KG', peso_antes_kg: 10.5, peso_despues_kg: 12.3,
    },
  })
  const m = mensajeAvisoPropietario({ info, cliente: 'María Pérez', mascota: 'Luna', plan: 'Básico' })
  assert.match(m, /^Hola María, te escribimos de Camino al Cielo sobre el servicio de Luna\./)
  assert.match(m, /registramos 12,3 kg, lo que corresponde al rango de 11-20 kg del plan Básico \(antes estaba en el rango de 1-10 kg\)\./)
  assert.match(m, /se ajustó de .*189\.000 a .*219\.000\./)
  assert.doesNotMatch(m, /undefined|null|NaN/)

  // Sin datos: no inventa rango, peso ni valores.
  const vacio = mensajeAvisoPropietario({
    info: infoRecategorizacion({ tipo_novedad: 'RECATEGORIZACION_PESO', descripcion: '', recategorizacion: { sin_detalle: true } }),
    cliente: '', mascota: 'Toby', plan: null,
  })
  assert.equal(vacio, 'Hola, te escribimos de Camino al Cielo sobre el servicio de Toby. Si tienes alguna duda, responde este mensaje y con gusto te ayudamos.')
})
