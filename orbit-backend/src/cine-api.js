import {library} from './cine-archivo.js'
import {eligible,releasePath,switches} from './cine-operacion.js'
import express from 'express'
import fs from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {queue,revision,write,read,fail} from './cine-cola.js'
import {registrarVideoEstudio,consultaSeleccion,huellaSeleccion} from './registro-video.js'
import {redirect} from './cine-google.js'

async function digest(file){
  const sum=createHash('sha256')
  for await(const data of createReadStream(file))sum.update(data)
  return sum.digest('hex')
}
// Lectura sin subir, descargar ni enviar. La entrega vuelve a validar en el despachador.
export async function deliveryBoard({pool,privateDir,start,prepare,enabled}){
  const automatic=!!(enabled && await switches(pool))
  const {rows}=await pool.query(`SELECT e.servicio_id,e.item_id,e.estado,e.aprobado_por,e.video_url,e.revision,s.created_at
    FROM public.estudio_entregas e JOIN public.servicios s ON s.id=e.servicio_id
    WHERE e.estado <> 'ENVIADO' AND s.estado <> 'CANCELADO'
    AND NOT EXISTS (SELECT 1 FROM public.digitales_envios d WHERE d.servicio_id=s.id AND coalesce(d.estado,'ENVIADO')='ENVIADO')`)
  const deliveries={}
  for(const row of rows){
    const id=row.servicio_id
    deliveries[id]='REVISAR'
    if(row.estado==='ENVIANDO'){deliveries[id]='ENVIANDO';continue}
    if(row.estado!=='ESPERA')continue
    if(!automatic){deliveries[id]='PAUSA';continue}
    try{
      const grant=await read(releasePath(privateDir,id))
      if(!grant?.evidence||!grant.channel||!grant.actor||grant.actor!==row.aprobado_por||
         grant.url!==row.video_url||!eligible(grant,start)||!(grant.at>=Date.parse(start))||
         !eligible({createdAt:row.created_at?.toISOString()},start))continue
      const current=await pool.query(consultaSeleccion,[id])
      const selection=current.rows[0]?.pedido
      if(current.rows.length!==1||selection?.item!==row.item_id||huellaSeleccion(selection)!==row.revision)continue
      const prep=await prepare({servicioId:id})
      if(prep.ok&&prep.enlaces.some(x=>x.tipo==='VIDEO'&&x.url===grant.url))deliveries[id]='LISTO'
      else if(prep.status===422&&prep.error?.startsWith('Faltan piezas por publicar'))deliveries[id]='ESPERA'
    }catch{ /* Ante datos incompletos la fila queda en revisión. */ }
  }
  return {automatic,deliveries}
}


export function cineApi({pool,prepare,connections,start,pilot,requireAuth,requireRol,google,root,privateDir,enabled=false,fileUrl}){
  const app=express()
  app.disable('x-powered-by')
  const jobs=queue({pool,root,privateDir,start,pilot})
  const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next)
  app.use((_req,res,next)=>{res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});next()})
  app.get('/google/callback',route(async(req,res)=>{
    await google.finish(req.query)
    res.type('text').send('Canal conectado. Cierra esta pestaña y vuelve a Videos en Digitales.')
  }))
  app.use(requireAuth,requireRol('COORDINADOR','ADMIN','PRODUCTOR'),express.json({limit:'32kb'}))
  app.get('/proveedores',requireRol('ADMIN'),route(async(_req,res)=>{
    const entries=pilot?await pilot.ledger():[]
    res.json({...await connections.info(),pilot:pilot?{attempts:entries.length,usd:entries.reduce((v,e)=>v+(e.usd||0),0)}:null})
  }))
  app.post('/proveedores',requireRol('ADMIN'),route(async(req,res)=>{
    res.json(await jobs.serial('proveedores',()=>connections.update(req.body,req.personal.id)))
  }))
  app.get('/equipo',requireRol('ADMIN'),route(async(_req,res)=>{
    res.json({...await jobs.settings(),variants:await library(root)})
  }))
  app.post('/equipo',requireRol('ADMIN'),route(async(req,res)=>{
    res.json(await jobs.configure(req.body,req.personal.id))
  }))
  app.get('/entregas',route(async(req,res)=>{
    res.json(await deliveryBoard({pool,privateDir,start,prepare,enabled}))
  }))
  app.get('/bandeja',route(async(req,res)=>{
    res.json({...await jobs.list(),account:await google.info(),admin:req.personal.rol==='ADMIN',enabled,redirect})
  }))
  app.post('/google',requireRol('ADMIN'),route(async(req,res)=>{
    res.json({url:google.begin(req.body,req.personal.id)})
  }))
  app.post('/desconectar',requireRol('ADMIN'),route(async(_req,res)=>{
    await google.disconnect()
    res.json({ok:true})
  }))
  app.post('/:id/generar',route(async(req,res)=>{
    const p=await jobs.active(req.params.id)
    await jobs.create(p,req.body?.choice,req.personal.id)
    res.json({ok:true})
  }))
  app.get('/:id/video/:cut',route(async(req,res)=>{
    const {id,cut}=req.params
    await jobs.active(id)
    const {job,result,folder}=await jobs.load(id)
    if(job?.mediaReleased||job?.cut!==cut||result?.state!=='revisar')fail('El video no está disponible.')
    res.type('video/mp4').sendFile(folder+'/video.mp4',{cacheControl:false})
  }))
  app.post('/:id/aprobar',route(async(req,res)=>{
    const {id}=req.params,b=req.body||{}
    await jobs.serial(id,async()=>{
      const p=await jobs.active(id)
      const {job,result,folder}=await jobs.load(id)
      if(!job||job.mediaReleased||('breed' in job&&(p.raza||null)!==job.breed)||result?.state!=='revisar'||!result.quality||job.upload||b.cut!==job.cut||
         !result.digest||result.digest!==b.digest||b.checked!==true||b.publish!==true&&job.approval)
        fail('Verifica el corte actual, los textos y el sonido antes de aprobar.')
      const file=folder+'/video.mp4'
      if(await digest(file)!==b.digest)fail('El archivo cambió. Vuelve a generarlo.')
      const actor=req.personal.id
      if(b.publish===true){
        if(!enabled||!eligible(p,start)||!await switches(pool)||result.privateOnly!==false||b.permission!==true||b.onlyPet!==true||
           typeof b.kids!=='boolean'||!b.channel||!b.evidence?.trim()||b.evidence.length>160)
          fail('Faltan permisos de difusión, audiencia o autorización para publicar.',403)
        if(!['revisar'].includes(result.state))fail('Revisar corte.')
        const auth=await google.authorize(b.channel)
        await jobs.active(id)
        job.upload={state:'subiendo',channel:b.channel,actor,at:Date.now(),evidence:b.evidence,kids:b.kids}
        job.approval??={actor,at:Date.now(),hash:b.digest}
        const save=()=>write(jobs.dataFile(id),job)
        await save()
        // Persistir la intención antes de cualquier carga. Una respuesta incierta nunca relanza el PUT.
        const upload=async()=>{
          try{
            const url=await google.publish(auth,file,p.name,b.channel,b.kids,async video=>{
              Object.assign(job.upload,{video,state:'procesando'});await save()
            })
            await jobs.active(id)
            await write(releasePath(privateDir,p.service),{evidence:b.evidence.trim(),url,channel:b.channel,actor,at:Date.now(),createdAt:p.createdAt})
            const saved=await registrarVideoEstudio(pool,actor,{service:p.service,item:p.item,url,revision:revision(p),
              approved:true,deliver:true,privacy:'unlisted'})
            if(!saved.body?.ok)fail('Verifica el registro en Orbit.')
            Object.assign(job.upload,{state:'publicado',url})
          }catch{job.upload.state='verificar en YouTube Studio'}
          await save()
          if(job.upload.state==='publicado')await jobs.clean(id).catch(()=>console.error('Limpieza de vídeo pendiente'))
        }
        upload().catch(()=>console.error('Cine requiere conciliación de carga'))
      }else{
        job.approval={actor,at:Date.now(),hash:b.digest}
        await write(jobs.dataFile(id),job)
      }
      res.json({ok:true})
    })
  }))
  // Short (migr. 251). Lo genera y lo guarda orbit-backend; aquí solo se sube al
  // canal ya conectado, oculto como los videos. APROBADO → PUBLICANDO es la
  // reserva: dos clics no suben dos veces. Si YouTube ya devolvió el identificador,
  // el enlace se guarda aunque falle la comprobación posterior: nunca se relanza la carga.
  app.post('/corto/:id',route(async(req,res)=>{
    const {id}=req.params
    if(!/^[0-9a-f-]{36}$/i.test(id))fail('Short no encontrado.',404)
    if(!enabled||!fileUrl)fail('La publicación en YouTube está apagada.',403)
    const account=await google.info()
    if(!account)fail('Conecta el canal de YouTube en Videos.')
    const {rows:[p]}=await pool.query(`UPDATE public.piezas_digitales pd SET estado='PUBLICANDO',error=NULL,updated_at=now()
      WHERE id=$1 AND tipo='SHORT' AND estado='APROBADO' AND archivo_path IS NOT NULL
      RETURNING mascota_nombre AS name,to_jsonb(pd)->>'descripcion' AS description`,[id])
    if(!p)fail('Aprueba el short antes de publicarlo.')
    const actor=req.personal.id,file=root+'/corto-'+id+'.mp4'
    let video
    const done=url=>pool.query(`UPDATE public.piezas_digitales SET estado='PUBLICADO',url_publica=$2,publicado_auto=true,
      publicado_por=$3,publicado_en=now(),error=NULL,updated_at=now() WHERE id=$1`,[id,url,actor])
    const upload=async()=>{
      try{
        const auth=await google.authorize(account.id)
        const source=await fetch(fileUrl(id),{signal:AbortSignal.timeout(300000),redirect:'error'})
        if(!source.ok||!source.body)fail('No se pudo leer el archivo del short.')
        await fs.writeFile(file,source.body,{mode:0o600})
        await done(await google.publish(auth,file,p.name,account.id,false,async v=>{video=v},
          {title:'En memoria de '+p.name+' #Shorts',description:p.description}))
      }catch(e){
        if(video)await done('https://www.youtube.com/watch?v='+video)
        else await pool.query(`UPDATE public.piezas_digitales SET estado='APROBADO',error=$2,updated_at=now() WHERE id=$1 AND estado='PUBLICANDO'`,
          [id,'YouTube: '+(e.safe?e.message:'no se pudo subir el short.')])
      }finally{await fs.rm(file,{force:true})}
    }
    upload().catch(()=>console.error('Short requiere conciliación de carga'))
    res.json({ok:true,estado:'PUBLICANDO'})
  }))
  app.use((err,_req,res,_next)=>{
    if(!res.headersSent)res.status(err.safe?err.status:500).json({error:err.safe?err.message:'No se pudo completar la operación de video.'})
    else res.end()
  })
  return {app,jobs}
}
