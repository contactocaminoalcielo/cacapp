import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { analizarOriginal, catalogo, firmaCatalogo, sustituir } from '../src/impresos/sustituciones.js'

const storage=(process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const base=storage+'/object/public/fotos-clientes/servicio/'
const pedido={id:'pedido',servicio:'servicio',mascota:'mascota',pieza:'postales',
  fotos:[base+'pedido/0.jpg',base+'pedido/1.jpg']}
const imagen=(background,width=640,height=480)=>sharp({create:{width,height,channels:3,background}})
const cara=detalle=>({detalle,cabeza:{x:.5,y:.33,fin:.56,tocaBorde:false,
  rasgos:[[.42,.33],[.58,.33],[.50,.46]]}})
const cortada=async(indice=0)=>({indice,bytes:await imagen(indice ? '#233344':'#777777').png().toBuffer(),
  corte:{cortada:true,apta:false,motivo:'corte '+indice,calidad:0}})

test('Recupera una desconexión de visión y acota los reintentos sin repetir una detección vacía',async()=>{
  const bytes=await imagen('#999').png().toBuffer()
  const caida=()=>{throw new TypeError('fetch failed',{cause:{code:'UND_ERR_SOCKET'}})}
  let intentos=0
  const salida=await analizarOriginal(bytes,true,async b=>{
    assert.equal(b,bytes)
    return ++intentos===1 ? caida() : cara(120)
  })
  assert.equal(intentos,2)
  assert.equal(salida.sujeto.detalle,120)
  intentos=0
  assert.deepEqual(await analizarOriginal(bytes,true,async()=>{intentos++;return caida()}),{bytes})
  assert.equal(intentos,2)
  intentos=0
  assert.deepEqual(await analizarOriginal(bytes,true,async()=>{intentos++;return null}),{bytes})
  assert.equal(intentos,1)
})

// Cada URL y respuesta de visión se resuelve aquí. Registrar las llamadas
// fuera de los mocks, ya que una candidata que falla se descarta en silencio.
function simular(fotos) {
  const otras=fotos.map(({pieza='afiche'},indice)=>({url:base+'otro/'+indice+'.jpg',item:'otro',indice,pieza}))
  const visitas={busquedas:0,descargas:[],detecciones:[]}
  const r={...pedido,buscarAlternativas:async()=>{visitas.busquedas++; return otras}}
  const deps={
    descargar:async url=>{
      const i=otras.findIndex(f=>f.url===url)
      visitas.descargas.push(i)
      if (!fotos[i]?.bytes) throw Error('Descarga fallida')
      return fotos[i].bytes
    },
    detectar:async bytes=>{
      const i=fotos.findIndex(f=>f.bytes===bytes)
      visitas.detecciones.push(i)
      if (!fotos[i].sujeto) throw Error('Visión no disponible')
      return fotos[i].sujeto
    },
  }
  return {r,deps,visitas,lista:catalogo(r,otras)}
}

test('Sin corte confirmado no busca ni descarga alternativas, incluso si la visión falla',async()=>{
  const {r,deps,visitas}=simular([])
  const bytes=await imagen('#aa6644').jpeg().toBuffer()
  const apagada=await analizarOriginal(bytes,false,deps.detectar)
  assert.deepEqual(apagada,{bytes})
  assert.deepEqual(visitas.detecciones,[])
  const error=await analizarOriginal(bytes,true,async()=>{throw Error('Sin visión')})
  const sana=await analizarOriginal(bytes,true,async()=>cara(130))
  assert.ok(sana.corte.apta)
  assert.equal(await sustituir(r,[apagada,error,sana],deps),undefined)
  assert.deepEqual(visitas,{busquedas:0,descargas:[],detecciones:[]})
})

test('Sin alternativas conserva la toma cortada y devuelve la firma para reintentar si cambia el catálogo',async()=>{
  const {r,deps,visitas}=simular([])
  const entrada=await cortada()
  const anterior={...entrada}
  assert.equal(await sustituir(r,[entrada],deps),firmaCatalogo([]))
  assert.deepEqual(entrada,anterior)
  assert.deepEqual(visitas,{busquedas:1,descargas:[],detecciones:[]})
})

test('Descarta la misma foto recomprimida en otra URL y usa la primera alternativa válida de un impreso',async()=>{
  const entradas=[await cortada(),{indice:1,bytes:await imagen('#457785').png().toBuffer()}]
  const copia=await sharp(entradas[1].bytes).resize(960,720).jpeg({quality:84}).toBuffer()
  const nueva=await imagen('#77bb44').withMetadata({orientation:6}).jpeg().toBuffer()
  const {r,deps,visitas,lista}=simular([
    {bytes:copia,sujeto:cara(450)},{bytes:nueva,sujeto:cara(160)},{pieza:'otro'},
  ])
  const original=entradas[1].bytes
  assert.equal(await sustituir(r,entradas,deps),undefined)
  assert.deepEqual(visitas,{busquedas:1,descargas:[0,1],detecciones:[1]})
  assert.equal(entradas[0].bytes,nueva)
  assert.deepEqual([entradas[0].indice,entradas[0].w,entradas[0].h],[0,480,640])
  assert.deepEqual(entradas[0].sustitucion,{huella:lista[1].huella,indice:1,pieza:'afiche',motivo:'corte 0'})
  assert.equal(entradas[1].bytes,original)
  assert.equal(entradas[1].sustitucion,undefined)
})

test('Distingue una toma extra del mismo encargo de las ofrecidas por otro producto',async()=>{
  const extra=base+'pedido/extra.jpg'
  const r={...pedido,fotos:[...pedido.fotos,extra]}
  const entrada=await cortada()
  const bytes=await imagen('#ddbbaa').png().toBuffer()
  const deps={descargar:async url=>url===extra ? bytes : null,detectar:async()=>cara(140)}
  assert.equal(await sustituir(r,[entrada],deps),undefined)
  assert.equal(entrada.bytes,bytes)
  assert.deepEqual(entrada.sustitucion,{huella:catalogo(r,[])[0].huella,indice:2,
    pieza:r.pieza,motivo:'corte 0',mismoPedido:true})
})

test('Al repetir el mismo índice se conserva una sola sustituta al editar',async()=>{
  const entradas=[await cortada(),await cortada()]
  const {r,deps}=simular([{bytes:await imagen('#774422').jpeg().toBuffer(),sujeto:cara(140)}])
  assert.equal(await sustituir(r,entradas,deps),undefined)
  assert.ok(entradas[0].sustitucion)
  assert.deepEqual(entradas[0].sustitucion,entradas[1].sustitucion)
  assert.equal(entradas[0].bytes,entradas[1].bytes)
})

test('Dos cortes reciben las dos mejores candidatas distintas sin reutilizar ninguna',async()=>{
  const entradas=[await cortada(),await cortada(1)]
  const primera=await imagen('#aabbcc').jpeg().toBuffer()
  const segunda=await imagen('#bb7722').jpeg().toBuffer()
  const {r,deps,visitas,lista}=simular([
    {bytes:await imagen('#2255bb').jpeg().toBuffer(),sujeto:cara(35)},
    {bytes:segunda,sujeto:cara(110)},
    {bytes:await sharp(segunda).png().toBuffer(),sujeto:cara(250)},
    {bytes:primera,sujeto:cara(380)},
  ])
  assert.equal(await sustituir(r,entradas,deps),undefined)
  assert.deepEqual(visitas.detecciones,[0,1,3])
  assert.equal(entradas[0].bytes,primera)
  assert.equal(entradas[1].bytes,segunda)
  assert.deepEqual(entradas.map(e=>e.sustitucion.huella),[lista[3].huella,lista[1].huella])
  assert.deepEqual(entradas.map(e=>e.sustitucion.motivo),['corte 0','corte 1'])
})

test('Un error, poco tamaño, desenfoque u otro corte no impiden buscar una toma útil para uno de los dos',async()=>{
  const entradas=[await cortada(),await cortada(1)]
  const anterior={...entradas[1]}
  const nueva=await imagen('#4477bb').png().toBuffer()
  const {r,deps,lista}=simular([
    {},{bytes:Buffer.from('ilegible')},{bytes:await imagen('#135777').jpeg().toBuffer()},
    {bytes:await imagen('#aa0033',640,479).jpeg().toBuffer(),sujeto:cara(450)},
    {bytes:await imagen('#673210').jpeg().toBuffer(),sujeto:cara(3)},
    {bytes:await imagen('#bb0011').jpeg().toBuffer(),sujeto:{detalle:180,cabeza:{
      x:.09,y:.33,fin:.56,tocaBorde:true,rasgos:[[.01,.33],[.17,.33],[.09,.46]]}}},
    {bytes:nueva,sujeto:cara(120),pieza:'otro'},
  ])
  assert.equal(await sustituir(r,entradas,deps),firmaCatalogo(lista))
  assert.equal(entradas[0].bytes,nueva)
  assert.equal(entradas[0].sustitucion.pieza,'otro')
  assert.deepEqual(entradas[1],anterior)
})

test('El catálogo limita la búsqueda y vincula cada referencia a su mascota, servicio y toma',()=>{
  const extra=base+'pedido/extra.jpg'
  const r={...pedido,fotos:[...pedido.fotos,base+'ajeno/otro.jpg',extra]}
  const otras=Array.from({length:14},(_,indice)=>({url:base+'otro/'+indice+'.jpg',item:'otro',indice,pieza:'afiche'}))
  const lista=catalogo(r,otras)
  assert.equal(lista.length,12)
  assert.equal(lista[0].url,extra)
  assert.equal(lista[0].indice,3)
  assert.equal(lista[1].url,otras[0].url)
  for (const cambio of [{mascota:'otra'},{servicio:'otro'},{fotos:[...pedido.fotos,base+'pedido/nueva.jpg']}])
    assert.notEqual(firmaCatalogo(catalogo({...r,...cambio},otras)),firmaCatalogo(lista))
})
