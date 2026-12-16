// Digitales automáticos (migr. 251): lo que se puede probar sin base ni red.
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.JWT_SECRET ||= 'prueba'
const { armarShort, descripcionDePlantilla, leerDictamen, promptDirector } =
  await import('../orbit-backend/src/digitales-auto.js')

const mapa = { SHORT: 'rec-short', VIDEO: 'rec-video', MEMORIAL: 'rec-mem' }
const u = n => `https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/s/i/${n}.jpg`

test('short: fotos del video con su cualidad, sin repetir y con tope de 6', () => {
  const r = armarShort([
    { rec: 'rec-mem', imagen_cliente_url: u(1), imagenes_cliente_urls: null, datos_cliente: null },
    { rec: 'rec-video', imagenes_cliente_urls: [u(1), u(2), u(3), u(4), u(5)],
      datos_cliente: { Cualidad: ['Juguetona', ' Leal ', 'x'.repeat(60), '', 'Dormilona'], 'Frase o leyenda': ['y'.repeat(300), 'Gracias por tanto'] } },
    { rec: 'otro', imagenes_cliente_urls: [u(6), u(7), 'http://inseguro/x.jpg'] },
  ], mapa)
  assert.deepEqual(r.photos, [u(1), u(2), u(3), u(4), u(5), u(6)])
  assert.deepEqual(r.captions, ['Juguetona', 'Leal', '', '', 'Dormilona', ''])
  assert.equal(r.frase, 'Gracias por tanto')
})

test('short: sin textos de la familia usa la frase por defecto', () => {
  const r = armarShort([{ rec: 'rec-mem', imagen_cliente_url: u(1) }], mapa, 'Siempre contigo')
  assert.deepEqual(r, { photos: [u(1)], captions: [''], frase: 'Siempre contigo' })
})

test('descripciones: varían, nombran a la mascota y llevan la etiqueta de marca', () => {
  const vistas = new Set()
  for (let i = 0; i < 40; i++) {
    const d = descripcionDePlantilla('Ginebra', 'SHORT')
    assert.match(d, /Ginebra/); assert.match(d, /#CaminoAlCielo #Shorts/)
    assert.doesNotMatch(d, /\{m\}/)
    vistas.add(d)
  }
  assert.ok(vistas.size > 15, `solo ${vistas.size} textos distintos en 40`)
  assert.doesNotMatch(descripcionDePlantilla('Luna', 'MEMORIAL'), /#Shorts/)
})

test('dictamen: solo se acepta el JSON esperado', () => {
  assert.equal(leerDictamen('no pude revisar'), null)
  assert.equal(leerDictamen('{"veredicto":"QUIZA"}'), null)
  const d = leerDictamen('```json\n{"veredicto":"REVISAR","observaciones":["La cola queda cortada", "", 5],"personas":true,"descripcion":" Texto "}\n```')
  assert.deepEqual(d, { veredicto: 'REVISAR', observaciones: ['La cola queda cortada'], personas: true, descripcion: 'Texto' })
  // «REVISAR» sin decir qué revisar no sirve de nada a quien aprueba.
  assert.equal(leerDictamen('{"veredicto":"REVISAR","observaciones":[]}').veredicto, 'APROBAR')
})

test('encargo al Director: nombra la red, los textos y pide la etiqueta del short', () => {
  const p = promptDirector({ tipo: 'SHORT', mascota: 'Ginebra', textos: ['Ginebra', 'Leal'], enfoque: 'la gratitud' })
  assert.match(p, /YouTube Shorts/); assert.match(p, /«Leal»/); assert.match(p, /#Shorts/); assert.match(p, /la gratitud/)
  assert.doesNotMatch(promptDirector({ tipo: 'MEMORIAL', mascota: 'Luna', enfoque: 'x' }), /#Shorts/)
})
