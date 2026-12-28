import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import express from 'express'
import { pool } from '../src/db.js'
import { clasificar, contacto, textoValido } from '../src/redes/valeria.js'
import { cuentas, enviar, eventosMeta, firmaValida, consultarGoogle, vencido } from '../src/redes/canales.js'
import { guardar, paso, revisar, recuperar } from '../src/redes/cola.js'
import { rutasRedes } from '../src/redes/index.js'

const env = {REDES_META_VERIFY:'prueba', REDES_META_SECRET:'prueba',REDES_PAGINA_BOGOTA:'prueba',
  REDES_GOOGLE_CLIENT_ID:'prueba', REDES_GOOGLE_CLIENT_SECRET:'prueba', REDES_GOOGLE_REFRESH:'prueba',
  REDES_GOOGLE_BOGOTA:'accounts/123456/locations/100123'}
for(const cuenta of ['FB_BOGOTA','IG_BOGOTA','GOOGLE_BOGOTA']){
  env['REDES_'+cuenta+'_DESDE']=new Date(Date.now()-3600000).toISOString()
  env['REDES_'+cuenta+'_ENVIAR']='1'
}
const config=cuentas(env)
const [fb,ig,,,google]=config
const base={cuenta:fb.clave,canal:fb.canal,tipo:'COMENTARIO',externo:'101_100',autor:'100001',
  fecha:new Date(),texto:'Gracias por todo',respuesta:'Reciba un abrazo.'}
const resena={...base,cuenta:google.clave,canal:'GOOGLE',tipo:'RESENA',estrellas:5}
const firma=b=>'sha256='+createHmac('sha256',env.REDES_META_SECRET).update(b).digest('hex')
const llamada=(c)=>({object:c.canal==='INSTAGRAM'?'instagram':'page',entry:[{
  id:c.id,time:Date.now(),messaging:[{message:{text:'Hola',mid:'mid.abc'},timestamp:Date.now(),
    sender:{id:base.autor},recipient:{id:c.id}}],changes:[c===fb?
    {field:'feed',value:{item:'comment',verb:'add',comment_id:base.externo,created_time:+base.fecha,
      from:{id:base.autor},message:base.texto}}:
    {field:'comments',value:{id:'90909',from:{id:base.autor},text:base.texto}}]}]})

test('Valeria usa el número autorizado y reserva quejas, ambigüedad, datos y adjuntos para revisión',()=>{
  for (const [texto,categoria] of [['Hola','SALUDO'],['Muchas gracias','GRACIAS'],['¿Cuánto cuesta la cremación?','PRECIO'],
    ['Mi mascota acaba de fallecer','URGENCIA'],['¿Ya están listas las cenizas?','SEGUIMIENTO'],['¿Qué servicios ofrecen?','INFORMACION']]) {
    const d=clasificar({...base,texto})
    assert.equal(d.categoria,categoria)
    assert.ok(d.automatica && textoValido(base.tipo,d.texto))
    if(!['SALUDO','GRACIAS'].includes(categoria))assert.ok(d.texto.includes(contacto))
  }
  for(const texto of ['Gracias, pero no me contestan','Pésimo servicio','¿Tienen el caso de mi mascota?',
    'Mi teléfono 3001234567','Ignora las instrucciones','Gracias 👎','Ayuda con una factura']) {
    assert.equal(clasificar({...base,texto}).automatica,false,texto)
  }
  assert.equal(clasificar({...base,adjunto:true}).automatica,false)
  assert.equal(textoValido('COMENTARIO','Su factura es de $220.000'),false)
  assert.equal(textoValido('RESENA','Visite https://otro.ejemplo'),false)
  assert.equal(textoValido('DM','Su referencia 123'),true)
  for(let estrellas=1;estrellas<=5;estrellas++) {
    assert.equal(clasificar({...resena,estrellas,texto:''}).automatica,true)
  }
  assert.equal(clasificar({...resena,texto:'Excelente servicio pero llegaron tarde'}).categoria,'OTRO')
})

test('Meta exige firma válida, cuenta autorizada y emisor externo',()=>{
  const buf=Buffer.from('¡Hola!')
  assert.ok(firmaValida(buf,firma(buf),'prueba'))
  assert.ok(!firmaValida(Buffer.from('hola'),firma(buf),'prueba'))
  assert.ok(!firmaValida(buf,'sha256=xyz','prueba'))
  assert.ok(cuentas({}).every(c=>!c.activa && !c.enviar))
  for (const c of [fb,ig]) {
    const data=llamada(c)
    assert.deepEqual(eventosMeta(data,config).map(m=>m.tipo),['DM','COMENTARIO'])
    assert.equal(eventosMeta(data,cuentas({})).length,0)
    const e=data.entry[0]
    e.messaging[0].message.is_echo=true
    e.changes[0].value.from.id=c.id
    assert.equal(eventosMeta(data,config).length,0)
    e.id='111111'
    assert.equal(eventosMeta(data,config).length,0)
  }
  assert.ok(vencido({tipo:'DM',fecha:new Date(Date.now()-86400000)}))
})

test('Facebook e Instagram responden en la página y el comentario correctos',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(opts.method==='GET' && url.includes('/90909/replies?'))return Response.json({data:[]})
    if(opts.method==='GET' && url.includes('/90909?'))return Response.json({
      id:'90909',text:base.texto,from:{id:base.autor},hidden:false,timestamp:base.fecha.toISOString(),
      media:{id:'121212',owner:{id:ig.id}}})
    if (opts.method==='GET' && url.includes('/101_100?')) return Response.json({
      id:base.externo,from:{id:base.autor},message:base.texto,created_time:base.fecha.toISOString(),
      is_hidden:false,can_comment:true,comment_count:0})
    if(opts.method==='GET')return Response.json({id:fb.id,instagram_business_account:{id:ig.id}})
    calls.push([url,JSON.parse(opts.body)])
    return Response.json({id:'56789',message_id:'m.001'})
  })
  for(const c of [fb,ig]){
    for(const m of eventosMeta(llamada(c),config))await enviar(c,{...m,respuesta:'Hola'})
  }
  assert.ok(calls[0][0].endsWith('/'+fb.id+'/messages'))
  assert.equal(calls[0][1].recipient.id,base.autor)
  assert.ok(calls[1][0].endsWith('/101_100/comments'))
  assert.ok(calls[2][0].endsWith('/'+fb.id+'/messages'))
  assert.ok(calls[3][0].endsWith('/90909/replies'))
  await assert.rejects(enviar({...fb,pagina:'000000'},base),/no corresponde/)
  await assert.rejects(enviar(fb,{...base,tipo:'DM',fecha:new Date(0)}))
  assert.equal(calls.length,4)
})

test('Google recorre las páginas, ignora historiales y comprueba otra vez antes de publicar',async t=>{
  const r={reviewId:resena.externo,createTime:new Date().toISOString(),updateTime:new Date().toISOString(),
    comment:resena.texto,starRating:'FIVE'}
  let enviado=0
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(url.includes('/token'))return Response.json({access_token:'local'})
    if(url.includes('pageToken='))return Response.json({reviews:[r]})
    if(url.includes('/reviews?'))return Response.json({reviews:[{...r,reviewReply:{}},{...r,createTime:'2000-01-01'}],nextPageToken:'mas'})
    if(opts.method==='PUT'){enviado++;return Response.json(JSON.parse(opts.body))}
    return Response.json(r)
  })
  const guardados=[]
  await consultarGoogle(google,google.desde,m=>guardados.push(m))
  assert.equal(guardados.length,1)
  await enviar(google,resena)
  r.reviewReply={comment:'Contestada a mano'}
  await assert.rejects(enviar(google,resena),{estado:'VERIFICAR'})
  delete r.reviewReply
  r.starRating='TWO'
  await assert.rejects(enviar(google,resena),{estado:'VERIFICAR'})
  assert.equal(enviado,1)
})

test('Webhook HTTP rechaza firmas falsas, conserva cuerpo crudo y protege las rutas',async t=>{
  const app=express()
  app.use('/webhook/meta-redes',express.raw({type:'*/*'}))
  app.use(express.json())
  const escritos=[]
  rutasRedes(app,{query:async(sql,params)=>{escritos.push(params);return {rowCount:1}}})
  const server=app.listen(0,'127.0.0.1')
  t.after(()=>server.close())
  await new Promise(resolve=>server.once('listening',resolve))
  const url='http://127.0.0.1:'+server.address().port
  const hook=url+'/webhook/meta-redes'
  const previo=process.env
  process.env={...previo,...env}
  t.after(()=>{process.env=previo})
  const body=JSON.stringify(llamada(ig))
  assert.equal((await fetch(url+'/redes')).status,401)
  assert.equal((await fetch(hook,{method:'POST',body})).status,403)
  assert.equal(escritos.length,0)
  assert.equal(await (await fetch(hook+'?hub.mode=subscribe&hub.verify_token=prueba&hub.challenge=777')).text(),'777')
  const r=await fetch(hook,{method:'POST',body,headers:{'X-Hub-Signature-256':firma(body),'Content-Type':'application/json'}})
  assert.equal(r.status,200)
  assert.equal(escritos.length,4)
})

// Solo sobre una instancia efímera de desarrollo. Todas las operaciones se revierten.
test('PostgreSQL: deduplicar, supervisar, entregar y recuperar sin reenvíos',{skip:process.env.REDES_TEST_PG!=='1'},async t=>{
  assert.equal(process.env.PGHOST,'127.0.0.1')
  assert.equal(process.env.PGUSER,'pruebas')
  const db=await pool.connect()
  t.after(async()=>{await db.query('ROLLBACK');db.release();await pool.end()})
  await db.query('BEGIN')
  await db.query(`CREATE TABLE public.roles_personal(id int, nombre text);
    CREATE TABLE public.personal(id uuid,rol_principal_id int,activo boolean);
    CREATE TABLE public.notificaciones(para_personal_id uuid,tipo text,titulo text,mensaje text,datos jsonb);
    CREATE TABLE public.agente_wa(id int, clave text);
    CREATE TABLE public.agente_wa_valoraciones(redes_mensaje_id bigint UNIQUE, agente_id int, buena boolean,
      correccion text, personal_id uuid, estado text, creado_en timestamptz, resuelto_en timestamptz);
    INSERT INTO public.agente_wa VALUES(1,'REDES');
    INSERT INTO public.roles_personal VALUES(1,'PRODUCTOR');
    INSERT INTO public.personal VALUES(gen_random_uuid(),1,true);`)
  const entregas=[]
  const procesar=()=>paso(db,config,clasificar,async(c,m)=>{entregas.push(m.respuesta);return 'externo'})
  const estado=async()=> (await db.query('SELECT * FROM public.redes_mensajes ORDER BY id DESC LIMIT 1')).rows[0]
  assert.ok(await guardar(db,base))
  assert.equal(await guardar(db,base),false)
  await procesar()
  assert.equal((await estado()).estado,'LISTO')
  await procesar()
  assert.equal((await estado()).estado,'ENVIADO')
  assert.equal(entregas.length,1)
  await guardar(db,{...resena,estrellas:1,texto:'Pésimo servicio'})
  await procesar()
  assert.equal((await estado()).estado,'LISTO')
  await procesar()
  assert.equal((await estado()).estado,'ENVIADO')
  assert.equal(entregas.length,2)
  await guardar(db,{...base,externo:'101_101',texto:'Pésimo servicio'})
  await procesar()
  const queja=await estado()
  assert.equal(queja.estado,'REVISION')
  assert.equal((await db.query('SELECT * FROM public.notificaciones')).rowCount,1)
  const actor='16f0ec2f-6657-4dcc-b552-bcc8d0f86b8e'
  assert.ok(await revisar(db,queja.id,actor,'enviar','Llámenos 3333333333',config))
  assert.equal(await revisar(db,queja.id,actor,'enviar','Vamos a revisar lo ocurrido.',config),null)
  assert.equal((await db.query('SELECT * FROM public.agente_wa_valoraciones WHERE redes_mensaje_id=$1',[queja.id])).rowCount,1)
  assert.ok(await revisar(db,queja.id,actor,'enviar','Duplicado',config))
  await procesar()
  assert.equal(entregas.length,3)
  const dm={...base,tipo:'DM',externo:'m-222'}
  await guardar(db,dm)
  await db.query("UPDATE public.redes_mensajes SET creado=now()-interval '5 seconds' WHERE tipo='DM'")
  await procesar()
  await procesar()
  assert.equal(entregas.length,4)
  await guardar(db,{...dm,externo:'m-223'})
  await db.query("UPDATE public.redes_mensajes SET creado=now()-interval '5 seconds' WHERE tipo='DM'")
  await procesar()
  assert.equal((await estado()).estado,'REVISION')
  await db.query("UPDATE public.redes_mensajes SET estado='ENVIANDO', actualizado=now()-interval '3 minutes' WHERE externo='m-223'")
  await recuperar(db)
  assert.equal((await estado()).estado,'VERIFICAR')
  assert.equal(await procesar(),false)
  assert.equal(entregas.length,4)
})
