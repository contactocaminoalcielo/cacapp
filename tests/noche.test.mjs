import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {elegir,restantes,coordinar,lote,exclusivo} from '../orbit-backend/memorial/noche.mjs'

const hora=h=>Date.parse('2026-12-21T'+h+'-05:00')
const noche=hora('22:00:00')
const loteA=lote('luna'), loteB=lote('otra-luna')
const pedido=(tipo,lote=loteA,fecha=1)=>({tipo,lote,fecha})
test('Bogotá con servidor UTC, medianoche, apertura y cierre',()=>{
  assert.equal(restantes(hora('21:59:59')),0)
  assert.equal(restantes(noche),8*3600)
  assert.equal(restantes(hora('00:00:00')),6*3600)
  assert.equal(restantes(hora('05:59:59')),1)
  assert.equal(restantes(hora('06:00:00')),0)
  assert.equal(restantes(hora('12:00:00')),0)
})
test('prioriza la mascota, nunca mezcla homónimos y continúa los lotes parciales',()=>{
  const jobs=['MEMORIAL','SHORT','VIDEO'].flatMap(t=>[pedido(t,loteB,2),pedido(t)])
  let anterior
  for(const l of [loteA,loteB])for(const t of ['VIDEO','SHORT','MEMORIAL']){
    const p=elegir(jobs,anterior,noche)
    assert.equal(p.tipo,t)
    assert.equal(p.lote,l)
    jobs.splice(jobs.indexOf(p),1)
    anterior=l
  }
  assert.equal(elegir([pedido('VIDEO'),pedido('SHORT',loteB,3)],loteB,noche).tipo,'SHORT')
  assert.equal(elegir([pedido('MEMORIAL')],null,noche).tipo,'MEMORIAL')
  assert.equal(elegir([],null,noche),undefined)
})
test('no adelanta el short de un lote si el video ya no cabe',()=>{
  const q=[pedido('VIDEO'),pedido('SHORT'),pedido('MEMORIAL',loteB,2)]
  assert.equal(elegir(q,null,hora('05:16:00')).lote,loteB)
  assert.equal(elegir(q,null,hora('05:48:00')),undefined)
  assert.equal(elegir(q,null,hora('13:00:00')),undefined)
  assert.equal(elegir(q,null,noche).tipo,'VIDEO')
})
test('permisos breves, un solo motor, sin informes desactualizados ni renders simultáneos',
  {skip:process.platform!=='linux'},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'turnos-'))
    t.after(()=>rm(dir,{recursive:true,force:true}))
    for(const k of ['VIDEO','SHORT'])await mkdir(join(dir,k))
    const send=(k,jobs,at=noche)=>writeFile(join(dir,k,'lista.json'),JSON.stringify({jobs,at}))
    const actual=async()=>JSON.parse(await readFile(join(dir,'turno.json')))
    const v={...pedido('VIDEO'),id:'a'.repeat(36)},s={...pedido('SHORT'),id:'b'.repeat(64)}
    let hechos=0
    const args={dir,avisos:dir,ahora:()=>noche,log:()=>{},memoriales:async()=>[pedido('MEMORIAL')],
      ejecutar:async()=>{hechos++;assert.equal(await exclusivo(dir,()=>true),undefined);return true}}
    await send('VIDEO',[v])
    assert.equal(await coordinar(args),undefined)
    await send('SHORT',[s],noche-100000)
    assert.equal(await coordinar(args),undefined)
    await send('SHORT',[s])
    assert.equal(await coordinar({...args,ahora:()=>hora('14:00:00')}),undefined)
    assert.equal(await coordinar(args),'VIDEO')
    assert.equal((await actual()).hasta,noche+30000)
    await send('VIDEO',[])
    assert.equal(await coordinar(args),'SHORT')
    assert.equal((await actual()).id,s.id)
    assert.equal(hechos,0)
    await send('SHORT',[])
    assert.equal(await coordinar(args),'MEMORIAL')
    assert.equal(hechos,1)
    const photobook={...pedido('PHOTOBOOK'),id:'privado'}
    assert.equal(await coordinar({...args,memoriales:async()=>[photobook]}),'PHOTOBOOK')
    assert.equal((await actual()).id,undefined)
    assert.equal(hechos,2)
  })

test('el photobook se agrupa con la mascota y requiere diez minutos libres',()=>{
  const p=pedido('PHOTOBOOK')
  assert.equal(elegir([p],null,hora('21:59:59')),undefined)
  assert.equal(elegir([p],null,noche),p)
  assert.equal(elegir([p],null,hora('05:50:00')),p)
  assert.equal(elegir([p],null,hora('05:50:01')),undefined)
  assert.equal(elegir([p,pedido('MEMORIAL')],null,noche).tipo,'MEMORIAL')
  assert.equal(elegir([p,pedido('VIDEO',loteB,0)],loteA,noche),p)
})
