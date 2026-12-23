const estados={OK:'Conectado',AUTORIZAR:'Renovar acceso',CUENTA:'Revisar cuenta',VERIFICAR:'Sin confirmar',INACTIVO:'En pausa'}

export function estadoCanal(canal,now){
  if(!canal || !Number.isFinite(canal.at) || !Number.isFinite(canal.hasta) ||
    canal.at>now+60000 || canal.hasta<now-180000 || canal.hasta<canal.at)
    return {ok:false,label:'Sin lectura reciente'}
  return {ok:canal.codigo==='OK',label:estados[canal.codigo]||'Sin confirmar'}
}

// Mientras se espera la autorización solo se consulta el último estado en Orbit.
// La llamada a Google sigue a cargo del agente del servidor.
export function proximaLectura(data){
  const yt=data?.canales?.YOUTUBE
  return yt?.codigo==='AUTORIZAR'&&yt.hasta>=data.now?15000:90000
}

export function totalTurno(cierre) {
  const filas=['VIDEO','SHORT','MEMORIAL'].map(t=>cierre?.grupos?.[t])
  if(!Number.isFinite(cierre?.fin)||filas.some(x=>!x))return null
  const sum=k=>filas.reduce((v,x)=>v+(x[k]||0),0)
  const listos=sum('generados'),fallos=sum('fallidos')
  return {generados:listos,intentos:listos+fallos,fallos,publicados:sum('automaticos')+sum('manuales'),
    revision:sum('revision'),privados:sum('privados')}
}

// No duplicar una carga incierta ni reiniciar un pedido que ya se entregó.
export function reintento(p,j){
  if(p.enviado||p.duplicado||!p.fotos||!p.proceso||p.enlace||
     ['VERIFICAR','SUBIENDO','PUBLICADO','APROBADO'].includes(p.calidad)||
     ![null,undefined,'PENDIENTE','ERROR'].includes(p.estado))return null
  if(p.tipo==='MEMORIAL')return p.estado==='ERROR'?{path:'generar'}:null
  if(!j||j.service!==p.servicio||!/^[a-f0-9]{64}$/.test(j.id)||j.digest)return null
  if(p.tipo==='VIDEO'&&['error','caducado'].includes(j.state))
    return {path:'cine/'+j.id+'/generar',body:{choice:j.choice==='lectura'?'lectura':'normal',fallido:true,cut:j.cut||null}}
  if(p.tipo==='SHORT'&&['descarga','error','caducado'].includes(j.state))
    return {path:'shorts/'+j.id+'/generar'}
  return null
}
