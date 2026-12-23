import {library} from './cine-archivo.js'
import {eligible,releasePath,switches} from './cine-operacion.js'
import express from 'express'
import fs from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {queue,revision,write,read,fail,visiblePet} from './cine-cola.js'
import {registrarVideoEstudio,consultaSeleccion,huellaSeleccion} from './registro-video.js'
import {registrarCanal} from './supervisor-digital.js'
import {historial} from './cine-historial.js'
import {correcciones} from './cine-correcciones.js'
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


export function cineApi({pool,prepare,connections,start,pilot,requireAuth,requireRol,google,root,privateDir,enabled=false}){
  const app=express()
  app.disable('x-powered-by')
  const jobs=queue({pool,root,privateDir,start,pilot})
  const cambios=correcciones({pool,jobs,root,privateDir,google,enabled,digest})
  const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next)
  app.use((_req,res,next)=>{res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});next()})
  app.get('/google/callback',route(async(req,res)=>{
    await google.finish(req.query)
    await registrarCanal(pool,'YOUTUBE','OK').catch(()=>console.error('Lectura de YouTube pendiente'))
    res.redirect(303,'https://orbit.orbitacac.com/#/digitales?videos=1&canal=renovado')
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
  // Búsqueda de solo lectura. El nombre no viaja en la URL.
  app.post('/historial',route(async(req,res)=>{
    res.json(await historial(pool,jobs,req.body))
  }))
  app.get('/bandeja',route(async(req,res)=>{
    const [board,account]=await Promise.all([jobs.list(),google.info()])
    board.retakes=await Promise.all(board.retakes.map(c=>cambios.status(c,account)))
    res.json({...board,account,admin:req.personal.rol==='ADMIN',enabled,redirect})
  }))
  app.post('/google',requireRol('ADMIN'),route(async(req,res)=>{
    res.json({url:google.begin(req.body,req.personal.id)})
  }))
  app.post('/reconectar',requireRol('ADMIN'),route(async(req,res)=>{
    res.json({url:await google.reconnect(req.personal.id)})
  }))
  app.post('/desconectar',requireRol('ADMIN'),route(async(_req,res)=>{
    await google.disconnect()
    await registrarCanal(pool,'YOUTUBE','AUTORIZAR')
    res.json({ok:true})
  }))
  app.post('/:id/generar',route(async(req,res)=>{
    const p=await jobs.active(req.params.id)
    await jobs.create(p,req.body?.choice,req.personal.id,req.body?.fallido?{cut:req.body.cut}:null)
    res.json({ok:true})
  }))
  app.post('/correcciones/:cut/publicar',route(async(req,res)=>{
    await cambios.start(req.params.cut,req.body,req.personal.id)
    res.status(202).json({ok:true})
  }))
  app.post('/correcciones/:cut/aprobar',route(async(req,res)=>{
    const approvedAt=await jobs.approveRetake(req.params.cut,req.body,req.personal.id,digest)
    res.json({ok:true,privateOnly:true,approvedAt})
  }))
  app.get('/correcciones/:cut/:digest',route(async(req,res)=>{
    const copy=(await jobs.retakes()).find(c=>c.cut===req.params.cut&&c.digest===req.params.digest&&c.verifiedPet)
    if(!copy)fail('La versión privada no está disponible.',404)
    const file=root+'/.correcciones/'+copy.cut+'/video.mp4'
    if(await digest(file)!==copy.digest)fail('La copia cambió. Revisar el archivo.')
    res.type('video/mp4').sendFile(file,{cacheControl:false,dotfiles:'allow'})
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
      if(!visiblePet(job,result,p.especie))fail('Falta comprobar el personaje en este video. Genera otro corte con las fotos del pedido.')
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
  app.use((err,_req,res,_next)=>{
    if(!res.headersSent)res.status(err.safe?err.status:500).json({error:err.safe?err.message:'No se pudo completar la operación de video.'})
    else res.end()
  })
  return {app,jobs}
}
