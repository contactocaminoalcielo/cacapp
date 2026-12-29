import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { solicitudPrueba, tituloPrueba } from '../src/pages/studio/estadoPrueba.js'
import { getRoleConfig } from '../src/lib/roles.js'

// Renderiza la misma cola y sus diálogos sin iniciar sesión ni solicitar fotos.
const estudio = new URL('../src/pages/studio/', import.meta.url)
const archivos = new Map()
for (const nombre of ['Cola','Altar','Impresos','Memopet','SolicitudPrueba','Comparador','HojaPostales','HojaPines','ui']) {
  const url = new URL(nombre + '.jsx', estudio)
  const { code } = await transformWithOxc(await readFile(url, 'utf8'), nombre + '.jsx')
  const internos = { Cola:'Diseno', Memopet:'Prueba' }
  archivos.set(url.href, code + (internos[nombre] ? '\nexport { ' + internos[nombre] + ' }' : ''))
}
const plantillas = await readFile(new URL('../orbit-backend/pdf/impresos/plantillas.json', import.meta.url), 'utf8')
const dobles = new Map([
  ['@/lib/supabase','export const db = {}'],
  ['@/lib/constants',"export const FECHA_CORTE = '2026-01-01'"],
  ['@/lib/orbitApi','export const orbitApi = null, orbitApiBlob = null'],
  ['@/lib/sondeos','export const sondearVisible = null'],
  ['lucide-react', 'export const Images=()=>null, Palette=Images, LayoutTemplate=Images, Feather=Images, ShieldCheck=Images,' +
    'Printer=Images, CheckCircle2=Images, Download=Images, RefreshCw=Images, RotateCcw=Images, SlidersHorizontal=Images,' +
    'Move=Images, Check=Images, Loader2=Images, Maximize2=Images, Minimize2=Images, AlertTriangle=Images, Minus=Images,' +
    'Plus=Images, Camera=Images, CameraOff=Images, Eye=Images, Wand2=Images'],
  ['@/components/ui/dialog','export const Modal = p => p.children'],
  ['@/components/ui/button','export const Button = p => p.children'],
  ['@/components/imagenes/MiniaturaDigital','export default null'],
  ['./HojaMemopets','export default null; export const SelectorHojas=null'],
  ['../../../orbit-backend/pdf/impresos/plantillas.json', 'export const {afiche,postales}=' + plantillas],
])
const modulos = registerHooks({
  resolve(id, contexto, siguiente) {
    if (id.startsWith('@/assets/altar/')) return { shortCircuit:true, url:'data:text/javascript,export default "altar.jpg"' }
    if (dobles.has(id)) return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(dobles.get(id)) }
    if (id === '@/lib/studio') return { shortCircuit:true, url:new URL('../src/lib/studio.js', import.meta.url).href }
    if (id.startsWith('./') && contexto.parentURL?.startsWith(estudio.href)) {
      const url = new URL(id + '.jsx', estudio).href
      if (archivos.has(url)) return { shortCircuit:true, url }
    }
    return siguiente(id, contexto)
  },
  load(url, contexto, siguiente) {
    if (archivos.has(url)) return { shortCircuit:true, format:'module', source:archivos.get(url) }
    return siguiente(url, contexto)
  },
})
const { default:Cola, Diseno } = await import('../src/pages/studio/Cola.jsx')
const { RevisarAltar } = await import('../src/pages/studio/Altar.jsx')
const { Prueba, RevisarMemopet } = await import('../src/pages/studio/Memopet.jsx')
const { RevisarImpreso } = await import('../src/pages/studio/Impresos.jsx')
const { default:Comparador } = await import('../src/pages/studio/Comparador.jsx')
modulos.deregister()

const render = (tipo, props) => renderToStaticMarkup(createElement(tipo, props))
const consulta = { soloLectura:true }
const productor = { soloLectura:!getRoleConfig('PRODUCTOR').gestionaStudio, puedeImprimir:true }
const soloImprime = { soloLectura:true, puedeImprimir:true }
const datos = {
  id:'pedido', nombre:'Luna', version:'v1', cantidad:2, recibidas:1, referencia:true,
  informe:[{ clave:'curador', activo:true, revisar:true, texto:'Revisar la nitidez' }],
  encuadre:{ x:50, y:50, zoom:1, aspecto:1.5 },
  encuadres:[{ indice:0, avisos:[], ppp:300, sustitucion:{pieza:'postales',indice:1} }],
}
const modificar = /Ajustar foto|Aprobar para imprimir|Reencuadrar con los agentes|Generar ahora|Generar PDF|Volver a generar/

test('La cola de consulta muestra pedidos y filtros, y reserva las hojas de impresión a Producción y gestión', () => {
  const fila = { id:'pedido', estado:'PENDIENTE', recordatorios:{ nombre:'Memopet' },
    cantidad_fotos:1, servicios:{ mascotas:{ nombre:'Luna' } } }
  const ver = (inicial, permisos) => render(Cola, {cola:[fila], inicial, ...permisos})
  const cola = ver('todas',consulta)
  assert.match(cola,/Luna/)
  assert.match(cola,/Memopet/)
  assert.match(cola,/1 de 1 ya tienen fotos/)
  assert.doesNotMatch(cola,/Hoja de postales|Generar ahora/)
  assert.doesNotMatch(ver('memopet',consulta),/Memopets para imprimir/)
  assert.doesNotMatch(ver('pin',consulta),/Pines Esperanza para imprimir/)
  for (const permisos of [productor, {}]) {
    assert.match(ver('pin',permisos),/Pines Esperanza para imprimir/)
    assert.match(ver('todas',permisos),/Hoja de postales/)
    assert.match(ver('memopet',permisos),/Memopets para imprimir/)
  }
})

test('Pruebas de altar, impresos y Memopet conservan los avisos y separan aprobación de impresión', () => {
  for (const mostrar of [
    (altar,p) => render(RevisarAltar,{altar,nombre:altar.nombre,...p}),
    (memopet,p) => render(Prueba,{memopet,original:'blob:familia',...p}),
    ...['afiche','postales','pin'].map(pieza => (dato,p) => render(RevisarImpreso,{pieza:{...dato,pieza},...p})),
  ]) {
    const revision = {...datos, estado:'REVISION'}
    const aprobado = {...datos, estado:'APROBADO'}
    for (const p of [consulta, soloImprime]) {
      const html = mostrar(revision,p)
      assert.match(html,/Revisar la nitidez/)
      assert.doesNotMatch(html,modificar)
      assert.doesNotMatch(html,/Descargar PDF/)
    }
    assert.doesNotMatch(mostrar(aprobado,consulta),/Descargar PDF/)
    assert.match(mostrar(aprobado,productor),/Descargar PDF/)
    assert.match(mostrar(revision,{}),/Aprobar para imprimir/)
  }
})

test('Producción adelanta solo el pedido seleccionado y evita duplicar una urgencia', () => {
  for (const tipo of ['altar', 'memopet', 'afiche', 'postales', 'pin']) {
    assert.equal(tituloPrueba(tipo,'PAUSADO',true), 'En pausa')
    assert.equal(tituloPrueba(tipo,'ERROR',true), 'Error de generación')
    assert.equal(tituloPrueba(tipo,'ERROR'), 'Reintentar')
    assert.equal(tituloPrueba(tipo,'EN_COLA',false,true), 'En cola prioritaria')
    const [componente,campo] = tipo === 'altar' ? [RevisarAltar,'altar']
      : tipo === 'memopet' ? [RevisarMemopet,'memopet'] : [RevisarImpreso,'pieza']
    const prueba = (estado, rol, urgente = false) => render(componente,{
      [campo]:{ ...datos, estado, urgente, pieza:tipo }, ...rol,
    })
    for (const estado of ['PENDIENTE','EN_COLA','PAUSADO']) {
      assert.equal(tituloPrueba(tipo,estado), 'Adelantar pedido')
      for (const rol of [productor, {}]) {
        const html = prueba(estado, rol)
        assert.equal(html.split('Generar ahora').length,2)
        assert.match(html,/solo esta pieza/)
      }
      for (const rol of [consulta, soloImprime]) assert.doesNotMatch(prueba(estado,rol),modificar)
    }
    for (const estado of ['SIN_FOTO','GENERANDO','APROBADO','REVISION']) {
      assert.doesNotMatch(prueba(estado,productor),/Generar ahora/)
    }
    const urgente = prueba('EN_COLA', productor, true)
    assert.match(urgente,/Solicitud prioritaria recibida/)
    assert.doesNotMatch(urgente,/Generar ahora|turno de 10/)
  }
})

test('Solo gestión puede reintentar y solo las órdenes de generación piden prioridad', () => {
  const ajustes = { x:36, y:50, zoom:1.1, modo:'manual' }
  assert.deepEqual(solicitudPrueba('generar', null), {version:null, urgente:true})
  assert.deepEqual(solicitudPrueba('generar', 'v1'), {version:'v1', urgente:true})
  assert.deepEqual(solicitudPrueba('generar', 'v1', ajustes), {version:'v1', urgente:true, ajustes})
  assert.deepEqual(solicitudPrueba('aprobar', 'v1'), {version:'v1'})
  for (const [componente,campo,estado] of [
    [RevisarMemopet,'memopet','ERROR'],
    [RevisarAltar,'altar','BLOQUEADO'], [RevisarImpreso,'pieza','PAUSADO'],
  ]) {
    const props = {[campo]:{...datos, estado, pieza:'afiche'}}
    assert.match(render(componente, props), modificar)
    for (const p of [consulta, soloImprime]) assert.doesNotMatch(render(componente,{...props,...p}), modificar)
  }
})

test('Photobook conserva la opción nocturna y permite adelantar sólo las solicitudes pendientes', () => {
  const base = { disponible:true, fila:{cantidad_fotos:29}, alGenerar:()=>{}, alAdelantar:()=>{} }
  const pedido = { id:'libro', estado:'EN_COLA', resultado:{automatico:true} }
  assert.match(render(Diseno,base),/Programar 3 diseños.*Generar ahora/)
  assert.match(render(Diseno,{...base,trabajo:pedido}),/En cola nocturna.*Generar ahora/)
  assert.doesNotMatch(render(Diseno,{...base,trabajo:pedido,alAdelantar:null}),/Generar ahora/)
  const urgente = render(Diseno,{...base,trabajo:{...pedido,resultado:{urgente:true}}})
  assert.match(urgente,/En cola prioritaria/)
  assert.doesNotMatch(urgente,/Generar ahora/)
  for (const cantidad_fotos of [28,30]) {
    assert.doesNotMatch(render(Diseno,{...base,fila:{cantidad_fotos}}),/Generar ahora/)
  }
})

test('Photobook permite comparar y ampliar en consulta sin programar, elegir ni descargar', () => {
  const trabajo = { id:'libro', estado:'LISTO', elegida:'A', resultado:{ fotos:29, versiones:{ A:{}, B:{} } } }
  const celda = n => ({ disponible:true, fila:{cantidad_fotos:n} })
  assert.match(render(Diseno,celda(28)),/Falta 1/)
  assert.match(render(Diseno,celda(29)),/Fotos completas/)
  assert.match(render(Diseno,{...celda(29), alGenerar:()=>{}}),/Programar 3 diseños/)
  const listo = render(Diseno,{...celda(29),trabajo})
  assert.match(listo,/Ver versiones/)
  assert.doesNotMatch(listo,/Volver a generar/)
  const html = render(Comparador,{trabajo,...consulta})
  assert.match(html,/Ver la versión A en grande/)
  assert.match(html,/Ver la versión B en grande/)
  assert.doesNotMatch(html,/Descargar PDF|Elegir esta versión/i)
  const gestion = render(Comparador,{trabajo})
  assert.match(gestion,/Descargar PDF/)
  assert.match(gestion,/Elegir esta versión/)
})
