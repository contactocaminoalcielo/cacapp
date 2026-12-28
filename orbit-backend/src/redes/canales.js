import { createHmac, timingSafeEqual } from 'node:crypto'
import { api, FalloCanal } from './proveedor.js'
import { canalYoutube, enviarYoutube } from './youtube.js'
export { FalloCanal }

// Activos verificados en el portafolio de Camino al Cielo. Los identificadores
// de Business Suite de Instagram son distintos de los que usa Graph.
export const paginas = [
  { clave:'BOGOTA', pagina:'338994729587151', ig:'17841408420943506',
    nombre:'Camino Al Cielo Funeraria para Mascotas Bogotá', usuario:'@caminoalcielofuneraria' },
  { clave:'MEMORIALES', pagina:'167724883084044', ig:'17841455550775023',
    nombre:'Solutions Engineering Team', usuario:'@memorialcaminoalcielo' },
]
export const sedes = { BOGOTA:'Funeraria · Bogotá', TENJO:'Planta de cremación · Tenjo' }
const graph = 'https://graph.facebook.com/v25.0/'
const google = 'https://mybusiness.googleapis.com/v4/'
const estrellas = { ONE:1,TWO:2,THREE:3,FOUR:4,FIVE:5 }
const numero = s => /^\d{5,30}$/.test(s || '')
const externo = s => typeof s === 'string' && /^[\w-]{1,512}$/.test(s)
const lista = a => Array.isArray(a) ? a : []
function fecha(v) {
  const t = Number(v)
  const ms = t < 1e12 ? t * 1000 : t
  return ms > 0 && ms <= Date.now() + 60000 ? new Date(ms) : null
}

export function cuentas(env = process.env) {
  const config = []
  function agregar(clave, canal, nombre, datos, faltan) {
    const corte = env['REDES_'+clave+'_DESDE']
    const desde = /^\d{4}-\d\d-\d\dT.+Z$/.test(corte) ? Date.parse(corte) : NaN
    if (!Number.isFinite(desde)) faltan.push('fecha de inicio')
    const activa = !faltan.length && desde <= Date.now()
    config.push({clave, canal, nombre, ...datos, desde, faltan, activa,
      enviar: activa && env['REDES_'+clave+'_ENVIAR'] === '1'})
  }
  for (const p of paginas) {
    const token = env['REDES_PAGINA_'+p.clave]
    const falta = []
    if (!token) falta.push('token de página')
    if (!env.REDES_META_SECRET || !env.REDES_META_VERIFY) falta.push('webhook de Meta')
    agregar('FB_'+p.clave,'FACEBOOK',p.nombre,{id:p.pagina,pagina:p.pagina,token},[...falta])
    agregar('IG_'+p.clave,'INSTAGRAM',p.usuario,{id:p.ig,pagina:p.pagina,token},[...falta])
  }
  for (const [s,nombre] of Object.entries(sedes)) {
    const id = env['REDES_GOOGLE_'+s]
    const falta = []
    if (!/^accounts\/\d+\/locations\/\d+$/.test(id || '')) falta.push('identificador de sede')
    if (!env.REDES_GOOGLE_CLIENT_ID || !env.REDES_GOOGLE_CLIENT_SECRET || !env.REDES_GOOGLE_REFRESH) falta.push('acceso OAuth de Google')
    if (s === 'TENJO' && id && id === env.REDES_GOOGLE_BOGOTA) falta.push('sede duplicada')
    agregar('GOOGLE_'+s,'GOOGLE',nombre,{id},falta)
  }
  const faltaYT = []
  if (!env.REDES_YOUTUBE_CLIENT_ID || !env.REDES_YOUTUBE_CLIENT_SECRET || !env.REDES_YOUTUBE_REFRESH) {
    faltaYT.push('acceso OAuth de YouTube')
  }
  agregar('YOUTUBE','YOUTUBE','Funeraria para mascotas Camino Al Cielo',{id:canalYoutube},faltaYT)
  return config
}

export function firmaValida(raw, header, secreto) {
  if (!Buffer.isBuffer(raw) || !secreto || !/^sha256=[a-f0-9]{64}$/.test(header || '')) return false
  const firma = createHmac('sha256', secreto).update(raw).digest()
  return timingSafeEqual(firma,Buffer.from(header.slice(7),'hex'))
}

export function eventosMeta(body, config) {
  const canal = {page:'FACEBOOK',instagram:'INSTAGRAM'}[body?.object]
  const eventos = []
  const propios = new Set(config.filter(c=>c.pagina).map(c=>c.id))
  for (const e of lista(body?.entry)) {
    const c = config.find(a=>a.activa && a.canal===canal && a.id===String(e?.id))
    if (!c) continue
    function agregar(tipo, id, autor, texto, ts, adjunto) {
      const cuando = fecha(ts)
      if (!cuando || +cuando < c.desde || !id || typeof id !== 'string' || id.length > 1024 ||
          propios.has(String(autor)) || (tipo==='DM' && !numero(autor))) return
      const contenido = typeof texto === 'string' ? texto.replaceAll('\0','').trim() : ''
      eventos.push({cuenta:c.clave,canal,tipo,externo:id,autor:autor ? String(autor):null,
        texto:contenido.slice(0,6000),fecha:cuando,adjunto:!!adjunto || !contenido || !autor || contenido.length>6000})
    }
    for (const item of lista(e.messaging)) {
      const m = item?.message
      if (!m || m.is_echo || m.is_self || String(item.recipient?.id)!==c.id) continue
      if (m.is_deleted) {
        const autor = String(item.sender?.id || '')
        const cuando = fecha(item.timestamp || e.time)
        if (canal==='INSTAGRAM' && m.is_deleted===true && numero(autor) && !propios.has(autor) &&
            cuando && +cuando>=c.desde && typeof m.mid==='string' && m.mid.length>0 && m.mid.length<=1024) {
          eventos.push({cuenta:c.clave,canal,tipo:'DM',externo:m.mid,autor,fecha:cuando,anulado:true})
        }
        continue
      }
      agregar('DM',m.mid,item.sender?.id,m.text,item.timestamp,m.attachments?.length || m.is_unsupported)
    }
    for (const cambio of lista(e.changes)) {
      const v = cambio?.value
      if (!v) continue
      if (canal==='FACEBOOK' && cambio.field==='feed' && v.item==='comment' && v.verb==='add' && externo(v.comment_id)) {
        agregar('COMENTARIO',v.comment_id,v.from?.id || v.sender_id,v.message,v.created_time || e.time,v.photo || v.video)
      }
      if (canal==='INSTAGRAM' && cambio.field==='comments' && externo(v.id)) {
        agregar('COMENTARIO',v.id,v.from?.id,v.text,e.time)
      }
    }
  }
  return eventos
}

export async function accesoGoogle(env=process.env) {
  const j = await api('https://oauth2.googleapis.com/token',null,{method:'POST',
    formulario:new URLSearchParams({grant_type:'refresh_token',client_id:env.REDES_GOOGLE_CLIENT_ID,
      client_secret:env.REDES_GOOGLE_CLIENT_SECRET,refresh_token:env.REDES_GOOGLE_REFRESH})})
  if (!j.access_token) throw new FalloCanal('Google no autorizó el acceso.')
  return j.access_token
}

export async function consultarGoogle(c, desde, guardar) {
  const token = await accesoGoogle()
  let pageToken = ''
  do {
    const params = new URLSearchParams({orderBy:'updateTime desc',pageSize:'50'})
    if (pageToken) params.set('pageToken',pageToken)
    const j = await api(google+c.id+'/reviews?'+params,token)
    for (const r of lista(j.reviews)) {
      if (Date.parse(r.updateTime) < desde) return
      const id = r.reviewId
      const fecha = Date.parse(r.createTime)
      if (!externo(id) || r.reviewReply || !estrellas[r.starRating] || !Number.isFinite(fecha) ||
          fecha < c.desde || fecha > Date.now()+60000) continue
      await guardar({cuenta:c.clave, canal:'GOOGLE',tipo:'RESENA',externo:id,
        texto:r.comment || '', estrellas:estrellas[r.starRating],fecha:new Date(fecha)})
    }
    pageToken = j.nextPageToken
  } while (pageToken)
}

export async function comprobarMeta(c) {
  const yo = await api(graph+'me?fields=id,instagram_business_account',c.token)
  if (yo.id!==c.pagina || (c.canal==='INSTAGRAM' && yo.instagram_business_account?.id!==c.id)) {
    throw new FalloCanal('El token no corresponde a la cuenta configurada.')
  }
}

// El aviso feed puede omitir el texto. La identidad proviene del aviso firmado
// de la página. Graph a veces omite "from" incluso para comentarios visibles.
export async function leerComentarioFacebook(c,m) {
  const revisar=()=>new FalloCanal('Compruebe el comentario original en Facebook.', 'REVISION')
  if (!c?.activa || c.canal!=='FACEBOOK' || c.clave!==m.cuenta || m.canal!=='FACEBOOK' ||
      m.tipo!=='COMENTARIO' || !numero(m.autor) || !/^\d{1,30}(?:_\d{1,30})?$/.test(m.externo) ||
      paginas.some(p=>p.pagina===m.autor || p.ig===m.autor)) throw revisar()
  const campos='id,from{id},message,comment_count,can_comment,created_time,is_hidden,attachment,parent{id}'
  const r=await api(graph+m.externo+'?fields='+campos,c.token)
  const texto=typeof r.message==='string' ? r.message.trim() : ''
  if (r.id!==m.externo || (r.from && r.from.id!==m.autor) || r.parent || r.attachment ||
      r.is_hidden!==false || r.can_comment!==true || r.comment_count!==0 ||
      Date.parse(r.created_time)!==+new Date(m.fecha) || !texto || texto.length>6000 ||
      texto.includes('\0')) throw revisar()
  return texto
}

// El aviso de Instagram usa la hora del evento, no la del comentario.
// Antes de escribir comprobamos propietario, autor, texto y el hilo actual.
export async function comprobarComentarioInstagram(c,m) {
  const revisar=()=>new FalloCanal('Compruebe el comentario y sus respuestas en Instagram.', 'REVISION')
  if (!c?.activa || c.canal!=='INSTAGRAM' || m.canal!==c.canal || m.cuenta!==c.clave ||
      m.tipo!=='COMENTARIO' || !numero(m.externo) || !numero(m.autor) || m.adjunto ||
      paginas.some(p=>p.ig===m.autor || p.pagina===m.autor)) throw revisar()
  const campos='id,text,from{id},timestamp,hidden,parent_id,media{id,owner},replies.limit(5){id,from{id}}'
  const url=graph+m.externo
  const j=await api(url+'?fields='+campos,c.token).catch(()=>null)
  if (j?.id!==m.externo || j.hidden!==false || j.from?.id!==m.autor || j.parent_id ||
      !j.media?.id || j.media?.owner?.id!==c.id || typeof j.text!=='string' || j.text.trim()!==m.texto ||
      !Number.isFinite(Date.parse(j.timestamp)) || Date.parse(j.timestamp)<c.desde ||
      j.replies?.data?.length || j.replies?.paging?.next) throw revisar()
  const hilo=await api(url+'/replies?fields=id,from{id}&limit=2',c.token).catch(()=>null)
  if (!Array.isArray(hilo?.data) || hilo.data.length || hilo.paging?.next) throw revisar()
}

export function vencido(m) {
  return m.tipo==='DM' && !(Date.now() < new Date(m.fecha).getTime()+86400000)
}

export async function enviar(c, m, sigueVigente) {
  if (!c?.enviar || m.canal!==c.canal || m.cuenta!==c.clave || +new Date(m.fecha)<c.desde) {
    throw new FalloCanal('Cuenta pausada o mensaje anterior al inicio.')
  }
  if (c.canal==='YOUTUBE') return enviarYoutube(c,m)
  if (c.canal==='GOOGLE') {
    if (!externo(m.externo)) throw new FalloCanal('Reseña inválida.')
    const token = await accesoGoogle()
    const url = google+c.id+'/reviews/'+m.externo
    const r = await api(url,token)
    if (r.reviewReply || r.reviewId!==m.externo || (r.comment || '')!==m.texto || estrellas[r.starRating]!==m.estrellas) {
      throw new FalloCanal('La reseña cambió o ya tiene respuesta. Revise en Google.', 'VERIFICAR')
    }
    const j = await api(url+'/reply',token,{method:'PUT',datos:{comment:m.respuesta}})
    if (j.comment!==m.respuesta) throw new FalloCanal('Revise la respuesta en Google.', 'VERIFICAR')
    return m.externo
  }
  await comprobarMeta(c)
  let ruta, datos
  if (m.tipo==='DM') {
    if (vencido(m) || !numero(m.autor)) throw new FalloCanal('Mensaje privado sin ventana de respuesta.')
    // La consulta de la página puede tardar. Comprobar de nuevo antes del POST.
    if (sigueVigente && !await sigueVigente()) {
      throw new FalloCanal('El mensaje ya no está disponible.', 'REVISION')
    }
    ruta = c.pagina+'/messages'
    datos = {recipient:{id:m.autor},message:{text:m.respuesta},messaging_type:'RESPONSE'}
  } else {
    if (!externo(m.externo)) throw new FalloCanal('Comentario inválido.')
    if (c.canal==='INSTAGRAM' && !m.revisado_por) await comprobarComentarioInstagram(c,m)
    // Verificar de nuevo antes del POST. Un error de lectura no justifica enviar.
    if (c.canal==='FACEBOOK' && !m.revisado_por) {
      const texto=await leerComentarioFacebook(c,m).catch(()=>null)
      if (!texto || m.adjunto || texto!==m.texto) {
        throw new FalloCanal('Revise si el comentario de Facebook cambió o ya tiene respuesta.', 'REVISION')
      }
    }
    ruta = m.externo+(c.canal==='INSTAGRAM' ? '/replies' : '/comments')
    datos = {message:m.respuesta}
  }
  const j = await api(graph+ruta,c.token,{method:'POST',datos})
  const id = m.tipo==='DM' ? j.message_id : j.id
  if (!id) throw new FalloCanal('Compruebe si Meta publicó la respuesta.', 'VERIFICAR')
  return id
}
