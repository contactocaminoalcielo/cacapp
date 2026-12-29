import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import pg from 'pg'
import express from 'express'
import { requireRol } from '../src/auth.js'
import { encolar } from '../src/noche/cola.js'
import { avanzar } from '../src/noche/turno.js'
import { ejecutarFisico, listarFisicos } from '../src/noche/fisicos.js'
import { procesarAltares, rutasAltares, tallerAltares } from '../src/studio-altares.js'
import { procesarMemopets, rutasMemopets, tallerMemopets } from '../src/studio-memopets.js'
import { procesarImpresos, rutasImpresos, tallerImpresos } from '../src/studio-impresos.js'
import { ejecutarPhotobook, photobooksNocturnos, recuperarPhotobooks } from '../src/photobook/index.js'
import { pool } from '../src/db.js'

const bin = process.env.ARTE_PG_BIN
const nocturna = Date.parse('2026-12-31T23:30:00-05:00')
const dia = Date.parse('2026-12-31T13:30:00-05:00')
const desde = '2026-12-31T00:00:00Z'
const nombres = ['Altar de vida','Photobook','Dos postales','Pin Esperanza','Afiche','MemoPet']
const tipos = ['ALTAR','PHOTOBOOK','POSTAL','PIN','AFICHE','MEMOPET']
const sesion = uuid()

test('los barridos anteriores y la recuperación de otra réplica no toman ninguna pieza',async t=>{
  const anterior = process.env.STUDIO_NOCHE_UNICA
  t.after(()=>{ if (anterior===undefined) delete process.env.STUDIO_NOCHE_UNICA; else process.env.STUDIO_NOCHE_UNICA=anterior })
  process.env.STUDIO_NOCHE_UNICA='true'
  const q=t.mock.method(pool,'query',()=>assert.fail('barrido antiguo'))
  t.mock.method(Date,'now',()=>nocturna)
  for(const tarea of [procesarAltares,procesarMemopets,procesarImpresos]) assert.equal(await tarea(),0)
  assert.deepEqual(await photobooksNocturnos(),[])
  assert.equal(await ejecutarPhotobook({id:sesion}),false)
  await recuperarPhotobooks()
  assert.equal(q.mock.callCount(),0)
})

// Clúster desechable sin usar variables de conexión, fotos ni APIs de Orbit.
async function pruebasPG(t,conTurno=false) {
  const dir=await mkdtemp(join(tmpdir(),'studio-fisicos-'))
  const path=join(dir,'pg')
  const user='studio_prueba', password=uuid()
  const run=(cmd,...args)=>execFileSync(join(bin,cmd),args,{windowsHide:true,timeout:90000,stdio:'ignore'})
  await writeFile(join(dir,'pw'),password+'\n',{mode:0o600})
  run('initdb','-D',path,'-U',user,'--no-sync','--locale=C','-E','UTF8','--auth=scram-sha-256','--pwfile='+join(dir,'pw'))
  // En Windows un puerto aleatorio puede estar excluido por el sistema.
  const s=createServer()
  await new Promise((ok,fallo)=>s.once('error',fallo).listen(0,'127.0.0.1',ok))
  const port=s.address().port
  await new Promise(ok=>s.close(ok))
  run('pg_ctl','-D',path,'-l',join(dir,'pg.log'),'-o',`-h 127.0.0.1 -p ${port}`,'-w','start')
  const db=new pg.Pool({host:'127.0.0.1',user,password,port,database:'postgres'})
  t.after(async()=>{await db.end();run('pg_ctl','-D',path,'-w','stop');await rm(dir,{recursive:true,force:true})})
  await db.query(`
    CREATE TABLE servicios(id uuid PRIMARY KEY,estado text DEFAULT 'ABIERTO',mascota_id uuid DEFAULT gen_random_uuid(),
      fecha_ingreso date DEFAULT '2026-12-31',fecha_limite_entrega date);
    CREATE TABLE mascotas(id_mascota uuid PRIMARY KEY,nombre text,fecha_fallecimiento date,cliente_id uuid);
    CREATE TABLE clientes(id_cliente uuid,whatsapp text,telefono text);
    CREATE TABLE autorizaciones_datos(servicio_id uuid,cliente_id uuid,accion text,
      origen text DEFAULT 'PORTAL_FOTOS',finalidades text[] DEFAULT ARRAY['SERVICIO'],created_at timestamptz DEFAULT now());
    CREATE TABLE oferta_respuestas(servicio_recordatorio_id uuid,oferta_id uuid,servicio_id uuid);
    CREATE TABLE produccion_imagen_log(servicio_recordatorio_id uuid,servicio_id uuid,cambiado_por uuid,url_nueva text);
    CREATE TABLE recordatorios(id uuid PRIMARY KEY,nombre text,nombre_cliente text,max_fotos int DEFAULT 1,
      requiere_imagen boolean DEFAULT true,solo_nombre boolean DEFAULT false);
    CREATE TABLE servicio_recordatorios(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      servicio_id uuid,recordatorio_id uuid,estado text DEFAULT 'EN_PROCESO',origen text,created_at timestamptz DEFAULT now(),
      cantidad integer DEFAULT 1,imagenes_cliente_urls text[],imagen_cliente_url text);
    CREATE TABLE studio_config(clave text,valor jsonb);
    CREATE TABLE studio_altares(item uuid,numero int,version uuid NOT NULL,actualizado timestamptz DEFAULT now(),
      estado text,fuente text,foto_clave text,informe jsonb DEFAULT '[]',motivo text,intentos int,
      ajustes jsonb,encuadre jsonb,encuadres jsonb,original bytea,PRIMARY KEY(item,numero));
    CREATE TABLE studio_memopets(LIKE studio_altares INCLUDING ALL);
    CREATE TABLE studio_impresos(LIKE studio_altares INCLUDING ALL);
    CREATE TABLE studio_trabajos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),servicio_recordatorio_id uuid,
      pieza text,estado text,created_at timestamptz DEFAULT now(),progreso text,resultado jsonb);
    INSERT INTO studio_config VALUES ('agentes','{"general":{"aprobacion_humana":false}}');
  `)
  if (conTurno) {
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE orbit_backend;
      ALTER TABLE servicios ADD COLUMN fecha_imagenes_recibidas timestamptz;
      CREATE TABLE arte_versiones(id uuid PRIMARY KEY,servicio_item_id uuid,compra_item_id uuid,
        estado text CHECK(estado IN ('BORRADOR','APROBADO')));
    `)
    await db.query(await readFile(new URL('../../migrations/274_studio_noche_unica.sql',import.meta.url),'utf8'))
  } else {
    await db.query(`
      CREATE TABLE studio_noche_recepciones(servicio_id uuid,fecha timestamptz);
      CREATE TABLE studio_noche_piezas(servicio_id uuid,tipo text,item_id text,datos jsonb DEFAULT '{}');
    `)
  }
  return db
}

test('dos servicios, seis clases de prueba, consentimiento operativo, recuperación y pendientes', {skip:!bin},async t=>{
  t.mock.method(pool,'query',()=>assert.fail('conexión real'))
  t.mock.method(globalThis,'fetch',()=>assert.fail('acceso a proveedor'))
  const db=await pruebasPG(t)
  const a=uuid(),b=uuid(),viejo=uuid(),eliminado=uuid(),anulado=uuid()
  await db.query('INSERT INTO servicios(id) SELECT unnest($1::uuid[])',[[a,b,viejo,eliminado,anulado]])
  await db.query("INSERT INTO mascotas SELECT mascota_id,'Prueba','2026-12-20',gen_random_uuid() FROM servicios")
  await db.query(`INSERT INTO autorizaciones_datos(servicio_id,cliente_id,accion)
    SELECT s.id,m.cliente_id,'AUTORIZA' FROM servicios s JOIN mascotas m ON m.id_mascota=s.mascota_id`)
  await db.query("UPDATE servicios SET estado='CANCELADO' WHERE id=$1",[anulado])
  await db.query("INSERT INTO studio_noche_recepciones SELECT id,'2026-12-31 12:00Z' FROM servicios WHERE id<>$1",[viejo])
  await db.query('INSERT INTO recordatorios(id,nombre) SELECT gen_random_uuid(),unnest($1::text[])',[[...nombres,'Video','Cristal','Cojín','Otra']])
  await db.query(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id,imagenes_cliente_urls)
    SELECT s.id,r.id,array['solo-prueba.jpg'] FROM servicios s CROSS JOIN recordatorios r`)
  await db.query("UPDATE servicio_recordatorios SET origen='REMOVIDO' WHERE servicio_id=$1",[eliminado])
  const {rows:[{id:old}]}=await db.query("SELECT i.id FROM servicio_recordatorios i JOIN recordatorios r ON r.id=i.recordatorio_id WHERE i.servicio_id=$1 AND r.nombre='Afiche'",[viejo])
  const manual=uuid()
  await db.query("INSERT INTO studio_impresos(item,numero,version,estado) VALUES($1,1,$2,'EN_COLA')",[old,manual])
  await db.query(`INSERT INTO studio_trabajos(servicio_recordatorio_id,pieza,estado,resultado)
    SELECT i.id,'photobook','EN_COLA','{"automatico":true}' FROM servicio_recordatorios i JOIN recordatorios r
      ON r.id=i.recordatorio_id WHERE i.servicio_id=$1 AND r.nombre='Photobook'`,[a])
  const tareas=await listarFisicos(db,desde)
  assert.equal(tareas.length,13)
  for (const servicio of [a,b]) assert.deepEqual(tareas.filter(p=>p.servicio_id===servicio).map(p=>p.tipo).sort(),[...tipos].sort())
  assert.equal(tareas.find(p=>p.servicio_id===viejo).item_id,manual)
  assert.equal(JSON.stringify(tareas).includes('jpg'),false)
  const primera=tipo=>tareas.find(p=>p.servicio_id===a && p.tipo===tipo)
  const progreso=[]
  const opciones={ahora:nocturna,progreso:async paso=>progreso.push(paso.agente),talleres:{}}
  const registrados=[]
  for (const tipo of tipos.filter(c=>c!=='PHOTOBOOK')) {
    const [taller,tabla]=tipo==='ALTAR'?[tallerAltares,'studio_altares']:
      tipo==='MEMOPET'?[tallerMemopets,'studio_memopets']:[tallerImpresos,'studio_impresos']
    opciones.talleres[tipo]={...taller, async generar(db,p,version,fase){
      await fase('curador','Verificando el origen.')
      await fase('maquetador','Preparando el PDF.')
      await db.query(`UPDATE ${tabla} SET estado='REVISION',informe='[{"clave":"curador","activo":true,"revisar":false,"texto":"privado"}]' WHERE version=$1`,[version])
      registrados.push(tipo)
    }}
    const tarea=primera(tipo)
    const fuera=await ejecutarFisico(db,tarea,{...opciones,ahora:dia})
    assert.equal(fuera.estado,'ESPERA')
    const salida=await ejecutarFisico(db,tarea,opciones)
    assert.equal(salida.estado,'REVISION',tipo)
    assert.match(salida.enlace,/pedido=/)
    assert.equal(JSON.stringify(salida).includes('privado'),false)
    assert.equal((await ejecutarFisico(db,{...tarea,estado:'EN_CURSO'},opciones)).estado,'REVISION')
  }
  assert.equal(progreso.length,10)
  assert.equal(registrados.length,5)
  const libro=primera('PHOTOBOOK')
  let veces=0
  opciones.generarLibro=async(id,fase)=>{
    veces++
    await fase('curador','Lectura de prueba.')
    await db.query(`UPDATE studio_trabajos SET estado='LISTO',
      resultado='{"versiones":{"B":{},"C":{},"H3":{}}}' WHERE id=$1`,[id])
  }
  assert.equal((await ejecutarFisico(db,libro,opciones)).estado,'REVISION')
  assert.equal((await ejecutarFisico(db,{...libro,estado:'EN_CURSO'},opciones)).estado,'REVISION')
  assert.equal(veces,1)
  await db.query(`UPDATE studio_config SET valor='{"general":{"autopiloto":false}}'`)
  const pin=tareas.find(p=>p.servicio_id===b && p.tipo==='PIN')
  const detenido=await ejecutarFisico(db,pin,opciones)
  assert.equal(detenido.estado,'PENDIENTE')
  assert.equal(detenido.continuar,true)
  await db.query("UPDATE studio_config SET valor='{}'")
  await db.query("INSERT INTO autorizaciones_datos(servicio_id,accion) VALUES ($1,'REVOCA')",[b])
  const revocado=await ejecutarFisico(db,pin,opciones)
  assert.match(revocado.motivo,/autorización vigente/)
  assert.equal(revocado.estado,'PENDIENTE')
  const p=await tallerImpresos.consultar(db,pin.datos.linea)
  await tallerImpresos.reservar(db,p)
  const reinicio=await ejecutarFisico(db,{...pin,estado:'EN_CURSO'},opciones)
  assert.equal(reinicio.estado,'ERROR')
  assert.equal(registrados.length,5)
  await db.query("INSERT INTO studio_noche_piezas VALUES ($1,'AFICHE',$2)",[viejo,manual])
  assert.equal((await listarFisicos(db,desde)).some(p=>p.servicio_id===viejo),false)
})

test('Producción adelanta de día solo la prueba solicitada y el turno nocturno no la repite', {skip:!bin},async t=>{
  const anterior=process.env.STUDIO_NOCHE_UNICA
  t.after(()=>{ if (anterior===undefined) delete process.env.STUDIO_NOCHE_UNICA; else process.env.STUDIO_NOCHE_UNICA=anterior })
  process.env.STUDIO_NOCHE_UNICA='true'
  t.mock.method(pool,'query',()=>assert.fail('conexión real'))
  const db=await pruebasPG(t,true)
  const servicio=uuid()
  await db.query("UPDATE studio_noche SET desde=now()-interval '1 day'")
  await db.query('INSERT INTO servicios(id,fecha_imagenes_recibidas) VALUES ($1,now())',[servicio])
  await db.query("INSERT INTO mascotas SELECT mascota_id,'Luna','2026-12-20',gen_random_uuid() FROM servicios")
  await db.query('INSERT INTO recordatorios(id,nombre) SELECT gen_random_uuid(),unnest($1::text[])',
    [nombres.filter(n=>n!=='Photobook')])
  await db.query(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id,imagenes_cliente_urls)
    SELECT $1,id,array['prueba.jpg'] FROM recordatorios`,[servicio])
  const automaticas=await listarFisicos(db,'2000-01-01')
  assert.equal(automaticas.length,5)
  await encolar(db,automaticas)
  const app=express()
  app.use(express.json())
  const auth=(req,res,next)=>{req.personal={id:sesion,rol:req.get('rol')};next()}
  for(const rutas of [rutasAltares,rutasMemopets,rutasImpresos]) rutas(app,auth,requireRol,db)
  const server=app.listen(0,'127.0.0.1')
  await new Promise(resolve=>server.once('listening',resolve))
  t.after(()=>server.close())
  const api=(ruta,body,rol='PRODUCTOR')=>fetch('http://127.0.0.1:'+server.address().port+'/studio/'+ruta,{
    method:body?'POST':'GET',headers:{rol,'Content-Type':'application/json'},body:body && JSON.stringify(body),
  })
  const talleres={},generadas=[]
  const ejecutar=(tx,p,ctx)=>ejecutarFisico(tx,p,{...ctx,talleres})
  const paso=ahora=>avanzar(db,{fisico:true,ahora,ejecutar})
  for(const tipo of ['MEMOPET','POSTAL','AFICHE','PIN','ALTAR']){
    const [ruta,taller]=tipo==='ALTAR'?['altares',tallerAltares]:
      tipo==='MEMOPET'?['memopets',tallerMemopets]:['impresos',tallerImpresos]
    const linea=automaticas.find(p=>p.tipo===tipo).datos.linea
    const detalle=ruta+'/'+linea
    const solicitar=(version=null,rol='PRODUCTOR')=>api(detalle+'/generar',{version,urgente:true},rol)
    talleres[tipo]={...taller,async generar(tx,p,version){
      assert.equal(p.r.id,linea)
      generadas.push(tipo)
      await tx.query(`UPDATE studio_${ruta} SET estado='REVISION',informe='[]' WHERE version=$1`,[version])
    }}
    assert.equal((await solicitar(null,'TECNICO')).status,403)
    assert.equal((await solicitar(null,'OPERARIO')).status,403)
    if(tipo==='MEMOPET'){
      const sinPermiso=await solicitar()
      assert.equal(sinPermiso.status,409)
      assert.match((await sinPermiso.json()).error,/autorización/)
      assert.equal((await db.query('SELECT 1 FROM studio_memopets')).rowCount,0)
      await db.query(`INSERT INTO autorizaciones_datos(servicio_id,cliente_id,accion)
        SELECT s.id,m.cliente_id,'AUTORIZA' FROM servicios s JOIN mascotas m ON s.mascota_id=m.id_mascota`)
      await db.query('UPDATE studio_noche SET pausa=true')
      assert.equal((await solicitar()).status,409)
      assert.equal((await db.query('SELECT 1 FROM studio_memopets')).rowCount,0)
      await db.query('UPDATE studio_noche SET pausa=false')
    }
    let anterior=null
    if(tipo==='POSTAL'){
      // Una reserva manual de la interfaz anterior debe conservar su versión.
      const cola=await api(detalle+'/generar',{version:null})
      assert.equal(cola.status,202)
      anterior=(await cola.json()).version
      await encolar(db,await listarFisicos(db,'2000-01-01'))
      assert.equal((await (await api(detalle)).json()).urgente,false)
      assert.equal((await solicitar(uuid())).status,409)
    }
    const respuestas=anterior ? [await solicitar(anterior),await solicitar(anterior)]
      : await Promise.all([solicitar(),solicitar()])
    assert.deepEqual(respuestas.map(r=>r.status).sort(),[202,409],tipo)
    const {version,urgente}=await respuestas.find(r=>r.status===202).json()
    if(anterior) assert.equal(version,anterior)
    assert.equal(urgente,true)
    const prueba=await (await api(detalle)).json()
    assert.equal(prueba.estado,'EN_COLA')
    assert.equal(prueba.urgente,true)
    assert.equal((await (await api(ruta)).json()).find(p=>p.id===linea).urgente,true)
    assert.equal((await solicitar(version)).status,409)
    const total=generadas.length
    await paso(dia)
    assert.equal(generadas.length,total+1,tipo)
    assert.equal(generadas.at(-1),tipo)
    assert.equal((await (await api(detalle)).json()).estado,'REVISION')
    assert.equal((await db.query(`SELECT 1 FROM studio_${ruta} WHERE item=$1`,[linea])).rowCount,1)
    await paso(dia)
    assert.equal(generadas.length,total+1)
  }
  assert.equal(generadas.length,5)
  await encolar(db,await listarFisicos(db,'2000-01-01'))
  await db.query('UPDATE studio_noche SET sincronizado_en=clock_timestamp()')
  for(let i=0;i<6;i++) await paso(nocturna)
  assert.equal(generadas.length,5)
})
