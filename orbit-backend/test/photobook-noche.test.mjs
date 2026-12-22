import test from 'node:test'
import assert from 'node:assert/strict'
import { pool } from '../src/db.js'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const tmp = await mkdtemp(join(tmpdir(), 'orbit-noche-test-'))
test.after(() => rm(tmp, {recursive:true,force:true}))
process.env.STUDIO_DATA_DIR = tmp
const { generarPhotobook, ejecutarPhotobook, photobooksNocturnos, recuperarPhotobooks } = await import('../src/photobook/index.js')
import { lote } from '../memorial/noche.mjs'

const sr = '10000000-0000-4000-b000-000000000001'
const servicio = '20000000-0000-4000-b000-000000000002'
const id = '30000000-0000-4000-b000-000000000003'
const hora = h => Date.parse('2026-12-23T' + h + '-05:00')

test('Durante el día o sin margen antes del cierre no se reclama un photobook', async t => {
  const reloj = t.mock.method(Date, 'now')
  const q = t.mock.method(pool, 'query', async () => ({ rows: [] }))
  for (const h of ['06:00:00','13:00:00','21:59:59','05:50:01']) {
    reloj.mock.mockImplementation(() => hora(h))
    assert.equal(await ejecutarPhotobook({ id }), false)
  }
  assert.equal(q.mock.callCount(), 0)
  for (const h of ['22:00:00','00:00:00','05:50:00']) {
    reloj.mock.mockImplementation(() => hora(h))
    assert.equal(await ejecutarPhotobook({ id }), false)
  }
  assert.equal(q.mock.callCount(), 3)
  const [sql, args] = q.mock.calls[0].arguments
  assert.match(sql, /WHERE id = \$1 AND pieza = 'photobook' AND estado = 'EN_COLA'/)
  assert.deepEqual(args, [id])
})

test('La selección manual se conserva sin URLs y se rechaza si cambia antes del turno', async t => {
  const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '') +
    '/object/public/fotos-clientes/' + servicio + '/' + sr + '/'
  const item = { id: sr, servicio_id: servicio, recordatorio: 'Photobook', estado: 'PENDIENTE',
    estado_servicio: 'EN_PRODUCCION', mascota: 'Prueba',
    imagenes_cliente_urls: Array.from({ length: 30 }, (_,i) => base + i + '.jpg') }
  const indices = Array.from({ length: 29 }, (_,i) => i + 1)
  let pendiente, fallo, veces = 0
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('SELECT sr.id')) return { rows: [item] }
    if (sql.includes('INSERT INTO public.studio_trabajos')) {
      pendiente = JSON.parse(args[2])
      return { rows: [{ id }] }
    }
    if (sql.includes('SELECT t.id')) return { rows: [{id, servicio_id: servicio, created_at: new Date(100)}] }
    if (sql.includes('se reinició')) {
      assert.match(sql, /resultado \? 'indices'/)
      return {rowCount: 0}
    }
    if (sql.includes('RETURNING servicio_recordatorio_id')) {
      return { rows: veces++ ? [] : [{servicio_recordatorio_id: sr, resultado: pendiente}] }
    }
    if (args?.[1] === 'ERROR') { fallo = args[3]; return {} }
    throw Error('Consulta inesperada')
  })
  let salida
  await generarPhotobook({body:{sr_id:sr, indices},personal:{id:sr}}, {json: j=>{salida=j}})
  assert.equal(salida.ok, true)
  assert.equal(veces, 0)
  assert.deepEqual(pendiente.indices, indices)
  assert.equal(JSON.stringify(pendiente).includes('https://'), false)
  await recuperarPhotobooks()
  assert.deepEqual(await photobooksNocturnos(), [{id, tipo:'PHOTOBOOK', lote:lote(servicio), fecha:100}])
  t.mock.method(Date, 'now', () => hora('23:30:00'))
  item.imagenes_cliente_urls[1] = base + 'nueva.jpg'
  assert.equal(await ejecutarPhotobook({id}), false)
  assert.match(fallo, /cambió desde la selección/)
  assert.equal(await ejecutarPhotobook({id}), false)
})

test('Un turno automático produce tres pliegos, mide el consumo y no repite el pedido', {timeout: 180000}, async t => {
  const {default: sharp} = await import('sharp')
  const foto = await sharp({create:{width:180,height:120,channels:3,background:'#65704e'}}).jpeg().toBuffer()
  const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '') +
    '/object/public/fotos-clientes/' + servicio + '/' + sr + '/'
  const item = { id: sr, servicio_id: servicio, recordatorio: 'Photobook', estado: 'PENDIENTE',
    estado_servicio: 'EN_PRODUCCION', mascota: 'Prueba', fecha_imagenes_recibidas: '2026-12-22',
    imagenes_cliente_urls: Array.from({length:29}, (_,i) => base + i + '.jpg') }
  let libre = true, resultado
  t.mock.method(Date, 'now', () => hora('22:30:00'))
  const descargar = t.mock.method(globalThis, 'fetch', async () => new Response(foto, {headers:{'content-type':'image/jpeg'}}))
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('RETURNING servicio_recordatorio_id')) {
      if (!libre) return {rows:[]}
      libre = false
      return {rows:[{servicio_recordatorio_id:sr,resultado:{automatico:true}}]}
    }
    if (sql.includes('SELECT sr.id')) return {rows:[item]}
    if (sql.includes('studio_config')) return {rows:[{valor:{equipo:{curador:{activo:false}}}}]}
    if (sql.includes('UPDATE public.studio_trabajos')) {
      if (args[1] === 'LISTO') resultado = JSON.parse(args[4])
      return {}
    }
    if (sql.includes('SELECT id FROM public.studio_trabajos')) return {rows:[]}
    throw Error('Consulta inesperada')
  })
  assert.equal(await ejecutarPhotobook({id}), true)
  assert.equal(await ejecutarPhotobook({id}), false)
  assert.equal(descargar.mock.callCount(), 29)
  assert.equal(resultado.automatico, true)
  assert.deepEqual(Object.keys(resultado.versiones), ['B','C','H3'])
  assert.ok(resultado.metricas.duracion_ms > 0)
  assert.ok(resultado.metricas.bytes > 0)
  assert.equal(resultado.fotos, 29)
})
