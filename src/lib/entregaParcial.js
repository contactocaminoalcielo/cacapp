// Entrega parcial del compostaje individual (migr. 260): la familia recibe los
// recordatorios y la planta queda para una segunda entrega. Sin imports, para
// poder probarlo con node.

// Mismo nombre de catálogo que usa fn_compostaje_sin_terminar en la base.
export const esItemPlanta = i => (i?.recordatorios?.nombre || i?.nombre) === 'Planta compostaje'

/** ¿Ya recibió los recordatorios y sigue esperando la planta? */
export const faltaPlanta = s =>
  !!s?.entrega_parcial_en && !['ENTREGADO', 'CANCELADO'].includes(s.estado)

const recientePrimero = (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))

/**
 * La entrega con la que se trabaja hoy. Una parcial ya hecha es historia: si es
 * la única, devuelve null y toca preparar la entrega final en una fila nueva.
 */
export const entregaVigente = (entregas = []) =>
  [...entregas].sort(recientePrimero).find(e => !(e.es_parcial && e.estado === 'ENTREGADA')) || null

/** La última entrega parcial hecha, para heredar su dirección y mostrarla. */
export const entregaParcialHecha = (entregas = []) =>
  [...entregas].sort(recientePrimero).find(e => e.es_parcial && e.estado === 'ENTREGADA') || null

/** Lo que se firma en una entrega: en la parcial, la planta todavía no va. */
export const itemsDeLaEntrega = (items = [], esParcial = false) =>
  esParcial ? items.filter(i => !esItemPlanta(i)) : items
