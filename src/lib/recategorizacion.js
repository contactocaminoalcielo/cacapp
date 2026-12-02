// src/lib/recategorizacion.js — lectura de una RECATEGORIZACIÓN por peso/especie
//
// REPORTE ORBIT 1-dic-2026 (Gestión / Tablero): «identificar y verificar los
// cambios de peso». Hasta aquí la etiqueta solo decía "⚖ Recategorizado por
// peso" y el detalle era una frase libre con el valor; nadie veía DE QUÉ rango
// a QUÉ rango se movió la mascota, que es justo lo que hay que validar.
//
// Desde la migración 241 la novedad RECATEGORIZACION_PESO guarda el detalle
// estructurado en `recategorizacion` (jsonb) y su validación en
// `revisado_en`/`revisado_por`. Las novedades viejas no lo tienen: de ellas solo
// se puede leer el peso nuevo del texto (formato fijo de aplicarRecalculoPorPeso)
// y el valor antes/después de la traza (migr. 089). Lo que no está, NO se
// inventa: la etiqueta cae al texto de siempre.
//
// Módulo PURO (sin supabase) para poder probarlo con `node --test`.
import { fmt } from './utils.js'

/**
 * ¿Esta novedad de recategorización solo movió la COMISIÓN, sin tocar el precio?
 *
 * Su texto trae "comisión X → Y" y ninguna línea de valor. Importa porque decir
 * "recategorizado por peso" cuando el precio no se movió mandó a investigar a un
 * gato de 6,16 kg, cuya tarifa FELINO es plana desde 1 kg y por lo tanto nunca
 * pudo cambiar con el peso (ORION, ago-2026).
 *
 * El criterio es por TEXTO a propósito: así también acierta con las novedades ya
 * guardadas, que se escribieron todas con el mismo encabezado engañoso. La
 * migración 241 usa EXACTAMENTE esta regla en SQL para no avisar de éstas.
 *
 * (Vivía en lib/servicios.js; se mudó aquí para poder probarla. servicios.js la
 * reexporta, así que Gestión, Kanban y Finanzas siguen usando la misma.)
 */
export function esRecatSoloComision(descripcion) {
  const d = descripcion || ''
  return /comisi/i.test(d) && !/valor/i.test(d)
}

/** '11-20KG' → '11-20 kg' · 'PETIT' → 'Petit (<1 kg)' · 'FELINO' → 'Felino (tarifa fija)'. */
export function etiquetaRango(codigo) {
  if (!codigo) return null
  const c = String(codigo).toUpperCase()
  if (c === 'PETIT')  return 'Petit (<1 kg)'
  if (c === 'FELINO') return 'Felino (tarifa fija)'
  const m = /^(\d+)-(\d+)KG$/.exec(c)
  return m ? `${m[1]}-${m[2]} kg` : String(codigo)
}

/** 12.5 → '12,5 kg' (como se escribe en Colombia; sin ceros de sobra). */
export function fmtKg(kg) {
  const n = Number(kg)
  if (!Number.isFinite(n) || n <= 0) return null
  return `${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })} kg`
}

/**
 * El rango que se le COBRÓ al servicio, leído de su `valor_plan`: la única banda
 * de su plan cuyo precio es exactamente ése.
 *
 * Es la mejor respuesta a "¿en qué rango estaba?" porque es lo que se facturó,
 * no lo que dice la ficha (que el técnico pudo haber pisado con la báscula). Si
 * el precio no corresponde a NINGUNA banda (un `valor_plan` corrupto, como los
 * 139.000 repetidos de la alerta de cuarto frío) o a MÁS DE UNA (dos bandas con
 * el mismo precio), devuelve null: adivinar sería peor que no decir.
 *
 * @param {Array<{plan_id, rango_nombre, precio}>} filas  catálogo `planes_precios`
 */
export function rangoPorPrecio(filas, planId, precio) {
  const p = Number(precio)
  if (!Array.isArray(filas) || !planId || !Number.isFinite(p) || p <= 0) return null
  const coinciden = filas.filter(f =>
    String(f.plan_id) === String(planId) && Math.abs(Number(f.precio) - p) < 0.5)
  const nombres = [...new Set(coinciden.map(f => f.rango_nombre))]
  return nombres.length === 1 ? nombres[0] : null
}

/**
 * Cuál rango anterior mostrar cuando hay dos fuentes:
 *  · `cobrado`: la banda que corresponde al `valor_plan` viejo (lo FACTURADO);
 *  · `ficha`:   la banda del peso que tenía la ficha antes de editarla.
 *
 * Se muestra el de la FICHA (es el "rango de peso anterior" que pidió el
 * reporte) y, si el cobrado no coincide, se guardan los dos para que la
 * etiqueta diga «… (cobrado como X)»: esa diferencia es justo lo que
 * coordinación tiene que mirar (el servicio estaba facturado en otro rango).
 * Si solo se conoce uno, ése. Si ninguno, null.
 *
 * @returns {{ rangoAntes: string|null, rangoAntesCobrado: string|null, rangoAntesFicha: string|null }}
 */
export function elegirRangoAntes(cobrado, ficha) {
  const c = cobrado || null, f = ficha || null
  const difieren = !!(c && f && c !== f)
  return {
    rangoAntes:        f || c,
    rangoAntesCobrado: difieren ? c : null,
    rangoAntesFicha:   difieren ? f : null,
  }
}

/**
 * Peso nuevo escrito en el texto de la novedad. aplicarRecalculoPorPeso siempre
 * lo escribe igual: «… (Básico, 12.5 kg): valor …». Sirve para las novedades
 * anteriores a la 241, que no tienen el detalle estructurado.
 */
export function pesoDeDescripcion(descripcion) {
  const m = /,\s*([\d]+(?:[.,]\d+)?)\s*kg\)/i.exec(descripcion || '')
  if (!m) return null
  const n = parseFloat(m[1].replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** De dónde salió el recálculo (lo escribe quien llama a aplicarRecalculoPorPeso). */
export const ORIGEN_RECAT_LABEL = {
  GESTION: 'Gestión › Mascotas',
  KANBAN:  'Tablero (recalcular por peso)',
  TECNICO: 'App del técnico (báscula del cuarto frío)',
}

/**
 * El objeto que se guarda en `novedades_servicio.recategorizacion`. Solo lleva
 * lo que se sabe: un rango o un peso desconocido no se escribe, para que quien
 * lo lea no confunda "no sabemos" con un cero.
 */
export function armarRecategorizacion({
  pesoAntes, pesoDespues, rangoAntes, rangoDespues, rangoAntesCobrado, rangoAntesFicha,
  valorPlanAntes, valorPlanDespues, motivo, origen,
} = {}) {
  const out = {}
  const num = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null }
  if (num(pesoAntes) != null)        out.peso_antes_kg      = num(pesoAntes)
  if (num(pesoDespues) != null)      out.peso_despues_kg    = num(pesoDespues)
  if (rangoAntes)                    out.rango_antes        = rangoAntes
  if (rangoDespues)                  out.rango_despues      = rangoDespues
  // Solo cuando el rango cobrado y el de la ficha NO coinciden (elegirRangoAntes).
  if (rangoAntesCobrado)             out.rango_antes_cobrado = rangoAntesCobrado
  if (rangoAntesFicha)               out.rango_antes_ficha   = rangoAntesFicha
  if (num(valorPlanAntes) != null)   out.valor_plan_antes   = num(valorPlanAntes)
  if (num(valorPlanDespues) != null) out.valor_plan_despues = num(valorPlanDespues)
  if (motivo)                        out.motivo             = motivo
  if (origen)                        out.origen             = origen
  return out
}

/**
 * Todo lo que se sabe de UNA novedad de recategorización, venga de la 241
 * (estructurado) o de antes (texto + traza de valor).
 *
 * @param {{ id?, descripcion?, recategorizacion?, valor_antes?, valor_despues?,
 *           revisado_en?, revisor?: {nombre, apellido}, created_at? }} nov
 */
export function infoRecategorizacion(nov) {
  if (!nov) return null
  const r   = nov.recategorizacion || {}
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null }
  const soloComision = esRecatSoloComision(nov.descripcion)
  const revisor = nov.revisor
    ? `${nov.revisor.nombre || ''} ${nov.revisor.apellido || ''}`.trim() || null
    : null
  return {
    id:               nov.id ?? null,
    soloComision,
    rangoAntes:       r.rango_antes || null,
    rangoDespues:     r.rango_despues || null,
    rangoAntesCobrado: r.rango_antes_cobrado || null,
    pesoAntes:        num(r.peso_antes_kg),
    pesoDespues:      num(r.peso_despues_kg) ?? pesoDeDescripcion(nov.descripcion),
    valorAntes:       num(nov.valor_antes),
    valorDespues:     num(nov.valor_despues),
    valorPlanAntes:   num(r.valor_plan_antes),
    valorPlanDespues: num(r.valor_plan_despues),
    motivo:           r.motivo || (/especie/i.test(nov.descripcion || '') ? 'especie' : 'peso'),
    origen:           r.origen || null,
    // `estructurado` = nació con la 241 (trae `recategorizacion`, aunque sea
    // `{sin_detalle: true}`, que pone la DB cuando la insertó un bundle viejo).
    // Ésas se validan; las anteriores a la 241 (NULL) no se ofrecen.
    estructurado:     !!nov.recategorizacion,
    sinDetalle:       !!r.sin_detalle,
    revisadoEn:       nov.revisado_en || null,
    revisor,
    creadaEn:         nov.created_at || null,
  }
}

/** '1-10 kg → 11-20 kg' · '→ 11-20 kg' (sin el anterior) · null (sin datos). */
export function textoCambioRango(info) {
  if (!info) return null
  const a = etiquetaRango(info.rangoAntes)
  const d = etiquetaRango(info.rangoDespues)
  const cobrado = info.rangoAntesCobrado && info.rangoAntesCobrado !== info.rangoAntes
    ? ` (cobrado como ${etiquetaRango(info.rangoAntesCobrado)})` : ''
  if (a && d) return (a === d ? `${d} (mismo rango)` : `${a} → ${d}`) + cobrado
  if (d) return `→ ${d}`
  return null
}

/** '10,5 kg → 12,3 kg' · '→ 12,3 kg' · null. */
export function textoCambioPeso(info) {
  if (!info) return null
  const a = fmtKg(info.pesoAntes)
  const d = fmtKg(info.pesoDespues)
  if (a && d) return a === d ? d : `${a} → ${d}`
  if (d) return `→ ${d}`
  return null
}

/**
 * Texto corto para la etiqueta del Kanban/Gestión: «1-10 → 11-20 kg».
 * Junta los "kg" para que quepa en una tarjeta. Sin rango anterior conocido:
 * «→ 11-20 kg»; mismo rango: «11-20 kg (mismo rango)». null si no hay rangos.
 */
export function textoCortoRango(info) {
  if (!info?.rangoDespues) return null
  const corto = c => {
    const m = /^(\d+-\d+)KG$/i.exec(c || '')
    if (m) return m[1]
    if (String(c).toUpperCase() === 'PETIT')  return 'Petit'
    if (String(c).toUpperCase() === 'FELINO') return 'Felino'
    return c
  }
  const ambosKg = /KG$/i.test(info.rangoDespues) && (!info.rangoAntes || /KG$/i.test(info.rangoAntes))
  const sufijo  = ambosKg ? ' kg' : ''
  if (!info.rangoAntes) return `→ ${corto(info.rangoDespues)}${sufijo}`
  if (info.rangoAntes === info.rangoDespues) return `${corto(info.rangoDespues)}${sufijo} (mismo rango)`
  return `${corto(info.rangoAntes)} → ${corto(info.rangoDespues)}${sufijo}`
}

/**
 * Las líneas del detalle (tooltip de la etiqueta, aviso al equipo): rango, peso,
 * valor del plan y valor a cobrar, cada una solo si se conoce.
 */
export function lineasRecategorizacion(info) {
  if (!info) return []
  const out = []
  const rango = textoCambioRango(info)
  if (rango) out.push(`Rango: ${rango}`)
  const peso = textoCambioPeso(info)
  if (peso) out.push(`Peso: ${peso}`)
  if (info.valorPlanAntes != null && info.valorPlanDespues != null)
    out.push(`Valor del plan: ${fmt(info.valorPlanAntes)} → ${fmt(info.valorPlanDespues)}`)
  if (info.valorAntes != null && info.valorDespues != null)
    out.push(`Valor a cobrar: ${fmt(info.valorAntes)} → ${fmt(info.valorDespues)}`)
  if (info.origen && ORIGEN_RECAT_LABEL[info.origen]) out.push(`Desde: ${ORIGEN_RECAT_LABEL[info.origen]}`)
  return out
}

/**
 * Mensaje OPCIONAL al propietario (David, 2-dic): no sale automático. Coordinación
 * lo abre por wa.me desde el historial de valor, ya validada la recategorización,
 * y lo revisa en WhatsApp antes de enviarlo. Usa el texto de la plantilla
 * propuesta en NOCHE_1 y omite lo que no se conozca en vez de inventarlo.
 * El rango anterior es el COBRADO cuando difiere de la ficha: es lo que la familia pagó.
 */
export function mensajeAvisoPropietario({ info, cliente, mascota, plan }) {
  if (!info) return ''
  const nombre = String(cliente || '').trim().split(/\s+/)[0] || ''
  const masc   = String(mascota || '').trim() || 'tu mascota'
  const kg     = fmtKg(info.pesoDespues)
  const nuevo  = etiquetaRango(info.rangoDespues)
  const antes  = etiquetaRango(info.rangoAntesCobrado || info.rangoAntes)
  const vA = info.valorAntes ?? info.valorPlanAntes
  const vD = info.valorDespues ?? info.valorPlanDespues

  const partes = [`Hola${nombre ? ` ${nombre}` : ''}, te escribimos de Camino al Cielo sobre el servicio de ${masc}.`]
  let pesaje = ''
  if (kg) {
    pesaje = `Al pesar a ${masc} en nuestras instalaciones registramos ${kg}`
    if (nuevo) pesaje += `, lo que corresponde al rango de ${nuevo}${plan ? ` del plan ${plan}` : ''}`
  } else if (nuevo) {
    pesaje = `Al pesar a ${masc} en nuestras instalaciones su peso corresponde al rango de ${nuevo}${plan ? ` del plan ${plan}` : ''}`
  }
  if (pesaje) {
    if (antes && antes !== nuevo) pesaje += ` (antes estaba en el rango de ${antes})`
    partes.push(pesaje + '.')
  }
  if (vA != null && vD != null && vA !== vD) {
    partes.push(`${pesaje ? 'Por eso el' : 'El'} valor del servicio se ajustó de ${fmt(vA)} a ${fmt(vD)}.`)
  }
  partes.push('Si tienes alguna duda, responde este mensaje y con gusto te ayudamos.')
  return partes.join(' ')
}
