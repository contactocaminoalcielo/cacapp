import {library} from './cine-archivo.js'
import {eligible,releasePath,switches} from './cine-operacion.js'
import express from 'express'
import fs from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {atenderTurno} from './cine-turno.js'
import {permisoDigital} from './difusion-digital.js'
import {queue,revision,write,read,fail,visiblePet,sql,idFor} from './cine-cola.js'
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
  const nocturna=process.env.STUDIO_NOCHE_UNICA==='true'
  // La evidencia de revisión humana se mantiene en el volumen privado de
  // Cine. Solo su identificador opaco forma parte de la cola de Studio.
  const mandato=id=>privateDir+'/noche-'+id+'.json'
  async function reservar(p,tipo,id,body,actor){
    const {encolar}=await import('./noche/cola.js')
    const cine=randomUUID()
    const b=Object.fromEntries(Object.entries(body).filter(([k])=>
      ['digest','cut','checked','publish','permission','onlyPet','kids','channel','evidence','revision','privacy','verifyOnly'].includes(k)))
    const db=await pool.connect()
    try{
      await db.query('BEGIN')
      const filas=await encolar(db,[{servicio_id:p.service,tipo:'VIDEO',agente:'Cine',fecha:new Date(),
        item_id:tipo==='correccion'?id:p.item,manual:true,fase:'PUBLICAR',datos:{cine,linea:p.item}}])
      if(!filas.length)fail('Este video ya tiene un turno de publicación o de render. Revisa el seguimiento.')
      await write(mandato(cine),{tipo,id,b,actor,service:p.service,item:p.item})
      await db.query('COMMIT')
    }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e}
    finally{db.release()}
    return {ok:true,estado:'COLA'}
  }
  async function vigente(p){
    const {rows:[r]}=await pool.query(`SELECT permiso_actual.id FROM public.servicios s
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      JOIN public.config_operativa cfg ON cfg.modulo='DIGITALES' AND cfg.clave='calidad_desde'
      ${permisoDigital({servicio:'s.id',cliente:'m.cliente_id',tipo:"'VIDEO'",alta:'s.created_at',desde:"(cfg.valor #>> '{}')::timestamptz"})}
      WHERE s.id=$1 AND permiso_actual.visibilidad IN ('public','unlisted') AND s.estado NOT IN ('CANCELADO','ENTREGADO')
        AND NOT EXISTS (SELECT 1 FROM public.calidad_digital q WHERE q.servicio_id=s.id AND q.tipo='VIDEO'
          AND q.estado IN ('SUBIENDO','VERIFICAR','PUBLICADO'))`,[p.service])
    if(!r?.id || !await switches(pool))fail('Revisa el permiso vigente de YouTube y la configuración del canal.',403)
    return r.id
  }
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
    if(nocturna){
      const p=await cambios.start(req.params.cut,req.body,req.personal.id,{preparar:true})
      return res.status(202).json(await reservar(p,'correccion',req.params.cut,req.body,req.personal.id))
    }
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
  async function aprobar(id,b,actor,turno=false){
    return jobs.serial(id,async()=>{
      const p=await jobs.active(id)
      const {job,result,folder}=await jobs.load(id)
      if(!job||job.mediaReleased||('breed' in job&&(p.raza||null)!==job.breed)||result?.state!=='revisar'||!result.quality||job.upload||b.cut!==job.cut||
         !result.digest||result.digest!==b.digest||b.checked!==true||b.publish!==true&&job.approval)
        fail('Verifica el corte actual, los textos y el sonido antes de aprobar.')
      if(!visiblePet(job,result,p.especie))fail('Falta comprobar el personaje en este video. Genera otro corte con las fotos del pedido.')
      const file=folder+'/video.mp4'
      if((!nocturna||turno||!b.publish) && await digest(file)!==b.digest)fail('El archivo cambió. Vuelve a generarlo.')
      if(b.publish===true){
        if(!enabled||!eligible(p,start)||!await switches(pool)||result.privateOnly!==false||b.permission!==true||b.onlyPet!==true||
           typeof b.kids!=='boolean'||!b.channel||!b.evidence?.trim()||b.evidence.length>160)
          fail('Faltan permisos de difusión, audiencia o autorización para publicar.',403)
        if(!['revisar'].includes(result.state))fail('Revisar corte.')
        const permiso=nocturna?await vigente(p):null
        if(nocturna&&!turno)return reservar(p,'video',id,b,actor)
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
            },nocturna?async()=>{
              await jobs.active(id)
              if(await vigente(p)!==permiso)fail('El permiso de difusión cambió.')
            }:undefined)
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
        if(turno){
          await upload()
          return {ok:job.upload.state==='publicado'}
        }
        upload().catch(()=>console.error('Cine requiere conciliación de carga'))
      }else{
        job.approval={actor,at:Date.now(),hash:b.digest}
        await write(jobs.dataFile(id),job)
      }
      return {ok:true}
    })
  }
  async function publicarTurno(){
    return atenderTurno({db:pool,cine:true,ejecutar:async orden=>{
      if(orden.tipo==='VIDEO' && orden.fase==='COMPROBAR'){
        // Solo el corte que el motor acaba de cerrar para este turno. El
        // piloto conserva su libro de intentos, permisos y límite originales.
        const {rows:[r]}=await pool.query(`SELECT * FROM (${sql}) x
          WHERE pedido->>'service'=$1 AND pedido->>'item'=$2`,[orden.servicio_id,orden.item_id])
        if(!r)return {estado:'REVISION',motivo:'La selección de Cine dejó de estar vigente.'}
        const p=r.pedido
        const {job,result}=await jobs.load(idFor(p))
        if(!orden.motor||job?.cut!==orden.motor||job.mediaReleased||result?.state!=='revisar'||!result.digest)
          return {estado:'ERROR',motivo:'El motor de Cine no confirmó el corte. Revisa el resultado del render.'}
        if(pilot&&eligible(p,start)&&!job.approval&&!job.upload&&!result.anterior&&
            (await pool.query('SELECT 1 FROM public.studio_noche_recepciones WHERE servicio_id=$1',[p.service])).rowCount)
          await pilot.review(job.cut,result).catch(()=>console.error('Piloto de Cine pendiente de revisión.'))
        return {estado:'GENERADO',motivo:'Cine confirmó el corte del video. Falta validar la publicación.'}
      }
      const [canal,id]=orden.motor.split(':')
      if(canal!=='cine'||!/^[-a-f0-9]{36}$/.test(id))fail('Orden inválida.')
      const m=await read(mandato(id))
      if(!m||!enabled||m.service!==orden.servicio_id||m.item!==orden.item_id||orden.tipo!=='VIDEO'||
         !(await pool.query(`SELECT 1 FROM public.personal p JOIN public.roles_personal r ON p.rol_principal_id=r.id
            WHERE p.id=$1 AND p.activo AND r.nombre IN ('PRODUCTOR','COORDINADOR','ADMIN')`,[m.actor])).rowCount)
        return {estado:'REVISION',motivo:'Revisar el estado del agente de Cine, la orden y los permisos del responsable.'}
      const ok=m.tipo==='correccion'?await cambios.start(m.id,m.b,m.actor,{turno:true}):
        (await aprobar(m.id,m.b,m.actor,true)).ok
      return ok?{estado:'PUBLICADO',motivo:'Corte manual verificado en YouTube.'}:
        {estado:'REVISION',motivo:'Revisar el registro de carga de Cine antes de repetir.'}
    }})
  }
  app.post('/:id/aprobar',route(async(req,res)=>{
    const resultado=await aprobar(req.params.id,req.body||{},req.personal.id)
    res.status(resultado.estado==='COLA'?202:200).json(resultado)
  }))
  app.use((err,_req,res,_next)=>{
    if(!res.headersSent)res.status(err.safe?err.status:500).json({error:err.safe?err.message:'No se pudo completar la operación de video.'})
    else res.end()
  })
  return {app,jobs,publicarTurno}
}
