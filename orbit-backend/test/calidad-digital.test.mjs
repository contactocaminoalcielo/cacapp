import test from 'node:test'
import assert from 'node:assert/strict'
import {permisosYT,autorizaIG,marcarMemoriales} from '../src/ig-permisos.js'
import {revision,originalesValidos,motivos,huella} from '../calidad/reglas.mjs'
import {corteFamilia} from '../src/entrega-memorial.js'
import {hash} from '../src/cine-cola.js'

const desde='2026-12-18T12:00:00Z'
const db={query:async()=>({rows:[{id:'m',corto:'s',pelicula:'v',desde}]})}
const items=['m','s','v'].map(id=>({sr_id:id,recordatorio:{id}}))
const permiso={aceptada:true,politica_version:'1.3',youtube_oculto:true,piezas_youtube:['VIDEO','SHORT']}
test('Permisos independientes para cada canal. Sin retroactividad ni productos declinados',async()=>{
  const cfg={ig_configurado:true,ig_desde:desde}
  await marcarMemoriales(db,items,{created_at:'2026-12-17'},cfg)
  const yt=(a,omit=[])=>permisosYT({autorizacion:a},items,new Set(omit))
  assert.deepEqual(yt(permiso),[])
  await marcarMemoriales(db,items,{created_at:desde},cfg)
  assert.deepEqual(yt(permiso),['VIDEO_YOUTUBE','SHORT_YOUTUBE'])
  assert.deepEqual(yt(permiso,['v']),['SHORT_YOUTUBE'])
  assert.equal(autorizaIG({autorizacion:permiso},items,new Set()),false)
  for(const x of [{aceptada:false},{politica_version:'1.2'},{youtube_oculto:false},{piezas_youtube:[]}])
    assert.deepEqual(yt({...permiso,...x}),[])
})
const b=Buffer.from('foto'),digest=hash(b)
const d={tipo:'MEMORIAL',mascota:'Lúa',mascota_nombre:'Lúa',fecha:'2026-12-18',fecha_texto:'DICIEMBRE DE 2026',
  item:'r',servicio_id:'s',control_auto:{fuente:digest,item:'r',digest},especie:'Gato'}
const sel={item:'r',service:'s',name:'Lúa',ok:true}
const r={digest,state:'revisar',seconds:24}
test('Un cambio de foto, texto, especie o autorización invalida el control',()=>{
  assert.ok(originalesValidos([b],[digest]))
  assert.ok(!originalesValidos([b,b],[digest,digest]))
  assert.ok(!originalesValidos([Buffer.from('otra')],[digest]))
  assert.equal(revision(d,sel,r),null)
  assert.equal(revision({...d,fecha:'2026-11-18'},sel,r),motivos.datos)
  assert.equal(revision({...d,mascota:'Leo'},sel,r),motivos.datos)
  for(const x of [{permiso:'otro'},{especie:'Perro'},{item:'otro'}])assert.notEqual(huella(d,sel,r),huella({...d,...x},sel,r))
})
test('El agente puede aprobar un memorial privado sin atribuirlo a un empleado',()=>{
  const p={...d,id:'p',estado:'APROBADO',archivo_path:'p.mp4',aprobado_en:new Date(),generado_en:new Date(1)}
  assert.equal(corteFamilia(p),null)
  assert.ok(corteFamilia({...p,control_auto:{aprobado:true}}))
})
test('Short y película con advertencias o posibles datos personales pasan a revisión',()=>{
  assert.equal(revision({...d,tipo:'SHORT'},sel,r),null)
  assert.equal(revision({...d,tipo:'SHORT'},{...sel,qualities:['Teléfono 1234567']},r),motivos.datos)
  const cine={...d,tipo:'VIDEO'},job={service:'s',breed:null,hashes:[1,2,3,4,5].map(n=>hash(String(n)))}
  const presence=['title','quote','quote','end'].map((style,i)=>({style,scene:[1,4,8,9][i],area:250,match:.99}))
  const movie={...r,privateOnly:false,warnings:[],seconds:60,character:'felino',model:'Siamés',
    quality:{shots:9,presence,sources:hash(job.hashes.join('|')),video:digest,samples:120,rmsDb:-20,maxDifference:3}}
  assert.equal(revision(cine,sel,movie,job),null)
  assert.ok(revision(cine,sel,{...movie,character:'paisaje'},job))
  assert.match(revision(cine,sel,{...movie,personas:true},job),/persona en/)
  assert.equal(revision({...cine,personas:true},sel,{...movie,personas:true},job),null)
  assert.ok(revision(cine,sel,{...movie,model:null},job))
  assert.ok(revision(cine,sel,{...movie,quality:{...movie.quality,presence:[]}},job))
  for(const change of [{privateOnly:true},{seconds:45},{warnings:['persona']},{quality:null}])
    assert.ok(revision(cine,sel,{...movie,...change},job))
  assert.ok(revision(cine,sel,movie,{...job,upload:{}}))
})
