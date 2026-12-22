// El pliego, el libro y la lámina salen de la misma composición. Se conservan
// los vectores, posiciones, transparencias y el perfil de las artes aprobadas.
import { readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import os from 'node:os'
import sharp from 'sharp'
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, PDFName, PDFPage, decodePDFRawStream } from 'pdf-lib'
import { CANTIDAD, DISENOS, variantes, recurso, planOficial, marcos, tiras } from './oficiales.js'

const ejecutar = promisify(execFile)
const require = createRequire(import.meta.url)
const key = PDFName.of
const num = v => {
  if (!Number.isFinite(v)) throw new Error('Encuadre fuera de rango')
  return v.toFixed(5)
}

// Sharp recibe el perfil del propio documento para separar las tintas una
// sola vez por pedido. Los tres pliegos comparten estos JPEG sin recomprimir.
async function tintas(fotos, tmp) {
  const pdf = await PDFDocument.load(await readFile(recurso('B', 'pdf')))
  const intent = pdf.catalog.lookup(key('OutputIntents')).lookup(0)
  const icc = decodePDFRawStream(intent.lookup(key('DestOutputProfile'))).decode()
  const perfil = path.join(tmp, 'imprenta.icc')
  await writeFile(perfil, icc)
  const imagenes = []
  for (const f of fotos) {
    const buf = Buffer.from(f.src.slice(f.src.indexOf(',') + 1), 'base64')
    const r = await sharp(buf).withIccProfile(perfil, { attach: false })
      .jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer({ resolveWithObject: true })
    // En Sharp 0.33 info.channels refleja la entrada al perfil, no siempre el JPEG final.
    if ((await sharp(r.data).metadata()).space !== 'cmyk') throw new Error('No se pudo aplicar el perfil CMYK de imprenta')
    imagenes.push(r.data)
  }
  return imagenes
}

async function rotulo(doc, nombre, estilo) {
  const { fuente, peso, tam, ancho } = estilo
  const archivo = require.resolve('@fontsource/' + fuente + '/files/' + fuente + '-latin-' + peso + '-normal.woff')
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(await readFile(archivo), { subset: true })
  const caracteres = new Set(font.getCharacterSet())
  if ([...nombre].some(c => !caracteres.has(c.codePointAt(0)))) {
    throw new Error('Revisa el nombre de la mascota. Incluye caracteres que no tiene la tipografía de portada.')
  }
  const size = Math.min(tam, ancho / font.widthOfTextAtSize(nombre, 1))
  const x = -font.widthOfTextAtSize(nombre, size) / 2
  const texto = font.encodeText(nombre).toString()
  return { ref: font.ref, pintar: borde => 'BT /Mascota ' + num(size) + ' Tf ' +
    (borde ? '2 Tr ' : '0 Tr ') + '1 0 0 1 ' + num(x) + ' 0 Tm ' + texto + ' Tj ET' }
}

function pintarFoto(pos, m, indice) {
  // El recorte ya está en la plantilla y gira junto con la foto.
  const papel = pos.entera ? '0 0 0 0 k ' + [m.x, m.y, m.w, m.h].map(num).join(' ') + ' re f ' : ''
  return papel + [pos.w, 0, 0, -pos.h, pos.x, pos.y + pos.h].map(num).join(' ') +
    ' cm /Cliente' + indice + ' Do'
}

async function componerPDF(variante, nombre, posiciones, imagenes, carpeta, tmp) {
  const estilo = DISENOS[variante]
  const doc = await PDFDocument.load(await readFile(recurso(variante, 'pdf')))
  doc.setTitle(nombre + ' | ' + estilo.titulo)
  const rot = await rotulo(doc, nombre, estilo)
  const fotos = []
  for (const bytes of imagenes) fotos.push(await doc.embedJpg(bytes))
  const impresas = new Set()
  const caras = doc.getPages()
  if (caras.length !== 2 || caras.some(p => p.getWidth() !== 906.75 || p.getHeight() !== 1275.75 || p.getRotation().angle !== 0))
    throw new Error('El PDF de imprenta debe tener dos caras del tamaño del pliego original')
  const textos = caras.map(p => {
    const recursos = p.node.Resources()
    recursos.lookup(key('Font')).set(key('Mascota'), rot.ref)
    const xob = recursos.lookup(key('XObject'))
    const stream = p.node.Contents()
    const original = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
    const contenido = original.replace(/%NOMBRE( BORDE)?/g, (_, borde) => rot.pintar(borde))
      .replace(/%FOTO (\d+)/g, (_, n) => {
        const pos = posiciones[Number(n)]
        if (!pos || impresas.has(pos.indice)) throw new Error('Hay un marco sin foto o una posición repetida')
        impresas.add(pos.indice)
        xob.set(key('Cliente' + n), fotos[pos.indice].ref)
        return pintarFoto(pos, marcos[variante][Number(n)], n)
      })
    p.node.set(key('Contents'), doc.context.register(doc.context.flateStream(Buffer.from(contenido, 'latin1'))))
    return contenido
  })
  if (impresas.size !== CANTIDAD) throw new Error('El pliego no contiene las 29 fotos')
  await writeFile(path.join(carpeta, variante + '-pliego.pdf'), await doc.save())

  // La copia en orden de lectura solo se usa para renderizar la lámina.
  // Queda fuera de la carpeta de descarga y se elimina con los temporales.
  const { width, height } = caras[0].getSize()
  const w = width / 2, h = height / 4
  const contenidos = textos.map(s => doc.context.register(
    doc.context.flateStream(Buffer.from(s.split('% Guias de corte')[0], 'latin1'))))
  const paginas = []
  tiras.forEach((par, i) => par.forEach((n, lado) => {
    const cara = Math.floor(i / 4)
    const node = caras[cara].node.clone()
    node.set(key('Contents'), contenidos[cara])
    const p = PDFPage.of(node, doc.context.register(node), doc)
    const caja = [lado * w, (3 - i % 4) * h, w, h]
    p.setMediaBox(...caja)
    p.setCropBox(...caja)
    p.setTrimBox(...caja)
    p.setBleedBox(...caja)
    paginas[n - 1] = p
  }))
  doc.removePage(1)
  doc.removePage(0)
  for (const pagina of paginas) doc.addPage(pagina)
  const lectura = path.join(tmp, 'lectura.pdf')
  await writeFile(lectura, await doc.save())
  return lectura
}

async function lamina(libro, destino, tmp) {
  // Usar el mismo PDF para la previsualización permite revisar el resultado
  // real, incluidos los adornos que se superponen a los marcos.
  const w = 480, h = 338, gap = 18
  const prefix = path.join(tmp, 'pagina')
  await ejecutar(process.env.STUDIO_PDFTOPPM || 'pdftoppm',
    ['-png', '-scale-to-x', String(w), '-scale-to-y', String(h), libro, prefix],
    { windowsHide: true, timeout: Number(process.env.STUDIO_RENDER_MS || 180000) })
  const archivos = (await readdir(tmp)).filter(x => /^pagina-\d+\.png$/.test(x))
  if (archivos.length !== 16) throw new Error('Vista incompleta del photobook')
  const piezas = archivos.map(archivo => {
    const pagina = Number(archivo.match(/\d+/)[0]) % 16
    return { input: path.join(tmp, archivo), left: gap + (pagina % 4) * w + (pagina % 4 >= 2 ? gap : 0),
      top: gap + Math.floor(pagina / 4) * (h + gap) }
  })
  await sharp({ create: { width: 4 * w + gap * 3, height: 4 * h + gap * 5, channels: 3, background: '#eeeae5' } })
    .composite(piezas).jpeg({ quality: 91 }).toFile(destino)
  await Promise.all(piezas.map(p => rm(p.input)))
}

export async function generarOficiales({ fotos, nombre, carpeta, progreso = async () => {} }) {
  const mascota = String(nombre ?? '').normalize('NFC').trim().replace(/\s+/g, ' ')
  if (!mascota) throw new Error('Falta el nombre de la mascota para la portada')
  if (fotos.length !== CANTIDAD) throw new Error('El photobook necesita 29 fotos')
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'orbit-photobook-'))
  try {
    await progreso('Preparando las fotos para impresión CMYK')
    const imagenes = await tintas(fotos, tmp)
    const versiones = {}
    const portadas = new Set()
    for (const v of variantes) {
      const { titulo } = DISENOS[v]
      await progreso('Armando ' + titulo)
      const { posiciones, plan } = planOficial(fotos, v, portadas)
      portadas.add(fotos[posiciones.find(p => p.pag === 1).indice].src)
      const libro = await componerPDF(v, mascota, posiciones, imagenes, carpeta, tmp)
      await progreso('Preparando la vista de ' + titulo)
      await lamina(libro, path.join(carpeta, v + '-lamina.jpg'), tmp)
      const detalle = posiciones.map(({ pag, foto, dpi }) => ({ pag, foto, dpi }))
      versiones[v] = { titulo, paginas: plan.length, plan, sobrantes: [], cortes: [],
        ajustadas: posiciones.filter(p => p.entera).map(({ pag, foto }) => ({ pag, foto })),
        baja_resolucion: detalle.filter(p => p.dpi < 150), resolucion: detalle }
    }
    return versiones
  } finally { await rm(tmp, { recursive: true, force: true }) }
}
