import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { PDFDocument, PDFName } from 'pdf-lib'
import { prepararFoto } from '../src/altar-foto.js'
import { elaborarMemopet, reglasMemopet } from '../src/memopet.js'
import { detalleSilueta, mascaraRetrato } from '../src/memopet-nitidez.js'
import { colocarFoto } from '../src/memopet-geometria.js'
import { medirRetrato } from '../src/memopet-calidad.js'

const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const ajustes = {modo:'manual',x:48,y:52,zoom:1.15}
const pedido = {nombre:'Prueba',contacto:'3000000000',cantidad:1,id:'i',servicio:'s',ajustes,
  fotos:[base+'/object/public/fotos-clientes/s/i/foto.png']}
const cabeza = {x:.5,y:.48,fin:.65,tocaBorde:false,bordes:[[.42,.34,.58],[.35,.42,.65],[.42,.56,.58]]}
const bits = Buffer.alloc(320*320/8)
for (let y=64;y<256;y++) for (let x=61;x<259;x++) {
  const k = 320*y+x
  bits[k>>3] |= 128>>(k%8)
}
const vision = {mask:bits.toString('base64')}
const decima = n=>Math.round(n*10)/10

// Simular distintos grados de enfoque con la misma textura y exposición.
async function patron(amplitud,sigma) {
  const width=640, height=640
  const pixeles = Buffer.alloc(width*height)
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const alterno = (Math.floor(x/16)+Math.floor(y/16))%2
    pixeles[y*width+x] = 128+(alterno ? amplitud : -amplitud)
  }
  const foto = await sharp(pixeles,{raw:{width,height,channels:1}}).blur(sigma).png().toBuffer()
  const referencia = await prepararFoto(foto,false)
  const detalle = await detalleSilueta(referencia.imagen,bits)
  return {foto,referencia,detalle}
}

async function generar({foto,referencia,detalle},mascara=vision,activo=true) {
  const sujeto = {x0:61/320,x1:259/320,y0:.2,y1:.8,detalle,cabeza,vision:mascara}
  const reglas = reglasMemopet({general:{aprobacion_humana:false},equipo:{curador:{activo,dial:60}}})
  const prueba = await elaborarMemopet(pedido,reglas,{descargar:async()=>foto,detectar:async()=>sujeto})
  assert.ok(prueba.original.equals(referencia.original),'El enfoque de impresión cambió la referencia de Studio')
  const {nitidez,...geometria} = prueba.encuadre
  assert.deepEqual(geometria,{x:48,y:52,zoom:1.15,aspecto:1})
  const doc = await PDFDocument.load(prueba.pdf)
  const imagenes = doc.context.enumerateIndirectObjects().map(([,o])=>o)
    .filter(o=>o.dict?.get(PDFName.of('Subtype'))===PDFName.of('Image'))
  assert.equal(imagenes.length,1)
  const jpeg = Buffer.from(imagenes[0].getContents())
  assert.equal((await sharp(jpeg).metadata()).format,'jpeg')
  return {jpeg,nitidez,curador:prueba.informe.find(a=>a.clave==='curador'),estado:prueba.estado}
}

test('la máscara de 320 por 320 se lee del bit alto al bajo y excluye el fondo',async()=>{
  const datos = Buffer.alloc(320*320,128)
  for (let y=0;y<320;y++) for (let x=1;x<320;x+=8) datos[320*y+x] = y%2 ? 170 : 80
  const foto = await sharp(datos,{raw:{width:320,height:320,channels:1}}).png().toBuffer()
  // La textura solo está en el segundo píxel de cada grupo de ocho.
  const zona = byte=>mascaraRetrato({mask:Buffer.alloc(bits.length,byte).toString('base64')})
  assert.ok(await detalleSilueta(foto,zona(0b11100000))>0)
  assert.equal(await detalleSilueta(foto,zona(0b00000111)),0)
  assert.equal(await detalleSilueta(foto,zona(0)),null)
  assert.equal(mascaraRetrato({mask:vision.mask.slice(4)}),null)
})

test('el PDF conserva el encuadre manual e incorpora el JPEG con más detalle en la cara y la silueta',async()=>{
  const origen = await patron(40,1.8)
  const {jpeg,nitidez,curador} = await generar(origen)
  assert.ok(nitidez && !jpeg.equals(origen.referencia.imagen))
  const final = await detalleSilueta(jpeg,bits)
  assert.equal(nitidez.antes,decima(origen.detalle))
  assert.equal(nitidez.despues,decima(final))
  assert.ok(origen.detalle<40 && final>=40)
  const rect = colocarFoto({...ajustes,aspecto:1})
  const caraAntes = await medirRetrato(origen.referencia.imagen,rect,cabeza)
  const caraDespues = await medirRetrato(jpeg,rect,cabeza)
  assert.ok(caraDespues.detalle>caraAntes.detalle*1.02)
  assert.equal(curador.revisar,false)
})

test('sin máscara fiable o con el curador apagado se conserva el aviso y el JPEG intacto',async()=>{
  const origen = await patron(40,1.8)
  for (const [mascara,activo] of [[null,true],[{mask:'incompleta'},true],
    [{mask:Buffer.alloc(bits.length).toString('base64')},true],[vision,false]]) {
    const {jpeg,nitidez,curador,estado} = await generar(origen,mascara,activo)
    assert.equal(nitidez,undefined)
    assert.ok(jpeg.equals(origen.referencia.imagen))
    assert.ok(curador.revisar)
    assert.equal(estado,'REVISION')
  }
})

test('una superficie plana o sin detalle recuperable no se enfoca a ciegas',async()=>{
  for (const [amplitud,sigma] of [[0,1],[10,2.8]]) {
    const origen = await patron(amplitud,sigma)
    const {jpeg,nitidez,curador,estado} = await generar(origen)
    assert.equal(nitidez,undefined)
    assert.ok(jpeg.equals(origen.referencia.imagen))
    assert.ok(curador.revisar)
    assert.equal(estado,'REVISION')
  }
})

test('si el detalle mejora pero no llega al mínimo, el aviso de revisión se mantiene',async()=>{
  const origen = await patron(30,2.3)
  const {jpeg,nitidez,curador,estado} = await generar(origen)
  const final = await detalleSilueta(jpeg,bits)
  assert.ok(final>origen.detalle*1.06 && final<40)
  assert.equal(nitidez.despues,decima(final))
  assert.ok(curador.revisar)
  assert.equal(estado,'REVISION')
})
