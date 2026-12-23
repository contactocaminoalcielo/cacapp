import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {supervisor,vencimiento,canales} from '../orbit-backend/src/supervisor-digital.js'
import {estadoCanal,totalTurno,reintento,proximaLectura} from '../src/pages/supervisorDigital.mjs'
import {google,redirect} from '../orbit-backend/src/cine-google.js'
import {resumen} from '../orbit-backend/calidad/balance.mjs'
import {buildBoard,selectBoard} from '../src/pages/controlEstados.mjs'

const t=h=>Date.parse('2026-12-22T'+h+':00-05:00')
test('ventanas de Bogotá, una prueba simultánea y caducidad visible',async()=>{
  assert.equal(vencimiento(t('19:01'),true),t('21:00'))
  assert.equal(vencimiento(t('21:00'),true),t('21:45'))
  assert.equal(vencimiento(t('21:42'),false),t('21:45'))
  assert.equal(vencimiento(t('21:45'),false),t('22:00'))
  const reportes=[]
  const db={query:async(_,args)=>reportes.push(args)}
  let count=0
  const agent=supervisor(db,'YOUTUBE',async()=>{
    if(++count===1)throw Object.assign(Error('secreto'),{canal:'AUTORIZAR'})
    return 'OK'
  })
  await Promise.all([agent(t('20:50')),agent(t('20:50'))])
  await agent(t('20:51'))
  assert.equal(count,1)
  const r=await agent(t('21:00'))
  assert.equal(count,2)
  assert.equal(reportes[0][1].codigo,'AUTORIZAR')
  assert.ok(!JSON.stringify(reportes).includes('secreto'))
  assert.equal(estadoCanal(r,t('21:02')).ok,true)
  assert.equal(estadoCanal(r,t('22:00')).ok,false)
  assert.equal(estadoCanal(null,t('22:00')).ok,false)
  const datos=await canales({query:async()=>({rows:[{clave:'YOUTUBE',valor:{...r,extra:'secreto'}}]})})
  assert.deepEqual(datos.YOUTUBE,r)
})
test('reintentar solo una generación fallida, sin tocar cargas ni entregas',()=>{
  const row={tipo:'VIDEO',servicio:'A',proceso:true,fotos:'2026-12-22',estado:null}
  const job={service:'A',id:'b'.repeat(64),cut:'c',state:'error'}
  const retry=reintento(row,job)
  assert.equal(retry.body.cut,job.cut)
  for(const attrs of [{enviado:true},{duplicado:true},{proceso:false},{estado:'PUBLICANDO'},{calidad:'VERIFICAR'},{calidad:'SUBIENDO'},{enlace:'cargado'},{estado:'PUBLICADO'}])
    assert.equal(reintento({...row,...attrs},job),null)
  for(const attrs of [{id:'../'},{service:'B'},{state:'revisar'},{digest:'otro'}])
    assert.equal(reintento(row,{...job,...attrs}),null)
  assert.equal(reintento({...row,tipo:'MEMORIAL',estado:'ERROR'}).path,'generar')
  assert.ok(reintento({...row,tipo:'SHORT'},job).path.startsWith('shorts/'))
})
test('cierre anterior durante la noche y errores activos de días anteriores',()=>{
  const fin=Date.parse('2026-12-23T06:00:00-05:00')
  const items=['a','b'].map(servicio=>({tipo:'VIDEO',servicio,estado:null,proceso:true,fotos:'2026-12-21'}))
  const jobs=items.map(({servicio},i)=>({service:servicio,state:'error',error:'Sin personaje 3D fiable.',at:(fin-(1+i*24)*3600000)/1000}))
  const board=buildBoard({now:fin+17*3600000,items,VIDEO:jobs})
  const pick=scope=>selectBoard(board,{scope,state:'error',query:'',cierre:{fin,filtro:'error'}}).pets
  assert.equal(pick('cierre').length,1)
  assert.equal(pick('pendientes').length,2)
  assert.match(board.rows[0].note,/3D/)
  assert.deepEqual(totalTurno({fin,grupos:{VIDEO:{fallidos:2},SHORT:{generados:1,privados:1},MEMORIAL:{generados:8,automaticos:5,privados:1,revision:2}}}),{generados:9,intentos:11,fallos:2,privados:2,revision:2,publicados:5})
  assert.equal(totalTurno(null),null)
})
test('renovación sin archivo, sin exponer secretos ni guardar otro canal',async ctx=>{
  const dir=await mkdtemp(join(tmpdir(),'orbit-canal-'))
  ctx.after(()=>rm(dir,{recursive:true,force:true}))
  const yt=google(dir,randomBytes(32))
  let canal='canalA',vencido=false
  ctx.mock.method(globalThis,'fetch',async(url,opt)=>{
    if(url.includes('oauth2.googleapis.com'))return vencido?Response.json({error:'invalid_grant'},{status:400}):Response.json({access_token:'token',refresh_token:'renovacion',scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'})
    assert.equal(opt.headers.Authorization,'Bearer token')
    assert.ok(url.includes('/channels?'))
    return Response.json({items:[{id:canal,snippet:{title:'Canal'}}]})
  })
  const web={client_id:'demo.apps.googleusercontent.com',client_secret:'no-exponer',redirect_uris:[redirect]}
  const finish=url=>yt.finish({state:new URL(url).searchParams.get('state'),code:'ok'})
  await finish(yt.begin({web},'admin'))
  const original=await readFile(join(dir,'google.bin'))
  const url=await yt.reconnect('admin')
  assert.ok(!url.includes('no-exponer')&&!url.includes('renovacion'))
  canal='canalB'
  await assert.rejects(finish(url),/originalmente/)
  assert.deepEqual(await readFile(join(dir,'google.bin')),original)
  canal='canalA'
  await assert.rejects(finish(url),/vencida/)
  vencido=true
  await assert.rejects(yt.authorize(canal),e=>e.canal==='AUTORIZAR')
  vencido=false
  await finish(await yt.reconnect('admin'))
  await yt.authorize(canal)
})

test('un pedido con fotos que nunca arrancó sigue visible aunque no haya errores',()=>{
  const fin=Date.parse('2026-12-23T06:00:00-05:00'),inicio=fin-28800000
  const before=new Date(inicio-1000).toISOString()
  const items=[{}, {enviado:true},{proceso:false},{vigente:false},{fotos:null},{fotos:new Date(inicio+1).toISOString()},
    {estado:'PUBLICADO'}, {calidad:'VERIFICAR'}, {tipo:'MEMORIAL'}, {}, {}].map((row,i)=>({
      tipo:'VIDEO',servicio:String(i),proceso:true,fotos:before,...row}))
  const VIDEO=[{service:'9',state:'revisar',digest:'hecho',at:fin/1000-120},{service:'10',state:'error',at:fin/1000-150}]
  const reporte=resumen({inicio,fin},items,new Map(VIDEO.map(j=>['VIDEO/'+j.service,j])),[])
  assert.equal(reporte.sinCorte,3)
  assert.equal(reporte.grupos.VIDEO.fallidos,1)
  const lista=(now,jobs)=>selectBoard(buildBoard({items,now,VIDEO:jobs,SHORT:[]}),{scope:'faltantes',query:''}).pets.map(p=>p.id).sort()
  assert.deepEqual(lista(fin+1,VIDEO),['0','10','8'])
  assert.deepEqual(lista(fin+17*3600000,VIDEO),['0','10','8'])
  assert.deepEqual(lista(fin+1,null),['8'])
  const separadas=buildBoard({items:items.map(x=>({...x,nuevo:x.tipo==='VIDEO'})),now:fin+1,VIDEO,SHORT:[]})
  assert.deepEqual(selectBoard(separadas,{scope:'anteriores',query:''}).pets.map(p=>p.id),['8'])
  assert.equal(selectBoard(separadas,{scope:'nuevos',query:''}).pets.length,2)
})

test('consulta rápida solo durante la reconexión de YouTube y vuelve al intervalo normal',()=>{
  const now=t('10:00')
  const sample=(codigo,hasta=now+900000)=>({now,canales:{YOUTUBE:{codigo,hasta}}})
  assert.equal(proximaLectura(sample('AUTORIZAR')),15000)
  assert.equal(proximaLectura(sample('AUTORIZAR',now-1)),90000)
  assert.equal(proximaLectura(sample('OK')),90000)
  assert.equal(proximaLectura(null),90000)
})
