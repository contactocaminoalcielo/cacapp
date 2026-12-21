import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBoard, selectBoard, night, during, duration } from '../src/pages/controlEstados.mjs'

const now = Date.parse('2026-12-21T11:00:00-05:00')
const at = '2026-12-21T01:15:10-05:00'
const base = { servicio:'A', mascota:'Simón', tipo:'VIDEO', alta:at, nuevo:true, permiso:true, fotos:'2026-12-20' }
const published = { ...base, estado:'PUBLICADO', publicado_en:at, origen:'auto', enlace:'https://www.youtube.com/watch?v=abcdefghijk' }
const make = (items, VIDEO = [], SHORT = []) => buildBoard({ now, items, VIDEO, SHORT })
const query = (board, options = {}) => selectBoard(board, { query:'', scope:'all', ...options })

test('Corte de Bogotá a las 22 y cierre a las 6, incluso al cambiar de año', () => {
  const start = Date.parse('2026-12-31T22:00:00-05:00')
  const end = Date.parse('2027-01-01T06:00:00-05:00')
  assert.equal(night(start - 1).live, false)
  assert.deepEqual(night(start), { start, end, live:true })
  assert.deepEqual(night(end-1), { start, end, live:true })
  assert.deepEqual(night(end), { start, end, live:false })
  assert.ok(during(start, night(end)))
  assert.ok(!during(end, night(end)))
  assert.equal(duration(3722), '1 h 2 min')
  assert.equal(duration(null), '')
})

test('No atribuye al agente un registro manual ni un enlace sin evidencia', () => {
  const board = make([published, { ...published, servicio:'B', origen:'manual' },
    { ...published, servicio:'C', origen:'desconocido' },
    { ...published, servicio:'D', enlace:'https://youtube.com.example.org/watch?v=abcdefghijk', updated_at:at },
    { ...published, servicio:'E', tipo:'MEMORIAL', enlace:'https://www.instagram.com/reel/abc/' }])
  assert.deepEqual(board.rows.map(p => p.state), ['automatic','manual','unknown','error','automatic'])
  assert.deepEqual(board.metrics, { generated:0, automatic:2, manual:1, error:1 })
  assert.equal(board.rows[3].link, null)
})

test('Cruza los motores por servicio y producto sin confundir mascotas homónimas ni duración de video con producción', () => {
  const board = make([base, { ...base, tipo:'SHORT' }, { ...base, servicio:'B', tipo:'MEMORIAL', fotos:null }],
    [{ service:'A', state:'revisar', seconds:64, expires:Date.parse(at) + 7*86400000 }],
    [{ service:'A', state:'revisar', at:Date.parse(at)/1000, seconds:24, renderSeconds:107 }])
  assert.equal(board.metrics.generated, 2)
  assert.deepEqual(board.rows.map(r => r.render), [0,107,0])
  assert.equal(query(board, { query:'simon' }).pets.length, 2)
  assert.equal(query(board, { scope:'night' }).pets.length, 1)
  assert.equal(query(board, { type:'SHORT', state:'review' }).counts.review, 1)
  assert.equal(query(board, { type:'SHORT', state:'review' }).pets[0].pieces.VIDEO, undefined)
})

test('Distingue privados, revisión, carga en curso, incidencia y motor no disponible', () => {
  const board = make([{ ...base, permiso:false }, { ...base, nuevo:false },
    { ...base, calidad:'REVISION', detalle:'Verificar foto.' },
    { ...base, calidad:'SUBIENDO', actualizado:new Date(now-1000).toISOString() },
    { ...base, calidad:'VERIFICAR', actualizado:at }, { ...base, estado:'ERROR' },
    { ...base, tipo:'SHORT' }, { ...base, estado:'GENERANDO' }, { ...base, estado:'PENDIENTE', reserva:true }], [], null)
  assert.deepEqual(board.rows.map(r => r.state), ['private','private','review','publishing','error','error','unknown','working','queue'])
  assert.equal(board.rows[2].note,'Verificar foto.')
  assert.equal(board.metrics.error,1)
})

test('La hora del registro y la de generación se atribuyen por separado a su turno', () => {
  const board = make([{ ...published, generado_en:at, publicado_en:'2026-12-21T06:00:00-05:00', enviado:true }])
  assert.deepEqual(board.metrics, { generated:1, automatic:0, manual:0, error:0 })
  assert.equal(query(board, { scope:'active' }).pets.length,0)
  assert.equal(query(board, { scope:'night' }).pets.length,1)
})
