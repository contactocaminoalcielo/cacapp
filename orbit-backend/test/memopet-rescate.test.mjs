import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { encuadrarMemopet, colocarFoto, dentroDeAbertura } from '../src/memopet-geometria.js'
import { extenderBordes, extensionValida, rectanguloOriginal, rescatarEncuadre } from '../src/memopet-rescate.js'
import { elaborarMemopet, reglasMemopet } from '../src/memopet.js'

// Los puntos se expresan como fracciones de la foto y se comprueban en
// milímetros sobre la abertura real, después de aplicar el encuadre final.
function visible(foto, [u,v], margen = 0) {
  const x = foto.x + u*foto.ancho
  const y = foto.y + v*foto.alto
  const pasos = margen ? [-margen,0,margen] : [0]
  for (const dx of pasos) for (const dy of pasos) {
    assert.ok(dentroDeAbertura(x+dx,y+dy),
      `El punto (${u}, ${v}) debe quedar dentro de la guía con ${margen} mm de margen`)
  }
}

const collage = {
  x0:0, x1:1, y0:0, y1:.96,
  cabeza:{
    x:.255, y:.24, fin:.345, tocaBorde:true,
    rasgos:[[.21,.24],[.30,.24],[.25,.29]],
    bordes:[[0,0,.96],[0,.12,1],[.01,.26,.98]],
  },
}

test('desplazar la foto permite conservar las dos orejas y la barbilla cuando falta margen de corte',()=>{
  const cabeza = {
    x:.5, y:.42, fin:.57, tocaBorde:false,
    bordes:[[.35,.21,.65],[.311,.30,.689],[.38,.46,.62]],
  }
  const {encuadre} = encuadrarMemopet(.7,{x0:.31,x1:.69,y0:.21,y1:.92,cabeza})
  const foto = colocarFoto(encuadre)
  // Centrar los ojos corta ambas puntas. Cabe la silueta completa, pero
  // en este caso no se alcanzan los 1,5 mm para la aprobación automática.
  for (const [i,[izq,desde,der]] of cabeza.bordes.entries()) {
    const hasta = cabeza.bordes[i+1]?.[1] ?? cabeza.fin
    for (const u of [izq,cabeza.x,der]) {
      for (let paso=0; paso<=10; paso++) visible(foto,[u,desde+(hasta-desde)*paso/10])
    }
  }
})

test('en un perfil vertical sin rasgos se reserva espacio para la cabeza por encima del cuerpo',()=>{
  const silueta = {x0:.12,x1:.90,y0:.09,y1:.84}
  const {encuadre} = encuadrarMemopet(9/16,silueta)
  const foto = colocarFoto(encuadre)
  visible(foto,[.45,.24],1.5)
})

test('una silueta que abarca el collage deja visibles ambos ojos y la nariz de la mascota descentrada',()=>{
  const {encuadre} = encuadrarMemopet(1,collage)
  const foto = colocarFoto(encuadre)
  for (const punto of collage.cabeza.rasgos) visible(foto,punto)
})

test('el rescate automático respeta la posición y la escala elegidas a mano',()=>{
  const ajustes = {modo:'manual',x:43,y:54,zoom:1.4}
  const {encuadre,modo} = encuadrarMemopet(1,collage,ajustes)
  assert.equal(rescatarEncuadre(collage,500,500,modo,encuadre),undefined)
  assert.deepEqual(rectanguloOriginal(encuadre),colocarFoto(encuadre))
  assert.deepEqual(encuadre,{x:43,y:54,zoom:1.4,aspecto:1})
})

test('la extensión solo acepta píxeles enteros y hasta un 40 % adicional por eje',()=>{
  const e = {width:2600,height:200,left:520,right:520,top:75,bottom:5}
  assert.ok(extensionValida(e))
  assert.ok(extensionValida({...e,left:0,right:0,top:0,bottom:0}))
  for (const invalida of [null,undefined,{},[],{...e,extra:true},{...e,width:2601},
    {...e,height:0},{...e,left:-1},{...e,right:521},{...e,top:76},{...e,bottom:2.5},
    {...e,top:NaN},{...e,right:'50'}]) assert.equal(extensionValida(invalida),false)
})

test('el JPEG prolonga el color del borde sin repetir una marca situada al 6 % de la altura',async()=>{
  const e = {width:240,height:200,left:20,right:28,top:48,bottom:8}
  const marca = {left:100,top:e.height*.06,width:40,height:10}
  const imagen = await sharp({create:{width:e.width,height:e.height,channels:3,background:'#1255cd'}})
    .composite([{left:marca.left,top:marca.top,
      input:{create:{width:marca.width,height:marca.height,channels:3,background:'#f01124'}}}])
    .png().toBuffer()
  assert.equal(await extenderBordes(imagen),imagen)
  await assert.rejects(extenderBordes(imagen,{...e,top:-1}),/BORDE_MEMOPET/)
  await assert.rejects(extenderBordes(imagen,{...e,width:e.width+1}),/DIMENSIONES_MEMOPET/)
  const final = await extenderBordes(imagen,e)
  const {format,width,height} = await sharp(final).metadata()
  assert.equal(format,'jpeg')
  assert.equal(width,e.width+e.left+e.right)
  assert.equal(height,e.height+e.top+e.bottom)
  const rgb = await sharp(final).raw().toBuffer()
  let rojos = 0
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const i = 3*(y*width+x)
    const u=x-e.left, v=y-e.top
    const rojo = rgb[i]>180 && rgb[i+2]<100
    if (rojo) {
      assert.ok(u>=marca.left && u<marca.left+marca.width && v>=marca.top && v<marca.top+marca.height,
        'Apareció una segunda marca fuera de la posición original')
      rojos++
    }
    if (u<0 || v<0 || u>=e.width || v>=e.height) {
      assert.ok(rgb[i]<80 && rgb[i+2]>160,'El fondo añadido debe conservar el azul del borde')
    }
  }
  assert.equal(rojos,marca.width*marca.height)
})

const cercaDelBorde = {
  x0:.15,x1:.78,y0:.02,y1:.94,detalle:90,
  cabeza:{
    x:.49,y:.195,fin:.35,tocaBorde:false,
    bordes:[[.37,.02,.63],[.33,.14,.65],[.39,.26,.59]],
    rasgos:[[.42,.195],[.56,.195],[.49,.255]],
  },
}

test('el margen superior deja los ojos y la nariz en la abertura según la posición de la imagen original',()=>{
  const {modo,encuadre} = encuadrarMemopet(400/500,cercaDelBorde)
  const rescatado = rescatarEncuadre(cercaDelBorde,400,500,modo,encuadre)
  const e = rescatado.extension
  assert.ok(extensionValida(e) && e.top>0)
  const original = rectanguloOriginal(rescatado)
  const total = colocarFoto(rescatado)
  const escala = total.alto/(e.height+e.top+e.bottom)
  assert.ok(Math.abs(original.y-total.y-e.top*escala)<1e-6)
  assert.ok(Math.abs(original.x-total.x-e.left*escala)<1e-6)
  assert.ok(Math.abs(original.ancho/original.alto-400/500)<1e-6)
  for (const punto of cercaDelBorde.cabeza.rasgos) visible(original,punto,1.5)
})

test('al regenerar la prueba manual se conserva el margen visto en Studio y se rechaza otra dimensión',async()=>{
  const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
  const pedido = {nombre:'Prueba',contacto:'3000000000',cantidad:1,id:'i',servicio:'s',
    fotos:[base+'/object/public/fotos-clientes/s/i/foto.png']}
  const reglas = reglasMemopet()
  const deps = {
    descargar:()=>sharp({create:{width:400,height:500,channels:3,background:'#4276c6'}}).png().toBuffer(),
    detectar:async()=>cercaDelBorde,
  }
  const previa = await elaborarMemopet(pedido,reglas,deps)
  const {extension,aspecto} = previa.encuadre
  assert.ok(extension.top>0)
  const ajustes = {modo:'manual',x:53,y:51,zoom:1.25,extension}
  const manual = await elaborarMemopet({...pedido,ajustes},reglas,deps)
  assert.equal(manual.estado,'REVISION')
  assert.deepEqual(manual.encuadre,{x:53,y:51,zoom:1.25,aspecto,extension})
  const anterior = {...ajustes,extension:{...extension,height:501}}
  const cambio = await elaborarMemopet({...pedido,ajustes:anterior},reglas,deps)
  assert.equal(cambio.estado,'BLOQUEADO')
  assert.ok(!cambio.pdf)
})
