import fs from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {pool} from '../src/db.js'
import {google} from '../src/cine-google.js'
import {sql,idFor,read,validate,download} from '../src/cine-cola.js'
import {sql as sqlShort,identify} from './rules.mjs'
import {supervisor,registrarCanal} from '../src/supervisor-digital.js'
import {cierreDiario} from './balance.mjs'
import {atenderTurno} from '../src/cine-turno.js'
import {ejecutarCalidad} from './turno.mjs'
import {motivos,revision,fuentes,huella,originalesValidos,candidatas} from './reglas.mjs'
const cerrar=cierreDiario({read,sql,idFor,sqlShort,identify})

const canal=process.env.CANAL
const youtube=google('/privado',await fs.readFile('/keys/google'))
const esperaCanal='YouTube pendiente de conexión. Se retomará este corte sin regenerarlo.'
let listo=false,versionCanal=0
const comprobar=()=>supervisor(pool,'YOUTUBE',async()=>{
  await youtube.authorize(canal)
  return 'OK'
})
let salud=comprobar()
async function canalActual(){
  // Una autorización nueva no debe esperar al siguiente control programado.
  const version=await fs.stat('/privado/google.bin').then(s=>s.mtimeMs).catch(()=>0)
  if(version!==versionCanal){versionCanal=version;salud=comprobar();listo=false}
  const r=await salud()
  if(r)listo=r.codigo==='OK'
}
const activo=process.env.CALIDAD_ACTIVA==='si' && !!canal
const unico=process.env.STUDIO_NOCHE_UNICA==='true'
const servicio=async (id=null,db=pool)=>(await db.query(candidatas,[id])).rows
async function archivo(file){
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(file))hash.update(chunk)
  return hash.digest('hex')
}
async function datos(d){
  let sel,job,r,file,hashes
  if(d.tipo==='MEMORIAL'){
    if(!d.id||d.archivo_path!==d.id+'.mp4')return
    sel=fuentes(d)
    file='/memoriales/'+d.archivo_path
    r={digest:d.control_auto.digest}
    hashes=[d.control_auto.fuente]
  }else if(d.tipo==='VIDEO'){
    sel=(await pool.query(sql)).rows.map(v=>v.pedido).find(p=>p.item===d.item)
    if(!sel)return
    validate(sel)
    job=await read('/privado/'+idFor(sel)+'.json')
    if(!job||!/^[-a-f0-9]{36}$/.test(job.cut))return
    const dir='/cola/'+job.cut+'/'
    r=await read(dir+'resultado.json')
    file=dir+'video.mp4'
    hashes=job.hashes
  }else{
    sel=(await pool.query(sqlShort)).rows.map(identify).find(p=>p.item===d.item)
    if(!sel)return
    const dir='/shorts/'+sel.id+'/'
    r=await read(dir+'resultado.json')
    file=dir+'video.mp4'
    hashes=r?.hashes
  }
  if(!r||d.tipo!=='MEMORIAL' && r.state!=='revisar')return
  return {sel,r,job,file,hashes,corte:huella(d,sel,r,job)}
}
async function vigente(d,o){
  const actual=(await servicio(d.servicio_id)).find(x=>x.tipo===d.tipo)
  if(!actual||actual.permiso!==d.permiso||actual.visibilidad!==d.visibilidad)throw Error('permiso')
  const ahora=await datos(actual)
  if(!ahora||ahora.corte!==o.corte||revision(actual,ahora.sel,ahora.r,ahora.job)||await archivo(ahora.file)!==o.r.digest)
    throw Error('cambio')
}
function analizar(input){
  return new Promise((resolve,reject)=>{
    const child=spawn('python',['/app/calidad/control.py'],{timeout:300000,env:{PATH:process.env.PATH,
      CAMINO_RUNTIME:'/model',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',HOME:'/tmp',PYTHONDONTWRITEBYTECODE:'1'}})
    let out=''
    child.stdout.on('data',b=>out+=b)
    child.stderr.resume()
    child.on('error',reject)
    child.stdin.on('error',reject)
    child.on('close',n=>{try{if(n!==0)throw Error();resolve(JSON.parse(out))}catch{reject(Error('vision'))}})
    child.stdin.end(JSON.stringify(input))
  })
}
async function control(d,o){
  const {r,sel,job,file,hashes}=o
  const issue=revision(d,sel,r,job)
  if(issue)return issue
  if(await archivo(file)!==r.digest)return motivos.fuente
  const dir=await fs.mkdtemp('/tmp/fotos-')
  try{
    const photos=[],bytes=[]
    for(const url of sel.urls||[sel.photo]){
      const data=await download(url)
      const name=dir+'/'+photos.length+'.img'
      await fs.writeFile(name,data,{flag:'wx',mode:0o600})
      photos.push(name);bytes.push(data)
    }
    if(!originalesValidos(bytes,hashes))return motivos.fuente
    // La excepción de un retrato se concede por corte, separada del permiso familiar.
    let retratoUnico=false
    if(d.tipo==='SHORT' && r.montaje && new Set(r.montaje.plan.flat()).size===1){
      const alcance=await read('/shorts/'+sel.id+'/retrato-autorizado.json')
      if(!d.permiso||d.visibilidad!=='public'||alcance?.permiso!==d.permiso||
          alcance.item!==d.item||alcance.digest!==r.digest||alcance.id!==sel.id)return motivos.calidad
      retratoUnico=true
    }
    const check=await analizar({file,kind:d.tipo,photos,species:d.especie||'',montaje:r.montaje,hashes,digest:r.digest,retratoUnico,
      // Instagram sigue sin personas: es lo que acepta la familia para el memorial.
      personas:d.tipo!=='MEMORIAL'&&d.personas===true})
    o.segundas=check.segundas||0
    return check.ok===true?null:check.issue||motivos.tecnico
  }finally{await fs.rm(dir,{recursive:true,force:true})}
}
async function estado(d,corte,estado,detalle,db=pool){
  const r=await db.query(`INSERT INTO public.calidad_digital AS c(servicio_id,tipo,corte,estado,detalle) VALUES($1,$2,$3,$4,$5)
   ON CONFLICT(servicio_id,tipo) DO UPDATE SET estado=excluded.estado,detalle=excluded.detalle,corte=excluded.corte,actualizado=now()
   WHERE c.estado NOT IN ('PUBLICADO','VERIFICAR') AND
     (c.estado<>'SUBIENDO' OR (c.corte=excluded.corte AND excluded.estado IN ('VERIFICAR','PUBLICADO')))`,
    [d.servicio_id,d.tipo,corte,estado,detalle])
  if(!r.rowCount)throw Error('reservado')
}
async function guardar(d,o,url,uploadStarted){
  const db=await pool.connect()
  try{
    await db.query('BEGIN')
    await db.query("SET LOCAL lock_timeout='4s'")
    await db.query('SELECT id FROM public.servicios WHERE id=$1 FOR UPDATE',[d.servicio_id])
    await db.query('SELECT id FROM public.servicio_recordatorios WHERE id=$1 FOR UPDATE',[d.item])
    const actual=(await servicio(d.servicio_id,db)).find(x=>x.tipo===d.tipo)
    if(!actual||actual.permiso!==d.permiso||actual.visibilidad!==d.visibilidad||actual.item!==d.item||actual.mascota!==d.mascota||actual.fecha!==d.fecha||
        actual.especie!==d.especie||JSON.stringify(actual.imagenes_cliente_urls)!==JSON.stringify(d.imagenes_cliente_urls)||
        actual.imagen_cliente_url!==d.imagen_cliente_url)throw Error('cambio')
    const evidencia={agente:'calidad-v1',digest:o.r.digest,aprobado:true,permiso:d.permiso,segundas:o.segundas||0}
    if(o.r.rescates?.length)evidencia.rescate=o.r.rescates.at(-1)
    if(url){
      evidencia.visibilidad=d.visibilidad
      if(o.r.montaje)evidencia.montaje=o.r.montaje
      // Conservar solo las mediciones del corte verificado al retirar el temporal.
      evidencia.renderSeconds=o.r.renderSeconds
      evidencia.renderAt=d.tipo==='SHORT'?o.r.at:o.r.updated
      evidencia.uploadSeconds=Math.max(1,Math.round((Date.now()-uploadStarted)/1000))
      const r=await db.query(`INSERT INTO public.piezas_digitales AS p
       (servicio_id,tipo,estado,plataforma,mascota_nombre,url_publica,publicado_auto,publicado_en,aprobado_en,control_auto)
       VALUES($1,$2,'PUBLICADO','YOUTUBE',$3,$4,true,now(),now(),$5::jsonb)
       ON CONFLICT(servicio_id,tipo) DO UPDATE SET estado='PUBLICADO',plataforma='YOUTUBE',url_publica=excluded.url_publica,
        publicado_auto=true,aprobado_en=now(),publicado_en=now(),updated_at=now(),control_auto=excluded.control_auto
       WHERE p.estado='PENDIENTE' AND p.url_publica IS NULL`,[d.servicio_id,d.tipo,d.mascota,url,evidencia])
      if(!r.rowCount)throw Error('ocupado')
      const n=o.r.montaje?new Set(o.r.montaje.plan.flat()).size:0
      const nota=n===1?' Retrato único verificado sin alerta de personas.':n?' Montaje con '+n+' fotos sin alerta de personas.':''
      await estado(d,o.corte,'PUBLICADO','YouTube '+(d.visibilidad==='public'?'público':'oculto')+' verificado.'+nota+' Entrega pendiente de confirmación.',db)
    }else{
      const r=await db.query(`UPDATE public.piezas_digitales SET estado='APROBADO',aprobado_en=now(),aprobado_por=NULL,
       control_auto=control_auto||$2::jsonb,updated_at=now() WHERE id=$1 AND estado='GENERADO' AND control_auto=$3::jsonb
       AND date_trunc('milliseconds',generado_en)=$4::timestamptz`,
       [d.id,{...evidencia,publicar:!!d.permiso,fecha:d.fecha,url:o.sel.photo},d.control_auto,d.generado_en])
      if(!r.rowCount)throw Error('cambio')
      await estado(d,o.corte,d.permiso?'APROBADO':'PRIVADO',d.permiso?'Control superado. Autorización de Instagram registrada.':'Control superado. Entrega por enlace familiar.',db)
    }
    await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
}
async function procesar(d,corteActual=null){
  if(['SUBIENDO','VERIFICAR','PUBLICADO'].includes(d.previa))return
  const o=corteActual??await datos(d)
  if(!o)return
  const espera=d.previa==='REVISION'&&d.anterior_detalle===esperaCanal
  if(d.anterior===o.corte && !(espera && listo))return
  const anotar=(s,t)=>estado(d,o.corte,s,t)
  if(d.tipo!=='MEMORIAL'&&(!d.permiso||!['public','unlisted'].includes(d.visibilidad)))return anotar('PRIVADO',motivos.privado)
  let subiendo=false
  try{
    const motivo=await control(d,o)
    if(motivo)return anotar('REVISION',motivo)
    await vigente(d,o)
    if(d.tipo==='MEMORIAL')return await guardar(d,o,null)
    if(!listo)return await anotar('REVISION',esperaCanal)
    let auth
    try{auth=await youtube.authorize(canal)}
    catch(e){
      listo=false
      salud=comprobar()
      await registrarCanal(pool,'YOUTUBE',e.canal||'VERIFICAR').catch(()=>{})
      return await anotar('REVISION',esperaCanal)
    }
    await anotar('SUBIENDO','Aprobado por Calidad. Verificando la carga en YouTube.')
    subiendo=true
    const uploadStarted=Date.now()
    const enlace=await youtube.publish(auth,o.file,d.mascota,canal,false,async id=>{
      await pool.query("UPDATE public.calidad_digital SET externo=$3 WHERE servicio_id=$1 AND tipo=$2 AND estado='SUBIENDO'",[d.servicio_id,d.tipo,id])
    },()=>vigente(d,o),d.visibilidad)
    await vigente(d,o)
    await guardar(d,o,enlace,uploadStarted)
  }catch{
    await anotar(subiendo?'VERIFICAR':'REVISION',subiendo?'Verificar YouTube Studio antes de repetir la carga.':motivos.tecnico)
  }
}
async function ciclo(){
  const db=await pool.connect()
  try{
    if(!(await db.query("SELECT pg_try_advisory_lock(hashtext('calidad-digital-v1')) ok")).rows[0].ok)return
    await canalActual().catch(()=>{listo=false;console.error('Comprobación de YouTube pendiente')})
    await cerrar(db).catch(()=>console.error('Cierre de digitales pendiente'))
    if (unico) {
      await atenderTurno({db,ejecutar:orden=>ejecutarCalidad(orden,{db,servicio,datos,procesar})})
      return
    }
    await db.query("UPDATE public.calidad_digital SET estado='VERIFICAR',detalle='Carga interrumpida. Consultar YouTube Studio.' WHERE estado='SUBIENDO'")
    for(const d of await servicio())try{await procesar(d)}catch{console.error('Revisión pendiente',d.tipo)}
  }finally{await db.query("SELECT pg_advisory_unlock(hashtext('calidad-digital-v1'))");db.release()}
}
if(process.argv.includes('--test')){
  try{
    console.log('Elegibles', (await servicio()).length)
    console.log('Agente local',await analizar({file:'/tmp/prueba.mp4',kind:'MEMORIAL',species:'Perro',photos:['/app/orbit-backend/memorial/public/img/pet.jpg']}))
    await youtube.authorize(canal)
    console.log('Canal confirmado')
  }finally{await pool.end()}
}else if(activo){
  while(true){
    try{await ciclo()}catch{console.error('Revisar conexión de Calidad')}
    await new Promise(r=>setTimeout(r,unico?5000:45000))
  }
}else throw Error('Sin activación')
