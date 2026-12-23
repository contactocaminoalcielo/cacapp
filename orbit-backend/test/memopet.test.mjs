import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { PDFDocument, PrintScaling, decodePDFRawStream } from 'pdf-lib'
import {
  ajustesMemopetValidos, elaborarMemopet, fuenteMemopet, imprimirLoteMemopets,
  reglasMemopet, validarMemopet,
} from '../src/memopet.js'
import {
  CORAZON, colocarFoto, completaMemopet, encuadrarMemopet,
} from '../src/memopet-geometria.js'

const ruta = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')+'/object/public/fotos-clientes/'
const pedido = {nombre:'Lúa', contacto:'3000000000', id:'i', servicio:'s', cantidad:1, fotos:[ruta+'s/i/a.jpg']}
const libre = reglasMemopet({general:{aprobacion_humana:false}})
const cabeza = {x:.65,y:.37,fin:.62,tocaBorde:false,bordes:[[.4,.07,.88],[.39,.26,.91],[.49,.5,.82]]}
const sujeto = {x0:.1,y0:.07,x1:.97,y1:.95,detalle:90,cabeza}
const deps = {
  descargar:()=>sharp({create:{width:1400,height:1600,channels:3,background:'#cceeff'}}).jpeg().toBuffer(),
  detectar:async()=>sujeto,
}

// Muestreo independiente de los cúbicos impresos para comprobar la abertura.
const puntos = []
const valores = CORAZON.match(/-?\d+\.\d+/g).map(Number)
for (let i=0;i+7<valores.length;i+=6) {
  for (let j=0;j<200;j++) {
    const t = j/200
    const eje = k => [1,3,3,1].reduce((s,b,n)=>s+b*(1-t)**(3-n)*t**n*valores[k+2*n],0)
    puntos.push([eje(i),eje(i+1)])
  }
}
function dentro(x,y) {
  let adentro = false
  for (let i=0;i<puntos.length;i++) {
    const [a,b] = puntos[i], [c,d] = puntos[(i+1)%puntos.length]
    if ((b>y)!==(d>y) && x < a + (y-b)*(c-a)/(d-b)) adentro = !adentro
  }
  return adentro
}

test('la punta de la abertura mira hacia los dedos, con dos lóbulos y la hendidura abajo', () => {
  assert.ok(dentro(35,1))
  assert.ok(!dentro(15,1) && !dentro(55,1))
  assert.ok(!dentro(35,56))
  assert.ok(dentro(15,56) && dentro(55,56))
})

test('el corazón mide lo mismo que la abertura de Corel y cabe la foto completa aun en formatos extremos', () => {
  assert.equal(puntos.length,14*200)
  for (const [eje,mm] of [70.48694,57.30623].entries()) {
    const coords = puntos.map(p=>p[eje])
    assert.ok(Math.abs(Math.min(...coords))<.001)
    assert.ok(Math.abs(Math.max(...coords)-mm)<.001)
  }
  for (const aspecto of [1/6,.35,.75,1,1.6,3,6,30]) {
    const f = colocarFoto(completaMemopet(aspecto))
    assert.ok(Math.abs(f.ancho/f.alto-aspecto)<.00001)
    for (const x of [f.x,f.x+f.ancho/2,f.x+f.ancho]) for (const y of [f.y,f.y+f.alto]) assert.ok(dentro(x,y))
  }
})

test('orejas, laterales y barbilla de un retrato descentrado quedan dentro de la guía', () => {
  for (const aspecto of [.5,.9,1.4,2.1]) {
    const {modo, encuadre} = encuadrarMemopet(aspecto,sujeto)
    assert.equal(modo,'rostro')
    const f = colocarFoto(encuadre)
    for (const [i,[a,b,c]] of cabeza.bordes.entries()) {
      const fin = cabeza.bordes[i+1]?.[1] ?? cabeza.fin
      for (const lado of [a,c]) for (let n=0;n<=10;n++)
        assert.ok(dentro(f.x+lado*f.ancho,f.y+(b+(fin-b)*n/10)*f.alto))
    }
  }
  assert.equal(encuadrarMemopet(1,{...sujeto,cabeza:{...cabeza,tocaBorde:true}}).modo,'silueta')
  assert.equal(encuadrarMemopet(1,null).modo,'completa')
})

test('un objeto que rodea la cara nunca se aprueba como una silueta fiable',async()=>{
  const mueble = {x:.53,y:.58,fin:.69,bordes:[[.1,.1,.78],[.03,.35,.96],[.04,.61,.95]],tocaBorde:false}
  const detectar = async()=>({...sujeto,cabeza:mueble})
  const r = await elaborarMemopet(pedido,libre,{...deps,detectar})
  assert.equal(r.estado,'REVISION')
  assert.equal(r.informe.find(i=>i.clave==='maquetador').revisar,true)
  assert.ok(r.encuadre.zoom>1)
})

test('exige foto verificable, nombre, contacto y cantidad antes de descargar', () => {
  for (const cambio of [{nombre:' '},{contacto:null},{cantidad:0},{cantidad:21},{fotos:[]},
    {fotos:[ruta+'s/i/../a.jpg']},{fotos:[ruta+'s/otro/a.jpg']},{fotos:[ruta+'otro/i/a.jpg']}])
    assert.ok(validarMemopet({...pedido,...cambio}))
  const version = fuenteMemopet(pedido,libre)
  for (const cambio of [{nombre:'Sol'},{contacto:'3000000001'},{fotos:[]},{cantidad:2}])
    assert.notEqual(fuenteMemopet({...pedido,...cambio},libre),version)
  assert.equal(fuenteMemopet(pedido,{...libre,automatico:false}),version)
})

test('la revisión se mantiene al desplazar, al faltar el detector y cuando hay ajustes de agentes',async()=>{
  const ajustes = {modo:'manual',x:50,y:42,zoom:.85}
  for (const cambio of [{x:null},{y:Infinity},{zoom:5},{propiedad:true},{modo:'otro'}])
    assert.equal(ajustesMemopetValidos({...ajustes,...cambio}),false)
  const r = await elaborarMemopet({...pedido,ajustes},libre,deps)
  assert.equal(r.estado,'REVISION')
  assert.deepEqual(r.encuadre,{x:50,y:42,zoom:.85,aspecto:.875})
  const sinModelo = await elaborarMemopet(pedido,libre,{...deps,detectar:async()=>{throw Error()}})
  assert.equal(sinModelo.estado,'REVISION')
  assert.deepEqual(sinModelo.encuadre,completaMemopet(.875))
  const regla = reglasMemopet({general:{aprobacion_humana:false},equipo:{curador:{instrucciones:'Verificar foto'}}})
  assert.equal((await elaborarMemopet(pedido,regla,deps)).estado,'REVISION')
})

function contenido(page) {
  const streams = page.node.Contents()
  return Array.from({length:streams.size()},(_,i)=>Buffer.from(decodePDFRawStream(streams.lookup(i)).decode()).toString('latin1')).join('')
}
test('A4 al 100 %, 8 guías por hoja, rótulos legibles y lote que conserva las copias',async()=>{
  const resultado = await elaborarMemopet({...pedido,cantidad:9},libre,deps)
  assert.equal(resultado.estado,'APROBADO')
  const doc = await PDFDocument.load(resultado.pdf)
  assert.equal(doc.catalog.getOrCreateViewerPreferences().getPrintScaling(),PrintScaling.None)
  assert.equal(doc.getPageCount(),2)
  for (const [i,p] of doc.getPages().entries()) {
    const n = i===0 ? 8 : 1
    assert.ok(Math.abs(p.getWidth()*25.4/72-210)<.001 && Math.abs(p.getHeight()*25.4/72-297)<.001)
    const ops = contenido(p)
    assert.equal(ops.match(/ c\n/g)?.length,n*14*2)
    assert.equal(ops.match(/ Tj/g)?.length,n)
    assert.ok(ops.includes(Buffer.from('Lúa 3000000000','latin1').toString('hex').toUpperCase()))
    assert.ok(ops.includes((72/25.4)+' 0 0 -'+(72/25.4)+' 0 0 cm'))
  }
  const lote = await PDFDocument.load(await imprimirLoteMemopets([resultado.pdf,resultado.pdf]))
  assert.deepEqual(lote.getPages().map(p=>contenido(p).match(/ Do/g).length),[8,8,2])
  await assert.rejects(imprimirLoteMemopets([]))
  await assert.rejects(imprimirLoteMemopets([await lote.save()]))
})
