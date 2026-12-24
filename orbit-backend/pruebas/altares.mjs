// Exclusivamente en un clúster PostgreSQL desechable local. Usa una base vacía.
// ORBIT_ALTAR_TEST_PORT=55789 node --test orbit-backend/pruebas/altares.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import express from 'express'
import { requireRol } from '../src/auth.js'
import { procesarAltares, rutasAltares } from '../src/studio-altares.js'
import { elaborarAltar } from '../src/altar-agentes.js'
import { cerrarPdf } from '../src/pdf.js'

const port = Number(process.env.ORBIT_ALTAR_TEST_PORT)
const leer = ruta => readFileSync(new URL(ruta,import.meta.url))

test('Altar de vida del portal a Producción con PostgreSQL y Chromium', {skip:!port,timeout:120000}, async t => {
  assert.ok(port>1024 && port!==5432)
  const local = {host:'127.0.0.1',user:'postgres',port,database:'postgres'}
  const admin = new pg.Client(local)
  await admin.connect()
  t.after(async()=>{await admin.end(); await cerrarPdf()})
  assert.equal((await admin.query("SELECT to_regclass('public.servicios') AS tabla")).rows[0].tabla,null)
  const database = 'altar_test_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+database)
  const db = new pg.Client({...local,database})
  await db.connect()
  t.after(()=>db.end())
  for (const rol of ['anon','authenticated','orbit_backend']) {
    const existe = await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[rol])
    if (!existe.rowCount) await db.query('CREATE ROLE '+rol)
  }
  await db.query(`
    CREATE FUNCTION public.es_coordinacion() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE mascotas (id_mascota uuid PRIMARY KEY, nombre text, fecha_fallecimiento date);
    CREATE TABLE servicios (id uuid PRIMARY KEY,mascota_id uuid,estado text,fecha_ingreso date,fecha_limite_entrega date);
    CREATE TABLE recordatorios (id uuid PRIMARY KEY,nombre text,nombre_cliente text,requiere_imagen boolean,solo_nombre boolean,max_fotos int);
    CREATE TABLE servicio_recordatorios (id uuid PRIMARY KEY,servicio_id uuid,recordatorio_id uuid,estado text,
      origen text,cantidad int,imagen_cliente_url text,imagenes_cliente_urls text[],created_at timestamptz DEFAULT now());
    CREATE TABLE oferta_respuestas (oferta_id uuid,servicio_id uuid,servicio_recordatorio_id uuid);
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO orbit_backend;
  `)
  for (const archivo of ['256_orbit_studio.sql','258_studio_altares.sql','260_studio_altar_edicion.sql','260_studio_altar_edicion.sql'])
    await db.query(leer('../../migrations/'+archivo).toString())
  const [m,s,r,i,persona] = Array.from({length:5},()=>randomUUID())
  const foto = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/')+'object/public/fotos-clientes/'+s+'/'+i+'/a.jpg'
  await db.query("INSERT INTO mascotas VALUES($1,'Luna','2026-01-01')",[m])
  await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-07-01',NULL)",[s,m])
  await db.query("INSERT INTO recordatorios VALUES($1,'Recuerdo','Altar de vida',true,false,1)",[r])
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO','PLAN',1,NULL,NULL,'2026-12-22 11:15:00-05')",[i,s,r])
  const app = express()
  app.use(express.json())
  const elaborar = (row,config)=>elaborarAltar(row,config,{
    descargar:async()=>leer('../memorial/public/img/pet.jpg'),
    detectar:async()=>({x0:.29,x1:.60,y0:.20,y1:.84,detalle:65}),
  })
  rutasAltares(app,(req,res,next)=>{req.personal={id:persona,rol:req.get('rol')};next()},requireRol,db)
  const server = app.listen(0,'127.0.0.1')
  await new Promise(resolve=>server.once('listening',resolve))
  t.after(()=>server.close())
  const api = (path='',rol='ADMIN',body=null)=>fetch('http://127.0.0.1:'+server.address().port+'/studio/altares/'+i+path,{
    method:body?'POST':'GET',headers:{rol,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
  const detalle = async()=> (await api()).json()
  assert.equal((await detalle()).estado,'SIN_FOTO')
  assert.equal(await procesarAltares(db),0)
  await db.query('INSERT INTO studio_config(clave,valor) VALUES($1,$2)',['agentes',{general:{autopiloto:false}}])
  await db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=array[$1]::text[]',[foto])
  assert.equal(await procesarAltares(db),0)
  assert.equal((await detalle()).estado,'PAUSADO')
  assert.equal((await api('/generar','ADMIN',{})).status,202)
  assert.equal((await detalle()).estado,'EN_COLA')
  assert.equal((await api('/generar','ADMIN',{version:(await detalle()).version})).status,409)
  assert.equal((await db.query("SELECT valor->'altar'->>'estilo' as estilo FROM studio_config WHERE clave='disenos'")).rows[0].estilo,'azahar')
  await db.query('SET ROLE orbit_backend')
  const intentos = await Promise.all([procesarAltares(db,elaborar),procesarAltares(db,elaborar)])
  assert.equal(intentos.reduce((a,b)=>a+b),1)
  const {estado,version,informe} = await detalle()
  assert.equal(estado,'REVISION')
  assert.equal(informe.length,6)
  assert.match(informe[1].texto,/Jardín de azahar/)
  assert.match(informe[3].texto,/Luna · enero de 2026\./)
  assert.ok((await db.query('SELECT duracion_ms FROM studio_altares')).rows[0].duracion_ms > 0)
  assert.equal(await procesarAltares(db),0)
  const ruta = '/pdf?version='+version
  assert.equal((await api(ruta,'PRODUCTOR')).status,409)
  assert.equal((await api('/prueba?version='+version)).headers.get('content-type'),'image/jpeg')
  assert.equal((await api('/original?version='+version)).headers.get('content-type'),'image/jpeg')
  assert.equal((await api('/original?version='+version,'PRODUCTOR')).status,200)
  assert.equal((await api('/original?version='+version,'TECNICO')).status,403)
  const metricas = rol => fetch('http://127.0.0.1:'+server.address().port+'/studio/altares/metricas',{headers:{rol}})
  assert.equal((await metricas('PRODUCTOR')).status,200)
  assert.equal((await metricas('TECNICO')).status,403)
  assert.equal((await (await metricas('ADMIN')).json()).generados,1)
  assert.equal((await api('/aprobar','PRODUCTOR',{version})).status,403)
  assert.equal((await api('/aprobar','ADMIN',{version})).status,200)
  assert.equal((await api(ruta,'TECNICO')).status,403)
  const pdf = Buffer.from(await (await api(ruta,'PRODUCTOR')).arrayBuffer())
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-')
  await db.query('RESET ROLE')
  // El pedido anterior recibe su foto después del cambio. Debe conservar el día.
  await db.query('BEGIN')
  const [m2,s2,i2] = Array.from({length:3},()=>randomUUID())
  await db.query("INSERT INTO mascotas VALUES($1,'Bruno','2026-02-12')",[m2])
  await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-07-01',NULL)",[s2,m2])
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO','PLAN',1,$4,NULL,'2026-12-22 11:14:59-05')",
    [i2,s2,r,foto.replace(s,s2).replace(i,i2)])
  await db.query("UPDATE studio_config SET valor='{}' WHERE clave='agentes'")
  assert.equal(await procesarAltares(db,elaborar),1)
  const {rows:[otro]} = await db.query('SELECT version,informe FROM studio_altares WHERE item=$1',[i2])
  assert.match(otro.informe[3].texto,/Bruno · 12\/02\/2026/)
  await db.query("UPDATE studio_altares SET estado='APROBADO',aprobado_en=now() WHERE item=$1",[i2])
  await db.query('SET LOCAL ROLE orbit_backend')
  const opciones = await (await api('/companeros?version='+version,'PRODUCTOR')).json()
  assert.deepEqual(opciones,[{id:i2,version:otro.version,nombre:'Bruno',mesAnio:'febrero de 2026',cantidad:1}])
  const lote = await fetch('http://127.0.0.1:'+server.address().port+'/studio/altares/lote',{
    method:'POST',headers:{rol:'PRODUCTOR','Content-Type':'application/json'},
    body:JSON.stringify({items:[{id:i,version},{id:i2,version:otro.version}]})})
  assert.equal(lote.status,200)
  assert.equal(Buffer.from(await lote.arrayBuffer()).subarray(0,5).toString(),'%PDF-')
  assert.deepEqual(Buffer.from(await (await api(ruta)).arrayBuffer()),pdf)
  assert.equal(await procesarAltares(db,elaborar),0)
  await db.query('ROLLBACK')
  await db.query("UPDATE studio_config SET valor='{}' WHERE clave='agentes'")
  await db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=array[$1]::text[]',[foto.replace('a.jpg','b.jpg')])
  assert.equal((await api(ruta)).status,409)
  assert.equal((await detalle()).estado,'PENDIENTE')
  assert.equal(await procesarAltares(db,elaborar),1)
  assert.equal((await detalle()).estado,'REVISION')
  assert.equal(await procesarAltares(db,elaborar),0)
  const v = (await detalle()).version
  const ajustes={modo:'manual',x:62,y:30,zoom:1.45,mejorar:false}
  assert.equal((await api('/original?version='+version)).status,409)
  assert.equal((await api('/generar','ADMIN',{version:v,ajustes:{...ajustes,zoom:8}})).status,400)
  assert.equal((await api('/generar','PRODUCTOR',{version:v,ajustes})).status,403)
  assert.equal((await api('/generar','COORDINADOR',{version:v,ajustes})).status,202)
  assert.equal((await api('/aprobar','ADMIN',{version:v})).status,409)
  assert.equal(await procesarAltares(db,elaborar),1)
  const editado = await detalle()
  assert.equal(editado.estado,'REVISION')
  assert.deepEqual(editado.ajustes,ajustes)
  assert.equal(editado.encuadre.zoom,1.45)
  await db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=array[$1]::text[]',[foto])
  assert.equal((await detalle()).ajustes,null)
  await db.query('UPDATE mascotas SET fecha_fallecimiento=NULL')
  assert.equal(await procesarAltares(db,elaborar),1)
  assert.equal((await detalle()).estado,'BLOQUEADO')
  assert.equal((await db.query('SELECT count(*) FROM studio_altares')).rows[0].count,'4')
  await db.query("UPDATE servicio_recordatorios SET estado='NA'")
  assert.equal((await api()).status,404)
  assert.equal(await procesarAltares(db),0)
})
