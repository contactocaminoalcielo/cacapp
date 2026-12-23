// Solo un clúster PostgreSQL desechable en localhost, vacío y con puerto propio.
// ORBIT_MEMOPET_TEST_PORT=55791 node --test orbit-backend/pruebas/memopets.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import express from 'express'
import pg from 'pg'
import { PDFDocument } from 'pdf-lib'
import { requireRol } from '../src/auth.js'
import { procesarMemopets, rutasMemopets } from '../src/studio-memopets.js'
import { elaborarMemopet } from '../src/memopet.js'

const port = Number(process.env.ORBIT_MEMOPET_TEST_PORT)
const dia = Date.parse('2026-12-23T15:00:00-05:00')
const noche = Date.parse('2026-12-23T22:00:00-05:00')
const leer = ruta => readFileSync(new URL(ruta,import.meta.url))
const storage = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const foto = (s,i) => storage+'/object/public/fotos-clientes/'+s+'/'+i+'/original.jpg'

test('Memopets desde el portal a la descarga aprobada y el lote', {skip:!port,timeout:120000}, async t => {
  assert.ok(port>1024 && port!==5432)
  const local = {host:'127.0.0.1',user:'postgres',port,database:'postgres'}
  const admin = new pg.Client(local)
  await admin.connect()
  t.after(()=>admin.end())
  assert.equal((await admin.query("SELECT to_regclass('public.servicios') AS tabla")).rows[0].tabla,null)
  const database = 'memopet_test_'+randomUUID().replaceAll('-','')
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
    CREATE TABLE clientes (id_cliente uuid PRIMARY KEY, whatsapp text, telefono text);
    CREATE TABLE mascotas (id_mascota uuid PRIMARY KEY, cliente_id uuid, nombre text);
    CREATE TABLE servicios (id uuid PRIMARY KEY, mascota_id uuid, estado text, fecha_ingreso date, fecha_limite_entrega date);
    CREATE TABLE recordatorios (id uuid PRIMARY KEY, nombre text, nombre_cliente text, requiere_imagen boolean, solo_nombre boolean, max_fotos int);
    CREATE TABLE servicio_recordatorios (id uuid PRIMARY KEY, servicio_id uuid, recordatorio_id uuid, estado text,
      origen text, cantidad int, imagen_cliente_url text, imagenes_cliente_urls text[]);
    CREATE TABLE oferta_respuestas (oferta_id uuid, servicio_id uuid, servicio_recordatorio_id uuid);
    CREATE TABLE produccion_imagen_log (servicio_recordatorio_id uuid, servicio_id uuid, cambiado_por uuid, url_nueva text);
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO orbit_backend;
  `)
  for (const archivo of ['256_orbit_studio.sql','258_studio_altares.sql','266_studio_memopets.sql','266_studio_memopets.sql'])
    await db.query(leer('../../migrations/'+archivo).toString())
  await db.query('SET ROLE authenticated')
  await assert.rejects(db.query('SELECT * FROM studio_memopets'),{code:'42501'})
  await db.query('RESET ROLE')

  const [c,m,s,r,i,persona] = Array.from({length:6},()=>randomUUID())
  await db.query("INSERT INTO clientes VALUES($1,'+57 300 000 0001','3000000002')",[c])
  await db.query("INSERT INTO mascotas VALUES($1,$2,'Luna')",[m,c])
  await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-07-01',NULL)",[s,m])
  await db.query("INSERT INTO recordatorios VALUES($1,'Recuerdo','Portarretrato Memo Pets',true,false,1)",[r])
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO','PLAN',1,NULL,NULL)",[i,s,r])
  const app = express()
  app.use(express.json())
  rutasMemopets(app,(req,_res,next)=>{req.personal={id:persona,rol:req.get('rol')};next()},requireRol,db)
  const server = app.listen(0,'127.0.0.1')
  await new Promise(resolve=>server.once('listening',resolve))
  t.after(()=>server.close())
  const api = (path='',rol='ADMIN',body=null) => fetch('http://127.0.0.1:'+server.address().port+'/studio/memopets'+path,{
    method:body?'POST':'GET',headers:{rol,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
  const detalle = async (id=i) => (await api('/'+id)).json()
  const procesar = (instante=noche) => procesarMemopets(db,(row,reglas)=>elaborarMemopet(row,reglas,{
    descargar: async()=>leer('../memorial/public/img/pet.jpg'),
    detectar: async()=>null,
  }),()=>instante)
  const lote = (items,rol='PRODUCTOR') => api('/lote',rol,{items})
  const original = v => '/'+i+'/original?version='+v
  const archivo = v => '/'+i+'/pdf?version='+v
  const generar = (version,ajustes,rol='ADMIN') => api('/'+i+'/generar',rol,{version,ajustes})
  const aprobar = (version,rol='ADMIN') => api('/'+i+'/aprobar',rol,{version})

  assert.equal((await detalle()).estado,'SIN_FOTO')
  assert.equal((await detalle()).contacto,'3000000001')
  assert.equal((await api('','PRODUCTOR')).status,403)
  assert.equal((await api('/'+i,'TECNICO')).status,403)
  assert.equal((await generar(null)).status,409)
  assert.equal(await procesar(),0)
  await db.query("INSERT INTO studio_config(clave,valor) VALUES('agentes',$1)",[{general:{autopiloto:false}}])
  const cambiarFoto = url => db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=array[$1]::text[] WHERE id=$2',[url,i])
  await cambiarFoto(foto(s,i))
  assert.equal(await procesar(),0)
  assert.equal((await detalle()).estado,'PAUSADO')
  assert.equal((await generar(null)).status,202)
  assert.equal((await detalle()).estado,'EN_COLA')
  assert.equal((await generar((await detalle()).version)).status,409)

  await db.query('SET ROLE orbit_backend')
  // Coordinación puede solicitar una prueba incluso de día y con el piloto en pausa.
  assert.equal((await Promise.all([procesar(dia),procesar(dia)])).reduce((a,b)=>a+b),1)
  const prueba = await detalle()
  assert.equal(prueba.estado,'REVISION')
  assert.equal(prueba.informe.length,6)
  assert.ok(prueba.encuadre)
  assert.equal((await api(archivo(prueba.version),'PRODUCTOR')).status,409)
  assert.equal((await api(original(prueba.version),'PRODUCTOR')).status,403)
  assert.equal((await api(original(prueba.version))).headers.get('content-type'),'image/jpeg')
  assert.equal((await aprobar(prueba.version,'PRODUCTOR')).status,403)
  const ajustes = {modo:'manual',x:48,y:52,zoom:1.2}
  assert.equal((await generar(prueba.version,{...ajustes,zoom:-1})).status,400)
  assert.equal((await generar(prueba.version,ajustes,'PRODUCTOR')).status,403)
  assert.equal((await generar(prueba.version,{...ajustes,x:-200})).status,202)
  assert.equal(await procesar(),1)
  const fuera = await detalle()
  assert.equal(fuera.estado,'BLOQUEADO')
  assert.equal((await generar(fuera.version)).status,202)
  assert.equal(await procesar(),1)
  const restaurada = await detalle()
  assert.equal(restaurada.estado,'REVISION')
  assert.equal(restaurada.ajustes,null)
  assert.equal((await generar(restaurada.version,ajustes,'COORDINADOR')).status,202)
  assert.equal((await aprobar(prueba.version)).status,409)
  assert.equal((await api(original(prueba.version))).status,409)
  assert.equal(await procesar(),1)
  const editado = await detalle()
  assert.deepEqual(editado.ajustes,ajustes)
  assert.equal(editado.encuadre.zoom,ajustes.zoom)
  const {version} = editado
  const horaDePrueba = async()=> (await db.query(
    'SELECT actualizado::text AS fin, aprobado_en FROM studio_memopets WHERE version=$1',[version])).rows[0]
  const previa = await horaDePrueba()
  assert.equal(previa.aprobado_en,null)
  assert.equal((await aprobar(version)).status,200)
  const aprobada = await horaDePrueba()
  assert.equal(aprobada.fin,previa.fin)
  assert.ok(aprobada.aprobado_en)
  assert.equal((await aprobar(version)).status,409)
  assert.equal((await api('/'+i+'/pdf')).status,409)
  const pdf = await api(archivo(version),'PRODUCTOR')
  assert.equal(pdf.headers.get('cache-control'),'private, no-store')
  assert.equal(pdf.headers.get('content-type'),'application/pdf')
  assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),1)
  const uno = {id:i,version}
  assert.equal((await lote([uno],'OPERARIO')).status,403)
  assert.equal((await lote([])).status,400)
  assert.equal((await lote([uno,{id:i.toUpperCase(),version}])).status,400)
  assert.equal((await lote([{id:i,version:randomUUID()}])).status,409)
  assert.equal((await lote([uno])).status,200)
  assert.equal(await procesar(),0)

  // Una oferta recibida en el portal genera todas las copias por sí sola.
  await db.query('RESET ROLE')
  const [c2,m2,s2,i2,oferta] = Array.from({length:5},()=>randomUUID())
  await db.query("UPDATE studio_config SET valor='{}' WHERE clave='agentes'")
  await db.query("INSERT INTO clientes VALUES($1,'','+1 (555) 010-0202')",[c2])
  await db.query("INSERT INTO mascotas VALUES($1,$2,'Bruno')",[m2,c2])
  await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-10-02',NULL)",[s2,m2])
  await db.query("INSERT INTO oferta_respuestas VALUES($1,$2,$3)",[oferta,s2,i2])
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'PENDIENTE','ADICIONAL',8,$4,NULL)",
    [i2,s2,r,foto(s2,'oferta-'+oferta)])
  assert.equal(await procesar(dia),0)
  assert.equal((await detalle(i2)).estado,'PENDIENTE')
  assert.equal((await detalle(i2)).version,null)
  assert.equal(await procesar(noche),1)
  const otro = await detalle(i2)
  assert.equal(otro.contacto,'+15550100202')
  assert.equal(otro.estado,'REVISION')
  const dos = {id:i2,version:otro.version}
  assert.equal((await lote([uno,dos])).status,409)
  assert.equal((await api('/'+i2+'/aprobar','COORDINADOR',dos)).status,200)
  const pliego = await lote([dos,uno])
  assert.equal(pliego.status,200)
  assert.equal((await PDFDocument.load(await pliego.arrayBuffer())).getPageCount(),2)
  assert.equal((await db.query('SELECT estado FROM servicio_recordatorios WHERE id=$1',[i])).rows[0].estado,'EN_PROCESO')

  // Cambios de ficha, foto y estado invalidan lo anterior. Conservar el
  // ajuste solo durante la vigencia de la foto que se encuadró.
  await db.query("UPDATE clientes SET whatsapp=NULL WHERE id_cliente=$1",[c])
  assert.equal((await detalle()).contacto,'3000000002')
  assert.deepEqual((await detalle()).ajustes,ajustes)
  assert.equal((await api(archivo(version))).status,409)
  assert.equal((await lote([uno,dos])).status,409)
  // Un pedido pendiente con el piloto activo también permite adelantarlo.
  assert.equal(await procesar(dia),0)
  assert.equal((await detalle()).estado,'PENDIENTE')
  assert.equal((await generar(null)).status,202)
  assert.equal(await procesar(dia),1)
  assert.equal((await detalle()).estado,'REVISION')
  await cambiarFoto(foto(s2,i2))
  assert.equal((await detalle()).ajustes,null)
  assert.equal(await procesar(),1)
  assert.equal((await detalle()).estado,'BLOQUEADO')

  // Una foto de otra pieza solo se admite con registro de su reutilización
  // por Producción y cuando ambas piezas pertenecen al mismo servicio.
  const [rec,origen] = [randomUUID(),randomUUID()]
  const reutilizada = foto(s,origen)
  await db.query("INSERT INTO recordatorios VALUES($1,'Altar de vida',NULL,true,false,1)",[rec])
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO','PLAN',1,$4,NULL)",
    [origen,s,rec,reutilizada])
  await cambiarFoto(reutilizada)
  assert.equal(await procesar(),1)
  assert.equal((await detalle()).estado,'BLOQUEADO')
  await db.query('INSERT INTO produccion_imagen_log VALUES($1,$2,$3,$4)',[i,s,persona,reutilizada])
  assert.equal(await procesar(),1)
  assert.equal((await detalle()).estado,'REVISION')

  await cambiarFoto(foto(s,i))
  await db.query('UPDATE servicio_recordatorios SET imagenes_cliente_urls=array_append(imagenes_cliente_urls,$1) WHERE id=$2',
    [foto(s,i).replace('original.jpg','otra.jpg'),i])
  assert.equal(await procesar(),1)
  assert.equal((await detalle()).estado,'BLOQUEADO')
  await cambiarFoto(foto(s,i))
  const fallo = (instante=noche) => procesarMemopets(db,async()=>{ throw new Error('descarga simulada') },()=>instante)
  assert.equal(await fallo(),1)
  assert.equal((await detalle()).estado,'ERROR')
  assert.equal(await fallo(),0)
  for (const esperado of [1,1,0]) {
    await db.query("UPDATE studio_memopets SET actualizado=now()-interval '3 minutes' WHERE item=$1",[i])
    assert.equal(await fallo(dia),0)
    assert.equal(await fallo(),esperado)
  }
  await db.query("UPDATE servicios SET estado='CANCELADO' WHERE id=$1",[s2])
  await db.query("UPDATE servicio_recordatorios SET estado='NA' WHERE id=$1",[i])
  assert.deepEqual(await (await api()).json(),[])
  assert.equal((await api('/'+i)).status,404)
  assert.equal(await procesar(),0)
})
