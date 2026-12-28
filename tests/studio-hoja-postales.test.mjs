import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

const archivo = new URL('../src/pages/studio/HojaPostales.jsx',import.meta.url)
const { code } = await transformWithOxc(await readFile(archivo,'utf8'),'HojaPostales.jsx')
const dobles = new Map([
  ['lucide-react','export const Printer=()=>null, Download=Printer'],
  ['@/lib/orbitApi','export const orbitApi=null, orbitApiBlob=null'],
  ['@/components/ui/dialog','export const Modal=p=>p.children'],
  ['@/components/ui/button','export const Button=p=>p.children'],
])
const hooks=registerHooks({
  resolve(id,contexto,siguiente) {
    if (dobles.has(id)) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(dobles.get(id))}
    return siguiente(id,contexto)
  },
  load(url,contexto,siguiente) {
    if (url===archivo.href) return {shortCircuit:true,format:'module',
      source:code+'\nexport { Frente, elegir, disponibles, totalFilas }'}
    return siguiente(url,contexto)
  },
})
const { HojaPostales, Frente, elegir, disponibles, totalFilas }=await import(archivo.href)
hooks.deregister()

const pedido=(id,nombre,cantidad=1)=>({id,nombre,cantidad,mascota:id,estado:'APROBADO',version:'v1',pieza:'postales'})
const [a,b,c,d,e]=[pedido('a','Cielo',3),pedido('b','Luz'),pedido('c','Río'),pedido('d','Sol'),pedido('e','Kai')]
const html=(componente,props)=>renderToStaticMarkup(createElement(componente,props))

test('Hay un acceso desde Producción y otro desde Studio, con apertura inicial opcional',()=>{
  assert.match(html(HojaPostales,{compacta:true}),/Hoja de postales/)
  const inicio=html(HojaPostales,{})
  assert.match(inicio,/4 mascotas × 2 postales/)
  assert.match(inicio,/Elegir mascotas/)
  assert.doesNotMatch(inicio,/Consultando postales/)
  assert.match(html(HojaPostales,{abrir:true}),/Consultando postales/)
})

test('Una prueba en revisión solo se ofrece a quienes revisan. Se excluyen otras piezas y versiones ausentes',()=>{
  const revision={...b,estado:'REVISION'}
  const lista=[a,revision,{...c,pieza:'afiche'},{...d,version:null},{...e,estado:'GENERANDO'}]
  assert.deepEqual(disponibles(lista,false),[a])
  assert.deepEqual(disponibles(lista,true),[a,revision])
})

test('Cuatro mascotas ocupan ocho puestos en orden y al quitar una se libera una fila completa',()=>{
  const cuatro=[d,c,a,b].reduce((lista,p)=>elegir(lista,p,1),[])
  assert.equal(totalFilas(cuatro),4)
  assert.equal(elegir(cuatro,e,1),cuatro)
  assert.equal(elegir(cuatro,a,2),cuatro)
  const hoja=html(Frente,{seleccion:cuatro})
  assert.match(hoja,/4 de 4 filas · 8 postales/)
  assert.deepEqual(hoja.match(/Sol|Río|Cielo|Luz/g),['Sol','Sol','Río','Río','Cielo','Cielo','Luz','Luz'])
  const tres=elegir(cuatro,c,0)
  assert.equal(html(Frente,{seleccion:tres}).match(/Libre/g).length,2)
  assert.deepEqual(elegir(tres,e,1).map(p=>p.id),['d','a','b','e'])
})

test('Se limita la cantidad por pedido y no se ocupa otra fila duplicando la misma mascota',()=>{
  const lista=elegir(elegir([],a,1),b,1)
  assert.equal(elegir(lista,{...c,mascota:a.mascota},1),lista)
  assert.equal(elegir(lista,b,2),lista)
  assert.equal(elegir(lista,a,1.5),lista)
  const llena=elegir(lista,a,3)
  assert.equal(totalFilas(llena),4)
  assert.deepEqual(llena.map(p=>p.cantidad),[3,1])
  assert.equal(totalFilas(elegir(llena,a,1)),2)
})
