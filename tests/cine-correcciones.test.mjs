import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {hash,idFor,write,queue} from '../orbit-backend/src/cine-cola.js'
import {correcciones} from '../orbit-backend/src/cine-correcciones.js'

const old='https://www.youtube.com/watch?v=AAAABBB1234',video='VVVVCCC1234'
const url='https://www.youtube.com/watch?v='+video
const account={id:'canal'},actor=randomUUID()
const setupSQL=`
CREATE TABLE config_operativa(modulo text default 'DIGITALES',clave text,valor jsonb);
INSERT INTO config_operativa(clave,valor) VALUES('recordatorios_tipo','{"VIDEO":"v"}'),
  ('calidad_desde','"2026-01-01"'),('youtube_publico_desde','"2026-01-02"');
CREATE TABLE recordatorios(id text,campos_texto jsonb,max_fotos int);
INSERT INTO recordatorios VALUES('v','[]',5);
CREATE TABLE servicios(id uuid,estado text,mascota_id text,fecha_imagenes_recibidas date,created_at timestamptz);
CREATE TABLE mascotas(id_mascota text,cliente_id text,nombre text,raza text,especie_id text);
INSERT INTO mascotas VALUES('m','f','Luna',NULL,'g');
CREATE TABLE especies(id text,nombre text);
INSERT INTO especies VALUES('g','Gato');
CREATE TABLE servicio_recordatorios(servicio_id uuid,recordatorio_id text,id uuid,imagenes_cliente_urls jsonb,
 datos_cliente jsonb,origen text,estado text);
CREATE TABLE digitales_envios(servicio_id uuid,estado text);
CREATE TABLE piezas_digitales(id text,servicio_id uuid,tipo text,estado text,plataforma text,url_publica text,
 control_auto jsonb,aprobado_por uuid,publicado_por uuid,aprobado_en timestamptz,publicado_en timestamptz,
 updated_at timestamptz,publicado_auto boolean,error text);
CREATE TABLE autorizaciones_datos(id text,servicio_id uuid,cliente_id text,origen text,medio text,accion text,
 politica_version text,finalidades text[],created_at timestamptz);
CREATE TABLE calidad_digital(servicio_id uuid,tipo text,estado text,externo text,corte text,actualizado timestamptz,detalle text);
CREATE TABLE estudio_entregas(servicio_id uuid,estado text,video_url text,actualizado timestamptz);
`
test('La corrección requiere una nueva decisión explícita y conserva el enlace hasta verificar YouTube',
  {skip:!process.env.PGLITE_PATH},async t=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const pg=new PGlite()
  const dir=await mkdtemp(join(tmpdir(),'correcciones-'))
  t.after(async()=>{await pg.close();await rm(dir,{recursive:true,force:true})})
  const root=dir+'/cola',privateDir=dir+'/privado'
  await mkdir(privateDir)
  await pg.exec(setupSQL)
  let pending
  const pool={query:async(...args)=>{
    const result=await pg.query(...args)
    return {...result,rowCount:result.affectedRows}
  },connect:async()=>({...pool,release:()=>pending?.resolve()})}
  const jobs=queue({root,privateDir,pool})
  const service=randomUUID(),item=randomUUID(),cut=randomUUID(),digest=hash('prueba')
  const row={service,item,name:'Luna',fields:[],expected:5,received:'2026-02-03',copies:1,especie:'Gato',
    urls:[1,2,3,4,5].map(n=>'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+service+'/'+item+'/'+n+'.jpg'),
    words:{Cualidad:['a','b','c','d','e'],'Frase o leyenda':['Te amo','Mi Luna']}}
  const id=idFor(row),hashes=row.urls.map(hash),folder=root+'/.correcciones/'+cut
  await mkdir(folder,{recursive:true})
  await write(jobs.dataFile(id),{service,cut,hashes,breed:null,species:'Gato'})
  await write(folder+'/origen.json',{id,cut,created:Date.now()})
  await write(folder+'/entrada.json',{privateOnly:true,hashes,breed:null,species:'Gato',name:'Luna',
    qualities:row.words.Cualidad,texts:row.words['Frase o leyenda']})
  const presence=['title','quote','quote','end'].map((style,i)=>({style,scene:[1,4,8,9][i],area:203,match:.98}))
  const quality={shots:9,presence,video:digest,sources:hash(hashes.join('|'))}
  const result={privateOnly:true,state:'revisar',digest,quality,character:'felino',model:'gato'}
  await write(folder+'/resultado.json',result)
  await writeFile(folder+'/video.mp4','prueba')
  await pg.query("INSERT INTO servicios VALUES($1,'EN_PRODUCCION','m','2026-02-03','2026-02-01')",[service])
  await pg.query("INSERT INTO servicio_recordatorios VALUES($1,'v',$2,$3,$4,'PLAN','EN_PROCESO')",
    [service,item,JSON.stringify(row.urls),JSON.stringify(row.words)])
  await pg.query("INSERT INTO piezas_digitales VALUES('p',$1,'VIDEO','PUBLICADO','YOUTUBE',$2),('s',$1,'SHORT','PUBLICADO','YOUTUBE','short')",[service,old])
  await pg.query(`INSERT INTO autorizaciones_datos VALUES('a',$1,'f','PORTAL_FOTOS','PORTAL_WEB','AUTORIZA','1.1','{SERVICIO}','2026-02-03')`,[service])
  const movie=async()=> (await pg.query("SELECT * FROM piezas_digitales WHERE tipo='VIDEO'")).rows[0]
  const fileHash=async file=>hash(await readFile(file))
  const c=(await jobs.retakes())[0]
  let puts=0,verifyCount=0,mode='before'
  const google={info:async()=>account,authorize:async()=>({}),verify:async(channel,target,privacy)=>{
    assert.equal(channel,account.id)
    if(privacy==='anterior')assert.equal(target,old)
    else{assert.equal(target,url);assert.equal(privacy,'public');verifyCount++}
  },publish:async(auth,file,name,channel,kids,progress,check,privacy)=>{
    assert.equal(name,'Luna');assert.equal(channel,account.id);assert.equal(kids,false)
    if(mode==='before')throw new Error('Antes de enviar')
    await check()
    assert.equal(privacy,'public')
    puts++
    await progress(video)
    assert.equal((await movie()).url_publica,old)
    throw new Error('Confirmación pendiente')
  }}
  const api=()=>correcciones({pool,jobs,root,privateDir,google,enabled:true,digest:fileHash})
  const changes=api()
  const status=async()=> (await changes.status(c,account)).publication
  const granted=async()=>{const s=await status();return {digest,checked:true,onlyPet:true,publish:true,revision:s.revision,privacy:s.privacy}}
  await jobs.approveRetake(cut,{digest,checked:true,publish:false},actor,fileHash)
  assert.equal(puts,0)
  assert.equal((await status()).state,'bloqueada')
  await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.3', finalidades='{VIDEO_YOUTUBE}'")
  const unlisted=await granted()
  assert.equal(unlisted.privacy,'unlisted')
  await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.4', finalidades='{VIDEO_YOUTUBE_PUBLICO}'")
  const body=await granted()
  assert.equal(body.privacy,'public')
  await assert.rejects(changes.start(cut,unlisted,actor))
  for(const invalid of [{publish:false},{checked:false},{onlyPet:false},{digest:hash('x')},{privacy:'unlisted'}])
    await assert.rejects(changes.start(cut,{...body,...invalid},actor))
  await write(folder+'/resultado.json',{...result,template:'retrato-privado'})
  await assert.rejects(changes.start(cut,body,actor))
  await write(folder+'/resultado.json',result)
  await writeFile(folder+'/video.mp4','otro')
  await assert.rejects(changes.start(cut,body,actor))
  await writeFile(folder+'/video.mp4','prueba')
  await pg.exec("UPDATE mascotas SET nombre='Otro'")
  await assert.rejects(changes.start(cut,body,actor))
  await pg.exec("UPDATE mascotas SET nombre='Luna'")
  const run=async(change,options)=>{
    pending=Promise.withResolvers()
    await change.start(cut,options,actor)
    await pending.promise
  }
  await run(changes,body)
  assert.equal((await status()).state,'lista')
  assert.equal(puts,0)
  mode='unknown'
  await run(changes,body)
  assert.equal(puts,1)
  assert.equal((await status()).state,'verificar')
  assert.equal((await movie()).url_publica,old)
  await assert.rejects(api().start(cut,body,actor))
  const retry={...body,verifyOnly:true}
  await pg.exec("UPDATE autorizaciones_datos SET accion='REVOCA'")
  await assert.rejects(api().start(cut,retry,actor))
  await pg.exec("UPDATE autorizaciones_datos SET accion='AUTORIZA'")
  await pg.query("INSERT INTO digitales_envios VALUES($1,'ENVIADO')",[service])
  await assert.rejects(api().start(cut,retry,actor))
  await pg.exec('DELETE FROM digitales_envios')
  await run(api(),retry)
  assert.equal(verifyCount,1)
  assert.equal((await status()).state,'publicada')
  assert.equal((await movie()).url_publica,url)
  assert.equal((await movie()).control_auto.anterior,old)
  assert.equal((await movie()).publicado_por,actor)
  assert.equal((await pg.query("SELECT url_publica FROM piezas_digitales WHERE tipo='SHORT'")).rows[0].url_publica,'short')
  assert.equal((await pg.query("SELECT * FROM digitales_envios")).rows.length,0)
  await assert.rejects(api().start(cut,retry,actor))
  assert.equal(puts,1)

  // Segunda versión. La aprobación inicia una sola carga oculta aunque se pulse dos veces.
  const next=randomUUID(),nextDir=root+'/.correcciones/'+next
  await mkdir(nextDir)
  await write(jobs.dataFile(id),{service,cut:next,hashes,breed:null,species:'Gato'})
  await write(nextDir+'/origen.json',{id,cut:next,created:Date.now()})
  await writeFile(nextDir+'/entrada.json',await readFile(folder+'/entrada.json'))
  await write(nextDir+'/resultado.json',result)
  await writeFile(nextDir+'/video.mp4','prueba')
  await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.3',finalidades='{VIDEO_YOUTUBE}'")
  await pg.query("INSERT INTO calidad_digital VALUES($1,'VIDEO','PUBLICADO',$2)",[service,video])
  await pg.query("INSERT INTO estudio_entregas VALUES($1,'ESPERA',$2)",[service,url])
  const another=(await jobs.retakes())[0],fresh=api()
  const options=async()=>{const p=(await fresh.status(another,account)).publication
    return {...body,privacy:p.privacy,revision:p.revision}}
  const approve=await options()
  assert.equal(approve.privacy,'unlisted')
  const barrier=Promise.withResolvers(),received=Promise.withResolvers()
  const otherVideo='NEWVIDEO123',nextUrl='https://www.youtube.com/watch?v='+otherVideo
  google.verify=async(channel,previous)=>assert.equal(previous,url)
  google.publish=async(auth,file,name,ch,kids,progress,check,privacy)=>{
    await check()
    assert.equal(privacy,'unlisted')
    puts++
    await progress(otherVideo)
    received.resolve()
    await barrier.promise
    return nextUrl
  }
  pending=Promise.withResolvers()
  await fresh.start(next,approve,actor)
  await received.promise
  assert.equal((await fresh.status(another,account)).publication.state,'procesando')
  await assert.rejects(fresh.start(next,approve,actor))
  assert.equal((await movie()).url_publica,url)
  barrier.resolve()
  await pending.promise
  assert.equal((await movie()).url_publica,nextUrl)
  assert.equal((await pg.query("SELECT externo FROM calidad_digital")).rows[0].externo,otherVideo)
  assert.deepEqual((await pg.query("SELECT estado,video_url FROM estudio_entregas")).rows,
    [{estado:'REVISAR',video_url:nextUrl}])
  assert.equal(puts,2)
})
