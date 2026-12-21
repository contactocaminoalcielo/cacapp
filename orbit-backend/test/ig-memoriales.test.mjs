// node --experimental-test-module-mocks --test test/ig-memoriales.test.mjs
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { estadoIG, autorizaIG, marcarMemoriales, confirmaRevision, CUENTA, USUARIO } from '../src/ig-permisos.js'

const ok = {autorizacion:{aceptada:true,politica_version:'1.2',modalidad_memorial:'INSTAGRAM',memorial_instagram:true}}
const fecha = new Date('2026-01-01T00:00:00Z')
const revision = {solo_mascota:true,aprobado_en:fecha.toISOString()}
const id = '11111111-1111-4111-8111-111111111111'

test('Credencial y activación requieren dos condiciones independientes y una fecha efectiva',()=>{
  const env = {IG_PUBLICAR:'1',IG_PUBLICAR_DESDE:fecha.toISOString()}
  for (const [e,token] of [[{},true],[env,false],[{IG_PUBLICAR:'1'},true],[{...env,IG_PUBLICAR_DESDE:'2099-01-01T00:00:00Z'},true]]) {
    assert.equal(estadoIG(e,token).ig_configurado,false)
  }
  assert.equal(estadoIG(env,true).ig_configurado,true)
})

test('El portal exige aceptación explícita y memorial vigente identificado por el catálogo',async()=>{
  const items = [{sr_id:'1',recordatorio:{id:'m'}},{sr_id:'2',recordatorio:{id:'v'}}]
  const client={query:async()=>({rows:[{id:'m'}]})}
  const cfg={ig_configurado:true,ig_desde:fecha.toISOString()}
  for (const s of [{},{created_at:new Date(0)},{created_at:fecha,estado:'ENTREGADO'},{created_at:fecha,estado:'CANCELADO'}]) {
    await marcarMemoriales(client,items,s,cfg)
    assert.equal(autorizaIG(ok,items,new Set()),false)
  }
  await marcarMemoriales(client,items,{created_at:fecha},cfg)
  for(const p of [{},{autorizacion:{aceptada:true}},{autorizacion:{memorial_instagram:'true'}},{autorizacion:{memorial_instagram:false}}]){
    assert.equal(autorizaIG(p,items,new Set()),false)
  }
  assert.equal(autorizaIG(ok,items,new Set(['1'])),false)
  assert.equal(autorizaIG(ok,items.slice(1),new Set()),false)
  assert.equal(autorizaIG(ok,items,new Set()),true)
  for(const cambio of [{aceptada:false},{politica_version:'1.1'},{modalidad_memorial:'PRIVADO'},
    {modalidad_memorial:null},{memorial_instagram:false},{memorial_instagram:'true'}]) {
    assert.equal(autorizaIG({autorizacion:{...ok.autorizacion,...cambio}},items,new Set()),false)
  }
})

test('No acepta una revisión anterior ni una pieza sin confirmación de solo mascota',()=>{
  assert.equal(confirmaRevision(revision,{aprobado_en:fecha}),true)
  assert.equal(confirmaRevision(revision,{aprobado_en:new Date(0)}),false)
  assert.equal(confirmaRevision({...revision,solo_mascota:false},{aprobado_en:fecha}),false)
})

let activa=false, permiso=true, reservada=false, llamadas=[], consultas=[]
const origen=await import('../src/ig-permisos.js')
mock.module('../src/ig-permisos.js',{namedExports:{
  ...origen, credencial:()=> 'fake', estadoIG:()=>({ig_configurado:activa,ig_desde:fecha.toISOString()}),
}})
mock.module('../src/db.js',{namedExports:{log:()=>{},pool:{query:async(sql)=>{
  consultas.push(sql)
  if(sql.startsWith('SELECT aprobado_en'))return {rows:[{aprobado_en:fecha}]}
  if(sql.includes('RETURNING p.mascota_nombre')){
    assert.match(sql,/p.estado='APROBADO'/)
    assert.match(sql,/MEMORIAL_INSTAGRAM/)
    assert.match(sql,/REVOCA/)
    assert.match(sql,/s.created_at >= \$2/)
    assert.match(sql,/p.aprobado_en >= p.generado_en/)
    if(!permiso||reservada)return {rowCount:0}
    reservada=true
    return {rowCount:1,rows:[{mascota_nombre:'Demo'}]}
  }
  if(sql.includes('SELECT 1 FROM public.piezas_digitales p,'))return {rowCount:permiso?1:0}
  return {rowCount:1}
}}}})
mock.module('../src/digitales.js',{namedExports:{
  uuidOrNull:x=>x, cargarConfigDigitales:async()=>({}), urlArchivoAbsoluta:()=> 'https://example.invalid/demo'
}})
const ig=await import('../src/digitales-ig.js')
const enviar=()=>ig.publicarInstagram({id,personalId:id,revision})
const simular=(t,revocar=false)=>{
  llamadas=[]; consultas=[]; reservada=false; permiso=true; activa=true
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    llamadas.push(url)
    assert.equal(url.includes('fake'),false)
    assert.equal(opts.headers.Authorization,'Bearer fake')
    if(url.endsWith('/media')){
      assert.equal(opts.body.get('thumb_offset'),'6000')
      assert.equal(opts.body.has('cover_url'),false)
    }
    if(url.includes('status_code')&&revocar) permiso=false
    const body=url.includes('username')?{id:CUENTA,username:USUARIO}:
      url.includes('status_code')?{status_code:'FINISHED'}:{id:'12345'}
    return {ok:true,json:async()=>body}
  })
  t.mock.method(globalThis,'setTimeout',cb=>queueMicrotask(cb))
}

test('Pausa, permiso ausente y revisión vieja bloquean antes de contactar Meta',async t=>{
  simular(t)
  activa=false
  assert.equal((await enviar()).status,403)
  assert.equal(consultas.length,0)
  activa=true
  assert.equal((await ig.publicarInstagram({id,personalId:id})).status,409)
  permiso=false
  assert.equal((await enviar()).status,409)
  assert.equal(llamadas.length,0)
})
test('Revocación durante el procesamiento bloquea media_publish',async t=>{
  simular(t,true)
  await enviar()
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(llamadas.some(x=>x.endsWith('/media')))
  assert.ok(!llamadas.some(x=>x.endsWith('/media_publish')))
  assert.ok(consultas.some(s=>s.includes("SET estado='APROBADO'")))
})
test('Dos clics concurrentes crean un solo Reel simulado',async t=>{
  simular(t)
  const r=await Promise.all([enviar(),enviar()])
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(r.map(x=>x.status).sort(),[200,409])
  assert.equal(llamadas.filter(x=>x.endsWith('/media_publish')).length,1)
  assert.equal(llamadas.filter(x=>x.endsWith('/media')).length,1)
  assert.ok(consultas.some(s=>s.includes("SET estado='PUBLICADO',ig_permalink=$2")))
  assert.ok(!consultas.some(s=>s.includes('url_publica=$2') || s.includes('INSERT INTO public.digitales_envios')))
})
