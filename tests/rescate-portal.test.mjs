import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {aceptarAlcance,alcanceFotos,permisoFotos} from '../src/lib/permisoFotos.mjs'
import {validarDecision,prepararCarga,comprobarCarga} from '../orbit-backend/src/permiso-carga.js'
import {recuperableAnterior} from '../orbit-backend/src/cine-cola.js'
import {revision} from '../orbit-backend/calidad/reglas.mjs'
import {normalizarFoto,sesionRender} from '../orbit-backend/memorial/recuperacion.mjs'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
const sharp=createRequire(new URL('../orbit-backend/package.json',import.meta.url))('sharp')

const servicio=randomUUID(),cliente=randomUUID(), omitidos=new Set()
const items=['MEMORIAL','SHORT','VIDEO'].map(t=>{
  const id=randomUUID()
  return {id,sr_id:id,recordatorio:{id:randomUUID(),max_fotos:t==='VIDEO'?5:t==='SHORT'?3:1},digital_fotos:true,memorial_ig:t==='MEMORIAL',youtube_tipo:t==='MEMORIAL'?null:t,youtube_publico:t!=='MEMORIAL'}
})
const alcance=alcanceFotos('TEST',servicio,items,omitidos)
const elegida=aceptarAlcance(alcance)
const autorizacion=permisoFotos(alcance,elegida,'1.5')
const decision=validarDecision({autorizacion},items,omitidos)
test('Una sola aceptación cubre lo que se mostró, no más, y el servidor descarta omisiones y productos cambiados',()=>{
  assert.ok(decision)
  assert.equal(permisoFotos(alcance,null,'1.5'),null)
  assert.equal(permisoFotos(alcance,{...elegida,piezas:['SHORT']},'1.5'),null)
  for(const k of ['ig','publico','uso','base']) for(const v of [false,undefined,'true']){
    assert.equal(permisoFotos(alcance,{...elegida,[k]:v},'1.5'),null)
  }
  for(const a of [{uso_fotos:false},{aceptada:false},{modalidad_memorial:'PRIVADO'},{modalidad_youtube:null},{piezas_youtube:['SHORT']},{youtube_oculto:true},{memorial_instagram:false}]){
    assert.equal(validarDecision({autorizacion:{...autorizacion,...a}},items,omitidos),null)
  }
  const sinMemorial=new Set([items[0].id])
  assert.equal(validarDecision({autorizacion},items,sinMemorial),null)
  // Quitar un recuerdo conserva la aceptación, reducida; volver a añadirlo no amplía lo aceptado.
  const menor=alcanceFotos('TEST',servicio,items,sinMemorial)
  const reducido=permisoFotos(menor,elegida,'1.5')
  assert.equal(reducido.memorial_instagram,false)
  assert.ok(validarDecision({autorizacion:reducido},items,sinMemorial))
  assert.equal(permisoFotos(alcance,aceptarAlcance(menor),'1.5'),null)
  assert.equal(permisoFotos(alcanceFotos('OTRO',servicio,items,omitidos),elegida,'1.5'),null)
  const viejos=items.slice(1).map(i=>({...i,youtube_publico:false}))
  const previo=alcanceFotos('TEST',servicio,viejos,omitidos)
  const valido=permisoFotos(previo,aceptarAlcance(previo),'1.5')
  assert.equal(valido.youtube_oculto,true)
  assert.equal(valido.youtube_publico,false)
  assert.equal(permisoFotos(alcanceFotos('TEST',servicio,items.slice(1),omitidos),aceptarAlcance(previo),'1.5'),null)
  assert.ok(validarDecision({autorizacion:valido},viejos,omitidos))
  assert.equal(validarDecision({autorizacion:{...valido,youtube_publico:true,modalidad_youtube:'PUBLICO',youtube_oculto:false}},viejos,omitidos),null)
})
test('La política de almacenamiento exige pase vigente para cada original y respeta revocaciones',{skip:!process.env.PGLITE_PATH},async()=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const db=new PGlite()
  try{
    await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE orbit_backend;
      CREATE SCHEMA storage; CREATE TABLE storage.objects(name text,bucket_id text);
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      GRANT USAGE ON SCHEMA storage TO anon;
      GRANT INSERT ON storage.objects TO anon;
      CREATE POLICY base ON storage.objects FOR INSERT TO anon WITH CHECK (true);
      CREATE TABLE servicios(id uuid primary key, fecha_imagenes_recibidas timestamptz);
      CREATE TABLE servicio_recordatorios(id uuid,servicio_id uuid,recordatorio_id uuid);
      CREATE TABLE autorizaciones_datos(accion text,servicio_id uuid,cliente_id uuid,created_at timestamptz default now());
      CREATE TABLE config_operativa(modulo text,clave text,valor jsonb);
      INSERT INTO servicios VALUES ('${servicio}',null);`)
    const sql=await readFile(new URL('../migrations/265_permiso_carga_digital.sql',import.meta.url),'utf8')
    await db.exec(sql);await db.exec(sql)
    await db.query("INSERT INTO config_operativa VALUES ('DIGITALES','recordatorios_tipo',$1)",[Object.fromEntries(items.map(i=>[i.youtube_tipo||'MEMORIAL',i.recordatorio.id]))])
    for(const i of items)await db.query('INSERT INTO servicio_recordatorios VALUES ($1,$2,$3)',[i.id,servicio,i.recordatorio.id])
    const carga=async ruta=>{
      await db.exec('SET ROLE anon')
      try {await db.query("INSERT INTO storage.objects VALUES ($1,'fotos-clientes')",[ruta])}
      finally{await db.exec('RESET ROLE')}
    }
    await assert.rejects(carga(servicio+'/'+items[0].id+'/'+randomUUID()+'.jpg'),/row-level security/)
    const {archivos,pase}=await prepararCarga(db,servicio,cliente,decision)
    const base='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'
    const entradas=new Map(items.map(i=>[i.id,{urls:archivos[i.id].map(id=>base+servicio+'/'+i.id+'/'+id+'.jpg')}]))
    const path=entradas.get(items[0].id).urls[0].slice(base.length)
    await carga(path)
    await carga('compra-web/test/archivo.jpg')
    await assert.rejects(carga(path.replace(items[0].id,items[1].id)),/row-level security/)
    assert.equal(await comprobarCarga(db,servicio,cliente,decision,pase,entradas),true)
    assert.equal(await comprobarCarga(db,servicio,cliente,decision,randomUUID(),entradas),false)
    assert.equal(await comprobarCarga(db,servicio,randomUUID(),decision,pase,entradas),false)
    await db.exec("UPDATE permiso_carga_digital SET creado=now()-interval '3 hours'")
    assert.equal(await comprobarCarga(db,servicio,cliente,decision,pase,entradas),false)
    await db.exec("UPDATE permiso_carga_digital SET creado=now()")
    await db.query("INSERT INTO autorizaciones_datos(accion,cliente_id) VALUES ('REVOCA',$1)",[cliente])
    assert.equal(await comprobarCarga(db,servicio,cliente,decision,pase,entradas),false)
    await assert.rejects(carga(path),/row-level security/)
  }finally{await db.close()}
})
test('Rescate de cortes anteriores solo durante la noche, no habilita difusión en ningún canal',()=>{
 const noche=Date.parse('2026-12-23T22:00:00-05:00')
 const fallo={state:'error',error:'Sin personaje 3D fiable. Revisa las fotos.'}
 assert.equal(recuperableAnterior({},fallo,noche),true)
 assert.equal(recuperableAnterior({},fallo,noche-1),false)
 for(const k of ['approval','upload','mediaReleased','sourcesReleased'])assert.equal(recuperableAnterior({[k]:true},fallo,noche),false)
 for(const v of [{digest:'a'},{rescates:[]},{state:'revisar'},{anterior:true}])assert.equal(recuperableAnterior({},{...fallo,...v},noche),false)
 for(const tipo of ['VIDEO','SHORT','MEMORIAL'])assert.match(revision({tipo,control_auto:{rescateAnterior:tipo==='MEMORIAL'}},null,{anterior:tipo!=='MEMORIAL'}),/privada/)
})
test('Cambio real de decodificador, orientación EXIF y solo una recuperación por montaje',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'orbit-test-'))
 try{
  const data=await sharp({create:{width:720,height:1280,channels:3,background:'#425453'}}).withMetadata({orientation:6}).jpeg().toBuffer()
  const destino=join(dir,'foto')
  const sesion=sesionRender({ahora:()=>Date.parse('2026-12-23T23:00:00-05:00')})
  const fallo=async()=>{throw Object.assign(Error('fallo'),{cmd:'ffprobe',code:1})}
  await sesion.paso('la lectura de la foto',fallo,()=>normalizarFoto(data,destino))
  const foto=await sharp(destino).metadata()
  assert.deepEqual([foto.width,foto.height,foto.format],[1280,720,'png'])
  await assert.rejects(sesion.paso('el encuadre',fallo,()=>normalizarFoto(data,destino)),/Falló/)
  await assert.rejects(normalizarFoto(Buffer.alloc(0),destino))
 }finally{await rm(dir,{recursive:true,force:true})}
})
