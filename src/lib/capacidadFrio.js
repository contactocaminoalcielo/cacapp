// Capacidad TOTAL del cuarto frío, juntando todas las neveras.
//
// Dos lecturas distintas, y por eso van separadas:
//   · Sistema  → kilos de las mascotas que Orbit tiene en cada nevera contra
//                los kilos que le caben (`neveras.capacidad_kg`).
//   · Reporte  → el % de llenado que el técnico marcó por nevera en su reporte
//                diario, PRORRATEADO por los kilos de cada nevera: una nevera de
//                200 kg al 80 % pesa el doble que una de 100 kg al 80 %. El
//                promedio simple trataría igual a una nevera grande y a una chica.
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
        pctReportado:   rep?.capacidad_pct > 0 ? Number(rep.capacidad_pct) : null,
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
      pctOcupado:    r1(pctRepOcup),
      pctDisponible: pctRepOcup == null ? null : r1(Math.max(0, 100 - pctRepOcup)),
      disponibleKg:  pctRepOcup == null ? null : r1(kgConRep * Math.max(0, 100 - pctRepOcup) / 100),
    },
  }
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
    `Capacidad total: ${kg(s.capacidadKg)}`,
    `Ocupado: ${kg(s.ocupadoKg)} (${por(s.pctOcupado)}) · ${s.mascotas} mascota${s.mascotas === 1 ? '' : 's'}`,
    `Disponible: ${kg(s.disponibleKg)} (${por(s.pctDisponible)})`,
  ]
  if (rp.pctOcupado != null) {
    l.push(`Según reporte del técnico${rp.fecha ? ` (${rp.fecha})` : ''}, prorrateado por kg: ${por(rp.pctOcupado)} ocupado · ${por(rp.pctDisponible)} disponible`)
  }
  l.push('', 'Por nevera:')
  for (const f of cap.filas) {
    l.push(f.fuera
      ? `• ${f.codigo}: fuera de servicio${f.mascotas ? ` (${f.mascotas} mascota${f.mascotas === 1 ? '' : 's'}, ${kg(f.ocupadoKg)})` : ''}`
      : `• ${f.codigo}: ${kg(f.ocupadoKg)} de ${kg(f.capacidadKg)} (${por(f.pctOcupado)}) · ${f.mascotas} masc.${f.pctReportado != null ? ` · técnico ${por(f.pctReportado)}` : ''}`)
  }
  if (cap.sinAsignar.mascotas) {
    l.push(`• Sin nevera asignada: ${cap.sinAsignar.mascotas} mascota${cap.sinAsignar.mascotas === 1 ? '' : 's'}, ${kg(cap.sinAsignar.ocupadoKg)}`)
  }
  return l.join('\n')
}
