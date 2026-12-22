import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lectorBandejaWa, resumenWa } from '../src/lib/whatsappSondeo.js'

const completa = {
  conversaciones: Array.from({ length: 400 }, (_, i) => ({
    contacto: String(i % 200), phone_number_id: i < 200 ? 'a' : 'b',
    ultimo_mensaje_en: '2026-12-22T15:00:00.000Z', sin_leer: i % 2,
  })),
}

test('La respuesta anterior conserva las líneas fuera de las primeras 50 y todos los no leídos', () => {
  const { lineas, avisos } = resumenWa(completa)
  assert.equal(avisos.length, 50)
  assert.deepEqual(lineas, [
    { phone_number_id: 'a', total: 200, sin_leer: 100 },
    { phone_number_id: 'b', total: 200, sin_leer: 100 },
  ])
  assert.deepEqual(resumenWa({ conversaciones: [] }), { lineas: [], avisos: [] })
})

test('Solo obtiene detalle al abrir, después de cambios, al solicitarlo o al vencer', async () => {
  const llamadas = []
  let visible = false, abierta = false, tiempo = 0
  const r = structuredClone(resumenWa(completa))
  r.avisos[0].ultimo_mensaje_en = '2026-12-22T10:00:00-05:00'
  r.lineas.reverse()
  const leer = lectorBandejaWa({
    listar: async resumen => { llamadas.push(resumen); return resumen ? r : completa },
    abierta: () => abierta, vigente: () => visible, publicar: () => {}, ahora: () => tiempo,
  })
  await leer()
  assert.deepEqual(llamadas, [])
  visible = true
  await leer()
  abierta = true
  await leer()
  await leer()
  assert.deepEqual(llamadas, [true, false, true])
  r.lineas[0].sin_leer++
  await leer()
  assert.deepEqual(llamadas.slice(3), [true, false])
  r.lineas[0].sin_leer--
  r.avisos[0].ultimo_mensaje_en = '2026-12-22T10:01:00-05:00'
  await leer()
  assert.deepEqual(llamadas.slice(5), [true, false])
  await leer(true)
  tiempo += 60000
  await leer()
  assert.deepEqual(llamadas.slice(7), [false, false])
})

test('No se solapan el sondeo y la actualización manual, y se descartan respuestas tardías', async () => {
  let concurrentes = 0, publicadas = 0, visible = true
  const llamadas = []
  const leer = lectorBandejaWa({
    listar: async resumen => {
      assert.equal(++concurrentes, 1)
      llamadas.push(resumen)
      await new Promise(resolve => setImmediate(resolve))
      concurrentes--
      return resumen ? resumenWa(completa) : completa
    },
    abierta: () => false, vigente: () => visible, publicar: () => publicadas++,
  })
  const p = leer()
  await Promise.resolve()
  await Promise.all([p, leer(true), leer()])
  assert.deepEqual(llamadas, [true, false])
  const tardia = leer()
  await Promise.resolve()
  visible = false
  await tardia
  assert.equal(publicadas, 2)
})
