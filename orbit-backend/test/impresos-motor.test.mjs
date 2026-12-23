import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {PDFDocument} from 'pdf-lib'
import {reglasRetrato} from '../src/studio-retrato.js'
import {elaborarImpreso,ajustesValidos} from '../src/impresos/motor.js'
import {lotePostales} from '../src/impresos/pdf.js'

const storage=(process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const pedido=(pieza,n)=>({
  id:'pedido',servicio:'servicio',nombre:'Ángel Pequeñín',pieza,cantidad:1,max_fotos:n,
  fotos:Array.from({length:n},(_,i)=>storage+'/object/public/fotos-clientes/servicio/pedido/'+i+'.jpg'),
})
const reglas=reglasRetrato({general:{aprobacion_humana:false}})
const sujeto={x0:.3,x1:.7,y0:.2,y1:.8,detalle:56,
  cabeza:{x:.5,y:.38,fin:.58,bordes:[[.41,.2,.58],[.39,.27,.61],[.41,.5,.59]]}}
const detectar=async()=>sujeto
const crear=(width,height)=>sharp({create:{width,height,channels:3,background:'#997663'}})

test('Solo se descargan entradas válidas y todos los controles tienen límites',async()=>{
  const r=pedido('afiche',6)
  const ajuste={modo:'auto',zoom:1,x:50,y:50,auto:true,nitidez:0,brillo:0,color:0}
  assert.ok(ajustesValidos({fotos:Array(6).fill(ajuste)},r))
  for(const campo of [{indice:6},{zoom:2.6},{x:-1},{brillo:101},{url:'ajena'}])
    assert.equal(ajustesValidos({fotos:Array(6).fill({...ajuste,...campo})},r),false)
  for(const cambio of [{primera:r.fotos[1]},{nombre:' '},{cantidad:0},{fotos:r.fotos.slice(0,5)},
    {fotos:[...r.fotos.slice(0,5),'https://example.org/otra.jpg']}]){
    const salida=await elaborarImpreso({...r,...cambio},reglas,{descargar:()=>assert.fail('No debe descargar')})
    assert.equal(salida.estado,'BLOQUEADO')
  }
})

test('Una pareja con rasgos seguros admite aprobación automática y conserva la imposición al agrupar',async()=>{
  const bytes=await crear(1800,1200).jpeg().toBuffer()
  const r=pedido('postales',2)
  const salida=await elaborarImpreso({...r,cantidad:5},reglas,{descargar:async()=>bytes,detectar})
  assert.equal(salida.estado,'APROBADO')
  assert.ok(salida.encuadres.every(e=>e.ppp===300 && !e.completa))
  assert.equal((await PDFDocument.load(salida.pdf)).getPageCount(),4)
  const lote=await lotePostales([{binario:salida.pdf,cantidad:5},{binario:salida.pdf,cantidad:1}])
  assert.equal((await PDFDocument.load(lote)).getPageCount(),4)
  assert.equal((await sharp(salida.prueba).metadata()).format,'jpeg')
})

test('Se aplica EXIF antes del encuadre y repetir fotos del catálogo siempre exige revisión',async()=>{
  const bytes=await crear(900,1400).withMetadata({orientation:6}).jpeg().toBuffer()
  const salida=await elaborarImpreso(pedido('postales',1),reglas,{descargar:async()=>bytes,detectar})
  assert.equal(salida.estado,'REVISION')
  assert.equal(salida.informe.find(i=>i.clave==='curador').revisar,true)
  assert.ok(salida.encuadres.every(e=>e.indice===0 && e.ppp===300))
})

test('La huella prioriza la foto nítida que cabe en el centro y respeta las posiciones guardadas',async()=>{
  const r=pedido('afiche',6)
  const fotos=await Promise.all([0,1,2,3,4,5].map(i=>
    crear(i===0 ? 900 : 1200,i===0 ? 1200 : 900).jpeg().toBuffer()))
  const deps={
    descargar:async url=>fotos[r.fotos.indexOf(url)],
    detectar:async b=>({...sujeto,detalle:[100,240,40,50,55,500][fotos.indexOf(b)]}),
  }
  const auto=await elaborarImpreso(r,reglas,deps)
  assert.equal(auto.encuadres[0].indice,5,'La sexta foto también puede ocupar el centro')
  assert.deepEqual(auto.encuadres.map(e=>e.indice).sort(),[0,1,2,3,4,5])
  assert.match(auto.informe[0].texto,/720 distribuciones/)
  r.ajustes={fotos:[2,3,1,0,4,5].map(indice=>({indice,modo:'auto',zoom:1,x:50,y:50,auto:true,nitidez:0,brillo:0,color:0}))}
  const manual=await elaborarImpreso(r,reglas,deps)
  assert.deepEqual(manual.encuadres.map(e=>e.indice),[2,3,1,0,4,5])
})

test('El afiche conserva seis espacios, el número de copias y papel de 43 cm al fallar la visión',async()=>{
  const bytes=await crear(640,480).jpeg().toBuffer()
  const salida=await elaborarImpreso({...pedido('afiche',6),cantidad:2},reglas,{
    descargar:async()=>bytes,detectar:async()=>{throw Error('Sin visión')},
  })
  assert.equal(salida.estado,'REVISION')
  assert.ok(salida.encuadres.every(e=>e.completa && e.revisar))
  assert.deepEqual(salida.encuadres.map(e=>e.indice),[0,1,2,3,4,5])
  const doc=await PDFDocument.load(salida.pdf)
  assert.equal(doc.getPageCount(),2)
  assert.ok(doc.getPages().every(p=>p.getWidth()===842.25 && p.getHeight()===1218.75))
})
