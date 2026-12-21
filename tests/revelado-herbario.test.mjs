import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MARCO} from '../orbit-backend/memorial/encuadre.mjs'
import {revelarFoto} from '../orbit-backend/memorial/revelado.mjs'

const n=MARCO.ancho*MARCO.alto
function gris(f){
  const rgb=Buffer.alloc(n*3)
  for(let i=0;i<n;i++)rgb[3*i]=rgb[3*i+1]=rgb[3*i+2]=f(i%MARCO.ancho,i)
  return rgb
}

test('La mejora conserva el original, las dimensiones, el gris neutro y los extremos',()=>{
  for(const v of [0,128,255]){
    const imagen=Buffer.alloc(n*3,v)
    const {salida,informe}=revelarFoto(imagen)
    assert.ok(salida.equals(imagen))
    assert.equal(informe.aplicado,false)
    assert.equal(informe.nitidez,0)
  }
  assert.throws(()=>revelarFoto(Buffer.alloc(n)),/encuadre/)
})

test('Luz adaptativa sin cambios de tono ni recorte de luces',()=>{
  for(const v of [50,215]){
    const rgb=Buffer.alloc(n*3,v)
    const {salida,informe}=revelarFoto(rgb)
    assert.equal(rgb[0],v)
    assert.equal(salida.length,rgb.length)
    assert.equal(salida[0],salida[1])
    assert.equal(salida[1],salida[2])
    assert.equal(informe.aplicado,true)
    assert.ok(v===50?salida[0]>v&&salida[0]<=v+23:salida[0]<v&&salida[0]>=v-15)
    assert.equal(informe.nitidez,0)
  }
})

test('Mejora el contraste de bordes suaves y evita amplificar grano fuerte',()=>{
  const suave=gris(x=>Math.round(128+20*Math.cos(Math.PI*x/6)))
  const {salida,informe}=revelarFoto(suave)
  assert.ok(informe.nitidez>0)
  assert.ok(salida[36]-salida[54]>suave[36]-suave[54])
  const grano=gris((x,i)=>((x+Math.floor(i/MARCO.ancho))%2===0?113:143))
  const ruido=revelarFoto(grano)
  assert.equal(ruido.informe.nitidez,0)
  assert.ok(ruido.salida.equals(grano))
})

test('La exposición del centro se toma en cuenta aunque el fondo sea claro',()=>{
  const retrato=gris((x,i)=>x>160 && x<430 && i>n*.22 && i<n*.72 ? 52:150)
  const {salida,informe}=revelarFoto(retrato)
  const centro=3*(Math.floor(n/2)+295)
  assert.ok(informe.sombras>0)
  assert.ok(salida[centro]>retrato[centro])
  assert.ok(salida[centro]<95)
})
