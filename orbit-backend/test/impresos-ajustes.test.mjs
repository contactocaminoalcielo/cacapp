import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { ajustarFoto } from '../src/impresos/ajustes.js'

const tono = (r, g = r, b = r) => sharp({
  create: { width: 80, height: 40, channels: 3, background: { r, g, b } },
})

function dosTonos(izq, der) {
  const raw = { width: 80, height: 40, channels: 3 }
  const fila = raw.width * raw.channels
  const data = Buffer.alloc(fila * raw.height, izq)
  for (let i = 0; i < data.length; i += fila) data.fill(der, i + fila / 2, i + fila)
  return sharp(data, { raw })
}

test('El modo original conserva cada píxel del encuadre y deja el pipeline reutilizable', async () => {
  const base = dosTonos(23, 215).resize(48, 24)
  const original = await base.clone().raw().toBuffer()
  const { foto, informe } = await ajustarFoto(base, { auto: false })
  assert.deepEqual(informe, { auto: false, avisos: [], brillo: 100, color: 100, nitidez: 0 })
  assert.deepEqual(await foto.raw().toBuffer(), original)
  assert.deepEqual(await base.raw().toBuffer(), original)
})

test('La luz se calcula en el área impresa y la salida conserva las dimensiones de impresión', async () => {
  const base = dosTonos(58, 255).extract({ left: 0, top: 0, width: 40, height: 40 }).resize(120, 120)
  const { foto, informe } = await ajustarFoto(base)
  assert.equal(informe.brillo, 113)
  assert.equal(informe.color, 100)
  assert.deepEqual(informe.avisos, [])
  const { data, info } = await foto.raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height, info.channels], [120, 120, 3])
  assert.ok(data[0] > 58)
  assert.ok(Math.max(...data.subarray(0, 3)) - Math.min(...data.subarray(0, 3)) <= 1)
})

test('El automático respeta grises, pelajes de color intenso y altas luces', async () => {
  const suave = await ajustarFoto(tono(150, 124, 106))
  assert.equal(suave.informe.color, 104)
  assert.equal(suave.informe.brillo, 100)
  const gris = await ajustarFoto(tono(212).greyscale())
  assert.equal(gris.informe.color, 100)
  assert.equal(gris.informe.brillo, 94)
  const intenso = await ajustarFoto(tono(253, 12, 8))
  assert.equal(intenso.informe.color, 100)
  assert.equal(intenso.informe.brillo, 100)
  const contraluz = await ajustarFoto(dosTonos(45, 255))
  assert.ok(contraluz.informe.avisos.some(a => a.includes('luces')))
  assert.equal(contraluz.informe.brillo, 100)
})

test('La luz y el color manuales modifican la copia sin ocultar problemas de exposición', async () => {
  const { foto, informe } = await ajustarFoto(tono(47, 19, 18), { auto: false, color: -100, brillo: 100 })
  assert.equal(informe.color, 0)
  assert.equal(informe.brillo, 130)
  assert.ok(informe.avisos.some(a => a.includes('sombras')))
  const pixel = (await foto.raw().toBuffer()).subarray(0, 3)
  assert.ok(Math.max(...pixel) - Math.min(...pixel) <= 1)
  assert.ok(pixel[1] > 19)
})

test('La nitidez aumenta el contraste del borde sin crear textura en las zonas planas', async () => {
  for (const ajustes of [{}, { auto: false, nitidez: 85 }]) {
    const { foto, informe } = await ajustarFoto(dosTonos(94, 148), ajustes)
    assert.equal(informe.nitidez, ajustes.nitidez ?? 40)
    const data = await foto.raw().toBuffer()
    const muestra = x => data[3 * x]
    assert.ok(muestra(40) - muestra(39) > 148 - 94)
    assert.ok(Math.abs(muestra(8) - 94) <= 1)
    assert.ok(Math.abs(muestra(72) - 148) <= 1)
  }
})

test('Los ajustes inválidos se rechazan antes de procesar la foto', async () => {
  for (const ajustes of [null, [], { auto: 'false' }, { color: 101 }, { nitidez: -1 }, { brillo: NaN }, { brillo: -.5 }]) {
    await assert.rejects(ajustarFoto(null, ajustes), /ajustes/)
  }
})
