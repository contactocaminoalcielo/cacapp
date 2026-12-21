import { api, FalloCanal } from './proveedor.js'

export const canalYoutube = 'UC8p1lP83a1Z9VAUs2Bc4u2w'
const base = 'https://www.googleapis.com/youtube/v3/'
const alcance = 'https://www.googleapis.com/auth/youtube.force-ssl'
const identificador = id => typeof id === 'string' && /^[\w-]{1,256}$/.test(id)
const autor = comentario => comentario?.snippet?.authorChannelId?.value

async function acceso(c, env=process.env) {
  if (c.id!==canalYoutube || !c.activa) throw new FalloCanal('Canal de YouTube no habilitado.')
  const auth = await api('https://oauth2.googleapis.com/token',null,{method:'POST',
    formulario:new URLSearchParams({grant_type:'refresh_token',client_id:env.REDES_YOUTUBE_CLIENT_ID,
      client_secret:env.REDES_YOUTUBE_CLIENT_SECRET,refresh_token:env.REDES_YOUTUBE_REFRESH})})
  if (!auth.access_token || auth.scope!==alcance) throw new FalloCanal('Revise el permiso de YouTube.')
  const canal = await api(base+'channels?part=id&mine=true',auth.access_token)
  if (canal.nextPageToken || canal.items?.length!==1 || canal.items[0].id!==c.id) {
    throw new FalloCanal('La cuenta de YouTube no corresponde al canal de Camino al Cielo.')
  }
  return auth.access_token
}

async function hilos(token, filtro) {
  const params = new URLSearchParams({part:'snippet,replies',textFormat:'plainText',...filtro})
  const r = await api(base+'commentThreads?'+params,token)
  if (!Array.isArray(r.items)) throw new FalloCanal('No se pudo comprobar la lista de comentarios.')
  return r
}

function mensaje(c,h) {
  const s = h.snippet
  const comentario = s?.topLevelComment
  const v = comentario?.snippet
  const fecha = Date.parse(v?.publishedAt)
  if (s?.channelId!==c.id || !identificador(s.videoId) || !identificador(h.id) ||
      !identificador(comentario?.id) || v?.parentId || v?.channelId && v.channelId!==c.id ||
      v?.videoId && v.videoId!==s.videoId || v?.moderationStatus && v.moderationStatus!=='published' ||
      !Number.isFinite(fecha) || fecha<c.desde || fecha>Date.now()+60000 ||
      autor(comentario)===c.id || h.replies?.comments?.some(r=>autor(r)===c.id)) return null
  const texto = (v.textDisplay || '').replaceAll('\0','').trim()
  return {cuenta:c.clave,canal:'YOUTUBE',tipo:'COMENTARIO',externo:comentario.id,
    hilo_youtube:h.id,autor:autor(comentario) || null,fecha:new Date(fecha),texto,
    adjunto:!autor(comentario) || !texto || s.canReply!==true || s.totalReplyCount!==0}
}

// Solo comentarios principales publicados en videos y Shorts del canal autorizado.
// La API de hilos puede devolver apenas una parte de las respuestas.
export async function consultarYoutube(c,desde,guardar) {
  const token = await acceso(c)
  const vistos = new Set()
  let pageToken
  do {
    const filtro = {allThreadsRelatedToChannelId:c.id,order:'time',maxResults:'100',moderationStatus:'published'}
    if (pageToken) filtro.pageToken=pageToken
    const r = await hilos(token,filtro)
    let anteriores = r.items.length>0
    for (const h of r.items) {
      const fecha = Date.parse(h.snippet?.topLevelComment?.snippet?.publishedAt)
      if (!(fecha<desde)) anteriores=false
      const m = mensaje(c,h)
      if (m && +m.fecha>=desde) await guardar(m)
    }
    if (anteriores) break
    pageToken = r.nextPageToken
    if (pageToken && vistos.has(pageToken)) throw new FalloCanal('Paginación repetida en YouTube.')
    vistos.add(pageToken)
  } while (pageToken)
}

export async function enviarYoutube(c,m) {
  if (m.tipo!=='COMENTARIO' || !identificador(m.hilo_youtube) || !identificador(m.externo)) {
    throw new FalloCanal('Comentario de YouTube inválido.')
  }
  const token = await acceso(c)
  const r = await hilos(token,{id:m.hilo_youtube})
  const h = r.items[0]
  const actual = h && mensaje(c,h)
  if (!actual || r.items.length!==1 || actual.hilo_youtube!==m.hilo_youtube ||
      actual.externo!==m.externo || actual.texto!==m.texto || actual.autor!==m.autor ||
      +actual.fecha!==+new Date(m.fecha) || h.snippet.canReply!==true) {
    throw new FalloCanal('El comentario cambió, ya fue atendido o no admite respuestas. Revise en YouTube.', 'VERIFICAR')
  }
  if (actual.adjunto && !m.revisado_por) {
    throw new FalloCanal('Revise la conversación de YouTube antes de responder.', 'REVISION')
  }
  const n = h.snippet.totalReplyCount
  const respuestas = h.replies?.comments ?? []
  if (n!==respuestas.length || respuestas.some(r=>!autor(r)) || !actual.autor) {
    throw new FalloCanal('Compruebe y responda el hilo completo en YouTube Studio.', 'VERIFICAR')
  }
  const j = await api(base+'comments?part=snippet',token,{method:'POST',
    datos:{snippet:{parentId:m.externo,textOriginal:m.respuesta}}})
  if (!j.id || j.snippet?.parentId!==m.externo || autor(j)!==c.id) {
    throw new FalloCanal('Compruebe la respuesta en YouTube Studio.', 'VERIFICAR')
  }
  return j.id
}
