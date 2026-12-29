import test from 'node:test'
import assert from 'node:assert/strict'
import { leerNotaTransporte, notasConTransporte, tarifaDeCiudad, montoTarifa, calcularCorreccion } from '../src/lib/transporte.js'

const NB = '\u00a0'
const compartir = { ciudad: 'Soacha compartir', tarifa_moto: 23000, tarifa_camioneta: 30000 }
const soacha    = { ciudad: 'Soacha', tarifa_moto: 18000, tarifa_camioneta: 18000 }
const LINEA = `Recargo transporte camioneta Soacha compartir: $${NB}30.000`

test('lee vehículo y tarifa de las notas', () => {
  assert.deepEqual(leerNotaTransporte(`Hola. Recargo transporte moto Soacha compartir: $${NB}23.000.`), { vehiculo: 'MOTO', ciudad: 'Soacha compartir' })
  assert.equal(leerNotaTransporte('sin nada'), null)
  assert.equal(leerNotaTransporte(null), null)
})

test('reemplaza la línea en su sitio y conserva lo demás', () => {
  assert.equal(
    notasConTransporte(`Portón azul. Recargo transporte moto Soacha compartir: $${NB}23.000. Llamar antes: 300.`, LINEA),
    `Portón azul. ${LINEA}. Llamar antes: 300.`)
  assert.equal(notasConTransporte(LINEA, LINEA), LINEA)
})

test('la agrega si no estaba y la quita al no cobrar', () => {
  assert.equal(notasConTransporte(null, LINEA), `${LINEA}.`)
  assert.equal(notasConTransporte('Portón azul.', LINEA), `Portón azul. ${LINEA}.`)
  assert.equal(notasConTransporte(`Portón azul. ${LINEA}. Llamar.`, ''), 'Portón azul. Llamar.')
  assert.equal(notasConTransporte(LINEA, ''), null)
  assert.equal(notasConTransporte(null, ''), null)
})

test('la tarifa casa sin tildes ni mayúsculas, y no confunde las dos de Soacha', () => {
  assert.equal(tarifaDeCiudad([compartir, soacha], 'SOACHA'), soacha)
  assert.equal(tarifaDeCiudad([soacha], undefined), null)
  assert.equal(montoTarifa(compartir, 'CAMIONETA'), 30000)
  assert.equal(montoTarifa(compartir, 'NO_COBRAR'), 0)
})

test('el total se mueve solo por la diferencia', () => {
  const sv = { valor_total: 164750, valor_transporte: 23000, valor_pagado: 164750 }
  assert.deepEqual(calcularCorreccion(sv, 30000), { antes: 23000, totalAntes: 164750, totalDespues: 171750, saldo: 7000 })
  assert.equal(calcularCorreccion(sv, 0).saldo, -23000)
  assert.equal(calcularCorreccion(sv, 23000).totalDespues, 164750)
})
