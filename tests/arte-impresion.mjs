// node tests/arte-impresion.mjs · Chromium de Playwright, sin cuentas ni red externa.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false, envFile: false, appType: 'custom', logLevel: 'error',
  cacheDir: 'node_modules/.vite-arte-impresion',
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: ['jspdf'] },
})
let browser
try {
  await vite.listen()
  const base = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ acceptDownloads: true })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== base) return route.abort()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    return route.continue()
  })
  await page.goto(base, { timeout: 90000 })
  await page.evaluate(async () => {
    window.arte = await import('/src/lib/arteImpresion.js')
    const proto = CanvasRenderingContext2D.prototype
    const original = proto.fillText
    proto.fillText = function (texto, x, y) {
      const m = this.measureText(texto)
      const { a, d, e, f } = this.getTransform()
      const bounds = [
        (x - m.actualBoundingBoxLeft) * a + e, (x + m.actualBoundingBoxRight) * a + e,
        (y - m.actualBoundingBoxAscent) * d + f, (y + m.actualBoundingBoxDescent) * d + f,
      ]
      window.tinta.push({ texto, bounds })
      return original.call(this, texto, x, y)
    }
  })
  await assert.rejects(() => page.evaluate(() =>
    window.arte.validarTextosArte({ tipo: 'cristal', nombre: 'Luz', dedicatoria: 'Cielo\n'.repeat(99) })
  ), /no cabe/)
  for (const estilo of ['dorado', 'floral', 'natural', 'estudio']) {
    const cojin = ['dorado', 'floral'].includes(estilo)
    const datos = {
      tipo: cojin ? 'cojin' : 'cristal', estilo,
      nombre: estilo === 'floral' ? 'María de los Ángeles' : 'Ámbar',
      dedicatoria: cojin ? '' : estilo === 'natural'
        ? 'En cada amanecer sigo sintiendo tu alegría.\nGracias por tantos días de sol. ❤️'
        : 'Siempre estarás aquí, junto a mí. '.repeat(17).trim(),
    }
    const { w, h, tinta, color, esquina, bordes } = await page.evaluate(async datos => {
      const fuente = document.createElement('canvas')
      const cuadrado = datos.tipo === 'cojin'
      fuente.width = cuadrado ? 2400 : 1312
      fuente.height = cuadrado ? 2400 : 1968
      const c = fuente.getContext('2d')
      c.fillStyle = cuadrado ? 'white' : '#afc7ff'
      c.fillRect(0, 0, fuente.width, fuente.height)
      c.fillStyle = '#b57f56'
      c.beginPath()
      c.arc(fuente.width / 2, fuente.height * .45, fuente.width * .4, 0, 2 * Math.PI)
      c.fill()
      // Testigos de encuadre. Una conversión 2:3 → 11:16 con recorte central
      // suprimiría las dos marcas de los extremos verticales del retrato.
      if (!cuadrado) {
        c.fillStyle = 'black'
        c.fillRect(0, 0, fuente.width, 14)
        c.fillRect(0, fuente.height - 14, fuente.width, 14)
      }
      const imagen = await new Promise(resolve => fuente.toBlob(resolve, 'image/jpeg'))
      window.tinta = []
      const arte = await window.arte.componerArte({ ...datos, imagen })
      arte.style.width = '570px'
      document.querySelector('main').replaceChildren(arte)
      const {width: w, height: h} = arte
      const rgb = (x, y) => Array.from(arte.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3))
      return { w, h, tinta: window.tinta, color: rgb(w/2, h/2), esquina: rgb(0, 0),
        bordes: [rgb(w/2, 4), rgb(w/2, h - 4)] }
    }, datos)
    assert.deepEqual([w, h], cojin ? [2480, 3508] : [1299, 1890])
    if (cojin) assert.deepEqual(esquina, [255, 255, 255])
    else assert.ok(bordes.flat().every(v => v < 5), 'El ajuste conserva ambos extremos del JPEG')
    assert.equal(new Set(color).size === 1, !cojin, 'Sólo el cristal queda en escala de grises')
    assert.equal(tinta.map(t => t.texto).join(' '),
      [datos.nombre, datos.dedicatoria].join(' ').trim().replaceAll('\n', ' '))
    let anterior = 0
    for (const { bounds: [x1, x2, y1, y2] } of tinta) {
      assert.ok(x1 > w * .04 && x2 < w * .96 && y1 > anterior && y2 < h * .96, 'Sin cortes ni solapes ' + JSON.stringify(tinta))
      anterior = y2
    }
    const [descarga] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(datos => window.arte.descargarArte(document.querySelector('canvas'), datos), datos),
    ])
    const pdf = (await readFile(await descarga.path())).toString('latin1')
    const [, ancho, alto] = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)
    const mm = puntos => Math.round(Number(puntos) * 25.4 / 72 * 100) / 100
    assert.deepEqual([mm(ancho), mm(alto)], cojin ? [210, 297] : [110, 160])
    assert.ok(pdf.includes('/Width ' + w) && pdf.includes('/Height ' + h))
    console.log(estilo, w, '×', h, 'px → PDF', mm(ancho), '×', mm(alto), 'mm')
  }
} finally {
  await browser?.close()
  await vite.close()
}
