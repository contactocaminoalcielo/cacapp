import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { PDFDocument, PDFName, PrintScaling, decodePDFRawStream, drawSvgPath } from 'pdf-lib'
import { imprimirMemopet } from '../src/pdf-plantillas/memopet.js'
import {
  ajustesMemopetValidos, conMargenDeCorte, elaborarMemopet, fuenteMemopet, imprimirLoteMemopets,
  reglasMemopet, validarMemopet,
} from '../src/memopet.js'
import {
  CORAZON, CORTE, MARGEN_CORTE, cabezaEnMarco, colocarFoto, completaMemopet, dentroDeAbertura, encuadrarMemopet,
  ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO, limitarEncuadre, limitesEncuadre,
} from '../src/memopet-geometria.js'
import { medirRetrato, revisarBrillo } from '../src/memopet-calidad.js'

const ruta = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')+'/object/public/fotos-clientes/'
const pedido = {nombre:'Lúa', contacto:'3000000000', id:'i', servicio:'s', cantidad:1, fotos:[ruta+'s/i/a.jpg'],
  // Estas pruebas cubren el encuadre cercano. El predeterminado está en memopet-entera.
  ajustes:{modo:'rostro',x:50,y:50,zoom:1}}
const libre = reglasMemopet({general:{aprobacion_humana:false}})
const cabeza = {x:.55,y:.42,fin:.565,tocaBorde:false,bordes:[[.49,.29,.59],[.43,.34,.67],[.48,.5,.62]]}
const sujeto = {x0:.1,y0:.07,x1:.97,y1:.95,detalle:90,cabeza}
// Patrón con textura reproducible. El recuadro cubre la zona de ojos y hocico.
async function patron(centro, ancho=1400, alto=1600) {
  const pixeles = Buffer.alloc(ancho*alto)
  for (let y=0; y<alto; y++) for (let x=0; x<ancho; x++) {
    const nivel = (Math.floor(x/16)+Math.floor(y/16))%2 ? 85 : 175
    const cara = x/ancho>.33 && x/ancho<.97 && y/alto>.2 && y/alto<.65
    pixeles[y*ancho+x] = cara && centro ? centro(nivel) : nivel
  }
  return sharp(pixeles,{raw:{width:ancho,height:alto,channels:1}}).png().toBuffer()
}
const deps = {descargar:()=>patron(), detectar:async()=>sujeto}
const control = (r,clave) => r.informe.find(a=>a.clave===clave)

// Muestreo independiente de los cúbicos impresos para comprobar la abertura.
function muestrear(trazo) {
  const puntos = []
  const valores = trazo.match(/-?\d+\.\d+/g).map(Number)
  for (let i=0;i+7<valores.length;i+=6) {
    for (let j=0;j<200;j++) {
      const t = j/200
      const eje = k => [1,3,3,1].reduce((s,b,n)=>s+b*(1-t)**(3-n)*t**n*valores[k+2*n],0)
      puntos.push([eje(i),eje(i+1)])
    }
  }
  return puntos
}
const puntos = muestrear(CORAZON)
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
  for (const [x,y] of [[35,1],[15,1],[35,56],[15,56],[55,56],[35,35],[0,0]]) {
    assert.equal(dentroDeAbertura(x,y),dentro(x,y))
  }
})

function cubrePapel(encuadre) {
  const f = colocarFoto(encuadre)
  assert.ok(Math.abs(f.ancho/f.alto-encuadre.aspecto)<1e-8)
  assert.ok(f.x <= (ANCHO-FOTO_ANCHO)/2 + 1e-8 && f.y <= (ALTO-FOTO_ALTO)/2 + 1e-8)
  assert.ok(f.x+f.ancho >= (ANCHO+FOTO_ANCHO)/2 - 1e-8 && f.y+f.alto >= (ALTO+FOTO_ALTO)/2 - 1e-8)
}

test('la abertura de Corel conserva sus medidas y la foto siempre cubre el sangrado rectangular', () => {
  assert.equal(puntos.length,14*200)
  for (const [eje,mm] of [70.48694,57.30623].entries()) {
    const coords = puntos.map(p=>p[eje])
    assert.ok(Math.abs(Math.min(...coords))<.001)
    assert.ok(Math.abs(Math.max(...coords)-mm)<.001)
  }
  for (const aspecto of [1/6,.35,.75,1,FOTO_ANCHO/FOTO_ALTO,1.6,3,6,30]) {
    assert.deepEqual(completaMemopet(aspecto),{x:50,y:50,zoom:1,aspecto})
    cubrePapel(completaMemopet(aspecto))
    cubrePapel(encuadrarMemopet(aspecto,sujeto).encuadre)
    cubrePapel(encuadrarMemopet(aspecto,{...sujeto,cabeza:null}).encuadre)
    for (const zoom of [.01,1,1.2,2,3,8]) {
      const limites = limitesEncuadre({zoom,aspecto})
      for (const x of [-1e5,1e5]) for (const y of [-1e5,1e5]) {
        const peticion = {x,y,zoom,aspecto}
        const final = limitarEncuadre(peticion)
        assert.equal(final.x,limites.x[x<0 ? 0 : 1])
        assert.equal(final.y,limites.y[y<0 ? 0 : 1])
        assert.equal(final.zoom,Math.min(3,Math.max(1,zoom)))
        assert.deepEqual(limitarEncuadre(final),final)
        cubrePapel(peticion)
        cubrePapel(final)
      }
    }
  }
})

test('orejas, laterales y barbilla de un retrato descentrado quedan dentro de la guía', () => {
  for (const aspecto of [.5,.9,1.4,2.1]) {
    const {modo, encuadre} = encuadrarMemopet(aspecto,sujeto)
    assert.equal(modo,'rostro')
    assert.ok(encuadre.zoom>1)
    cubrePapel(encuadre)
    const f = colocarFoto(encuadre)
    assert.ok(cabezaEnMarco(f,cabeza))
    for (const [i,[a,b,c]] of cabeza.bordes.entries()) {
      const fin = cabeza.bordes[i+1]?.[1] ?? cabeza.fin
      for (const lado of [a,c]) for (let n=0;n<=10;n++)
        assert.ok(dentro(f.x+lado*f.ancho,f.y+(b+(fin-b)*n/10)*f.alto))
    }
  }
  assert.equal(encuadrarMemopet(1,{...sujeto,cabeza:{...cabeza,tocaBorde:true}}).modo,'silueta')
  assert.equal(encuadrarMemopet(1,null).modo,'completa')
})

test('si las orejas no caben al zoom mínimo se conserva una foto sin relleno y se pide revisión',async()=>{
  const grande = {x:.65,y:.37,fin:.62,bordes:[[.4,.07,.88],[.39,.26,.91],[.49,.5,.82]]}
  const detectar = async()=>({...sujeto,cabeza:grande})
  const r = await elaborarMemopet(pedido,libre,{...deps,detectar})
  assert.equal(r.encuadre.zoom,1)
  cubrePapel(r.encuadre)
  const f = colocarFoto(r.encuadre)
  assert.ok(dentro(f.x+grande.x*f.ancho,f.y+grande.y*f.alto))
  assert.equal(r.estado,'REVISION')
  assert.match(control(r,'maquetador').texto,/ampliación mínima/)
})

test('un objeto que rodea la cara nunca se aprueba como una silueta fiable',async()=>{
  const mueble = {x:.53,y:.58,fin:.69,bordes:[[.1,.1,.78],[.03,.35,.96],[.04,.61,.95]],tocaBorde:false}
  const detectar = async()=>({...sujeto,cabeza:mueble})
  const r = await elaborarMemopet(pedido,libre,{...deps,detectar})
  assert.equal(r.estado,'REVISION')
  assert.equal(r.informe.find(i=>i.clave==='maquetador').revisar,true)
  assert.ok(r.encuadre.zoom>1)
})

test('el brillo se mide en el rostro aunque el fondo esté bien iluminado y el enfoque pase',async()=>{
  for (const [cambio,aviso] of [[v=>v-84,/sombras/],[v=>v/2+165,/zonas claras/]]) {
    const r = await elaborarMemopet(pedido,libre,{...deps,descargar:()=>patron(cambio)})
    assert.equal(r.estado,'REVISION')
    assert.equal(control(r,'curador').revisar,false)
    assert.equal(control(r,'director').revisar,true)
    assert.match(control(r,'director').texto,aviso)
    assert.ok(r.pdf)
  }
  for (const parcial of [{sombras:.25},{luces:.25},{brillo:35},{brillo:225}]) {
    assert.ok(revisarBrillo({brillo:130,sombras:0,luces:0,...parcial},true).revisar)
  }
})

test('el detalle del cuerpo no encubre una cara sin textura y la resolución se controla aparte',async()=>{
  const r = await elaborarMemopet(pedido,libre,{...deps,descargar:()=>patron(()=>125)})
  assert.equal(r.estado,'REVISION')
  assert.match(control(r,'curador').texto,/Poco detalle en el rostro/)
  assert.equal(control(r,'director').revisar,false)
  assert.equal(control(r,'revisor').revisar,false)
  const baja = await elaborarMemopet(pedido,libre,{...deps,descargar:()=>patron(null,210,240)})
  assert.equal(baja.estado,'REVISION')
  assert.equal(control(baja,'revisor').revisar,true)
})

test('los diales de los agentes y la aprobación humana se respetan al evaluar la misma imagen',async()=>{
  const foto = await patron(null,980,1120)
  const misma = {detectar:async()=>({...sujeto,detalle:35}),descargar:()=>foto}
  for (const dial of [0,100]) {
    const equipo = {curador:{dial},revisor:{dial}}
    const reglas = reglasMemopet({general:{aprobacion_humana:false},equipo})
    const r = await elaborarMemopet(pedido,reglas,misma)
    assert.equal(control(r,'curador').revisar,dial===100)
    assert.equal(control(r,'revisor').revisar,dial===100)
    assert.equal(r.estado,dial===0 ? 'APROBADO' : 'REVISION')
  }
  const humana = await elaborarMemopet(pedido,reglasMemopet(),deps)
  assert.equal(humana.estado,'REVISION')
  assert.ok(humana.informe.every(a=>!a.revisar))
  const inactivo = reglasMemopet({general:{aprobacion_humana:false},equipo:{director:{activo:false}}})
  assert.equal((await elaborarMemopet(pedido,inactivo,deps)).estado,'REVISION')
})

test('recupera resolución sin reducir una cara pequeña ni modificar los ajustes manuales',async()=>{
  const cara = {x:.5,y:.5,fin:.6,bordes:[[.4,.39,.6]]}
  const foto = await patron(null,1305,1740)
  const retrato = {...sujeto,cabeza:cara}
  const vision = {descargar:()=>foto,detectar:async()=>retrato}
  const {encuadre} = encuadrarMemopet(.75,retrato)
  const auto = await elaborarMemopet(pedido,libre,vision)
  assert.ok(auto.encuadre.zoom<encuadre.zoom && auto.encuadre.zoom>=.8*encuadre.zoom)
  assert.ok(cabezaEnMarco(colocarFoto(auto.encuadre),cara))
  assert.match(control(auto,'revisor').texto,/255 ppp efectivos.*redujo/)
  assert.equal(auto.estado,'APROBADO')
  const {x,y,zoom} = encuadre
  const manual = await elaborarMemopet({...pedido,ajustes:{modo:'manual',x,y,zoom}},libre,vision)
  assert.deepEqual(manual.encuadre,encuadre)
  assert.ok(control(manual,'revisor').revisar)
  const chica = {...cara,fin:.53,bordes:[[.45,.457,.55]]}
  const sinReducir = await elaborarMemopet(pedido,libre,{
    descargar:()=>patron(null,2205,2205),detectar:async()=>({...sujeto,cabeza:chica})})
  assert.equal(sinReducir.encuadre.zoom,3)
  assert.ok(control(sinReducir,'revisor').revisar)
})

test('el brillo excluye las esquinas fuera de la guía y pide revisión sin muestra suficiente',async()=>{
  const rect = {x:0,y:0,ancho:70,alto:57}
  const imagen = await sharp({create:{width:700,height:570,channels:3,background:'#777'}})
    .composite([{input:{create:{width:160,height:120,channels:3,background:'#fff'}},left:0,top:0}])
    .png().toBuffer()
  const m = await medirRetrato(imagen,rect,null)
  assert.equal(m.luces,0)
  assert.equal(revisarBrillo(m,null).revisar,false)
  const sinArea = await medirRetrato(imagen,{...rect,x:69,y:46},null)
  assert.equal(sinArea,null)
  assert.ok(revisarBrillo(sinArea,null).revisar)
})

test('comprueba el tamaño impreso de la cara, los bordes de origen y la posición manual final',async()=>{
  const pequena = {x:.5,y:.5,fin:.54,bordes:[[.44,.49,.56]]}
  for (const [c,aviso] of [[pequena,/18 mm/],[{...cabeza,fin:1},/borde/],[{...cabeza,tocaBorde:true},/borde/]]) {
    const r = await elaborarMemopet(pedido,libre,{...deps,detectar:async()=>({...sujeto,cabeza:c})})
    assert.equal(r.estado,'REVISION')
    assert.match(control(r,'maquetador').texto,aviso)
  }
  const ajustes = {modo:'manual',x:50,y:50,zoom:1.4}
  const r = await elaborarMemopet({...pedido,ajustes},libre,deps)
  assert.equal(r.estado,'REVISION')
  assert.match(control(r,'maquetador').texto,/margen de corte/)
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
  const ajustes = {modo:'manual',x:-200,y:42,zoom:1}
  for (const cambio of [{x:null},{y:Infinity},{zoom:.99},{zoom:5},{propiedad:true},{modo:'otro'}])
    assert.equal(ajustesMemopetValidos({...ajustes,...cambio}),false)
  const r = await elaborarMemopet({...pedido,ajustes},libre,deps)
  assert.equal(r.estado,'REVISION')
  assert.deepEqual(r.encuadre,{x:50,y:42,zoom:1,aspecto:.875})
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
test('cada puesto contiene una única imagen con el JPEG original, incluso al arrastrarla al límite',async()=>{
  const foto = await sharp(await patron(null,900,1600)).jpeg().toBuffer()
  const {pdf} = await imprimirMemopet({...pedido,cantidad:2},foto,{x:999,y:-999,zoom:1,aspecto:900/1600})
  const doc = await PDFDocument.load(pdf)
  const imagenes = doc.context.enumerateIndirectObjects().map(([,o])=>o)
    .filter(o=>o.dict?.get(PDFName.of('Subtype'))===PDFName.of('Image'))
  assert.equal(imagenes.length,1)
  assert.deepEqual(Buffer.from(imagenes[0].getContents()),foto)
  const ops = contenido(doc.getPage(0))
  assert.equal(ops.match(/ Do\n/g)?.length,2)
  assert.equal(ops.match(/ re\nW\nn\n/g)?.length,2)
})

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

test('el corte deja 2 mm de apoyo alrededor de toda la abertura sin salirse de la foto', () => {
  const corte = muestrear(CORTE)
  assert.equal(corte.length,puntos.length)
  for (const [x,y] of corte) {
    assert.ok(!dentro(x,y))
    const apoyo = Math.min(...puntos.map(([a,b]) => Math.hypot(a-x,b-y)))
    assert.ok(Math.abs(apoyo-MARGEN_CORTE)<.1,`Apoyo de ${apoyo} mm en (${x}, ${y})`)
    assert.ok(Math.abs(x-ANCHO/2)<FOTO_ANCHO/2-.3 && Math.abs(y-ALTO/2)<FOTO_ALTO/2-.3)
  }
})

test('una pieza aprobada con la guía exacta se descarga y se arma con el nuevo corte',async()=>{
  const ops = d => drawSvgPath(d,{x:0,y:0}).map(String).filter(o=>/ [mc]$/.test(o) && !o.endsWith(' cm')).join('\n')
  const veces = (texto,d) => texto.split(ops(d)).length-1
  const {pdf} = await elaborarMemopet({...pedido,cantidad:9},libre,deps)
  assert.equal(await conMargenDeCorte(pdf),pdf)
  // Reproducir un PDF anterior: el mismo documento con la guía en la abertura.
  const doc = await PDFDocument.load(pdf)
  for (const p of doc.getPages()) {
    const previo = contenido(p).replaceAll(ops(CORTE),ops(CORAZON))
    p.node.set(PDFName.of('Contents'),doc.context.obj([doc.context.register(doc.context.flateStream(Buffer.from(previo,'latin1')))]))
  }
  const anterior = Buffer.from(await doc.save())
  const paginas = (await PDFDocument.load(anterior)).getPages().map(contenido)
  assert.deepEqual(paginas.map(t=>[veces(t,CORAZON),veces(t,CORTE)]),[[16,0],[2,0]])
  const nuevas = (await PDFDocument.load(await conMargenDeCorte(anterior))).getPages().map(contenido)
  assert.deepEqual(nuevas,paginas.map(t=>t.replaceAll(ops(CORAZON),ops(CORTE))))
  const lote = await PDFDocument.load(await imprimirLoteMemopets([anterior],[1]))
  const formas = lote.context.enumerateIndirectObjects().map(([,o])=>o)
    .filter(o=>o.dict?.get(PDFName.of('Subtype'))===PDFName.of('Form'))
    .map(o=>Buffer.from(decodePDFRawStream(o).decode()).toString('latin1'))
  assert.equal(formas.length,1)
  assert.equal(veces(formas[0],CORAZON),0)
  assert.equal(veces(formas[0],CORTE),16)
})
