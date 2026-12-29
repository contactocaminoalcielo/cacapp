import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {permisosYT, marcarMemoriales, autorizaIG} from '../orbit-backend/src/ig-permisos.js'
import {google} from '../orbit-backend/src/cine-google.js'
import {candidatas} from '../orbit-backend/calidad/reglas.mjs'
import {controlSQL} from '../orbit-backend/src/control-digitales.js'
import {resumen,turnoCerrado,cierreDiario} from '../orbit-backend/calidad/balance.mjs'

const a={aceptada:true,politica_version:'1.4',youtube_publico:true,youtube_oculto:false,piezas_youtube:['VIDEO','SHORT']}
test('Solo la selección pública explícita, vigente y del producto correcto habilita difusión',async()=>{
  const items=['v','s','m'].map(id=>({sr_id:id,recordatorio:{id}}))
  const db={query:async()=>({rows:[{id:'m',corto:'s',pelicula:'v',desde:'2025-01-01',publico:'2025-03-01'}]})}
  const yt=(c,omit=[])=>permisosYT({autorizacion:{...a,...c}},items,new Set(omit))
  await marcarMemoriales(db,items,{created_at:'2025-02-01'})
  assert.deepEqual(yt({}),[])
  await marcarMemoriales(db,items,{created_at:'2025-03-02'},{ig_configurado:true,ig_desde:'2025-01-01'})
  assert.deepEqual(yt({}),['VIDEO_YOUTUBE_PUBLICO','SHORT_YOUTUBE_PUBLICO'])
  assert.deepEqual(yt({},['v']),['SHORT_YOUTUBE_PUBLICO'])
  assert.deepEqual(yt({piezas_youtube:['VIDEO']}),['VIDEO_YOUTUBE_PUBLICO'])
  for(const c of [{youtube_oculto:true},{politica_version:'1.3'},{youtube_publico:false},{aceptada:false},
    {youtube_publico:1},{piezas_youtube:['MEMORIAL']}])assert.deepEqual(yt(c),[])
  assert.equal(autorizaIG({autorizacion:a},items,new Set()),false)
  assert.deepEqual(yt({youtube_publico:false,youtube_oculto:true}),['VIDEO_YOUTUBE','SHORT_YOUTUBE'])
  await marcarMemoriales(db,items,{created_at:'2025-03-02',estado:'CANCELADO'})
  assert.deepEqual(yt({}),[])
})

test('YouTube simulado verifica el canal, el ID y la modalidad. Una revocación evita transmitir bytes',async t=>{
  const api=google('',Buffer.alloc(32))
  let solicitado,cargas=0,visible='public',id='abcdefghijk'
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(opts.method==='POST'){
      solicitado=JSON.parse(opts.body).status.privacyStatus
      assert.match(String(url),/notifySubscribers=false/)
      return new Response(null,{headers:{location:'https://upload.youtube.com/ensayo'}})
    }
    if(opts.method==='PUT'){
      cargas++
      for await(const chunk of opts.body)assert.ok(chunk.length>0)
      return Response.json({id:'abcdefghijk'})
    }
    return Response.json({items:[{id,snippet:{channelId:'canal'},status:{uploadStatus:'processed',privacyStatus:visible}}]})
  })
  const subir=(modo,antes=async()=>{})=>api.publish({},fileURLToPath(import.meta.url),'Ensayo','canal',false,async()=>{},antes,modo)
  await assert.rejects(subir('public',async()=>{throw Error('revocado')}),/revocado/)
  assert.equal(cargas,0)
  await assert.rejects(subir('public',null))
  await assert.rejects(subir('otra'))
  assert.equal(cargas,0)
  assert.match(await subir('public'),/abcdefghijk/)
  assert.equal(solicitado,'public')
  visible='unlisted'
  await assert.rejects(subir('public'),/visibilidad/)
  await subir(undefined)
  assert.equal(solicitado,'unlisted')
  id='otra_res_id'
  await assert.rejects(subir('unlisted'),/visibilidad/)
})

test('Cierre de Bogotá incluye errores y borradores de motores sin duplicar publicaciones',()=>{
  const t=turnoCerrado(Date.parse('2026-12-22T06:00:00-05:00'))
  assert.equal(t.inicio,Date.parse('2026-12-21T22:00:00-05:00'))
  assert.equal(turnoCerrado(t.fin-1).fin,t.fin-86400000)
  const item={tipo:'SHORT',servicio:'A',estado:'PUBLICADO',enlace:'link',origen:'auto',
    terminado:t.inicio/1000,publicado_en:new Date(t.inicio+30000),segundos:256}
  const items=[item,item,{tipo:'VIDEO',servicio:'B'},{tipo:'VIDEO',servicio:'C'},
    {tipo:'MEMORIAL',servicio:'D',generado_en:new Date(t.fin),ajustada:true},
    {tipo:'MEMORIAL',servicio:'E',estado:'ERROR',updated_at:new Date(t.fin-5000)},
    {tipo:'MEMORIAL',servicio:'F',estado:'GENERADO',generado_en:new Date(t.fin-5000),permiso:true,nuevo:true,ajustada:true,segundas:true}]
  const colas=new Map([['VIDEO/B',{state:'error',updated:t.inicio/1000}],
    ['VIDEO/C',{state:'revisar',digest:'ok',updated:t.inicio/1000,renderSeconds:99}]])
  const {grupos,piloto}=resumen(t,items,colas,[{at:t.inicio,state:'revisado',input:9,output:12},{at:t.fin}])
  assert.equal(grupos.SHORT.automaticos,1)
  assert.equal(grupos.SHORT.generados,1)
  assert.equal(grupos.VIDEO.fallidos,1)
  assert.equal(grupos.VIDEO.privados,1)
  assert.equal(grupos.MEMORIAL.fallidos,1)
  assert.equal(grupos.MEMORIAL.ajustes,1)
  assert.equal(grupos.MEMORIAL.revision,1)
  assert.equal(piloto.tokens,21)
})

test('El agente cierra una vez al día y puede reiniciar sin volver a guardar el mismo turno',async()=>{
  let n=0
  const db={query:async(sql,params)=>{
    if(sql.startsWith('INSERT')){n++;assert.equal(params[0],'2026-12-22')}
    return {rows:[],rowCount:n}
  }}
  const crear=()=>cierreDiario({read:async()=>null,sql:'cine',sqlShort:'short'})
  const cierre=crear(), fin=Date.parse('2026-12-22T06:00:00-05:00')
  await cierre(db,fin-1000)
  assert.equal(n,0)
  await cierre(db,fin+360000)
  await cierre(db,fin+460000)
  await crear()(db,fin+486000)
  assert.equal(n,1)
})

test('SQL real de Calidad y Control con permisos públicos, ocultos, revocados, ambiguos y anteriores al corte',
  {skip:!process.env.PGLITE_PATH}, async t=>{
    const {PGlite}=await import(process.env.PGLITE_PATH)
    const pg=new PGlite()
    t.after(()=>pg.close())
    await pg.exec(`
      CREATE TABLE config_operativa(modulo text,clave text,valor jsonb,descripcion text,UNIQUE(modulo,clave));
      CREATE TABLE servicios(id uuid,mascota_id int,created_at timestamptz,estado text,fecha_imagenes_recibidas date,fecha_ingreso date);
      CREATE TABLE mascotas(id_mascota int,nombre text,cliente_id int,especie_id int);
      CREATE TABLE especies(id int,nombre text);
      CREATE TABLE servicio_recordatorios(id int,servicio_id uuid,recordatorio_id int,origen text,estado text,imagen_cliente_url text,imagenes_cliente_urls text[]);
      CREATE TABLE digitales_envios(servicio_id uuid,estado text);
      CREATE TABLE autorizaciones_datos(id int,servicio_id uuid,cliente_id int,origen text,accion text,medio text,politica_version text,created_at timestamptz,finalidades text[]);
      CREATE TABLE calidad_digital(servicio_id uuid,tipo text,corte text,estado text,detalle text,actualizado timestamptz,externo text);
      CREATE TABLE piezas_digitales(id int,servicio_id uuid,tipo text,estado text,generado_por int,generado_en timestamptz,mascota_nombre text,fecha_texto text,ajuste_foto jsonb,control_auto jsonb,archivo_path text,aprobado_en timestamptz,publicado_en timestamptz,updated_at timestamptz,publicado_auto bool,aprobado_por int,publicado_por int,url_publica text,ig_permalink text,publicacion_media_id text,error text);
      INSERT INTO config_operativa VALUES ('DIGITALES','recordatorios_tipo','{"VIDEO":"4","SHORT":"5"}',NULL),('DIGITALES','calidad_desde','"2024-01-01T00:00:00Z"',NULL);
      INSERT INTO servicios VALUES(gen_random_uuid(),1,'2025-03-02','ACTIVO','2025-03-02','2025-03-01');
      INSERT INTO mascotas VALUES(1,'Ensayo',22,2);
      INSERT INTO servicio_recordatorios SELECT 1,id,4,NULL,'EN_PROCESO',NULL,NULL FROM servicios;
      INSERT INTO servicio_recordatorios SELECT 2,id,5,NULL,'EN_PROCESO',NULL,NULL FROM servicios;
      INSERT INTO autorizaciones_datos SELECT 1,id,22,'PORTAL_FOTOS','AUTORIZA','PORTAL_WEB','1.4','2025-03-03',ARRAY['VIDEO_YOUTUBE_PUBLICO','SHORT_YOUTUBE'] FROM servicios;
    `)
    const check=async(video,short)=>{
      const rows=(await pg.query(candidatas,[null])).rows
      const panel=(await pg.query(controlSQL)).rows
      assert.equal(rows.length,2)
      for(const [tipo,value] of [['VIDEO',video],['SHORT',short]]){
        const d=rows.find(x=>x.tipo===tipo),p=panel.find(x=>x.tipo===tipo)
        assert.equal(d.visibilidad,value)
        assert.equal(!!d.permiso,!!value)
        assert.equal(p.visibilidad,value)
        assert.equal(p.permiso,!!value)
      }
    }
    await check(null,'unlisted')
    const sql=await readFile(new URL('../orbit-backend/calidad/activar-youtube-publico.sql',import.meta.url),'utf8')
    await pg.exec(sql)
    await check(null,'unlisted')
    await pg.exec(`UPDATE config_operativa SET valor='"2025-03-01T00:00:00Z"' WHERE clave='youtube_publico_desde'`)
    await pg.exec(sql)
    await check('public','unlisted')
    const personas=async()=>(await pg.query(candidatas,[null])).rows.map(d=>d.personas)
    assert.deepEqual(await personas(),[false,false])
    await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.5'")
    await check('public','unlisted')
    assert.deepEqual(await personas(),[true,true])
    await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.3'")
    await check(null,'unlisted')
    await pg.exec("UPDATE autorizaciones_datos SET politica_version='1.4',finalidades=array_append(finalidades,'VIDEO_YOUTUBE')")
    await check(null,'unlisted')
    await pg.exec("UPDATE autorizaciones_datos SET finalidades=array_remove(finalidades,'VIDEO_YOUTUBE')")
    await pg.exec("INSERT INTO autorizaciones_datos(id,cliente_id,accion,created_at) VALUES(2,22,'REVOCA','2025-03-04')")
    await check(null,null)
  })
