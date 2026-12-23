import sharp from 'sharp'
import {
  PDFDocument, PDFName, PDFNumber, PrintScaling, StandardFonts, rgb,
  pushGraphicsState, popGraphicsState, rectangle, clip, endPath,
} from 'pdf-lib'
import { ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO, CORAZON, VERSION_MOLDE, colocarFoto } from '../memopet-geometria.js'

const MM = 72 / 25.4
const A4 = [210*MM, 297*MM]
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
  const x = (11 + (n%2)*94)*MM
  const y = (297 - 6.5 - (1 + Math.floor(n%8/2))*71)*MM
  return {x, y, width:94*MM, height:71*MM}
}

async function retrato(doc, imagen, encuadre) {
  const foto = await doc.embedJpg(imagen)
  const marco = colocarFoto(encuadre)
  const x = marco.x + (FOTO_ANCHO-ANCHO)/2
  const y = marco.y + (FOTO_ALTO-ALTO)/2
  const ppp = Math.round(25.4 * foto.width / marco.ancho)
  // Extender el fondo cuando el encuadre protege orejas o muestra la foto
  // completa. La capa nítida no se deforma ni se vuelve a comprimir.
  let fondo
  if (x>0 || y>0 || x+marco.ancho<FOTO_ANCHO || y+marco.alto<FOTO_ALTO) {
    const jpeg = await sharp(imagen).resize(Math.round(FOTO_ANCHO*6),Math.round(FOTO_ALTO*6))
      .blur(9).jpeg({quality:91}).toBuffer()
    fondo = await doc.embedJpg(jpeg)
  }
  function pintar(pagina, cx, top) {
    const area = {x:cx-FOTO_ANCHO*MM/2, y:top-FOTO_ALTO*MM, width:FOTO_ANCHO*MM, height:FOTO_ALTO*MM}
    pagina.pushOperators(pushGraphicsState(), rectangle(area.x,area.y,area.width,area.height),clip(),endPath())
    if (fondo) pagina.drawImage(fondo,area)
    pagina.drawImage(foto, {
      x:area.x+x*MM, y:top-(y+marco.alto)*MM, width:marco.ancho*MM, height:marco.alto*MM,
    })
    pagina.pushOperators(popGraphicsState())
    // Doble trazo concéntrico para distinguir el corte en pelo claro y oscuro.
    const guia = {x:cx-ANCHO*MM/2, y:top-(FOTO_ALTO-ALTO)*MM/2, scale:MM}
    pagina.drawSvgPath(CORAZON, {...guia, borderWidth:.26, borderColor:blanco})
    pagina.drawSvgPath(CORAZON, {...guia, borderWidth:.11, borderColor:negro})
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
    if (i%8 === 0) pagina = doc.addPage(A4)
    const {x,y,width,height} = puesto(i)
    const cx = x + width/2
    pagina.drawText(texto, {font,size,x:cx-ancho/2,y:y+height-4.5*MM})
    pintar(pagina,cx,y+height-6.3*MM)
  }
  return {pdf:Buffer.from(await doc.save()),ppp,size}
}

// Cada pedido contiene copias idénticas. Reusar el primer puesto aprobado
// conserva las curvas, la fuente y los píxeles incluso al cambiar de página.
export async function imprimirLoteMemopets(pdfs) {
  if (!Array.isArray(pdfs) || !pdfs.length || pdfs.length>8) throw Error('LOTE')
  const doc = await documento()
  const {x:left,y:bottom,width,height} = puesto(0)
  let n = 0, pagina
  for (const pdf of pdfs) {
    const original = await PDFDocument.load(pdf,{updateMetadata:false})
    const cantidad = original.catalog.lookupMaybe(COPIAS,PDFNumber)?.asNumber()
    const primera = original.getPage(0)
    if (!Number.isInteger(cantidad) || cantidad<1 || cantidad>20 || n+cantidad>40 ||
        Math.ceil(cantidad/8)!==original.getPageCount() || primera.getRotation().angle!==0 ||
        Math.abs(primera.getWidth()-A4[0])>.01 || Math.abs(primera.getHeight()-A4[1])>.01) throw Error('FORMATO_MEMOPET')
    const pieza = await doc.embedPage(primera, {left,bottom,right:left+width,top:bottom+height})
    for (let i=0; i<cantidad; i++,n++) {
      if (n%8===0) pagina = doc.addPage(A4)
      pagina.drawPage(pieza,puesto(n))
    }
  }
  return Buffer.from(await doc.save())
}
