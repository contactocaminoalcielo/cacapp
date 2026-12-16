import {read,write,fail} from './cine-cola.js'
import {despacharEstudio} from './registro-video.js'

export const model='claude-haiku-4-5-20251001'
export const eligible=(row,start)=>Number.isFinite(Date.parse(start)) && Date.parse(row.createdAt)>=Date.parse(start)
export const releasePath=(dir,id)=>dir+'/entrega-'+id+'.json'

// Se reserva USD 1 por intento, sin reintentos ni recargas, incluso ante un error de red.
// Solo se permiten métricas agregadas. Nunca se incluyen identificadores ni texto libre.
export function pilot(dir,send,available=async()=>true){
  const file=dir+'/piloto-claude.json'
  const ledger=async()=>await read(file)??[]
  let busy=false
  async function review(cut,result){
    if(busy||!send||!result?.quality||result.state!=='revisar')return
    busy=true
    try{
      const entries=await ledger()
      if(entries.length>=10||entries.some(e=>e.cut===cut)||!await available())return
      const q=result.quality
      const metrics={seconds:result.seconds,shots:q.shots,samples:q.samples,maxDifference:q.maxDifference,rmsDb:q.rmsDb,warnings:result.warnings?.length||0}
      if(!Object.values(metrics).every(Number.isFinite))return
      const body={model,max_tokens:210,messages:[{role:'user',content:'Evalúa en español estas métricas de un video conmemorativo. Se esperan 2 muestras por segundo y mínimo 60 segundos. rmsDb es nivel medio, maxDifference es diferencia de miniatura con video. Indica en 2 frases qué debe revisar el editor. No afirmes haber visto imágenes ni escuchado audio. Nunca autorices publicación. '+JSON.stringify(metrics)}]}
      if(Buffer.byteLength(JSON.stringify(body))>1500)return
      const entry={cut,at:Date.now(),state:'reservado'}
      entries.push(entry)
      await write(file,entries)
      try{
        const response=await send(body)
        const text=response.content?.find(c=>c.type==='text')?.text
        if(!text||response.model!==model)throw Error()
        entry.state='revisado'
        entry.note=text.slice(0,1200)
        entry.input=response.usage.input_tokens
        entry.output=response.usage.output_tokens
        entry.usd=(entry.input+5*entry.output)/1000000
      }catch{entry.state='sin confirmar'}
      await write(file,entries)
    }finally{busy=false}
  }
  return {review,ledger}
}

export async function switches(pool){
  const {rows}=await pool.query("SELECT clave,valor FROM public.config_operativa WHERE modulo='DIGITALES' AND clave IN ('envio_automatico_activo','envio_estudio_activo')")
  return rows.find(r=>r.clave==='envio_automatico_activo')?.valor===false &&
    rows.find(r=>r.clave==='envio_estudio_activo')?.valor===true
}

export async function dispatch({pool,dir,start,prepare,send,youtube,dryRun=false}){
  if(!Number.isFinite(Date.parse(start))||!await switches(pool))return {activo:false}
  async function check(id){
    const grant=await read(releasePath(dir,id))
    if(!grant?.evidence||!eligible(grant,start)||grant.at<Date.parse(start)||!grant.actor||!grant.channel)
      fail('Falta autorización para esta entrega.')
    const {rows}=await pool.query('SELECT created_at FROM public.servicios WHERE id=$1',[id])
    if(!eligible({createdAt:rows[0]?.created_at?.toISOString()},start))fail('Pedido anterior a la activación.')
    return grant
  }
  return despacharEstudio(pool,async args=>{
    const grant=await check(args.servicioId)
    const prep=await prepare(args)
    if(prep.ok&&!prep.enlaces.some(x=>x.tipo==='VIDEO'&&x.url===grant.url))fail('Enlace distinto del autorizado.')
    return prep
  },async args=>{
    const grant=await check(args.servicioId)
    if(grant.url!==args.videoEsperado||grant.actor!==args.personalId||!await switches(pool))fail('Revisar entrega.')
    await youtube.verify(grant.channel,grant.url)
    return send(args)
  },{dryRun,limite:5})
}
