import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { pool } from '../src/db.js'
import { leerConReintentos } from '../src/photobook/reintentos.js'

const tmp = await mkdtemp(join(tmpdir(), 'orbit-reintentos-'))
test.after(() => rm(tmp, { recursive: true, force: true }))
process.env.STUDIO_DATA_DIR = tmp
const { ejecutarPhotobook, photobooksNocturnos } = await import('../src/photobook/index.js')
const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '') +
  '/object/public/fotos-clientes/s1/r1/'
const url = base + '1.jpg'
const jpeg = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#AAAACC' } }).jpeg().toBuffer()

test('Se recupera de un 503 y un timeout con dos pausas acotadas', async t => {
  const esperas = [], avisos = []
  let n = 0
  t.mock.method(globalThis, 'fetch', async destino => {
    assert.equal(destino, url)
    if (++n === 1) return new Response(null, { status: 503 })
    if (n === 2) throw new DOMException('Tiempo agotado', 'TimeoutError')
    return new Response(jpeg)
  })
  const foto = await leerConReintentos(url, (...args) => avisos.push(args), ms => esperas.push(ms))
  assert.deepEqual([foto.w, foto.h, n], [80, 60, 3])
  assert.deepEqual(esperas, [2000, 6000])
  assert.deepEqual(avisos, [[2, 'HTTP_503'], [3, 'TIMEOUT']])
})

test('Repite una descarga vacía o ilegible y conserva el límite si la imagen es inválida', async t => {
  const f = t.mock.method(globalThis, 'fetch', async () => new Response(''))
  await assert.rejects(leerConReintentos(url, () => {}, () => {}), { temporal: true, motivo: 'FOTO_VACIA' })
  assert.equal(f.mock.callCount(), 3)
  f.mock.mockImplementation(async () => new Response('<html>error</html>'))
  await assert.rejects(leerConReintentos(url, () => {}, () => {}), { temporal: false, motivo: 'LECTURA' })
  assert.equal(f.mock.callCount(), 6)
})

test('Un 403, un 404 y una URL ajena se rechazan sin volver a descargar', async t => {
  for (const status of [403, 404]) {
    const f = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }))
    await assert.rejects(leerConReintentos(url, assert.fail, assert.fail), { temporal: false, motivo: 'HTTP_' + status })
    await assert.rejects(leerConReintentos('https://example.org/1.jpg', assert.fail, assert.fail), { temporal: false })
    assert.equal(f.mock.callCount(), 1)
    f.mock.restore()
  }
})

test('Una caída prolongada permite una sola reprogramación nocturna antes de la IA', { timeout: 40000 }, async t => {
  const id = '30000000-0000-4000-b000-000000000003'
  const item = { id: 'r1', servicio_id: 's1', recordatorio: 'Photobook', mascota: 'Prueba',
    estado: 'EN_PROCESO', estado_servicio: 'EN_PRODUCCION', fecha_imagenes_recibidas: '2026-12-22',
    imagenes_cliente_urls: Array.from({ length: 29 }, (_, i) => base + (i + 1) + '.jpg') }
  let ahora = Date.parse('2026-12-23T23:15:00-05:00')
  let resultado = { automatico: true }, estado = 'EN_COLA', error, consultasIA = 0
  t.mock.method(Date, 'now', () => ahora)
  const llamadas = []
  t.mock.method(globalThis, 'fetch', async destino => {
    llamadas.push(destino)
    return destino === url ? new Response(jpeg) : new Response(null, { status: 429 })
  })
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('SELECT sr.id')) return { rows: [item] }
    if (sql.includes('studio_config')) consultasIA++
    if (sql.includes('SELECT t.id') || sql.includes('RETURNING servicio_recordatorio_id')) {
      assert.match(sql, /reintentar_desde.*<= now\(\)/)
      if (estado !== 'EN_COLA' || Date.parse(resultado.reintentar_desde) > ahora) return { rows: [] }
      if (sql.includes('SELECT t.id')) return { rows: [{ id, servicio_id: 's1', created_at: new Date(0) }] }
      estado = 'GENERANDO'
      return { rows: [{ servicio_recordatorio_id: 'r1', resultado }] }
    }
    if (args?.[1] === 'EN_COLA') { estado = 'EN_COLA'; resultado = JSON.parse(args[3]) }
    if (args?.[1] === 'ERROR') { estado = 'ERROR'; error = args[3] }
    return {}
  })
  assert.equal(await ejecutarPhotobook({ id }), false)
  assert.deepEqual(resultado, { automatico: true, reprogramaciones: 1, reintentar_desde: new Date(ahora + 300000).toISOString() })
  assert.deepEqual(llamadas, [url, base + '2.jpg', base + '2.jpg', base + '2.jpg'])
  ahora += 299999
  assert.deepEqual(await photobooksNocturnos(), [])
  assert.equal(await ejecutarPhotobook({ id }), false)
  ahora++
  assert.equal((await photobooksNocturnos()).length, 1)
  assert.equal(await ejecutarPhotobook({ id }), false)
  assert.equal(estado, 'ERROR')
  assert.match(error, /foto 2/)
  assert.equal(llamadas.length, 8)
  assert.equal(consultasIA, 0)
  assert.deepEqual(await photobooksNocturnos(), [])
})
