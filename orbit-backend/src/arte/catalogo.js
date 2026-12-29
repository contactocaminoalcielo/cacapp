// Compartido con el tablero. No importar módulos de servidor desde este archivo.
function normalizar(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/\s+/g, ' ')
}

export function tipoArte(nombre) {
  const producto = normalizar(nombre)
  if (/^cojin(?:\b|es\b)/.test(producto)) return 'cojin'
  // El catálogo interno conserva «Portarretrato» (migración 212).
  if (/^(?:cristal|porta ?rr?etratos?)\b/.test(producto)) return 'cristal'
  return null
}

export function dedicatoriaCliente(datos) {
  const campos = Object.entries(datos || {})
  for (const etiqueta of ['dedicatoria', 'mensaje', 'frase', 'leyenda']) {
    for (const [clave, valor] of campos) {
      if (!normalizar(clave).includes(etiqueta)) continue
      const texto = [valor].flat().filter(x => typeof x === 'string' && x.trim()).join('\n').trim()
      if (texto) return texto
    }
  }
  return ''
}
