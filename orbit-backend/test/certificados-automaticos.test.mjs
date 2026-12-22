import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const leer = r => fs.readFileSync(new URL(r, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const trozo = t => t.slice(t.indexOf('// ─── Helpers')).split('\n// ─── Abrir ventana')[0].trim()

test('el certificado automático es el mismo que genera la pantalla', () => {
  assert.equal(trozo(leer('../src/pdf-plantillas/certificados-proceso.js')), trozo(leer('../../src/lib/certificados.js')))
  assert.equal(leer('../src/pdf-plantillas/certificados-logo.js'), leer('../../src/lib/logoCamino.js'))
  assert.equal(leer('../src/pdf-plantillas/certificados-firma.js'), leer('../../src/lib/firmaCamino.js'))
})
