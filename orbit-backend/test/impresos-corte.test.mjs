import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluarCorte } from '../src/impresos/corte.js'

const vertical={w:1200,h:1600}, horizontal={w:1200,h:900}
function retrato(rasgos,fin,tocaBorde=true,detalle=90) {
  const [[ax,ay],[bx,by]]=rasgos
  return {detalle,cabeza:{x:(ax+bx)/2,y:(ay+by)/2,rasgos,fin,tocaBorde}}
}
const perfil={x0:.40333,y0:0,x1:1,y1:1,detalle:32.96,cabeza:null}
const foco={x:.8125,y:.45139}
const sustituta=retrato([[.66255,.36427],[.54004,.38579],[.63385,.42469]],.49125,false,259.75)

test('De seis originales solo cambia el perfil cortado y acepta el retrato completo de la postal',()=>{
  const primerPlano={x0:0,y0:0,x1:.70667,y1:.89789,detalle:1014.74,cabeza:null}
  const detalle={x:.401,y:.3264}
  const originales=[
    [retrato([[.61154,.19522],[.3765,.19753],[.49145,.30915]],.433125),null,vertical],
    [primerPlano,detalle,{w:1200,h:901}],
    [perfil,foco,horizontal],
    [retrato([[.52506,.2958],[.34385,.32262],[.44876,.39237]],.489375,false),null,vertical],
    [retrato([[.38332,.35686],[.30544,.35816],[.34341,.43214]],.50555),null,horizontal],
    [retrato([[.26232,.25007],[.11993,.24081],[.15813,.29175]],.42555),null,horizontal],
  ]
  const alternativas=[[primerPlano,detalle,horizontal],[sustituta,null,vertical]]
  for (const reflejar of [false,true]) {
    const medir=([s,f,d])=>{
      if (!reflejar) return evaluarCorte(s,f,d)
      if (!s.cabeza) return evaluarCorte({...s,x0:1-s.x1,x1:1-s.x0},{...f,x:1-f.x},d)
      const {rasgos,fin,tocaBorde}=s.cabeza
      return evaluarCorte(retrato(rasgos.map(([x,y])=>[1-x,y]),fin,tocaBorde,s.detalle),f,d)
    }
    const cortes=originales.map(medir)
    assert.deepEqual(cortes.map(e=>e.cortada),[false,false,true,false,false,false])
    assert.match(cortes[2].motivo,reflejar ? /izquierdo/ : /derecho/)
    assert.deepEqual(alternativas.map(medir).map(e=>e.apta),[false,true])
  }
})

test('El perfil requiere que el detalle de la parte alta coincida con el extremo del sujeto',()=>{
  for (const [s,f] of [
    [null,foco],[perfil,null],[perfil,{x:.3,y:.4}],[perfil,{x:.8,y:.84}],
    [{...perfil,x0:0},foco],[{...perfil,x1:.91},foco],[{...perfil,y0:.2},foco],
    [{...perfil,detalle:0},foco],[{...perfil,cabeza:{rasgos:[]}},foco],
  ]) {
    const e=evaluarCorte(s,f)
    assert.ok(!e.cortada && !e.apta)
  }
})

test('Evalúa ojos y hocico contra el archivo, usando la proporción tras aplicar EXIF',()=>{
  const ojo=retrato([[.01,.25],[.22,.25],[.11,.42]],.56)
  const hocico=retrato([[.77,.25],[.97,.25],[.977,.42]],.56)
  const menton=retrato([[.41,.78],[.59,.78],[.5,.96]],1)
  for (const [s,motivo] of [[ojo,/ojo/],[hocico,/hocico/],[menton,/hocico/]]) {
    const e=evaluarCorte(s,null,horizontal)
    assert.ok(e.cortada && !e.apta && e.calidad===0)
    assert.match(e.motivo,motivo)
  }
  // En vertical deja más espacio real bajo la nariz para la misma fracción.
  assert.equal(evaluarCorte(menton,null,vertical).cortada,false)
})

test('Un borde dudoso, poco detalle o datos incompletos impiden usar la toma como sustituta',()=>{
  const c=sustituta.cabeza
  for (const s of [{...sustituta,detalle:8},{cabeza:c},...[
    {tocaBorde:true},{rasgos:new Array(3)},{rasgos:[[NaN,.2],[.8,.2],[.5,.4]]},
    {fin:.3},{x:.87},{rasgos:[[.5,.3],[.5,.3],[.5,.4]]},
  ].map(cambio=>({...sustituta,cabeza:{...c,...cambio}}))]) {
    const e=evaluarCorte(s)
    assert.ok(!e.cortada && !e.apta && e.calidad===0)
  }
  const otra=evaluarCorte({...sustituta,detalle:45})
  const mejor=evaluarCorte(sustituta)
  assert.ok(otra.apta && mejor.apta && 0<otra.calidad && otra.calidad<mejor.calidad && mejor.calidad<=1)
})
