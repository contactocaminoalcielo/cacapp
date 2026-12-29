import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'

// Los paneles se prueban con sus vistas reales, sin sesión ni portal al DOM.
const paneles = new Map()
for (const nombre of ['../Studio', 'Inicio', 'InformeNoche', 'Agentes', 'Disenos', 'Altar', 'SolicitudPrueba', 'VistaLibro', 'ui']) {
  const url = new URL('../src/pages/studio/' + nombre + '.jsx', import.meta.url)
  const { code } = await transformWithOxc(await readFile(url, 'utf8'), nombre + '.jsx')
  paneles.set(url.href, code)
}
const plantillas = await readFile(new URL('../orbit-backend/pdf/impresos/plantillas.json', import.meta.url), 'utf8')
const iconos = [
  'ArrowLeft', 'Bot', 'HardDrive', 'ListChecks', 'Sparkles',
  'Images', 'Palette', 'LayoutTemplate', 'Feather', 'ShieldCheck', 'Printer', 'Rocket', 'Minus', 'Plus',
  'ArrowRight', 'Clock3', 'AlertTriangle', 'BookOpen', 'ChevronDown', 'ChevronRight', 'Frame', 'Heart',
  'Mail', 'MoonStar', 'PanelTop', 'RefreshCw', 'Square', 'Volume2', 'Check', 'Ruler', 'SlidersHorizontal',
  'CheckCircle2', 'Download', 'PawPrint',
]
const sustitutos = new Map([
  ['@/contexts/AuthContext', 'export const useAuth = () => ({personalData: globalThis.perfilStudio})'],
  ['@/components/layout/Topbar', 'export default () => null'],
  ['react-router-dom', 'export const Link = p => p.children, useSearchParams = () => [new URLSearchParams(globalThis.vistaStudio), () => {}]'],
  ['./studio/Cola', 'export default p => JSON.stringify([p.soloLectura, p.puedeImprimir, p.abrirHoja])'],
  ['lucide-react', iconos.map(nombre => 'export const ' + nombre + '=()=>null').join('\n')],
  ['@/lib/supabase', 'export const db = {}'],
  ['@/lib/orbitApi', 'export const orbitApi = null, orbitApiBlob = null'],
  ['@/components/ui/dialog', 'export const Modal = null'],
  ['@/components/ui/button', 'export const Button = ({children}) => children'],
  ['./BarraGuardar', 'export default () => "barra-de-guardado"'],
  ['../../../orbit-backend/pdf/impresos/plantillas.json', 'export const {afiche, postales} = ' + plantillas],
])
const modulos = registerHooks({
  resolve(id, contexto, siguiente) {
    const codigo = /\.(css|jpg|svg)$/.test(id) ? 'export default "recurso"' : sustitutos.get(id)
    if (codigo) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(codigo) }
    if (id.startsWith('@/lib/')) return { shortCircuit: true, url: new URL('../src/' + id.slice(2) + '.js', import.meta.url).href }
    if (id.startsWith('./') && paneles.has(new URL(id + '.jsx', contexto.parentURL).href)) {
      return { shortCircuit: true, url: new URL(id + '.jsx', contexto.parentURL).href }
    }
    return siguiente(id, contexto)
  },
  load(url, contexto, siguiente) {
    return paneles.has(url) ? { shortCircuit: true, format:'module', source:paneles.get(url) } : siguiente(url, contexto)
  },
})
const { AGENTES, armarPiezas, configInicial } = await import('@/lib/studio')
const { default: Studio } = await import('../src/pages/Studio.jsx')
const { default: Inicio } = await import('../src/pages/studio/Inicio.jsx')
const { default: Agentes } = await import('../src/pages/studio/Agentes.jsx')
const { default: Disenos } = await import('../src/pages/studio/Disenos.jsx')
modulos.deregister()

const piezas = armarPiezas()
const render = (panel, props) => renderToStaticMarkup(createElement(panel, props))

test('Los seis roles abren el mismo Studio y los técnicos no reciben ninguna vista', t => {
  t.after(() => { delete globalThis.perfilStudio; delete globalThis.vistaStudio })
  for (const rol of ['ADMIN','COORDINADOR','PRODUCTOR','MENSAJERO','OPERARIO','COMERCIAL','TECNICO','EXTERNO',null]) {
    globalThis.perfilStudio = rol && {id:1, rol}
    const gestiona = ['ADMIN','COORDINADOR','PRODUCTOR'].includes(rol)
    const imprime = gestiona
    for (const vista of ['inicio','agentes','disenos','cola']) {
      globalThis.vistaStudio = {v:vista, hoja:'1'}
      const html = render(Studio)
      if (!rol || rol === 'TECNICO' || rol === 'EXTERNO') {
        assert.equal(html, '')
        continue
      }
      assert.match(html, /Inicio.*Agentes.*Diseños.*Cola/)
      assert.equal(html.includes('Volver a campo'), rol === 'MENSAJERO')
      if (vista === 'inicio') assert.match(html, /Clara/)
      if (vista === 'agentes' || vista === 'disenos') assert.equal(html.includes('barra-de-guardado'), gestiona)
      if (vista === 'cola') assert.ok(html.includes(JSON.stringify([!gestiona,imprime,imprime])))
    }
  }
})

test('Inicio conserva a Clara, el equipo, los pedidos y las piezas en consulta', () => {
  const props = { config:configInicial(), piezas, cola:[{id:1, servicios:{mascotas:{nombre:'Nube'}}}] }
  const consulta = render(Inicio, {...props, soloLectura:true})
  for (const texto of ['Clara', 'Ver agentes', 'Nube', 'Cola actual', ...piezas.map(p => p.nombre)]) {
    assert.ok(consulta.includes(texto), texto)
  }
  assert.doesNotMatch(consulta, /Configurar agentes|<a /)
  assert.match(render(Inicio, props), /Configurar agentes/)
})

test('Agentes muestra las instrucciones y el estado guardado sin permisos de escritura', () => {
  const valor = configInicial().agentes
  Object.assign(valor.equipo.curador, {activo:false, instrucciones:'Conservar el retrato.'})
  const consulta = render(Agentes, {valor, soloLectura:true})
  for (const a of AGENTES) assert.ok(consulta.includes(a.nombre))
  assert.match(consulta, /Conservar el retrato\./)
  assert.match(consulta, /Apagado/)
  assert.doesNotMatch(consulta, /barra-de-guardado|<textarea|role="(?:switch|radio)"|<button(?![^>]*disabled)/)
  const gestion = render(Agentes, {valor})
  assert.match(gestion, /barra-de-guardado/)
  assert.match(gestion, /role="switch"/)
  assert.match(gestion, /<textarea/)
})

test('Diseños conserva las vistas previas y los accesos a la cola sin ofrecer guardar', () => {
  const props = { valor:configInicial().disenos, piezas }
  for (const pieza of ['photobook', 'altar', 'memopet', 'postales', 'afiche', 'pin']) {
    const consulta = render(Disenos, {...props, pieza, soloLectura:true})
    if (pieza==='pin') assert.match(consulta,/64,8 mm.*9 pines por hoja A4/)
    assert.match(consulta, /Ver [^<]*cola/)
    assert.doesNotMatch(consulta, /barra-de-guardado|Al guardar/)
    if (pieza === 'photobook' || pieza === 'altar') assert.match(consulta, /Los cambios son temporales/)
  }
  assert.match(render(Disenos, {...props, pieza:'altar'}), /barra-de-guardado/)
})
