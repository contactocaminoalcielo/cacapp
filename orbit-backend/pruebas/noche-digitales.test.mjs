import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as uuid} from 'node:crypto'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import pg from 'pg'
import {lote} from '../memorial/noche.mjs'
import {ejecutarDigital,listarDigitales,publicado,motorExterno,sincronizarDigitales} from '../src/noche/digitales.js'
import {atenderTurno} from '../src/cine-turno.js'
import {ejecutarCalidad} from '../calidad/turno.mjs'
import {encolar,cabecera,iniciar,resultado} from '../src/noche/cola.js'

test('No basta con una subida, una aprobación o un enlace de otra pieza',async()=>{
  const p={tipo:'VIDEO',url_publica:'https://www.youtube.com/watch?v=0123456789a',calidad:'PUBLICADO',publicado_en:new Date()}
  for (const estado of ['PUBLICANDO','APROBADO','PENDIENTE'])assert.equal(publicado({...p,estado}),null)
  assert.equal(publicado({...p,estado:'PUBLICADO',externo:'0123456789b'}).estado,'REVISION')
  assert.equal(publicado({...p,estado:'PUBLICADO',visibilidad:'private',externo:'0123456789a'}).estado,'REVISION')
  assert.equal(publicado({...p,estado:'PUBLICADO',tipo:'MEMORIAL'}).estado,'REVISION')
  assert.equal(publicado({...p,estado:'PUBLICADO',externo:'0123456789a'}).estado,'PUBLICADO')
  const tarea={tipo:'VIDEO',servicio_id:uuid(),datos:{},iniciado_en:new Date()}
  const motor=ctx=>motorExterno(null,tarea,{fotos:5},{ahora:Date.now(),...ctx})
  assert.equal((await motor({videos:null})).estado,'PENDIENTE')
  assert.equal((await motor({videos:[]})).estado,'ESPERA')
  assert.equal((await motor({videos:[1,2].map(()=>({tipo:'VIDEO',lote:lote(tarea.servicio_id)}))})).estado,'REVISION')
  tarea.estado='EN_CURSO'
  assert.equal((await motor({videos:[],otorgar:()=>assert.fail('No repetir tras interrupción')})).estado,'REVISION')
})

test('Calidad impide repetir una carga incierta o publicar sin la pieza exacta',async()=>{
  const orden={tipo:'VIDEO',servicio_id:uuid(),item_id:uuid(),motor:uuid(),fase:'PUBLICAR'}
  const ejecutar=previa=>ejecutarCalidad(orden,{
    servicio:async()=>[{tipo:'VIDEO',item:orden.item_id,previa}],
    datos:async()=>({job:{cut:uuid()}}),
    procesar:()=>assert.fail('no procesar un corte ajeno o ya cargado'),
  })
  for (const previa of [null,'SUBIENDO','VERIFICAR','PUBLICADO'])assert.equal((await ejecutar(previa)).estado,'REVISION')
  const privado=await ejecutarCalidad(orden,{
    servicio:async()=>[{tipo:'VIDEO',item:orden.item_id,permiso:null}],
    datos:async()=>({job:{cut:orden.motor},corte:'a'}),
    procesar:async()=>{},db:{query:async()=>({rows:[{estado:'PRIVADO'}]})}
  })
  assert.equal(privado.estado,'REVISION')
  assert.match(privado.motivo,/permiso/)
})

const bin=process.env.ARTE_PG_BIN
async function temporal(t) {
  const dir=await mkdtemp(join(tmpdir(),'orbit-noche-digitales-'))
  const data=join(dir,'pg'), port=50000+Math.floor(Math.random()*14000)
  const pass=uuid(),user='prueba_noche'
  const run=(f,...args)=>execFileSync(join(bin,f),args,{windowsHide:true,timeout:120000,stdio:'ignore'})
  await writeFile(join(dir,'pw'),pass+'\n',{mode:0o600})
  run('initdb','-D',data,'-U',user,'--locale=C','-E','UTF8','--no-sync','--auth=scram-sha-256','--pwfile='+join(dir,'pw'))
  run('pg_ctl','-D',data,'-l',join(dir,'pg.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start')
  const db=new pg.Pool({host:'127.0.0.1',user,password:pass,database:'postgres',port})
  t.after(async()=>{
    db.pruebaCliente?.release()
    await db.end()
    run('pg_ctl','-D',data,'-w','stop')
    await rm(dir,{recursive:true})
  })
  await db.query(`CREATE ROLE orbit_backend; CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE TABLE public.servicios(id uuid PRIMARY KEY, estado text, fecha_imagenes_recibidas date);
    CREATE TABLE public.config_operativa(modulo text,clave text,valor jsonb);
    CREATE TABLE public.servicio_recordatorios(id uuid, servicio_id uuid, recordatorio_id uuid, estado text, origen text, imagenes_cliente_urls text[], imagen_cliente_url text);
    CREATE TABLE public.digitales_envios(servicio_id uuid,estado text);
    CREATE TABLE public.piezas_digitales(id uuid DEFAULT gen_random_uuid(),servicio_id uuid,tipo text,estado text,
      aprobado_en timestamptz, aprobado_por uuid, generado_por uuid, generado_en timestamptz, formato text,
      url_publica text,publicado_en timestamptz,ig_permalink text,publicacion_media_id text,error text,control_auto jsonb);
    CREATE TABLE public.calidad_digital(servicio_id uuid,tipo text,estado text,externo text,corte text,detalle text);
    CREATE TABLE public.arte_versiones(id uuid PRIMARY KEY, servicio_item_id uuid,compra_item_id uuid,
       estado text CONSTRAINT arte_versiones_estado_check CHECK(estado<>''));
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO orbit_backend;`)
  for (const archivo of ['274_studio_noche_unica','275_noche_calidad'])
    await db.query(await readFile(new URL('../../migrations/'+archivo+'.sql',import.meta.url),'utf8'))
  return db
}

test('Postgres · dos servicios, tres motores, permiso de publicación, pausa, bloqueo común, ninguna repetición',{skip:!bin},async t=>{
  const db=await temporal(t)
  const mapa={VIDEO:uuid(),MEMORIAL:uuid(),SHORT:uuid()}
  await db.query("INSERT INTO config_operativa VALUES('DIGITALES','recordatorios_tipo',$1)",[mapa])
  const nuevo=async()=>{
    const id=uuid()
    await db.query("INSERT INTO servicios VALUES($1,'ACTIVO',current_date)",[id])
    for (const [tipo,rec] of Object.entries(mapa)){
      await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO',NULL,$4,NULL)",
        [uuid(),id,rec,Array(({VIDEO:5,SHORT:3,MEMORIAL:1})[tipo]).fill('foto-sintetica')])
    }
    return id
  }
  const previo=await nuevo()
  const {rows:[{desde}]}=await db.query("UPDATE studio_noche SET desde=now() RETURNING desde")
  const servicios=await Promise.all([nuevo(),nuevo()])
  const motores={videos:[],shorts:[]}
  for(const id of servicios){
    motores.videos.push({tipo:'VIDEO',lote:lote(id),id:uuid()})
    motores.shorts.push({tipo:'SHORT',lote:lote(id),id:lote(id+'short')})
  }
  // Sin datos ni conexiones de Orbit. Los trabajadores usan su rol real y se
  // adelanta únicamente el reloj del SELECT de la franja de ejecución.
  const cliente=await db.connect()
  db.pruebaCliente=cliente
  await cliente.query('SET ROLE orbit_backend')
  let hora=12
  const api={query:(sql,args)=>cliente.query(sql.replace("extract(hour from clock_timestamp() at time zone 'America/Bogota')",String(hora)),args)}
  const ds=await listarDigitales(api,desde,motores)
  assert.equal(ds.length,6)
  assert.ok(!ds.some(p=>p.servicio_id===previo))
  const anterior=await listarDigitales(api,desde,{videos:[{tipo:'VIDEO',lote:lote(previo),id:uuid(),fecha:Date.now()}]})
  const aviso=anterior.filter(p=>p.servicio_id===previo)
  assert.deepEqual(aviso.map(p=>[p.tipo,p.estado,p.continuar]),[['VIDEO','PENDIENTE',true]])
  await Promise.all([encolar(api,ds),encolar(db,ds),encolar(db,ds)])
  await sincronizarDigitales(api,ds)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM studio_noche_piezas')).rows[0].n,6)
  const orden=[],cargas=new Set()
  let activos=0,maximo=0
  const bloquear=async fn=>{
    if(activos)return
    maximo=Math.max(++activos,maximo)
    try{return await fn()}finally{activos--}
  }
  const trabajo=async c=>{
    if(c.fase==='COMPROBAR')return {estado:'GENERADO',motivo:'Corte confirmado'}
    if(c.tipo==='MEMORIAL'){
      await db.query("UPDATE piezas_digitales SET estado='APROBADO',aprobado_en=now(),control_auto=$2 WHERE servicio_id=$1 AND tipo='MEMORIAL'",[c.servicio_id,{publicar:true}])
      return {estado:'APROBADO',motivo:'Calidad confirmó el corte'}
    }
    assert.ok(!cargas.has(c.tarea_id))
    cargas.add(c.tarea_id)
    await db.query("INSERT INTO piezas_digitales(servicio_id,tipo,estado,url_publica,publicado_en) VALUES($1,$2,'PUBLICADO',$3,now())",
      [c.servicio_id,c.tipo,'https://www.youtube.com/watch?v=0123456789a'])
    orden.push(c.servicio_id+' / publicar '+c.tipo)
    return {estado:'PUBLICADO',motivo:'Procesamiento confirmado'}
  }
  let pausado=false
  for(let paso=0;paso<80;paso++){
    const p=await cabecera(api)
    if(!p)break
    const tarea=await iniciar(api,p)
    const r=await bloquear(()=>ejecutarDigital(api,tarea,{...motores,ahora:Date.now(),
      otorgar:async job=>{
        const lista=job.tipo==='VIDEO'?motores.videos:motores.shorts
        assert.equal(job.lote,lote(p.servicio_id))
        lista.splice(lista.findIndex(j=>j.id===job.id),1)
        orden.push(p.servicio_id+' / generar '+p.tipo)
        return true
      },
      ejecutarMemorial:async()=>{
        await db.query("INSERT INTO piezas_digitales(servicio_id,tipo,estado,generado_en) VALUES($1,'MEMORIAL','GENERADO',now())",[p.servicio_id])
        orden.push(p.servicio_id+' / generar MEMORIAL')
        return true
      },
      publicarMemorialNocturno:async()=>{
        await db.query("UPDATE piezas_digitales SET estado='PUBLICADO',publicado_en=now(),ig_permalink='https://www.instagram.com/reel/simulacion/' WHERE servicio_id=$1 AND tipo='MEMORIAL'",[p.servicio_id])
        orden.push(p.servicio_id+' / publicar MEMORIAL')
        return {status:200}
      }
    }))
    await resultado(api,tarea,r)
    const atender=cine=>atenderTurno({db:api,cine,bloquear,ejecutar:trabajo})
    if(!pausado && r.agente==='Cine' && r.motivo.includes('Verificando el archivo')){
      assert.equal(await atender(true),undefined)
      hora=23
      await db.query('UPDATE studio_noche SET pausa=true')
      assert.equal(await atender(true),undefined)
      await db.query('UPDATE studio_noche SET pausa=false')
      pausado=true
    }
    await Promise.all([atender(true),atender(false)])
  }
  assert.equal(maximo,1)
  const esperado=[]
  for(const p of ds.filter(p=>p.tipo==='VIDEO').sort((a,b)=>a.fecha-b.fecha||a.servicio_id.localeCompare(b.servicio_id))){
    for(const tipo of ['VIDEO','MEMORIAL','SHORT'])for(const accion of ['generar','publicar'])esperado.push(p.servicio_id+' / '+accion+' '+tipo)
  }
  assert.deepEqual(orden,esperado)
  assert.equal(cargas.size,4)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM studio_noche_piezas WHERE estado='PUBLICADO'")).rows[0].n,6)
})
