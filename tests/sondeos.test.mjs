import test from 'node:test'
import assert from 'node:assert/strict'
import { compartirLectura, sondearVisible } from '../src/lib/sondeos.js'

const terminarTurno = () => new Promise(resolve => setImmediate(resolve))

function simularPestana(t, visible = true) {
  const doc = new EventTarget()
  const anterior = globalThis.document
  doc.visibilityState = visible ? 'visible' : 'hidden'
  globalThis.document = doc
  t.after(() => {
    if (anterior === undefined) delete globalThis.document
    else globalThis.document = anterior
  })
  t.mock.timers.enable({ apis: ['setInterval'] })
  return estado => {
    doc.visibilityState = estado
    doc.dispatchEvent(new Event('visibilitychange'))
  }
}

test('una carga ya realizada no se repite al iniciar, sí al volver', async t => {
  const cambiar = simularPestana(t)
  let lecturas = 0
  const detener = sondearVisible(4000, () => lecturas++, { inmediato: false })
  assert.equal(lecturas, 0)
  t.mock.timers.tick(4000)
  await terminarTurno()
  cambiar('hidden')
  t.mock.timers.tick(20000)
  assert.equal(lecturas, 1)
  cambiar('visible')
  assert.equal(lecturas, 2)
  detener()
})

test('la campana y los contadores paran al ocultar y cargan una vez al volver', async t => {
  const cambiar = simularPestana(t, false)
  let campana = 0, contadores = 0
  const pararCampana = sondearVisible(30_000, () => campana++)
  const pararContadores = sondearVisible(60_000, () => contadores++)
  t.mock.timers.tick(300_000)
  assert.deepEqual([campana, contadores], [0, 0])
  cambiar('visible')
  cambiar('visible')
  assert.deepEqual([campana, contadores], [1, 1])
  await terminarTurno()
  t.mock.timers.tick(30_000)
  assert.deepEqual([campana, contadores], [2, 1])
  await terminarTurno()
  t.mock.timers.tick(30_000)
  assert.deepEqual([campana, contadores], [3, 2])
  cambiar('hidden')
  await terminarTurno()
  t.mock.timers.tick(300_000)
  assert.deepEqual([campana, contadores], [3, 2])
  cambiar('visible')
  assert.deepEqual([campana, contadores], [4, 3])
  pararCampana()
  pararContadores()
  await terminarTurno()
  cambiar('hidden')
  cambiar('visible')
  t.mock.timers.tick(120_000)
  assert.deepEqual([campana, contadores], [4, 3])
})

test('sin solapamientos ni respuestas tardías al volver o cambiar de sesión', async t => {
  const cambiar = simularPestana(t)
  const resolver = [], aplicadas = []
  const parar = sondearVisible(30_000, async vigente => {
    const dato = await new Promise(resolve => resolver.push(resolve))
    if (vigente()) aplicadas.push(dato)
  })
  t.mock.timers.tick(120_000)
  cambiar('hidden')
  cambiar('visible')
  assert.equal(resolver.length, 1)
  resolver[0]('obsoleto')
  await terminarTurno()
  assert.equal(resolver.length, 2)
  resolver[1]('vigente')
  await terminarTurno()
  t.mock.timers.tick(30_000)
  parar()
  resolver[2]('sesión anterior')
  await terminarTurno()
  assert.deepEqual(aplicadas, ['vigente'])
})

test('dos consumidores de la misma persona comparten solo la consulta en curso', async () => {
  const llamadas = []
  const leer = compartirLectura(async id => { llamadas.push(id); return [id] })
  const campana = leer('a')
  const kanban = leer('a')
  const otraPersona = leer('b')
  assert.equal(campana, kanban)
  assert.deepEqual(await Promise.all([campana, kanban, otraPersona]), [['a'], ['a'], ['b']])
  await leer('a')
  assert.deepEqual(llamadas, ['a', 'b', 'a'])
})

test('una marca de lectura invalida la petición vieja sin borrar la nueva', async () => {
  const resolver = []
  const leer = compartirLectura(() => new Promise(resolve => resolver.push(resolve)))
  const vieja = leer('a')
  const otra = leer('b')
  leer.invalidar('a')
  const nueva = leer('a')
  assert.equal(otra, leer('b'))
  assert.notEqual(vieja, nueva)
  resolver[0]([])
  await vieja
  assert.equal(nueva, leer('a'))
  leer.invalidar()
  assert.notEqual(nueva, leer('a'))
  assert.notEqual(otra, leer('b'))
  assert.equal(resolver.length, 5)
  resolver.forEach(resolve => resolve([]))
  await Promise.all([otra, nueva])
})

test('un fallo de red libera la petición para el siguiente intento', async () => {
  let llamadas = 0
  const leer = compartirLectura(async () => {
    if (++llamadas === 1) throw new Error('red')
    return []
  })
  await assert.rejects(leer('a'), /red/)
  assert.deepEqual(await leer('a'), [])
  assert.equal(llamadas, 2)
})
