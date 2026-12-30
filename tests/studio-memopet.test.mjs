import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformWithOxc } from 'vite'
import { ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO, CORAZON, CORTE } from '../orbit-backend/src/memopet-geometria.js'

// Ejecutar la lógica real de Studio sin inicializar Supabase ni exigir una sesión.
const editor = new URL('../src/pages/studio/Memopet.jsx', import.meta.url)
const solicitud = new URL('./SolicitudPrueba.jsx', editor)
const vista = await transformWithOxc(await readFile(solicitud,'utf8'),'SolicitudPrueba.jsx')
const { code } = await transformWithOxc(await readFile(editor, 'utf8'), 'Memopet.jsx')
const sustitutos = new Map([
  ['@/lib/supabase', 'export const db = {}'],
  ['@/lib/orbitApi', 'export const orbitApi = null, orbitApiBlob = null'],
  ['lucide-react', 'export const Images=null, Palette=null, LayoutTemplate=null, Feather=null, ShieldCheck=null, Printer=null, CheckCircle2=()=>null, Download=null, Move=null, RefreshCw=null, RotateCcw=null, SlidersHorizontal=()=>null'],
  ['@/components/ui/dialog', 'export const Modal = null'],
  ['@/components/ui/button', 'export const Button = ({children})=>children'],
  ['./HojaMemopets', 'export default null'],
])
const modulos = registerHooks({
  resolve(id, contexto, siguiente) {
    if (id === './SolicitudPrueba') return { shortCircuit:true, url:solicitud.href }
    if (id === '@/lib/studio') return { shortCircuit: true, url: new URL('../src/lib/studio.js', import.meta.url).href }
    if (id === '@/lib/constants') return { shortCircuit: true, url: new URL('../src/lib/constants.js', import.meta.url).href }
    if (sustitutos.has(id)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(sustitutos.get(id)) }
    return siguiente(id, contexto)
  },
  load(url, contexto, siguiente) {
    if (url === solicitud.href) return { shortCircuit:true, format:'module', source:vista.code }
    if (url === editor.href) return { shortCircuit: true, format:'module', source:code+'\nexport { Prueba, rutasPrueba }' }
    return siguiente(url, contexto)
  },
})
const { db } = await import('@/lib/supabase')
const { PIEZAS, armarPiezas, piezaDeFila, cargarCola } = await import('../src/lib/studio.js')
const { Marco, Prueba, rutasPrueba } = await import(editor.href)
modulos.deregister()

test('La prueba requiere una segunda descarga autenticada solo si cambia la luz o la nitidez', () => {
  const m = { id:'pedido', version:'v1', estado:'REVISION', encuadre:{} }
  const original = '/studio/memopets/pedido/original?version=v1'
  assert.deepEqual(rutasPrueba(m), {original, corregida:null})
  const iluminacion = {antes:18, despues:34}, nitidez = {antes:121, despues:234}
  for (const encuadre of [{iluminacion}, {nitidez}, {iluminacion, nitidez}]) {
    for (const estado of ['REVISION','APROBADO']) {
      assert.deepEqual(rutasPrueba({...m, estado, encuadre}), {
        original, corregida:'/studio/memopets/pedido/prueba?version=v1',
      })
    }
    assert.deepEqual(rutasPrueba({...m, estado:'GENERANDO', encuadre}), {})
  }
})

test('La luz corregida se ve en el marco y se conserva el original sin bordes en la comparación', () => {
  const encuadre = { x:50, y:50, zoom:1, aspecto:1.5,
    extension:{left:100,right:100,top:50,bottom:50,width:1000,height:700} }
  const memopet = { nombre:'Luna', estado:'REVISION', cantidad:1, encuadre }
  const ver = corregida => renderToStaticMarkup(createElement(Prueba, {memopet, original:'blob:familia', corregida}))
  const normal = ver(null)
  assert.match(normal, /<image href="blob:familia"/)
  assert.match(normal, /Aprobar para imprimir/)
  assert.doesNotMatch(normal, /Luz ajustada/)
  encuadre.iluminacion = {antes:18, despues:34}
  const conLuz = ver({url:'blob:impresion'})
  const [marco, familia] = conLuz.split('<figure>')
  assert.match(marco, /<image href="blob:impresion"/)
  assert.doesNotMatch(marco, /blob:familia/)
  assert.match(marco, /Brillo del 18 % al 34 %/)
  assert.match(familia, /<image href="blob:familia" x="-100" y="-50"/)
  assert.doesNotMatch(familia, /blob:impresion/)
  assert.match(familia, /Aprobar para imprimir/)
  encuadre.iluminacion = {antes:33.6, despues:34.1}
  const sinCambioVisible = ver({url:'blob:impresion'})
  assert.match(sinCambioVisible, /Luz ajustada automáticamente/)
  assert.doesNotMatch(sinCambioVisible, /Brillo del/)
  const cargando = ver(null), fallo = ver({error:'Error al descargar'})
  assert.match(cargando, /Cargando la prueba/)
  assert.match(fallo, /Reintentar carga/)
  for (const pendiente of [cargando, fallo]) {
    assert.doesNotMatch(pendiente, /Aprobar para imprimir|Ajustar foto|Luz ajustada automáticamente/)
    assert.doesNotMatch(pendiente.split('<figure>')[0], /blob:familia/)
    assert.match(pendiente, /Foto de la familia/)
  }
})

test('El ajuste de nitidez, solo o con luz, exige ver la prueba antes de aprobar y no muestra la varianza', () => {
  for (const iluminacion of [null, {antes:18, despues:34}]) {
    const encuadre = { x:50, y:50, zoom:1, aspecto:1.5, iluminacion, nitidez:{antes:123.456, despues:234.567} }
    const memopet = { nombre:'Luna', estado:'REVISION', cantidad:1, encuadre }
    const ver = corregida => renderToStaticMarkup(createElement(Prueba, {memopet, original:'blob:familia', corregida}))
    for (const pendiente of [ver(null), ver({error:'Error al descargar'})]) {
      assert.doesNotMatch(pendiente, /Aprobar para imprimir|Ajustar foto|ajustadas? automáticamente|<image /)
      assert.match(pendiente, /<img src="blob:familia"/)
    }
    const prueba = ver({url:'blob:impresion'})
    assert.match(prueba, /<image href="blob:impresion"/)
    assert.match(prueba, /<img src="blob:familia"/)
    assert.match(prueba, /Aprobar para imprimir/)
    assert.doesNotMatch(prueba, /123[.,]456|234[.,]567|123 %|235 %|varianza/i)
    if (iluminacion) {
      assert.match(prueba, /Luz y nitidez ajustadas automáticamente/)
      assert.match(prueba, /Brillo del 18 % al 34 %/)
    } else {
      assert.match(prueba, /Nitidez ajustada automáticamente/)
      assert.doesNotMatch(prueba, /luz|brillo/i)
    }
  }
})

test('La comparación recorta solo el borde añadido y conserva la imagen preparada en el corazón', () => {
  const original = 'blob:familia'
  const foto = extension => {
    const encuadre = { x:50, y:50, zoom:1, aspecto:1080/660, extension }
    const memopet = { nombre:'Luna', estado:'REVISION', cantidad:1, encuadre }
    return renderToStaticMarkup(createElement(Prueba, { memopet, original }))
  }
  const normal = foto(null)
  const ampliada = foto({ left:100, right:180, top:10, bottom:30, width:800, height:620 })
  assert.equal(ampliada.split('<figure>')[0], normal.split('<figure>')[0])
  const referencia = ampliada.match(/<figure>(.*?)<\/figure>/s)[1]
  assert.match(referencia, /viewBox="0 0 800 620" preserveAspectRatio="xMidYMid meet"/)
  assert.match(referencia, /<rect width="800" height="620"/)
  assert.match(referencia, /<image href="blob:familia" x="-100" y="-10" width="1080" height="660" preserveAspectRatio="none" clip-path=/)
  assert.match(referencia, /espacio en los bordes para proteger la cara/)
  assert.match(normal, /<img src="blob:familia" alt="Foto original de Luna"/)
  assert.doesNotMatch(normal, /espacio en los bordes para proteger la cara/)
})

test('El marco y la guía muestran una sola foto proporcionada, sin relleno ni huecos al arrastrar', () => {
  const izquierda = (ANCHO - FOTO_ANCHO)/2
  const arriba = (ALTO - FOTO_ALTO)/2
  for (const aspecto of [1/6, .75, 1, FOTO_ANCHO/FOTO_ALTO, 2, 6]) {
    for (const zoom of [.2, 1, 1.5, 3]) for (const borde of [-1000, 50, 1000]) {
      const encuadre = { aspecto, zoom, x:borde, y:100-borde }
      const vista = guia => renderToStaticMarkup(createElement(Marco, { original:'blob:foto', nombre:'Luna', encuadre, guia }))
      const marco = vista(false), guia = vista(true)
      assert.match(marco, /clip-path=/)
      assert.doesNotMatch(guia, /clip-path=/)
      for (const svg of [marco, guia]) {
        assert.equal(svg.match(/<image /g)?.length, 1)
        assert.doesNotMatch(svg, /<filter|feGaussianBlur|NaN|Infinity/)
        assert.ok(svg.includes(CORAZON))
        assert.equal(svg.split(CORTE).length-1, svg === guia ? 2 : 0)
        assert.ok(svg.includes(`viewBox="${izquierda} ${arriba} ${FOTO_ANCHO} ${FOTO_ALTO}"`))
        const imagen = svg.match(/<image [^>]+>/)[0]
        const { x, y, width, height } = Object.fromEntries(
          Array.from(imagen.matchAll(/(x|y|width|height)="([^"]+)"/g), ([,k,v]) => [k,Number(v)]))
        assert.ok(Math.abs(width/height - aspecto) < 1e-8)
        assert.ok(x <= izquierda + 1e-8 && y <= arriba + 1e-8)
        assert.ok(x + width >= izquierda + FOTO_ANCHO - 1e-8 && y + height >= arriba + FOTO_ALTO - 1e-8)
      }
    }
  }
})

const pieza = (id, nombre, nombre_cliente) => ({ id, nombre, nombre_cliente, requiere_imagen: true, max_fotos: 1 })
const catalogo = [
  pieza('plan', 'Memopet', 'Portarretrato de MDF'),
  pieza('promo', 'Memopet Promocion'),
  pieza('alias', 'Marco', 'MEMOPET'),
  pieza('vidrio', 'Portarretrato', 'Cristal con foto'),
  pieza('altar', 'Altar de vida'),
  pieza('album', 'Photobook'),
]

test('Studio reconoce los dos Memopet de catálogo y el nombre de cliente sin mezclar el portarretrato de cristal', () => {
  assert.equal(PIEZAS.find(p => p.clave === 'memopet')?.etapa, 'disponible')
  assert.deepEqual(catalogo.map(recordatorios => piezaDeFila({ recordatorios })),
    ['memopet', 'memopet', 'memopet', 'portarretrato', 'altar', 'photobook'])
  assert.equal(piezaDeFila({ recordatorios: { nombre: 'Memopetera' } }), 'otra')
})

test('Inicio cuenta cada ítem una vez y distingue las fotos individuales y en lista', () => {
  const cola = [
    { recordatorios: catalogo[0], imagen_cliente_url: 'uno.jpg' },
    { recordatorios: catalogo[1], imagenes_cliente_urls: [null, 'dos.jpg'] },
    { recordatorios: catalogo[0] },
    { recordatorios: catalogo[3] },
  ]
  const piezas = armarPiezas(catalogo, cola)
  const memopet = piezas.find(p => p.clave === 'memopet')
  assert.deepEqual([memopet.fotos, memopet.pendientes, memopet.conFotos], [1, 3, 2])
  assert.equal(piezas.find(p => p.clave === 'portarretrato').pendientes, 1)
  assert.equal(piezas.reduce((n, p) => n + p.pendientes, 0), cola.length)
  assert.equal(armarPiezas().find(p => p.clave === 'memopet').pendientes, 0)
})

test('La consulta muestra los mismos indicadores sin pedir URL de fotos ni contactos', async () => {
  let campos
  const pieza = { id:'mem', nombre:'Memopet', requiere_imagen:true, max_fotos:1 }
  const fila = { id:'uno', estado:'PENDIENTE', cantidad_fotos:1, recordatorios:pieza, servicios:{estado:'EN_PRODUCCION'} }
  db.from = tabla => {
    assert.equal(tabla, 'servicio_recordatorios')
    return {
      select(lista) { campos = lista; return this },
      neq() { return this }, in() { return this }, eq() { return this }, gte() { return this },
      order() { return { data: [fila, { ...fila, servicios:{estado:'ENTREGADO'} }] } },
    }
  }
  const filas = await cargarCola({ soloConsulta:true })
  assert.deepEqual(filas.map(piezaDeFila), ['memopet'])
  assert.match(campos, /cantidad_fotos:studio_cantidad_fotos/)
  assert.match(campos, /mascotas/)
  assert.doesNotMatch(campos, /imagenes?_cliente_urls?|imagen_cliente_url|cliente_id|contacto|whatsapp|telefono|datos_cliente/i)
  const memopet = armarPiezas([pieza], filas).find(p => p.clave==='memopet')
  assert.equal(memopet.pendientes, 1)
  assert.equal(memopet.conFotos, 1)
  await cargarCola()
  assert.match(campos, /imagen_cliente_url, imagenes_cliente_urls/)
  assert.doesNotMatch(campos, /studio_cantidad_fotos/)
})
