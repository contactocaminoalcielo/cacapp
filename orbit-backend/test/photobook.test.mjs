import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { PassThrough } from 'node:stream'
import { text as texto } from 'node:stream/consumers'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { PDFDocument, PDFName, decodePDFRawStream } from 'pdf-lib'
import { variantes, planOficial, marcos, recurso, tiras } from '../src/photobook/oficiales.js'
import { generarOficiales } from '../src/photobook/imprenta.js'
import { preparar, esFotoDelPedido } from '../src/photobook/fotos.js'

test('Solo acepta imágenes del pedido o de su oferta en el portal', () => {
  const item = { id: 'r1', servicio_id: 's1', oferta: 'o1' }
  const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '') +
    '/object/public/fotos-clientes/'
  for (const ruta of ['s1/r1/01.jpg', 's1/r1/mejora-01.webp', 's1/oferta-o1/01.jpeg'])
    assert.ok(esFotoDelPedido(base + ruta, item))
  for (const ruta of ['s2/r1/01.jpg', 's1/r2/01.jpg', 's1/oferta-o2/01.jpg', 's1/r1/otro/01.png',
    's1/r1/%2e%2e/01.jpg', 's1/r1/01.jpg?otro', 's1/r1/01.txt'])
    assert.equal(esFotoDelPedido(base + ruta, item), false)
  assert.equal(esFotoDelPedido('https://otro.invalid/s1/r1/01.jpg', item), false)
})

test('La URL anterior y la actual requieren elección y entregan el mismo pliego', async t => {
  const id = '00000000-0000-4000-8000-000000000001'
  const anterior = process.env.STUDIO_DATA_DIR
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'prueba-descarga-'))
  t.after(async () => {
    if (anterior === undefined) delete process.env.STUDIO_DATA_DIR
    else process.env.STUDIO_DATA_DIR = anterior
    await rm(tmp, { recursive: true, force: true })
  })
  process.env.STUDIO_DATA_DIR = tmp
  const { archivoPhotobook } = await import('../src/photobook/index.js')
  const { pool } = await import('../src/db.js')
  let elegida = null
  t.mock.method(pool, 'query', async (sql, args) => {
    assert.match(sql, /elegida = \$2/)
    return { rows: args[0] === id && args[1] === elegida ? [{}] : [] }
  })
  await mkdir(path.join(tmp, id))
  await writeFile(path.join(tmp, id, 'B-libro.pdf'), 'lectura')
  await writeFile(path.join(tmp, id, 'B-pliego.pdf'), 'imprenta')
  for (const nombre of ['B-libro.pdf', 'B-pliego.pdf']) {
    const req = { params: { id, nombre }, query: { descargar: true } }
    const res = new PassThrough()
    res.status = code => ({ json: () => code })
    res.setHeader = (k, v) => { res[k] = v }
    elegida = 'C'
    assert.equal(await archivoPhotobook(req, res), 409)
    elegida = 'B'
    await archivoPhotobook(req, res)
    assert.equal(res['Content-Type'], 'application/pdf')
    assert.match(res['Content-Disposition'], /B-pliego\.pdf/)
    assert.equal(await texto(res), 'imprenta')
  }
})

function pedidos() {
  return Array.from({ length: 29 }, (_, i) => ({
    id: i + 1, w: i % 5 ? 920 : 1800, h: i % 5 ? 1350 : 860,
    caja: [4, 12, 92, 82], foco: [36, 36], cap: 'retratos', nota: 4, origen: 'ia',
  }))
}

const contenido = pg => Buffer.from(decodePDFRawStream(pg.node.Contents()).decode()).toString('latin1')

test('Cada toma seleccionada ocupa un solo marco y se conserva la zona de interés', () => {
  const fotos = pedidos()
  const portadas = new Set()
  assert.deepEqual([...tiras.flat()].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i + 1))
  assert.deepEqual(tiras[4], [16, 1])
  assert.deepEqual(tiras[0], [2, 15])
  for (const v of variantes) {
    const { plan, posiciones } = planOficial(fotos, v, portadas)
    assert.equal(plan[0].fotos.length, 1)
    portadas.add(plan[0].fotos[0])
    assert.deepEqual(plan.flatMap(p => p.fotos).sort((a, b) => a - b), fotos.map(f => f.id))
    posiciones.forEach((p, i) => {
      const r = marcos[v][i], f = fotos[p.indice]
      assert.ok(Math.abs(p.w / p.h - f.w / f.h) < 1e-6)
      assert.ok(p.x + p.w * .04 >= r.x - 1e-6 && p.y + p.h * .12 >= r.y - 1e-6)
      assert.ok(p.x + p.w * .92 <= r.x + r.w + 1e-6 && p.y + p.h * .82 <= r.y + r.h + 1e-6)
    })
    assert.throws(() => planOficial(fotos.slice(1), v), /29/)
    assert.throws(() => planOficial([...fotos, fotos[0]], v), /29/)
  }
  assert.equal(portadas.size, 3)
})

test('Las artes base solo incluyen el logo y, en H3, el sendero compartido', async () => {
  for (const v of variantes) {
    const base = await PDFDocument.load(await readFile(recurso(v, 'pdf')))
    const marcas = base.getPages().map(contenido).join('\n')
    assert.equal(marcas.match(/%FOTO /g).length, 29)
    assert.ok(marcas.includes('%NOMBRE'))
    for (const p of base.getPages()) {
      for (const k of p.node.Resources().lookup(PDFName.of('XObject')).keys()) {
        assert.ok(['/Foto56', '/Foto235'].includes(k.toString()))
      }
    }
  }
})

test('Solo se publican tres láminas y tres PDF de dos caras con las medidas del original', { timeout: 180000 }, async () => {
  const carpeta = await mkdtemp(path.join(os.tmpdir(), 'prueba-fotolibro-'))
  try {
    const fotos = pedidos()
    for (const f of fotos) {
      // Hasta la foto más ancha queda por debajo de 150 ppp en el marco menor (32 mm).
      const jpg = await sharp({ create: { width: Math.round(f.w / 10), height: Math.round(f.h / 10),
        channels: 3, background: { r: 120, g: f.id * 6, b: 48 } } }).jpeg().toBuffer()
      Object.assign(f, await preparar(jpg))
    }
    const resultado = await generarOficiales({ fotos, nombre: 'Ñoño y Mía', carpeta })
    assert.deepEqual(Object.keys(resultado), ['B', 'C', 'H3'])
    assert.deepEqual((await readdir(carpeta)).sort(), variantes.flatMap(v => [v + '-lamina.jpg', v + '-pliego.pdf']).sort())
    for (const v of variantes) {
      const pliego = await PDFDocument.load(await readFile(path.join(carpeta, v + '-pliego.pdf')))
      assert.equal(pliego.getPageCount(), 2)
      assert.equal(resultado[v].paginas, 16)
      for (const p of pliego.getPages()) {
        assert.equal(p.getRotation().angle, 0)
        for (const caja of [p.getMediaBox(), p.getCropBox(), p.getTrimBox()])
          assert.deepEqual(caja, { x: 0, y: 0, width: 906.75, height: 1275.75 })
      }
      const [frente, dorso] = pliego.getPages().map(contenido)
      const fotos = [...(frente + dorso).matchAll(/\/Cliente(\d+) Do/g)]
      assert.equal(fotos.length, 29)
      assert.equal(new Set(fotos.map(m => m[1])).size, 29)
      assert.ok(!frente.includes('%FOTO') && !dorso.includes('%NOMBRE'))
      assert.deepEqual([...frente.matchAll(/^0 ([\d.]+) m 906.75 [\d.]+ l S$/gm)].map(m => Math.round(Number(m[1]))), [319, 638, 957])
      assert.ok(!dorso.includes('Guias de corte'))
      const lamina = await sharp(path.join(carpeta, v + '-lamina.jpg')).metadata()
      assert.ok(lamina.width > 1500 && lamina.height > 1000)
      assert.equal(resultado[v].baja_resolucion.length, 29)
    }
  } finally {
    await rm(carpeta, { recursive: true, force: true })
  }
})
