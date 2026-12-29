import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

// Renderizar la prueba y el editor reales sin iniciar una sesión.
const editor = new URL('../src/pages/studio/Impresos.jsx', import.meta.url)
const solicitud = new URL('./SolicitudPrueba.jsx', editor)
const vista = await transformWithOxc(await readFile(solicitud,'utf8'),'SolicitudPrueba.jsx')
const { code } = await transformWithOxc(await readFile(editor,'utf8'),'Impresos.jsx')
const plantillas = await readFile(new URL('../orbit-backend/pdf/impresos/plantillas.json', import.meta.url),'utf8')
const sustitutos = new Map([
  ['@/lib/supabase', 'export const db = {}'],
  ['@/lib/orbitApi', 'export const orbitApi = null, orbitApiBlob = null'],
  ['@/lib/constants', "export const FECHA_CORTE = '2026-01-01'"],
  ['lucide-react', 'export const Images=()=>null, Palette=Images, LayoutTemplate=Images, Feather=Images, ShieldCheck=Images, Printer=Images, CheckCircle2=Images, Download=Images, RefreshCw=Images, RotateCcw=Images, SlidersHorizontal=Images'],
  ['@/components/ui/dialog', 'export const Modal = p=>p.children'],
  ['@/components/ui/button', 'export const Button = p=>p.children'],
  ['../../../orbit-backend/pdf/impresos/plantillas.json','export const {afiche,postales}='+plantillas],
])
const modulos = registerHooks({
  resolve(id, contexto, siguiente) {
    if (id === './SolicitudPrueba') return { shortCircuit:true, url:solicitud.href }
    if (id==='@/lib/studio') return { shortCircuit:true, url:new URL('../src/lib/studio.js',import.meta.url).href }
    if (sustitutos.has(id)) return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(sustitutos.get(id)) }
    return siguiente(id, contexto)
  },
  load(url,contexto,siguiente) {
    if (url === solicitud.href) return { shortCircuit:true, format:'module', source:vista.code }
    if (url===editor.href) return { shortCircuit:true, format:'module', source:code+'\nexport { Editor, elegirOrigen, AccesoPrueba }' }
    return siguiente(url,contexto)
  },
})
const { PIEZAS, armarPiezas, piezaDeFila } = await import('../src/lib/studio.js')
const { RevisarImpreso, Editor, elegirOrigen, AccesoPrueba } = await import(editor.href)
modulos.deregister()

const urls = ['centro.jpg','lateral.jpg','cortada.jpg','cuatro.jpg','cinco.jpg','seis.jpg']
const afiche = {
  pieza:'afiche', nombre:'Mono', cantidad:1, estado:'REVISION', recibidas:6,
  informe:[{clave:'curador',activo:true,revisionEncuadre:4}],
  encuadres:[2,0,1,3,4,5].map(indice=>({
    indice, avisos:[], ppp:300, x:50, y:50, zoom:1,
    sustitucion:indice===2 ? {pieza:'postales',indice:1,motivo:'falta parte del hocico'} : undefined,
  })),
}
const revisar = pieza => renderToStaticMarkup(createElement(RevisarImpreso,{pieza,fila:{imagenes_cliente_urls:urls}}))

test('La prueba identifica el marco, la procedencia y el motivo del reemplazo sin exponer enlaces',()=>{
  const html = revisar(afiche)
  assert.match(html,/Revisa los reemplazos automáticos/)
  assert.match(html,/Centro · Foto 2 de las postales · 300 ppp/)
  assert.match(html,/Reemplazo automático de la foto 3/)
  assert.match(html,/Falta parte del hocico\./)
  assert.doesNotMatch(html,/\.jpg|Reencuadrar con los agentes/)
  const aprobado = revisar({...afiche,estado:'APROBADO'})
  assert.match(aprobado,/Foto 2 de las postales/)
  assert.doesNotMatch(aprobado,/Revisa los reemplazos|Aprobar para imprimir/)
})

test('La prueba mantiene el aviso de recorte si no existe una toma apta',()=>{
  const pieza={...afiche,encuadres:afiche.encuadres.map(e=>e.indice===2 ?
    {...e,sustitucion:undefined,revisar:true,avisos:['No encontré otra toma adecuada de esta mascota.']} : e)}
  const html=revisar(pieza)
  assert.match(html,/Centro · Foto 3 · 300 ppp/)
  assert.match(html,/No encontré otra toma adecuada/)
  assert.doesNotMatch(html,/Reemplazo automático|Revisa los reemplazos/)
})

test('El editor no muestra la foto descartada mientras solicita la elegida y permite restaurarla',()=>{
  const editar = pieza => renderToStaticMarkup(createElement(Editor,{pieza,urls}))
  const html = editar(afiche)
  assert.match(html,/Cargando la foto de reemplazo/)
  assert.match(html,/Usar la foto original 3/)
  assert.match(html,/Centro · Foto 2 de las postales/)
  assert.doesNotMatch(html,/cortada.jpg/)
  const restaurada = editar({...afiche,ajustes:{fotos:[{indice:2,original:true}]}})
  assert.match(restaurada,/src="cortada.jpg"/)
  assert.doesNotMatch(restaurada,/Cargando la foto de reemplazo/)
})

test('Restaurar una foto movida o repetida afecta solo a su índice y se puede deshacer antes de guardar',()=>{
  const fotos=[{indice:1},{indice:2,zoom:1.1},{indice:2,zoom:2},{indice:0}]
  const originales=elegirOrigen(fotos,new Set([2]))
  assert.deepEqual(originales,[{indice:1},{indice:2,zoom:1.1,original:true},{indice:2,zoom:2,original:true},{indice:0}])
  assert.deepEqual(elegirOrigen(originales,new Set()),fotos)
})

test('Una foto adicional usada como reemplazo no aparece duplicada entre las fotos disponibles',()=>{
  const pieza={...afiche, encuadres:afiche.encuadres.map(e=>e.indice===2 ?
    {...e,sustitucion:{pieza:'afiche',indice:6,mismoPedido:true}} : e)}
  const editar = ajustes=>renderToStaticMarkup(createElement(Editor,{pieza:{...pieza,ajustes},urls:[...urls,'siete.jpg']}))
  const html=editar()
  assert.match(html,/Foto 7 del afiche/)
  assert.doesNotMatch(html,/Fotos sin usar|value="foto-6"/)
  const restaurada=editar({fotos:[{indice:2,original:true}]})
  assert.match(restaurada,/Fotos sin usar/)
  assert.match(restaurada,/value="foto-6"/)
})

test('Producción enlaza la prueba correcta solo para quien gestiona Studio y conserva su pestaña',()=>{
  const enlace=(dato,puedeRevisar=true)=>renderToStaticMarkup(createElement(AccesoPrueba,{id:'pedido',dato,puedeRevisar}))
  for (const pieza of ['postales','afiche','pin']) {
    const dato={id:'pedido',pieza,estado:'REVISION'}
    const html=enlace(dato)
    const href=html.match(/href="([^"]+)"/)[1].replaceAll('&amp;','&')
    const url=new URL(href,'https://orbit.orbitacac.com/#/produccion')
    // HashRouter lee la ruta de la aplicación y sus parámetros desde el fragmento.
    const [ruta,consulta]=url.hash.slice(1).split('?')
    assert.equal(ruta,'/studio')
    assert.deepEqual(Object.fromEntries(new URLSearchParams(consulta)),{v:'cola',pieza,pedido:'pedido',revisar:'1'})
    assert.match(html,/target="_blank"/)
    assert.match(html,/Abrir prueba en Studio/)
    assert.equal(enlace(dato,false),'')
    for (const variante of [{estado:'APROBADO'},{estado:'SIN_FOTO'},{id:'ajeno'},{pieza:'altar'}])
      assert.equal(enlace({...dato,...variante}),'')
  }
  assert.equal(enlace(null),'')
  for (const pieza of ['altar','memopet']) {
    const dato = {id:'pedido',estado:'PENDIENTE'}
    const abrir = (permisos = {}) => renderToStaticMarkup(createElement(AccesoPrueba, {id:dato.id,dato,pieza,puedeRevisar:true,...permisos}))
    assert.ok(abrir().includes('pieza='+pieza+'&amp;pedido=pedido&amp;revisar=1'))
    assert.match(abrir(), /Adelantar en Studio/)
    assert.equal(abrir({puedeRevisar:false}), '')
    assert.equal(abrir({id:'otro'}), '')
    assert.equal(abrir({dato:{...dato,estado:'SIN_FOTO'}}), '')
    assert.doesNotMatch(abrir({dato:{...dato,estado:'EN_COLA',urgente:true}}), /Adelantar/)
  }
})

test('Se puede repetir la prueba automática de ambos impresos hasta que se edite o se apruebe',()=>{
  for (const pieza of [afiche,{...afiche,pieza:'postales',fondo:'marmol',encuadres:afiche.encuadres.slice(0,2)}]) {
    assert.match(revisar(pieza),/Generar otra prueba con los agentes/)
    for (const cambio of [{ajustes:{fotos:[]}},{estado:'APROBADO'},{estado:'GENERANDO'},{estado:'EN_COLA'}])
      assert.doesNotMatch(revisar({...pieza,...cambio}),/Generar otra prueba con los agentes|Reencuadrar con los agentes/)
  }
})

test('Las pruebas de versiones anteriores ofrecen actualizar el encuadre sin pisar ediciones ni aprobaciones',()=>{
  const anterior={...afiche,informe:[{clave:'curador',activo:true,revisionEncuadre:3}],
    encuadres:afiche.encuadres.map(({sustitucion,...e})=>e)}
  assert.match(revisar(anterior),/Reencuadrar con los agentes/)
  assert.doesNotMatch(revisar(anterior),/Reemplazo automático|Revisa los reemplazos/)
  assert.doesNotMatch(revisar({...anterior,ajustes:{fotos:[]}}),/Reencuadrar con los agentes/)
  assert.doesNotMatch(revisar({...anterior,estado:'APROBADO'}),/Reencuadrar con los agentes/)
})

test('El pin usa la foto elegida y permite mover el nombre y ajustar el encuadre',()=>{
  const pieza={...afiche,pieza:'pin',recibidas:1,encuadres:[{...afiche.encuadres[1],posicion:'derecha'}]}
  const html=renderToStaticMarkup(createElement(RevisarImpreso,{pieza,fila:{imagenes_cliente_urls:['una.jpg','una.jpg']}}))
  assert.match(html,/Posición del nombre · <strong>Derecha/)
  assert.doesNotMatch(html,/afiche|postales|reemplazos|29,7/)
  const editor=renderToStaticMarkup(createElement(Editor,{pieza,urls:['una.jpg']}))
  assert.match(editor,/Foto elegida por la familia/)
  assert.match(editor,/Posición del nombre/)
  assert.match(editor,/izquierda.*derecha/)
  assert.doesNotMatch(editor,/Imagen de origen|Fondo del par|Intercambiar/)
})

test('Studio habilita los impresos por nombre interno o nombre de cliente', () => {
  for (const [clave, nombres] of [
    ['pin',['Pin Esperanza','Pines de la esperanza','PIN ESPERANZA - adicional']],
    ['postales', ['Postal', 'POSTALES PERSONALIZADAS', 'Par de postales (dorado)', 'Postal-promoción']],
    ['afiche', ['Afiche de Mono', 'AFICHES', 'Huella (afiche)', 'Dos afiches de regalo']],
  ]) {
    assert.equal(PIEZAS.find(p => p.clave===clave)?.etapa,'disponible')
    for (const nombre of nombres) {
      assert.equal(piezaDeFila({recordatorios:{nombre}}),clave)
      assert.equal(piezaDeFila({recordatorios:{nombre:'Recuerdo',nombre_cliente:nombre}}),clave)
    }
  }
})

test('Los fragmentos de palabra y otros recordatorios conservan su clasificación', () => {
  for (const nombre of ['Afichetera','Miniafiche','Postalero','Épostal','Postales2','postal_adicional','Aficheñito']) {
    assert.equal(piezaDeFila({recordatorios:{nombre}}),'otra')
  }
  assert.equal(piezaDeFila({recordatorios:{nombre:'Memopet',nombre_cliente:'Afiche'}}),'memopet')
  assert.equal(piezaDeFila({recordatorios:{nombre:'Portarretrato',nombre_cliente:'Cristal'}}),'portarretrato')
})

test('El catálogo calcula fotos y pendientes por pieza sin duplicar pedidos ni incluir productos sin imagen', () => {
  const catalogo = [
    {id:1,nombre:'Postales personalizadas',max_fotos:2,requiere_imagen:true},
    {id:2,nombre:'Recuerdo',nombre_cliente:'Afiche',max_fotos:6,requiere_imagen:true},
    {id:3,nombre:'Postal',nombre_cliente:'Postales',max_fotos:1,requiere_imagen:true},
    {id:4,nombre:'Afiche',max_fotos:12,requiere_imagen:true,solo_nombre:true},
    {id:5,nombre:'Postal',max_fotos:9,requiere_imagen:false},
  ]
  const cola = [
    {recordatorios:catalogo[0],imagenes_cliente_urls:['uno.jpg','dos.jpg']},
    {recordatorios:catalogo[1],imagenes_cliente_urls:['tres.jpg']},
    {recordatorios:catalogo[2]},
  ]
  const piezas = armarPiezas(catalogo,cola)
  for (const [clave,esperado] of [['postales',[2,2,1]],['afiche',[6,1,1]]]) {
    const p = piezas.find(p => p.clave===clave)
    assert.deepEqual([p.fotos,p.pendientes,p.conFotos],esperado)
  }
  assert.equal(piezas.reduce((total,p) => total+p.pendientes,0),cola.length)
})
