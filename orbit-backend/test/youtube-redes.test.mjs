import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cuentas, enviar } from '../src/redes/canales.js'
import { canalYoutube as id, consultarYoutube } from '../src/redes/youtube.js'
import { proponer } from '../src/redes/valeria.js'
import { guardar, paso, recuperar } from '../src/redes/cola.js'

const scope = 'https://www.googleapis.com/auth/youtube.force-ssl'
const config = cuentas({REDES_YOUTUBE_CLIENT_ID:'local',REDES_YOUTUBE_CLIENT_SECRET:'local',
  REDES_YOUTUBE_REFRESH:'local',REDES_YOUTUBE_DESDE:new Date(Date.now()-3600000).toISOString(),
  REDES_YOUTUBE_ENVIAR:'1'})
const c = config.find(x=>x.canal==='YOUTUBE')
const ahora = new Date().toISOString()
function hilo(n,mod={},extra={}) {
  return {id:'hilo'+n,snippet:{channelId:id,videoId:'video',canReply:true,totalReplyCount:0,
    topLevelComment:{id:'mensaje'+n,snippet:{textDisplay:'Muchas gracias',channelId:id,
      authorChannelId:{value:'visitante'},publishedAt:ahora,...mod}},...extra}}
}
function simular(t,h) {
  const api = {publicados:[],canal:id,scope,items:[h],h}
  t.mock.method(globalThis,'fetch',async (url,op)=>{
    const {pathname,searchParams:q}=new URL(url)
    if (pathname==='/token') return Response.json({access_token:'prueba',scope:api.scope})
    if (pathname.endsWith('/channels')) return Response.json({items:[{id:api.canal}]})
    if (pathname.endsWith('/commentThreads')) {
      if (q.has('id')) return Response.json({items:[api.h]})
      assert.equal(q.get('allThreadsRelatedToChannelId'),id)
      assert.equal(q.get('moderationStatus'),'published')
      return Response.json(q.has('pageToken')?{items:api.mas}:{items:api.items,nextPageToken:api.mas?'siguiente':undefined})
    }
    assert.equal(pathname,'/youtube/v3/comments')
    assert.equal(op.method,'POST')
    const {snippet}=JSON.parse(op.body)
    api.publicados.push(snippet)
    if (api.timeout) throw Error('simulado')
    return Response.json({id:'r1',snippet:{...snippet,authorChannelId:{value:id}}})
  })
  return api
}

test('YouTube solo lee el canal oficial, ignora comentarios anteriores, del canal y ya atendidos', async t=>{
  const api=simular(t,hilo(1))
  const contestado=hilo(6,{},{totalReplyCount:1})
  contestado.replies={comments:[{snippet:{authorChannelId:{value:id}}}]}
  api.items.push(hilo(2,{publishedAt:'2020-01-01'}),hilo(3,{authorChannelId:{value:id}}),
    hilo(4,{},{channelId:'otro'}),hilo(5,{moderationStatus:'heldForReview'}),contestado)
  api.mas=[hilo(7,{},{totalReplyCount:1}),hilo(8,{},{canReply:false}),hilo(9,{textDisplay:'Mal servicio'}),
    hilo(10,{textDisplay:'¿Es el de mi mascota?'}),hilo(11,{},{videoId:undefined})]
  const guardados=[]
  await consultarYoutube(c,c.desde,m=>guardados.push(m))
  assert.deepEqual(guardados.map(m=>m.externo),[1,7,8,9,10].map(n=>'mensaje'+n))
  for (const m of guardados) assert.equal((await proponer(m)).automatica,m.externo==='mensaje1')
  api.canal='otro'
  await assert.rejects(consultarYoutube(c,c.desde,()=>{}),/no corresponde/)
  api.scope+=' extra'
  await assert.rejects(consultarYoutube(c,c.desde,()=>{}),/permiso/)
  assert.equal(api.publicados.length,0)
})

test('YouTube verifica el hilo original antes de responder y no repite entregas inciertas',async t=>{
  const api=simular(t,hilo(1))
  let m
  await consultarYoutube(c,c.desde,v=>{m={...v,respuesta:'Un abrazo.'}})
  assert.equal(await enviar(c,m),'r1')
  assert.deepEqual(api.publicados,[{parentId:'mensaje1',textOriginal:'Un abrazo.'}])
  for (const distinto of [hilo(2),hilo(1,{textDisplay:'Queja'}),hilo(1,{authorChannelId:{value:id}}),
    hilo(1,{},{canReply:false}),hilo(1,{},{channelId:'otro'})]) {
    api.h=distinto
    await assert.rejects(enviar(c,m),{estado:'VERIFICAR'})
  }
  api.h=hilo(1,{},{totalReplyCount:1})
  await assert.rejects(enviar(c,m),{estado:'REVISION'})
  await assert.rejects(enviar(c,{...m,revisado_por:'admin'}),{estado:'VERIFICAR'})
  api.h.replies={comments:[{snippet:{authorChannelId:{value:id}}}]}
  await assert.rejects(enviar(c,{...m,revisado_por:'admin'}),{estado:'VERIFICAR'})
  assert.equal(api.publicados.length,1)
  api.h=hilo(1)
  api.timeout=true
  await assert.rejects(enviar(c,m),{estado:'VERIFICAR'})
  assert.equal(api.publicados.length,2)
})

test('SQL efímero conserva las otras redes, deduplica YouTube y deriva conversaciones y repeticiones',{skip:!process.env.PGLITE_PATH},async t=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const pg=new PGlite()
  t.after(()=>pg.close())
  await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated;')
  for(const nombre of ['252_redes','255_redes_youtube','255_redes_youtube']){
    await pg.exec(await readFile(new URL('../../migrations/'+nombre+'.sql',import.meta.url),'utf8'))
  }
  await pg.exec(`CREATE TABLE public.roles_personal(id int, nombre text);
    CREATE TABLE public.personal(id uuid,rol_principal_id int,activo boolean);
    CREATE TABLE public.notificaciones(para_personal_id uuid,tipo text,titulo text,mensaje text,datos jsonb);
    INSERT INTO public.roles_personal VALUES(1,'PRODUCTOR');
    INSERT INTO public.personal VALUES(gen_random_uuid(),1,true);`)
  const db={query:async(sql,val)=>{
    const r=await pg.query(sql,val)
    return {...r,rowCount:r.affectedRows || r.rows.length}
  }}
  const api=simular(t,hilo(1))
  api.items.push(hilo(2),hilo(3,{textDisplay:'Muy mal'}),hilo(4,{},{totalReplyCount:1}))
  for(let i=0;i<2;i++)await consultarYoutube(c,c.desde,m=>guardar(db,m))
  for(let i=0;i<12;i++)if(!await paso(db,config))break
  assert.deepEqual((await pg.query('SELECT estado FROM redes_mensajes ORDER BY id')).rows.map(r=>r.estado),
    ['ENVIADO','REVISION','REVISION','REVISION'])
  assert.equal(api.publicados.length,1)
  assert.equal((await pg.query('SELECT * FROM notificaciones')).rows.length,3)
  await pg.exec("UPDATE redes_mensajes SET creado=now()-interval '29 days'")
  await recuperar(db)
  assert.equal((await pg.query('SELECT * FROM redes_mensajes')).rows.length,0)
})
