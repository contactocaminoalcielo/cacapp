// node tests/arte-panel.mjs · Sólo loopback. El adaptador de red se sustituye
// antes de importar React. El compositor, los tipos de letra y el PDF son reales.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const servidor = await createServer({
  configFile: false, envFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  cacheDir: 'node_modules/.vite-arte-panel',
  optimizeDeps: {
    entries: ['src/components/produccion/ArtePersonalizado.jsx'],
    include: ['react-dom/client', 'jspdf'],
  },
  resolve: { alias: { '@': resolve('src') } },
  plugins: [react(), tailwindcss(), {
    name: 'panel-aislado',
    enforce: 'pre',
    configureServer(vite) {
      vite.middlewares.use('/prueba', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end('<!doctype html><meta charset="utf-8"><div id="raiz"></div><script type="module" src="/inicio.jsx"></script>')
      })
    },
    resolveId(id) { if (id === '/inicio.jsx') return id },
    load(id) {
      if (id === '/inicio.jsx') return `
        import { createRoot } from 'react-dom/client'
        import { Modal } from '@/components/ui/dialog'
        import DisenoItem from '@/components/produccion/DisenoItem'
        import '@/index.css'
        const compra = location.search.includes('compra')
        const nombre = compra ? 'Portarretrato' : 'Cojín personalizado'
        const item = { id: 'pedido', nombre, __compra: compra, recordatorios: { nombre, requiere_imagen: true } }
        createRoot(document.getElementById('raiz')).render(
          <Modal open title="Producción" onClose={() => {}}>
            <DisenoItem item={item} />
            <DisenoItem item={{ recordatorios: { nombre: 'Afiche', requiere_imagen: true } }} />
          </Modal>
        )`
      if (id.endsWith('/src/lib/orbitApi.js')) return `
        export async function orbitApi(ruta, opciones = {}) {
          const r = await fetch(ruta, { method: opciones.method, body: JSON.stringify(opciones.body) })
          if (!r.ok) throw new Error('Error simulado')
          return r.json()
        }
        export async function orbitApiBlob(ruta) {
          const lienzo = document.createElement('canvas')
          const c = lienzo.getContext('2d')
          lienzo.width = 512
          lienzo.height = location.search.includes('compra') ? 768 : 512
          const editada = ruta.includes('/imagen/')
          c.fillStyle = editada ? '#fff' : '#d8edf2'
          c.fillRect(0, 0, 512, lienzo.height)
          const circulo = (x, y, r, color) => {
            c.beginPath()
            c.arc(x, y, r, 0, Math.PI * 2)
            c.fillStyle = color
            c.fill()
          }
          if (editada) {
            circulo(256, 256, 246, '#ee87a7')
            circulo(256, 256, 235, '#fff0ee')
          }
          const pelo = ruta.endsWith('/uno') ? '#778da9' : '#da8742'
          circulo(256, 435, 124, pelo)
          c.fill(new Path2D('M103 228 L111 52 L242 158 L278 158 L396 50 L407 228Z'))
          circulo(256, 240, 154, pelo)
          for (const x of [194, 318]) {
            circulo(x, 225, 22, '#35231d')
            circulo(x - 6, 219, 7, '#fff')
          }
          circulo(227, 294, 31, '#ffe6c8')
          circulo(285, 294, 31, '#ffe6c8')
          circulo(256, 278, 13, '#763526')
          return new Promise(resolve => lienzo.toBlob(resolve))
        }`
    },
  }],
})

let navegador
try {
  await servidor.listen()
  const base = servidor.resolvedUrls.local[0]
  navegador = await chromium.launch({ headless: true })
  for (const tipo of ['cojin', 'cristal']) {
    const cristal = tipo === 'cristal'
    const grupo = cristal ? 'compra' : 'servicio'
    const ruta = '/produccion/arte/' + grupo + '/pedido'
    const pagina = await navegador.newPage({
      viewport: { width: cristal ? 380 : 1280, height: 860 }, serviceWorkers: 'block',
    })
    pagina.setDefaultTimeout(30000)
    pagina.setDefaultNavigationTimeout(90000)
    const errores = []
    pagina.on('pageerror', e => errores.push(e.message))
    const peticiones = []
    const datos = {
      tipo, editable: true, configurado: true, revision: 'v1', nombre: 'Ámbar',
      dedicatoria: cristal ? 'Siempre aquí,\nen mi corazón.' : '',
      fotos: [{ id: 'uno' }, { id: 'dos' }], versiones: [],
    }
    const versiones = datos.versiones
    let sondeos = 0
    await pagina.route('**/*', async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (!url.href.startsWith(base)) {
        errores.push('Destino externo ' + url.origin)
        return route.abort()
      }
      if (!url.pathname.startsWith('/produccion/')) return route.continue()
      if (url.pathname === ruta && req.method() === 'GET') {
        if (versiones[0]?.estado === 'GENERANDO' && sondeos++ > 0) versiones[0].estado = 'BORRADOR'
        return route.fulfill({ json: datos })
      }
      if (!url.pathname.startsWith(ruta + '/') || req.method() !== 'POST') {
        errores.push('Petición inesperada ' + url.pathname)
        return route.fulfill({ status: 400 })
      }
      const body = JSON.parse(req.postData())
      peticiones.push(body)
      if (url.pathname === ruta + '/programar' || url.pathname === ruta + '/cancelar') {
        datos.programa = body.estilo ? { estilo: body.estilo, estado: 'PENDIENTE' } : { estado: 'CANCELADO' }
        return route.fulfill({ json: { ok: true } })
      } else if (url.pathname === ruta + '/generar') {
        versiones.unshift({ ...body, id: 'primera', numero: 1, estado: 'EN_COLA', vigente: true })
      } else if (url.pathname === ruta + '/version/' + versiones[0].id) {
        if (body.accion === 'corregir') versiones.unshift({ ...versiones[0], ...body, id: 'segunda', numero: 2 })
        if (body.accion === 'seleccionar') versiones[0].estado = 'SELECCIONADO'
        if (body.accion === 'aprobar') Object.assign(versiones[0], body, { estado: 'APROBADO' })
        if (body.accion === 'descartar') versiones[0].estado = 'DESCARTADO'
      } else errores.push('Acción no esperada ' + url.pathname)
      return route.fulfill({ json: { id: versiones[0].id } })
    })
    const boton = name => pagina.getByRole('button', { name, exact: true })
    const abrir = () => boton('Diseño personalizado con IA').click()
    const nombre = pagina.getByLabel('Nombre en el diseño')
    const generar = boton('Poner en cola con IA')
    const descargar = boton('Descargar PDF')
    const sinDesborde = async () => {
      const extra = await pagina.getByRole('dialog').last().evaluate(el => el.scrollWidth - el.clientWidth)
      assert.ok(extra <= 1, 'Desborde horizontal de ' + extra + ' px')
    }
    const captura = async etiqueta => {
      if (process.env.ORBIT_ARTE_CAPTURAS) await pagina.screenshot({
        path: resolve(process.env.ORBIT_ARTE_CAPTURAS, 'panel-' + etiqueta + '.png'), animations: 'disabled',
      })
    }
    await pagina.goto(base + 'prueba?' + grupo)
    await abrir()
    await nombre.waitFor()
    await sinDesborde()
    assert.equal(await nombre.inputValue(), datos.nombre)
    if (cristal) assert.equal(await pagina.getByLabel(/Dedicatoria/).inputValue(), datos.dedicatoria)
    await pagina.getByLabel('Foto del recordatorio').selectOption('dos')
    await pagina.getByLabel('Estilo').selectOption(cristal ? 'estudio' : 'floral')
    await pagina.getByLabel('Elección de la foto').selectOption('INTERNA')
    await pagina.getByRole('checkbox').check()
    assert.ok(await generar.isDisabled(), 'Falta autorización de la foto')
    await pagina.getByLabel(/Autorización para elegir/).fill('Prueba local de autorización')
    await nombre.fill('M'.repeat(80))
    await generar.click()
    await pagina.getByText(/no cabe/).waitFor()
    assert.equal(peticiones.length, 0, 'No debe generar si el nombre no cabe')
    await nombre.fill('Ámbar')
    await generar.click()
    await pagina.getByText(/Versión 1 en cola nocturna/).waitFor()
    assert.equal(await boton('Nueva variante').count(), 0)
    assert.equal(await descargar.count(), 0)
    assert.equal(peticiones.length, 1)
    versiones[0].estado = 'GENERANDO'
    await boton('Actualizar estado').click()
    await pagina.getByText(/Generando la versión/).waitFor()
    assert.equal(peticiones[0].foto_id, 'dos')
    assert.equal(peticiones[0].estilo, cristal ? 'estudio' : 'floral')
    assert.equal(peticiones[0].revision, datos.revision)
    assert.equal(peticiones[0].permiso_ia, true)
    await pagina.locator('canvas').waitFor()
    await sinDesborde()
    await captura(tipo)
    await boton('Ampliar Diseño · v1').click()
    await sinDesborde()
    await boton('Reducir Diseño · v1').click()
    assert.equal(await descargar.count(), 0)
    await nombre.fill('Ámbar Sol')
    await boton('Guardar corrección').click()
    await boton('Seleccionar versión').click()
    assert.equal(await descargar.count(), 0)
    await pagina.getByLabel('Aprobación del diseño').selectOption('CLIENTE')
    await pagina.getByLabel(/Evidencia/).fill('Confirmación de prueba')
    assert.ok(await boton('Registrar aprobación').isDisabled())
    await pagina.getByRole('checkbox').check()
    await boton('Registrar aprobación').click()
    await descargar.waitFor()
    assert.deepEqual(peticiones.map(p => p.accion || 'generar'), ['generar', 'corregir', 'seleccionar', 'aprobar'])
    assert.equal(peticiones[3].revisado, true)
    const [archivo] = await Promise.all([pagina.waitForEvent('download'), descargar.click()])
    const pdf = (await readFile(await archivo.path())).toString('latin1')
    const dimensiones = cristal ? [1299, 1890] : [2480, 3508]
    assert.ok(pdf.includes('/Width ' + dimensiones[0]) && pdf.includes('/Height ' + dimensiones[1]))
    const caja = pdf.match(/\/MediaBox\s*\[\s*0\.?\s+0\.?\s+([\d.]+)\s+([\d.]+)/)
    const mm = punto => Math.round(Number(punto) * 25.4 / 72)
    assert.deepEqual([mm(caja[1]), mm(caja[2])], cristal ? [110, 160] : [210, 297])
    versiones[0].vigente = false
    await descargar.click()
    await pagina.getByText('La aprobación ya no está vigente.').waitFor()
    assert.equal(await descargar.count(), 0)
    await boton('Retirar versión').click()
    await pagina.getByLabel(/Motivo del retiro/).fill('Cambio de foto de prueba')
    await boton('Confirmar retiro').click()
    await boton('Nueva variante').click()
    assert.equal(await nombre.inputValue(), datos.nombre)
    assert.equal(peticiones.filter(p => p.solicitud_id).length, 1)
    await pagina.keyboard.press('Escape')
    datos.configurado = false
    versiones.length = 0
    await abrir()
    await pagina.getByText(/no está configurada/).waitFor()
    assert.equal(await generar.count(), 0)
    await pagina.keyboard.press('Escape')
    datos.configurado = true
    datos.fotos = []
    await abrir()
    await pagina.getByText(/Agrega una foto/).waitFor()
    if (!cristal) {
      await pagina.keyboard.press('Escape')
      datos.programable = true
      await abrir()
      await pagina.getByLabel('Estilo').selectOption('floral')
      await pagina.getByRole('checkbox').check()
      assert.ok(await boton('Programar borrador').isDisabled())
      await pagina.getByLabel(/Evidencia del permiso/).fill('Autorización en entorno de prueba')
      await captura('programacion')
      await boton('Programar borrador').click()
      await boton('Cancelar programación').waitFor()
      assert.deepEqual(peticiones.at(-1), {
        estilo: 'floral', evidencia: 'Autorización en entorno de prueba', permiso_ia: true, revision: 'v1',
      })
      await boton('Cancelar programación').click()
      await boton('Programar borrador').waitFor()
      await pagina.keyboard.press('Escape')
      datos.fotos = [{ id: 'uno' }, { id: 'dos' }]
      datos.programa = { estado: 'OMITIDO', error: 'Llegaron varias fotos.' }
      await abrir()
      await pagina.getByText('Llegaron varias fotos.').waitFor()
      await generar.waitFor()
      assert.equal(peticiones.filter(p => p.solicitud_id).length, 1)
    }
    assert.deepEqual(errores, [])
    await pagina.close()
    console.log(tipo, grupo, dimensiones, 'OK')
  }
} finally {
  await navegador?.close()
  await servidor.close()
}
