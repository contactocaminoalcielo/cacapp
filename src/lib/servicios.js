// src/lib/servicios.js — helpers de edición de servicios (quitar ítems / ajustes de cobro)
import { db, dbIn, dbTodo } from '@/lib/supabase'
import { fmt } from '@/lib/utils'
import { esRecatSoloComision, infoRecategorizacion } from '@/lib/recategorizacion'
import { nombreTraslado } from '@/lib/trasladosCalculo'

// ── Trazabilidad del VALOR del servicio (migración 089) ────────────────────
// El valor se mueve desde varios lados y antes cada uno dejaba —cuando dejaba—
// una frase distinta en texto libre; el interruptor de comisión de Gestión no
// dejaba nada y el valor cambiaba en silencio. Estos dos helpers son el par:
// `trazaValor` para ESCRIBIR el antes/después en la novedad, y
// `trazaValorServicio` para LEER la cadena y mostrarla en la parte de pago.

export const MOTIVO_VALOR_LABEL = {
  PESO:         'Recálculo por peso',
  PLAN:         'Cambio de plan',
  ADICIONAL:    'Adicional agregado',
  ITEM_QUITADO: 'Ítem retirado',
  COMISION:     'Comisión de la veterinaria',
  CORRECCION:   'Corrección manual',
}

/**
 * Campos de traza para incrustar en un insert de `novedades_servicio`.
 * Devuelve `{}` cuando el valor no se movió: una novedad que no cambia plata no
 * ensucia la cadena (y el CHECK de la 089 exige antes/después en pareja).
 */
export function trazaValor(antes, despues, motivo) {
  const a = Number(antes)
  const d = Number(despues)
  if (!Number.isFinite(a) || !Number.isFinite(d) || Math.abs(d - a) < 0.5) return {}
  return { valor_antes: a, valor_despues: d, motivo_valor: motivo }
}

// ── Concepto del pago (migración 174) ───────────────────────────────────────
// Un abono puede ser de un concepto concreto (el Memopet adicional) y no del
// saldo general. La novedad PAGO_RECIBIDO lo dice en `concepto_pago` y, si es
// un ítem, en `servicio_recordatorio_id`. Lo abonado a cada ítem se DERIVA
// sumando esas novedades: nada se marca en el ítem, así que nada se queda viejo.

/**
 * Adicionales con precio del servicio, con lo que ya se les abonó.
 * Best-effort: si la 174 aún no está aplicada, `abonado` sale en 0.
 * Los traslados (migr. 246) salen al final con id 'traslado:<uuid>', tipo 'TRASLADO' y trasladoId.
 * @returns {Promise<Array<{ id, nombre, precio, abonado, pendiente, tipo?, trasladoId? }>>}
 */
export async function conceptosPagoServicio(servicioId) {
  if (!servicioId) return []
  const { data: items, error } = await db.from('servicio_recordatorios')
    .select('id, cantidad, precio_cobrado, created_at, recordatorios(nombre)')
    .eq('servicio_id', servicioId)
    .eq('origen', 'ADICIONAL')
    .gt('precio_cobrado', 0)
    .order('created_at', { ascending: true })
  if (error) throw error

  // Traslados con valor (migr. 246): también son conceptos. Best-effort: sin la
  // 246 la tabla no existe y simplemente no aparecen.
  const { data: traslados } = await db.from('servicio_traslados')
    .select('id, tipo, destino, valor, created_at')
    .eq('servicio_id', servicioId)
    .neq('estado', 'ANULADO')
    .gt('valor', 0)
    .order('created_at', { ascending: true })
  if (!items?.length && !traslados?.length) return []

  const abonado = {}, abonadoTraslado = {}
  const { data: pagos } = await db.from('novedades_servicio')
    .select('servicio_recordatorio_id, valor_ajuste')
    .eq('servicio_id', servicioId)
    .eq('tipo_novedad', 'PAGO_RECIBIDO')
    .not('servicio_recordatorio_id', 'is', null)
  for (const p of pagos || [])
    abonado[p.servicio_recordatorio_id] = (abonado[p.servicio_recordatorio_id] || 0) + (Number(p.valor_ajuste) || 0)
  if (traslados?.length) {
    const { data: pt } = await db.from('novedades_servicio')
      .select('traslado_id, valor_ajuste')
      .eq('servicio_id', servicioId)
      .eq('tipo_novedad', 'PAGO_RECIBIDO')
      .not('traslado_id', 'is', null)
    for (const p of pt || [])
      abonadoTraslado[p.traslado_id] = (abonadoTraslado[p.traslado_id] || 0) + (Number(p.valor_ajuste) || 0)
  }

  const deTraslados = (traslados || []).map(t => {
    const precio = Number(t.valor) || 0
    const pagado = abonadoTraslado[t.id] || 0
    return {
      id:        `traslado:${t.id}`,
      trasladoId: t.id,
      tipo:      'TRASLADO',
      nombre:    nombreTraslado(t),
      precio,
      abonado:   pagado,
      pendiente: Math.max(0, precio - pagado),
    }
  })

  return (items || []).map(it => {
    const precio = Number(it.precio_cobrado) || 0
    const pagado = abonado[it.id] || 0
    return {
      id:        it.id,
      nombre:    (it.recordatorios?.nombre || 'Adicional') + ((it.cantidad || 1) > 1 ? ` × ${it.cantidad}` : ''),
      precio,
      abonado:   pagado,
      pendiente: Math.max(0, precio - pagado),
    }
  }).concat(deTraslados)
}

/**
 * Inserta una novedad que puede llevar el concepto del pago.
 * 🪤 Si el frontend llega a producción antes que la 174, PostgREST rechaza las
 * columnas nuevas (PGRST204 / 42703) y el pago se quedaría SIN novedad — el agujero
 * que cerró el 21-sep. Se reintenta sin ellas: el concepto igual va escrito
 * en la descripción.
 */
export async function insertarNovedadPago(fila, columnas) {
  const insertar = f => columnas
    ? db.from('novedades_servicio').insert(f).select(columnas)
    : db.from('novedades_servicio').insert(f)
  const res = await insertar(fila)
  if (!['PGRST204', '42703'].includes(res.error?.code)) return res
  // eslint-disable-next-line no-unused-vars
  const { servicio_recordatorio_id, concepto_pago, traslado_id, ...sinConcepto } = fila
  return insertar(sinConcepto)
}

/**
 * Cadena de cambios de valor de un servicio, de más viejo a más nuevo.
 * Best-effort: ante error devuelve [] (nunca tumba la vista de pago).
 */
export async function trazaValorServicio(servicioId) {
  if (!servicioId) return []
  try {
    const consulta = cols => db.from('novedades_servicio')
      .select(cols)
      .eq('servicio_id', servicioId)
      .not('valor_antes', 'is', null)
      // Desempate por id OBLIGATORIO: dos novedades pueden compartir created_at
      // al milisegundo (dos ofertas aceptadas en el mismo envío del portal), y
      // sin él el orden que devuelve PostgREST no es estable. La cadena se
      // renderizaría al revés y aparecerían dos saltos "sin registrar" que no
      // existen. Es el mismo orden con el que se armó el backfill.
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    const BASE = 'id, tipo_novedad, descripcion, motivo_valor, valor_antes, valor_despues, created_at, personal:registrado_por(nombre, apellido)'
    // Rango antes/después y validación de la recategorización (migr. 241). Si la
    // 241 aún no está aplicada se reintenta sin esas columnas: la cadena de
    // valor no puede desaparecer por una columna nueva.
    let { data, error } = await consulta(`${BASE}, recategorizacion, revisado_en, revisor:revisado_por(nombre, apellido)`)
    if (error) ({ data, error } = await consulta(BASE))
    if (error) throw error
    return data || []
  } catch { return [] }
}

// `esRecatSoloComision` vive en lib/recategorizacion.js (módulo puro, con
// pruebas); se reexporta aquí para que Gestión/Kanban y el modal de Finanzas
// sigan usando exactamente la misma regla — tener dos copias de una cuenta que
// se desvían es justo lo que causó el bug de ORION.
export { esRecatSoloComision }

// Detecta qué servicios fueron RECATEGORIZADOS (cambio de plan o recálculo de
// precio por peso), leyendo novedades_servicio. Para mostrar una etiqueta de
// alerta en la mascota. Devuelve { [servicioId]: { plan, peso, detallePlan,
// detallePeso, soloComision, info, porValidar, novedadId } }. Best-effort: ante
// error devuelve {} (no rompe la vista).
//   · plan → hay novedad CAMBIO_PLAN. Detalle = la nota "Plan cambiado: X → Y".
//   · peso → hay novedad RECATEGORIZACION_PESO (migración 075; solo la escriben
//     los recálculos NUEVOS — los históricos por peso no dejaron rastro).
//   · info → rango/peso/valor antes y después de la recategorización de PRECIO
//     más reciente (lib/recategorizacion.js; el rango solo desde la migr. 241).
//   · porValidar → hay alguna recategorización de precio con el detalle de la
//     241 que nadie de coordinación ha validado todavía.
const COLS_RECAT_BASE = 'id, servicio_id, tipo_novedad, descripcion, created_at, valor_antes, valor_despues'
const COLS_RECAT_241  = `${COLS_RECAT_BASE}, recategorizacion, revisado_en`

export async function recategorizacionesPorServicio(servicioIds) {
  const ids = [...new Set((servicioIds || []).filter(Boolean))]
  if (!ids.length) return {}
  try {
    // 🩸 Con listas grandes NO se filtra por id. El Kanban pasa TODOS los
    // servicios desde FECHA_CORTE (~2.100): con `dbIn` eran ~35 lotes de 60 ×
    // 2 consultas, EN SERIE, en cada recarga del tablero — 9.700 peticiones por
    // hora a `novedades_servicio` el 9-dic-2026, la mayor fuente de tráfico de
    // Orbit. En toda la base hay ~220 marcadores y ~90 notas de cambio de plan:
    // se traen por TIPO (idx_novedades_tipo_servicio; 4 ms y 38 ms) en 1-2
    // peticiones y se filtran aquí. Las listas cortas (ficha, Gestión,
    // Finanzas) siguen por id.
    const porTipo = ids.length > 120
    const idSet = new Set(ids)
    const leer = (select, filtro) => porTipo
      ? dbTodo(() => filtro(db.from('novedades_servicio').select(select))
          .order('created_at', { ascending: false }).order('id', { ascending: false }))
          .then(rs => rs.filter(r => idSet.has(r.servicio_id)))
      : dbIn('novedades_servicio', select, 'servicio_id', ids,
          q => filtro(q).order('created_at', { ascending: false }).order('id', { ascending: false }))
    const marcadores = cols => leer(cols, q => q.in('tipo_novedad', ['CAMBIO_PLAN', 'RECATEGORIZACION_PESO']))
    // 🪤 Si el frontend llega antes que la 241, pedir sus columnas revienta la
    // consulta entera y TODAS las etiquetas desaparecerían. Se reintenta con las
    // de siempre: la etiqueta vuelve a ser la de antes, sin rango.
    const markersP = marcadores(COLS_RECAT_241).catch(() => marcadores(COLS_RECAT_BASE))
    const [markers, planNotas] = await Promise.all([
      markersP,
      leer('id, servicio_id, descripcion, created_at',
        q => q.eq('tipo_novedad', 'NOTA').ilike('descripcion', 'Plan cambiado:%')),
    ])
    const out = {}
    const rec = id => out[id] || (out[id] = {
      plan: false, peso: false, detallePlan: null, detallePeso: null, soloComision: false,
      info: null, porValidar: false, novedadId: null,
    })
    for (const r of markers) {
      const e = rec(r.servicio_id)
      if (r.tipo_novedad === 'CAMBIO_PLAN') e.plan = true
      else if (r.tipo_novedad === 'RECATEGORIZACION_PESO') {
        const soloCom = esRecatSoloComision(r.descripcion)
        if (!e.peso) {
          // `markers` viene ordenado desc, así que el primero es el más reciente:
          // es el que se muestra en el tooltip.
          e.peso = true; e.detallePeso = r.descripcion; e.soloComision = soloCom
        } else if (!soloCom) {
          // Si ALGUNA movió el precio, manda la etiqueta de peso: es la señal
          // fuerte y no puede quedar tapada por una recalculación de comisión
          // posterior.
          e.soloComision = false
        }
        if (!soloCom) {
          // La más reciente que movió el PRECIO es la que da el rango de la
          // etiqueta (una de solo comisión no cambia de rango).
          if (!e.info) {
            e.info = infoRecategorizacion(r)
            e.novedadId = r.id
            if (r.descripcion) e.detallePeso = r.descripcion
          }
          if (r.recategorizacion && !r.revisado_en) e.porValidar = true
        }
      }
    }
    for (const n of planNotas) {
      const e = rec(n.servicio_id)
      e.plan = true
      if (!e.detallePlan) e.detallePlan = n.descripcion   // la más reciente (viene ordenada desc)
    }
    return out
  } catch (_) {
    return {}
  }
}

/**
 * Servicios con alguna recategorización PENDIENTE de validar (migr. 241): la
 * bandeja «⚖ Por validar» de Gestión › Historial, adonde lleva el aviso de la
 * campana. Mismo criterio que el índice parcial `idx_novedades_recat_por_validar`
 * y que la chapa de la etiqueta: tipo RECATEGORIZACION_PESO, `recategorizacion`
 * presente (nació con la 241; las de solo comisión y las históricas la tienen
 * en NULL) y sin `revisado_en`.
 *
 * Devuelve los ids de servicio, de la recategorización más reciente a la más
 * vieja, como mucho `tope` (van a un `.in('id', …)` en la URL: con cientos de
 * uuids PostgREST responde 414 — ver feedback_postgrest_url_414). `truncado`
 * avisa si hubo más.
 * @returns {Promise<{ ids: string[], truncado: boolean }>}
 */
export async function idsServiciosRecatPorValidar(tope = 150) {
  const filas = await dbTodo(() => db.from('novedades_servicio')
    .select('id, servicio_id')
    .eq('tipo_novedad', 'RECATEGORIZACION_PESO')
    .is('revisado_en', null)
    .not('recategorizacion', 'is', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false }))
  const ids = [...new Set(filas.map(f => f.servicio_id).filter(Boolean))]
  return { ids: ids.slice(0, tope), truncado: ids.length > tope }
}

// Recalcula estado_pago de forma consistente con el resto del sistema
// (misma fórmula que usa Gestión › Historial).
export function calcularEstadoPago(total, pagado) {
  const t = total || 0
  const p = pagado || 0
  if (t > 0 && p >= t) return 'COMPLETO'
  if (p > 0) return 'PARCIAL'
  return 'PENDIENTE'
}

// Monto a descontar sugerido para un ítem (editable por el coordinador).
export function precioSugeridoItem(item) {
  if (!item) return 0
  if (item.precio_cobrado != null) return item.precio_cobrado
  return item.recordatorios?.precio_base || 0
}

/**
 * Quita un ítem de un servicio (o aplica un ajuste manual a la baja) y reduce
 * el valor a cobrar. Deja traza en novedades_servicio.
 *
 * - Si `item` viene, se marca su fila servicio_recordatorios como REMOVIDO
 *   (valor ya soportado y filtrado en todo el sistema).
 * - Si no viene `item` (ajuste manual de un adicional registrado al inicio que
 *   no es fila), solo se baja el valor con su traza.
 *
 * `valor_total` es el dinero autoritativo del cuadre; bajarlo reduce
 * automáticamente "a cobrar/a recoger" al regenerar el cuadre. `valor_plan` y
 * `valor_adicionales` son desglose informativo y se ajustan para que cuadre.
 * `comision_aliado` NO se recalcula (fuera de alcance).
 *
 * @returns { nuevoTotal, nuevoEstadoPago, saldo, novedad }
 */
export async function quitarItemServicio({ servicio, item = null, monto, motivo = '', personalId = null }) {
  const descuento = Math.max(0, parseFloat(monto) || 0)

  // Leer los valores autoritativos en DB (no confiar en el estado local del
  // caller para no pisar valor_plan/valor_adicionales con datos incompletos).
  const { data: cur, error: curErr } = await db.from('servicios')
    .select('valor_total, valor_pagado, valor_plan, valor_adicionales')
    .eq('id', servicio.id).maybeSingle()
  if (curErr) throw curErr

  const valorTotal = cur?.valor_total || 0
  const pagado     = cur?.valor_pagado || 0
  const nuevoTotal = Math.max(0, valorTotal - descuento)
  const nuevoEstadoPago = calcularEstadoPago(nuevoTotal, pagado)

  // 1. Marcar el ítem como REMOVIDO (si es una fila real)
  if (item?.id) {
    const { error } = await db.from('servicio_recordatorios')
      .update({ origen: 'REMOVIDO' })
      .eq('id', item.id)
    if (error) throw error
  }

  // 2. Actualizar el servicio (valor + desglose + estado de pago)
  const upd = { valor_total: nuevoTotal, estado_pago: nuevoEstadoPago }
  if (descuento > 0) {
    // Ítem del plan → baja valor_plan; adicional o ajuste manual → baja valor_adicionales
    if (item && item.origen !== 'ADICIONAL') {
      if (cur?.valor_plan != null) upd.valor_plan = Math.max(0, cur.valor_plan - descuento)
    } else if (cur?.valor_adicionales != null) {
      upd.valor_adicionales = Math.max(0, cur.valor_adicionales - descuento)
    }
  }
  const { error: svErr } = await db.from('servicios').update(upd).eq('id', servicio.id)
  if (svErr) throw svErr

  // 3. Traza en el historial del servicio
  const nombre = item?.recordatorios?.nombre || 'Adicional no listado'
  const descripcion = (item
    ? `Ítem retirado: ${nombre}.`
    : `Ajuste por adicional no tomado.`)
    + (descuento > 0 ? ` Se descuenta ${fmt(descuento)} del valor a cobrar.` : ' Sin cambio de valor.')
    + (motivo.trim() ? ` Motivo: ${motivo.trim()}.` : '')

  const { data: novInserted, error: novErr } = await db.from('novedades_servicio').insert({
    servicio_id:    servicio.id,
    tipo_novedad:   'NOTA',
    descripcion,
    valor_ajuste:   descuento > 0 ? -descuento : null,
    registrado_por: personalId,
    ...trazaValor(valorTotal, nuevoTotal, 'ITEM_QUITADO'),
  }).select('id, tipo_novedad, descripcion, valor_ajuste, created_at, personal:registrado_por(nombre, apellido)')
  if (novErr) throw novErr

  return {
    nuevoTotal,
    nuevoEstadoPago,
    saldo: nuevoTotal - pagado,
    novedad: novInserted?.[0] || null,
  }
}
