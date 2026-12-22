import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { pdfLoteAltares } from '../orbit-backend/src/altar-lote.js'
import { PUESTOS } from '../orbit-backend/src/pdf-plantillas/altar.js'

const requireBackend = createRequire(new URL('../orbit-backend/package.json', import.meta.url))
const { PDFDocument, PDFName, PageSizes, decodePDFRawStream, degrees } = requireBackend('pdf-lib')

async function altar(nombre, { hojas = 2, tamano = PageSizes.A4, giro = 0 } = {}) {
  const doc = await PDFDocument.create()
  for (let i = 0; i < hojas; i++) {
    const pagina = doc.addPage(tamano)
    pagina.setRotation(degrees(giro))
    if (nombre) pagina.drawText(i % 2 ? 'REVERSO' : nombre, { x: 100, y: 750 })
    if (hojas > 2 && !i) pagina.drawText('COPIA', { x: 100, y: 550 })
  }
  return Buffer.from(await doc.save())
}

const contenido = stream => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
const objetos = pagina => pagina.node.Resources().lookup(PDFName.of('XObject')).entries()
  .map(([, ref]) => pagina.doc.context.lookup(ref))

test('dos altares conservan cada frente en su puesto y los reversos de la plantilla a tamaño original', async () => {
  const tamano = [595.92, 841.92] // redondeo de Chromium
  const pdf = await pdfLoteAltares([await altar('LUNA', { hojas: 4, tamano }), await altar('COCO')])
  assert.ok(Buffer.isBuffer(pdf))
  const lote = await PDFDocument.load(pdf)
  assert.equal(lote.getPageCount(), 2)
  const [frente, reverso] = lote.getPages()
  for (const pagina of [frente, reverso]) {
    assert.deepEqual([pagina.getWidth(), pagina.getHeight()], PageSizes.A4)
    assert.equal(pagina.getRotation().angle, 0)
    assert.equal(objetos(pagina).length, 2)
  }

  const [izq, arriba, der, abajo] = PUESTOS[0]
  for (const [i, nombre] of ['LUNA', 'COCO'].entries()) {
    const forma = objetos(frente)[i]
    const alto = i === 0 ? tamano[1] : PageSizes.A4[1]
    assert.equal(forma.dict.get(PDFName.of('Subtype')).toString(), '/Form')
    const caja = forma.dict.get(PDFName.of('BBox')).asArray().map(n => n.asNumber())
    assert.deepEqual(caja, [izq, alto - abajo, der, alto - arriba])
    assert.ok(contenido(forma).includes(Buffer.from(nombre).toString('hex').toUpperCase()))

    const j = 1 - i
    const imagen = objetos(reverso)[i]
    const png = await readFile(new URL(`../orbit-backend/pdf/altar/reverso-${j}.png`, import.meta.url))
    assert.equal(imagen.dict.get(PDFName.of('Subtype')).toString(), '/Image')
    assert.equal(imagen.dict.get(PDFName.of('Width')).asNumber(), png.readUInt32BE(16))
    assert.equal(imagen.dict.get(PDFName.of('Height')).asNumber(), png.readUInt32BE(20))

    for (const [pagina, puesto] of [[frente, i], [reverso, j]]) {
      const [x,,, y] = PUESTOS[puesto]
      const ordenes = contenido(pagina.node.Contents().lookup(0)).split(' Do')[i]
      assert.ok(ordenes.includes(`1 0 0 1 ${x} ${pagina.getHeight() - y} cm`))
    }
  }
})

test('al reutilizar el reverso cada lote conserva solo sus dos mascotas', async () => {
  const emitir = async nombres => {
    const originales = await Promise.all(nombres.map(nombre => altar(nombre)))
    const lote = await PDFDocument.load(await pdfLoteAltares(originales))
    const [frente, reverso] = lote.getPages()
    assert.equal(objetos(reverso).length, 2)
    assert.equal(objetos(frente).length, 2)
    for (const [i, nombre] of nombres.entries()) {
      const texto = Buffer.from(nombre).toString('hex').toUpperCase()
      assert.ok(contenido(objetos(frente)[i]).includes(texto))
    }
  }
  await Promise.all([emitir(['KIRA', 'MAX']), emitir(['NALA', 'ZEUS'])])
})

test('rechaza entradas inválidas, pliegos incompletos, vacíos, girados o de otro tamaño', async () => {
  for (const lote of [null, [], [1], [1, 2, 3]]) {
    await assert.rejects(pdfLoteAltares(lote), /dos altares/)
  }
  const valido = await altar('LUNA')
  for (const entrada of [undefined, 'pdf', Buffer.from('otro formato')]) {
    await assert.rejects(pdfLoteAltares([entrada, valido]), /PDF de altar/)
  }
  for (const invalido of [await altar(''), await altar('A', { hojas: 1 }),
    await altar('A', { tamano: PageSizes.Letter }), await altar('A', { giro: 90 })]) {
    await assert.rejects(pdfLoteAltares([invalido, valido]), /A4 verticales/)
  }
})
