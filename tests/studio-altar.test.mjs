import { test } from 'node:test'
import assert from 'node:assert/strict'
import { elaborarAltar, fuenteAltar, reglasAltar, validarAltar } from '../orbit-backend/src/altar-agentes.js'
import { htmlAltar } from '../orbit-backend/src/pdf-plantillas/altar.js'
import { ajustesValidos, calcularEncuadre } from '../orbit-backend/src/altar-foto.js'

const base = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'') + '/object/public/fotos-clientes/'
const foto = base + 's1/i1/original.jpg'
const r = {servicio:'s1', id:'i1', fotos:[foto], nombre:'Luna', fecha:'2024-02-29', cantidad:1}
const medidas = {ancho:1200,alto:900,ppp:310,tamano:72,completa:false}
const deps = {
  descargar: async () => Buffer.from('ffd8ff','hex'),
  preparar: async imagen => ({imagen,original:imagen,brillo:100,mejorar:true}),
  detectar: async () => ({x0:.25,x1:.75,y0:.3,y1:.8,detalle:54,cabeza:{x:.5,y:.43,fin:.65,bordes:[[.42,.25,.59],[.25,.38,.75]]}}),
  imprimir: async () => ({pdf:Buffer.from('%PDF-1.4'),prueba:Buffer.from('jpg'),medidas}),
}
const libre = reglasAltar({general:{aprobacion_humana:false}})

test('Solo la foto del propio ítem o de su oferta aceptada', () => {
  for (const fotos of [[], [foto,foto+'2'], [base+'s1/otro/x.jpg'], [base+'s2/i1/x.jpg'],
    [foto+'?x'], [base+'s1/i1/../otro/x.jpg'], [base+'s1/i1/%2f.jpg'], ['https://otro.test/x.jpg']])
    assert.ok(validarAltar({...r,fotos}))
  assert.equal(validarAltar({...r,oferta:'o1',fotos:[base+'s1/oferta-o1/img.png']}),null)
  assert.equal(validarAltar({...r,fotos:[base+'s1/i1/mejora-83.webp']}),null)
})

test('Datos incompletos, imposibles o ambiguos no se imprimen', async () => {
  for (const v of [{fecha:null},{fecha:'2025-02-29'},{fecha:'2099-12-21'},{nombre:' '},{cantidad:0},{fotos:[]}]){
    const result = await elaborarAltar({...r,...v},libre)
    assert.equal(result.estado,'BLOQUEADO')
    assert.equal(result.pdf,undefined)
  }
})

test('Configuración compartida, aprobación humana y seis controles', async () => {
  const normal = await elaborarAltar(r,reglasAltar(),deps)
  assert.equal(normal.estado,'REVISION')
  assert.match(normal.informe.find(i => i.clave === 'director').texto, /^Jardín de azahar/)
  assert.deepEqual(normal.informe.map(i=>i.clave),['curador','director','maquetador','redactor','revisor','preprensa'])
  assert.equal((await elaborarAltar(r,libre,deps)).estado,'APROBADO')
  assert.equal(reglasAltar({general:{autopiloto:false}}).automatico,false)
  for (const cambios of [{activo:false},{instrucciones:'Verificar el nombre'}]) {
    const cfg = reglasAltar({general:{aprobacion_humana:false},equipo:{director:cambios}})
    assert.equal((await elaborarAltar(r,cfg,deps)).estado,'REVISION')
  }
})

test('IA caída, nitidez baja, resolución baja o foto completa exigen revisión', async () => {
  for (const detectar of [async()=>null,async()=>{throw Error('red')},async()=>({detalle:1})]) {
    assert.equal((await elaborarAltar(r,libre,{...deps,detectar})).estado,'REVISION')
  }
  for (const cambios of [{ppp:144},{completa:true},{tamano:35}]) {
    const imprimir = async()=>({...await deps.imprimir(),medidas:{...medidas,...cambios}})
    assert.equal((await elaborarAltar(r,libre,{...deps,imprimir})).estado,'REVISION')
  }
})

test('El arco respeta las puntas de las orejas sin tomar los hombros por la cabeza',async () => {
  const medida = {w:1254,h:1254,mw:374,mh:474}
  const sujeto = {...await deps.detectar(),x0:0,x1:1}
  const auto = calcularEncuadre(medida,'azahar',{sujeto})
  assert.equal(auto.completa,false)
  sujeto.cabeza.bordes[0]=[.1,.05,.9]
  assert.equal(calcularEncuadre(medida,'azahar',{sujeto}).completa,true)
  assert.equal(calcularEncuadre(medida,'azahar',{}).completa,true)
})

test('Sin rasgos fiables o con edición manual nunca se libera el PDF automáticamente', async () => {
  const ajustes = {modo:'manual',x:0,y:100,zoom:1.35,mejorar:false}
  assert.equal(ajustesValidos(ajustes),true)
  for (const c of [{x:-1},{y:101},{zoom:0},{modo:'override'},{x:null},{zoom:Infinity},{mejorar:'true'},{html:'<a>'}])
    assert.equal(ajustesValidos({...ajustes,...c}),false)
  assert.equal((await elaborarAltar({...r,ajustes},libre,deps)).estado,'REVISION')
  for(const cabeza of [null,{bordes:[[0,0,1]],tocaBorde:true}])
    assert.equal((await elaborarAltar(r,libre,{...deps,detectar:async()=>({...await deps.detectar(),cabeza})})).estado,'REVISION')
})

test('Versiones ligadas a datos, estilo y reglas, no al interruptor de la cola', () => {
  const hash = fuenteAltar(r,libre)
  for (const c of [{fotos:[]},{nombre:'Nala'},{fecha:'2024-01-11'},{cantidad:2},{mascota:'m2'}])
    assert.notEqual(fuenteAltar({...r,...c},libre),hash)
  for (const c of [{estilo:'jardin'},{humana:true}]) assert.notEqual(fuenteAltar(r,{...libre,...c}),hash)
  assert.equal(fuenteAltar(r,{...libre,automatico:false}),hash)
})

test('Jardín de azahar por defecto, con flores solo en el frente y respetando el estilo guardado', () => {
  assert.equal(reglasAltar().estilo,'azahar')
  assert.equal(reglasAltar(null,{estilo:'desconocido'}).estilo,'azahar')
  assert.equal(reglasAltar(null,{estilo:'herbario'}).estilo,'herbario')
  const html = htmlAltar({...r,cantidad:2,foto:''})
  assert.ok(html.includes('<body class="azahar">'))
  const [,frente,reverso] = html.split('<section>')
  assert.equal(frente.match(/class="flor /g).length,4)
  assert.ok(!reverso.includes('class="flor '))
})

test('A4, orden invertido para una copia, varias hojas y texto escapado', () => {
  for (const estilo of ['azahar','herbario','jardin','horizonte']) {
    const html = htmlAltar({...r,estilo,foto:'data:image/png;base64,AA',nombre:'Ámbar <sol>'})
    assert.equal(html.match(/<section>/g).length,2)
    assert.match(html,/Ámbar &lt;sol&gt;/)
    assert.match(html,/<div class="fecha">febrero de 2024<\/div>/)
    assert.doesNotMatch(html,/29 de febrero/)
    const anterior = htmlAltar({...r,estilo,fechaCompleta:true,foto:''})
    assert.match(anterior,/<div class="fecha">29 de febrero de 2024<\/div>/)
    assert.match(html,/top:24.597pt[\s\S]*top:198.261pt/)
    assert.equal(html.match(/class="base papel"/g).length,1)
  }
  const lote = htmlAltar({...r,cantidad:3,foto:''})
  assert.equal(lote.match(/<section>/g).length,4)
  assert.equal(lote.match(/class="nombre"/g).length,3)
})
