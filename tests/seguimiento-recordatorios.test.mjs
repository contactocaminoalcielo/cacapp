import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ETAPAS, ETAPAS_PLANTA, soloPlanta, reglas, plantillaDe, llevaSeguimiento, casiListos, etapasCumplidas, etapaActual,
  decidirAviso, estadoPieza, mensajeDe, sumarHabiles, estimado, recesoDe, diaBogota, variablesDe, vistaPublica,
} from '../orbit-backend/src/seguimiento-recordatorios-reglas.js'

const f = (estado, x = {}) => ({ categoria: 'fisico', estado, origen: 'PLAN', recolecta_tecnico: false, ...x })
const g = (estado, x = {}) => f(estado, { categoria: 'digital', ...x })
const veces = (n, x) => Array.from({ length: n }, () => x)
const van = (d) => etapaActual(etapasCumplidas({ estado: 'EN_PRODUCCION', tipo_proceso: 'CREMACION_GRUPAL', items: [], ...d }))

test('70 %: con un solo físico, se cumple al terminarlo aunque falten los digitales', () => {
  assert.equal(casiListos([f('EN_PROCESO'), ...veces(6, g('PENDIENTE'))]), false)
  assert.equal(casiListos([f('LISTO'), ...veces(6, g('PENDIENTE'))]), true)
})
test('70 %: con dos físicos hacen falta los dos (o el 70 % de todo)', () => {
  assert.equal(casiListos([f('LISTO'), f('EN_PROCESO'), ...veces(4, g('PENDIENTE'))]), false)
  assert.equal(casiListos([f('LISTO'), f('LISTO'), ...veces(4, g('PENDIENTE'))]), true)
})
test('70 %: borde exacto con diez piezas', () => {
  const con = n => [...veces(n, f('LISTO')), ...veces(10 - n, f('EN_PROCESO'))]
  assert.equal(casiListos(con(6)), false)
  assert.equal(casiListos(con(7)), true)
})
test('70 %: no cuentan lo removido, lo que no aplica, lo del técnico ni las ceremonias', () => {
  assert.equal(casiListos([
    f('EN_PROCESO'), f('LISTO', { origen: 'REMOVIDO' }), f('NA'),
    ...veces(8, f('LISTO', { recolecta_tecnico: true })), f('LISTO', { categoria: 'ceremonia' }),
  ]), false)
})
test('compostaje que recibe al final: no dice «pronto a finalizar» por piezas', () => {
  const items = [f('PENDIENTE'), ...veces(9, f('LISTO'))]
  const d = { tipo_proceso: 'COMPOSTAJE_INDIVIDUAL', items }
  assert.equal(van(d), 2)
  assert.equal(van({ ...d, recordatorios_anticipados: true }), 3)
})
test('solo digitales, o solo lo que recoge el técnico: sin seguimiento', () => {
  assert.equal(llevaSeguimiento([g('PENDIENTE')]), false)
  assert.equal(llevaSeguimiento([f('EN_PROCESO', { recolecta_tecnico: true })]), false)
  assert.equal(llevaSeguimiento([f('PENDIENTE')]), true)
  assert.equal(llevaSeguimiento(null), false)
})

test('entrega parcial: los recordatorios llegaron y la planta sigue pendiente', () => {
  assert.equal(estadoPieza({ planta: true, estado: 'PENDIENTE' }, 7, true), 'en_proceso')
  assert.equal(estadoPieza({ planta: true, estado: 'LISTO' }, 7, true), 'listo')
  assert.equal(estadoPieza({ planta: true, estado: 'PENDIENTE' }, 7), 'entregado')   // entrega final
  assert.equal(estadoPieza({ estado: 'PENDIENTE' }, 7, true), 'entregado')
})

test('las etapas siguen el estado real', () => {
  const p = [f('PENDIENTE'), g('PENDIENTE')]
  assert.equal(van({ items: p }), 1)
  // El servicio puede estar EN_PRODUCCION por el certificado: eso no es diseño.
  assert.equal(van({ items: [...p, f('EN_PROCESO', { recolecta_tecnico: true }), g('ENTREGADO')] }), 1)
  assert.equal(van({ items: [f('EN_PROCESO'), g('PENDIENTE')] }), 2)
  assert.equal(van({ items: [f('LISTO'), g('PENDIENTE')] }), 3)
  assert.equal(van({ estado: 'LISTO' }), 4)
  assert.equal(van({ estado: 'LISTO', entrega_estado: 'DISPONIBLE' }), 4)
  assert.equal(van({ estado: 'LISTO', entrega_estado: 'ASIGNADA' }), 5)
  assert.equal(van({ estado: 'EN_ENTREGA', entrega_estado: 'EN_CAMINO' }), 6)
  assert.equal(van({ estado: 'EN_ENTREGA', entrega_estado: 'PENDIENTE' }), 4)
  assert.equal(van({ estado: 'ENTREGADO', entrega_estado: 'ENTREGADA' }), 7)
})

const ok = (...n) => n.map(etapa => ({ etapa, estado: 'ENVIADO' }))
test('avisos: uno por etapa, aunque el estado vaya y vuelva', () => {
  assert.deepEqual(decidirAviso({ actual: 4, avisos: ok(1, 2, 3) }), { enviar: 4, omitir: [] })
  assert.equal(decidirAviso({ actual: 4, avisos: ok(1, 2, 3, 4) }).enviar, null)
  assert.equal(decidirAviso({ actual: 3, avisos: ok(1, 2, 4) }).enviar, null)   // se devolvió
})
test('avisos: varias juntas → solo la más reciente', () => {
  assert.deepEqual(decidirAviso({ actual: 7, avisos: ok(1, 2) }), { enviar: 7, omitir: [3, 4, 5, 6] })
})
test('avisos: el primero (lleva el plazo) no se salta por el segundo', () => {
  assert.deepEqual(decidirAviso({ actual: 2 }), { enviar: 1, omitir: [] })
  assert.equal(decidirAviso({ actual: 2, avisos: ok(1), minutos: 10 }).enviar, null)
  assert.equal(decidirAviso({ actual: 2, avisos: ok(1), minutos: 61 }).enviar, 2)
  assert.deepEqual(decidirAviso({ actual: 4 }), { enviar: 4, omitir: [1, 2, 3] })
})
test('avisos: «en camino» y «entregados» no esperan el respiro', () => {
  assert.equal(decidirAviso({ actual: 5, avisos: ok(1, 2, 3, 4), minutos: 5 }).enviar, null)
  assert.equal(decidirAviso({ actual: 6, avisos: ok(1, 2, 3, 4, 5), minutos: 5 }).enviar, 6)
  assert.equal(decidirAviso({ actual: 7, avisos: ok(1, 2, 3, 4, 5, 6), minutos: 1 }).enviar, 7)
})
test('avisos: a medias bloquea; un error solo se repite si es reintentable; lo vencido se omite', () => {
  assert.equal(decidirAviso({ actual: 4, avisos: [{ etapa: 3, estado: 'ENVIANDO' }] }).enviar, null)
  const err = reintentable => decidirAviso({ actual: 2, avisos: [...ok(1), { etapa: 2, estado: 'ERROR', reintentable }] }).enviar
  assert.equal(err(false), null)
  assert.equal(err(true), 2)
  assert.deepEqual(decidirAviso({ actual: 6, avisos: ok(1, 2, 3, 4), vencida: true }), { enviar: null, omitir: [5, 6] })
})

test('textos: válidos para Meta y sin huecos', () => {
  for (const e of ETAPAS) {
    const vars = (e.cuerpo.match(/\{\{\d\}\}/g) || []).length
    for (const plazo of ['8 a 10', '8 a 10 (el Memopet, 15)', null]) {
      const v = variablesDe(e.n, { mascota: 'Luna', plazo })
      assert.equal(v.length, vars)
      v.forEach(x => assert.ok(!/[\n\t]| {5,}/.test(x)))
      const m = mensajeDe(e.n, { mascota: 'Luna', plazo })
      assert.ok(m.length < 1024 && !/\{\{|undefined|null/.test(m) && m.includes('Luna'))
    }
    assert.ok(!/^\{\{|\}\}$/.test(e.cuerpo), 'Meta no admite empezar ni terminar con variable')
    assert.match(e.plantilla, /^[a-z0-9_]+$/)
  }
  assert.match(mensajeDe(1, { mascota: 'Luna', plazo: null }), /junto con su planta/)
})

test('la página solo entrega lo permitido', () => {
  const d = { estado: 'ENTREGADO', items: [], tomada_en: null, aceptada_en: null }
  const v = vistaPublica({ mascota: 'LUNA', estado: 'ENTREGADO', plazo: '8 a 10', cumplidas: etapasCumplidas(d), fechas: { 1: 'x', 7: 'y' } })
  assert.deepEqual(Object.keys(v).sort(), ['activo', 'actual', 'alFinal', 'conHora', 'espera', 'estimado', 'etapas', 'foto', 'fotoEntrega', 'mascota', 'planta', 'plazo', 'receso', 'recordatorios'])
  assert.deepEqual(Object.keys(v.etapas[0]).sort(), ['detalle', 'estado', 'fecha', 'n', 'titulo'])
  assert.equal(v.mascota, 'Luna')
  assert.deepEqual(v.etapas.map(e => e.n), [1, 2, 3, 4, 7])   // sin mensajero no se inventan 5 y 6
  assert.equal(v.plazo, null)
  assert.deepEqual(vistaPublica({ mascota: 'Luna', estado: 'CANCELADO' }).etapas, [])
})

test('cada recordatorio dice la verdad según la etapa, con lista blanca', () => {
  const base = { categoria: 'fisico', origen: 'PLAN', cantidad: 1 }
  assert.equal(estadoPieza({ estado: 'EN_PROCESO' }, 1), 'por_comenzar')
  assert.equal(estadoPieza({ estado: 'PENDIENTE' }, 2), 'por_comenzar')
  assert.equal(estadoPieza({ estado: 'EN_PROCESO' }, 2), 'en_elaboracion')
  assert.equal(estadoPieza({ estado: 'LISTO' }, 3), 'listo')
  assert.equal(estadoPieza({ estado: 'PENDIENTE' }, 4), 'listo')
  assert.equal(estadoPieza({ estado: 'LISTO' }, 6), 'en_camino')
  assert.equal(estadoPieza({ estado: 'PENDIENTE' }, 7), 'entregado')   // casilla olvidada en la base
  assert.equal(estadoPieza({ estado: 'LISTO', entregado_anticipado: true }, 2), 'entregado')
  const v = vistaPublica({ mascota: 'Luna', estado: 'EN_PROCESO', cumplidas: { 1: true, 2: true }, foto: true, items: [
    { ...base, nombre: 'Memopet Promocion', estado: 'EN_PROCESO', imagen: 'https://secreta', cantidad: 2 },
    { ...base, nombre: 'Memorial', categoria: 'digital', estado: 'EN_PROCESO' },
    { ...base, nombre: 'Quitado', origen: 'REMOVIDO', estado: 'EN_PROCESO' },
    { ...base, nombre: 'Huella', recolecta_tecnico: true, estado: 'EN_PROCESO' }] })
  assert.deepEqual(v.recordatorios, [{ nombre: 'Memopet', cantidad: 2, estado: 'en_elaboracion' }])
  assert.equal(v.foto, true)
  assert.ok(!JSON.stringify(v).includes('secreta'))
})

// El receso real de fin de año, más Navidad.
const FESTIVOS = [{ fecha: '2026-12-25', ausencia_id: null },
  ...['2026-12-30', '2026-12-31', ...Array.from({ length: 11 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`)]
    .map(fecha => ({ fecha, ausencia_id: 'v' }))]
const NO_HABILES = new Set(FESTIVOS.map(f => f.fecha))

test('fecha estimada: salta fines de semana, festivos y el receso', () => {
  assert.equal(sumarHabiles('2026-12-11', 1), '2026-12-14')                  // viernes → lunes
  assert.equal(sumarHabiles('2026-12-24', 1, NO_HABILES), '2026-12-28')      // Navidad y fin de semana
  assert.equal(sumarHabiles('2026-12-28', 2, NO_HABILES), '2027-01-12')      // cruza el receso
  const e = hoy => estimado({ plazo: '8 a 10 (el Memopet, 15)', recibidas: '2026-12-28', hoy, noHabiles: NO_HABILES })
  assert.deepEqual(e('2026-12-28'), { desde: '2027-01-20', hasta: '2027-01-22', memopet: '2027-01-29' })
  assert.deepEqual(e('2027-01-25'), { memopet: '2027-01-29' })
  assert.deepEqual(e('2027-01-30'), { demorado: true })                      // nunca una fecha pasada
  assert.equal(estimado({ plazo: null, recibidas: '2026-12-28', hoy: '2026-12-28' }), null)
  assert.equal(diaBogota('2026-12-29T03:00:00Z'), '2026-12-28')              // 10 p. m. en Bogotá
  assert.deepEqual(recesoDe(FESTIVOS, { hoy: '2026-12-28', hasta: '2027-01-22' }), { desde: '2026-12-30', hasta: '2027-01-11' })
  assert.deepEqual(recesoDe(FESTIVOS, { hoy: '2027-01-05', hasta: '2027-01-22' }), { desde: '2026-12-30', hasta: '2027-01-11' })
  assert.equal(recesoDe(FESTIVOS, { hoy: '2027-01-12', hasta: '2027-01-22' }), null)
  assert.equal(recesoDe(FESTIVOS, { hoy: '2026-12-14', hasta: '2026-12-28' }), null)
})

test('listos: dice cuánto suele tardar la entrega; dos postales son dos; la foto, solo al entregar', () => {
  const v = (n, mas) => vistaPublica({ mascota: 'Luna', estado: 'LISTO', plazo: '8 a 10', hoy: '2026-12-28', festivos: FESTIVOS,
    cumplidas: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(x => [x, x <= n])), fechas: { 1: '2026-12-28T15:00:00Z' }, ...mas })
  assert.equal(v(4, { tipo: 'CREMACION_GRUPAL' }).espera, '3 a 7')
  assert.equal(v(4, { tipo: 'COMPOSTAJE_INDIVIDUAL' }).espera, null)
  assert.equal(v(4, {}).estimado, null)
  assert.equal(v(2, {}).estimado.hasta, '2027-01-22')
  assert.equal(v(6, { entrega: { foto: 'https://x', conHora: true } }).fotoEntrega, false)
  const fin = v(7, { entrega: { foto: 'https://x', conHora: true } })
  assert.equal(fin.fotoEntrega, true); assert.equal(fin.conHora, true); assert.equal(fin.receso, null)
  assert.ok(!JSON.stringify(fin).includes('https'))
  const postal = { categoria: 'fisico', estado: 'LISTO', cantidad: 2 }
  assert.deepEqual(v(4, { items: [{ ...postal, nombre: 'Dos postales personalizadas' }, { ...postal, nombre: 'Llavero' }] })
    .recordatorios.map(r => r.cantidad), [1, 2])
})

test('solo la planta: sin fotografías ni diseño, en la página y en los mensajes', () => {
  const pl = (estado = 'PENDIENTE') => ({ categoria: 'fisico', origen: 'PLAN', nombre: 'Planta compostaje', planta: true, requiere_imagen: false, estado })
  const foto = { categoria: 'fisico', origen: 'PLAN', nombre: 'Altar', requiere_imagen: true, estado: 'PENDIENTE' }
  const d = (mas = {}) => ({ estado: 'EN_PROCESO', tipo_proceso: 'COMPOSTAJE_INDIVIDUAL', items: [pl()], ...mas })
  assert.equal(soloPlanta(d()), true)
  assert.equal(soloPlanta(d({ items: [pl(), foto] })), false)                       // agregó algo con fotos
  assert.equal(soloPlanta(d({ items: [pl(), { ...foto, origen: 'REMOVIDO' }] })), true)
  assert.equal(soloPlanta(d({ tipo_proceso: 'CREMACION_GRUPAL' })), false)
  assert.equal(etapaActual(etapasCumplidas(d({ items: [pl('EN_PROCESO')] }))), 1)   // nunca «diseño» ni «pronto a finalizar»
  assert.equal(etapaActual(etapasCumplidas(d({ items: [pl('LISTO')] }))), 1)
  assert.equal(etapaActual(etapasCumplidas(d({ estado: 'LISTO' }))), 4)
  const ver = x => vistaPublica({ mascota: 'NEGRA', plazo: null, tipo: x.tipo_proceso, cumplidas: etapasCumplidas(x),
    fechas: { 1: '2026-12-28T17:00:00Z', 4: '2027-02-20T17:00:00Z' }, hoy: '2027-02-20', ...x })
  const v = ver(d())
  assert.deepEqual(v.etapas.map(e => e.n), [1, 4, 5, 6, 7])
  assert.equal(v.etapas[0].fecha, null)
  assert.equal(v.alFinal, true); assert.equal(v.recordatorios[0].estado, 'en_proceso')
  assert.doesNotMatch(JSON.stringify(v), /fotograf|diseño|recordatorios de/i)
  assert.equal(ver(d({ estado: 'LISTO' })).alFinal, false)
  assert.equal(ver(d({ estado: 'LISTO' })).etapas[0].titulo, 'Compostaje finalizado')
  // Con recordatorios además de la planta: recorrido de siempre, y dice cuándo los recibe.
  const mixto = ver(d({ items: [pl(), foto] }))
  assert.equal(mixto.etapas.length, 7); assert.equal(mixto.alFinal, true)
  for (const e of ETAPAS_PLANTA.filter(x => x.plantilla)) {
    const m = mensajeDe(e.n, { mascota: 'Negra', planta: true })
    assert.match(m, /Negra/); assert.match(m, /planta/); assert.doesNotMatch(m, /recordatorio|fotograf|\{\{/i)
    assert.match(e.plantilla, /^[a-z0-9_]+$/)
  }
  const cfg = { plantilla: { etapas: { 4: { nombre: 'a' } } } }
  assert.equal(plantillaDe(cfg, 4, true), null)                                     // sin aprobar no sale la otra
  assert.equal(plantillaDe({ plantilla: { ...cfg.plantilla, planta: { 4: { nombre: 'b' } } } }, 4, true).nombre, 'b')
})

test('config: apagada por defecto y acotada', () => {
  assert.equal(reglas().fotoEntrega, false)
  assert.equal(reglas().activo, false)
  assert.equal(reglas({ max_envios_por_corrida: 9999 }).tope, 100)
  assert.equal(plantillaDe({}, 1), null)
  assert.equal(plantillaDe({ plantilla: { etapas: { 1: { nombre: 'a' } } } }, 1).categoria, 'UTILITY')
})
