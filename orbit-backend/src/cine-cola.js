import {maintain,expires} from './cine-archivo.js'
import {eligible} from './cine-operacion.js'
import fs from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import path from 'node:path'
import {huellaSeleccion} from './registro-video.js'

export const sql = `
SELECT row_to_json(sel) AS pedido FROM (
  SELECT s.id AS service, sr.id AS item, m.nombre AS name, r.campos_texto AS fields,
         sr.imagenes_cliente_urls AS urls, sr.datos_cliente AS words, r.max_fotos AS expected,
         count(*) over(partition by s.id) AS copies, s.fecha_imagenes_recibidas AS received,
         esp.nombre AS especie, m.raza AS raza,s.created_at AS "createdAt"
    FROM public.config_operativa c
    JOIN public.recordatorios r ON r.id::text=c.valor->>'VIDEO'
    JOIN public.servicio_recordatorios sr ON sr.recordatorio_id=r.id
    JOIN public.servicios s ON s.id=sr.servicio_id
    JOIN public.mascotas m ON m.id_mascota=s.mascota_id
    LEFT JOIN public.especies esp ON esp.id=m.especie_id
   WHERE c.modulo='DIGITALES' AND c.clave='recordatorios_tipo'
     AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado='EN_PROCESO'
     AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_imagenes_recibidas IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM public.piezas_digitales p WHERE p.servicio_id=s.id
       AND p.tipo='VIDEO' AND (p.estado<>'PENDIENTE' OR p.url_publica IS NOT NULL))
     AND NOT EXISTS(SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id
       AND coalesce(e.estado,'ENVIADO')='ENVIADO')
   ORDER BY received,item
) sel`
export const hash = data => createHash('sha256').update(data).digest('hex')
// Mantener los cortes existentes al incorporar metadatos de raza.
export const idFor = ({raza,createdAt,...p}) => huellaSeleccion(p)
export const revision = ({especie,raza,createdAt,...selection}) => huellaSeleccion(selection)
export const fail = (message, status=409) => {throw Object.assign(new Error(message),{safe:true,status})}
export const styles=['normal','lectura']
// Vincular la verificación del personaje con este MP4 y las cinco fotos, en orden.
export function visiblePet(job,r,species){
  const expected={perro:'canino',canino:'canino',gato:'felino',felino:'felino'}[String(species||'').trim().toLowerCase()]
  const q=r?.quality, checks=q?.presence, hashes=job?.hashes
  if(r?.template==='retrato-privado'||!expected || r?.character!==expected || !r.model || r.style==='paisaje' || job?.choice==='paisaje' ||
    !Array.isArray(hashes)||hashes.length!==5||hashes.some(v=>!/^([0-9a-f]{64})$/.test(v))||
    !q||q.video!==r.digest||!r.digest||q.sources!==hash(hashes.join('|'))||
    !Array.isArray(checks)||checks.length<4||checks.length!==q.shots-5)return false
  let previous=0
  return checks.every((check,i)=>{
    if(!check)return false
    const {style,scene,area,match}=check
    const kind=!i?'title':i===checks.length-1?'end':'quote'
    if(style!==kind||!Number.isInteger(scene)||scene<=previous||scene>q.shots||
      (!i&&scene!==1)||(kind==='end'&&scene!==q.shots)||
      !Number.isFinite(area)||area<(kind==='end'?38:110)||!Number.isFinite(match)||match<.86||match>1)return false
    previous=scene
    return true
  })
}
export function validate(p){
  if(p.copies!==1 || !p.name?.trim() || p.name.length>100 || p.expected!==5 ||
     !Array.isArray(p.urls) || p.urls.length!==5) fail('Verifica el nombre y las cinco fotos del pedido.')
  for(const [k,n] of [['Cualidad',5],['Frase o leyenda',2]]){
    const arr=p.words?.[k]
    if(!Array.isArray(arr)||arr.length!==n||arr.some(t=>typeof t!=='string'||!t.trim()||t.length>2000))
      fail('Faltan textos de la familia o hay un texto demasiado largo.')
  }
  if(Object.keys(p.words).length!==2)fail('Revisa los textos adicionales de la familia.')
  const prefix='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+p.service+'/'+p.item+'/'
  if(p.urls.some(u=>typeof u!=='string'||!u.startsWith(prefix)||!/^[-\w.]+$/.test(u.slice(prefix.length))||
      ['.','..'].includes(u.slice(prefix.length))))fail('Las fotos no pertenecen al mismo pedido.')
}

export async function read(file){
  try{return JSON.parse(await fs.readFile(file,'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw e}
}
export async function write(file,value){
  const temp=file+'.'+randomUUID()
  await fs.writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'})
  await fs.rename(temp,file)
}
export async function download(url){
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)})
  if(!res.ok || !res.headers.get('content-type')?.startsWith('image/'))fail('No se pudo descargar una foto de Orbit.')
  let size=0
  const parts=[]
  for await(const chunk of res.body){
    if((size+=chunk.length)>24*1024*1024)fail('Una foto supera 24 MB.')
    parts.push(chunk)
  }
  if(!size)fail('La foto está vacía.')
  return Buffer.concat(parts)
}

const relojRescate=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Bogota',hour:'2-digit',hourCycle:'h23'})
export function recuperableAnterior(job,r,ahora=Date.now()){
  const h=Number(relojRescate.format(ahora))
  return (h>=22 || h<6) && !!job && !job.approval && !job.upload && !job.mediaReleased && !job.sourcesReleased &&
    r?.state==='error' && !r.digest && !r.anterior && !r.rescates && /^Sin personaje 3D fiable\./.test(r.error||'')
}

export function queue({pool,root,privateDir,start,pilot,fetchPhoto=download}){
  const get=async()=> (await pool.query(sql)).rows.map(r=>r.pedido)
  const jobDir=id=>path.join(root,id)
  const dataFile=id=>path.join(privateDir,id+'.json')
  let syncing=false, last=null, problem=false
  const busy=new Set()
  // Las nuevas versiones privadas no sustituyen un enlace ya registrado.
  const copies=path.join(root,'.correcciones')
  // Se conserva únicamente la decisión privada por versión. Nunca escribir job.approval
  // ni modificar el pedido original, la vigencia del MP4 o sus enlaces de entrega.
  const revisionFile=cut=>path.join(privateDir,'correccion-'+cut+'.json')
  async function retakes(expire=false){
    const entries=await fs.readdir(copies,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    const out=[]
    for(const entry of entries){
      const cut=entry.name
      if(!entry.isDirectory()||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(cut))continue
      const dir=path.join(copies,cut)
      try{
        const meta=await read(path.join(dir,'origen.json'))
        if(meta?.cut!==cut||!Number.isSafeInteger(meta.created)||meta.created>Date.now())continue
        const expires=meta.created+7*86400000
        if(Date.now()>=expires){
          if(expire)for(const f of await fs.readdir(dir)){
            if(/^(video\.mp4|\d+\.(jpg|img)|entrada\.json|resultado\.json)$/.test(f))await fs.unlink(path.join(dir,f))
          }
          continue
        }
        if(expire)continue
        const {job}=await load(meta.id)
        if(job?.cut!==cut||job.upload||job.mediaReleased)continue
        const input=await read(path.join(dir,'entrada.json'))
        if(!input?.privateOnly||input.species!==job.species||input.breed!==job.breed||
          JSON.stringify(input.hashes)!==JSON.stringify(job.hashes))continue
        const r=await read(path.join(dir,'resultado.json'))
        const ok=r?.state==='revisar'&&r.privateOnly===true&&visiblePet(job,r,input.species)
        const state=ok?'privado':!r?'en cola':r.state==='generando'?'generando':'error'
        const decision=ok?await read(revisionFile(cut)):null
        const approvedAt=decision?.cut===cut&&decision?.digest===r.digest&&decision?.created===meta.created&&
          decision.actor&&Number.isSafeInteger(decision.at)&&decision.at>=meta.created&&decision.at<expires?decision.at:null
        out.push({cut,name:input.name,species:input.species,privateOnly:true,retake:true,expires,state,approvedAt,
          progress:r?.progress||0,verifiedPet:ok,model:r?.model,quality:ok?r.quality:null,
          seconds:r?.seconds,digest:ok?r.digest:null,warnings:r?.warnings||[],
          error:state==='error'?'No se pudo verificar el personaje. Revisar los originales.':null})
      }catch{console.error('No se pudo comprobar una corrección privada.')}
    }
    return out
  }
  async function approveRetake(cut,body,actor,verifyFile){
    if(!actor||body?.checked!==true||body.publish!==false||!/^([0-9a-f]{64})$/.test(body.digest))
      fail('Confirma la revisión privada de esta versión antes de aprobar.')
    return serial('correccion-'+cut,async()=>{
      const current=async()=> {
        const c=(await retakes()).find(x=>x.cut===cut&&x.digest===body.digest&&x.verifiedPet&&x.privateOnly)
        if(!c||c.expires<=Date.now())fail('La corrección venció o cambió. Actualiza la bandeja.')
        return c
      }
      const before=await current()
      if(await verifyFile(path.join(copies,before.cut,'video.mp4'))!==before.digest)
        fail('El archivo cambió. Vuelve a abrir la corrección.')
      const c=await current()
      if(c.expires!==before.expires)fail('La versión cambió mientras se revisaba.')
      if(c.approvedAt)return c.approvedAt
      const at=Date.now()
      if(at>=c.expires)fail('La corrección venció.')
      await write(revisionFile(cut),{actor,cut,digest:c.digest,created:c.expires-7*86400000,at})
      return at
    })
  }
  async function active(id){
    const row=(await get()).find(p=>idFor(p)===id)
    if(!row)fail('El pedido cambió o salió de la cola. Actualiza la bandeja.')
    validate(row)
    return row
  }
  async function load(id){
    if(!/^[0-9a-f]{64}$/.test(id))fail('Pedido inválido.',400)
    const job=await read(dataFile(id))
    if(!job)return {}
    const result=await read(path.join(jobDir(job.cut),'resultado.json'))
    return {job,result,folder:jobDir(job.cut)}
  }
  async function serial(id,fn){
    if(busy.has(id))fail('Hay otra operación en curso para este pedido.')
    busy.add(id)
    try{return await fn()}finally{busy.delete(id)}
  }
  // Una muestra por selección. Excluir los cortes automáticos para no reforzar el valor predeterminado.
  async function preference(species){
    const votes=[]
    if(!species)return null
    for(const file of await fs.readdir(privateDir)){
      if(!/^[a-f0-9]{64}\.json$/.test(file))continue
      const previous=await read(path.join(privateDir,file))
      if(!previous?.actor || !previous.approval?.hash || previous.species!==species ||
         !['normal','lectura'].includes(previous.choice))continue
      const result=await read(path.join(jobDir(previous.cut),'resultado.json'))
      if(result?.state==='revisar' && result.digest===previous.approval.hash && result.style===previous.choice)
        votes.push({choice:previous.choice,at:previous.approval.at})
    }
    const recent=votes.sort((a,b)=>b.at-a.at).slice(0,20)
    const slow=recent.filter(v=>v.choice==='lectura').length
    return {count:recent.length,votes:slow,style:slow>recent.length/2?'lectura':'normal'}
  }
  async function create(p,choice,actor,retry=null){
    validate(p)
    const id=idFor(p)
    return serial(id,async()=>{
      const {job,result,folder}=await load(id)
      if(job && !actor)return
      if(retry && (retry.cut!==(job?.cut||null) || (job && result?.state!=='error' && job.mediaReleased!=='caducado')))
        fail('El corte cambió. Actualiza el supervisor antes de regenerar.')
      if((job?.approval && job.mediaReleased!=='caducado') || job?.upload || (job && !['revisar','error'].includes(result?.state)))fail('Este corte está en proceso o ya se aprobó.')
      if(retry && result?.rescates && /3D ni retrato|foto ilegible|rostro|rostros|Cambió un original/i.test(result.error||'') &&
        job.breed===(p.raza||null) && job.species===p.especie)
        fail('Se agotó la revisión automática. Corrige la raza o cambia las fotos antes de regenerar.')
      if(!styles.includes(choice))fail('Montaje desconocido.',400)
      const cut=randomUUID(),dir=jobDir(cut)
      await fs.mkdir(dir,{mode:0o700})
      let committed=false
      try{
        const hashes=[]
        for(const [i,url] of p.urls.entries()){
          const raw=await fetchPhoto(url)
          hashes.push(hash(raw))
          await fs.writeFile(path.join(dir,i+'.img'),raw,{mode:0o600,flag:'wx'})
        }
        await active(id)
        const policy=await settings()
        const input={lote:hash(p.service),fecha:+new Date(p.received),policy:policy.values,policyVersion:policy.version,name:p.name,species:p.especie,breed:p.raza,choice,automatic:!actor,
          preference:actor?null:await preference(p.especie),qualities:p.words.Cualidad,texts:p.words['Frase o leyenda'],hashes,
          privateOnly:!!result?.privateOnly}
        const next={cut,hashes,temporary:true,service:p.service,breed:p.raza||null,species:p.especie,created:Date.now(),choice,actor,previous:job?.cut||null}
        await write(path.join(dir,'entrada.tmp'),input)
        await write(dataFile(id),next)
        try{await fs.rename(path.join(dir,'entrada.tmp'),path.join(dir,'entrada.json'))}
        catch(e){if(job)await write(dataFile(id),job);else await fs.unlink(dataFile(id));throw e}
        committed=true
        if(folder)await write(path.join(folder,'retirado'),true)
      }finally{if(!committed)await fs.rm(dir,{recursive:true,force:true})}
    })
  }
  const settingsFile=path.join(privateDir,'equipo-video.json')
  const options={refs:[2,3,4],pace:['auto','normal','lectura'],photos:['auto','full'],
    audio:['normal','soft'],review:['normal','strict']}
  async function settings(){
    return await read(settingsFile) ?? {version:0,values:{refs:2,pace:'auto',photos:'auto',audio:'normal',review:'normal'}}
  }
  async function configure(body,actor){
    return serial('equipo-video',async()=>{
      const current=await settings()
      if(current.version!==body?.version)fail('Otro administrador cambió los ajustes. Recarga antes de guardar.')
      const v=body.values
      if(!v || Object.keys(v).length!==Object.keys(options).length ||
         Object.entries(options).some(([k,allowed])=>!allowed.includes(v[k])))
        fail('Ajustes de producción inválidos.',400)
      const updated={version:current.version+1,values:v,actor,at:Date.now()}
      await write(settingsFile,updated)
      return updated
    })
  }
  async function clean(id){
    return serial(id,async()=>{
      const {job,result}=await load(id)
      return maintain({pool,root,job,result,write,read,save:()=>write(dataFile(id),job)})
    })
  }
  const issues=new Map()
  async function rescatar(id){
    await serial(id,async()=>{
      const {job,result,folder}=await load(id)
      if(!recuperableAnterior(job,result))return
      const input=await read(path.join(folder,'entrada.json'))
      if(!input || input.lote!==hash(job.service) || JSON.stringify(input.hashes)!==JSON.stringify(job.hashes))return
      const p=await active(id)
      if(job.service!==p.service || (job.breed||null)!==(p.raza||null))return
      if((await pool.query("SELECT 1 FROM public.calidad_digital WHERE servicio_id=$1 AND tipo='VIDEO' AND estado IN ('SUBIENDO','VERIFICAR','APROBADO','PUBLICADO')",[job.service])).rowCount)return
      // El corte falló antes de que estuviera disponible el álbum de retratos.
      // Conservar el mismo lote y las mismas huellas. Nunca habilitar publicación.
      await write(path.join(folder,'resultado.json'),{state:'cola',updated:Date.now()/1000,
        anterior:true,rescates:[],team:[{role:'Recuperación',decision:'Nueva lectura del rostro y alternativa fotográfica privada.'}]})
    })
  }
  async function sync(){
    if(syncing)return
    syncing=true
    try{
      const rows=await get()
      await retakes(true).catch(()=>console.error('Verificar caducidad de correcciones privadas.'))
      last=Date.now();problem=false
      const keys=new Set(rows.map(idFor))
      for(const name of await fs.readdir(privateDir)){
        if(!/^[a-f0-9]{64}\.json$/.test(name))continue
        const key=name.slice(0,-5)
        const {job,folder,result}=await load(key)
        if(!busy.has(key))await clean(key).catch(()=>console.error('Revisar limpieza de corte de video'))
        if(!keys.has(key) && !job.approval && !busy.has(key) && !result?.digest){
          await write(path.join(folder,'retirado'),true)
        }
      }
      for(const p of rows){
        const id=idFor(p)
        try{
          const {job,folder,result}=await load(id)
          if(!job)await create(p,'normal',null)
          else await fs.unlink(path.join(folder,'retirado')).catch(e=>{if(e.code!=='ENOENT')throw e})
          if(process.env.STUDIO_NOCHE_UNICA!=='true' && recuperableAnterior(job,result))await rescatar(id)
          issues.delete(id)
          // El piloto de métricas tiene coste. No barrer cortes históricos
          // ni invocar proveedores fuera del único turno de procesamiento.
          if(process.env.STUDIO_NOCHE_UNICA!=='true'&&pilot&&eligible(p,start)&&job&&!job.mediaReleased&&!job.approval&&!job.upload)
            await pilot.review(job.cut,result).catch(()=>console.error('Piloto de video no disponible'))
        }catch(e){issues.set(id,e.safe?e.message:'La descarga falló. Se reintentará automáticamente.')}
      }
    }catch{problem=true}finally{syncing=false}
  }
  async function list(){
    const rows=await get()
    const reviews=pilot?await pilot.ledger():[]
    const jobs=await Promise.all(rows.map(async p=>{
      const id=idFor(p),{job,result}=await load(id)
      const state=job?.mediaReleased==='caducado'?'caducado':job?.upload?.state || (job?.approval?'aprobado':result?.state==='cola'?'en cola':result?.state||(!job && issues.has(id)?'error':'en cola'))
      return {id,service:p.service,eligible:eligible(p,start),review:reviews.find(e=>e.cut===job?.cut),name:p.name,species:p.especie,received:p.received,state,cut:job?.cut,
        choice:result?.style||job?.choice,progress:result?.progress||0,seconds:result?.seconds,
        at:result?.updated,renderSeconds:result?.renderSeconds,
        verifiedPet:visiblePet(job,result,p.especie),
        policyVersion:result?.policyVersion,team:result?.team,model:result?.model,quality:result?.quality,digest:job?.mediaReleased?null:result?.digest,expires:job?.mediaReleased?null:expires(job,result),template:result?.template,privateOnly:result?.privateOnly,
        warnings:result?.warnings||[],error:result?.error||issues.get(id),
        qualities:p.words?.Cualidad,texts:p.words?.['Frase o leyenda'],channel:job?.upload?.channel}
    }))
    const stat=await fs.stat(path.join(root,'activo')).catch(()=>null)
    return {jobs,retakes:await retakes(),last,problem,syncing,worker:!!stat && (Date.now()-stat.mtimeMs<90000 ||
       jobs.some(j=>j.state==='generando'))}
  }
  return {clean,settings,configure,get,load,serial,sync,list,create,active,dataFile,retakes,approveRetake}
}
