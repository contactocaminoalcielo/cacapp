// Reglas del formulario de cédulas (migr. 229). `node --test tests/cedulas.test.mjs`
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizarCedulas, precioAliado, fechaNacimientoValida, datosDelResponsable, ET,
} from '../orbit-backend/src/cedulas-reglas.js'

const GRANDE = '11111111-1111-4111-8111-111111111111'
const MINI   = '22222222-2222-4222-8222-222222222222'
const COMBO  = '33333333-3333-4333-8333-333333333333'
const OTRO   = '44444444-4444-4444-8444-444444444444'
const CATALOGO = {
  [GRANDE]: { nombre: 'Cédula grande', cedula_tipo: 'GRANDE', precio_base: 32000, precio_publico: null, activo: true },
  [MINI]:   { nombre: 'Mini cédula',   cedula_tipo: 'MINI',   precio_base: 21000, precio_publico: null, activo: true },
  [COMBO]:  { nombre: 'Combo cédula grande + mini', cedula_tipo: 'COMBO', precio_base: 43000, precio_publico: null, activo: true },
  [OTRO]:   { nombre: 'Memopet', cedula_tipo: null, precio_base: 26000, activo: true },
}
const PREFIJO = 'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/compra-web/borrador-1/'
const HOY = new Date('2026-11-27T15:00:00Z')

const cedula = (extra = {}) => ({
  recordatorio_id: GRANDE, cantidad: 1, foto_url: PREFIJO + 'foto.jpg',
  mascota: { nombre: 'luna', especie_id: 1, sexo: 'Hembra', raza: 'criollo', color: 'negro con blanco',
             ciudad_nacimiento: 'bogotá', fecha_nacimiento: '2020-05-14', chip: '' },
  ...extra,
})
const norm = (lista, op = {}) => normalizarCedulas(lista, CATALOGO, PREFIJO, { hoy: HOY, ...op })

test('precios al público: grande 32.000, mini 21.000, combo 43.000', () => {
  const { cedulas, subtotal } = norm([
    cedula(), cedula({ recordatorio_id: MINI, tamano_mini: 'Raza pequeña' }),
    cedula({ recordatorio_id: COMBO, tamano_mini: 'Raza grande' }),
  ])
  assert.deepEqual(cedulas.map(c => c.precio_unitario), [32000, 21000, 43000])
  assert.equal(subtotal, 96000)
})

test('la veterinaria paga el 50 %: 16.000, 10.500 y 21.500', () => {
  assert.equal(precioAliado(32000, 50), 16000)
  assert.equal(precioAliado(21000, 50), 10500)
  assert.equal(precioAliado(43000, 50), 21500)
  const resp = { nombre: 'Ana Pérez', whatsapp: '300 123 4567' }
  const { cedulas, subtotal } = norm([cedula({ cantidad: 2, responsable: resp })], { descuentoPct: 50, conResponsable: true })
  assert.equal(cedulas[0].precio_unitario, 16000)
  assert.equal(subtotal, 32000)
})

test('el precio que mande el navegador no cuenta', () => {
  const { cedulas } = norm([cedula({ precio_unitario: 1, precio: 1 })])
  assert.equal(cedulas[0].precio_unitario, 32000)
})

test('raza pequeña y raza grande solo cambian el tamaño, no el precio', () => {
  const a = norm([cedula({ recordatorio_id: MINI, tamano_mini: 'Raza pequeña' })]).cedulas[0]
  const b = norm([cedula({ recordatorio_id: MINI, tamano_mini: 'Raza grande' })]).cedulas[0]
  assert.equal(a.precio_unitario, b.precio_unitario)
  assert.deepEqual(a.datos_cliente[ET.tamano], ['Raza pequeña'])
  assert.deepEqual(b.datos_cliente[ET.tamano], ['Raza grande'])
})

test('la mini y el combo exigen tamaño; la grande no lo guarda', () => {
  assert.throws(() => norm([cedula({ recordatorio_id: MINI })]), /tamaño de la mini/)
  assert.throws(() => norm([cedula({ recordatorio_id: COMBO, tamano_mini: 'Gigante' })]), /tamaño de la mini/)
  const g = norm([cedula({ tamano_mini: 'Raza grande' })]).cedulas[0]
  assert.equal(g.datos_cliente[ET.tamano], undefined)
})

test('las mayúsculas las pone Orbit, con tildes y eñes', () => {
  const c = norm([cedula({ mascota: { ...cedula().mascota, nombre: ' ñata ', raza: 'pastor alemán' } })]).cedulas[0]
  assert.equal(c.mascota.nombre, 'ÑATA')
  assert.equal(c.mascota.raza, 'PASTOR ALEMÁN')
  assert.deepEqual(c.datos_cliente[ET.color], ['NEGRO CON BLANCO'])
  assert.deepEqual(c.datos_cliente[ET.ciudad], ['BOGOTÁ'])
  assert.deepEqual(c.datos_cliente[ET.nacimiento], ['2020-05-14'])
})

test('con el departamento, la ciudad sale como en la cédula colombiana', () => {
  const con = (ciudad, departamento_nacimiento) => norm([cedula({ mascota: { ...cedula().mascota, ciudad_nacimiento: ciudad, departamento_nacimiento } })])
    .cedulas[0].datos_cliente[ET.ciudad][0]
  assert.equal(con('medellín', 'Antioquia'), 'MEDELLÍN (ANTIOQUIA)')
  assert.equal(con('bogotá', 'cundinamarca'), 'BOGOTÁ (CUNDINAMARCA)')      // sin importar mayúsculas
  assert.equal(con('cucuta', 'Norte de Santander'), 'CUCUTA (NORTE DE SANTANDER)')
  assert.equal(con('Madrid', 'Fuera de Colombia'), 'MADRID')                 // nació en otro país
  assert.equal(con('Tunja', 'Narnia'), 'TUNJA')                              // lo que no está en la lista no se imprime
  assert.equal(con('Tunja (Boyacá)', 'Boyacá'), 'TUNJA (BOYACÁ)')            // no lo repite
  assert.equal(con('Pasto', undefined), 'PASTO')                             // pedidos de antes
  assert.throws(() => con('  ', 'Antioquia'), /ciudad de nacimiento de LUNA/)
})

test('el chip es opcional y solo se guarda si lo escriben', () => {
  assert.equal(norm([cedula()]).cedulas[0].datos_cliente[ET.chip], undefined)
  const c = norm([cedula({ mascota: { ...cedula().mascota, chip: '900123456789012' } })]).cedulas[0]
  assert.deepEqual(c.datos_cliente[ET.chip], ['900123456789012'])
})

test('fecha de nacimiento: real, no futura', () => {
  assert.equal(fechaNacimientoValida('2020-05-14', HOY), '2020-05-14')
  assert.equal(fechaNacimientoValida('2026-11-27', HOY), '2026-11-27')
  assert.equal(fechaNacimientoValida('2027-01-01', HOY), null)
  assert.equal(fechaNacimientoValida('2020-02-30', HOY), null)
  assert.equal(fechaNacimientoValida('14/05/2020', HOY), null)
  assert.equal(fechaNacimientoValida('1900-01-01', HOY), null)
  assert.throws(() => norm([cedula({ mascota: { ...cedula().mascota, fecha_nacimiento: '2030-01-01' } })]), /fecha de nacimiento/)
})

test('falta un dato obligatorio: dice cuál y de qué mascota', () => {
  const sin = campo => cedula({ mascota: { ...cedula().mascota, [campo]: '' } })
  assert.throws(() => norm([sin('nombre')]), /nombre de la mascota/)
  assert.throws(() => norm([sin('raza')]), /raza de LUNA/)
  assert.throws(() => norm([sin('color')]), /color de LUNA/)
  assert.throws(() => norm([sin('ciudad_nacimiento')]), /ciudad de nacimiento de LUNA/)
  assert.throws(() => norm([sin('sexo')]), /macho o hembra/)
  assert.throws(() => norm([sin('especie_id')]), /especie de LUNA/)
})

test('la foto es obligatoria y tiene que estar en la carpeta del pedido', () => {
  assert.throws(() => norm([cedula({ foto_url: '' })]), /Falta la foto de LUNA/)
  assert.throws(() => norm([cedula({ foto_url: 'https://otro.sitio/foto.jpg' })]), /no es válida/)
  assert.throws(() => norm([cedula({ foto_url: PREFIJO.replace('borrador-1', 'borrador-2') + 'f.jpg' })]), /no es válida/)
})

test('cantidad de 1 a 4; un producto que no es cédula no entra', () => {
  assert.throws(() => norm([cedula({ cantidad: 5 })]), /1 a 4/)
  assert.throws(() => norm([cedula({ cantidad: 0 })]), /1 a 4/)
  assert.throws(() => norm([cedula({ cantidad: 1.5 })]), /1 a 4/)
  assert.throws(() => norm([cedula({ recordatorio_id: OTRO })]), /ya no está disponible/)
  assert.throws(() => norm([]), /al menos una cédula/)
  assert.throws(() => norm(Array.from({ length: 21 }, () => cedula())), /máximo 20/)
})

test('veterinaria: cada cédula trae a su adulto responsable con un número válido', () => {
  const op = { descuentoPct: 50, conResponsable: true }
  assert.throws(() => norm([cedula()], op), /adulto responsable de LUNA/)
  assert.throws(() => norm([cedula({ responsable: { nombre: 'Ana', whatsapp: '12345' } })], op), /10 dígitos/)
  const c = norm([cedula({ responsable: { nombre: 'ana pérez', whatsapp: '(300) 123-4567', telefono2: '' } })], op).cedulas[0]
  assert.deepEqual(c.responsable, { nombre: 'ANA PÉREZ', whatsapp: '3001234567', telefono2: null })
})

test('familia: el responsable no se pide por cédula', () => {
  assert.equal(norm([cedula()]).cedulas[0].responsable, null)
})

test('los datos del dueño que imprime la cédula quedan en la línea', () => {
  const d = datosDelResponsable({ [ET.color]: ['NEGRO'] }, { nombre: 'ANA PÉREZ', whatsapp: '3001234567', telefono2: null })
  assert.deepEqual(d[ET.responsable], ['ANA PÉREZ'])
  assert.deepEqual(d[ET.contacto], ['3001234567'])
  assert.equal(d[ET.adicional], undefined)
  assert.deepEqual(d[ET.color], ['NEGRO'])
})
