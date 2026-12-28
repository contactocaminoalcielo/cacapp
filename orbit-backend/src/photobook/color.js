// Compensación de imprenta para los tres photobooks. El original y las
// miniaturas del Curador siguen intactos. Solo la separación a CMYK usa la curva.
import { createHash } from 'node:crypto'
import { PDFName, decodePDFRawStream } from 'pdf-lib'
import sharp from 'sharp'

const key = PDFName.of
export const colorImprenta = Object.freeze({
  espacio: 'CMYK', perfil: 'GRACoL 2013 CRPC6', brillo_pct: 20, luces_desde: 150,
})

// Ganancia común para los tres canales. A partir de 150 la curva conecta
// suavemente con el blanco del papel, sin recortar todo el rango 213..255.
const ganancia = Float64Array.from({ length: 256 }, (_, x) => {
  const extra = colorImprenta.brillo_pct / 100
  const t = Math.max(0, x - colorImprenta.luces_desde) / (255 - colorImprenta.luces_desde)
  return 1 + extra - extra * 255 * t * t / Math.max(1, x)
})

export function compensarRGB(pixeles) {
  for (let i = 0; i < pixeles.length; i += 3) {
    const g = ganancia[Math.max(pixeles[i], pixeles[i + 1], pixeles[i + 2])]
    pixeles[i] = Math.round(pixeles[i] * g)
    pixeles[i + 1] = Math.round(pixeles[i + 1] * g)
    pixeles[i + 2] = Math.round(pixeles[i + 2] * g)
  }
}

export async function separarFoto(jpeg, perfil) {
  const { data, info } = await sharp(jpeg).removeAlpha().toColourspace('srgb')
    .raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) throw new Error('No se pudo preparar el color de la foto')
  compensarRGB(data)
  const salida = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } })
    .withIccProfile(perfil, { attach: false })
    .jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer()
  // Comprobar el archivo codificado, ya que Sharp puede omitir un perfil inválido.
  const meta = await sharp(salida).metadata()
  if (meta.space !== 'cmyk' || meta.channels !== 4) throw new Error('No se pudo aplicar el perfil CMYK de imprenta')
  return salida
}

export function perfilCMYK(doc) {
  const intent = doc.catalog.lookup(key('OutputIntents'))?.lookup(0)
  const perfil = intent?.lookup(key('DestOutputProfile'))
  if (perfil?.dict.lookup(key('N'))?.asNumber() !== 4) throw new Error('Falta el perfil CMYK del pliego')
  const icc = Buffer.from(decodePDFRawStream(perfil).decode())
  // Los tres diseños comparten la misma separación. Evita asignar a un
  // JPEG las tintas de un perfil distinto al que declara su PDF.
  if (createHash('sha256').update(icc).digest('hex') !== '4ebbfad6bc9cfc033fdafdd8ac5df8159208932cb16d9a6596d349ae7ab50443')
    throw new Error('El perfil del pliego no coincide con GRACoL 2013 CRPC6')
  return icc
}

export function prepararArteCMYK(doc) {
  perfilCMYK(doc)
  for (const pagina of doc.getPages()) {
    const texto = Buffer.from(decodePDFRawStream(pagina.node.Contents()).decode()).toString('latin1')
    // Las artes oficiales usan únicamente k y K. Rechazar cambios de espacio
    // o de operador hasta que la nueva plantilla esté preparada para imprenta.
    if (/(?:^|\s)(?:rg|RG|g|G|cs|CS|scn?|SCN?|BI)(?=\s|$)/.test(texto.replace(/%[^\r\n]*/g, '')))
      throw new Error('Hay colores fuera de CMYK en la plantilla del photobook')
    const recursosPagina = pagina.node.Resources()
    // Los dos degradados de Pasaporte de aventuras utilizan el mismo
    // sombreado axial de cuatro tintas, pintado por el operador sh.
    const sombreados = recursosPagina.lookup(key('Shading'))
    for (const [, ref] of sombreados?.entries() || []) {
      if (doc.context.lookup(ref).lookup(key('ColorSpace'))?.toString() !== '/DeviceCMYK')
        throw new Error('Hay un degradado fuera de CMYK en el photobook')
    }
    const recursos = recursosPagina.lookup(key('XObject'))
    for (const [nombre, ref] of recursos.entries()) {
      const objeto = doc.context.lookup(ref)
      const dato = k => objeto.dict.lookup(key(k))
      const espacio = dato('ColorSpace')?.toString()
      if (dato('Subtype')?.toString() !== '/Image') throw new Error('Recurso de imprenta sin verificar')
      if (espacio === '/DeviceCMYK') continue
      // El logo blanco de H3 es un mapa de un bit. El blanco CMYK es cero
      // tinta. Su máscara de transparencia debe conservar un único canal.
      if (nombre.toString() !== '/Foto56' || espacio !== '/DeviceGray' || !dato('SMask') ||
          dato('BitsPerComponent').asNumber() !== 1 || dato('Decode') ||
          !decodePDFRawStream(objeto).decode().every(x => x === 255))
        throw new Error('Hay una imagen fuera de CMYK en el photobook')
      const width = dato('Width').asNumber(), height = dato('Height').asNumber()
      doc.context.assign(ref, doc.context.flateStream(Buffer.alloc(width * height * 4), {
        Type: 'XObject', Subtype: 'Image', ColorSpace: 'DeviceCMYK', BitsPerComponent: 8,
        Width: width, Height: height, SMask: objeto.dict.get(key('SMask')),
      }))
    }
  }
}
