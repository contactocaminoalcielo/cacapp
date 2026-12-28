import test from 'node:test'
import assert from 'node:assert/strict'
import { faltaPlanta, entregaVigente, entregaParcialHecha, itemsDeLaEntrega } from '../src/lib/entregaParcial.js'

const parcial = { id: 'p', es_parcial: true,  estado: 'ENTREGADA',  created_at: '2026-10-01T10:00:00Z' }
const final   = { id: 'f', es_parcial: false, estado: 'DISPONIBLE', created_at: '2026-12-01T10:00:00Z' }

test('servicio con una sola entrega: se comporta como siempre', () => {
  const unica = { id: 'u', es_parcial: false, estado: 'ENTREGADA', created_at: '2026-10-01T10:00:00Z' }
  assert.equal(entregaVigente([unica]).id, 'u')
  assert.equal(entregaParcialHecha([unica]), null)
  assert.equal(entregaVigente([]), null)
})

test('solo la parcial hecha: no hay vigente, toca preparar la final', () => {
  assert.equal(entregaVigente([parcial]), null)
  assert.equal(entregaParcialHecha([parcial]).id, 'p')
})

test('con la final preparada manda la final, venga en el orden que venga', () => {
  assert.equal(entregaVigente([parcial, final]).id, 'f')
  assert.equal(entregaVigente([final, parcial]).id, 'f')
})

test('una parcial que el mensajero todavía no cierra sigue siendo la vigente', () => {
  assert.equal(entregaVigente([{ ...parcial, estado: 'EN_CAMINO' }]).id, 'p')
})

test('falta la planta solo mientras el servicio siga abierto', () => {
  const s = { entrega_parcial_en: '2026-10-01T10:00:00Z', estado: 'EN_PRODUCCION' }
  assert.equal(faltaPlanta(s), true)
  assert.equal(faltaPlanta({ ...s, estado: 'ENTREGADO' }), false)
  assert.equal(faltaPlanta({ estado: 'EN_PRODUCCION' }), false)
})

test('en la parcial no se firma la planta', () => {
  const items = [{ recordatorios: { nombre: 'Planta compostaje' } }, { recordatorios: { nombre: 'Huella 3D' } }]
  assert.deepEqual(itemsDeLaEntrega(items, true).map(i => i.recordatorios.nombre), ['Huella 3D'])
  assert.equal(itemsDeLaEntrega(items, false).length, 2)
})
