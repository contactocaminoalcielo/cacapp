import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import sharp from 'sharp'
import fontkit from '@pdf-lib/fontkit'
import {
  PDFDocument, PDFName, PDFNumber, PrintScaling, StandardFonts, rgb, pushGraphicsState, popGraphicsState,
  concatTransformationMatrix, clip, endPath,
} from 'pdf-lib'
import { svgPathToOperators } from 'pdf-lib/cjs/api/svgPath.js'
import { PIN } from './pin.js'
import { rotularPin } from './pin-nombre.js'

const require = createRequire(import.meta.url)
const recurso = archivo => readFileSync(new URL('../../pdf/impresos/'+archivo,import.meta.url))
export const {afiche, postales} = JSON.parse(recurso('plantillas.json'))
const ancho = postales.w / postales.columnas
const alto = postales.h / postales.filas
const tinta = color => rgb(...color.slice(1).match(/../g).map(c => parseInt(c,16)/255))

async function documento(titulo) {
  const doc = await PDFDocument.create()
  doc.setTitle(titulo + ' · imprimir al 100 %')
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  return doc
}

// La prueba sale del mismo PDF que recibe Producción. En las postales se
// muestra la primera pareja y su reverso, sin el papel vacío de la hoja.
async function prueba(pdf, pieza) {
  const postal = pieza==='postales'
  function render(n, escala=postal ? 2120 : 1800, recorte=[]) {
    return new Promise((resolve,reject) => {
      const args = ['-f', String(n), '-singlefile','-scale-to',String(escala),...recorte,'-png','-']
      const proceso = execFile(process.env.STUDIO_PDFTOPPM || 'pdftoppm',args,
        {encoding:'buffer', maxBuffer:16*1024*1024, timeout:60000, windowsHide:true},
        (e,bytes) => e ? reject(e) : resolve(bytes))
      proceso.stdin.on('error',reject)
      proceso.stdin.end(pdf)
    })
  }
  if (pieza==='pin') {
    // Solo el primer puesto, con la foto y el nombre tal como van en papel.
    const {x,y,ancho,alto} = PIN.hoja.puesto(0)
    const escala = 2970
    const px = pt => String(Math.round(pt*escala/PIN.hoja.alto))
    const png = await render(1,escala,['-x',px(x),'-y',px(y),'-W',px(ancho),'-H',px(alto)])
    return sharp(png).jpeg({quality:93}).toBuffer()
  }
  if (!postal) return sharp(await render(1)).jpeg({quality:93}).toBuffer()
  const width = Math.ceil(2120*postales.w/postales.h)
  const height = 530
  const capas = []
  for (let i=0; i<2; i++) {
    const input = await sharp(await render(i+1)).extract({left:0,top:0,width,height}).png().toBuffer()
    capas.push({input,left:0,top:i*(height+10)})
  }
  return sharp({create:{width,height:height*2+10,channels:3,background:'#e2e8f0'}})
    .composite(capas).jpeg({quality:93}).toBuffer()
}

// La tipografía queda incrustada en el archivo. Para cada nombre se miden
// los ascendentes, las tildes y los descendentes antes de fijar la línea.
async function rotulador(doc, plantilla, nombre) {
  const familia = plantilla.fuente.toLowerCase()
  const archivo = require.resolve('@fontsource/'+familia+'/files/'+familia+'-latin-400-normal.woff')
  const datos = readFileSync(archivo)
  const tipo = fontkit.create(datos)
  if ([...nombre].some(c => !tipo.hasGlyphForCodePoint(c.codePointAt(0)))) return null
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(datos,{subset:true})
  const color = tinta(plantilla.color)
  return (pagina, texto, caja, limite, desde, hasta, dx=0, dy=0) => {
    const {maxY,minY} = tipo.layout(texto).bbox
    const escala = Math.min(caja.size, limite/font.widthOfTextAtSize(texto,1),
      (hasta-desde)*tipo.unitsPerEm/(maxY-minY))
    const base = Math.min(hasta+minY*escala/tipo.unitsPerEm,Math.max(desde+maxY*escala/tipo.unitsPerEm,caja.y))
    const x = dx+caja.x-font.widthOfTextAtSize(texto,escala)/2
    pagina.drawText(texto,{x,y:pagina.getHeight()-dy-base,size:escala,color,font})
    return escala
  }
}

// Las curvas de la huella están en puntos, con origen en la esquina superior
// izquierda. La transformación se deshace tras definir el recorte.
function retrato(pagina, imagen, marco, dx=0, dy=0) {
  const {x,y,w,h,radio:r} = marco
  const top = pagina.getHeight()-dy
  if (marco.borde) pagina.drawSvgPath(marco.borde,{x:dx,y:top,color:tinta(marco.color)})
  const curva = marco.clip || [
    'M',x+r,y,'L',x+w-r,y,'C',x+w-.448*r,y,x+w,y+.448*r,x+w,y+r,
    'L',x+w,y+h-r,'C',x+w,y+h-.448*r,x+w-.448*r,y+h,x+w-r,y+h,
    'L',x+r,y+h,'C',x+.448*r,y+h,x,y+h-.448*r,x,y+h-r,
    'L',x,y+r,'C',x,y+.448*r,x+.448*r,y,x+r,y,'Z',
  ].join(' ')
  pagina.pushOperators(pushGraphicsState(),concatTransformationMatrix(1,0,0,-1,dx,top),
    ...svgPathToOperators(curva),clip(),endPath(),concatTransformationMatrix(1,0,0,-1,-dx,top))
  const area = {x:dx+x,y:top-y-h,width:w,height:h}
  if (imagen.fondo) pagina.drawImage(imagen.fondo,area)
  const i = imagen.interior
  pagina.drawImage(imagen.foto,{x:area.x+i.x*w,y:area.y+(1-i.y-i.h)*h,width:i.w*w,height:i.h*h})
  pagina.pushOperators(popGraphicsState())
}

async function cartel(doc, nombre, cantidad, fotos, escribir) {
  const {w,h,marco:m,frase} = afiche
  let size
  for (let i=0; i<cantidad; i++) {
    const pagina = doc.addPage([w,h])
    pagina.drawRectangle({x:m.x,y:h-m.y-m.h,width:m.w,height:m.h,borderWidth:m.grosor,borderColor:tinta(afiche.color)})
    size = escribir(pagina,nombre,afiche.nombre,690,82,285)
    escribir(pagina,frase.texto,frase,665,864,941)
    afiche.fotos.forEach((marco,j) => retrato(pagina,fotos[j],marco))
  }
  return size
}

async function tarjetas(doc, nombre, cantidad, fotos, escribir, marco) {
  const fondo = await doc.embedJpg(recurso(marco.fondo))
  const reverso = await doc.embedJpg(recurso(postales.reverso))
  let frente, dorso, size
  for (let i=0; i<cantidad; i++) {
    const y = i%4*alto
    if (!y) {
      frente = doc.addPage([postales.w,postales.h])
      dorso = doc.addPage([postales.w,postales.h])
    }
    for (let j=0; j<2; j++) {
      const x = j*ancho
      const area = {x,y:postales.h-y-alto,width:ancho,height:alto}
      frente.drawImage(fondo,area)
      dorso.drawImage(reverso,area)
      retrato(frente,fotos[j],marco,x,y)
      escribir(frente,postales.mensajes[j],marco.frase,ancho-28,marco.frase.y-11,alto-2,x,y)
      size = escribir(frente,nombre,marco.nombre,ancho-68,marco.y+marco.h+1,marco.frase.y-13,x,y)
    }
  }
  return size
}

const copiasPin = PDFName.of('OrbitPin-'+PIN.version)
const tituloPin = 'Pin Esperanza · A4'

function pines(doc,cantidad,foto,escribir) {
  const {hoja,marco} = PIN
  doc.catalog.set(copiasPin, PDFNumber.of(cantidad))
  let pagina, size
  for (let i=0; i<cantidad; i++) {
    if (i%hoja.porHoja===0) pagina = doc.addPage([hoja.ancho,hoja.alto])
    const {x,y} = hoja.puesto(i)
    retrato(pagina,foto,marco,x,y)
    size = escribir(pagina,x,y)
  }
  return size
}

export async function imprimir({nombre,cantidad,pieza}, imagenes, marco) {
  const postal = pieza==='postales'
  const pin = pieza==='pin'
  const doc = await documento(pin ? tituloPin : postal ? 'Postales · A3' : 'Afiche · 29,7 × 43 cm')
  const escribir = pin ? await rotularPin(nombre,imagenes[0]) : await rotulador(doc,postal ? postales : afiche,nombre)
  if (!escribir) return {motivo:'El nombre contiene caracteres que la plantilla no admite. Revisa la ficha.'}
  const fotos = []
  for (const {foto, fondo, interior} of imagenes)
    fotos.push({foto:await doc.embedJpg(foto),fondo:fondo && await doc.embedJpg(fondo),interior})
  const size = pin ? pines(doc,cantidad,fotos[0],escribir)
    : postal ? await tarjetas(doc,nombre,cantidad,fotos,escribir,marco)
    : await cartel(doc,nombre,cantidad,fotos,escribir)
  if (size < (pin ? 8 : postal ? 13 : 26)) return {motivo:'El nombre no cabe de forma legible. Revisa la ficha.'}
  const pdf = Buffer.from(await doc.save())
  return {pdf,prueba:await prueba(pdf,pieza),size,...(pin ? {posicion:escribir.posicion,sobreRostro:escribir.sobreRostro} : {})}
}

// Colocar las copias de cada pedido en el orden elegido, sin volver a
// encuadrar, rasterizar ni interpretar el nombre de la versión guardada.
export async function lotePines(pedidos) {
  if (!Array.isArray(pedidos) || !pedidos.length || pedidos.length>40) throw Error('LOTE')
  const doc = await documento(tituloPin)
  const {hoja} = PIN
  const {x:left,y,ancho,alto} = hoja.puesto(0)
  const top = hoja.alto-y
  let pagina, n=0
  for (const {binario,cantidad} of pedidos) {
    const original = await PDFDocument.load(binario,{updateMetadata:false})
    const copias = original.catalog.lookupMaybe(copiasPin,PDFNumber)?.asNumber()
    const primera = original.getPage(0)
    if (!Number.isInteger(copias) || copias<1 || copias>20 ||
        !Number.isInteger(cantidad) || cantidad<1 || cantidad>copias || n+cantidad>40 ||
        Math.ceil(copias/hoja.porHoja)!==original.getPageCount() || primera.getRotation().angle!==0 ||
        Math.abs(primera.getWidth()-hoja.ancho)>.01 || Math.abs(primera.getHeight()-hoja.alto)>.01)
      throw Error('FORMATO_PIN')
    const pin = await doc.embedPage(primera,{left,bottom:top-alto,right:left+ancho,top})
    for (let i=0; i<cantidad; i++,n++) {
      if (n%hoja.porHoja===0) pagina = doc.addPage([hoja.ancho,hoja.alto])
      const puesto = hoja.puesto(n)
      pagina.drawPage(pin,{x:puesto.x,y:hoja.alto-puesto.y-alto,width:ancho,height:alto})
    }
  }
  return Buffer.from(await doc.save())
}

// La marca aparece en cada pieza recortada y deja libres la foto y el nombre.
function marcarPrueba(pagina,y,fuente,dorso) {
  const size=10, texto='PRUEBA', width=fuente.widthOfTextAtSize(texto,size)+18
  for (let i=0;i<postales.columnas;i++) {
    const x=i*ancho+(dorso ? (ancho-width)/2 : 12)
    pagina.drawRectangle({x,y:y+alto-29,width,height:18,color:rgb(.12,.22,.34)})
    pagina.drawText(texto,{font:fuente,size,x:x+9,y:y+alto-24,color:rgb(1,1,1)})
  }
}

// Cada fila conserva el fondo, la posición del retrato y los reversos del
// PDF individual. La prueba se marca en el documento nuevo, nunca en el original.
export async function lotePostales(pedidos,{prueba=false}={}) {
  const doc = await documento('Postales · A3')
  const marca = prueba ? await doc.embedFont(StandardFonts.HelveticaBold) : null
  if (marca) doc.setTitle('Postales · Prueba de distribución A3')
  let frente, dorso, n=0
  for (const {binario,cantidad} of pedidos) {
    const original = await PDFDocument.load(binario,{updateMetadata:false})
    const paginas = original.getPages().slice(0,2)
    if (paginas.length!==2 || paginas.some(p=>p.getWidth()!==postales.w || p.getHeight()!==postales.h))
      throw Error('FORMATO_POSTALES')
    const caja = {left:0,bottom:postales.h-alto,right:postales.w,top:postales.h}
    const [par,reverso] = await doc.embedPages(paginas,[caja,caja])
    for (let i=0; i<cantidad; i++,n++) {
      if (n%4===0) {
        frente = doc.addPage([postales.w,postales.h])
        dorso = doc.addPage([postales.w,postales.h])
      }
      const puesto = {x:0,y:postales.h-(1+n%4)*alto,width:postales.w,height:alto}
      frente.drawPage(par,puesto)
      dorso.drawPage(reverso,puesto)
      if (marca) {
        marcarPrueba(frente,puesto.y,marca,false)
        marcarPrueba(dorso,puesto.y,marca,true)
      }
    }
  }
  return Buffer.from(await doc.save())
}
