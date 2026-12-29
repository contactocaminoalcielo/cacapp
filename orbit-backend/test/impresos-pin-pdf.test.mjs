import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import sharp from 'sharp'
import { PIN } from '../src/impresos/pin.js'
import { rotularPin } from '../src/impresos/pin-nombre.js'
import { imprimir, lotePines } from '../src/impresos/pdf.js'

const { hoja, marco } = PIN
const px = pt => Math.round(pt*2970/hoja.alto)

async function pedido(nombre, cantidad, color, posicion='auto') {
  const foto = await sharp({create:{width:400,height:400,channels:3,background:color}}).jpeg().toBuffer()
  return imprimir({nombre,cantidad,pieza:'pin'},[{foto,posicion,interior:{x:0,y:0,w:1,h:1}}],marco)
}

function verHoja(pdf,n) {
  return execFileSync(process.env.STUDIO_PDFTOPPM || 'pdftoppm',
    ['-f',String(n),'-singlefile','-scale-to','2970','-png','-'],
    {input:pdf,windowsHide:true,timeout:30000,maxBuffer:16*1024*1024})
}

function recortar(png,n) {
  const {x,y,ancho,alto} = hoja.puesto(n)
  return sharp(png).extract({left:px(x),top:px(y),width:px(ancho),height:px(alto)})
}

test('La plantilla tiene nueve fotos del diámetro original a intervalos de 67 mm en A4', () => {
  assert.equal(px(hoja.ancho),2100)
  assert.equal(px(hoja.alto),2970)
  assert.equal(hoja.porHoja,9)
  assert.equal(PIN.radio,2332990/12700/2)
  assert.deepEqual(marco,{id:'pin',x:0,y:0,w:2*PIN.radio,h:2*PIN.radio,radio:PIN.radio})
  const puestos = Array.from({length:hoja.porHoja},(_,i)=>hoja.puesto(i))
  for (const [i,{x,y,ancho,alto}] of puestos.entries()) {
    assert.equal(ancho,2*PIN.radio)
    assert.equal(alto,2*PIN.radio)
    assert.equal(px(x+ancho/2),[380,1050,1720][i%3])
    assert.equal(px(y+alto/2),[815,1485,2155][Math.floor(i/3)])
    assert.ok(x>0 && y>0 && x+ancho<hoja.ancho && y+alto<hoja.alto)
    for (const otro of puestos.slice(0,i)) {
      assert.ok(Math.abs(x-otro.x)>=ancho-.001 || Math.abs(y-otro.y)>=alto-.001)
    }
  }
  assert.deepEqual(hoja.puesto(hoja.porHoja),puestos[0])
})

test('La prueba muestra el primer pin completo y el lote conserva los nombres y fotos a sangre al cambiar de hoja',async()=>{
  const a = await pedido('Ángel Pequeñín',hoja.porHoja+1,'#128168')
  const b = await pedido('Luna',2,'#A84310','arriba')
  assert.equal(a.posicion,'abajo')
  assert.equal(b.posicion,'arriba')
  const individual = await PDFDocument.load(a.pdf)
  assert.equal(individual.getPageCount(),2)
  assert.equal(individual.catalog.getOrCreateViewerPreferences().getPrintScaling(),PrintScaling.None)
  const {format,width,height} = await sharp(a.prueba).metadata()
  const primero = hoja.puesto(0)
  assert.deepEqual([format,width,height],['jpeg',px(primero.ancho),px(primero.alto)])
  const pdf = await lotePines([{binario:a.pdf,cantidad:hoja.porHoja-1},{binario:b.pdf,cantidad:2}])
  const lote = await PDFDocument.load(pdf)
  assert.equal(lote.getPageCount(),2)
  assert.doesNotMatch(lote.getTitle(),/PRUEBA/)
  assert.equal(lote.catalog.getOrCreateViewerPreferences().getPrintScaling(),PrintScaling.None)
  const inicio = verHoja(pdf,1), fin = verHoja(pdf,2)
  for (const [pagina,i,original] of [[verHoja(a.pdf,1),0,a],[inicio,0,a],[inicio,hoja.porHoja-1,b],[fin,0,b]]) {
    const actual = await recortar(pagina,i).removeAlpha().raw().toBuffer()
    const esperado = await sharp(original.prueba).removeAlpha().raw().toBuffer()
    // El JPEG tiene pequeñas diferencias de color frente a la hoja sin pérdidas.
    const diferencia = actual.reduce((s,v,j)=>s+Math.abs(v-esperado[j]),0)/actual.length
    assert.ok(diferencia<3, 'Se conservan la foto, el rótulo y la posición')
    const [rojo,verde,azul] = original===a ? [18,129,104] : [168,67,16]
    const radio = width/2
    const pixel = (x,y) => actual[3*(y*width+x)]
    assert.equal(pixel(0,0),255,'El marco es circular')
    for (const [x,y] of [[radio,radio],[radio,2],[radio,height-3],[2,radio],[width-3,radio]]) {
      assert.ok(Math.abs(pixel(x,y)-rojo)<4,'La foto llega hasta el borde sin franjas')
    }
    // La imagen de entrada tiene un solo color. El nombre es la única
    // variación que debe aparecer dentro del círculo en el PDF de salida.
    let rotulo = 0, sumaY = 0
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
      if ((x-radio)**2+(y-radio)**2>=(radio-8)**2) continue
      const p = 3*(y*width+x)
      if (Math.abs(actual[p]-rojo)>40 || Math.abs(actual[p+1]-verde)>40 || Math.abs(actual[p+2]-azul)>40) {
        rotulo++
        sumaY+=y
      }
    }
    assert.ok(rotulo>200,'Nombre visible')
    assert.ok(original===a ? sumaY/rotulo>radio : sumaY/rotulo<radio,'Se respeta la posición del nombre')
  }
  const libre = await recortar(fin,1).raw().toBuffer()
  assert.ok(libre.every(v=>v===255),'El espacio sin pedido queda en blanco')
})

test('El nombre evita ojos y hocico en el recorte y advierte si la colocación manual los tapa',async()=>{
  const foto=await sharp({create:{width:400,height:400,channels:3,background:'#555555'}}).jpeg().toBuffer()
  const imagen={foto,interior:{x:0,y:0,w:1,h:1},recorte:{w:800,h:800,left:200,top:0,width:400,height:400},
    cabeza:{rasgos:[[.46,.39],[.54,.39],[.5,.43]]}}
  const automatico=await rotularPin('Luna',imagen)
  assert.equal(automatico.posicion,'arriba')
  assert.equal(automatico.sobreRostro,false)
  const manual=await rotularPin('Luna',{...imagen,posicion:'abajo'})
  assert.equal(manual.posicion,'abajo')
  assert.equal(manual.sobreRostro,true)
  for (const posicion of ['izquierda','derecha']) {
    assert.equal((await rotularPin('Luna',{...imagen,posicion})).posicion,posicion)
  }
})

test('Se rechazan nombres ilegibles, copias adicionales y PDF de otros productos',async()=>{
  const largo = await pedido('A'.repeat(100),1,'#123456')
  assert.match(largo.motivo,/no cabe/)
  const caracteres = await pedido('Lulú 🐾',1,'#123456')
  assert.match(caracteres.motivo,/caracteres/)
  const a = await pedido('Lulú',1,'#123456')
  for (const cantidad of [0,1.5,2]) await assert.rejects(lotePines([{binario:a.pdf,cantidad}]),/FORMATO_PIN/)
  const otro = await PDFDocument.create()
  otro.addPage([hoja.ancho,hoja.alto])
  await assert.rejects(lotePines([{binario:await otro.save(),cantidad:1}]),/FORMATO_PIN/)
})
