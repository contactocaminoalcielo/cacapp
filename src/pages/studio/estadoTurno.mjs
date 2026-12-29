// Los turnos se identifican por la fecha de su inicio en Bogotá (UTC−5).
const hora = 3_600_000
// A las 11 UTC termina el turno que empezó el día anterior en Bogotá.
export function ultimoCierre(fecha) {
  const ms = Date.parse(fecha)
  return Number.isFinite(ms) ? new Date(ms - 35*hora).toISOString().slice(0, 10) : ''
}
export function nocheDe(fecha) {
  const ms = Date.parse(fecha)
  if (!Number.isFinite(ms)) return ''
  const local = new Date(ms - 5*hora)
  if (local.getUTCHours() >= 6 && local.getUTCHours() < 22) return ''
  return new Date(ms - 27*hora).toISOString().slice(0, 10)
}

export const tipos = {
  video:'Video', memorial:'Memorial', short:'Short', altar:'Altar de vida',
  photobook:'Photobook', postal:'Postal', postales:'Postales', pin:'Pin Esperanza',
  memopet:'Memopet', afiche:'Afiche', cojin:'Cojín', cristal:'Cristal', portarretrato:'Cristal',
}

export const tipoDe = p => String(p.tipo || '').toLowerCase()
export const digital = p => ['video','memorial','short'].includes(tipoDe(p))
export const activo = p => ['EN_CURSO','ESPERA'].includes(p.estado)
export const enCola = p => p.estado === 'COLA' || activo(p)
export const revisar = p => ['ERROR','PENDIENTE','REVISION'].includes(p.estado)
export const buscar = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

// Un evento de recepción diurno no cuenta como actividad de la noche anterior.
export const enNoche = (p, noche) => !noche || nocheDe(p.actualizado_en) === noche ||
  (p.eventos || []).some(e => nocheDe(e.fecha) === noche)

export function estadoPieza(p) {
  switch (p.estado) {
    case 'COLA': return p.fase === 'PUBLICAR' ? 'Publicación en cola' : p.urgente ? 'En cola prioritaria' : 'En cola'
    case 'EN_CURSO': return p.fase === 'PUBLICAR' ? 'Publicando' : 'Generando'
    case 'ESPERA': return 'Esperando confirmación'
    case 'LISTO': return digital(p) ? 'Generado' : 'Diseño listo'
    case 'PUBLICADO': return 'Publicado'
    case 'PENDIENTE': return 'Pendiente'
    case 'ERROR': return p.fase === 'PUBLICAR' ? 'Falló la publicación' : 'Falló la generación'
    case 'REVISION': return 'Por revisar'
    default: return 'Consultar estado'
  }
}

// El identificador de la tarea no identifica al ítem de Producción.
export function rutaPrueba(p) {
  const tipo = tipoDe(p) === 'postal' ? 'postales' : tipoDe(p)
  if (!['altar','photobook','postales','pin','afiche','memopet'].includes(tipo) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p.item_id) || p.origen === 'compra') return null
  return '/studio?v=cola&pieza='+tipo+'&pedido='+p.item_id
}

export function destino(p) {
  // Sólo mostrar una publicación confirmada. Ni previews ni enlaces privados de subida.
  if (!digital(p) || p.estado !== 'PUBLICADO' || typeof p.enlace !== 'string') return null
  try {
    const u = new URL(p.enlace)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    if (/^(?:www\.|m\.)?youtube\.com$/.test(u.hostname) || u.hostname === 'youtu.be')
      return { sitio:'YouTube', href:u.href }
    if (/^(?:www\.)?instagram\.com$/.test(u.hostname)) return { sitio:'Instagram', href:u.href }
  } catch {}
  return null
}
