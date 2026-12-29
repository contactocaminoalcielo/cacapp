import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { reglasRetrato } from '../src/studio-retrato.js'
import { elaborarImpreso } from '../src/impresos/motor.js'

const storage=(process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
const url=storage+'/object/public/fotos-clientes/servicio/pedido/elegida.jpg'
const pedido={id:'pedido',servicio:'servicio',nombre:'Luna',pieza:'pin',cantidad:1,max_fotos:1,fotos:[url]}
const reglas=reglasRetrato({general:{aprobacion_humana:false}})

// Las figuras permiten detectar cambios de escala y posición en la prueba real del PDF.
const foto=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#266976"/>
  <circle cx="50" cy="39" r="22" fill="#e3ab61"/>
  <g fill="#172840"><circle cx="44" cy="39" r="2"/><circle cx="56" cy="39" r="2"/>
    <path d="M46 48H54L50 52Z"/></g>
</svg>`)).jpeg().toBuffer()
const sujeto={x0:.28,x1:.72,y0:.17,y1:.61,detalle:80,cabeza:{
  x:.5,y:.39,fin:.61,tocaBorde:false,rasgos:[[.44,.39],[.56,.39],[.5,.50]],
  bordes:[[.4,.17,.6],[.29,.27,.71],[.29,.48,.71],[.4,.56,.6]],
}}

const correcto={nombre:'bien',encuadre:'bien',posicion:'abajo'}
const tapa={...correcto,nombre:'tapa',posicion:'arriba'}
const elegir={elegida:1,nombre:'bien',encuadre:'bien'}

async function probar(t,respuestas,ajustes,config=reglas) {
  const red=t.mock.method(globalThis,'fetch',async()=>{throw Error('Red desactivada')})
  const descargar=t.mock.fn(async()=>foto)
  const llamadas=[]
  const salida=await elaborarImpreso({...pedido,ajustes},config,{
    descargar,detectar:async()=>sujeto,
    consultarPin:async consulta=>{
      const respuesta=respuestas[llamadas.length]
      llamadas.push(consulta)
      if (respuesta instanceof Error) throw respuesta
      return typeof respuesta==='string' ? respuesta : JSON.stringify(respuesta)
    },
  })
  assert.equal(red.mock.callCount(),0)
  red.mock.restore()
  assert.deepEqual(descargar.mock.calls.map(c=>c.arguments[0]),[url])
  assert.equal(llamadas.length,respuestas.length)
  const revisor=salida.informe.find(a=>a.clave==='revisor')
  const {vision}=revisor
  assert.equal(vision.consultas,llamadas.length)
  assert.equal(salida.encuadres[0].indice,0)
  assert.equal(salida.encuadres[0].sustitucion,undefined)
  assert.ok(salida.pdf.length>0)
  assert.equal((await sharp(salida.prueba).metadata()).format,'jpeg')
  const opciones=[]
  for (const {model,system,content,canal,formato} of llamadas) {
    assert.equal(canal,'STUDIO')
    assert.equal(formato.additionalProperties,false)
    assert.ok(model && system && content.some(c=>c.type==='text'))
    assert.ok(!JSON.stringify(content).includes(url))
    const imagenes=content.filter(c=>c.type==='image').map(c=>c.source)
    const pruebas=[]
    for (const imagen of imagenes) {
      assert.equal(imagen.media_type,'image/jpeg')
      const bytes=Buffer.from(imagen.data,'base64')
      const meta=await sharp(bytes).metadata()
      assert.equal(meta.format,'jpeg')
      assert.equal(meta.width,meta.height)
      assert.ok(!bytes.equals(foto),'Se evalúa el pin compuesto, no la fotografía de entrada')
      pruebas.push(bytes)
    }
    opciones.push(pruebas)
  }
  if (opciones.length) assert.equal(opciones[0].length,1)
  if (opciones.length===2) {
    assert.ok(opciones[1].length>=2 && opciones[1].length<=5)
    await comparar(opciones[0][0],opciones[1][0])
  }
  return {salida,vision,revisor,encuadre:salida.encuadres[0],original:opciones[0]?.[0],variantes:opciones[1]}
}

// La IA puede recibir una vista reducida y recomprimida. Comparar los píxeles
// permite comprobar que la prueba archivada corresponde a su elección.
async function comparar(a,b) {
  const mini=bytes=>sharp(bytes).resize(96,96).removeAlpha().raw().toBuffer()
  const [x,y]=await Promise.all([mini(a),mini(b)])
  const diferencia=x.reduce((s,v,i)=>s+Math.abs(v-y[i]),0)/x.length
  assert.ok(diferencia<4,'La prueba debe coincidir con la opción elegida')
}

test('Un pin correcto se evalúa una sola vez y mantiene la prueba original',async t=>{
  const {salida,vision,encuadre,original}=await probar(t,[correcto])
  assert.equal(vision.estado,'correcto')
  assert.deepEqual(vision.cambios,[])
  assert.equal(encuadre.posicion,'abajo')
  await comparar(salida.prueba,original)
})

test('Cuando el nombre tapa el rostro se compara la alternativa superior y se guarda el pin elegido',async t=>{
  const {salida,vision,encuadre,original,variantes}=await probar(t,[tapa,elegir])
  assert.equal(vision.estado,'corregido')
  assert.ok(vision.cambios.length>0)
  assert.equal(encuadre.posicion,'arriba')
  await comparar(salida.prueba,variantes[1])
  // El único blanco dentro del círculo es el trazo del nombre.
  async function letrasArriba(bytes) {
    const datos=await sharp(bytes).resize(160,160).greyscale().raw().toBuffer()
    const blancos=y=>datos.filter((v,i)=>v>225 && i%160>54 && i%160<106 &&
      Math.abs(Math.floor(i/160)-y)<16).length
    return blancos(24)>blancos(136)
  }
  assert.equal(await letrasArriba(original),false)
  assert.equal(await letrasArriba(salida.prueba),true)
})

test('Al pedir más aire la alternativa elegida reduce el rostro sin sustituir la foto',async t=>{
  const {salida,vision,original,variantes}=await probar(t,[{...correcto,encuadre:'alejar'},elegir])
  assert.equal(vision.estado,'corregido')
  assert.ok(vision.cambios.length>0)
  await comparar(salida.prueba,variantes[1])
  async function areaRostro(bytes) {
    const rgb=await sharp(bytes).resize(128,128).removeAlpha().raw().toBuffer()
    let n=0
    for (let i=0;i<rgb.length;i+=3) if (rgb[i]>160 && rgb[i+2]<140) n++
    return n
  }
  assert.ok(await areaRostro(salida.prueba)<await areaRostro(original))
})

for (const [caso,comparacion] of [
  ['ninguna opción mejora el pin',{...elegir,elegida:0,nombre:'tapa'}],
  ['la alternativa elegida todavía corta la cara',{...elegir,encuadre:'alejar'}],
]) test('Se conserva la prueba para revisión humana si '+caso,async t=>{
  const {salida,vision,original}=await probar(t,[tapa,comparacion])
  assert.equal(salida.estado,'REVISION')
  assert.equal(vision.estado,'revisar')
  assert.ok(vision.problemas.length>0)
  assert.deepEqual(vision.cambios,[])
  await comparar(salida.prueba,original)
})

for (const [caso,respuestas] of [
  ['una respuesta mal formada',['sin JSON']],
  ['una caída del proveedor',[new Error('Sin red')]],
  ['una opción inexistente',[tapa,{...elegir,elegida:99}]],
]) test('Se evita la aprobación automática ante '+caso,async t=>{
  const {salida,vision,original,revisor}=await probar(t,respuestas)
  assert.equal(salida.estado,'REVISION')
  assert.equal(vision.estado,'error')
  assert.equal(revisor.revisar,true)
  assert.doesNotMatch(JSON.stringify(salida.informe),/sin JSON|Sin red/)
  await comparar(salida.prueba,original)
})

test('Con Control de calidad desactivado se conserva la prueba sin gastar consultas',async t=>{
  const config=reglasRetrato({general:{aprobacion_humana:false},equipo:{revisor:{activo:false}}})
  const {salida,vision}=await probar(t,[],undefined,config)
  assert.equal(vision.estado,'omitido')
  assert.equal(salida.estado,'REVISION')
})

test('La IA avisa sobre la edición manual sin mover el nombre ni cambiar el encuadre',async t=>{
  const manual={modo:'manual',zoom:1.2,x:35,y:45,auto:true,brillo:0,color:0,nitidez:0,posicion:'abajo'}
  const {salida,vision,original,encuadre}=await probar(t,[{...tapa,encuadre:'alejar'}],{fotos:[manual]})
  assert.equal(salida.estado,'REVISION')
  assert.equal(vision.estado,'revisar')
  assert.deepEqual(vision.cambios,[])
  for (const k of ['posicion','zoom','x','y']) assert.equal(encuadre[k],manual[k])
  await comparar(salida.prueba,original)
})
