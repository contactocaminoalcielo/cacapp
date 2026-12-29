import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { PIN } from '../orbit-backend/src/impresos/pin.js'

const hojas = new Map()
for (const [nombre,internos] of [['HojaMemopets','agregarPedidos, distribuir, VistaA4, memopets'],['HojaPines','Selector, formato']]) {
  const url = new URL('../src/pages/studio/'+nombre+'.jsx',import.meta.url)
  const {code} = await transformWithOxc(await readFile(url,'utf8'),nombre+'.jsx')
  hojas.set(url.href,code+'\nexport { '+internos+' }')
}
const dobles = new Map([
  ['@/lib/orbitApi','export const orbitApiBlob=null'],
  ['@/components/ui/dialog','export const Modal=p=>p.children'],
  ['@/components/ui/button','export const Button=p=>p.children'],
])
const hooks = registerHooks({
  resolve(id,c,siguiente) {
    if (id==='./HojaMemopets') return {shortCircuit:true,url:new URL(id+'.jsx',c.parentURL).href}
    if (dobles.has(id)) return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(dobles.get(id))}
    return siguiente(id,c)
  },
  load(url,c,siguiente) {
    if (hojas.has(url)) return {shortCircuit:true,format:'module',source:hojas.get(url)}
    return siguiente(url,c)
  },
})
const {HojaPines,Selector,formato} = await import('../src/pages/studio/HojaPines.jsx')
const {agregarPedidos,distribuir,VistaA4,memopets} = await import('../src/pages/studio/HojaMemopets.jsx')
hooks.deregister()

const html = (componente,props)=>renderToStaticMarkup(createElement(componente,props))
const a = {id:'a',nombre:'Río',version:'v1',cantidad:2,estado:'APROBADO',contacto:'dato privado'}
const b = {...a,id:'b',nombre:'Luna',cantidad:1}

test('Las hojas de pines solo incluyen pedidos aprobados con versión',()=>{
  const pedidos = [a,b,{...a,id:'c',version:null},{...b,id:'d',estado:'GENERANDO'},
    {...b,id:'e',estado:'REVISION'}]
  assert.match(html(HojaPines,{pedidos}),/Elegir mascotas \(2\)/)
  assert.match(html(HojaPines,{pedidos:pedidos.slice(2)}),/Sin pedidos aprobados/)
  const modal = html(Selector,{pedidos:[a,b]})
  assert.match(modal,/Río/)
  assert.match(modal,/Luna/)
  assert.doesNotMatch(modal,/contacto|dato privado/i)
  assert.match(modal,/Generar y descargar PDF/)
  assert.equal(formato.miniatura(a),'/studio/impresos/a/prueba?version=v1')
})

test('Las copias respetan el orden, comparten una versión y pasan a la siguiente hoja sin repetir pedidos',()=>{
  const {porHoja} = PIN.hoja
  const primera = {...b,cantidad:porHoja-1}
  const items = agregarPedidos(agregarPedidos([],[primera]),[a,primera])
  assert.deepEqual(items,[{id:'b',version:'v1',copias:porHoja-1},{id:'a',version:'v1',copias:2}])
  const hoja = n=>distribuir([a,primera],items,n,porHoja)
  assert.equal(hoja(0).hojas,2)
  assert.deepEqual(hoja(0).actuales,[...Array(porHoja-1).fill(primera),a])
  assert.deepEqual(hoja(1).actuales,[a])
  for (const pedidos of [[primera],[primera,{...a,cantidad:1}],[primera,{...a,version:'v2'}]]) {
    const resultado = distribuir(pedidos,items,0,porHoja)
    assert.ok(resultado.cambio)
    assert.deepEqual(resultado.actuales,[])
  }
  const tope = agregarPedidos([],[{...a,cantidad:20},{...b,cantidad:20}])
  assert.deepEqual(agregarPedidos(tope,[{...a,id:'c'}]),tope)
})

test('El visor sigue la geometría de cada PDF. Solo MemoPet superpone el rótulo con contacto',()=>{
  const vista = formato=>html(VistaA4,{formato,piezas:[a,a,b],pagina:0})
  const pin = vista(formato)
  assert.ok(pin.includes('viewBox="0 0 '+PIN.hoja.ancho+' '+PIN.hoja.alto+'"'))
  assert.equal(pin.match(/<circle /g).length,9)
  assert.deepEqual(pin.match(/>\d+<\/text>/g),[4,5,6,7,8,9].map(n=>'>'+n+'</text>'))
  for (let n=0;n<9;n++) {
    const {x,y,ancho,alto} = PIN.hoja.puesto(n)
    assert.ok(pin.includes('<circle cx="'+(x+ancho/2)+'" cy="'+(y+alto/2)+'" r="'+PIN.radio+'"'))
  }
  assert.doesNotMatch(pin,/dato privado|Río/)
  const memo = vista(memopets)
  assert.equal(memo.match(/<rect /g).length,8)
  assert.equal(memo.match(/Río dato privado/g).length,2)
  assert.equal(memopets.miniatura(a),'/studio/memopets/a/miniatura?version=v1')
})
