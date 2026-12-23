import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {cineApi} from '../orbit-backend/src/cine-api.js'
import {historial} from '../orbit-backend/src/cine-historial.js'
import {movimientos,guardar,leerTurno} from '../orbit-backend/calidad/historial.mjs'
import {turnoCerrado,resumen} from '../orbit-backend/calidad/balance.mjs'

const t=turnoCerrado(Date.parse('2026-12-23T06:10:00-05:00'))
const fecha=(seg=0)=>new Date(t.inicio+seg*1000).toISOString()
const servicio=randomUUID(),corte=randomUUID(),motor='a'.repeat(64)
const pieza={servicio,tipo:'VIDEO',permiso:true,nuevo:true}
const j={state:'error',error:'No hay modelo 3D para el cliente',updated:t.inicio/1000,motor,corte}
const cola=new Map([['VIDEO/'+servicio,j]])
const registro=(d,off=0)=>movimientos(t,[{...pieza,generado_en:fecha(off),...d}],new Map())[0]

test('Turno de Bogotá, publicación sin generación, privacidad y fallos sin texto de la familia',()=>{
  assert.equal(registro({},-1),undefined)
  assert.equal(registro({},8*3600),undefined)
  assert.equal(registro({}).resultado,'revision')
  assert.equal(registro({permiso:false}).resultado,'privado')
  assert.equal(registro({estado:'PUBLICADO',publicado_en:fecha(4),enlace:'x',origen:'manual'},-2).motivo,'manual')
  assert.equal(registro({estado:'PUBLICADO',publicado_en:fecha(4)}).resultado,'verificar')
  assert.equal(registro({calidad:'VERIFICAR'}).resultado,'verificar')
  assert.equal(registro({calidad:'REVISION',detalle:'Posible persona en la foto 1'}).motivo,'persona')
  const filas=movimientos(t,[pieza,pieza],cola)
  assert.equal(filas.length,1)
  assert.equal(filas[0].motivo,'rostro')
  assert.equal(filas[0].corte,corte)
  const instante=new Date(t.inicio+416)
  const mem=movimientos(t,[{...pieza,tipo:'MEMORIAL',estado:'ERROR',updated_at:instante}],new Map())
  assert.equal(mem[0].momento,instante.toISOString())
  assert(!JSON.stringify(filas).includes('cliente'))
  assert.equal(movimientos(t,[pieza],new Map([['VIDEO/'+servicio,{...j,updated:t.fin/1000}]])).length,0)
})
test('Parámetros erróneos no consultan el servidor',async()=>{
  let consultas=0
  for(const b of [null,[],{noche:'2026-02-30'},{noche:'todas'},{estado:'x'},{pagina:0},{pagina:1.1},{buscar:'a'.repeat(81)}])
    await assert.rejects(historial({query(){consultas++}},null,b),{status:400})
  assert.equal(consultas,0)
})
test('La ruta de historial exige sesión y rol, sin acceder a archivos ni al canal para un día vacío',async t=>{
 const requireAuth=(req,res,next)=>req.headers.authorization?next():res.sendStatus(401)
 const requireRol=(...roles)=>(req,res,next)=>roles.includes(req.headers.authorization)?next():res.sendStatus(403)
 const pool={query:async()=>({rows:[{desde:null,hasta:null}]})}
 const {app}=cineApi({pool,root:'sin-archivos',privateDir:'sin-credenciales',requireAuth,requireRol})
 const server=app.listen(0,'127.0.0.1')
 await new Promise(r=>server.once('listening',r))
 t.after(()=>server.close())
 const buscar=rol=>fetch('http://127.0.0.1:'+server.address().port+'/historial',{method:'POST',
    headers:{Authorization:rol,'Content-Type':'application/json'},body:'{}'})
 assert.equal((await buscar('')).status,401)
 assert.equal((await buscar('VENTAS')).status,403)
 for(const rol of ['ADMIN','PRODUCTOR','COORDINADOR']){
   const res=await buscar(rol)
   assert.equal(res.status,200)
   assert.match(res.headers.get('cache-control'),/no-store/)
   assert.deepEqual((await res.json()).filas,[])
 }
})
test('La captura aprovecha la lista de motores y no abre fotos ni películas',async()=>{
 const paths=[]
 const db={query:async q=>({rows:q==='videos'?[{pedido:{service:servicio}}]:q==='short'?[{service:servicio}]:[pieza]})}
 const {motores}=await leerTurno(db,{sql:'videos',sqlShort:'short',idFor:()=>motor,identify:()=>({id:motor}),
   read:async p=>{paths.push(p);return p.includes('privado')?{cut:corte}:j}})
 assert.equal(paths.length,3)
 assert(paths.every(p=>p.endsWith('.json')))
 assert.equal(motores.get('VIDEO/'+servicio).corte,corte)
 assert.equal(motores.get('SHORT/'+servicio).motor,motor)
})

test('Base real, cierre atómico, consulta por noche y mascota, paginación y bloqueo de reintentos', {skip:!process.env.PGLITE_PATH}, async tcase=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const db=new PGlite()
  tcase.after(()=>db.close())
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE orbit_backend;
    CREATE TABLE config_operativa(modulo text,clave text,valor jsonb,unique(modulo,clave));
    CREATE TABLE servicios(id uuid primary key,mascota_id int,estado text,fecha_imagenes_recibidas date);
    CREATE TABLE mascotas(id_mascota int,nombre text);
    CREATE TABLE servicio_recordatorios(servicio_id uuid,recordatorio_id int,origen text,estado text);
    CREATE TABLE digitales_envios(servicio_id uuid,estado text);
    CREATE TABLE piezas_digitales(servicio_id uuid,tipo text,estado text,url_publica text,ig_permalink text,formato text,
      updated_at timestamptz,publicado_en timestamptz,control_auto jsonb,publicacion_media_id text);
    CREATE TABLE calidad_digital(servicio_id uuid,tipo text,estado text);
    INSERT INTO config_operativa VALUES('DIGITALES','recordatorios_tipo','{"VIDEO":"1","SHORT":"2","MEMORIAL":"3"}');
    INSERT INTO mascotas VALUES(1,'Lúna'),(2,'Bruno');
    INSERT INTO servicios VALUES('${servicio}',1,'EN_PRODUCCION','2026-12-21');
    INSERT INTO servicio_recordatorios SELECT '${servicio}',k,'PLAN','EN_PROCESO' FROM generate_series(1,3) k;
    INSERT INTO piezas_digitales VALUES('${servicio}','MEMORIAL','ERROR',null,null,'1080x1920','${fecha(3.416)}');`)
  const migration=await readFile(new URL('../migrations/264_historial_nocturno.sql',import.meta.url),'utf8')
  await db.exec(migration)
  await db.exec(migration)
  const pet=[pieza,{...pieza,tipo:'MEMORIAL',estado:'ERROR',updated_at:new Date(fecha(3.416))},
    {...pieza,tipo:'SHORT',estado:'PUBLICADO',publicado_en:fecha(90),enlace:'https://www.youtube.com/watch?v=01234567890',origen:'auto'}]
  const resumenActual=resumen(t,pet,cola,[])
  const filas=movimientos(t,pet,cola)
  await guardar(db,'2026-12-23',resumenActual,filas)
  await guardar(db,'2026-12-23',resumenActual,filas)
  await assert.rejects(guardar(db,'2026-12-24',resumenActual,[{...filas[0],resultado:'inválido'}]))
  assert.equal((await db.query("SELECT count(*)::int n FROM config_operativa WHERE modulo='BALANCE_DIGITALES'")).rows[0].n,1)
  let loads=0
  const jobs={load:async id=>{loads++;assert.equal(id,motor);return {job:{service:servicio,cut:corte},result:j}}}
  const leer=(opts={})=>historial(db,jobs,opts)
  const inicial=await leer()
  assert.equal(inicial.noche,'2026-12-22')
  assert.equal(inicial.faltantes,0)
  assert.equal(inicial.filas.length,3)
  assert.equal(loads,1)
  assert.equal(inicial.filas[0].retry.body.cut,corte)
  assert.equal(inicial.filas[1].retry.body.formato,'1080x1920')
  assert.equal(inicial.filas[2].retry,undefined)
  assert.equal((await leer({noche:'2026-12-21'})).filas.length,0)
  assert.equal((await leer({noche:'todas',buscar:'luna',estado:'fallo'})).filas.length,2)
  assert.equal((await leer({buscar:'#'+servicio.slice(0,8)})).filas.length,3)
  assert.equal((await leer({buscar:'%'})).filas.length,0)
  assert.equal((await leer({buscar:"' OR true --"})).filas.length,0)
  await db.exec("UPDATE piezas_digitales SET estado='PENDIENTE'")
  assert.equal((await leer()).filas[1].retry,undefined)
  await db.exec("INSERT INTO calidad_digital VALUES('"+servicio+"','VIDEO','VERIFICAR')")
  assert.equal((await leer()).filas[0].retry,undefined)
  await db.exec("DELETE FROM calidad_digital")
  const older={...filas[0],momento:new Date(t.inicio-86400000).toISOString()}
  await guardar(db,'2026-12-22',resumenActual,[older])
  const previo=await leer({noche:'2026-12-21'})
  assert.equal(previo.filas[0].retry,undefined)
  assert.equal(previo.faltantes,1)
  assert.equal((await leer({noche:'todas',buscar:'luna'})).filas.length,4)
  await db.exec("INSERT INTO digitales_envios VALUES('"+servicio+"','ENVIADO')")
  assert.equal((await leer()).filas[0].retry,undefined)
  await db.exec("DELETE FROM digitales_envios;UPDATE servicios SET estado='CANCELADO'")
  assert.equal((await leer()).filas[0].retry,undefined)
  await db.exec(`INSERT INTO servicios SELECT gen_random_uuid(),2,'EN_PRODUCCION','2026-12-21' FROM generate_series(1,27);
    INSERT INTO historial_nocturno(noche,servicio_id,tipo,resultado,momento,motivo)
      SELECT '2026-12-22',id,'SHORT','privado','${fecha(12)}','permiso' FROM servicios WHERE mascota_id=2`)
  const muchos=await leer()
  assert.equal(muchos.filas.length,25)
  assert.equal(muchos.totales.privado,27)
  const page=await leer({pagina:2})
  assert.equal(page.filas.length,5)
  assert.equal(new Set([...muchos.filas,...page.filas].map(x=>x.servicio+x.tipo)).size,30)
})
