import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fotoUnica,fechaLarga} from './datos.mjs'
import {corte} from './cola.mjs'
test('Solo el mes y año de ingreso, incluidos los cambios de año',()=>{
  assert.equal(fechaLarga('2026-12-01'),'DICIEMBRE DE 2026')
  assert.equal(fechaLarga('31 · 12 · 2026'),'DICIEMBRE DE 2026')
  assert.equal(fechaLarga('2027-01-01'),'ENERO DE 2027')
  assert.equal(fechaLarga('2024-02-29'),'FEBRERO DE 2024')
  for (const vacio of [null,'','2025-02-29','2026-13-01'])assert.equal(fechaLarga(vacio),null)
})
test('Nunca usa una foto de otro producto, otras rutas ni selecciones ambiguas',()=>{
 const url='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/A/B/original.jpg'
 const foto={id:'B',imagen_cliente_url:url,imagenes_cliente_urls:[url]}
 assert.equal(fotoUnica([foto],'A').photo,url)
 assert.equal(fotoUnica([{...foto,imagen_cliente_url:null}],'A').photo,url)
 assert.equal(fotoUnica([foto],'X'),null)
 for(const rows of [[],[foto,foto],[{...foto,id:'X'}],[{...foto,imagenes_cliente_urls:[url+'2']}],[{id:'B',imagen_cliente_url:url+'/..'}]])assert.equal(fotoUnica(rows,'A'),null)
})
test('Sin corte explícito no arranca la cola',()=>{
 const herbario_desde='2026-12-17T22:00:00Z'
 assert.equal(corte({herbario_desde}),herbario_desde)
 for(const cfg of [{},{activo:false,herbario_desde},{herbario_desde:true},{herbario_desde:'ayer'}])assert.equal(corte(cfg),null)
})
