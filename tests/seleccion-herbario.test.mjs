import {test} from 'node:test'
import assert from 'node:assert/strict'
import {MARCO} from '../orbit-backend/memorial/encuadre.mjs'
import {evaluarFoto,seleccionarFoto} from '../orbit-backend/memorial/seleccion.mjs'
import {sesionRender} from '../orbit-backend/memorial/recuperacion.mjs'

const n=MARCO.ancho*MARCO.alto
function imagen(pixel){
  const b=Buffer.alloc(n*3)
  for(let i=0;i<n;i++)b[3*i]=b[3*i+1]=b[3*i+2]=pixel(i%MARCO.ancho,Math.floor(i/MARCO.ancho))
  return b
}
const plana=v=>Buffer.alloc(n*3,v)
const propuesta=salida=>({salida,informe:{version:1,aplicado:true,sombras:4,luces:0,nitidez:25}})

test('Compara el retrato automáticamente y solo registra los ajustes elegidos',()=>{
  for(const v of [45,210]){
    const original=plana(v)
    const {informe,salida}=seleccionarFoto(original)
    const [a,b]=informe.control.luz
    assert.equal(informe.control.decision,'ajuste')
    assert.equal(a,v)
    assert.equal(b,salida[0])
    assert.ok(v<100?b>a:b<a)
    assert.ok(original.equals(plana(v)))
  }
  const bordes=imagen(x=>Math.round(128+20*Math.cos(Math.PI*x/6)))
  const {informe}=seleccionarFoto(bordes)
  assert.ok(informe.aplicado && informe.nitidez>0)
  assert.ok(informe.control.detalle[1]>informe.control.detalle[0])
  for(const v of [0,128,255]){
    const original=plana(v)
    const r=seleccionarFoto(original)
    assert.equal(r.salida,original)
    assert.equal(r.informe.control.decision,'sin_cambio')
  }
})

test('Si el enfoque satura las luces, vuelve a probar solo la exposición desde el original',()=>{
  const original=imagen(x=>x%20===0?252:218)
  const {informe,salida}=seleccionarFoto(original)
  assert.equal(informe.control.descartado,'saturacion')
  assert.equal(informe.control.decision,'ajuste')
  assert.equal(informe.nitidez,0)
  assert.ok(informe.luces>0)
  assert.equal(informe.control.recorte,0)
  assert.ok(salida[3]<original[3])
  assert.equal(original[3],218)
})

test('Descarta el retoque si quema luces, añade grano, pierde detalle o no gana nada',()=>{
  const suave=imagen(x=>Math.round(80+20*Math.cos(Math.PI*x/6)))
  for(const [a,b,motivo] of [
    [plana(70),plana(255),'saturacion'],
    [plana(70),imagen((x,y)=>(x+y)%2?85:93),'grano'],
    [suave,plana(95),'perdida_detalle'],
    [plana(70),plana(69),'sin_ganancia']
  ]){
    const {salida,informe}=evaluarFoto(a,propuesta(b))
    assert.equal(informe.control.decision,motivo)
    assert.strictEqual(salida,a)
    assert.equal(informe.aplicado,false)
    assert.equal(informe.sombras+informe.luces+informe.nitidez,0)
  }
  assert.throws(()=>evaluarFoto(plana(30),propuesta(Buffer.alloc(2))),/Tamaño/)
  assert.throws(()=>evaluarFoto(plana(30),{salida:plana(50),informe:{aplicado:false}}),/reporte/)
})

const noche=Date.parse('2026-12-22T23:00:00-05:00')
const crear=(t=noche)=>sesionRender({ahora:()=>t,esperar:async()=>{}})
const fallo=props=>Object.assign(Error('dato privado'),props)
test('Recupera un fallo temporal dentro del mismo turno y nunca repite otra etapa',async()=>{
  for(const props of [{status:503},{code:'EAGAIN'},{cause:{code:'ECONNRESET'}},
    {cmd:'/privado',stderr:Buffer.from('Resource temporarily unavailable')}]){
    let n=0
    const s=crear()
    const resultado=await s.paso('la foto',async()=>{
      if(++n===1)throw fallo(props)
      return 'listo'
    })
    assert.equal(resultado,'listo')
    assert.equal(n,2)
    assert.equal(s.reintento,'la foto')
    await assert.rejects(s.paso('el montaje',async()=>{n++;throw fallo(props)}),/^Error: Falló el montaje\.$/)
    assert.equal(n,3)
  }
})
test('Un fallo persistente queda diagnosticado sin exponer el comando ni los datos',async()=>{
  let n=0
  await assert.rejects(crear().paso('la lectura',async()=>{
    n++
    throw fallo({cmd:'ruta de foto',stderr:'Interrupted system call'})
  }),/^Error: Falló la lectura tras un reintento automático\.$/)
  assert.equal(n,2)
})
test('No reintenta por datos inválidos, falta de recursos, horario ni demora excesiva',async()=>{
  for(const props of [{code:'ENOMEM'},{code:'ENOSPC'},{status:403},{status:404},
    {cmd:'ffmpeg',stderr:'invalid data'},{cmd:'ffmpeg',killed:true,code:'ETIMEDOUT'},{}]){
    let n=0
    await assert.rejects(crear().paso('la foto',async()=>{n++;throw fallo(props)}))
    assert.equal(n,1)
  }
  for(const fecha of ['2026-12-22T11:00:00-05:00','2026-12-22T05:56:00-05:00']){
    const s=crear(Date.parse(fecha))
    await assert.rejects(s.paso('la foto',async()=>{throw fallo({code:'EAGAIN'})}))
    assert.equal(s.reintento,null)
  }
  let t=noche,n=0
  const s=sesionRender({ahora:()=>t,esperar:async()=>{t+=1500}})
  await assert.rejects(s.paso('la foto',async()=>{t+=59000;n++;throw fallo({status:502})}))
  assert.equal(n,1)
})
