import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cuentas, eventosMeta, enviar, leerComentarioFacebook } from '../src/redes/canales.js'
import { clasificar } from '../src/redes/valeria.js'
import { guardar, paso } from '../src/redes/cola.js'

const config=cuentas({REDES_META_SECRET:'prueba',REDES_META_VERIFY:'prueba',REDES_PAGINA_BOGOTA:'prueba',
  REDES_FB_BOGOTA_DESDE:new Date(Date.now()-3600000).toISOString(),REDES_FB_BOGOTA_ENVIAR:'1'})
const fb=config[0]
const fecha=Math.floor(Date.now()/1000)-10
const texto='¿Qué servicios ofrecen?'
function aviso(id='123456_456789',otros={}) {
  return eventosMeta({object:'page',entry:[{id:fb.id,time:fecha,changes:[{field:'feed',value:{
    item:'comment',verb:'add',comment_id:id,created_time:fecha,from:{id:'1234567890'},...otros
  }}]}]},config)[0]
}
const original={id:aviso().externo,message:texto,created_time:new Date(fecha*1000).toISOString(),
  comment_count:0,is_hidden:false,can_comment:true}

function simular(t) {
  const estado={actual:original,envios:[],pagina:fb.id,lecturas:0}
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(opts.method==='POST'){
      estado.envios.push([url,JSON.parse(opts.body)])
      return Response.json({id:'123456_777777'})
    }
    if(url.includes('/me?'))return Response.json({id:estado.pagina})
    estado.lecturas++
    if(!estado.actual)return Response.json({error:{code:10}},{status:403})
    return Response.json(estado.actual)
  })
  return estado
}

test('Facebook recupera solo texto verificable del mismo comentario raíz y página',async t=>{
  const g=simular(t),m=aviso()
  assert.equal(m.texto,'')
  assert.equal(m.adjunto,true)
  assert.equal(await leerComentarioFacebook(fb,m),texto)
  for (const datos of [{id:'99999'},{from:{id:fb.id}},{parent:{id:'1'}},{attachment:{type:'photo'}},
    {comment_count:1},{can_comment:false},{is_hidden:true},{message:' '},{message:'x'.repeat(6001)},
    {created_time:'2025-01-01T00:00:00Z'},{is_hidden:undefined},{comment_count:undefined}]) {
    g.actual={...original,...datos}
    await assert.rejects(leerComentarioFacebook(fb,m),{estado:'REVISION'})
  }
  const previas=g.lecturas
  for (const dato of [{tipo:'DM'},{autor:''},{autor:fb.id},{cuenta:'FB_MEMORIALES'},
    {canal:'INSTAGRAM'},{externo:'me'},{externo:'123?x=1'}]) {
    await assert.rejects(leerComentarioFacebook(fb,{...m,...dato}),{estado:'REVISION'})
  }
  assert.equal(g.lecturas,previas)
})

test('Facebook vuelve a leer antes de publicar y se detiene si el comentario cambió', async t=>{
  const g=simular(t)
  const m={...aviso(undefined,{message:texto}),respuesta:clasificar({texto,tipo:'COMENTARIO'}).texto}
  for(const actual of [null,{...original,comment_count:1},{...original,message:'Otra pregunta'},
    {...original,attachment:{}},{...original,parent:{id:'1'}}]){
    g.actual=actual
    await assert.rejects(enviar(fb,m),{estado:'REVISION'})
  }
  assert.equal(g.envios.length,0)
  g.actual=original
  g.pagina='otra'
  await assert.rejects(enviar(fb,m),/no corresponde/)
  assert.equal(g.envios.length,0)
})

test('Cola real con Facebook simulado, aviso sin texto, duplicado y revisión segura',
  {skip:!process.env.PGLITE_PATH},async t=>{
    const {PGlite}=await import(process.env.PGLITE_PATH)
    const pg=new PGlite()
    t.after(()=>pg.close())
    await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated;')
    for(const nombre of ['252_redes','255_redes_youtube']){
      await pg.exec(await readFile(new URL('../../migrations/'+nombre+'.sql',import.meta.url),'utf8'))
    }
    await pg.exec(`CREATE TABLE public.roles_personal(id int,nombre text);
      CREATE TABLE public.personal(id uuid,rol_principal_id int,activo boolean);
      CREATE TABLE public.notificaciones(para_personal_id uuid,tipo text,titulo text,mensaje text,datos jsonb);`)
    const db={query:async(sql,params)=>{
      const r=await pg.query(sql,params)
      return {...r,rowCount:r.affectedRows||r.rows.length}
    }}
    const g=simular(t)
    const avanzar=()=>paso(db,config,clasificar)
    const fila=async()=> (await pg.query('SELECT * FROM redes_mensajes ORDER BY id DESC LIMIT 1')).rows[0]
    assert.ok(await guardar(db,aviso()))
    assert.equal(await guardar(db,aviso()),false)
    await avanzar()
    const listo=await fila()
    assert.equal(listo.texto,texto)
    assert.equal(listo.adjunto,false)
    assert.equal(listo.estado,'LISTO')
    assert.equal(listo.categoria,'INFORMACION')
    await avanzar()
    assert.equal((await fila()).estado,'ENVIADO')
    assert.equal(g.envios.length,1)
    assert.match(g.envios[0][0],/123456_456789\/comments$/)
    assert.match(g.envios[0][1].message,/573193585508/)
    assert.equal(g.lecturas,2)
    assert.equal(await guardar(db,aviso()),false)
    for(const [n,datos] of [null,{attachment:{}},{message:'Tengo una queja'},{comment_count:1},
      {message:'¿Dónde está mi caso?'},{is_hidden:true}].entries()){
      const id='123456_'+(900000+n)
      g.actual=datos && {...original,id,...datos}
      await guardar(db,aviso(id))
      await avanzar()
      assert.equal((await fila()).estado,'REVISION')
    }
    const id='123456_990000'
    g.actual={...original,id}
    await guardar(db,aviso(id))
    await avanzar()
    g.actual.comment_count=1
    await avanzar()
    assert.equal((await fila()).estado,'REVISION')
    assert.equal(g.envios.length,1)
  })
