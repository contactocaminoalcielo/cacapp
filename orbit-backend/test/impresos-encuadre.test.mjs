import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { encuadreImpreso } from '../src/impresos/encuadre.js'
import { extenderFondo } from '../src/impresos/margen.js'
import { zonaRostro } from '../src/impresos/distribucion.js'

const { postales, afiche } = JSON.parse(readFileSync(new URL('../pdf/impresos/plantillas.json', import.meta.url)))
const marcos = [...postales.plantillas, ...afiche.fotos]
const medidas = (marco, w=2400, h=1600) => ({w,h, mw:marco.w*25.4/72, mh:marco.h*25.4/72})
const sujeto = {x0:.3,x1:.7,y0:.2,y1:.8,detalle:56,
  cabeza:{x:.5,y:.38,fin:.58,bordes:[[.41,.2,.58],[.39,.27,.61],[.41,.5,.59]]}}

test('Postales y huella conservan el área máxima y la proporción de la foto orientada', async () => {
  for (const marco of marcos.filter(m => m.id!=='corazon')) {
    for (const d of [medidas(marco), medidas(marco,1600,2400)]) {
      const e = await encuadreImpreso(d,{marco,sujeto})
      assert.equal(e.completa,false,marco.id || marco.fondo)
      assert.equal(e.revisar,false)
      assert.ok(e.left>=0 && e.top>=0 && e.left+e.width<=d.w && e.top+e.height<=d.h)
      assert.ok(e.width===d.w || e.height===d.h)
      assert.ok(Math.abs(e.width-e.height*d.mw/d.mh)<1)
      for (const [l,t,r] of sujeto.cabeza.bordes) {
        assert.ok(e.left<l*d.w && e.left+e.width>r*d.w)
        assert.ok(e.top<t*d.h && e.top+e.height>sujeto.cabeza.fin*d.h)
      }
    }
  }
})

test('El corazón protege los ojos si la silueta se sale del marco y pide revisión', async () => {
  const marco = afiche.fotos.find(m => m.id==='corazon')
  const d = medidas(marco)
  const a = await encuadreImpreso(d,{marco,sujeto})
  assert.equal(a.completa,false)
  assert.ok((sujeto.cabeza.x*d.w-a.left)/a.width>.6)
  const grande = {...sujeto,cabeza:{...sujeto.cabeza,fin:.62}}
  assert.equal((await encuadreImpreso(d,{sujeto:grande})).completa,false)
  const e = await encuadreImpreso(d,{marco,sujeto:grande})
  assert.equal(e.completa,false)
  assert.equal(e.revisar,true)
  assert.match(e.texto,/ojos/)
  const cerca = {...sujeto,cabeza:{x:.19,y:.245,fin:.426,tocaBorde:true,bordes:[[.015,0,.38]]}}
  const b = await encuadreImpreso(d,{marco,sujeto:cerca})
  assert.ok(!b.completa && b.revisar && b.zoom>1 && b.ppp>=235)
  assert.ok((.19*d.w-b.left)/b.width>.35 && (.245*d.h-b.top)/b.height>.35)
})

test('Si hay detalle sin ojos, coloca el foco dentro del marco sin ampliar y exige revisión', async () => {
  const marco=afiche.fotos[1], d=medidas(marco)
  const detalle={x:.82,y:.45}
  const e=await encuadreImpreso(d,{marco,detalle})
  assert.ok(!e.completa && e.revisar && e.zoom===1)
  assert.ok(e.left>0 && e.left<detalle.x*d.w && e.left+e.width>detalle.x*d.w)
  const completa=await encuadreImpreso(d,{marco,detalle,ajustes:{modo:'completa',x:50,y:50,zoom:1}})
  assert.ok(completa.completa)
})

test('Una nariz con mucho detalle no puede sacar los ojos de una postal sin detección',async()=>{
  const detalle={x:.417,y:.599}
  for (const marco of [...postales.plantillas,afiche.fotos.find(m=>m.id==='principal')]) {
    const d=medidas(marco,1200,1600)
    const e=await encuadreImpreso(d,{marco,detalle})
    assert.ok(e.completa && e.revisar)
    assert.deepEqual([e.left,e.top,e.width,e.height],[0,0,1200,1600])
    assert.match(e.texto,/Sin detección segura/)
    const manual=await encuadreImpreso(d,{marco,detalle,ajustes:{modo:'manual',x:50,y:33,zoom:1}})
    assert.ok(!manual.completa && manual.revisar)
  }
})

test('Sin detección, la imagen completa cabe en la silueta real sobre el fondo', async () => {
  for (const marco of marcos) {
    const {x,y,w,h,radio,clip} = marco
    const figura = clip ? `<path d="${clip}"/>` :
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radio}"/>`
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"
      viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none">${figura}</svg>`
    const alfa = await sharp(Buffer.from(svg)).extractChannel('alpha').raw().toBuffer()
    for (const d of [medidas(marco), medidas(marco,1200,2400)]) {
      const e = await encuadreImpreso(d,{marco})
      assert.ok(e.completa && e.revisar)
      assert.deepEqual([e.left,e.top,e.width,e.height],[0,0,d.w,d.h])
      const rect = e.interior
      assert.ok(rect.w>0 && rect.h>0 && rect.x>=0 && rect.y>=0 && rect.x+rect.w<=1 && rect.y+rect.h<=1)
      assert.ok(Math.abs((rect.w*d.mw)/(rect.h*d.mh)-d.w/d.h)<1e-8)
      for (let f=Math.ceil(rect.y*512); f<Math.floor((rect.y+rect.h)*512); f++) {
        const a = f*512 + Math.ceil(rect.x*512), b = f*512 + Math.floor((rect.x+rect.w)*512)
        assert.ok(alfa.subarray(a,b).every(v => v>127),marco.id || marco.fondo)
      }
    }
  }
})

test('El zoom manual descuenta píxeles de los ppp efectivos y respeta los extremos', async () => {
  const d = {w:2400,h:1600,mw:101.6,mh:50.8}
  for (const p of [0,100]) {
    const ajustes = {modo:'manual',x:p,y:p,zoom:2}
    const e = await encuadreImpreso(d,{ajustes})
    assert.deepEqual([e.left,e.top,e.width,e.height],[12*p,10*p,1200,600])
    assert.ok(!e.completa && e.revisar)
    assert.equal(e.ppp,300)
  }
})

test('Primer plano incierto, rostro cortado, maquetador apagado o foto completa piden revisión', async () => {
  const d = medidas(postales.plantillas[0])
  const cuerpo = await encuadreImpreso(d,{sujeto:{...sujeto,cabeza:null}})
  assert.ok(!cuerpo.completa && cuerpo.revisar)
  for (const opciones of [
    {sujeto, completa:true},
    {sujeto, ajustes:{modo:'completa',x:50,y:50,zoom:1}},
    {sujeto:{...sujeto,cabeza:{...sujeto.cabeza,bordes:[[.1,NaN,.4]]}}},
  ]) {
    const e = await encuadreImpreso(d,opciones)
    assert.ok(e.completa && e.revisar)
  }
})

test('Comprueba los dos ojos, su segmento y la nariz en las curvas de los ocho marcos', async () => {
  const rasgos=[[.434,.372],[.566,.388],[.51,.48]]
  const cara={...sujeto,cabeza:{...sujeto.cabeza,rasgos}}
  for (const marco of marcos) {
    const d=medidas(marco)
    const e=await encuadreImpreso(d,{marco,sujeto:cara})
    assert.ok(!e.completa && e.ppp>=255,marco.id)
    const {x,y,w,h,radio,clip}=marco
    const figura=clip ? `<path d="${clip}"/>` :
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radio}"/>`
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"
      viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none">${figura}</svg>`
    const alfa=await sharp(Buffer.from(svg)).extractChannel('alpha').raw().toBuffer()
    for (const [px,py] of [...rasgos,[.5,.38]]) {
      const i=Math.floor((px*d.w-e.left)*512/e.width)
      const j=Math.floor((py*d.h-e.top)*512/e.height)
      for (const o of [-5,0,5]) for (const t of [-5,0,5]) assert.equal(alfa[(j+t)*512+i+o],255)
    }
  }
})

test('Un ojo ya pegado al borde del original exige revisión y evita recortarlo', async () => {
  const marco=afiche.fotos[5]
  const cabeza={x:.12,y:.38,fin:.65,tocaBorde:true,bordes:[[0,.15,.41]],
    rasgos:[[0,.38],[.24,.38],[.12,.49]]}
  const e=await encuadreImpreso(medidas(marco),{marco,sujeto:{...sujeto,cabeza}})
  assert.ok(e.completa && e.revisar)
  assert.match(e.texto,/ojo/)
})

test('El perfil conserva la parte del hocico que llega al borde izquierdo o derecho del archivo', async()=>{
  for (const lado of [-1,1]) {
    const derecha=lado===1
    const marco=afiche.fotos.find(m=>m.id===(derecha ? 'lateralIzquierda':'lateralDerecha'))
    const d=medidas(marco,1200,900)
    const detalle={x:derecha ? .81 : .19,y:.45}
    const sujeto={x0:derecha ? .4 : 0,y0:0,x1:derecha ? 1 : .6,y1:1,detalle:35}
    const e=await encuadreImpreso(d,{marco,sujeto,detalle})
    assert.equal(e.perfil,lado)
    assert.ok(e.revisar && e.margen && !e.completa)
    assert.equal(derecha ? e.left+e.width : e.left,derecha ? d.w : 0)
    const {x,y,w,h,clip}=marco
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none"><path d="${clip}"/></svg>`
    const alfa=await sharp(Buffer.from(svg)).extractChannel('alpha').raw().toBuffer()
    const ancho=e.width+e.margen.left+e.margen.right, alto=e.height+e.margen.top+e.margen.bottom
    const i=Math.floor((e.margen.left+(derecha ? e.width : 0))*512/ancho)
    for (let fila=225;fila<=325;fila++) {
      const j=Math.floor((e.margen.top+fila-e.top)*512/alto)
      assert.equal(alfa[j*512+i],255)
    }
    const manual=await encuadreImpreso(d,{marco,sujeto,detalle,ajustes:{modo:'manual',x:50,y:50,zoom:1}})
    assert.equal(manual.margen,undefined)
  }
})

test('Un retrato vertical deja sitio para las orejas y los adornos en las dos postales',async()=>{
  const fotos=[
    {x:.52,y:.45,fin:.745,rasgos:[[.65,.46],[.39,.44],[.53,.60]],
      bordes:[[.27,.269,.65],[.37,.34,.67],[.32,.4,.72]],inicio:.16},
    {x:.53,y:.435,fin:.753,rasgos:[[.66,.485],[.4,.385],[.45,.60]],
      bordes:[[.435,.024,.50],[.37,.09,.53],[.33,.16,.53],[.32,.26,.99],[.29,.38,.8]],inicio:.024},
  ]
  for (const marco of postales.plantillas) for (const {inicio,...c} of fotos) {
    const cabeza={...c,tocaBorde:true}
    const d=medidas(marco,1200,1600)
    const e=await encuadreImpreso(d,{marco,sujeto:{...sujeto,cabeza}})
    assert.ok(e.margen && e.revisar && !e.completa)
    const alto=e.height+e.margen.top+e.margen.bottom
    assert.ok((inicio*d.h-e.top+e.margen.top)/alto>.01,'La silueta superior sigue visible')
    assert.ok((c.fin*d.h-e.top+e.margen.top)/alto<1,'El mentón sigue visible')
    assert.ok(Math.abs((e.width+e.margen.left+e.margen.right)-alto*marco.w/marco.h)<2)
    const manual=await encuadreImpreso(d,{marco,sujeto:{...sujeto,cabeza},ajustes:{modo:'manual',x:50,y:50,zoom:1}})
    assert.equal(manual.margen,undefined)
  }
})

test('El relleno conserva todos los píxeles del recorte y su posición, incluso al reducir',async()=>{
  const foto=sharp({create:{width:40,height:30,channels:3,background:'#934a56'}})
  const original=await foto.clone().raw().toBuffer()
  const e={width:80,height:60,margen:{left:8,top:6,right:4,bottom:0}}
  const extendida=await extenderFondo(foto,e)
  const meta=await extendida.metadata()
  assert.deepEqual([meta.width,meta.height],[46,33])
  assert.deepEqual(await extendida.extract({left:4,top:3,width:40,height:30}).raw().toBuffer(),original)
})

test('Mide la luz en las coordenadas del recorte y excluye el fondo añadido',()=>{
  const entrada={sujeto:{cabeza:{rasgos:[[.25,.22],[.45,.22],[.35,.34]]}}}
  const e={left:100,top:60,width:500,height:400,margen:{top:50}}
  const zona=zonaRostro({entrada,e,w:1000,h:1000})
  assert.equal(zona.x,.5)
  assert.equal(zona.y,.5)
  assert.equal(zona.rx,.4)
  assert.equal(zonaRostro({entrada,e:{...e,left:270},w:1000,h:1000}),undefined)
})

test('Rechaza medidas y controles manuales que saldrían del original', async () => {
  const d = medidas(postales.plantillas[0])
  await assert.rejects(encuadreImpreso({...d,mh:0}), /MEDIDAS/)
  await assert.rejects(encuadreImpreso({...d,w:1.5}), /MEDIDAS/)
  const ajustes = {modo:'manual',x:101,y:50,zoom:1}
  await assert.rejects(encuadreImpreso(d,{ajustes}), /AJUSTES/)
})
