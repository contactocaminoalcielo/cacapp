import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { PDFDocument, PDFName } from 'pdf-lib'
import { elaborarMemopet, reglasMemopet } from '../src/memopet.js'

const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const pedido = {nombre:'Prueba',contacto:'3000000000',cantidad:1,id:'i',servicio:'s',ajustes:{modo:'rostro',x:50,y:50,zoom:1},
  fotos:[base+'/object/public/fotos-clientes/s/i/foto.png']}
const sujeto = {
  x0:.12,x1:.90,y0:.27,y1:.94,detalle:90,
  cabeza:{x:.5,y:.42,fin:.58,tocaBorde:false,bordes:[[.42,.27,.58],[.35,.34,.65],[.4,.51,.6]]},
}
const arriba = {
  ...sujeto,y0:.02,
  cabeza:{x:.49,y:.195,fin:.35,tocaBorde:false,bordes:[[.37,.02,.63],[.33,.14,.65],[.39,.26,.59]],
    rasgos:[[.42,.195],[.56,.195],[.49,.255]]},
}

// Fondo de luminosidad media. La textura clara u oscura solo aparece en el
// retrato y los dos reflejos pequeños permiten detectar si se quemaron las luces.
async function patron([bajo,alto],reflejos=false) {
  const width=800, height=1000
  const datos = Buffer.alloc(width*height,128)
  for (let y=0;y<650;y++) for (let x=240;x<560;x++) {
    datos[y*width+x] = (Math.floor(x/16)+Math.floor(y/16))%2 ? bajo : alto
    if (reflejos && y>=416 && y<432 && x>=384 && x<416) datos[y*width+x] = x<400 ? 190 : 235
  }
  return sharp(datos,{raw:{width,height,channels:1}}).png().toBuffer()
}

function generar(foto,activo=true,detector=sujeto) {
  const reglas = reglasMemopet({general:{aprobacion_humana:false},equipo:{director:{activo}}})
  return elaborarMemopet(pedido,reglas,{descargar:async()=>foto,detectar:async()=>detector})
}

// Leer la foto que se imprime. El original de referencia y el PDF tienen
// compresiones distintas incluso si nadie ha cambiado la luz.
async function jpegImpreso(pdf) {
  const doc = await PDFDocument.load(pdf)
  const fotos = doc.context.enumerateIndirectObjects().map(([,o])=>o)
    .filter(o=>o.dict?.get(PDFName.of('Subtype'))===PDFName.of('Image'))
  assert.equal(fotos.length,1)
  const jpeg = Buffer.from(fotos[0].getContents())
  assert.equal((await sharp(jpeg).metadata()).format,'jpeg')
  return jpeg
}

async function media(jpeg,left,top,width,height) {
  const pixeles = await sharp(jpeg).extract({left,top,width,height}).greyscale().raw().toBuffer()
  return pixeles.reduce((s,n)=>s+n,0)/pixeles.length
}

async function comparar(foto,detector=sujeto) {
  const sin = await generar(foto,false,detector)
  const con = await generar(foto,true,detector)
  assert.equal(sin.informe.find(a=>a.clave==='director').activo,false)
  assert.equal(sin.encuadre.iluminacion,undefined)
  assert.equal(con.informe.find(a=>a.clave==='director').activo,true)
  assert.ok(con.original.equals(sin.original),'La referencia de Studio debe conservarse sin corrección')
  const {iluminacion,...geometria} = con.encuadre
  assert.deepEqual(geometria,sin.encuadre)
  return {iluminacion,geometria,antes:await jpegImpreso(sin.pdf),despues:await jpegImpreso(con.pdf)}
}

function comprobarPorcentajes(iluminacion) {
  assert.ok(iluminacion,'El informe debe registrar la corrección de luz')
  for (const n of [iluminacion.antes,iluminacion.despues]) {
    assert.ok(Number.isFinite(n) && n>=0 && n<=100)
  }
}

test('la impresión aclara el pelaje oscuro con detalle sin quemar los reflejos pequeños',async()=>{
  const {iluminacion,antes,despues} = await comparar(await patron([17,59],true))
  comprobarPorcentajes(iluminacion)
  assert.ok(iluminacion.despues>iluminacion.antes)
  assert.ok(await media(despues,336,448,128,64)>await media(antes,336,448,128,64))
  const tenue = await media(despues,388,420,8,8)
  const intenso = await media(despues,404,420,8,8)
  assert.ok(tenue<intenso && intenso<254,'Los dos reflejos deben conservar intensidad diferenciada')
})

test('la foto con sobreexposición y textura reduce la luminosidad del rostro en el JPEG impreso',async()=>{
  const {iluminacion,antes,despues} = await comparar(await patron([198,242]))
  comprobarPorcentajes(iluminacion)
  assert.ok(iluminacion.despues<iluminacion.antes)
  assert.ok(await media(despues,336,448,128,64)<await media(antes,336,448,128,64))
})

test('con iluminación media se imprime la misma imagen que con el director desactivado',async()=>{
  const {iluminacion,antes,despues} = await comparar(await patron([90,166]))
  assert.equal(iluminacion,undefined)
  assert.ok(antes.equals(despues))
})

test('las zonas de negro o blanco puros sin detalle requieren revisión y no se corrigen',async()=>{
  for (const nivel of [0,255]) {
    const prueba = await generar(await patron([nivel,nivel]))
    assert.equal(prueba.encuadre.iluminacion,undefined)
    assert.equal(prueba.estado,'REVISION')
    assert.ok(prueba.informe.find(a=>a.clave==='curador').revisar)
    assert.ok(prueba.informe.find(a=>a.clave==='director').revisar)
    const impreso = await jpegImpreso(prueba.pdf)
    assert.ok(Math.abs(await media(impreso,336,448,128,64)-nivel)<1)
  }
})

test('unos reflejos aislados no justifican corregir un rostro casi totalmente saturado',async()=>{
  const foto = await patron([0,0],true)
  const prueba = await generar(foto)
  assert.equal(prueba.encuadre.iluminacion,undefined)
  assert.equal(prueba.estado,'REVISION')
  assert.ok(prueba.informe.find(a=>a.clave==='director').revisar)
})

test('el rescate de orejas conserva el original extendido sin la iluminación aplicada al PDF',async()=>{
  const {iluminacion,geometria,antes,despues} = await comparar(await patron([17,59]),arriba)
  const {top,left} = geometria.extension
  assert.ok(top>0)
  comprobarPorcentajes(iluminacion)
  const zona = [left+336,top+224,128,64]
  assert.ok(await media(despues,...zona)>await media(antes,...zona))
})
