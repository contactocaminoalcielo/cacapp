// Cada fila cuenta pedidos al cierre, al margen de los cambios posteriores en Cola.
const tipos = ['altar', 'memopet', 'photobook']
const campos = ['generados', 'revision', 'aprobados', 'errores', 'bloqueados']

function valida(p) {
  return p && campos.every(k => Number.isSafeInteger(p[k]) && p[k] >= 0) &&
    p.generados === p.revision + p.aprobados
}

const cantidad = (n, uno, varios) => n === 1 ? 'un ' + uno : n + ' ' + varios
const productos = {
  altar: ['altar de vida', 'altares de vida'],
  memopet: ['Memopet', 'Memopets'],
  photobook: ['photobook', 'photobooks'],
}
const lista = new Intl.ListFormat('es-CO')

function narrar({generados, revision, aprobados, errores, bloqueados}, presentes) {
  const parcial = presentes.length !== tipos.length
  const detalle = campo => lista.format(presentes.filter(p => p.datos[campo])
    .map(p => cantidad(p.datos[campo], ...productos[p.clave])))
  const resumen = []
  if (parcial) resumen.push('Solo pude consultar parte del turno.')
  if (generados) {
    const hecho = 'Preparamos ' + detalle('generados')
    if (revision === generados) resumen.push(hecho + (revision === 1 ? ' y lo dejamos para revisión.' : ' y los dejamos para revisión.'))
    else if (revision) resumen.push(hecho + '. Dejamos ' + revision + ' para revisión.')
    else resumen.push(hecho + (aprobados === 1 ? '. Al cierre ya estaba aprobado.' : '. Al cierre todos estaban aprobados.'))
  } else if (!errores && !bloqueados) {
    resumen.push(parcial ? 'En los registros disponibles no vimos actividad.' : 'No registramos actividad en el taller durante este turno.')
  }
  if (bloqueados) resumen.push((bloqueados===1 ? 'Quedó bloqueado ' : 'Quedaron bloqueados ') + detalle('bloqueados') + '.')
  if (errores) resumen.push('Durante el turno no pudimos completar ' + detalle('errores') + '.')
  return resumen.join(' ')
}

export function prepararInforme(datos) {
  if (!datos?.desde || !datos?.hasta || !(Date.parse(datos.desde) < Date.parse(datos.hasta)) ||
      !Array.isArray(datos.piezas)) return null
  const piezas = tipos.map(clave => {
    const filas = datos.piezas.filter(p => p?.clave === clave)
    return { clave, datos: filas.length === 1 && valida(filas[0]) ? filas[0] : null }
  })
  const presentes = piezas.filter(p => p.datos)
  if (!presentes.length) return null
  const totales = Object.fromEntries(campos.map(k => [k, presentes.reduce((s,p) => s+p.datos[k],0)]))
  return {
    desde:datos.desde, hasta:datos.hasta, piezas,
    texto:narrar(totales, presentes),
  }
}
