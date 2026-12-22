import test from 'node:test'
import assert from 'node:assert/strict'
import { leerJornadaTenjo } from '../src/lib/jornadaTenjo.js'
import { leerPaginas } from '../src/lib/lecturas.js'
import { FECHA_CORTE } from '../src/lib/constants.js'

const lote = n => ({
  id: String(n).padStart(5, '0'),
  estado: n % 2 ? 'CONFIRMADO' : 'EN_EJECUCION',
  fecha_jornada: '2026-12-22',
})
const item = (n, loteId) => ({
  id: String(n).padStart(5, '0'), lote_id: loteId,
  created_at: '2026-12-22T10:00:00Z', servicios: { fecha_ingreso: FECHA_CORTE },
})

function simular(lotes, items, fallar = () => false) {
  const consultas = []
  const db = {
    from(tabla) {
      const filtros = [], orden = []
      return {
        select(campos) { this.campos = campos; return this },
        in(col, ids) {
          filtros.push(f => ids.includes(f[col]))
          if (col === 'lote_id') this.ids = ids
          return this
        },
        gte(col, corte) {
          assert.equal(col, 'servicios.fecha_ingreso')
          filtros.push(f => f.servicios.fecha_ingreso >= corte)
          return this
        },
        order(col) { orden.push(col); return this },
        async range(desde, hasta) {
          const consulta = { tabla, desde, hasta, ids: this.ids, campos: this.campos, orden }
          consultas.push(consulta)
          if (fallar(consulta)) return { error: { code: '57014', message: 'Tiempo agotado' } }
          const filas = tabla === 'lotes_tenjo' ? lotes : items
          const data = filas.filter(f => filtros.every(fn => fn(f))).sort((a, b) => {
            for (const col of orden) if (a[col] !== b[col]) return a[col] < b[col] ? -1 : 1
            return 0
          })
          return { data: data.slice(desde, hasta + 1) }
        },
      }
    },
  }
  return { db, consultas }
}

test('121 lotes requieren tres consultas de ítems y mantienen relaciones, filtros y orden', async () => {
  const lotes = Array.from({ length: 121 }, (_, n) => lote(n))
  lotes[120].fecha_jornada = '2026-12-21'
  const items = lotes.slice(1).map((l, n) => item(n, l.id))
  const cancelado = { ...lote(122), estado: 'CANCELADO' }
  const antiguo = { ...item(900, lotes[0].id), servicios: { fecha_ingreso: '2000-01-01' } }
  const { db, consultas } = simular([...lotes, cancelado].reverse(), [...items, antiguo, item(901, cancelado.id)])
  const resultado = await leerJornadaTenjo(db, leerPaginas)
  assert.deepEqual(resultado.lotes, [lotes[120], ...lotes.slice(0, 120)])
  assert.deepEqual(resultado.items[lotes[0].id], [])
  for (const fila of items) assert.deepEqual(resultado.items[fila.lote_id], [fila])
  assert.equal(Object.keys(resultado.items).length, 121)
  assert.deepEqual(consultas[0].orden, ['fecha_jornada', 'id'])
  assert.deepEqual(consultas.slice(1).map(c => c.ids.length), [60, 60, 1])
  assert.equal(new Set(consultas.slice(1).flatMap(c => c.ids)).size, 121)
  for (const c of consultas.slice(1)) {
    assert.equal(c.tabla, 'lotes_tenjo_items')
    assert.deepEqual(c.orden, ['created_at', 'id'])
    for (const relacion of ['cubiculos(', 'servicios!inner(', 'recogidas(', 'planes(', 'mascotas(', 'especies(', 'clientes(']) {
      assert.ok(c.campos.includes(relacion))
    }
  }
})

test('un lote con 1001 ítems cruza el corte sin saltos, duplicados ni mezclas', async () => {
  const a = lote(1), b = lote(2)
  const filas = Array.from({ length: 1001 }, (_, n) => item(n, a.id))
  const otro = { ...item(1002, b.id), created_at: '2026-12-22T09:00:00Z' }
  const { db, consultas } = simular([a, b], [otro, ...filas].reverse())
  const { items } = await leerJornadaTenjo(db, leerPaginas)
  assert.deepEqual(items[a.id], filas)
  assert.deepEqual(items[b.id], [otro])
  assert.deepEqual(consultas.slice(1).map(c => [c.desde, c.hasta]), [[0, 999], [1000, 1999]])
})

test('se paginan también las cabeceras y no se consultan ítems sin lotes', async () => {
  const vacio = simular([], [])
  assert.deepEqual(await leerJornadaTenjo(vacio.db, leerPaginas), { lotes: [], items: {} })
  assert.equal(vacio.consultas.length, 1)
  const lotes = Array.from({ length: 1001 }, (_, n) => lote(n))
  const { db, consultas } = simular(lotes, [item(1, lotes[1000].id)])
  const resultado = await leerJornadaTenjo(db, leerPaginas)
  assert.deepEqual(resultado.lotes, lotes)
  assert.equal(resultado.items[lotes[1000].id].length, 1)
  assert.equal(consultas.length, 2 + Math.ceil(1001 / 60))
})

test('si falla la segunda página no se publica una jornada vacía ni parcial', async () => {
  const l = lote(1)
  const filas = Array.from({ length: 1001 }, (_, n) => item(n, l.id))
  const { db } = simular([l], filas, c => c.tabla === 'lotes_tenjo_items' && c.desde === 1000)
  await assert.rejects(leerJornadaTenjo(db, leerPaginas), { code: '57014' })
})
