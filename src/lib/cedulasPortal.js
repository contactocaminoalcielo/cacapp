// Cliente del formulario de cédulas (orbit-backend, migr. 229). Endpoints
// públicos sin JWT. Con `token` (el del enlace de la veterinaria aliada) el
// backend devuelve el precio de aliado y entrega en el establecimiento.
import { subirArchivoCompra, subirPngCompra } from '@/lib/catalogoPublico'
import { compressImage } from '@/lib/imageUtils'

const API_BASE = import.meta.env.VITE_ORBIT_API_URL || 'https://orbit.orbitacac.com/api'

async function llamar(path, body) {
  const res = await fetch(`${API_BASE}${path}`, body === undefined
    ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  return { status: res.status, ...json }
}

// `vet`: el enlace único de veterinarias (`/#/cedula?vet=1`): trae la lista para
// escoger la veterinaria y los precios de aliado.
export const cedulasVer      = (token, vet = false) =>
  llamar(`/portal/cedulas${token ? `?c=${encodeURIComponent(token)}` : vet ? '?vet=1' : ''}`)
export const cedulasBorrador = token   => llamar('/portal/cedulas/borrador', { token: token || null })
export const cedulasEnviar   = payload => llamar('/portal/cedulas/pedido', payload)

// Las fotos van a la misma carpeta temporal del catálogo (compra-web/<borrador>/).
export { subirArchivoCompra }

/**
 * La carita de la mascota sin fondo, como va en el diseño: se la pide al
 * backend (que la recorta en el propio servidor) y la guarda en la carpeta del
 * borrador. Devuelve la URL del PNG, o null si no se pudo — el formulario sigue
 * con la foto original y coordinación la recorta. NUNCA lanza.
 */
export async function recortarFotoCedula(borrador, file, modo = '') {
  try {
    const foto = await compressImage(file, 1600, 0.9)
    // `modo: 'completo'` = solo quitar el fondo (la huella); sin modo, la carita.
    const res = await fetch(`${API_BASE}/portal/cedulas/recorte?b=${encodeURIComponent(borrador)}${modo ? `&modo=${modo}` : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: foto,
      signal: AbortSignal.timeout(75000),
    })
    if (!res.ok) return null
    return await subirPngCompra(borrador, await res.blob())
  } catch (_) {
    return null
  }
}

/** Lado más corto por debajo del cual la foto puede salir borrosa impresa. */
export const LADO_MINIMO_FOTO = 600

/** Ancho y alto de una imagen del dispositivo; null si no se pudo leer (HEIC en algunos navegadores). */
export function medirImagen(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { resolve({ ancho: img.naturalWidth, alto: img.naturalHeight }); URL.revokeObjectURL(url) }
    img.onerror = () => { resolve(null); URL.revokeObjectURL(url) }
    img.src = url
  })
}

/** '2020-05-14' → '14 de mayo de 2020', sin pasar por UTC (ver feedback de fechas DATE). */
export function fechaLegible(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''))
  if (!m) return ''
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
  return `${Number(m[3])} de ${meses[Number(m[2]) - 1]} de ${m[1]}`
}

/** Hoy en la zona del dispositivo, 'AAAA-MM-DD' (tope del calendario de nacimiento). */
export function hoyISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
