import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {hash,idFor,queue,validate,write,read,revision} from '../orbit-backend/src/cine-cola.js'
import {google,redirect} from '../orbit-backend/src/cine-google.js'
import {providers} from '../orbit-backend/src/cine-proveedores.js'
import {cineApi} from '../orbit-backend/src/cine-api.js'

const service='3b4e0896-0781-4926-8617-f7c999992a53',item='5e261ed9-81aa-4e20-bb4c-9b776c925076'
const row={service,item,name:'Luna',especie:'Gato',copies:1,expected:5,
  urls:[1,2,3,4,5].map(i=>'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+service+'/'+item+'/'+i+'.jpg'),
  words:{Cualidad:['A','B','C','D','E'],'Frase o leyenda':['Te amo','Te extraño']}}
const id=idFor(row)
async function setup(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cine-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const root=dir+'/cola',privateDir=dir+'/privado'
  await fs.mkdir(root);await fs.mkdir(privateDir)
  const pool={rows:[{pedido:row}],async query(){return {rows:this.rows}}}
  const fetchPhoto=async url=>Buffer.from(url)
  return {root,privateDir,pool,fetchPhoto}
}
test('Valida las cinco fotos y separa la especie de la huella de registro',()=>{
  validate(row)
  assert.equal(idFor({...row,raza:'Bulldog francés'}),id)
  assert.equal(revision({...row,raza:'Bulldog francés'}),revision(row))
  for(const change of [{urls:row.urls.slice(1)},{urls:row.urls.map(u=>u.replace(item,service))},
    {copies:2},{words:{}}])assert.throws(()=>validate({...row,...change}))
  const dog={...row,especie:'Perro'}
  assert.notEqual(idFor(dog),id)
  assert.equal(revision(dog),revision(row))
})
test('Cada selección entra una sola vez. Se retira si cambia Orbit',async t=>{
  const deps=await setup(t)
  const q=queue(deps)
  await Promise.all([q.sync(),q.sync()])
  await q.sync()
  assert.equal((await fs.readdir(deps.root)).length,1)
  const {folder}=await q.load(id)
  assert.deepEqual((await read(folder+'/entrada.json')).texts,row.words['Frase o leyenda'])
  deps.pool.rows=[]
  await q.sync()
  await assert.rejects(q.active(id))
  assert.equal(await read(folder+'/retirado'),true)
})
test('Un corte nuevo conserva la restricción de privacidad y requiere otra revisión',async t=>{
  const deps=await setup(t),q=queue(deps)
  await q.sync()
  const first=await q.load(id)
  await write(first.folder+'/resultado.json',{state:'revisar',privateOnly:true})
  await q.create(row,'lectura','actor')
  const next=await q.load(id)
  assert.equal(next.job.previous,first.job.cut)
  assert.equal(next.job.approval,undefined)
  assert.equal((await read(next.folder+'/entrada.json')).privateOnly,true)
  await assert.rejects(q.create(row,'normal','actor'))
})
test('API limitadora de roles, huella, aprobación única y publicación apagada',async t=>{
  const deps=await setup(t)
  const requireAuth=(req,res,next)=>{
    if(!req.headers.authorization)return res.sendStatus(401)
    req.personal={rol:req.headers.authorization,id:'prueba'};next()
  }
  const requireRol=(...roles)=>(req,res,next)=>roles.includes(req.personal.rol)?next():res.sendStatus(403)
  const {app,jobs}=cineApi({...deps,requireAuth,requireRol,google:{info:async()=>null}})
  await queue(deps).sync()
  const {folder,job}=await jobs.load(id)
  const digest=hash('video')
  await fs.writeFile(folder+'/video.mp4','video')
  await write(folder+'/resultado.json',{state:'revisar',quality:{shots:9},digest,privateOnly:false})
  const server=app.listen(0,'127.0.0.1')
  await new Promise(r=>server.once('listening',r))
  t.after(()=>server.close())
  const request=(url,auth='',data)=>fetch('http://127.0.0.1:'+server.address().port+url,
    {method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,headers:{authorization:auth,'content-type':'application/json'}})
  assert.equal((await request('/equipo','PRODUCTOR')).status,403)
  assert.equal((await request('/equipo','COORDINADOR',{})).status,403)
  assert.equal((await request('/proveedores','PRODUCTOR')).status,403)
  assert.equal((await request('/proveedores','COORDINADOR',{})).status,403)
  const initial=await (await request('/equipo','ADMIN')).json()
  assert.equal(initial.version,0)
  assert.equal((await request('/equipo','ADMIN',{...initial,values:{...initial.values,review:'publish'}})).status,400)
  const changes={...initial,values:{...initial.values,review:'strict',refs:3}}
  const saved=await (await request('/equipo','ADMIN',changes)).json()
  assert.equal(saved.version,1)
  assert.equal((await request('/equipo','ADMIN',changes)).status,409)
  assert.equal((await queue(deps).settings()).values.refs,3)
  assert.equal((await read(folder+'/entrada.json')).policy.refs,2)
  const movie='/'+id+'/video/'+job.cut
  assert.equal((await request(movie)).status,401)
  assert.equal((await request(movie,'VENTAS')).status,403)
  assert.equal((await request(movie,'PRODUCTOR')).status,200)
  const copy=path.join(deps.root,'.correcciones',job.cut)
  await fs.mkdir(copy,{recursive:true})
  const original=await read(path.join(folder,'entrada.json'))
  const source={id,cut:job.cut,created:Date.now()}
  await write(copy+'/origen.json',source)
  await write(copy+'/entrada.json',{...original,breed:job.breed,privateOnly:true})
  assert.equal((await jobs.retakes())[0].state,'en cola')
  assert.equal((await request('/correcciones/'+job.cut+'/'+digest,'VENTAS')).status,403)
  assert.equal((await request('/google','PRODUCTOR',{})).status,403)
  const approve=data=>request('/'+id+'/aprobar','PRODUCTOR',{cut:job.cut,digest,checked:true,...data})
  assert.equal((await approve({digest:'otro'})).status,409)
  assert.equal((await approve({})).status,409)
  assert.equal((await approve({publish:true})).status,409)
  const presence=['title','quote','quote','end'].map((style,i)=>({style,scene:[1,4,8,9][i],area:203,match:.98}))
  const quality={shots:9,presence,video:digest,sources:hash(job.hashes.join('|'))}
  const checked={state:'revisar',quality,digest,privateOnly:false,model:'Siamés',character:'felino'}
  for(const invalid of [{model:null},{character:'canino'},{character:'paisaje'},{quality:{...quality,video:hash('otro')}},
    {quality:{...quality,sources:hash('otra selección')}},{quality:{...quality,presence:presence.slice(0,-1)}},
    {quality:{...quality,presence:presence.map(s=>s.style==='quote'?{...s,area:0}:s)}}]){
    await write(folder+'/resultado.json',{...checked,...invalid})
    assert.equal((await approve({})).status,409)
  }
  await write(folder+'/resultado.json',checked)
  await fs.writeFile(copy+'/video.mp4','video')
  await write(copy+'/resultado.json',{...checked,privateOnly:true})
  assert.equal((await request('/correcciones/'+job.cut+'/'+digest,'PRODUCTOR')).status,200)
  const publish='/correcciones/'+job.cut+'/publicar'
  assert.equal((await request(publish,'',{})).status,401)
  assert.equal((await request(publish,'VENTAS',{})).status,403)
  assert.equal((await request(publish,'ADMIN',{digest,checked:true,publish:false})).status,422)
  assert.equal((await (await request('/bandeja','PRODUCTOR')).json()).retakes[0].publication.state,'bloqueada')
  const approvePrivate=(data={},rol='PRODUCTOR')=>request('/correcciones/'+job.cut+'/aprobar',rol,{digest,checked:true,publish:false,...data})
  const originalBefore=await fs.readFile(jobs.dataFile(id),'utf8')
  assert.equal((await approvePrivate({},'VENTAS')).status,403)
  assert.equal((await approvePrivate({},'')).status,401)
  for(const data of [{checked:false},{digest:hash('otro')},{publish:true}])
    assert.equal((await approvePrivate(data)).status,409)
  assert.equal((await jobs.retakes())[0].approvedAt,null)
  const response=await approvePrivate()
  assert.equal(response.status,200)
  const decision=await response.json()
  assert.equal(decision.privateOnly,true)
  assert.ok(decision.approvedAt>0)
  const reloaded=queue(deps)
  const accepted=(await reloaded.retakes())[0]
  assert.equal(accepted.approvedAt,decision.approvedAt)
  assert.equal(accepted.expires,source.created+7*86400000)
  assert.equal((await (await approvePrivate({},'ADMIN')).json()).approvedAt,decision.approvedAt)
  assert.equal(await fs.readFile(jobs.dataFile(id),'utf8'),originalBefore)
  await write(copy+'/resultado.json',{...checked,privateOnly:true,digest:hash('nuevo'),quality:{...quality,video:hash('nuevo')}})
  assert.equal((await jobs.retakes())[0].approvedAt,null)
  assert.equal((await approvePrivate()).status,409)
  await write(copy+'/resultado.json',{...checked,privateOnly:true})
  await fs.writeFile(copy+'/video.mp4','distinto')
  assert.equal((await approvePrivate()).status,409)
  assert.equal((await request('/correcciones/'+job.cut+'/'+digest,'PRODUCTOR')).status,409)
  await write(copy+'/origen.json',{...source,created:1})
  assert.equal((await approvePrivate()).status,409)
  assert.deepEqual(await jobs.retakes(true),[])
  await assert.rejects(fs.access(copy+'/video.mp4'))
  assert.equal(await fs.readFile(folder+'/video.mp4','utf8'),'video')
  assert.equal((await approve({publish:true})).status,403)
  assert.equal((await approve({})).status,200)
  assert.equal((await approve({})).status,409)
  assert.equal((await jobs.load(id)).job.upload,undefined)
  deps.pool.rows=[]
  assert.equal((await request(movie,'PRODUCTOR')).status,409)
})
test('OAuth simulado rechaza estados ajenos y cifra el acceso persistente',async t=>{
  const {privateDir}=await setup(t),key=randomBytes(32)
  const g=google(privateDir,key)
  assert.throws(()=>g.begin({installed:{}},'test'))
  const url=g.begin({web:{client_id:'test.apps.googleusercontent.com',client_secret:'simulacion',redirect_uris:[redirect]}},'test')
  await assert.rejects(g.finish({state:'invalido',code:'codigo'}))
  const state=new URL(url).searchParams.get('state')
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('channels')?
    {items:[{id:'canal',snippet:{title:'Prueba'}}]}:{refresh_token:'prueba-secreta',access_token:'temporal'}))
  await g.finish({state,code:'codigo'})
  await assert.rejects(g.finish({state,code:'codigo'}))
  assert.equal((await google(privateDir,key).info()).id,'canal')
  assert.equal((await fs.readFile(privateDir+'/google.bin','utf8')).includes('prueba-secreta'),false)
  await assert.rejects(g.authorize('otro'))
  await g.disconnect()
  assert.equal(await g.info(),null)
})

test('Montaje aprende solo de elecciones manuales aprobadas con la misma huella y especie',async t=>{
  const deps=await setup(t),q=queue(deps)
  for(let i=0;i<9;i++){
    const key=hash(String(i)),cut='test-'+i
    await fs.mkdir(path.join(deps.root,cut))
    await write(path.join(deps.privateDir,key+'.json'),{actor:i===5?null:'editor',cut,
      species:i===6?'Perro':'Gato',choice:'lectura',approval:i===7?null:{at:i,hash:key}})
    await write(path.join(deps.root,cut,'resultado.json'),{state:'revisar',digest:i===8?'otro':key,style:'lectura'})
  }
  await q.sync()
  const {folder}=await q.load(id)
  const input=await read(folder+'/entrada.json')
  assert.equal(input.automatic,true)
  assert.deepEqual(input.preference,{count:5,votes:5,style:'lectura'})
  const team=[{role:'Montaje',decision:'Lectura'}]
  await write(folder+'/resultado.json',{state:'revisar',team})
  assert.deepEqual((await q.list()).jobs[0].team,team)
  await q.create(row,'normal','editor')
  const manual=await read((await q.load(id)).folder+'/entrada.json')
  assert.equal(manual.automatic,false)
  assert.equal(manual.preference,null)
})

test('Un corte nuevo recibe los ajustes vigentes',async t=>{
  const deps=await setup(t),q=queue(deps)
  const values={review:'strict',photos:'full',pace:'lectura',refs:4,audio:'soft'}
  await q.configure({version:0,values},'admin')
  await q.sync()
  const {folder}=await q.load(id)
  const input=await read(folder+'/entrada.json')
  assert.deepEqual(input.policy,values)
  assert.equal(input.policyVersion,1)
})

test('API de video valida los catálogos, cifra las claves y mantiene la producción local',async t=>{
  const {privateDir}=await setup(t)
  const master=randomBytes(32)
  const openai='sk-proj-'+randomBytes(24).toString('hex')
  const claude='sk-ant-'+randomBytes(24).toString('hex')
  const calls=[]
  const fake=async(url,options)=>{
    calls.push({url,options})
    return {ok:true,json:async()=>({data:[{id:'modelo-test'}]})}
  }
  const store=providers(privateDir,master,fake)
  const update=body=>store.update(body,'admin')
  const result=await update({version:0,action:'connect',provider:'openai',key:openai})
  assert.equal(calls[0].url,'https://api.openai.com/v1/models')
  assert.equal(calls[0].options.headers.Authorization,'Bearer '+openai)
  assert.equal(calls[0].options.body,undefined)
  assert.equal(calls[0].options.redirect,'error')
  assert.equal(JSON.stringify(result).includes(openai),false)
  assert.equal((await fs.readFile(privateDir+'/proveedores-video.bin','utf8')).includes(openai),false)
  await update({version:1,action:'connect',provider:'claude',key:claude})
  assert.equal(calls[1].options.headers['x-api-key'],claude)
  await assert.rejects(update({version:2,action:'assign',assignments:{quality:{provider:'openai',model:'otro'}}}))
  const assignments={quality:{provider:'openai',model:'modelo-test'}}
  await update({version:2,action:'assign',assignments})
  assert.deepEqual((await providers(privateDir,master,fake).info()).assignments,assignments)
  await assert.rejects(providers(privateDir,master,async()=>({ok:false,status:401})).update({version:3,action:'refresh',provider:'openai'},'user'))
  await update({version:3,action:'refresh',provider:'openai'})
  assert.equal(calls[2].options.headers.Authorization,'Bearer '+openai)
  await assert.rejects(update({version:3,action:'remove',provider:'openai'}))
  const state=await update({version:4,action:'remove',provider:'openai'})
  assert.deepEqual(state.assignments,{})
  assert.deepEqual(Object.keys(state.accounts),['claude'])
  assert.equal(calls.length,3)
})

import {eligible,model,pilot,switches} from '../orbit-backend/src/cine-operacion.js'
test('El corte de activación excluye históricos y requiere el interruptor exclusivo',async()=>{
  const start='2026-12-16T10:00:00Z'
  assert.equal(eligible({},start),false)
  assert.equal(eligible({createdAt:'2026-12-16T09:59:59Z'},start),false)
  assert.equal(eligible({createdAt:'2026-12-16T10:00:01Z'},start),true)
  assert.equal(eligible({createdAt:start},undefined),false)
  assert.equal(idFor({...row,createdAt:start}),id)
  assert.equal(revision({...row,createdAt:start}),revision(row))
  for(const general of [true,false]){
    const pool={query:async()=>({rows:[{clave:'envio_automatico_activo',valor:general},{clave:'envio_estudio_activo',valor:true}]})}
    assert.equal(await switches(pool),!general)
  }
})
test('Piloto persistente, solo métricas, diez intentos incluso ante fallos',async t=>{
  const {privateDir}=await setup(t)
  const sent=[]
  const result={name:'NO_ENVIAR',warnings:['NO_ENVIAR'],state:'revisar',seconds:75,quality:{shots:10,samples:150,rmsDb:-16,maxDifference:1}}
  const api=async body=>{
    sent.push(body)
    if(sent.length===1)throw Error()
    return {model,content:[{type:'text',text:'Revisar'}],usage:{input_tokens:120,output_tokens:50}}
  }
  for(let n=0;n<13;n++){
    const p=pilot(privateDir,api)
    await p.review(String(n),result)
    await p.review(String(n),result)
  }
  assert.equal(sent.length,10)
  assert.ok(!JSON.stringify(sent).includes('NO_ENVIAR'))
  assert.equal((await pilot(privateDir,api).ledger())[0].state,'sin confirmar')
})

import {videoRows,youtubeLink} from '../src/pages/cineEstados.mjs'
import {deliveryBoard} from '../orbit-backend/src/cine-api.js'
test('El gestor solo marca entregas vigentes y con productos completos',()=>{
  const link='https://youtu.be/abcdefghijk'
  const s={servicio_id:service,mascota:'Sol',esperadas:['VIDEO','SHORT'],piezas:[{tipo:'VIDEO',estado:'PUBLICADO',url_publica:link}],envios:[]}
  const board={automatic:true,deliveries:{[service]:'LISTO'}}
  const entry=()=>videoRows([s],[{service,id,state:'revisar'}],board)[0]
  assert.equal(entry().group,'waiting')
  assert.equal(entry().job,null)
  assert.equal(entry().url,'https://www.youtube.com/watch?v=abcdefghijk')
  assert.equal(youtubeLink('https://youtube.com.fake.org/watch?v=abcdefghijk'),'')
  s.piezas.push({tipo:'SHORT',estado:'PUBLICADO',url_publica:link})
  assert.equal(entry().group,'ready')
  delete board.deliveries[service]
  assert.equal(entry().group,'complete')
  s.envios.push({estado:'ERROR'})
  assert.equal(entry().group,'issue')
  s.envios.push({estado:'ENVIADO'})
  assert.equal(entry().group,'sent')
  assert.equal(videoRows([], [{service,id,state:'revisar',privateOnly:true}],board)[0].group,'review')
})
test('Consulta de entrega solo lee, exige autorización y comprueba el enlace',async t=>{
  const deps=await setup(t)
  const {especie,...selection}=row
  const url='https://www.youtube.com/watch?v=abcdefghijk'
  const start='2026-01-01T00:00:00Z',createdAt='2026-03-01T00:00:00Z'
  const delivery={servicio_id:service,item_id:item,aprobado_por:'actor',estado:'ESPERA',video_url:url,
    revision:revision(selection),created_at:new Date(createdAt)}
  deps.pool.query=async sql=>{
    assert.match(sql.trim(),/^SELECT/)
    if(sql.includes('SELECT clave'))return {rows:[{clave:'envio_automatico_activo',valor:false},{clave:'envio_estudio_activo',valor:true}]}
    if(sql.includes('FROM public.estudio_entregas'))return {rows:[delivery]}
    return {rows:[{pedido:selection}]}
  }
  const status=async()=> (await deliveryBoard({...deps,enabled:true,start,prepare:async()=>({ok:true,enlaces:[{tipo:'VIDEO',url}]})})).deliveries[service]
  assert.equal(await status(),'REVISAR')
  await write(deps.privateDir+'/entrega-'+service+'.json',{evidence:'consentimiento',channel:'test',actor:'actor',url,createdAt,at:Date.parse(createdAt)})
  assert.equal(await status(),'LISTO')
  delivery.revision='otra'
  assert.equal(await status(),'REVISAR')
})

import {maintain,library,remember,expires} from '../orbit-backend/src/cine-archivo.js'
test('Cortes temporales, aprobación vencida y regeneración solo bajo demanda',async t=>{
  const deps=await setup(t),q=queue(deps)
  await q.sync()
  const {folder,job}=await q.load(id)
  const r={state:'revisar',digest:hash('test'),quality:{shots:11},updated:Date.now()/1000,privateOnly:true}
  await write(folder+'/resultado.json',r)
  await fs.writeFile(folder+'/video.mp4','test')
  await q.clean(id)
  assert.equal(await fs.readFile(folder+'/video.mp4','utf8'),'test')
  await assert.rejects(fs.stat(folder+'/0.img'))
  assert.equal(expires({...job,temporary:false},r),null)
  job.approval={hash:r.digest}
  await write(q.dataFile(id),job)
  r.updated-=8*86400
  await write(folder+'/resultado.json',r)
  await q.sync()
  await assert.rejects(fs.stat(folder+'/video.mp4'))
  assert.equal((await q.list()).jobs[0].state,'caducado')
  await q.sync()
  assert.equal((await q.load(id)).job.cut,job.cut)
  await q.create(row,'normal','actor')
  const next=(await q.load(id)).job
  assert.notEqual(next.cut,job.cut)
  assert.equal(next.approval,undefined)
})
test('Conservar durante carga incierta y liberar al confirmar publicación y registro',async t=>{
  const deps=await setup(t),q=queue(deps)
  await q.sync()
  const {folder,job}=await q.load(id)
  const result={state:'revisar',digest:hash('test'),quality:{shots:11},updated:1}
  job.upload={state:'procesando',url:'https://www.youtube.com/watch?v=abcdefghijk'}
  job.approval={hash:result.digest}
  await fs.writeFile(folder+'/video.mp4','test')
  let rowCount=0
  const check=()=>maintain({...deps,pool:{query:async()=>({rowCount})},job,result,write,read,save:async()=>{}})
  await check()
  assert.equal(await fs.readFile(folder+'/video.mp4','utf8'),'test')
  job.upload.state='publicado'
  await check()
  assert.equal(await fs.readFile(folder+'/video.mp4','utf8'),'test')
  rowCount=1
  await check()
  await assert.rejects(fs.stat(folder+'/video.mp4'))
  assert.equal(job.mediaReleased,'publicado')
})
test('Biblioteca sin fotos, nombres ni campos adicionales',async t=>{
  const {root}=await setup(t)
  const code='v2-canino-cocker--1-0-0'
  const profile={code,shape:[1,1,1,-1],mask:0,bib:0}
  await remember(root,{...profile,name:'Milly',photo:'private'},write)
  await remember(root,{...profile,code:'../../bad'},write)
  assert.equal(await library(root),1)
  assert.deepEqual(await read(root+'/modelos/perfiles/'+code+'.json'),profile)
})
test('El corte anterior se elimina solo tras verificar el reemplazo',async t=>{
  const deps=await setup(t),q=queue(deps)
  await q.sync()
  const {folder}=await q.load(id)
  await fs.writeFile(folder+'/video.mp4','viejo')
  await write(folder+'/resultado.json',{state:'revisar',digest:hash('viejo')})
  await q.create(row,'normal','actor')
  const next=await q.load(id)
  await q.clean(id)
  assert.equal(await fs.readFile(folder+'/video.mp4','utf8'),'viejo')
  await fs.writeFile(next.folder+'/video.mp4','nuevo')
  await write(next.folder+'/resultado.json',{state:'revisar',quality:{shots:11},digest:hash('nuevo')})
  await q.clean(id)
  await assert.rejects(fs.stat(folder+'/video.mp4'))
  assert.equal(await fs.readFile(next.folder+'/video.mp4','utf8'),'nuevo')
})
