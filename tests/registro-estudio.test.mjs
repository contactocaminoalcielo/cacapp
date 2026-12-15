// Base de prueba efímera, sin clientes, YouTube ni transporte de WhatsApp.
// Instalar @electric-sql/pglite@0.3.14 aparte y definir PGLITE_PATH con su URL de archivo.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {registrarVideoEstudio,huellaSeleccion,consultaSeleccion,despacharEstudio} from '../orbit-backend/src/registro-video.js'
test('Registro, espera, cambio de pedido, idempotencia y envío controlado en PostgreSQL', {skip:!process.env.PGLITE_PATH},async t=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const pg=new PGlite()
  t.after(()=>pg.close())
  const id=n=>'10000000-0000-4000-b000-'+String(n).padStart(12,'0')
  const service=id(1),item=id(2),actor=id(3),url='https://www.youtube.com/watch?v=abcdefghijk'
  await pg.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE config_operativa(modulo text, clave text,valor jsonb,descripcion text,PRIMARY KEY(modulo,clave));
    CREATE TABLE servicios(id uuid PRIMARY KEY,mascota_id uuid,fecha_imagenes_recibidas date,estado text);
    CREATE TABLE mascotas(id_mascota uuid,nombre text);
    CREATE TABLE servicio_recordatorios(id uuid,servicio_id uuid,recordatorio_id uuid,imagenes_cliente_urls text[],datos_cliente jsonb,origen text,estado text);
    CREATE TABLE recordatorios(id uuid,campos_texto jsonb,max_fotos int);
    CREATE TABLE digitales_envios(servicio_id uuid,estado text);
    CREATE TABLE piezas_digitales(id uuid DEFAULT gen_random_uuid(),servicio_id uuid,tipo text,plataforma text,estado text,
      mascota_nombre text,formato text,url_publica text,publicado_auto boolean,publicado_por uuid,publicado_en timestamptz,
      updated_at timestamptz,error text,UNIQUE(servicio_id,tipo));
    INSERT INTO config_operativa VALUES('DIGITALES','recordatorios_tipo','{"VIDEO":"${id(4)}"}','');
    INSERT INTO mascotas VALUES('${id(5)}','Milú');
    INSERT INTO servicios VALUES('${service}','${id(5)}','2026-12-14','ACTIVO');
    INSERT INTO recordatorios VALUES('${id(4)}','[{"label":"Cualidad","cantidad":5},{"label":"Frase o leyenda","cantidad":2}]',5);
    INSERT INTO servicio_recordatorios VALUES('${item}','${service}','${id(4)}',ARRAY['a','b','c','d','e'],'{"Cualidad":["A","B","C","D","E"],"Frase o leyenda":["Hola 🐾","Adiós"]}',NULL,'EN_PROCESO');
  `)
  const migration=await readFile(new URL('../migrations/250_estudio_entregas.sql',import.meta.url),'utf8')
  await pg.exec(migration)
  await pg.exec(migration)
  const db={query:async(sql,values=[])=>{
    const r=await pg.query(sql,values)
    return {rows:r.rows,rowCount:r.rows.length}
  },release:()=>{}}
  const pool={connect:async()=>db}
  const load=async()=> (await db.query('SELECT estado FROM estudio_entregas')).rows[0]?.estado
  const current=(await db.query(consultaSeleccion,[service])).rows[0].pedido
  const revision=huellaSeleccion(current)
  const python=execFileSync('python',['-X','utf8','-B','-c','import sys,json,hashlib;print(hashlib.sha256(json.dumps(json.load(sys.stdin),sort_keys=True,ensure_ascii=False).encode()).hexdigest())'],{input:JSON.stringify(current)}).toString().trim()
  assert.equal(revision,python)
  const data={service,item,revision,privacy:'unlisted',approved:true,deliver:true,url}
  const register=extra=>registrarVideoEstudio(pool,actor,{...data,...extra})
  for (const bad of [{privacy:'private'},{privacy:'public'},{approved:false},{deliver:false},{url:'https://example.com'}])
    assert.equal((await register(bad)).status,422)
  for (const bad of [{revision:'a'.repeat(64)},{item:id(8)}])assert.equal((await register(bad)).status,409)
  await pg.exec(`INSERT INTO piezas_digitales(servicio_id,tipo,estado,url_publica) VALUES ('${service}','VIDEO','PUBLICADO','anterior')`)
  assert.equal((await register()).status,409)
  assert.equal(await load(),undefined)
  await pg.exec("UPDATE piezas_digitales SET url_publica=NULL,estado='PENDIENTE'")
  assert.equal((await register()).status,200)
  assert.equal((await register()).status,200)
  assert.equal((await register({url:url.replace('abc','bbc')})).status,409)
  let calls=0
  const ready=async()=>({ok:true,enlaces:[{tipo:'VIDEO',url}]})
  const send=async args=>{calls++;assert.equal(args.videoEsperado,url);return {status:200,body:{ok:true}}}
  const dispatch=(prep=ready,deliver=send,options={})=>despacharEstudio(pool,prep,deliver,options)
  await dispatch(async()=>({status:422,error:'Faltan piezas por publicar: SHORT.'}))
  assert.equal(await load(),'ESPERA')
  assert.equal((await dispatch(ready,send,{dryRun:true})).candidatos,1)
  assert.equal(calls,0)
  await pg.exec("UPDATE servicio_recordatorios SET imagenes_cliente_urls=ARRAY['x']")
  await dispatch()
  assert.equal(await load(),'REVISAR')
  assert.equal(calls,0)
  await pg.exec("UPDATE servicio_recordatorios SET imagenes_cliente_urls=ARRAY['a','b','c','d','e'];UPDATE estudio_entregas SET estado='ESPERA'")
  await dispatch(ready,async()=>{throw new Error('Respuesta incierta')})
  assert.equal(await load(),'REVISAR')
  await dispatch()
  assert.equal(calls,0)
  await pg.exec("UPDATE estudio_entregas SET estado='ESPERA'")
  assert.equal((await dispatch()).enviados,1)
  assert.equal(await load(),'ENVIADO')
  await dispatch()
  assert.equal(calls,1)
})
