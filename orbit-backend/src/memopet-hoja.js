// Medidas en mm desde el borde superior izquierdo de la hoja A4 vertical.
// El visor y la composición del PDF conservan las mismas ocho posiciones.
export const ANCHO_A4 = 210
export const ALTO_A4 = 297
export const POR_HOJA = 8
export const MAX_COPIAS = 40
export const TOPE_FOTO = 6.3
export const BASE_ROTULO = 4.5

export function puestoEnHoja(indice) {
  const ancho = 94, alto = 71
  const columna = indice % 2
  const fila = Math.floor((indice % POR_HOJA) / 2)
  return { x:11 + columna*ancho, y:6.5 + fila*alto, ancho, alto }
}
