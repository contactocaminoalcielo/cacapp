import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PoolMedido, medirEtapa } from '../src/rendimiento.js'

class Cliente extends EventEmitter {
  connect(cb) { queueMicrotask(cb) }
  query(_sql, _valores, cb) { queueMicrotask(() => cb(null, { rows: [1] })) }
  end(cb) { cb?.() }
}

test('el pool medido conserva consulta, cola, timeout y liberación', async () => {
  const pool = new PoolMedido({ Client: Cliente, max: 1, connectionTimeoutMillis: 45 })
  const fases = []
  pool.registrar = fase => fases.push(fase)
  const primero = await pool.connect()
  const segundo = pool.query('SELECT 1')
  assert.equal(pool.waitingCount, 1)
  primero.release()
  assert.deepEqual((await segundo).rows, [1])
  const tercero = await pool.connect()
  const reloj = setTimeout(() => {}, 500)
  try {
    await assert.rejects(pool.connect(), /timeout/i)
  } finally {
    clearTimeout(reloj)
    tercero.release()
    await pool.end()
  }
  assert.equal(fases.filter(f => f === 'uso').length, 3)
  assert.equal(fases.filter(f => f === 'adquisicion').length, 3)
  assert.ok(fases.includes('adquisicion_error'))
})

test('la medición devuelve el mismo resultado o error sin reintentos', async () => {
  let llamadas = 0
  assert.equal(await medirEtapa('prueba', () => 42), 42)
  const error = new Error('fallo simulado')
  await assert.rejects(medirEtapa('prueba', async () => { llamadas++; throw error }), e => e === error)
  assert.equal(llamadas, 1)
})
