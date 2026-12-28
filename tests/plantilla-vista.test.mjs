import test from 'node:test'
import assert from 'node:assert/strict'
import { vistaDePlantilla } from '../orbit-backend/src/plantilla-vista.js'

test('texto y botón de enlace quedan con los valores del envío', () => {
  const v = vistaDePlantilla({ components: [
    { type: 'BODY', text: 'Los recordatorios de {{1}} van en camino.\n\nGracias.' },
    { type: 'BUTTONS', buttons: [
      { type: 'QUICK_REPLY', text: 'Entendido' },
      { type: 'URL', text: 'Ver el avance', url: 'https://x.co/ir/{{1}}' }] },
  ] }, { 'BODY:1': 'Luna', 'BUTTON:1': 'abc' })
  assert.equal(v.cuerpo, 'Los recordatorios de Luna van en camino.\n\nGracias.')
  assert.deepEqual(v.botones, [
    { tipo: 'respuesta', texto: 'Entendido', url: null },
    { tipo: 'enlace', texto: 'Ver el avance', url: 'https://x.co/ir/abc' }])
})

test('variables con nombre, encabezado y pie; una imagen de cabecera no es texto', () => {
  const v = vistaDePlantilla({ parameter_format: 'NAMED', components: [
    { type: 'HEADER', format: 'TEXT', text: 'Hola {{ familia }}' },
    { type: 'BODY', text: '{{mascota}} y {{mascota}}' }, { type: 'FOOTER', text: 'CAC' }] },
  { 'HEADER:familia': 'Ana', 'BODY:mascota': 'Toby $& ' })
  assert.deepEqual([v.cabecera, v.cuerpo, v.pie, v.botones], ['Hola Ana', 'Toby $& y Toby $&', 'CAC', []])
  assert.equal(vistaDePlantilla({ components: [{ type: 'HEADER', format: 'IMAGE' }] }).cabecera, null)
})

test('cada tarjeta del carrusel usa sus propios valores', () => {
  const card = { components: [{ type: 'BODY', text: 'Plan {{1}}' }, { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Sí' }, { type: 'URL', text: 'Ver', url: 'https://x.co/{{1}}' }] }] }
  const v = vistaDePlantilla({ components: [{ type: 'BODY', text: 'Mira' }, { type: 'CAROUSEL', cards: [card, card] }] },
    { 'CARD:0:BODY:1': 'A', 'CARD:1:BODY:1': 'B', 'CARD:1:BUTTON:1:1': 'b' })
  assert.deepEqual(v.tarjetas.map(t => t.cuerpo), ['Plan A', 'Plan B'])
  assert.equal(v.tarjetas[1].botones[1].url, 'https://x.co/b')
})

test('una plantilla vacía o rara no tumba el envío', () => {
  assert.equal(vistaDePlantilla(null).cuerpo, '')
  assert.deepEqual(vistaDePlantilla({ components: [] }).botones, [])
})
