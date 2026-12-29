import express from 'express'
import fs from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {pool} from '../src/db.js'
import {requireAuth,requireRol} from '../src/auth.js'
import {sha,sql,publicadosSQL,identify,auto,version} from './rules.mjs'
process.umask(0o077)
const start=process.env.SHORTS_DESDE
const root='/cola/'
const initial=new Set(JSON.parse(process.env.SHORTS_INICIALES||'[]'))
const rows=async()=> (await pool.query(sql)).rows.map(identify)
const dir=p=>root+p.id+'/'
const lock=new Set()
let syncing=false,last=null
const problems=new Set()
async function read(fn){
 try{return JSON.parse(await fs.readFile(fn,'utf8'))}catch(e){if(e.code!=='ENOENT')throw e;return null}
}
async function photo(url){
 const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)})
 if(!r.ok||!r.headers.get('content-type')?.startsWith('image/'))throw Error('imagen')
 const chunks=[];let bytes=0
 for await(const c of r.body){bytes+=c.length;if(bytes>24*1024*1024)throw Error('limite');chunks.push(c)}
 return Buffer.concat(chunks)
}
async function status(p){
 const d=dir(p)
 if(!p.ok)return {state:'datos'}
 if(lock.has(p.id))return {state:'descargando'}
 const job=await read(d+'resultado.json')
 if(job?.state==='revisar' && job.at*1000+604800000<=Date.now())return {state:'retirando'}
 if(job?.state==='generando')job.progress=Number(await fs.readFile(d+'avance','utf8').catch(()=>0))
 if(job)return job
 if(await fs.stat(d+'entrada.json').catch(()=>null))return {state:'cola'}
 return {state:problems.has(p.id)?'descarga':'pendiente'}
}
async function create(p,manual=false,rescate=false){
 if(!p.ok||lock.has(p.id))return
 const s=await status(p)
 if(lock.has(p.id)||!['pendiente','descarga',...(manual?['error','caducado']:rescate?['error']:[])].includes(s.state))return
 if(rescate && (s.state!=='error'||s.digest||s.rescates||s.anterior))return
 lock.add(p.id)
 const d=dir(p)
 try{
  if(rescate){
   if((await pool.query("SELECT 1 FROM public.calidad_digital WHERE servicio_id=$1 AND tipo='SHORT' AND estado IN ('SUBIENDO','VERIFICAR','APROBADO','PUBLICADO')",[p.service])).rowCount)return
   await fs.writeFile(d+'rescate.json',JSON.stringify({anterior:true}),{flag:'wx'})
  }
  const hashes=[]
  await fs.mkdir(d,{recursive:true})
  if(s.state==='caducado'){
   await fs.rm(d+'cancelar',{force:true})
   await fs.rm(d+'resultado.json',{force:true})
  }
  for(const [i,url] of p.urls.entries()){
   const data=await photo(url)
   hashes.push(sha(data))
   await fs.writeFile(d+i+'.img',data)
  }
  const current=(await rows()).find(x=>x.id===p.id&&x.ok)
  if(!current)throw Error('cambio')
  // Obtener la especie al encolar sin alterar los identificadores de cortes anteriores.
  const {rows:[pet]}=await pool.query(`SELECT esp.nombre species FROM public.servicios s
    JOIN public.mascotas m ON m.id_mascota=s.mascota_id
    LEFT JOIN public.especies esp ON esp.id=m.especie_id WHERE s.id=$1`,[current.service])
  if(!pet)throw Error('cambio')
  await fs.writeFile(d+'entrada.tmp',JSON.stringify({id:p.id,lote:sha(p.service),fecha:+new Date(p.received),name:p.name,species:pet.species,qualities:p.qualities,hashes,version,rescateAnterior:rescate}))
  for(const f of ['cancelar','resultado.json'])await fs.rm(d+f,{force:true})
  await fs.rename(d+'entrada.tmp',d+'entrada.json')
  problems.delete(p.id)
 }catch{
  problems.add(p.id)
  for(const f of ['0.img','1.img','2.img','entrada.tmp'])await fs.rm(d+f,{force:true})
 }finally{lock.delete(p.id)}
}
async function sync(){
 if(syncing)return
 syncing=true
 try{
  const all=await rows(),live=new Set(all.filter(p=>p.ok).map(p=>p.id))
  for(const id of await fs.readdir(root)){
   if(/^[0-9a-f]{64}$/.test(id)&&!live.has(id)&&!lock.has(id)){
    const r=await read(root+id+'/resultado.json')
    if(r?.state!=='caducado')await fs.writeFile(root+id+'/cancelar','1')
   }
  }
  const hora=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'America/Bogota',hour:'2-digit',hourCycle:'h23'}).format())
  for(const p of all)if(auto(p,start)||initial.has(p.id)){
   await create(p)
   if(hora>=22||hora<6){
    const s=await status(p)
    if(s.state==='error'&&!s.rescates&&!s.digest&&!await read(dir(p)+'rescate.json'))await create(p,false,true)
   }
  }
  last=Date.now()
 }catch(e){console.error('No se pudo sincronizar la bandeja',e.code||e.name)}
 finally{syncing=false}
}
const app=express()
app.disable('x-powered-by')
app.use((req,res,next)=>{res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});next()})
for(const file of ['index.html','app.js','style.css']){
 app.get(file==='index.html'?'/':'/'+file,(_req,res)=>res.sendFile(fileURLToPath(new URL(file,import.meta.url))))
}
app.use(requireAuth,requireRol('COORDINADOR','ADMIN','PRODUCTOR'))
const route=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next)
app.get('/bandeja',route(async(req,res)=>{
 const jobs=[]
 for(const p of await rows()){
  const {state,progress,renderSeconds,digest,at,copy}=await status(p)
  jobs.push({id:p.id,service:p.service,name:p.name,received:p.received,state,progress,renderSeconds,digest,at,copy})
 }
 res.json({jobs,version,last})
}))
app.get('/publicados',route(async(_req,res)=>{
 const {rows:items}=await pool.query(publicadosSQL)
 res.json({items})
}))
async function active(req){
 const p=(await rows()).find(p=>p.id===req.params.id&&p.ok)
 if(!p)throw Error('seleccion')
 return p
}
app.post('/:id/generar',route(async(req,res)=>{
 const p=await active(req)
 await create(p,true)
 res.json({state:(await status(p)).state})
}))
app.get('/:id/video/:digest',route(async(req,res,next)=>{
 const p=await active(req)
 const s=await status(p)
 if(s.state!=='revisar'||s.digest!==req.params.digest)return res.sendStatus(409)
 res.type('video/mp4').sendFile(dir(p)+'video.mp4',{cacheControl:false},e=>{if(e)next(e)})
}))
app.use((err,req,res,next)=>{if(res.headersSent)return next(err);res.status(409).json({error:'Actualiza la bandeja y verifica el pedido.'})})
if(process.argv.includes('--test')){
 const data=await rows()
 console.log('Shorts activos',data.length,'con datos válidos',data.filter(p=>p.ok).length)
 if(data.some(p=>!p.ok))process.exitCode=1
 await pool.end()
}else{
 app.listen(8796,()=>{if(Number.isFinite(Date.parse(start))){sync();setInterval(sync,60000)}})
}
