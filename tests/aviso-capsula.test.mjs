import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CUERPO_PLANTILLA, MAX_CUERPO_META, CONFIG_DEFAULTS, EJEMPLO, NOMBRE_PLANTILLA,
  reglas, plantillaAviso, imagenCabecera, textoLugar, mensajeCompleto, variables, decidirDestino,
  dentroDeVentana, fechaBogota, enHorario,
} from '../orbit-backend/src/aviso-capsula-reglas.js'

// Meta rechaza en una variable: saltos de línea, tabulaciones y más de 4 espacios seguidos.
const valeParaMeta = s => typeof s === 'string' && s.trim() !== '' && !/[\n\t]| {5,}/.test(s)

test('la plantilla cumple lo que Meta revisa: no empieza ni termina en variable, {{1}} y {{2}} una vez', () => {
  const cuerpo = CUERPO_PLANTILLA.trim()
  assert.doesNotMatch(cuerpo, /^\{\{/)
  assert.doesNotMatch(cuerpo, /\}\}$/)
  assert.equal(cuerpo.match(/\{\{1\}\}/g).length, 1)
  assert.equal(cuerpo.match(/\{\{2\}\}/g).length, 1)
  assert.doesNotMatch(cuerpo, /\{\{[3-9]\}\}/)
  assert.doesNotMatch(cuerpo, / {5,}/)
  assert.match(NOMBRE_PLANTILLA, /^[a-z0-9_]+$/)
})

test('el cuerpo dice los cuatro elementos de la cápsula', () => {
  for (const x of ['Soporte Lazos de Amor', 'mechoncito de su pelito', 'huellita impresa', 'amuleto Huella Corazón', 'Cápsula de los Recuerdos']) {
    assert.ok(CUERPO_PLANTILLA.includes(x), x)
  }
  assert.match(CUERPO_PLANTILLA, /el mismo día y en el lugar donde se realiza la recolección/)
})

test('recogida en veterinaria: nombra la clínica y la invita a pedirla allí', () => {
  const t = textoLugar({ tipoLugar: 'CLINICA_ALIADA', clinica: 'Veterinaria Patitas' })
  assert.match(t, /en Veterinaria Patitas/)
  assert.match(t, /comunicarte o acercarte a ese establecimiento para solicitarla/)
  assert.ok(valeParaMeta(t))
})

test('veterinaria sin nombre: «en una veterinaria», nunca «en » suelto', () => {
  const t = textoLugar({ tipoLugar: 'CLINICA_ALIADA', clinica: '   ' })
  assert.match(t, /se realizó en una veterinaria,/)
})

test('nombre de clínica con saltos de línea o espacios de más: queda en una línea', () => {
  const t = textoLugar({ tipoLugar: 'CLINICA_ALIADA', clinica: 'Clínica\nSan   Roque\t24h' })
  assert.ok(valeParaMeta(t))
  assert.match(t, /en Clínica San Roque 24h/)
})

test('domicilio: no la manda a ninguna veterinaria', () => {
  const t = textoLugar({ tipoLugar: 'DOMICILIO' })
  assert.doesNotMatch(t, /veterinaria|establecimiento/)
  assert.match(t, /escribirnos por este medio/)
  assert.ok(valeParaMeta(t))
})

test('lugar OTRO o sin dato: la frase condicional del texto del equipo', () => {
  for (const tipoLugar of ['OTRO', null, undefined, '']) {
    const t = textoLugar({ tipoLugar })
    assert.match(t, /Si la recogida de tu mascotica se realizó en una veterinaria/)
    assert.ok(valeParaMeta(t))
  }
})

test('mascota en MAYÚSCULAS se escribe con mayúscula inicial', () => {
  const [mascota] = variables({ mascota: 'GATURRIS', tipoLugar: 'DOMICILIO' })
  assert.equal(mascota, 'Gaturris')
})

test('el mensaje completo cabe en los 1024 de Meta aun con un nombre de clínica larguísimo', () => {
  const [m, l] = variables({ mascota: 'Señor Bigotes de la Montaña', tipoLugar: 'CLINICA_ALIADA', clinica: 'X'.repeat(400) })
  const msg = mensajeCompleto(m, l)
  assert.ok(msg.length <= MAX_CUERPO_META, `mide ${msg.length}`)
  assert.ok(valeParaMeta(m) && valeParaMeta(l))
  assert.doesNotMatch(msg, /\{\{\d\}\}/)
})

test('el ejemplo para Meta son dos variables válidas', () => {
  assert.equal(EJEMPLO.length, 2)
  EJEMPLO.forEach(v => assert.ok(valeParaMeta(v)))
})

test('destino: solo el WhatsApp del propietario, nunca personal ni veterinaria', () => {
  assert.deepEqual(decidirDestino({ whatsapp: '+57 300 123 4567', mascota: 'Luna' }), { destino: '+57 300 123 4567' })
  assert.match(decidirDestino({ whatsapp: '3001234567', mascota: 'Luna', esPersonal: true }).excluir, /personal/)
  assert.match(decidirDestino({ whatsapp: '3001234567', mascota: 'Luna', esAliado: true }).excluir, /veterinaria/)
  assert.match(decidirDestino({ whatsapp: '12345', mascota: 'Luna' }).excluir, /WhatsApp válido/)
  assert.match(decidirDestino({ whatsapp: null, mascota: 'Luna' }).excluir, /WhatsApp válido/)
  assert.match(decidirDestino({ whatsapp: '3001234567', mascota: '  ' }).excluir, /nombre/)
})

test('config: apagado por defecto, sin plantilla y sin imagen no se envía', () => {
  const r = reglas(CONFIG_DEFAULTS)
  assert.equal(r.activo, false)
  assert.equal(r.arranque, null)
  assert.equal(r.imagenUrl, null)
  assert.equal(plantillaAviso(CONFIG_DEFAULTS), null)
  assert.equal(r.horas, 24)
})

test('config: valores raros no disparan un envío masivo', () => {
  const r = reglas({ activo: 'true', horas_max_atraso: '9999', max_envios_por_corrida: '5000', arranque_desde: '"2026-12-02"' })
  assert.equal(r.activo, true)
  assert.equal(r.horas, 72)
  assert.equal(r.tope, 50)
  assert.equal(r.arranque, '2026-12-02')
  assert.equal(reglas({ activo: 'si' }).activo, false)
})

test('plantilla: objeto o JSON en texto; idioma y categoría por defecto', () => {
  assert.deepEqual(plantillaAviso({ plantilla: { nombre: 'capsula_recuerdos_entregada' } }),
    { nombre: 'capsula_recuerdos_entregada', idioma: 'es_MX', categoria: 'UTILITY' })
  assert.equal(plantillaAviso({ plantilla: '{"nombre":"x","categoria":"MARKETING"}' }).categoria, 'MARKETING')
  assert.equal(plantillaAviso({ plantilla: 'null' }), null)
})

test('imagen: solo https pública; lo demás se ignora', () => {
  const ok = 'https://db.orbitacac.com/storage/v1/object/public/evidencias/plantillas/capsula.jpg'
  assert.equal(imagenCabecera({ imagen_url: ok }), ok)
  assert.equal(imagenCabecera({ imagen_url: JSON.stringify(ok) }), ok)
  assert.equal(imagenCabecera({ imagen_url: 'http://inseguro.com/a.jpg' }), null)
  assert.equal(imagenCabecera({ imagen_url: 'https://con espacio.com/a.jpg' }), null)
  assert.equal(imagenCabecera({ imagen_url: null }), null)
  assert.equal(imagenCabecera({}), null)
})

// ─── Ventana: se ancla al PRIMER recibo y a la recogida, nunca al recibo con la casilla ───
const AHORA = new Date('2026-12-05T15:00:00Z')   // 5-dic 10:00 Bogotá

test('recibo REGENERADO semanas después: no sale (el primer recibo es del 20-nov)', () => {
  // El 5-dic se regenera el recibo y ReciboForm copia la casilla; el primero fue el día de la recogida.
  const v = dentroDeVentana({
    primerRecibo: '2026-11-20T19:30:00Z', fechaRecogida: '2026-11-20', ahora: AHORA, horas: 24,
  })
  assert.equal(v.ok, false)
  assert.match(v.motivo, /más de 24 h/)
})

test('primer recibo SIN la casilla y uno posterior CON ella: no sale', () => {
  // El servicio entra por el recibo nuevo (con la casilla), pero el ancla es el primero, de hace 3 días.
  const v = dentroDeVentana({
    primerRecibo: '2026-12-02T16:00:00Z', fechaRecogida: '2026-12-02', ahora: AHORA, horas: 24,
  })
  assert.equal(v.ok, false)
})

test('recogida reciente con su primer recibo: sí sale', () => {
  assert.deepEqual(dentroDeVentana({
    primerRecibo: '2026-12-05T13:00:00Z', fechaRecogida: '2026-12-05', ahora: AHORA, horas: 24,
  }), { ok: true })
  // Sin fecha de recogida registrada manda el primer recibo.
  assert.equal(dentroDeVentana({ primerRecibo: '2026-12-04T22:00:00Z', ahora: AHORA, horas: 24 }).ok, true)
})

test('primer recibo reciente pero la recogida fue días antes: no sale', () => {
  // El técnico hizo el primer recibo tarde: la fecha real de la recogida manda.
  const v = dentroDeVentana({
    primerRecibo: '2026-12-05T12:00:00Z', fechaRecogida: '2026-11-28', ahora: AHORA, horas: 24,
  })
  assert.equal(v.ok, false)
})

test('anterior al encendido (arranque_desde): no sale', () => {
  const v = dentroDeVentana({
    primerRecibo: '2026-12-04T23:00:00Z', fechaRecogida: '2026-12-04', ahora: AHORA, horas: 24, arranque: '2026-12-05',
  })
  assert.equal(v.ok, false)
  assert.match(v.motivo, /encendido/)
  assert.equal(dentroDeVentana({ ahora: AHORA, horas: 24 }).ok, false)   // sin recibo guardado
})

test('fechaBogota: la medianoche de Bogotá, no la de UTC', () => {
  assert.equal(fechaBogota('2026-12-05T03:00:00Z'), '2026-12-04')   // 4-dic 22:00 en Bogotá
  assert.equal(fechaBogota('2026-12-05T05:00:00Z'), '2026-12-05')
})

test('horario: nada antes de las 8:00 ni después de las 20:59 (Bogotá)', () => {
  assert.equal(enHorario(new Date('2026-12-05T12:59:00Z')), false)   // 7:59
  assert.equal(enHorario(new Date('2026-12-05T13:00:00Z')), true)    // 8:00
  assert.equal(enHorario(new Date('2026-12-06T01:59:00Z')), true)    // 20:59
  assert.equal(enHorario(new Date('2026-12-06T02:00:00Z')), false)   // 21:00
})
