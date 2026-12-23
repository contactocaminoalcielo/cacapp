// PostgreSQL efímero. Sin fotos, motor, publicación ni envíos.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as noche from '../orbit-backend/memorial/noche.mjs'

test('memorial manual persistente, cambio de foto, retiro y reserva del automático',
  {skip:!process.env.PGLITE_PATH},async t=>{
    const {PGlite}=await import(process.env.PGLITE_PATH)
    const pg=new PGlite()
    t.after(()=>pg.close())
    const id=n=>'10000000-0000-4000-b000-'+String(n).padStart(12,'0')
    const servicioId=id(1),item=id(2),personalId=id(3)
    const url='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+servicioId+'/'+item+'/a.jpg'
    await pg.exec(`
      CREATE TABLE config_operativa(modulo text, clave text,valor jsonb);
      CREATE TABLE servicios(id uuid PRIMARY KEY,mascota_id uuid,fecha_imagenes_recibidas date,estado text,created_at timestamptz,fecha_ingreso date,plan_id uuid);
      CREATE TABLE mascotas(id_mascota uuid,nombre text);
      CREATE TABLE planes(id uuid,codigo text);
      CREATE TABLE servicio_recordatorios(id uuid,servicio_id uuid,recordatorio_id uuid,imagen_cliente_url text,imagenes_cliente_urls text[],origen text,estado text);
      CREATE TABLE digitales_envios(servicio_id uuid,estado text);
      CREATE TABLE calidad_digital(servicio_id uuid,tipo text,estado text);
      CREATE TABLE piezas_digitales(id uuid DEFAULT gen_random_uuid(),servicio_id uuid,tipo text,plataforma text,estado text,
        mascota_nombre text,formato text,fecha_texto text,ajuste_foto jsonb,intentos int,generado_por uuid,generado_en timestamptz,
        aprobado_por uuid,aprobado_en timestamptz,publicacion_media_id text,control_auto jsonb,
        updated_at timestamptz,error text,url_publica text,ig_permalink text,UNIQUE(servicio_id,tipo));
      INSERT INTO config_operativa VALUES('DIGITALES','recordatorios_tipo','{"MEMORIAL":"${id(4)}"}'),
        ('MEMORIAL','herbario_desde','"2026-12-17T00:00:00Z"');
      INSERT INTO mascotas VALUES('${id(5)}','Luna');
      INSERT INTO servicios VALUES('${servicioId}','${id(5)}','2026-12-20','ACTIVO','2026-12-20','2026-12-20',NULL);
      INSERT INTO servicio_recordatorios VALUES('${item}','${servicioId}','${id(4)}','${url}',NULL,NULL,'EN_PROCESO');
    `)
    const pool={connect:async()=>pool,release:()=>{},query:async(sql,params=[])=>{
      const r=await pg.query(sql,params)
      return {rows:r.rows,rowCount:r.rows.length||r.affectedRows}
    }}
    const stub=()=>{throw Error('Transporte no permitido')}
    t.mock.module('../orbit-backend/src/db.js',{namedExports:{pool,log:()=>{}}})
    t.mock.module('../orbit-backend/src/whatsapp.js',{namedExports:{enviarPlantillaGenerica:stub,consultarEstadoMensajeOperativo:stub,transporteWhatsAppOperativo:stub}})
    t.mock.module('../orbit-backend/memorial/noche.mjs',{namedExports:{...noche,restantes:()=>3600,coordinar:args=>args}})
    // El turno ya comparte cola con fotolibros. Esta prueba solo crea las
    // tablas de memoriales y no debe invocar el otro motor de impresión.
    t.mock.module('../orbit-backend/src/photobook/index.js',{namedExports:{
      photobooksNocturnos:async()=>[], ejecutarPhotobook:stub,
    }})
    process.env.MEMORIAL_SIGN_SECRET='prueba-local'
    const {EventEmitter}=await import('node:events')
    let payload
    t.mock.module('node:child_process',{namedExports:{spawn:(_exe,argv)=>{
      payload=JSON.parse(argv[1])
      const child=Object.assign(new EventEmitter(),{pid:2147483647,stdout:new EventEmitter(),stderr:new EventEmitter()})
      // Parar en la frontera del codificador. No escribir un archivo de cliente.
      queueMicrotask(()=>child.emit('close',1))
      return child
    }}})
    const {generarMemorial,siguienteMemorial}=await import('../orbit-backend/src/digitales.js')
    const {memoriales,ejecutar}=await siguienteMemorial()
    assert.equal((await memoriales()).length,1)
    const request={servicioId,personalId,formato:'1080x1920',ajuste:{zoom:2}}
    const estado=async()=> (await pool.query('SELECT * FROM piezas_digitales')).rows[0]
    assert.equal((await generarMemorial(request)).body.estado,'PENDIENTE')
    const [viejo]=await memoriales()
    assert.equal(viejo.lote,noche.lote(servicioId))
    assert.equal(viejo.generado_por,personalId)
    assert.equal((await estado()).ajuste_foto.zoom,2)
    assert.equal((await estado()).intentos,0)
    assert.equal((await generarMemorial({...request,ajuste:{zoom:2,fotoVista:url+'otra'}})).status,422)
    await generarMemorial({...request,ajuste:{zoom:1.5,posX:0,posY:88,fotoVista:url}})
    assert.deepEqual((await estado()).ajuste_foto,{zoom:1.5,posX:0,posY:88})
    assert.equal(await ejecutar(viejo),false)
    assert.equal((await estado()).estado,'PENDIENTE')
    const [editado]=await memoriales()
    assert.equal(await ejecutar(editado),true)
    assert.equal(payload.zoom,1.5)
    assert.equal(payload.posX,0)
    assert.equal(payload.posY,88)
    assert.equal(payload.compositionId,'MemorialVertical')
    assert.equal(payload.photo,url)
    assert.equal(payload.fotoVista,undefined)
    await generarMemorial({...request,ajuste:{modo:'completa',fotoVista:url}})
    const [actual]=await memoriales()
    await pg.exec("UPDATE servicio_recordatorios SET imagen_cliente_url=replace(imagen_cliente_url,'a.jpg','b.jpg')")
    assert.equal(await ejecutar(actual),false)
    assert.equal((await estado()).estado,'ERROR')
    await pg.exec("UPDATE piezas_digitales SET control_auto=null,error='No se pudo procesar la foto o el audio. Revisar el archivo.'")
    await pg.exec("UPDATE piezas_digitales SET url_publica='https://example.org/previo'")
    assert.equal((await memoriales()).length,0)
    await pg.exec("UPDATE piezas_digitales SET url_publica=null")
    const [anterior]=await memoriales()
    assert.equal(anterior.rescatar,true)
    assert.equal(await ejecutar(anterior),true)
    assert.equal(payload.rescateAnterior,true)
    assert.equal((await estado()).control_auto.rescateAnterior,true)
    assert.equal((await memoriales()).length,0)
    assert.equal(await ejecutar(anterior),false)
    await pg.exec("UPDATE servicio_recordatorios SET estado='NA'")
    assert.equal((await generarMemorial(request)).status,422)
    assert.equal((await memoriales()).length,0)
  })
