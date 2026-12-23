import test from 'node:test'
import assert from 'node:assert/strict'
import { prepararInforme } from '../src/pages/studio/informeNocturno.mjs'

const fechas = {desde:'2026-12-23T03:00:00Z', hasta:'2026-12-23T11:00:00Z'}
function pieza(clave, revision=0, aprobados=0, errores=0, bloqueados=0) {
  return {clave, revision, aprobados, errores, bloqueados, generados:revision+aprobados}
}
const leer = (...piezas) => prepararInforme({...fechas,piezas})

test('Clara distingue los productos, los diseños y las incidencias al cierre',()=>{
  const informe = leer(pieza('memopet',2,3),pieza('altar',1),pieza('photobook',0,0,1))
  assert.match(informe.texto,/un altar de vida y 5 Memopets/)
  assert.match(informe.texto,/3 para revisión/)
  assert.match(informe.texto,/no pudimos completar un photobook/)
  assert.equal(informe.piezas.length,3)
})

test('La falta de información no equivale a un turno sin actividad',()=>{
  assert.equal(leer(),null)
  assert.equal(leer({...pieza('altar'),generados:4}),null)
  const parcial = leer(pieza('memopet',0,0,0,1))
  assert.match(parcial.texto,/parte del turno/)
  assert.match(parcial.texto,/bloqueado un Memopet/)
  assert.equal(parcial.piezas[0].datos,null)
  const vacio = leer(pieza('memopet'),pieza('altar'),pieza('photobook'))
  assert.match(vacio.texto,/No registramos actividad/)
  assert.equal(prepararInforme({desde:fechas.hasta,hasta:fechas.desde,piezas:vacio.piezas}),null)
})
