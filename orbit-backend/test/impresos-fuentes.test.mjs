import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { buscarAlternativas, buscarAlternativasLote } from '../src/impresos/fuentes.js'

const storage = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const servicio=randomUUID(), mascota=randomUUID(), id=randomUUID()
const foto = (item,n,s=servicio) => storage+'/object/public/fotos-clientes/'+s+'/'+item+'/foto-'+n+'.jpg'
const mono = {id,servicio,mascota,nombre:'Mono',fotos:Array.from({length:6},(_,i)=>foto(id,i))}
const origen = (pieza,n) => {
  const id=randomUUID()
  return {id,mascota,servicio,pieza,urls:Array.from({length:n},(_,i)=>foto(id,i))}
}
const consulta = (...rows) => ({query:async (_sql,args)=>{
  assert.deepEqual(args,[[id],[servicio],[mascota]])
  return {rows:rows.map(o=>({...o,destino:id}))}
}})

test('Solo propone fotos nuevas de la misma ficha y conserva la posición real de la segunda postal',async()=>{
  const postal=origen('postales',2), otro=origen('otro',1), afiche=origen('afiche',1)
  const r={...mono,fotos:[postal.urls[0],...mono.fotos.slice(1)]}
  const db=consulta(otro,afiche,postal,{...postal,mascota:randomUUID()},origen('otro',0))
  assert.deepEqual(await buscarAlternativas(db,r),[
    {url:postal.urls[1],item:postal.id,pieza:'postales',indice:1},
    {url:afiche.urls[0],item:afiche.id,pieza:'afiche',indice:0},
    {url:otro.urls[0],item:otro.id,pieza:'otro',indice:0},
  ])
  for (const campo of ['id','servicio','mascota','fotos']) {
    assert.deepEqual(await buscarAlternativas({query:assert.fail},{...mono,[campo]:null}),[])
  }
})

test('Descarta rutas ajenas, copias sin origen vigente y fichas incoherentes aunque coincida el nombre',async()=>{
  const p=origen('postales',1), ajeno=randomUUID()
  const db=consulta({...p,mascota:ajeno,nombre:'Mono'}, {...p,servicio:ajeno,urls:[foto(p.id,1,ajeno)]},
    {...p,id,urls:[foto(id,22)]},{...p,primera:foto(p.id,5)},
    {...p,urls:[foto(ajeno,0), foto(p.id,1,ajeno), foto('oferta-'+ajeno,2),
      'https://externo.example/foto.jpg', foto(p.id,3)+'?x=1', foto(p.id,4).replace('foto-4','../foto-4')]})
  assert.deepEqual(await buscarAlternativas(db,mono),[])
})

test('Admite la oferta vinculada y la foto singular, sin duplicar ni exceder doce alternativas',async()=>{
  const p=origen('postales',0), q=origen('otro',16), oferta=randomUUID()
  p.oferta=oferta
  p.primera=foto('oferta-'+oferta,0)
  q.urls.splice(1,0,q.urls[0])
  const fotos=await buscarAlternativas(consulta(q,p),mono)
  assert.equal(fotos.length,12)
  assert.equal(new Set(fotos.map(f=>f.url)).size,12)
  assert.deepEqual(fotos[0],{item:p.id,pieza:'postales',indice:0,url:p.primera})
  assert.equal(fotos.at(-1).indice,11)
})

test('El lote revisa varias líneas en una consulta y mantiene la selección de cada una separada',async t=>{
  const p=origen('postales',1), q=origen('otro',1), r=origen('afiche',14)
  const mismoServicio={...mono,id:randomUUID(),fotos:q.urls}
  const otro={...mono,id:randomUUID(),servicio:randomUUID(),mascota:randomUUID()}
  const db={query:t.mock.fn(async(_sql,args)=>{
    assert.deepEqual(args,[[id,mismoServicio.id,otro.id],[servicio,servicio,otro.servicio],[mascota,mascota,otro.mascota]])
    return {rows:[
      {...r,destino:id}, {...p,destino:mismoServicio.id}, {...q,destino:mismoServicio.id},
      {...p,destino:otro.id},
    ]}
  })}
  assert.deepEqual(await buscarAlternativasLote(db,[]),new Map())
  const lote=await buscarAlternativasLote(db,[mono,mismoServicio,otro])
  assert.equal(db.query.mock.callCount(),1)
  assert.equal(lote.get(id).length,12)
  assert.deepEqual(lote.get(mismoServicio.id),[{url:p.urls[0],item:p.id,pieza:'postales',indice:0}])
  assert.deepEqual(lote.get(otro.id),[])
})

const port=Number(process.env.ORBIT_IMPRESOS_TEST_PORT)
test('SQL restringe las fotos al servicio y la mascota, comprueba la oferta y retira las bajas', {skip:!port},async t=>{
  assert.ok(Number.isInteger(port) && port>1024 && port!==5432)
  const {default:pg}=await import('pg')
  const con=new pg.Client({host:'127.0.0.1',user:'postgres',database:'postgres',port})
  await con.connect()
  t.after(()=>con.end())
  // Las tablas viven solo durante esta conexión. No se altera el esquema del taller.
  const db={query:(sql,params)=>con.query(sql.replaceAll('public.','pg_temp.'),params)}
  await con.query(`
    CREATE TEMP TABLE servicios (id uuid, mascota_id uuid, estado text);
    CREATE TEMP TABLE servicio_recordatorios (id uuid, servicio_id uuid, recordatorio_id uuid,
      estado text, origen text, imagen_cliente_url text, imagenes_cliente_urls text[]);
    CREATE TEMP TABLE recordatorios (id uuid, nombre text, nombre_cliente text,
      requiere_imagen boolean, solo_nombre boolean, max_fotos int);
    CREATE TEMP TABLE oferta_respuestas (oferta_id uuid, servicio_id uuid, servicio_recordatorio_id uuid);
  `)
  const afiche=randomUUID(), postal=randomUUID(), item=randomUUID(), oferta=randomUUID(), otro=randomUUID()
  const urls=[foto('oferta-'+oferta,0),foto('oferta-'+oferta,1)]
  await con.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION'),($3,$2,'EN_PRODUCCION')",
    [servicio,mascota,otro])
  await con.query(`INSERT INTO recordatorios VALUES
    ($1,'Afiche',NULL,true,false,6), ($2,'Dos piezas','Postales personalizadas',true,false,2)`,[afiche,postal])
  await con.query(`INSERT INTO servicio_recordatorios VALUES
    ($1,$2,$3,'EN_PROCESO','PLAN',NULL,$4),
    ($5,$2,$6,'LISTO','ADICIONAL',NULL,$7),
    ($8,$9,$6,'LISTO','ADICIONAL',NULL,$10)`,
    [id,servicio,afiche,mono.fotos,item,postal,urls,otro,otro,[foto(otro,9)]])
  await con.query('INSERT INTO oferta_respuestas VALUES($1,$2,$3)',[oferta,otro,item])
  assert.deepEqual(await buscarAlternativas(db,mono),[])
  await con.query('UPDATE oferta_respuestas SET servicio_id=$1',[servicio])
  assert.deepEqual(await buscarAlternativas(db,mono),urls.map((url,indice)=>({url,item,pieza:'postales',indice})))
  assert.deepEqual(await buscarAlternativas(db,{...mono,mascota:randomUUID()}),[])
  assert.deepEqual(await buscarAlternativas(db,{...mono,servicio:otro}),[])
  for (const [sql,clave] of [
    ["UPDATE servicio_recordatorios SET estado='NA'",item],
    ["UPDATE servicio_recordatorios SET origen='REMOVIDO'",item],
    ["UPDATE servicio_recordatorios SET estado='LISTO'",id],
    ['UPDATE recordatorios SET requiere_imagen=false',postal],
    ['UPDATE recordatorios SET solo_nombre=true',postal],
    ['UPDATE recordatorios SET max_fotos=0',postal],
    ["UPDATE servicios SET estado='CANCELADO'",servicio],
  ]) {
    await con.query('BEGIN')
    await con.query(sql+' WHERE id=$1',[clave])
    assert.deepEqual(await buscarAlternativas(db,mono),[],sql)
    await con.query('ROLLBACK')
  }
})
