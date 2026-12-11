// src/lib/trasladosCalculo.js — reglas de los traslados adicionales, sin DB (migr. 246).
//
// Un traslado es un viaje EXTRA de un servicio: devolverle la mascota a la familia,
// volverla a entrar al cuarto frío, llevarla a otra sede. Se cobra aparte y vive
// dentro del servicio (nunca como un servicio nuevo: eso inflaba los conteos).
// Sin imports a propósito: lo prueban tests/traslados.test.mjs con node.

const num = v => Number(v) || 0

export const TIPOS_TRASLADO = {
  DEVOLUCION: { label: 'Devolución a la familia',        corto: 'Devolución', icono: '🏠' },
  REINGRESO:  { label: 'Reingreso al cuarto frío',       corto: 'Reingreso',  icono: '❄️' },
  TRASLADO:   { label: 'Traslado a otra sede o clínica', corto: 'Traslado',   icono: '🏥' },
  OTRO:       { label: 'Otro traslado',                  corto: 'Otro',       icono: '🚐' },
}

export const ESTADOS_TRASLADO = {
  PROGRAMADO: { label: 'Programado', bg: '#FEF3C7', color: '#92400E' },
  REALIZADO:  { label: 'Realizado',  bg: '#DCFCE7', color: '#166534' },
  ANULADO:    { label: 'Anulado',    bg: '#F3F4F6', color: '#6B7280' },
}

const sinTildes = s => String(s || '').toLowerCase().trim()
  .replace(/[áàä]/g, 'a').replace(/[éèë]/g, 'e').replace(/[íìï]/g, 'i')
  .replace(/[óòö]/g, 'o').replace(/[úùü]/g, 'u')

/**
 * Valor sugerido del traslado: la tarifa de la ciudad según el vehículo (igual que
 * en el Registro). Bogotá o una ciudad sin tarifa → 0: lo escribe coordinación.
 * @param {Array<{ciudad, tarifa_moto, tarifa_camioneta}>} tarifas
 */
export function tarifaTraslado(tarifas, ciudad, vehiculo) {
  const c = sinTildes(ciudad)
  if (!c || c === 'bogota') return 0
  const t = (tarifas || []).find(x => sinTildes(x.ciudad) === c)
  if (!t) return 0
  return num(vehiculo === 'MOTO' ? t.tarifa_moto : t.tarifa_camioneta)
}

/** Traslados que cuentan (los anulados no se cobran ni se reconocen). */
export const trasladosVigentes = lista => (lista || []).filter(t => t && t.estado !== 'ANULADO')

/**
 * Liquidación al cancelar el servicio (David, 9-dic-2026): se le devuelve a la
 * familia todo lo pagado MENOS lo que se retiene — los traslados (automático) y
 * los días de cuarto frío y el servicio (a mano).
 * @returns {{ traslados, cuartoFrio, servicio, retenido, pagado, aFavor, porCobrar }}
 */
export function liquidacionCancelacion({ traslados = [], cargoCuartoFrio = 0, cargoServicio = 0, pagado = 0 } = {}) {
  const t  = trasladosVigentes(traslados).reduce((s, x) => s + num(x.valor), 0)
  const cf = Math.max(0, Math.round(num(cargoCuartoFrio)))
  const sv = Math.max(0, Math.round(num(cargoServicio)))
  const retenido = t + cf + sv
  const p = num(pagado)
  return {
    traslados: t,
    cuartoFrio: cf,
    servicio: sv,
    retenido,
    pagado: p,
    aFavor:    Math.max(0, p - retenido),
    porCobrar: Math.max(0, retenido - p),
  }
}

/**
 * ¿Hace falta liquidar al cancelar? Si hay un traslado vigente o ya hay plata
 * pagada, sí: hay algo que cobrar o que devolver. Si no, se cancela como siempre.
 */
export function requiereLiquidacion({ traslados = [], pagado = 0 } = {}) {
  return trasladosVigentes(traslados).length > 0 || num(pagado) > 0
}

/** Lo abonado a cada traslado: Σ PAGO_RECIBIDO atados a él (migr. 246). */
export function abonosPorTraslado(novedades = []) {
  const m = {}
  for (const n of novedades || []) {
    if (!n?.traslado_id || n.tipo_novedad !== 'PAGO_RECIBIDO') continue
    m[n.traslado_id] = (m[n.traslado_id] || 0) + num(n.valor_ajuste)
  }
  return m
}

// ── Seguimiento en el tablero (migr. 248) ────────────────────────────────────
// Los cuatro pasos que se pintan en la franja «Traslados en curso» del Kanban.
export const PASOS_TRASLADO = ['Asignado', 'Avisado', 'Recogida', 'Entregada']

const ETAPAS_TRASLADO = {
  SIN_TECNICO: { paso: 0, label: 'Sin técnico',        bg: '#FFEDD5', color: '#9A3412' },
  POR_AVISAR:  { paso: 1, label: 'Técnico sin avisar', bg: '#FEF3C7', color: '#92400E' },
  POR_RECOGER: { paso: 2, label: 'Por recoger',        bg: '#DBEAFE', color: '#1E40AF' },
  EN_CAMINO:   { paso: 3, label: 'En camino',          bg: '#E0F2FE', color: '#075985' },
  ENTREGADO:   { paso: 4, label: 'Entregada',          bg: '#DCFCE7', color: '#166534' },
}

/**
 * En qué va un traslado, para el tablero. `paso` = cuántos de PASOS_TRASLADO
 * están cumplidos. `atrasado`: tenía hora programada, ya pasó y nadie la recogió.
 * `sin_registro_aviso` (lo pone la lectura cuando la 248 no está aplicada): no se
 * sabe si se avisó, así que no se acusa a nadie de «sin avisar».
 */
export function etapaTraslado(t, ahoraMs = Date.now()) {
  let clave
  if (t?.estado === 'REALIZADO')  clave = 'ENTREGADO'
  else if (t?.recogido_en)        clave = 'EN_CAMINO'
  else if (!t?.tecnico_id)        clave = 'SIN_TECNICO'
  else if (!t.avisado_en && !t.sin_registro_aviso) clave = 'POR_AVISAR'
  else                            clave = 'POR_RECOGER'
  const prog = t?.fecha_programada ? new Date(t.fecha_programada).getTime() : NaN
  const atrasado = ETAPAS_TRASLADO[clave].paso < 3 && Number.isFinite(prog) && prog < ahoraMs
  return { clave, ...ETAPAS_TRASLADO[clave], atrasado }
}

/**
 * Texto del WhatsApp al técnico (wa.me, lo manda el coordinador). Sin tildes ni
 * emojis, como el de «Notificar técnico» del servicio. NO habla de cobro: el
 * traslado se le cobra a la familia desde coordinación, no en la app del técnico.
 * @param {{ t, mascota, especie, pesoKg, cliente, contacto, programado, fecha }} d
 */
export function mensajeAvisoTraslado({ t, mascota, especie, pesoKg, cliente, contacto, programado, fecha } = {}) {
  const tipo = TIPOS_TRASLADO[t?.tipo]?.label || 'Traslado'
  const fueraDeBogota = t?.ciudad && sinTildes(t.ciudad) !== 'bogota'
  return [
    'Camino al Cielo - Traslado asignado',
    fecha ? `Fecha: ${fecha}` : null,
    '',
    'Se le ha asignado un traslado con los siguientes datos:',
    '',
    `Tipo: ${tipo}`,
    `Mascota: ${mascota || 'Por confirmar'}${especie ? ` (${especie})` : ''}${num(pesoKg) > 0 ? ` - ${num(pesoKg)} kg` : ''}`,
    cliente ? `Propietario: ${cliente}` : null,
    contacto ? `Contacto: ${contacto}` : null,
    '',
    `Recoger en: ${t?.origen || 'Por confirmar'}`,
    `Entregar en: ${t?.destino || 'Por confirmar'}${fueraDeBogota ? `, ${t.ciudad}` : ''}`,
    programado ? `Programado: ${programado}` : null,
    t?.motivo ? `Motivo: ${t.motivo}` : null,
    '',
    'Lo encuentra en la aplicacion, pestana Recogidas: marque cuando recoja a la mascota y cuando la entregue.',
    '',
    'Camino al Cielo',
  ].filter(l => l !== null).join('\n')
}

/** Nombre del traslado para conceptos de pago y chips. */
export function nombreTraslado(t) {
  const tipo = TIPOS_TRASLADO[t?.tipo]?.corto || 'Traslado'
  return `Traslado · ${tipo}${t?.destino ? ` → ${t.destino}` : ''}`
}
