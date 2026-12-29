// Cédulas dentro de Orbit — cliente del frontend (orbit-backend/src/cedulas-orbit.js).
//
// Tablero propio de cédulas y editor de ajustes de UNA cédula (mover un dato,
// agrandarlo o cambiar lo que dice). El pago NO vive aquí: se registra en la
// compra, con `registrarPago` de lib/comprasRecordatorios.js.
import { orbitApi } from '@/lib/orbitApi'
import { db } from '@/lib/supabase'

const BASE = import.meta.env.VITE_ORBIT_API_URL || 'https://orbit.orbitacac.com/api'

/** `pago`: PENDIENTE|PARCIAL|COMPLETO · `estado`: el de la línea · `quien`: FAMILIA|ALIADO. */
export function listarCedulas({ q, pago, estado, quien, aliado } = {}) {
  const p = new URLSearchParams()
  if (q)      p.set('q', q)
  if (pago)   p.set('pago', pago)
  if (estado) p.set('estado', estado)
  if (quien)  p.set('quien', quien)
  if (aliado) p.set('aliado', aliado)
  const qs = p.toString()
  return orbitApi(`/cedulas${qs ? `?${qs}` : ''}`)
}

/** Textos, caras, fotos, QR y ajustes guardados de una cédula. */
export const datosCedula = (compraId, itemId) => orbitApi(`/cedulas/${compraId}/items/${itemId}`)

/** `ajustes: null` la devuelve a como la arma Orbit. */
export const guardarAjustesCedula = (compraId, itemId, ajustes) =>
  orbitApi(`/cedulas/${compraId}/items/${itemId}/ajustes`, { method: 'POST', body: { ajustes } })

/**
 * Cambia UNA ranura de fotos de la cédula (`cara`, `mini`, `huella`, `qr`).
 * `cuerpo`: { ranura, original?, recorte?, encuadre?, quitar? } — rutas ya subidas al bucket.
 */
export const guardarFotoCedula = (compraId, itemId, cuerpo) =>
  orbitApi(`/cedulas/${compraId}/items/${itemId}/fotos`, { method: 'POST', body: cuerpo })

const POR_QUE_NO = {
  sin_mascota: 'No se pudo separar a la mascota del fondo en esa foto. Prueba con otra o sube una ya recortada.',
  ocupado: 'El recorte está ocupado en este momento. Intenta de nuevo en unos segundos.',
  imagen: 'Esa imagen no se puede recortar (muy pesada o dañada).',
}

/**
 * Le quita el fondo a una foto en el propio servidor y devuelve el PNG.
 * `modo`: '' = solo la carita · 'completo' = el cuerpo entero (o la huella).
 * `marco`: el PNG vuelve del tamaño de la foto, para montarlo en el editor de recorte.
 * Lanza con un mensaje para mostrar.
 */
export async function recortarEnOrbit(blob, modo = '', marco = false) {
  const { data: { session } } = await db.auth.getSession()
  if (!session?.access_token) throw new Error('Sesión expirada — vuelve a iniciar sesión')
  let res
  try {
    res = await fetch(`${BASE}/cedulas/recorte?${new URLSearchParams({ ...(modo ? { modo } : {}), ...(marco ? { marco: '1' } : {}) })}`, {
      method: 'POST', body: blob, signal: AbortSignal.timeout(90000),
      headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/octet-stream' },
    })
  } catch {
    throw new Error('El recorte tardó demasiado o no hay conexión. Intenta de nuevo.')
  }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}))
    throw new Error(POR_QUE_NO[j.error] || 'El servicio de recorte no respondió. Intenta de nuevo en un momento.')
  }
  return res.blob()
}

/** Cómo se llama cada cosa de la cédula, para la gente. */
export const NOMBRE_CAMPO = {
  nombre: 'Nombre', raza: 'Raza', especie: 'Especie', sexo: 'Género',
  responsable: 'Adulto responsable', id: 'Nº ID',
  nacimiento: 'Fecha de nacimiento', expedicion: 'Fecha de expedición', ciudad: 'Ciudad', color: 'Color',
  contacto: 'Número de contacto', adicional: 'Número adicional',
  foto: 'Foto', qr: 'Código QR', huella: 'Huella',
}

export const NOMBRE_TIPO = { GRANDE: 'Cédula grande', MINI: 'Mini cédula', COMBO: 'Combo grande + mini' }
