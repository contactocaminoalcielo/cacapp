// Reglas del arte de la cédula (src/lib/cedulaArte.js): el Nº_ID, la fecha
// impresa, el encogido de textos largos, el QR y qué caras lleva cada producto.
import test from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {
  numeroId, fechaCorta, encoger, enlaceWhatsApp, carasDe, ARTE,
  limpiarAjustes, arteAjustado, valoresAjustados, clavesDe,
  limpiarFotos, fotoDe, ranuraDe, filtroDe, corteDe,
  HOJA, hojaDe, nombresPuestos, puestoReverso, hojasDe,
} from '../src/lib/cedulaArte.js'

test('hoja de impresión: solo se escoge el puesto y la media vuelta, nada más', () => {
  // Por defecto: primer puesto, giro del archivo.
  const g = hojaDe('grande-frente', null)
  assert.equal(g.primero, 0); assert.equal(g.giro, 0); assert.deepEqual(g.puestos, HOJA['grande-frente'].puestos)
  // Abajo y con media vuelta: los mismos dos puestos del archivo, en otro orden.
  const aj = limpiarAjustes({ hoja: { 'grande-frente': { p: 1, g: 180 }, 'mini-grande-frente': { g: 180 } } })
  assert.deepEqual(aj, { hoja: { 'grande-frente': { p: 1, g: 180 }, 'mini-grande-frente': { g: 180 } } })
  const a = hojaDe('grande-frente', aj)
  assert.deepEqual(a.puestos, [HOJA['grande-frente'].puestos[1], HOJA['grande-frente'].puestos[0]])
  assert.equal(a.giro, 180)
  // La mini conserva su giro de lado y suma la media vuelta.
  assert.equal(hojaDe('mini-grande-frente', aj).giro, 90)
  // Nada se sale de lo establecido: otro puesto, otro giro o una cara que no existe no entran.
  assert.equal(limpiarAjustes({ hoja: { 'grande-frente': { p: 2, g: 90 }, 'otra': { p: 1 } } }), null)
  assert.equal(limpiarAjustes({ hoja: { 'grande-frente': { p: 0, g: 0 } } }), null)
  assert.equal(limpiarAjustes({ hoja: { 'mini-grande-frente': { p: 4 } } }), null)
  // El reverso no se escoge: lo que venga para él se ignora.
  assert.equal(limpiarAjustes({ hoja: { 'grande-reverso': { p: 1, g: 180 } } }), null)
  assert.deepEqual(nombresPuestos('grande-frente'), ['Arriba', 'Abajo'])
  assert.deepEqual(nombresPuestos('mini-pequena-frente'), ['Arriba izquierda', 'Arriba derecha', 'Abajo izquierda', 'Abajo derecha'])
})

test('hoja de impresión: 2 grandes o 4 minis por hoja; el reverso va en el puesto contrario y con la misma media vuelta', () => {
  assert.equal(HOJA['grande-frente'].puestos.length, 2)
  for (const c of ['mini-grande-frente', 'mini-grande-reverso', 'mini-pequena-frente', 'mini-pequena-reverso']) {
    const ps = HOJA[c].puestos
    assert.equal(ps.length, 4, c)
    // La fila de abajo es la de los .ai; la de arriba, igual pero subida; nada se monta.
    for (const [arriba, abajo] of [[ps[0], ps[2]], [ps[1], ps[3]]]) {
      assert.equal(arriba[0], abajo[0]); assert.equal(arriba[2], abajo[2])
      assert.equal(+(arriba[3] - arriba[1]).toFixed(1), +(abajo[3] - abajo[1]).toFixed(1))
    }
    assert.ok(ps[0][3] < ps[2][1] && ps[0][1] > 0, `${c}: las filas no se pisan y caben en la hoja`)
    assert.ok(ps[0][2] <= ps[1][0], `${c}: las columnas no se pisan`)
  }
  // Por defecto: el frente en el primer puesto y el reverso en el último.
  assert.deepEqual(hojaDe('grande-reverso', null).indices, [1, 0])
  assert.deepEqual(hojaDe('mini-pequena-frente', null).indices, [0, 1, 2, 3])
  assert.deepEqual(hojaDe('mini-pequena-reverso', null).indices, [3, 2, 1, 0])
  // Frente abajo a la derecha y con media vuelta → reverso arriba a la izquierda, también con media vuelta.
  const aj = limpiarAjustes({ hoja: { 'mini-grande-frente': { p: 3, g: 180 } } })
  assert.equal(hojaDe('mini-grande-frente', aj).primero, 3)
  assert.equal(hojaDe('mini-grande-reverso', aj).primero, 0)
  assert.equal(hojaDe('mini-grande-reverso', aj).giro, 270)
  assert.equal(puestoReverso(2, 0), 1); assert.equal(puestoReverso(4, 1), 2)
  // Hojas: una cara con 3 copias = 2 hojas en la grande, 1 en la mini.
  assert.equal(hojasDe(['grande-frente', 'grande-reverso', 'mini-grande-frente', 'mini-grande-reverso'], 3), 6)
})

test('Nº_ID: con chip es el chip; sin chip, fecha de nacimiento + iniciales', () => {
  // Los dos casos salen de los diseños de ejemplo de David.
  assert.equal(numeroId({ chip: '990000012114616', nacimiento: '2013-11-15', responsable: 'Elvia Barrios' }), '990000012114616')
  assert.equal(numeroId({ chip: '', nacimiento: '2013-11-15', responsable: 'Rafael Andrade' }), '15112013_RA')
  assert.equal(numeroId({ chip: ' 9900-0001 ', nacimiento: '2013-11-15' }), '99000001')
  assert.equal(numeroId({ nacimiento: '2020-01-05', responsable: '  ana  maría pérez ' }), '05012020_AM')
  assert.equal(numeroId({ nacimiento: '2020-01-05', responsable: '' }), '05012020')
  assert.equal(numeroId({ nacimiento: '', responsable: 'Ana' }), '')
  assert.equal(numeroId(), '')
})

test('la fecha se imprime DD/MM/AAAA y no se corre de día', () => {
  assert.equal(fechaCorta('2013-11-15'), '15/11/2013')
  assert.equal(fechaCorta('2026-01-01'), '01/01/2026')
  assert.equal(fechaCorta(''), '')
  assert.equal(fechaCorta('15/11/2013'), '')
})

test('un texto largo se encoge, pero nunca a menos del 55 %', () => {
  assert.equal(encoger('AGATHA', 23), 1)
  assert.equal(encoger('X'.repeat(46), 23), 0.55)
  assert.ok(Math.abs(encoger('X'.repeat(30), 23) - 23 / 30) < 1e-9)
  assert.equal(encoger('', 10), 1)
})

test('el QR abre el WhatsApp del responsable, con el 57 si es un celular de 10 dígitos', () => {
  assert.equal(enlaceWhatsApp('315 266 3925'), 'https://wa.me/573152663925')
  assert.equal(enlaceWhatsApp('573152663925'), 'https://wa.me/573152663925')
  assert.equal(enlaceWhatsApp('12345'), '')
})

test('el backend imprime con las MISMAS posiciones que muestra el formulario', () => {
  // El Docker del backend no ve `src/`, así que lleva una copia. Si esta prueba
  // falla: `cp src/lib/cedulaArte.js orbit-backend/src/cedula-arte.js`.
  const leer = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\r').join('')
  assert.equal(leer('../orbit-backend/src/cedula-arte.js'), leer('../src/lib/cedulaArte.js'))
  // Y cada cara tiene su plantilla de imprenta y su plantilla de pantalla.
  for (const c of Object.keys(ARTE)) {
    assert.ok(fs.existsSync(new URL(`../orbit-backend/pdf/cedulas/${c}.webp`, import.meta.url)), `imprenta ${c}`)
    assert.ok(fs.existsSync(new URL(`../src/assets/cedulas/${c}.webp`, import.meta.url)), `pantalla ${c}`)
  }
})

test('ajustes a mano: se limpian, se topan y «nada» no deja nada', () => {
  assert.equal(limpiarAjustes(null), null)
  assert.equal(limpiarAjustes('x'), null)
  // Mover cero y tamaño 100 % no es un ajuste: la columna queda vacía.
  assert.equal(limpiarAjustes({ textos: {}, mover: { 'grande-frente': { nombre: { dx: 0, dy: 0, s: 1 } } } }), null)
  assert.deepEqual(limpiarAjustes({
    textos: { nombre: '  Toby   Jr ', inventado: 'x', raza: 5, adicional: '' },
    mover: {
      // nombre: fuera de los topes · qr: esa cara no tiene QR · foto: número como texto
      'grande-frente': { nombre: { dx: 999, dy: -1.234, s: 9 }, qr: { dx: 1 }, foto: { dx: '2' } },
      'no-existe': { nombre: { dx: 1 } },
    },
  }), {
    // Un texto vacío SÍ es un ajuste («este dato no va»).
    textos: { nombre: 'Toby Jr', adicional: '' },
    mover: { 'grande-frente': { nombre: { dx: 40, dy: -1.23, s: 2.5 }, foto: { dx: 2, dy: 0, s: 1 } } },
  })
  assert.equal(limpiarAjustes({ textos: { nombre: 'X'.repeat(200) } }).textos.nombre.length, 60)
  assert.deepEqual(clavesDe('mini-pequena-reverso'), ['contacto', 'adicional', 'qr'])
  assert.deepEqual(clavesDe('no-existe'), [])
})

test('ajustes a mano: mueven solo lo tocado y no dañan el diseño', () => {
  const antes = JSON.stringify(ARTE)
  const aj = { mover: {
    'grande-frente': { nombre: { dx: 2, dy: -1, s: 1.1 }, foto: { dx: 1, dy: 0, s: 2 } },
    'grande-reverso': { ciudad: { dx: 2, dy: 0, s: 1 } },
    'mini-grande-reverso': { qr: { dx: 0, dy: 0, s: 2 } },
  } }
  const cerca = (a, b, que) => assert.ok(Math.abs(a - b) < 1e-9, `${que}: ${a} ≠ ${b}`)
  const f = arteAjustado('grande-frente', aj), o = ARTE['grande-frente']
  cerca(f.textos.nombre.x, 9.5, 'x'); cerca(f.textos.nombre.y, 30.5, 'y'); cerca(f.textos.nombre.t, 3.62 * 1.1, 't')
  assert.equal(f.textos.raza, o.textos.raza)
  // La foto crece desde el centro de abajo: el borde de abajo y el centro no se mueven (salvo el dx).
  cerca(f.foto.w, 71, 'ancho'); cerca(f.foto.y + f.foto.h, o.foto.y + o.foto.h, 'borde de abajo')
  cerca(f.foto.x + f.foto.w / 2, o.foto.x + o.foto.w / 2 + 1, 'centro')
  // En el reverso los datos se miden desde la derecha: «2 a la derecha» los acerca al borde.
  cerca(arteAjustado('grande-reverso', aj).textos.ciudad.x, 4.9, 'derecha')
  // El QR crece desde su centro (su lado va en % del ancho; `y`, en % del alto).
  const q = arteAjustado('mini-grande-reverso', aj).qr, q0 = ARTE['mini-grande-reverso'].qr, [w, h] = ARTE['mini-grande-reverso'].mm
  cerca(q.x + q.w / 2, q0.x + q0.w / 2, 'centro del QR')
  cerca(q.y + (q.w * w / h) / 2, q0.y + (q0.w * w / h) / 2, 'centro del QR (vertical)')
  // Sin ajustes para esa cara, es el mismo objeto del diseño; y el diseño no cambió.
  assert.equal(arteAjustado('grande-frente', null), o)
  assert.equal(arteAjustado('mini-pequena-frente', aj), ARTE['mini-pequena-frente'])
  assert.equal(JSON.stringify(ARTE), antes)
  assert.deepEqual(valoresAjustados({ nombre: 'TOBY', id: '1' }, { textos: { nombre: 'Toby Jr' } }), { nombre: 'Toby Jr', id: '1' })
  assert.deepEqual(valoresAjustados({ nombre: 'TOBY' }, null), { nombre: 'TOBY' })
})

test('imágenes: brillo y corte solo en fotos, huella y QR, con sus topes', () => {
  assert.deepEqual(limpiarAjustes({ mover: {
    'grande-frente': { foto: { b: 9, ct: 80, cb: -3, ci: 12.345 }, nombre: { b: 1.5, ct: 20 } },
    'grande-reverso': { huella: { dx: 1, b: 1.2 } },
  } }), { mover: {
    // El nombre es texto: no lleva brillo ni corte, y sin mover no queda nada de él.
    'grande-frente': { foto: { dx: 0, dy: 0, s: 1, b: 1.8, ct: 45, ci: 12.35 } },
    'grande-reverso': { huella: { dx: 1, dy: 0, s: 1, b: 1.2 } },
  } })
  assert.deepEqual(clavesDe('grande-reverso'), ['nacimiento', 'expedicion', 'ciudad', 'color', 'huella'])
  const a = arteAjustado('grande-frente', { mover: { 'grande-frente': { foto: { dx: 0, dy: 0, s: 1, b: 1.3, ct: 10, cd: 5 } } } })
  assert.equal(filtroDe(a.foto), 'brightness(1.3)'); assert.equal(corteDe(a.foto), 'inset(10% 5% 0% 0%)')
  assert.equal(filtroDe(ARTE['grande-frente'].foto), ''); assert.equal(corteDe(ARTE['grande-frente'].foto), '')
  // La huella crece desde su centro.
  const h = arteAjustado('grande-reverso', { mover: { 'grande-reverso': { huella: { dx: 0, dy: 0, s: 2 } } } }).huella, h0 = ARTE['grande-reverso'].huella
  assert.ok(Math.abs(h.x + h.w / 2 - (h0.x + h0.w / 2)) < 1e-9 && Math.abs(h.y + h.h / 2 - (h0.y + h0.h / 2)) < 1e-9)
})

test('fotos por ranura: cuál sale en cada sitio y qué pasa si falta', () => {
  assert.equal(ranuraDe('grande-frente', 'foto'), 'cara'); assert.equal(ranuraDe('mini-grande-frente', 'foto'), 'mini')
  assert.equal(ranuraDe('grande-reverso', 'huella'), 'huella'); assert.equal(ranuraDe('mini-pequena-reverso', 'qr'), 'qr')
  assert.equal(limpiarFotos(null), null); assert.equal(limpiarFotos({ firma: { original: 'x' }, cara: {} }), null)
  const fotos = limpiarFotos({ cara: { original: ' a.jpg ', recorte: 'a.png', otro: 1 }, huella: { original: 'h.jpg' }, x: { original: 'no' } })
  assert.deepEqual(fotos, { cara: { original: 'a.jpg', recorte: 'a.png' }, huella: { original: 'h.jpg' } })
  assert.deepEqual(fotoDe(fotos, 'cara'), { url: 'a.png', recortada: true })
  // La mini sin foto propia usa la de la cara; la huella sin recorte, la original.
  assert.deepEqual(fotoDe(fotos, 'mini'), { url: 'a.png', recortada: true })
  assert.deepEqual(fotoDe(fotos, 'huella'), { url: 'h.jpg', recortada: false })
  assert.equal(fotoDe(fotos, 'qr'), null)
})

test('cada producto lleva sus caras y todas tienen arte', () => {
  assert.deepEqual(carasDe('GRANDE'), ['grande-frente', 'grande-reverso'])
  // La mini depende del tamaño escogido; sin escoger, se muestra la pequeña.
  assert.deepEqual(carasDe('MINI', 'Raza pequeña'), ['mini-pequena-frente', 'mini-pequena-reverso'])
  assert.deepEqual(carasDe('MINI', 'Raza grande'), ['mini-grande-frente', 'mini-grande-reverso'])
  assert.deepEqual(carasDe('MINI'), ['mini-pequena-frente', 'mini-pequena-reverso'])
  assert.deepEqual(carasDe('COMBO', 'Raza grande'), ['grande-frente', 'grande-reverso', 'mini-grande-frente', 'mini-grande-reverso'])
  assert.deepEqual(carasDe('GRANDE', 'Raza grande'), ['grande-frente', 'grande-reverso'])
  // La de raza pequeña es de verdad la más pequeña (se identifican por tamaño).
  assert.ok(ARTE['mini-pequena-frente'].mm[0] < ARTE['mini-grande-frente'].mm[0])
  assert.equal(encoger('CHIMUELO ALVAREZ', 5, 0.3), 5 / 16)
  for (const c of [...carasDe('COMBO', 'Raza grande'), ...carasDe('MINI', 'Raza pequeña')]) {
    assert.ok(ARTE[c], c)
    for (const [k, p] of Object.entries(ARTE[c].textos)) {
      assert.ok(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100 && p.t > 0 && p.cabe > 0, `${c}.${k}`)
    }
  }
})
