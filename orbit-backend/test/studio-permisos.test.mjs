import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requireRol } from '../src/auth.js'
import { rutasAltares } from '../src/studio-altares.js'
import { rutasImpresos } from '../src/studio-impresos.js'
import { rutasMemopets } from '../src/studio-memopets.js'
import { GESTION_STUDIO, LECTURA_STUDIO, permisoArchivoPhotobook } from '../src/studio-permisos.js'

const gestion = ['ADMIN', 'COORDINADOR']
const impresion = [...gestion, 'PRODUCTOR']
const lectura = [...impresion, 'OPERARIO', 'MENSAJERO', 'COMERCIAL']

function comprobar(control, permitidos, ruta, peticion = {}) {
  for (const rol of [...lectura, 'TECNICO', 'EXTERNO', undefined]) {
    const req = { ...peticion, personal: rol && { rol } }
    let estado
    const res = {
      status(n) { estado = n; return this },
      json() {},
    }
    control(req, res, () => { estado = 200 })
    assert.equal(estado, permitidos.includes(rol) ? 200 : 403, ruta + ' para ' + rol)
  }
}

for (const [pieza, registrar, adicionales] of [
  ['altares', rutasAltares, {
    'GET /metricas': lectura, 'GET /:id/original': lectura, 'GET /:id/companeros': impresion,
  }],
  ['memopets', rutasMemopets, {
    'GET /:id/original': lectura, 'GET /imprimibles': impresion, 'GET /:id/miniatura': impresion,
  }],
  ['impresos', rutasImpresos, {
    'GET /:id/foto': gestion, 'GET /postales/disponibles': impresion, 'POST /postales/hoja': impresion,
    'POST /pines/hoja': impresion,
  }],
]) {
  test('Studio verifica los permisos de cada ruta de ' + pieza, () => {
    const auth = () => {}
    const rutas = new Map()
    const base = '/studio/' + pieza
    const registrarRuta = metodo => (ruta, autenticacion, control) => {
      assert.equal(autenticacion, auth, ruta)
      assert.ok(ruta === base || ruta.startsWith(base + '/'), ruta)
      const clave = metodo + ' ' + (ruta.slice(base.length) || '/')
      assert.ok(!rutas.has(clave), clave)
      rutas.set(clave, control)
    }
    registrar({ get: registrarRuta('GET'), post: registrarRuta('POST') }, auth, requireRol)
    const permisos = {
      'GET /': lectura, 'GET /:id': lectura, 'GET /:id/prueba': lectura,
      'GET /:id/pdf': impresion, 'POST /lote': impresion,
      'POST /:id/generar': gestion, 'POST /:id/aprobar': gestion,
      ...adicionales,
    }
    assert.deepEqual([...rutas.keys()].sort(), Object.keys(permisos).sort())
    for (const [ruta, control] of rutas) comprobar(control, permisos[ruta], ruta)
  })
}

test('Photobook permite la vista previa a todo Studio y restringe las descargas a gestión', () => {
  const control = permisoArchivoPhotobook(requireRol(...LECTURA_STUDIO), requireRol(...GESTION_STUDIO))
  for (const [nombre, query, permitidos] of [
    ['A-lamina.jpg', {}, lectura],
    ['A-lamina.jpg', { descargar: '1' }, gestion],
    ['A-lamina.jpg', { descargar: '' }, gestion],
    ['A-pliego.pdf', {}, gestion],
    ['A-libro.pdf', {}, gestion],
  ]) comprobar(control, permitidos, nombre, { params: { nombre }, query })
})
