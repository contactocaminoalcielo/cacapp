// El catálogo y la etiqueta para la familia pueden tener nombres distintos.
// Cada campo debe identificar por sí mismo el pin, sin unir las dos etiquetas.
const patron = String.raw`pin(es)?[\s-]+(de[\s-]+)?(la[\s-]+)?esperanza`
export const PATRON_PIN = new RegExp('(?:^|[^\\p{L}\\p{N}_])' + patron + '(?![\\p{L}\\p{N}_])', 'iu')

export function esPin(nombre, nombreCliente) {
  return PATRON_PIN.test(nombre || '') || PATRON_PIN.test(nombreCliente || '')
}

const patronSQL = '\\m' + patron + '\\M'
export const SQL_PIN = `(coalesce(r.nombre,'') ~* '${patronSQL}' OR coalesce(r.nombre_cliente,'') ~* '${patronSQL}')`
