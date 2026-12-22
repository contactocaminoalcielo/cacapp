import { readFile } from 'node:fs/promises'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { PDFDocument, PageSizes } from 'pdf-lib'
import { puestoReverso } from './cedula-arte.js'
import { PUESTOS } from './pdf-plantillas/altar.js'

// Chromium redondea el tamaño A4 al imprimir. Las posiciones del arte están en puntos.
const esA4 = pagina => {
  const { x, y, width, height } = pagina.getMediaBox()
  return x === 0 && y === 0 && pagina.getRotation().angle === 0 &&
    Math.abs(width - PageSizes.A4[0]) < 2 && Math.abs(height - PageSizes.A4[1]) < 2
}

async function primerFrente(pdf) {
  if (!Buffer.isBuffer(pdf) || pdf.subarray(0, 5).toString() !== '%PDF-') {
    throw new Error('Se esperaba un PDF de altar.')
  }
  const doc = await PDFDocument.load(pdf, { updateMetadata: false })
  const paginas = doc.getPages()
  if (!paginas.length || paginas.length % 2 || !paginas.every(esA4) || !paginas[0].node.Contents()) {
    throw new Error('El altar debe tener frente y reverso en hojas A4 verticales.')
  }
  return paginas[0]
}

// La plantilla mide desde arriba y el PDF desde abajo.
function posicion(pagina, puesto) {
  const [x, arriba, derecha, abajo] = PUESTOS[puesto]
  return { x, y: pagina.getHeight() - abajo, width: derecha - x, height: abajo - arriba }
}

// Solo el reverso es común a todos los lotes. Comprimir sus dos PNG de alta
// resolución una vez evita bloquear el servidor en cada impresión.
let plantillaReverso
async function crearReverso() {
  const doc = await PDFDocument.create()
  const reverso = doc.addPage(PageSizes.A4)
  for (const i of PUESTOS.keys()) {
    const j = puestoReverso(PUESTOS.length, i)
    const png = await readFile(new URL(`../pdf/altar/reverso-${j}.png`, import.meta.url))
    reverso.drawImage(await doc.embedPng(png), posicion(reverso, j))
  }
  await doc.flush()
  return doc
}

/** Compone una copia por mascota a partir de los dos PDF aprobados. */
export async function pdfLoteAltares(pdfs) {
  if (!Array.isArray(pdfs) || pdfs.length !== 2) {
    throw new Error('El lote requiere exactamente dos altares.')
  }
  const lote = await PDFDocument.create()
  const frente = lote.addPage(PageSizes.A4)
  for (const [i, pdf] of pdfs.entries()) {
    const origen = await primerFrente(pdf)
    // El primer puesto siempre está ocupado, incluso si el pedido incluía más copias.
    // Incrustar el recorte conserva las fotos y las fuentes originales.
    const [left, arriba, right, abajo] = PUESTOS[0]
    const recorte = await lote.embedPage(origen, {
      left, right, bottom: origen.getHeight() - abajo, top: origen.getHeight() - arriba,
    })
    frente.drawPage(recorte, posicion(frente, i))
  }
  plantillaReverso ??= crearReverso().catch(error => {
    plantillaReverso = undefined
    throw error
  })
  const [reverso] = await lote.copyPages(await plantillaReverso, [0])
  lote.addPage(reverso)
  return Buffer.from(await lote.save())
}

// La compresión inicial de las imágenes no debe bloquear la API de Orbit.
// La ruta admite un lote a la vez. Se mantiene caliente solo durante la impresión.
let hilo, reposo
export function imprimirLote(pdfs) {
  clearTimeout(reposo)
  if (!hilo) {
    hilo = new Worker(new URL(import.meta.url), {workerData:'imprimir-altares'})
    const actual = hilo
    actual.once('exit', () => { if (hilo===actual) hilo = null })
  }
  const worker = hilo
  return new Promise((resolve,reject) => {
    const limite = setTimeout(() => fallo(Error('Tiempo de impresión agotado')), 45000)
    function limpiar() {
      clearTimeout(limite)
      worker.off('message', listo)
      worker.off('error', fallo)
      worker.off('exit', salida)
    }
    function fallo(error) {
      limpiar()
      hilo = null
      void worker.terminate()
      reject(error)
    }
    function salida() { fallo(Error('Impresión interrumpida')) }
    function listo(pdf) {
      limpiar()
      reposo = setTimeout(() => {
        hilo = null
        void worker.terminate()
      }, 10 * 60000).unref()
      worker.unref()
      resolve(Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength))
    }
    worker.once('message', listo)
    worker.once('error', fallo)
    worker.once('exit', salida)
    worker.ref()
    try { worker.postMessage(pdfs) } catch (error) { fallo(error) }
  })
}

if (parentPort && workerData==='imprimir-altares') {
  parentPort.on('message', async entradas => {
    const pdf = await pdfLoteAltares(entradas.map(p => Buffer.from(p.buffer,p.byteOffset,p.byteLength)))
    parentPort.postMessage(pdf, [pdf.buffer])
  })
}
