import {
  PDFDocument, PDFName, PDFNumber, PrintScaling, StandardFonts, rgb,
  pushGraphicsState, popGraphicsState, rectangle, clip, endPath,
  PDFRawStream, decodePDFRawStream,
} from 'pdf-lib'
import { ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO, CORAZON, CORTE, VERSION_MOLDE, colocarFoto } from '../memopet-geometria.js'
import { ANCHO_A4, ALTO_A4, POR_HOJA, MAX_COPIAS, TOPE_FOTO, BASE_ROTULO, puestoEnHoja } from '../memopet-hoja.js'

const MM = 72 / 25.4
const A4 = [ANCHO_A4*MM, ALTO_A4*MM]
const COPIAS = PDFName.of('OrbitMemopetV'+VERSION_MOLDE)
const negro = rgb(0,0,0)
const blanco = rgb(1,1,1)

async function documento() {
  const doc = await PDFDocument.create()
  doc.setTitle('Memopet · A4 · imprimir al 100 %')
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  return doc
}

// Dos columnas y cuatro filas. Foto y rótulo se centran en el mismo eje.
// Se conserva el tamaño de la fotografía rectangular de la hoja de muestra.
function puesto(n) {
  const {x,y,ancho,alto} = puestoEnHoja(n)
  return {x:x*MM, y:(ALTO_A4-y-alto)*MM, width:ancho*MM, height:alto*MM}
}

async function retrato(doc, imagen, encuadre) {
  const foto = await doc.embedJpg(imagen)
  const marco = colocarFoto({...encuadre,aspecto:foto.width/foto.height})
  const x = marco.x + (FOTO_ANCHO-ANCHO)/2
  const y = marco.y + (FOTO_ALTO-ALTO)/2
  const ppp = Math.round(25.4 * foto.width / marco.ancho)
  // Una fotografía por puesto, recortada al rectángulo de impresión.
  function pintar(pagina, cx, top) {
    const area = {x:cx-FOTO_ANCHO*MM/2, y:top-FOTO_ALTO*MM, width:FOTO_ANCHO*MM, height:FOTO_ALTO*MM}
    pagina.pushOperators(pushGraphicsState(), rectangle(area.x,area.y,area.width,area.height),clip(),endPath())
    pagina.drawImage(foto, {
      x:area.x+x*MM, y:top-(y+marco.alto)*MM, width:marco.ancho*MM, height:marco.alto*MM,
    })
    pagina.pushOperators(popGraphicsState())
    // Doble trazo concéntrico para distinguir el corte en pelo claro y oscuro.
    const guia = {x:cx-ANCHO*MM/2, y:top-(FOTO_ALTO-ALTO)*MM/2, scale:MM}
    pagina.drawSvgPath(CORTE, {...guia, borderWidth:.26, borderColor:blanco})
    pagina.drawSvgPath(CORTE, {...guia, borderWidth:.11, borderColor:negro})
  }
  return {pintar,ppp}
}

export async function imprimirMemopet({nombre, contacto, cantidad}, imagen, encuadre) {
  const doc = await documento()
  doc.catalog.set(COPIAS, PDFNumber.of(cantidad))
  const texto = nombre.trim().normalize('NFC') + ' ' + contacto
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const caracteres = new Set(font.getCharacterSet())
  if ([...texto].some(c => !caracteres.has(c.codePointAt(0)))) return {motivo:'El nombre contiene caracteres que no se pueden imprimir. Revisa la ficha.'}
  const size = Math.min(12, (FOTO_ANCHO-1)*MM / font.widthOfTextAtSize(texto,1))
  if (size < 8) return {motivo:'El nombre y el contacto no caben de forma legible. Revisa la ficha.'}
  const ancho = font.widthOfTextAtSize(texto,size)
  const {pintar,ppp} = await retrato(doc,imagen,encuadre)
  let pagina
  for (let i=0; i<cantidad; i++) {
    if (i%POR_HOJA === 0) pagina = doc.addPage(A4)
    const {x,y,width,height} = puesto(i)
    const cx = x + width/2
    pagina.drawText(texto, {font,size,x:cx-ancho/2,y:y+height-BASE_ROTULO*MM})
    pintar(pagina,cx,y+height-TOPE_FOTO*MM)
  }
  return {pdf:Buffer.from(await doc.save()),ppp,size}
}

// Las pruebas aprobadas antes del margen llevan la guía sobre la abertura
// exacta. Cambiar solo ese trazo conserva la foto, el rótulo y la aprobación.
const trazo = d => Array.from(d.matchAll(/([MC])([^MCZ]+)/g),([,op,n]) =>
  n.trim().split(/\s+/).map(Number).join(' ')+' '+op.toLowerCase()).join('\n')
const GUIA_EXACTA = trazo(CORAZON)
const GUIA_CORTE = trazo(CORTE)
function ampliarGuia(doc) {
  let cambio = false
  for (const pagina of doc.getPages()) {
    const contenidos = pagina.node.Contents()
    for (let i=0; i<(contenidos?.size?.() ?? 0); i++) {
      const flujo = contenidos.lookup(i)
      if (!(flujo instanceof PDFRawStream)) continue
      const ops = Buffer.from(decodePDFRawStream(flujo).decode()).toString('latin1')
      if (!ops.includes(GUIA_EXACTA)) continue
      doc.context.assign(contenidos.get(i),
        doc.context.flateStream(Buffer.from(ops.replaceAll(GUIA_EXACTA,GUIA_CORTE),'latin1')))
      cambio = true
    }
  }
  return cambio
}

export async function conMargenDeCorte(pdf) {
  const doc = await PDFDocument.load(pdf,{updateMetadata:false})
  return ampliarGuia(doc) ? Buffer.from(await doc.save()) : pdf
}

// Cada pedido contiene copias idénticas. Reusar el primer puesto aprobado
// conserva las curvas, la fuente y los píxeles incluso al cambiar de página.
export async function imprimirLoteMemopets(pdfs, copias = []) {
  if (!Array.isArray(pdfs) || !pdfs.length || pdfs.length>MAX_COPIAS) throw Error('LOTE')
  const doc = await documento()
  const {x:left,y:bottom,width,height} = puesto(0)
  let n = 0, pagina
  for (const [indice,pdf] of pdfs.entries()) {
    const original = await PDFDocument.load(pdf,{updateMetadata:false})
    const aprobadas = original.catalog.lookupMaybe(COPIAS,PDFNumber)?.asNumber()
    const cantidad = copias[indice] ?? aprobadas
    const primera = original.getPage(0)
    if (!Number.isInteger(aprobadas) || aprobadas<1 || aprobadas>20 ||
        !Number.isInteger(cantidad) || cantidad<1 || cantidad>aprobadas || n+cantidad>MAX_COPIAS ||
        Math.ceil(aprobadas/POR_HOJA)!==original.getPageCount() || primera.getRotation().angle!==0 ||
        Math.abs(primera.getWidth()-A4[0])>.01 || Math.abs(primera.getHeight()-A4[1])>.01) throw Error('FORMATO_MEMOPET')
    ampliarGuia(original)
    const pieza = await doc.embedPage(primera, {left,bottom,right:left+width,top:bottom+height})
    for (let i=0; i<cantidad; i++,n++) {
      if (n%POR_HOJA===0) pagina = doc.addPage(A4)
      pagina.drawPage(pieza,puesto(n))
    }
  }
  return Buffer.from(await doc.save())
}
