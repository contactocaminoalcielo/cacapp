export function youtubeLink(value){
  try{
    const u=new URL(value)
    if(!['https:','http:'].includes(u.protocol))return ''
    const host=u.hostname.replace(/^(www|m)\./,'')
    const id=host==='youtu.be'?u.pathname.slice(1):host==='youtube.com'?
      (u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]):''
    return /^[\w-]{11}$/.test(id||'')?'https://www.youtube.com/watch?v='+id:''
  }catch{return ''}
}

export const labels={ready:'Listos para enviar',review:'Por revisar',waiting:'Faltan productos',
  progress:'En proceso',complete:'Productos completos',issue:'Requieren atención',sent:'Enviados'}
const pieces={MEMORIAL:'Memorial',VIDEO:'Vídeo',SHORT:'Short'}
const stages={'en cola':'En cola',generando:'Generando',subiendo:'Subiendo a YouTube',procesando:'Procesando en YouTube'}

export function videoRows(services,jobs,board){
  const pending=new Map(jobs.map(j=>[j.service||j.id,j]))
  const list=[]
  for(const s of services){
    const job=pending.get(s.servicio_id)
    const active=s.piezas.filter(p=>p.estado!=='DESCARTADO')
    const video=active.find(p=>p.tipo==='VIDEO')
    if(!job&&!video&&!s.esperadas.includes('VIDEO'))continue
    pending.delete(s.servicio_id)
    list.push({s,job,video,active})
  }
  for(const job of pending.values())list.push({job,active:[]})
  return list.map(({s,job,video,active})=>{
    const id=s?.servicio_id||job.service||job.id
    const sent=s?.envios.find(e=>(e.estado||'ENVIADO')==='ENVIADO')
    const published=video?.estado==='PUBLICADO'
    const url=published?youtubeLink(video.url_publica):''
    const required=new Set([...(s?.esperadas||[]),...active.map(p=>p.tipo),'VIDEO'])
    const missing=[...required].filter(t=>!active.some(p=>p.tipo===t&&p.estado==='PUBLICADO'&&p.url_publica))
    const state=board?.deliveries?.[id]
    const row={id,job:published||sent?null:job,url,order:!!s,name:s?.mascota||job?.name||'Sin nombre',
      date:sent?.enviado_en||s?.fecha_imagenes||job?.received,owner:s?.propietario,plan:s?.plan_codigo}
    const tag=(group,status,note)=>({...row,group,status,note})
    if(sent)return tag('sent','Enviado',sent.canal||'Entrega registrada')
    if(state==='ENVIANDO')return tag('progress','Enviando','Confirmación pendiente')
    if(state==='REVISAR'||s?.envios[0]?.estado==='ERROR')return tag('issue','Revisar entrega','Verificar antes de reenviar')
    if(published&&!url)return tag('issue','Revisar enlace','Falta un enlace válido de YouTube')
    if(job&&!published){
      if(job.state==='caducado')return tag('review','Corte vencido','Regenerar desde las fotos de Orbit')
      if(job.error||job.state==='error'||job.state==='verificar en YouTube Studio')
        return tag('issue','Revisar producción',job.error||job.state)
      if(stages[job.state])return tag('progress',stages[job.state],job.state==='generando'?job.progress+' %':'En producción')
      return tag('review',job.state==='aprobado'?'Aprobado en privado':job.privateOnly?'Revisión privada':'Por revisar',
        !job.eligible?'Histórico · sin envío automático':job.privateOnly?'Sin permiso de publicación automática':'Pendiente de publicación')
    }
    if(!published)return tag(video?.estado==='ERROR'?'issue':'progress',video?.estado==='ERROR'?'Error de vídeo':'Sin publicar','Pendiente de vídeo')
    if(missing.length)return tag('waiting','Publicado', 'Falta · '+missing.map(t=>pieces[t]||t).join(', '))
    if(state==='LISTO'&&board.automatic)return tag('ready','Listo para enviar','En cola automática')
    if(state==='ESPERA')return tag('waiting','Publicado','Esperando validación de productos')
    return tag('complete','Productos completos',state==='PAUSA'?'Envío en pausa':board?'Validar entrega en el pedido':'Sin verificar entrega')
  }).sort((a,b)=>Object.keys(labels).indexOf(a.group)-Object.keys(labels).indexOf(b.group)||
      String(b.date||'').localeCompare(String(a.date||'')))
}
