import { faltaCorte } from '../../orbit-backend/src/supervisor-digital.js'
import { reintento } from './supervisorDigital.mjs'
import { youtubeLink } from './shortsGestion.mjs'

export const types = { VIDEO: 'Película', SHORT: 'Short', MEMORIAL: 'Memorial' }
export const states = {
  error: 'Requiere atención', working: 'Generando', publishing: 'Publicando',
  review: 'En revisión', private: 'Sin permiso', queue: 'En espera',
  photos: 'Faltan fotos', automatic: 'Automática', manual: 'Manual', unknown: 'Sin confirmar',
}
const day = 86400000
const hour = 3600000
const priority = Object.keys(states)

// Bogotá (UTC−5). De 22:00 a 06:00 se muestra el turno abierto.
// Los límites son inclusivo al iniciar y exclusivo al cerrar.
export function night(now) {
  const start = Math.floor((now - 3 * hour) / day) * day + 3 * hour
  return { start, end: start + 8 * hour, live: now < start + 8 * hour }
}
export const during = (time, range) => time >= range.start && time < range.end
const ms = value => value ? Date.parse(value) || 0 : 0
const seconds = value => Number.isFinite(value) && value > 0 ? value : 0
const display = new Intl.DateTimeFormat('es-CO', { timeZone:'America/Bogota', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
export const when = value => value ? display.format(value) : ''
export function duration(n) {
  const s = Math.round(n)
  if (!s || s < 0) return ''
  if (s >= 3600) return Math.floor(s / 3600) + ' h ' + Math.floor(s % 3600 / 60) + ' min'
  return s >= 60 ? Math.floor(s / 60) + ' min ' + s % 60 + ' s' : s + ' s'
}
function safeLink(type, raw) {
  if (type !== 'MEMORIAL') return youtubeLink(raw)
  return /^https:\/\/(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[\w-]+\/?$/.test(raw) ? raw : null
}

function status(p, job, link, now) {
  const q = p.calidad
  const j = job?.state
  if (p.estado === 'PUBLICADO') {
    if (!link) return ['error', 'Publicación sin enlace válido. Verifica la plataforma antes de repetir.']
    if (p.origen === 'auto') return ['automatic', 'Aprobada por Calidad']
    if (p.origen === 'manual') return ['manual', 'Intervención del equipo']
    return ['unknown', 'Hay enlace sin evidencia del método de publicación.']
  }
  if (q === 'VERIFICAR' || (p.estado === 'PUBLICANDO' && p.fallo))
    return ['error', 'Carga sin confirmar. Verifica ' + (p.tipo === 'MEMORIAL' ? 'Instagram' : 'YouTube Studio') + ' antes de repetir.']
  if(j==='error'&&p.tipo==='VIDEO'&&/personaje 3D|rostro|parecido/.test(job.error||''))return ['error','Identidad 3D sin confirmar. Revisa raza y fotos del rostro antes de regenerar.']
  if (p.estado === 'ERROR' || ['error','datos','descarga','caducado'].includes(j))
    return ['error', ({ datos:'Revisa el nombre y las tres fotos.', descarga:'Falló la descarga de las fotos.', caducado:'Corte vencido. Requiere regeneración.' })[j] || 'Falló la generación. Revisa los originales y el pedido.']
  if (p.fallo) return ['error', 'Se interrumpió la publicación. Revisa el permiso y la conexión.']
  if (q === 'SUBIENDO' || p.estado === 'PUBLICANDO' || ['subiendo','procesando'].includes(j)) {
    const start = ms(p.actualizado || p.updated_at)
    if (start && now - start > 45 * 60000) return ['error', 'Carga sin confirmación por más de 45 min. Verifica la plataforma.']
    return ['publishing', 'Esperando confirmación de la plataforma.']
  }
  if (p.estado === 'GENERANDO' || ['generando','descargando'].includes(j))
    return ['working', j === 'descargando' ? 'Preparando fotos' : job?.progress > 0 ? job.progress + ' %' : 'En producción']
  if (!p.fotos) return ['photos', 'Esperando la selección de la familia.']
  if (p.duplicado) return ['error', 'Hay dos solicitudes para el mismo producto.']
  if (p.reserva || ['cola','en cola','pendiente'].includes(j))
    return ['queue', 'En cola nocturna' + (!p.permiso ? ' · Sin permiso de publicación' : '')]
  if (job?.template==='retrato-privado')return [p.permiso?'review':'private','Borrador fotográfico privado. Falta confirmar la identidad 3D.']
  if (q === 'REVISION') return ['review', p.detalle || 'Se requiere revisión humana.']
  if (job === null && !q) return ['unknown', 'No se pudo consultar el motor.']
  if (q === 'PRIVADO' || !p.permiso || !p.nuevo) {
    const reason = p.nuevo === false ? 'Pedido anterior a la activación.' :
      p.nuevo == null ? 'Falta verificar la activación.' : 'Sin autorización vigente para este canal.'
    return ['private', reason + (j === 'revisar' || ['GENERADO','APROBADO'].includes(p.estado) ? ' Corte privado.' : '')]
  }
  if (q === 'APROBADO' || j === 'aprobado') return ['review', 'Aprobado. Publicación pendiente.']
  if (j === 'revisar' || ['GENERADO','APROBADO'].includes(p.estado)) return ['review', 'Corte listo para control de calidad.']
  return ['queue', p.proceso ? 'Pendiente de producción.' : 'Pendiente de ingreso a producción.']
}

function piece(p, job, now) {
  const link = p.estado === 'PUBLICADO' ? safeLink(p.tipo, p.enlace) : null
  const [state, note] = status(p, job, link, now)
  const published = p.estado === 'PUBLICADO' ? ms(p.publicado_en) : 0
  // Los dos motores escriben segundos Unix. El vencimiento del corte temporal
  // de Cine es exactamente siete días después del resultado (cine-archivo.js).
  const time = p.terminado || (job?.state === 'revisar' ? job.at : 0)
  const end = p.tipo === 'VIDEO' && job?.state === 'revisar' && job.expires ? job.expires - 7 * day : 0
  const generated = ms(p.generado_en) || Math.round(seconds(time) * 1000) || end
  const control = ms(p.actualizado)
  const updated = ms(p.updated_at)
  const problem = state === 'error' ? Math.max(updated, control, Math.round(seconds(job?.at) * 1000)) : 0
  const render = seconds(p.segundos) || seconds(job?.renderSeconds)
  const upload = seconds(p.subida)
  const range=night(now)
  const sinCorte=faltaCorte(p,job,range.live?range.start-day:range.start)
  return { ...p, state, note, link, published, generated, render, upload, problem, sinCorte,
    retry:state==='error'?reintento(p,job):null,
    changed: Math.max(published, generated, updated, control, problem), priority: priority.indexOf(state) }
}
export function buildBoard({ now, items, VIDEO, SHORT }) {
  const jobs = {}
  for (const [key, list] of Object.entries({ VIDEO, SHORT })) {
    jobs[key] = list ? new Map(list.map(job => [job.service, job])) : null
  }
  const range = night(now)
  const rows = items.map(p => piece(p, p.tipo === 'MEMORIAL' ? undefined :
    jobs[p.tipo] ? jobs[p.tipo].get(p.servicio) : null, now))
  const metrics = { generated:0, automatic:0, manual:0, error:0 }
  for (const r of rows) {
    if (during(r.generated,range)) metrics.generated++
    if (during(r.published,range) && ['automatic','manual'].includes(r.state)) metrics[r.state]++
    if (during(r.problem,range)) metrics.error++
    r.night = [r.published,r.generated,r.problem,ms(r.actualizado)].some(t => during(t,range)) ||
      (range.live && ['working','publishing'].includes(r.state))
  }
  return { now, rows, range, metrics }
}

const clean = str => str.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
export function selectBoard(board, { scope, type, state, query, cierre }) {
  const groups = new Map()
  const term = clean(query.trim())
  const counts = { all:0 }
  for (const p of board.rows) {
    if(scope==='faltantes'&&!p.sinCorte)continue
    if(scope==='nuevos'&&(!p.sinCorte||p.nuevo!==true))continue
    if(scope==='anteriores'&&(!p.sinCorte||p.nuevo!==false))continue
    if(scope==='pendientes'&&(p.enviado || p.state!=='error'))continue
    if(scope==='cierre'){
      if(!cierre?.fin)continue
      const range={start:cierre.fin-8*hour,end:cierre.fin}
      const t=cierre.filtro==='published'?p.published:cierre.filtro==='error'?p.problem:p.generated
      if(!during(t,range))continue
    }
    if (scope === 'night' && !p.night) continue
    if (scope === 'week' && p.changed < board.now - 7 * day) continue
    if (scope === 'active' && p.enviado) continue
    if (type && type !== p.tipo) continue
    if (term && !clean((p.mascota || '') + ' ' + p.servicio).includes(term)) continue
    counts.all++
    counts[p.state] = (counts[p.state] || 0) + 1
    if (state && state !== p.state) continue
    const group = groups.get(p.servicio) || { id:p.servicio, name:p.mascota, pieces:{}, priority:99, last:0, sent:p.enviado }
    group.pieces[p.tipo] = p
    group.priority = Math.min(group.priority, p.priority)
    group.last = Math.max(group.last, p.changed || ms(p.alta))
    groups.set(group.id, group)
  }
  const pets = [...groups.values()].sort((a,b) => a.priority - b.priority || b.last - a.last || a.id.localeCompare(b.id))
  return { pets, counts }
}
