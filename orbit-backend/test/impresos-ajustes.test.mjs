import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { ajustarFoto } from '../src/impresos/ajustes.js'

const tono = (r, g = r, b = r) => sharp({
  create: { width: 80, height: 40, channels: 3, background: { r, g, b } },
})

function dosTonos(izq, der) {
  const raw = { width: 80, height: 40, channels: 3 }
  const fila = raw.width * raw.channels
  const data = Buffer.alloc(fila * raw.height, izq)
  for (let i = 0; i < data.length; i += fila) data.fill(der, i + fila / 2, i + fila)
  return sharp(data, { raw })
}

test('El modo original conserva cada píxel del encuadre y deja el pipeline reutilizable', async () => {
  const base = dosTonos(23, 215).resize(48, 24)
  const original = await base.clone().raw().toBuffer()
  const { foto, informe } = await ajustarFoto(base, { auto: false })
  assert.deepEqual(informe, { auto: false, avisos: [], brillo: 100, color: 100, nitidez: 0 })
  assert.deepEqual(await foto.raw().toBuffer(), original)
  assert.deepEqual(await base.raw().toBuffer(), original)
})

test('La luz se calcula en el área impresa y la salida conserva las dimensiones de impresión', async () => {
  const base = dosTonos(58, 255).extract({ left: 0, top: 0, width: 40, height: 40 }).resize(120, 120)
  const { foto, informe } = await ajustarFoto(base)
  assert.equal(informe.brillo, 113)
  assert.equal(informe.color, 100)
  assert.deepEqual(informe.avisos, [])
  const { data, info } = await foto.raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height, info.channels], [120, 120, 3])
  assert.ok(data[0] > 58)
  assert.ok(Math.max(...data.subarray(0, 3)) - Math.min(...data.subarray(0, 3)) <= 1)
})

test('El automático respeta grises, pelajes de color intenso y altas luces', async () => {
  const suave = await ajustarFoto(tono(150, 124, 106))
  assert.equal(suave.informe.color, 104)
  assert.equal(suave.informe.brillo, 100)
  const gris = await ajustarFoto(tono(212).greyscale())
  assert.equal(gris.informe.color, 100)
  assert.equal(gris.informe.brillo, 94)
  const intenso = await ajustarFoto(tono(253, 12, 8))
  assert.equal(intenso.informe.color, 100)
  assert.equal(intenso.informe.brillo, 100)
  const contraluz = await ajustarFoto(dosTonos(45, 255))
  assert.ok(contraluz.informe.avisos.some(a => a.includes('luces')))
  assert.equal(contraluz.informe.brillo, 100)
})

test('La luz y el color manuales modifican la copia sin ocultar problemas de exposición', async () => {
  const { foto, informe } = await ajustarFoto(tono(47, 19, 18), { auto: false, color: -100, brillo: 100 })
  assert.equal(informe.color, 0)
  assert.equal(informe.brillo, 130)
  assert.ok(informe.avisos.some(a => a.includes('sombras')))
  const pixel = (await foto.raw().toBuffer()).subarray(0, 3)
  assert.ok(Math.max(...pixel) - Math.min(...pixel) <= 1)
  assert.ok(pixel[1] > 19)
})

test('Aclara el rostro a contraluz sin quemar blancos ni cambiar la copia original', async () => {
  const rostro = {x:.25, y:.5, rx:.12, ry:.32}
  const fotoBase = dosTonos(58, 255)
  const antes = await fotoBase.clone().raw().toBuffer()
  const {foto,informe} = await ajustarFoto(fotoBase,{},rostro)
  const despues = await foto.raw().toBuffer()
  const cara = informe.luzRostro
  assert.equal(cara.antes, 58)
  assert.ok(cara.corregida && cara.despues > 83 && cara.despues <= 96)
  assert.ok(informe.avisos.some(a => a.includes('luces')))
  assert.ok(!informe.avisos.some(a => a.includes('Rostro muy oscuro')))
  const px = x => despues[(20*80+x)*3]
  assert.ok(px(20) > 84)
  assert.equal(px(65),255)
  assert.ok(Math.abs(px(0)-58) <= 1, 'fuera del rostro el fondo no debe levantarse')
  for (let i=1;i<=20;i++) assert.ok(Math.abs(px(i)-px(i-1)) <= 6, 'transición sin escalón visible')
  assert.deepEqual(await fotoBase.raw().toBuffer(), antes)
})

test('Sin cara fiable, aclara las sombras a contraluz manteniendo intacto el fondo claro', async () => {
  for (const blanco of [230,255]) {
    const base = dosTonos(50,blanco)
    const {foto,informe} = await ajustarFoto(base)
    const final = await foto.raw().toBuffer()
    assert.equal(informe.sombras,true)
    assert.equal(informe.luzRostro,undefined)
    assert.ok(final[0]>=62 && final[0]<=72)
    assert.ok(Math.abs(final[3*76]-blanco)<=1)
    const manual=await ajustarFoto(base,{auto:false})
    assert.equal(manual.informe.sombras,undefined)
    assert.deepEqual(await manual.foto.raw().toBuffer(),await base.clone().raw().toBuffer())
  }
  const uniforme = await ajustarFoto(tono(58))
  const gris = await uniforme.foto.raw().toBuffer()
  assert.ok(gris[0]>=75 && gris[0]<95)
})

test('Una foto monocroma y su equivalente RGB reciben la misma luz sin teñir el pelaje', async () => {
  const region = {x:.5, y:.5, rx:.45, ry:.30}
  const mono = await ajustarFoto(tono(72).greyscale(), {}, region)
  const rgb = await ajustarFoto(tono(72), {}, region)
  assert.deepEqual(mono.informe.luzRostro, rgb.informe.luzRostro)
  assert.deepEqual(await mono.foto.raw().toBuffer(), await rgb.foto.raw().toBuffer())
})

test('El retoque local respeta negros, altas luces y colores intensos', async () => {
  const region = {x:.5,y:.5,rx:.38,ry:.38}
  for (const v of [0,5,235,248,255]) {
    const {foto, informe} = await ajustarFoto(tono(v),{},region)
    const pixel = (await foto.raw().toBuffer())[3*(20*80+40)]
    assert.ok(Math.abs(pixel - v) <= 1 || (v>225 && pixel<=v && pixel>210))
    if (v<=5) {
      assert.equal(informe.luzRostro.corregida,false)
      assert.ok(informe.avisos.some(a=>a.includes('Rostro muy oscuro')))
    }
  }
  const {foto} = await ajustarFoto(tono(255,9,10),{},region)
  const centro = 3*(20*80+40)
  const datos = await foto.raw().toBuffer()
  assert.ok(datos[centro]>=254 && datos[centro+1]<=12 && datos[centro+2]<=12)
})

test('La recuperación conserva el contraste del pelaje negro y las luces en la misma cara', async () => {
  const raw={width:180,height:120,channels:3}
  const datos=Buffer.alloc(raw.width*raw.height*3,42)
  // Escala de tonos sobre una zona oscura, incluidas dos mechas casi blancas.
  const fila=3*raw.width*60
  const tonos=[0,10,24,40,64,112,185,232,246,255]
  for (const [k,v] of tonos.entries()) {
    for (let y=50;y<70;y++) {
      const i=3*(raw.width*y+40+k*10)
      datos.fill(v,i,i+30)
    }
  }
  const base=sharp(datos,{raw})
  const {foto,informe}=await ajustarFoto(base,{},{x:.5,y:.5,rx:.48,ry:.49})
  const final=await foto.raw().toBuffer()
  const impresos=tonos.map((_,k)=>final[fila+3*(45+k*10)])
  assert.ok(informe.luzRostro.corregida)
  for(let k=1;k<impresos.length;k++) assert.ok(impresos[k]>impresos[k-1])
  assert.ok(impresos[0]<=1 && impresos[2]<35 && impresos[4]>=88)
  assert.ok(impresos[7]<240 && impresos[8]<250 && impresos[9]===255)
})

test('La medición local respeta el modo original, los ajustes manuales y caras no fiables', async () => {
  const region={x:.25,y:.5,rx:.18,ry:.32}
  const base=dosTonos(45,195)
  const a=await ajustarFoto(base,{auto:false},region)
  assert.deepEqual(a.informe.luzRostro,{antes:45,despues:45,corregida:false})
  assert.ok(a.informe.avisos.some(v=>v.includes('Rostro muy oscuro')))
  assert.deepEqual(await a.foto.raw().toBuffer(),await base.clone().raw().toBuffer())
  const ajustes={auto:false,brillo:90,color:-12,nitidez:15}
  const b=await ajustarFoto(base,ajustes,region)
  const c=await ajustarFoto(base,ajustes)
  assert.equal(b.informe.luzRostro.corregida,false)
  assert.ok(b.informe.luzRostro.despues>b.informe.luzRostro.antes)
  assert.deepEqual(await b.foto.raw().toBuffer(), await c.foto.raw().toBuffer())
  for(const invalida of [{...region,x:NaN},{...region,rx:0},{...region,ry:1e-8},null]) {
    const salida=await ajustarFoto(base,{},invalida)
    assert.equal(salida.informe.luzRostro,undefined)
  }
})

test('La nitidez aumenta el contraste del borde sin crear textura en las zonas planas', async () => {
  for (const ajustes of [{}, { auto: false, nitidez: 85 }]) {
    const { foto, informe } = await ajustarFoto(dosTonos(94, 148), ajustes)
    assert.equal(informe.nitidez, ajustes.nitidez ?? 40)
    const data = await foto.raw().toBuffer()
    const muestra = x => data[3 * x]
    assert.ok(muestra(40) - muestra(39) > 148 - 94)
    assert.ok(Math.abs(muestra(8) - 94) <= 1)
    assert.ok(Math.abs(muestra(72) - 148) <= 1)
  }
})

test('Los ajustes inválidos se rechazan antes de procesar la foto', async () => {
  for (const ajustes of [null, [], { auto: 'false' }, { color: 101 }, { nitidez: -1 }, { brillo: NaN }, { brillo: -.5 }]) {
    await assert.rejects(ajustarFoto(null, ajustes), /ajustes/)
  }
})
