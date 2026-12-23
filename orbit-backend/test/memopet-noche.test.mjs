import test from 'node:test'
import assert from 'node:assert/strict'
import { enTurnoMemopet, procesarMemopets } from '../src/studio-memopets.js'

test('El piloto del Memopet sigue la noche de Bogotá de 22:00 a 06:00', () => {
  for (const [instante, activo] of [
    ['2026-12-31T21:59:59.999-05:00',false],
    ['2027-01-01T03:00:00Z',true],
    ['2027-01-01T00:00:00-05:00',true],
    ['2027-01-01T05:59:59.999-05:00',true],
    ['2027-01-01T11:00:00Z',false],
    ['2027-01-01T12:00:00-05:00',false],
  ]) assert.equal(enTurnoMemopet(Date.parse(instante)),activo,instante)
})

test('No se reserva una pieza automática si la consulta de la cola terminó al cerrar el turno', async () => {
  const cierre = Date.parse('2027-01-01T06:00:00-05:00')
  let ahora = cierre - 1
  const db = {
    async query(sql) {
      assert.doesNotMatch(sql,/INSERT|UPDATE/)
      ahora = cierre
      return {rows:[{fotos:['foto'], cantidad:1, nombre:'Luna'}]}
    },
  }
  assert.equal(await procesarMemopets(db,()=>assert.fail('No debe generar'),()=>ahora),0)
})
