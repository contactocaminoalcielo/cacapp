// Capacidad TOTAL del cuarto frío, juntando todas las neveras.
//
// LA MEDICIÓN ES EL REPORTE DEL TÉCNICO (regla de David, 15-dic-2026):
//   · Reporte  → el % de llenado que el técnico marcó por nevera en su reporte
//                diario, PRORRATEADO por los kilos de cada nevera: una nevera de
//                200 kg al 80 % pesa el doble que una de 100 kg al 80 %. El
//                promedio simple trataría igual a una nevera grande y a una chica.
//   · Sistema  → SOLO REFERENCIA. Kilos de las mascotas que Orbit tiene con
//                estado de cuarto frío. No es real: una mascota que ya pasó a
//                EN_PROCESO puede seguir físicamente en la nevera, y Orbit ya no
//                la cuenta. Por eso no se usa para decir cuánto espacio queda.
//
// Una nevera inactiva, o que el último reporte marca SIN_FUNCIONAR o en
// MANTENIMIENTO, no aporta capacidad: no se puede guardar nada ahí.

const FUERA_DE_SERVICIO = ['SIN_FUNCIONAR', 'MANTENIMIENTO']

export const normCodigo = c => String(c ?? '').trim().toUpperCase()

const num = v => {
  const n = parseFloat(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Báscula si la hay; si no, el peso con el que se registró la mascota.
export const pesoDeRegistro = r => num(r?.peso_kg) || num(r?.servicios?.mascotas?.peso_kg)

const pct = (parte, total) => (total > 0 ? (parte / total) * 100 : null)
const r1  = n => (n == null ? null : Math.round(n * 10) / 10)

// % que marcó el técnico; null si no marcó. Un 0 SÍ es dato (nevera vacía).
const pctDe = v => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null
}

// El reporte más reciente que trae % en alguna nevera. Si el último del día
// solo tiene el checklist (ozonizadores, olores), no borra la medición: se usa
// el anterior que sí la trae. `reportes` viene ordenado del más nuevo al más viejo.
export function ultimoReporteConCapacidad(reportes = []) {
  return reportes.find(r => (r?.estado_nevera_reporte || []).some(n => pctDe(n.capacidad_pct) != null))
    || null
}

export function capacidadTotalFrio({ neveras = [], activos = [], reporte = null } = {}) {
  const delReporte = {}
  for (const n of reporte?.estado_nevera_reporte || []) delReporte[normCodigo(n.nevera_codigo)] = n

  const filas = neveras
    .filter(n => n.activa !== false)
    .map(n => {
      const codigo = normCodigo(n.codigo)
      const rep    = delReporte[codigo]
      return {
        codigo,
        capacidadKg:    num(n.capacidad_kg),
        ocupadoKg:      0,
        mascotas:       0,
        funcionamiento: rep?.funcionamiento || null,
        fuera:          FUERA_DE_SERVICIO.includes(rep?.funcionamiento),
        pctReportado:   pctDe(rep?.capacidad_pct),
      }
    })
    .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))

  const porCodigo  = Object.fromEntries(filas.map(f => [f.codigo, f]))
  const sinAsignar = { ocupadoKg: 0, mascotas: 0 }
  for (const r of activos) {
    const destino = porCodigo[normCodigo(r.nevera_codigo)] || sinAsignar
    destino.ocupadoKg += pesoDeRegistro(r)
    destino.mascotas  += 1
  }

  for (const f of filas) {
    f.pctOcupado   = f.fuera ? null : r1(pct(f.ocupadoKg, f.capacidadKg))
    f.disponibleKg = f.fuera ? 0 : Math.max(0, f.capacidadKg - f.ocupadoKg)
    // Lo que queda libre según el técnico (la medición que manda).
    f.libreKgReportado = f.fuera || f.pctReportado == null
      ? null
      : r1(f.capacidadKg * (100 - f.pctReportado) / 100)
  }

  const enServicio  = filas.filter(f => !f.fuera)
  const capacidadKg = enServicio.reduce((s, f) => s + f.capacidadKg, 0)
  const ocupadoKg   = filas.reduce((s, f) => s + f.ocupadoKg, 0) + sinAsignar.ocupadoKg
  const pctOcupado  = pct(ocupadoKg, capacidadKg)

  // Prorrateo del reporte: solo entre las neveras en servicio que SÍ traen %.
  // Las que el técnico no marcó no se cuentan como vacías: se dejan por fuera y
  // se dice cuántas entraron en la cuenta.
  const conReporte  = enServicio.filter(f => f.pctReportado != null && f.capacidadKg > 0)
  const kgConRep    = conReporte.reduce((s, f) => s + f.capacidadKg, 0)
  const pctRepOcup  = kgConRep > 0
    ? conReporte.reduce((s, f) => s + f.pctReportado * f.capacidadKg, 0) / kgConRep
    : null

  return {
    filas,
    sinAsignar,
    neverasEnServicio: enServicio.length,
    neverasFuera:      filas.length - enServicio.length,
    sistema: {
      capacidadKg:   r1(capacidadKg),
      ocupadoKg:     r1(ocupadoKg),
      disponibleKg:  r1(Math.max(0, capacidadKg - ocupadoKg)),
      mascotas:      activos.length,
      pctOcupado:    r1(pctOcupado),
      pctDisponible: pctOcupado == null ? null : r1(Math.max(0, 100 - pctOcupado)),
      sobrecupo:     pctOcupado != null && pctOcupado > 100,
    },
    reporte: {
      fecha:         reporte?.fecha || null,
      neveras:       conReporte.length,
      // Neveras en servicio que el técnico no marcó: quedan por fuera de la cuenta.
      sinDato:       enServicio.filter(f => f.pctReportado == null || !(f.capacidadKg > 0)).map(f => f.codigo),
      capacidadKg:   r1(kgConRep),
      pctOcupado:    r1(pctRepOcup),
      pctDisponible: pctRepOcup == null ? null : r1(Math.max(0, 100 - pctRepOcup)),
      ocupadoKg:     pctRepOcup == null ? null : r1(kgConRep * Math.min(100, pctRepOcup) / 100),
      disponibleKg:  pctRepOcup == null ? null : r1(kgConRep * Math.max(0, 100 - pctRepOcup) / 100),
    },
  }
}

// Días entre la fecha del reporte (YYYY-MM-DD) y hoy (YYYY-MM-DD). Sin UTC:
// las dos son fechas locales y se comparan como días de calendario.
export function diasDesde(fechaISO, hoyISO) {
  if (!fechaISO || !hoyISO) return null
  const [a, b] = [fechaISO, hoyISO].map(s => {
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  })
  return Math.round((b - a) / 86400000)
}

const kg  = n => `${Number(n ?? 0).toLocaleString('es-CO', { maximumFractionDigits: 1 })} kg`
const por = n => (n == null ? '—' : `${Number(n).toLocaleString('es-CO', { maximumFractionDigits: 1 })}%`)

// Texto listo para pegar en WhatsApp o en un informe.
export function textoReporteCapacidad(cap, fechaTexto = '') {
  const s = cap.sistema, rp = cap.reporte
  const l = [
    `❄️ Capacidad del cuarto frío${fechaTexto ? ` — ${fechaTexto}` : ''}`,
    '',
    `Neveras en servicio: ${cap.neverasEnServicio}${cap.neverasFuera ? ` (${cap.neverasFuera} fuera de servicio)` : ''}`,
  ]
  if (rp.pctOcupado == null) {
    l.push('Sin reporte del técnico con % de llenado.')
  } else {
    l.push(
      `Según reporte del técnico${rp.fecha ? ` (${rp.fecha})` : ''}:`,
      `Ocupado: ${por(rp.pctOcupado)} · ≈ ${kg(rp.ocupadoKg)} de ${kg(rp.capacidadKg)}`,
      `Disponible: ${por(rp.pctDisponible)} · ≈ ${kg(rp.disponibleKg)}`,
    )
    if (rp.sinDato.length) l.push(`Sin marcar por el técnico (no entran en la cuenta): ${rp.sinDato.join(', ')}`)
  }
  l.push('', 'Por nevera (técnico):')
  for (const f of cap.filas) {
    l.push(f.fuera
      ? `• ${f.codigo}: fuera de servicio`
      : f.pctReportado == null
        ? `• ${f.codigo}: sin marcar (${kg(f.capacidadKg)})`
        : `• ${f.codigo}: ${por(f.pctReportado)} lleno · ≈ ${kg(f.libreKgReportado)} libres de ${kg(f.capacidadKg)}`)
  }
  l.push('', `Referencia Orbit: ${s.mascotas} mascota${s.mascotas === 1 ? '' : 's'} registrada${s.mascotas === 1 ? '' : 's'} en cuarto frío (no cuenta las que ya están en proceso).`)
  return l.join('\n')
}
