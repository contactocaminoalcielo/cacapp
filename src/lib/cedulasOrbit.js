// Cédulas dentro de Orbit — cliente del frontend (orbit-backend/src/cedulas-orbit.js).
//
// Tablero propio de cédulas y editor de ajustes de UNA cédula (mover un dato,
// agrandarlo o cambiar lo que dice). El pago NO vive aquí: se registra en la
// compra, con `registrarPago` de lib/comprasRecordatorios.js.
import { orbitApi } from '@/lib/orbitApi'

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

/** Cómo se llama cada cosa de la cédula, para la gente. */
export const NOMBRE_CAMPO = {
  nombre: 'Nombre', raza: 'Raza', especie: 'Especie', sexo: 'Género',
  responsable: 'Adulto responsable', id: 'Nº ID',
  nacimiento: 'Fecha de nacimiento', expedicion: 'Fecha de expedición', ciudad: 'Ciudad', color: 'Color',
  contacto: 'Número de contacto', adicional: 'Número adicional',
  foto: 'Foto', qr: 'Código QR',
}

export const NOMBRE_TIPO = { GRANDE: 'Cédula grande', MINI: 'Mini cédula', COMBO: 'Combo grande + mini' }
