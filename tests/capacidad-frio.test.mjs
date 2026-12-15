import test from 'node:test'
import assert from 'node:assert/strict'
import { capacidadTotalFrio, textoReporteCapacidad, ultimoReporteConCapacidad, diasDesde } from '../src/lib/capacidadFrio.js'

const nev = (codigo, capacidad_kg, activa = true) => ({ codigo, capacidad_kg, activa })
const reg = (nevera_codigo, peso_kg, pesoMascota = null) =>
  ({ nevera_codigo, peso_kg, servicios: { mascotas: { peso_kg: pesoMascota } } })
const rep = (...n) => ({ fecha: '2026-12-14', estado_nevera_reporte: n.map(([nevera_codigo, capacidad_pct, funcionamiento]) => ({ nevera_codigo, capacidad_pct, funcionamiento })) })

test('suma todas las neveras activas y saca ocupado y disponible', () => {
  const c = capacidadTotalFrio({
    neveras: [nev('N2', 100), nev('N1', 200), nev('N10', 100, false)],
    activos: [reg('N1', 50), reg('n1 ', 30), reg('N2', null, 20)],
  })
  assert.deepEqual(c.filas.map(f => f.codigo), ['N1', 'N2'])
  assert.equal(c.sistema.capacidadKg, 300)
  assert.equal(c.sistema.ocupadoKg, 100)
  assert.equal(c.sistema.disponibleKg, 200)
  assert.equal(c.sistema.pctOcupado, 33.3)
  assert.equal(c.sistema.pctDisponible, 66.7)
  assert.equal(c.filas[0].pctOcupado, 40)
  assert.equal(c.filas[1].ocupadoKg, 20) // sin báscula usa el peso registrado
})

test('mascotas sin nevera o en nevera desconocida cuentan en el total', () => {
  const c = capacidadTotalFrio({ neveras: [nev('N1', 100)], activos: [reg(null, 10), reg('X9', 15), reg('N1', 25)] })
  assert.deepEqual(c.sinAsignar, { ocupadoKg: 25, mascotas: 2 })
  assert.equal(c.sistema.ocupadoKg, 50)
  assert.equal(c.sistema.mascotas, 3)
})

test('el reporte del técnico se prorratea por kg, no por promedio simple', () => {
  const c = capacidadTotalFrio({
    neveras: [nev('N1', 300), nev('N2', 100), nev('N3', 100)],
    reporte: rep(['N1', 80, 'REFRIGERANDO'], ['N2', 20, 'CONGELANDO']),
  })
  // (80·300 + 20·100) / 400 = 65 ; el promedio simple daría 50. N3 no reportó.
  assert.equal(c.reporte.pctOcupado, 65)
  assert.equal(c.reporte.pctDisponible, 35)
  assert.equal(c.reporte.disponibleKg, 140)
  assert.equal(c.reporte.neveras, 2)
})

test('nevera sin funcionar o en mantenimiento no aporta capacidad', () => {
  const c = capacidadTotalFrio({
    neveras: [nev('N1', 100), nev('N2', 100)],
    activos: [reg('N1', 40)],
    reporte: rep(['N1', 40, 'REFRIGERANDO'], ['N2', 100, 'MANTENIMIENTO']),
  })
  assert.equal(c.neverasFuera, 1)
  assert.equal(c.sistema.capacidadKg, 100)
  assert.equal(c.sistema.pctDisponible, 60)
  assert.equal(c.reporte.pctOcupado, 40)
})

test('sobrecupo se avisa y sin neveras no revienta', () => {
  const s = capacidadTotalFrio({ neveras: [nev('N1', 100)], activos: [reg('N1', 150)] })
  assert.equal(s.sistema.sobrecupo, true)
  assert.equal(s.sistema.disponibleKg, 0)
  assert.equal(s.sistema.pctDisponible, 0)
  const v = capacidadTotalFrio()
  assert.equal(v.sistema.pctOcupado, null)
  assert.equal(v.reporte.pctOcupado, null)
  assert.match(textoReporteCapacidad(v), /Sin reporte del técnico con % de llenado/)
})

test('texto del reporte: manda el técnico, Orbit solo como referencia', () => {
  const t = textoReporteCapacidad(capacidadTotalFrio({
    neveras: [nev('N1', 100), nev('N2', 50)], activos: [reg('N1', 25)], reporte: rep(['N1', 40, 'REFRIGERANDO']),
  }), '14 dic')
  assert.match(t, /Según reporte del técnico \(2026-12-14\)/)
  assert.match(t, /Disponible: 60% · ≈ 60 kg/)
  assert.match(t, /N1: 40% lleno · ≈ 60 kg libres de 100 kg/)
  assert.match(t, /N2: sin marcar/)
  assert.match(t, /Sin marcar por el técnico \(no entran en la cuenta\): N2/)
  assert.match(t, /Referencia Orbit: 1 mascota registrada/)
  assert.doesNotMatch(t, /Ocupado: 25 kg/) // el conteo de mascotas ya no mide el espacio
})

test('las mascotas de Orbit no mueven el % del técnico', () => {
  const base = { neveras: [nev('N1', 100)], reporte: rep(['N1', 80, 'REFRIGERANDO']) }
  const sinMascotas = capacidadTotalFrio({ ...base, activos: [] })
  const conMascotas = capacidadTotalFrio({ ...base, activos: [reg('N1', 10)] })
  assert.equal(sinMascotas.reporte.pctDisponible, 20)
  assert.equal(conMascotas.reporte.pctDisponible, 20)
  assert.equal(conMascotas.filas[0].libreKgReportado, 20)
})

test('un 0 % del técnico es dato (nevera vacía), no "sin marcar"', () => {
  const c = capacidadTotalFrio({
    neveras: [nev('N1', 100), nev('N2', 100)],
    reporte: rep(['N1', 0, 'REFRIGERANDO'], ['N2', 100, 'REFRIGERANDO']),
  })
  assert.equal(c.reporte.neveras, 2)
  assert.equal(c.reporte.pctOcupado, 50)
  assert.deepEqual(c.reporte.sinDato, [])
})

test('se usa el último reporte que trae %, aunque el de hoy sea solo checklist', () => {
  const soloChecklist = { fecha: '2026-12-15', estado_nevera_reporte: [{ nevera_codigo: 'N1', capacidad_pct: null, funcionamiento: 'REFRIGERANDO' }] }
  const conDato = rep(['N1', 60, 'REFRIGERANDO'])
  assert.equal(ultimoReporteConCapacidad([soloChecklist, conDato]), conDato)
  assert.equal(ultimoReporteConCapacidad([{ fecha: '2026-12-15' }]), null)
  assert.equal(ultimoReporteConCapacidad(), null)
})

test('días desde el reporte, por calendario', () => {
  assert.equal(diasDesde('2026-12-15', '2026-12-15'), 0)
  assert.equal(diasDesde('2026-12-13', '2026-12-15'), 2)
  assert.equal(diasDesde('2026-11-30', '2026-12-01'), 1)
  assert.equal(diasDesde(null, '2026-12-15'), null)
})
