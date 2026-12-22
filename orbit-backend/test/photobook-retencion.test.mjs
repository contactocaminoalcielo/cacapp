import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,rm,mkdir,readFile,writeFile,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PDFDocument} from 'pdf-lib'
import {plan, archivosFoto, procesar} from '../scripts/photobook/retencion.mjs'

async function caso(t) {
  const raiz=await mkdtemp(join(tmpdir(),'retencion-photobook-'))
  t.after(()=>rm(raiz,{recursive:true,force:true}))
  const id=n=>'00000000-0000-4000-8000-00000000000'+n
  const x={id:id(1),sr:id(2),servicio:id(3),entrega:'2026-01-01',eleccion:'2026-01-01T02:03:04',dias:0,
    mascota:'Prueba',estado:'ENTREGADO',item:'ENTREGADO',trabajo:'LISTO',elegida:'B',hoy:'2026-01-01',
    vence:'2027-01-01',hasta:'2026-01-03',resultado:{versiones:{B:{},C:{},H3:{}},fotos:29,guias_corte:3}}
  const base=(process.env.STORAGE_PUBLIC_BASE||'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
  x.urls=Array.from({length:29},(_,i)=>base+'/object/public/fotos-clientes/'+x.servicio+'/'+x.sr+'/'+i+'.jpg')
  x.principal=x.urls[0]
  x.resultado.fuente=createHash('sha256').update(JSON.stringify([x.sr,x.mascota,x.urls])).digest('hex')
  const dir=join(raiz,x.id)
  await mkdir(dir)
  const doc=await PDFDocument.create()
  doc.addPage([906.75,1275.75]);doc.addPage([906.75,1275.75])
  const buf=Buffer.from(await doc.save())
  for (const v of ['B','C','H3']) {
    for (const f of ['-pliego.pdf','-libro.pdf','-lamina.jpg']) await writeFile(join(dir,v+f),buf)
  }
  await writeFile(join(dir,'conservar.txt'),'intacto')
  const s3=new Map(), fotos=[]
  const opts={raiz,compartidas:async()=>false,remoto:async(op,k,v)=>{
    if(op==='guardar')s3.set(k,v)
    if(op==='leer')return s3.get(k)??null
    if(op==='foto')fotos.push(k)
    if(op==='vencer')s3.delete(k)
    return true
  },guardar:async(r,limpiar)=>{if(limpiar){x.urls=[];x.principal=null}}}
  return {x,opts,dir,s3,fotos,buf}
}

test('Se conservan los trabajos activos, incompletos y sin entrega o elección confirmadas',async t=>{
  const {x,dir,s3,opts}=await caso(t)
  for (const cambio of [{estado:'EN_PRODUCCION'},{estado:'CANCELADO'},{item:'PENDIENTE'},{entrega:null},
    {elegida:null},{eleccion:null},{activo:true},{origen:'REMOVIDO'},{trabajo:'ERROR'},{dias:-1}]) {
    assert.deepEqual(plan({...x,...cambio}),[])
    assert.equal(await procesar({...x,...cambio},opts),0)
  }
  assert.equal(s3.size,0)
  assert.equal((await readdir(dir)).length,10)
})

test('Respaldo íntegro, retirada de descartes, originales exclusivos y recuperación temporal',async t=>{
  const {x,dir,opts,s3,fotos,buf}=await caso(t)
  assert.deepEqual(plan(x),['respaldar'])
  await procesar(x,opts)
  assert.equal(s3.size,1)
  x.dias=14
  assert.deepEqual(plan(x),[])
  x.dias=15
  await procesar(x,opts)
  assert.deepEqual((await readdir(dir)).sort(),['B-lamina.jpg','B-pliego.pdf','conservar.txt'])
  assert.equal(fotos.length,0)
  assert.deepEqual(Object.keys(x.resultado.versiones),['B'])
  x.dias=89
  assert.deepEqual(plan(x),[])
  x.dias=90
  assert.equal(archivosFoto(x).length,29)
  await procesar(x,opts)
  assert.equal(fotos.length,29)
  assert.equal(new Set(fotos).size,29)
  assert.deepEqual(plan(x),[])
  assert.equal(s3.size,1)
  await procesar(x,{...opts,recuperar:true})
  assert.deepEqual(await readFile(join(dir,'B-pliego.pdf')),buf)
  x.hoy='2026-05-01'
  await procesar(x,opts)
  assert.deepEqual(plan(x),[])
  x.dias=365;x.vencido=true
  await procesar(x,opts)
  assert.equal(s3.size,0)
  assert.deepEqual(await readdir(dir),['conservar.txt'])
  assert.equal(fotos.length,29)
  assert.ok(x.resultado.retencion.historial.H3)
})

test('Una copia dañada, cambio de fotos o elección nueva detiene el borrado',async t=>{
  const {x,opts,s3,dir,fotos}=await caso(t)
  await procesar(x,opts)
  x.dias=90
  assert.deepEqual(plan({...x,elegida:'H3'}),['revisar'])
  assert.deepEqual(plan({...x,urls:[...x.urls].reverse()}),['revisar'])
  assert.equal(archivosFoto({...x,servicio:x.sr}).length,0)
  s3.set([...s3.keys()][0],'copia_invalida')
  await assert.rejects(()=>procesar(x,opts),/respaldo_diferente/)
  assert.equal((await readdir(dir)).length,10)
  assert.equal(fotos.length,0)
})

test('Una referencia en otra pieza protege los originales y sus enlaces',async t=>{
  const {x,opts,fotos}=await caso(t)
  await procesar(x,opts)
  x.dias=91
  await procesar(x,{...opts,compartidas:async()=>true})
  assert.equal(fotos.length,0)
  assert.equal(x.urls.length,29)
  assert.equal(x.resultado.retencion.originales,'protegidas')
})
