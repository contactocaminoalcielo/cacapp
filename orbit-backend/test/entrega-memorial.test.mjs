import test, {mock} from 'node:test'
import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import {accesoFamilia,enlaceFamilia,validarEnlace,codigoFamilia,verificaCodigo,leerCodigo} from '../src/entrega-memorial.js'

const id='11111111-1111-4111-8111-111111111111'
const p={id,servicio_id:'servicio',tipo:'MEMORIAL',estado:'APROBADO',archivo_path:'entrega-memorial.test.mjs',
  generado_en:new Date(1000),aprobado_en:new Date(1500),aprobado_por:id}
const key='test-only', base='https://example.invalid/api', now=Date.now()
const url=enlaceFamilia(key,base,p,now)
const token=url.split('=')[1]
test('Enlace corto de WhatsApp rechaza cambios, colisiones, cortes nuevos y vencimiento',()=>{
  const code=codigoFamilia(key,p,now)
  assert.equal(code.length,24)
  assert.equal(leerCodigo(code,now).sufijo,p.id.slice(-4))
  assert.ok(verificaCodigo(key,p,code,now))
  assert.equal(verificaCodigo(key,{...p,id:'otro-1111'},code,now),false)
  assert.equal(verificaCodigo(key,{...p,aprobado_en:new Date(1600)},code,now),false)
  assert.equal(verificaCodigo(key,p,code.slice(0,-1)+(code.endsWith('A')?'B':'A'),now),false)
  assert.equal(verificaCodigo(key,p,code,now+604800000),false)
})

test('Enlace de 7 días vinculado al servicio, al archivo y al corte aprobado',()=>{
  assert.ok(validarEnlace(key,base,p,url))
  assert.ok(accesoFamilia(key,p,token,now+604799000))
  assert.ok(!accesoFamilia(key,p,token,now+604800000))
  for(const cambio of [{id:'otro'},{servicio_id:'otro'},{tipo:'SHORT'},{estado:'GENERADO'},
    {estado:'DESCARTADO'},{archivo_path:'otra'},{generado_en:new Date(1700)},{aprobado_por:null},
    {aprobado_en:new Date(1600)}]) assert.equal(accesoFamilia(key,{...p,...cambio},token),false)
  for(const t of [null,[],token+'1',token.slice(1)]) assert.equal(accesoFamilia(key,p,t),false)
  assert.ok(!validarEnlace(key,base,p,url.replace('example','falso')))
  assert.ok(!validarEnlace(key+'no',base,p,url))
})

process.env.MEMORIAL_SIGN_SECRET=key
process.env.PUBLIC_API_BASE=base
process.env.MEMORIAL_DATA_DIR=fileURLToPath(new URL('.',import.meta.url))
let permiso=false, enviado=false, pendiente=false, pieza=p, registros=0
const client={release(){},async query(sql) {
  if (sql.includes('FOR UPDATE OF s')) return {rows:[{ig_autorizado:permiso}]}
  if (sql.includes('SELECT 1 FROM public.digitales_envios')) return {rowCount:Number(enviado)}
  if (sql.includes('FROM public.piezas_digitales')) return {rows:[pieza]}
  if (sql.includes('bool_or')) return {rows:[{tipo:'MEMORIAL',activa:true},...(pendiente?[{tipo:'VIDEO',activa:true}]:[])]}
  if (sql.includes('INSERT INTO public.digitales_envios')) registros++
  if (['BEGIN','ROLLBACK'].includes(sql)) return {}
  throw Error('Consulta inesperada en vista previa')
}}
mock.module('../src/db.js',{namedExports:{log:()=>{},pool:{connect:async()=>client,query:async()=>({rows:[p]})}}})
mock.module('../src/whatsapp.js',{namedExports:{enviarPlantillaGenerica:assert.fail,
  consultarEstadoMensajeOperativo:assert.fail,transporteWhatsAppOperativo:assert.fail}})
const {registrarEnvio,servirArchivo}=await import('../src/digitales.js')
test('El reproductor recibe solo los bytes pedidos y deniega una firma manipulada',async()=>{
  for(const [firma,range,status] of [[token,'bytes=0-5',206],[token+'x','bytes=0-5',403],[token,'bytes=8-2',416]]) {
    const chunks=[], headers={}
    const res=new Writable({write(data,_,done){chunks.push(data);done()}})
    res.setHeader=(k,v)=>{headers[k]=v}
    res.status=n=>{res.statusCode=n;return res}
    const fin=once(res,'finish')
    await servirArchivo({params:{id},query:{familia:firma},headers:{range}},res)
    await fin
    assert.equal(res.statusCode,status)
    assert.equal(headers['Cache-Control'],'private, no-store')
    if(status===206) assert.equal(Buffer.concat(chunks).length,6)
  }
})
const probar=async (link=url)=> (await registrarEnvio({servicioId:p.servicio_id,personalId:id,mensaje:link,
  enlaceMemorial:link,validar:true})).status
test('Abrir WhatsApp no registra ni envía. Exige todas las piezas y permiso vigente para el Reel',async()=>{
  assert.equal(await probar(),200)
  assert.equal(await probar(url+'x'),409)
  pendiente=true
  assert.equal(await probar(),409)
  pendiente=false
  enviado=true
  assert.equal(await probar(),409)
  enviado=false
  const reel='https://www.instagram.com/reel/test/'
  pieza={...p,estado:'PUBLICADO',ig_permalink:reel}
  assert.equal(await probar(reel),409)
  permiso=true
  assert.equal(await probar(reel),200)
  permiso=false
  assert.equal(await probar(),200)
  assert.equal(registros,0)
})
