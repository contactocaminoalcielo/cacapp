import { lecturaSerial } from './lecturas.js'

// El servidor anterior ignora modo=resumen. Su lista completa y la nueva
// respuesta reducida se comparan con el mismo orden y zona horaria.
export function resumenWa(respuesta) {
  if (!Array.isArray(respuesta.conversaciones)) return respuesta
  const porLinea = new Map()
  for (const c of respuesta.conversaciones) {
    const id = c.phone_number_id
    if (!porLinea.has(id)) porLinea.set(id, { phone_number_id: id, total: 0, sin_leer: 0 })
    const linea = porLinea.get(id)
    linea.total++
    linea.sin_leer += Number(c.sin_leer || 0)
  }
  return { lineas: [...porLinea.values()], avisos: respuesta.conversaciones.slice(0, 50) }
}

function firma({ lineas, avisos }) {
  return JSON.stringify([
    lineas.map(l => [l.phone_number_id, l.total, l.sin_leer]).sort(),
    avisos.map(c => [c.phone_number_id, c.contacto, Date.parse(c.ultimo_mensaje_en), c.sin_leer]),
  ])
}

// Mientras se mira la lista se vuelve a pedir el detalle si cambia la actividad
// o, como máximo cada minuto, para incluir etiquetas y ediciones de otro asesor.
// Al abrirla o tras una acción explícita siempre se consulta el detalle actual.
export function lectorBandejaWa({ listar, abierta, vigente, publicar, ahora = Date.now }) {
  let detalle = null
  let vence = 0
  let forzar = false
  const leer = lecturaSerial(async () => {
    if (!vigente()) return null
    const completa = forzar || (abierta() && (!detalle || ahora() >= vence))
    forzar = false
    let r = await listar(!completa)
    if (!vigente()) return null
    if (!r.conversaciones && abierta() && detalle !== firma(r)) {
      r = await listar(false)
      if (!vigente()) return null
    }
    const datos = resumenWa(r)
    if (r.conversaciones) {
      detalle = firma(datos)
      vence = ahora() + 60000
    } else if (!abierta()) detalle = null
    publicar(datos, r.conversaciones)
    return r
  })
  return (manual = false) => {
    forzar ||= manual
    return leer()
  }
}
