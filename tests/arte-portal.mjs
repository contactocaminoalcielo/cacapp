// node tests/arte-portal.mjs · Portal móvil real con Storage y API de prueba.
// No carga variables del entorno de Orbit ni permite conexiones fuera de loopback.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const servidor = await createServer({
  configFile: false, envFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  cacheDir: 'node_modules/.vite-arte-portal',
  optimizeDeps: { entries: ['src/pages/FotosCliente.jsx'], include: ['react-dom/client'] },
  resolve: { alias: { '@': resolve('src') } },
  define: { 'import.meta.env.VITE_ORBIT_API_URL': JSON.stringify('/api') },
  plugins: [react(), tailwindcss(), {
    name: 'portal-aislado',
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
        import FotosCliente from '@/pages/FotosCliente'
        import '@/index.css'
        createRoot(document.getElementById('raiz')).render(<FotosCliente codigo="PRUEBA" />)`
      if (id.endsWith('/src/lib/orbitApi.js')) return 'export function orbitApi() { throw Error("API privada bloqueada") }'
      if (id.endsWith('/src/lib/supabase.js')) return `
        export const db = {
          from: () => ({ select() { return this }, eq() { return this }, order: async () => ({ data: [] }) }),
          storage: { from: () => ({
            upload: async () => ({}),
            getPublicUrl: path => ({ data: { publicUrl: location.origin + '/storage/' + path } }),
          }) },
        }`
    },
  }],
})

function item(sr_id, nombre, arte_ia, max_fotos = 1) {
  return { sr_id, arte_ia, recordatorio: { nombre, requiere_imagen: true, max_fotos } }
}

let navegador
try {
  await servidor.listen()
  const base = servidor.resolvedUrls.local[0]
  navegador = await chromium.launch({ headless: true })
  for (const elegido of ['cojin', 'cristal']) {
    const pagina = await navegador.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    pagina.setDefaultTimeout(12000)
    const errores = [], entregas = []
    const items = [
      item('cojin', 'Cojín', 'v1'), item('cristal', 'Cristal', 'v1'),
      item('omitido', 'Otro cojín', 'v1'), item('manual', 'Postal'), item('varias', 'Álbum', 'v1', 2),
    ]
    pagina.on('pageerror', e => errores.push(e.message))
    pagina.on('dialog', async d => { errores.push(d.message()); await d.dismiss() })
    await pagina.route('**/*', async ruta => {
      const req = ruta.request()
      if (!req.url().startsWith(base)) return ruta.abort()
      if (req.url() !== base + 'api/portal/imagenes/PRUEBA') return ruta.continue()
      if (req.method() === 'GET') return ruta.fulfill({ json: {
        ok: true, servicio: { id: 's1', mascota: 'Luz' }, items, tiene_entrega_fisica: false,
      } })
      entregas.push(req.postDataJSON())
      return ruta.fulfill({ json: { ok: true } })
    })
    await pagina.goto(base + 'prueba')
    const foto = { name: 'prueba.png', mimeType: 'image/png', buffer: Buffer.from(await pagina.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.getContext('2d').fillRect(0, 0, 20, 20)
      return canvas.toDataURL().split(',')[1]
    }), 'base64') }
    const boton = name => pagina.getByRole('button', { name })
    const permiso = pagina.getByRole('checkbox', { name: /OpenAI/ })
    const archivo = pagina.locator('input[type=file]')
    await boton(/Abrir cámara o galería/).click()
    await pagina.getByRole('dialog').getByRole('checkbox').check()
    const selector = pagina.waitForEvent('filechooser')
    await boton(/Aceptar y elegir fotos/).click()
    await (await selector).setFiles(foto)
    for (const it of items) {
      await pagina.getByRole('heading', { name: it.recordatorio.nombre, exact: true }).waitFor()
      await archivo.waitFor({ state: 'attached' })
      if (it.sr_id !== 'cojin') {
        assert.equal(await permiso.count(), 0)
        await archivo.setInputFiles(it.sr_id === 'varias' ? [foto, foto] : foto)
      }
      if (it.arte_ia && it.recordatorio.max_fotos === 1) {
        assert.equal(await permiso.isChecked(), false, 'El permiso general nunca activa IA')
        await permiso.check()
        if (it.sr_id === 'omitido') {
          await boton(/No deseo este recordatorio/).click()
          await boton(/Sí, no lo deseo/).click()
          await boton(/Sí lo quiero/).click()
          assert.equal(await permiso.isChecked(), false)
          await boton(/No deseo este recordatorio/).click()
          await boton(/Sí, no lo deseo/).click()
        } else {
          await archivo.setInputFiles({ ...foto, name: 'nueva.png' })
          assert.equal(await permiso.isChecked(), false, 'Una sustitución requiere un permiso nuevo')
          if (it.sr_id === elegido) await permiso.check()
        }
      } else {
        await pagina.getByText(/Fotos listas/).waitFor()
        assert.equal(await permiso.count(), 0)
      }
      await boton(/Siguiente recordatorio|Revisar y enviar/).click()
      await pagina.getByRole('heading', { name: it.recordatorio.nombre, exact: true }).waitFor({ state: 'detached' })
    }
    await pagina.getByText('Borrador con IA autorizado').waitFor()
    await pagina.getByText('Diseño sin IA').waitFor()
    assert.equal(entregas.length, 0)
    await boton(/Enviar fotos a Camino al Cielo/).click()
    await Promise.all([
      pagina.waitForResponse(r => r.url().endsWith('/PRUEBA') && r.request().method() === 'POST'),
      boton(/Sí, enviar ahora/).click(),
    ])
    assert.deepEqual(errores, [])
    assert.equal(entregas.length, 1)
    assert.deepEqual(entregas[0].declinados, ['omitido'])
    const lineas = entregas[0].recordatorios
    assert.deepEqual(lineas.map(r => r.sr_id), ['cojin', 'cristal', 'manual', 'varias'])
    for (const r of lineas.slice(0, 2)) {
      assert.ok(r.urls[0].startsWith(base + 'storage/s1/' + r.sr_id + '/'))
      assert.deepEqual(r.arte_ia, { version: 'v1', autorizo: r.sr_id === elegido, url: r.urls[0] })
    }
    for (const r of lineas.slice(2)) assert.equal(r.arte_ia, undefined)
    await pagina.close()
    console.log('Portal móvil verificado · autorización exclusiva para', elegido)
  }
} finally {
  await navegador?.close()
  await servidor.close()
}
