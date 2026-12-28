import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { dentroDeAbertura, colocarFoto, FOTO_ANCHO, FOTO_ALTO, ANCHO, ALTO } from '../src/memopet-geometria.js'
import { esCollage, fondoDifuso, franjasSilueta, limpiarMascara, quitarFranjas } from '../src/memopet-entera.js'
import { extensionValida, rectanguloOriginal } from '../src/memopet-rescate.js'
import { elaborarMemopet, fuenteMemopet, reglasMemopet, validarMemopet } from '../src/memopet.js'

const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const pedido = {nombre:'Prueba',contacto:'3000000000',cantidad:1,id:'i',servicio:'s',
  fotos:[base+'/object/public/fotos-clientes/s/i/foto.jpg']}
const libre = reglasMemopet({general:{aprobacion_humana:false}})

// Foto con textura irregular reproducible, sin bordes rectos.
async function foto(ancho,alto,semilla=1,tono=120) {
  const px = Buffer.alloc(ancho*alto*3)
  for (let y=0; y<alto; y++) for (let x=0; x<ancho; x++) {
    const v = tono+45*Math.sin(x/23+semilla)*Math.cos(y/31-semilla)+18*Math.sin((x+y)/4)
    const i = 3*(y*ancho+x)
    px[i] = v+semilla*21%60
    px[i+1] = v
    px[i+2] = v-semilla*37%70
  }
  return sharp(px,{raw:{width:ancho,height:alto,channels:3}}).png().toBuffer()
}
async function hoja(ancho,alto,paneles,fondo='#fff') {
  const input = await Promise.all(paneles.map(async([left,top,w,h],i)=>({left,top,input:await foto(w,h,i*2+1,[75,165,110,190][i])})))
  return sharp({create:{width:ancho,height:alto,channels:3,background:fondo}}).composite(input).jpeg({quality:88}).toBuffer()
}
function mascara(dentro) {
  const bits = Buffer.alloc(12800)
  for (let y=0; y<320; y++) for (let x=0; x<320; x++)
    if (dentro((x+.5)/320,(y+.5)/320)) bits[(y*320+x)>>3] |= 128>>(x%8)
  return bits
}
// Cuerpo sentado con cabeza y cola, y una mancha suelta que no es la mascota.
const mascota = (x,y) => (x-.5)**2/.012+(y-.25)**2/.015<1 || (x-.5)**2/.03+(y-.62)**2/.08<1 ||
  (x>.6 && x<.85 && y>.8 && y<.86)
const mancha = (x,y) => x<.04 && y>.4 && y<.44
const vision = {p:[],c:[],mask:mascara((x,y)=>mascota(x,y)||mancha(x,y)).toString('base64')}
const sujeto = {x0:0,x1:.85,y0:.12,y1:.91,detalle:90,vision}
const deps = imagen => ({descargar:async()=>imagen,detectar:async()=>sujeto})
const maquetador = r => r.informe.find(a=>a.clave==='maquetador')

function cubrePapel(encuadre) {
  const f = colocarFoto(encuadre)
  assert.ok(f.x<=(ANCHO-FOTO_ANCHO)/2+1e-6 && f.y<=(ALTO-FOTO_ALTO)/2+1e-6)
  assert.ok(f.x+f.ancho>=(ANCHO+FOTO_ANCHO)/2-1e-6 && f.y+f.alto>=(ALTO+FOTO_ALTO)/2-1e-6)
}

test('toda la mascota, de las orejas a la cola, queda dentro del corazón con 1,5 mm de margen',async()=>{
  for (const [w,h] of [[900,1600],[1200,1600],[1200,1200],[1600,1000]]) {
    const r = await elaborarMemopet(pedido,libre,deps(await foto(w,h)))
    const f = rectanguloOriginal(r.encuadre)
    cubrePapel(r.encuadre)
    assert.ok(Math.abs(f.ancho/f.alto-w/h)<1e-6)
    for (let y=.005; y<1; y+=.01) for (let x=.005; x<1; x+=.01) {
      if (!mascota(x,y)) continue
      for (const dx of [-1.5,1.5]) for (const dy of [-1.5,1.5])
        assert.ok(dentroDeAbertura(f.x+x*f.ancho+dx,f.y+y*f.alto+dy),`${w}x${h}: (${x},${y})`)
    }
    assert.equal(r.estado,'REVISION')
  }
})

test('una mancha suelta no reduce la mascota, pero dos animales se conservan',()=>{
  const una = franjasSilueta(limpiarMascara(Buffer.from(vision.mask,'base64')))
  assert.ok(Math.min(...una.bordes.map(b=>b[0]))>.3)
  const dos = franjasSilueta(limpiarMascara(mascara((x,y)=>y>.3 && y<.8 && ((x>.1&&x<.3)||(x>.6&&x<.9)))))
  assert.ok(Math.min(...dos.bordes.map(b=>b[0]))<.11 && Math.max(...dos.bordes.map(b=>b[2]))>.89)
  assert.equal(franjasSilueta(Buffer.alloc(12800)),null)
})

const collages = {
  apilado:()=>hoja(900,1500,[[0,0,900,500],[0,500,900,500],[0,1000,900,500]]),
  mitades:()=>hoja(1200,1200,[[0,0,600,1200],[600,0,600,1200]]),
  'uno grande y dos':()=>hoja(1200,1200,[[0,0,700,1200],[700,0,500,600],[700,600,500,600]]),
  'con separación':()=>hoja(1200,1200,[[20,20,570,570],[610,20,570,570],[20,610,570,570],[610,610,570,570]]),
}
test('un collage se reconoce y ninguna de sus esquinas queda fuera del corazón',async()=>{
  for (const [nombre,armar] of Object.entries(collages)) {
    const imagen = await armar()
    assert.equal(await esCollage(imagen),true,nombre)
    const r = await elaborarMemopet(pedido,libre,deps(imagen))
    const f = rectanguloOriginal(r.encuadre)
    cubrePapel(r.encuadre)
    for (let i=0; i<=40; i++) for (const [u,v] of [[i/40,0],[i/40,1],[0,i/40],[1,i/40]])
      assert.ok(dentroDeAbertura(f.x+u*f.ancho,f.y+v*f.alto),nombre)
    assert.match(maquetador(r).texto,/collage/)
    assert.equal(r.estado,'REVISION')
  }
  for (const s of [1,3,5]) assert.equal(await esCollage(await foto(900,1200,s)),false)
})

test('«Foto completa» conserva la foto entera, y sin detector tampoco se corta',async()=>{
  const imagen = await foto(900,1600)
  const completa = {...pedido,ajustes:{modo:'completa',x:50,y:50,zoom:1}}
  for (const r of [await elaborarMemopet(completa,libre,deps(imagen)),
    await elaborarMemopet(pedido,libre,{...deps(imagen),detectar:async()=>{throw Error()}})]) {
    const f = rectanguloOriginal(r.encuadre)
    for (const u of [0,1]) for (const v of [0,1]) assert.ok(dentroDeAbertura(f.x+u*f.ancho,f.y+v*f.alto))
    assert.match(maquetador(r).texto,/Foto completa/)
    assert.equal(r.estado,'REVISION')
  }
})

test('las franjas negras de una captura se quitan y una foto normal no se toca',async()=>{
  const interior = await foto(400,860)
  const captura = await sharp({create:{width:1200,height:1200,channels:3,background:'#000'}})
    .composite([{input:interior,left:400,top:170},
      {input:{create:{width:180,height:8,channels:3,background:'#ccc'}},left:510,top:1170}]).png().toBuffer()
  const {width,height} = await sharp(await quitarFranjas(captura)).metadata()
  assert.ok(width>385 && width<=400 && height>845 && height<=860,`${width}x${height}`)
  const normal = await foto(900,1200)
  assert.equal(await quitarFranjas(normal),normal)
})

test('el fondo se difumina alrededor y los píxeles del collage quedan intactos',async()=>{
  const e = {width:200,height:300,left:240,right:240,top:60,bottom:20,relleno:'limpio'}
  const plana = await sharp({create:{width:200,height:300,channels:3,background:'#1255cd'}}).png().toBuffer()
  const rgb = await sharp(await fondoDifuso(plana,e)).raw().toBuffer({resolveWithObject:true})
  assert.deepEqual([rgb.info.width,rgb.info.height],[680,380])
  for (let i=0; i<rgb.data.length; i+=3) assert.ok(Math.abs(rgb.data[i]-0x12)<9 && Math.abs(rgb.data[i+2]-0xcd)<9)
  assert.ok(extensionValida(e) && extensionValida({...e,relleno:'fundido'}))
  for (const mala of [{...e,relleno:'otro'},{...e,left:5600},{...e,top:-1},{...e,extra:1}]) assert.equal(extensionValida(mala),false)
})

test('mover a mano la prueba conserva el fondo, y solo ese modo lo acepta',async()=>{
  const imagen = await foto(900,1200)
  const {encuadre:{extension,aspecto}} = await elaborarMemopet(pedido,libre,deps(imagen))
  const ajustes = {modo:'manual',x:50,y:50,zoom:1.4,extension}
  const r = await elaborarMemopet({...pedido,ajustes},libre,deps(imagen))
  assert.deepEqual(r.encuadre.extension,extension)
  assert.ok(Math.abs(r.encuadre.aspecto-aspecto)<1e-9 && r.encuadre.zoom===1.4)
  for (const modo of ['auto','rostro']) assert.ok(validarMemopet({...pedido,ajustes:{...ajustes,modo}}))
})

test('el diseño nuevo rehace las pruebas automáticas sin tocar los ajustes manuales',()=>{
  const manual = {...pedido,ajustes:{modo:'manual',x:50,y:50,zoom:1}}
  assert.notEqual(fuenteMemopet(pedido,libre),fuenteMemopet(pedido,libre,'encuadre-auto-v3'))
  assert.equal(fuenteMemopet(manual,libre),fuenteMemopet(manual,libre,'encuadre-auto-v3'))
})
