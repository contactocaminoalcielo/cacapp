import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as esperar } from 'node:timers/promises'
import sharp from 'sharp'
import { editarFoto, ErrorProveedor, MAX_BYTES_FOTO, MODELO_ARTE } from '../src/arte/proveedor.js'

// Fixtures sintéticas y transporte inyectado. Ningún caso requiere red ni variables de entorno.
const crear = (width, height) => sharp({ create: { width, height, channels: 3, background: '#f87d04' } })
const foto = await crear(128, 64).withMetadata({ orientation: 6 }).jpeg().toBuffer()
const apiKey = 'clave-ficticia'
const respuesta = bytes => Response.json({ data: [{ b64_json: bytes.toString('base64') }] })
const editar = (fetchImpl, opciones = {}) =>
  editarFoto({ tipo: 'cojin', estilo: 'dorado', apiKey, foto, ...opciones, fetchImpl })

test('edita la foto elegida en una única petición sin URL, nombres ni dedicatoria', async () => {
  const arte = await crear(2400, 2400).png().toBuffer()
  const llamadas = []
  const resultado = await editar(async (url, req) => {
    llamadas.push({ url, req })
    return respuesta(arte)
  }, { nombre: 'Dato privado', dedicatoria: 'Texto privado' })
  assert.equal(llamadas.length, 1)
  const [{ url, req }] = llamadas
  assert.equal(url, 'https://api.openai.com/v1/images/edits')
  assert.equal(req.method, 'POST')
  assert.equal(req.redirect, 'error')
  assert.deepEqual(req.headers, { Authorization: `Bearer ${apiKey}` })
  const { image, prompt, ...campos } = Object.fromEntries(req.body)
  assert.deepEqual(campos, {
    model: MODELO_ARTE, n: '1', quality: 'medium', complexity: 'medium',
    size: '2400x2400', output_format: 'png',
  })
  assert.match(prompt, /oro pulido/)
  assert.match(prompt, /patrón del pelaje/)
  assert.match(prompt, /Sin texto/)
  assert.doesNotMatch(prompt, /privado/)
  assert.equal(image.name, 'foto.jpg')
  assert.equal(image.type, 'image/jpeg')
  const entrada = sharp(Buffer.from(await image.arrayBuffer()))
  const meta = await entrada.metadata()
  assert.equal(meta.exif, undefined)
  assert.equal(meta.width, 64)
  assert.equal(meta.height, 128)
  assert.ok((await entrada.stats()).channels[0].mean > 240)
  assert.equal((await sharp(foto).metadata()).orientation, 6)
  const final = await sharp(resultado).metadata()
  assert.equal(final.format, 'jpeg')
  assert.equal(final.width, 2400)
  assert.equal(final.height, 2400)
})

test('encuadres y motivos según formato y estilo, con PNG y WebP', async () => {
  for (const [tipo, estilo, formato, detalle] of [
    ['cojin', 'floral', 'png', /margaritas/],
    ['cristal', 'natural', 'webp', /luz natural/],
    ['cristal', 'estudio', 'png', /gris grafito/],
  ]) {
    const [width, height] = tipo === 'cojin' ? [2400, 2400] : [1312, 1968]
    const arte = await crear(width, height).png().toBuffer()
    let enviado
    const resultado = await editar(async (_url, { body }) => {
      enviado = Object.fromEntries(body)
      return respuesta(arte)
    }, { tipo, estilo, foto: await crear(64, 64).toFormat(formato).toBuffer() })
    assert.match(enviado.prompt, detalle)
    assert.match(enviado.prompt, tipo === 'cojin' ? /marco/ : /blanco y negro/)
    assert.equal(enviado.size, `${width}x${height}`)
    const meta = await sharp(resultado).metadata()
    assert.equal(meta.height, height)
    assert.equal(meta.width, width)
  }
})

test('clave, tipo, estilo e imagen se validan antes de gastar', async () => {
  let llamadas = 0
  for (const opciones of [
    { apiKey: '   ' }, { tipo: 'postal' }, { estilo: 'estudio' }, { estilo: 'toString' },
    { foto: Buffer.alloc(MAX_BYTES_FOTO + 1) }, { foto: Buffer.from('texto') },
    { foto: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>') },
  ]) {
    await assert.rejects(editar(() => { llamadas++ }, opciones), ErrorProveedor)
  }
  assert.equal(llamadas, 0)
})

test('no guarda URL, imagen truncada, formato distinto ni resolución incorrecta', async () => {
  for (const r of [
    new Response('error de intermediario'),
    Response.json({ data: [{ url: 'https://ejemplo.invalid/imagen' }] }),
    respuesta(Buffer.from('archivo truncado')), respuesta(foto),
    respuesta(await crear(16, 16).png().toBuffer()),
  ]) {
    await assert.rejects(editar(async () => r), /imagen de impresión válida/)
  }
})

test('errores del proveedor, desconexión y timeout sin filtrar secretos ni reintentar', async () => {
  for (const [simular, mensaje] of [
    [() => new Response(apiKey, { status: 401 }), /clave/],
    [() => new Response(apiKey, { status: 429 }), /cuota/],
    [() => new Response(apiKey, { status: 400 }), /rechazó/],
    [() => new Response(apiKey, { status: 503 }), /no está disponible/],
    [() => { throw new Error(apiKey) }, /conexión/],
    [({ signal }) => esperar(1000, null, { signal }), /agotó/],
  ]) {
    let llamadas = 0
    await assert.rejects(editar(async (_url, req) => {
      llamadas++
      return simular(req)
    }, { timeoutMs: 50 }), e => {
      assert.ok(e instanceof ErrorProveedor)
      assert.match(e.message, mensaje)
      assert.ok(!e.message.includes(apiKey))
      return true
    })
    assert.equal(llamadas, 1)
  }
})
