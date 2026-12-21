// Preparación de las fotos del cliente para el photobook.
//
// De cada foto salen tres copias:
//   · `src`    — la de IMPRENTA: enderezada, con niveles, brillo y nitidez
//                corregidos. Es la que va al PDF.
//   · `mini`   — una miniatura para la lámina de vista (pesa poco).
//   · `vision` — la que mira el Curador (IA), a un tamaño que la API NO reescala:
//                así las coordenadas que devuelve corresponden a esta imagen.
//
// La mejora es CONSERVADORA a propósito: estira niveles, aclara solo lo que
// quedó oscuro y afila apenas. No inventa nada ni cambia colores: son fotos de
// una mascota que la familia conoce de memoria.
import sharp from 'sharp'

const LADO_IMPRENTA = 2400     // px; el portal entrega ~1200, un reemplazo puede traer 4000+
const LADO_MINI     = 520
const LADO_VISION   = 560      // 20 × 20 teselas de 28 px: por debajo de cualquier límite de la API
const STORAGE_BASE  = process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/'
const BUCKET        = STORAGE_BASE + 'object/public/fotos-clientes/'
const MAX_BYTES     = 30 * 1024 * 1024

const aDataUri = buf => 'data:image/jpeg;base64,' + buf.toString('base64')

/** Solo se descargan fotos del bucket del portal: nunca una URL cualquiera. */
export function esUrlDeFotos(url) {
  return typeof url === 'string' && url.startsWith(BUCKET) && !url.includes('..')
}

export async function descargar(url) {
  if (!esUrlDeFotos(url)) throw new Error('La foto no está en el almacenamiento de Orbit')
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw new Error(`No se pudo descargar (${r.status})`)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new Error('La foto pesa demasiado')
  return buf
}

/**
 * Mejora una foto. Devuelve { w, h, src, mini, vision: { base64, w, h }, ajuste }.
 * `ajuste` deja constancia de lo que se le hizo (para el informe del trabajo).
 */
export async function preparar(buffer) {
  // 1) Enderezar (EXIF), acotar el tamaño y estirar niveles.
  const base = await sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize({ width: LADO_IMPRENTA, height: LADO_IMPRENTA, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .toColourspace('srgb')
    .normalise({ lower: 0.3, upper: 99.85 })
    .toBuffer({ resolveWithObject: true })

  // 2) Medir la luz: aclarar lo subexpuesto, bajar apenas lo quemado.
  const st = await sharp(base.data).stats()
  const [r, g, b] = st.channels
  const luz = 0.299 * r.mean + 0.587 * g.mean + 0.114 * b.mean
  let brillo = 1
  if (luz < 112) brillo = Math.min(1.22, 118 / Math.max(luz, 1))
  else if (luz > 196) brillo = Math.max(0.93, 188 / luz)

  const final = await sharp(base.data)
    .modulate({ brightness: brillo, saturation: 1.04 })
    .sharpen({ sigma: 0.8, m1: 0.6, m2: 1.6 })
    .jpeg({ quality: 91, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer({ resolveWithObject: true })

  const mini = await sharp(final.data)
    .resize({ width: LADO_MINI, height: LADO_MINI, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78 }).toBuffer()
  const vision = await sharp(final.data)
    .resize({ width: LADO_VISION, height: LADO_VISION, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true })

  return {
    w: final.info.width, h: final.info.height,
    src: aDataUri(final.data), mini: aDataUri(mini),
    vision: { base64: vision.data.toString('base64'), w: vision.info.width, h: vision.info.height },
    ajuste: { luz: Math.round(luz), brillo: Math.round(brillo * 100) / 100 },
  }
}
