/**
 * Ingresos ADICIONALES del técnico (migración 244) — reglas puras, sin red.
 *
 * Un ingreso adicional es plata que el técnico recibe en la calle y que NO es
 * del servicio que está atendiendo: el saldo viejo de otro servicio, la cartera
 * de una veterinaria, un abono suelto. Antes no tenía dónde quedar: metida en
 * el recibo del día inflaba ese servicio (SOBREPAGO o un COMPLETO falso); sin
 * registrar, el efectivo existía en su bolsillo y en ningún cuadre.
 *
 * Reglas (las mismas del resto del cuadre, no se inventa nada):
 *   · NUNCA toca valor_total / valor_pagado / estado_pago de ningún servicio.
 *     El servicio y la veterinaria son solo REFERENCIA; coordinación aplica la
 *     plata en Cartera si corresponde.
 *   · Solo el EFECTIVO es plata que el técnico debe entregar; lo demás entró a
 *     la cuenta de la empresa.
 *   · Todo lo que no sea efectivo exige soporte (la DB también lo exige).
 *
 * Este módulo es la fuente única de esas reglas para TecnicoApp y Finanzas, y
 * lo prueban `tests/ingresos-adicionales.test.mjs`. La DB repite las mismas
 * validaciones en `registrar_ingreso_adicional`: si se cambia una, la otra.
 */

export const TIPOS_INGRESO = [
  { key: 'SALDO_SERVICIO',      label: 'Saldo de otro servicio',  ayuda: 'Un cliente pagó lo que debía de un servicio anterior.' },
  { key: 'CARTERA_VETERINARIA', label: 'Cartera de veterinaria',  ayuda: 'Una veterinaria pagó servicios pendientes.' },
  { key: 'ABONO',               label: 'Abono',                   ayuda: 'Un pago parcial que no es del servicio de hoy.' },
  { key: 'OTRO',                label: 'Otro',                    ayuda: 'Cualquier otra plata que te entregaron.' },
]

// Los mismos seis medios del recibo (METODOS_PAGO de TecnicoApp y el CHECK de
// la tabla). EFECTIVO es el único que el técnico entrega en el cuadre.
export const METODOS_INGRESO = ['EFECTIVO', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'OTRO']

// Tope de digitación (también CHECK en la tabla): un cero de más le subiría en
// silencio el efectivo que debe entregar.
export const VALOR_MAXIMO_INGRESO = 20_000_000
export const CONCEPTO_MINIMO = 5

export const ESTADOS_INGRESO = {
  REGISTRADO: { label: 'Por validar',  color: '#B45309', bg: '#FEF3C7' },
  VALIDADO:   { label: 'Validado',     color: '#15803D', bg: '#DCFCE7' },
  ANULADO:    { label: 'Anulado',      color: '#6B7280', bg: '#F3F4F6' },
  CUADRADO:   { label: 'Cuadrado',     color: '#6D28D9', bg: '#EDE9FE' },
}

export function etiquetaTipoIngreso(tipo) {
  return TIPOS_INGRESO.find(t => t.key === tipo)?.label || 'Otro'
}

/** Todo lo que no es efectivo necesita el comprobante (también OTRO). */
export function exigeSoporte(metodo) {
  return String(metodo || '').toUpperCase() !== 'EFECTIVO'
}

/** "150.000", "$ 150.000", "150000" → 150000. Vacío o basura → 0. */
export function valorNumerico(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : 0
  const limpio = String(v ?? '').replace(/[^\d]/g, '')
  return limpio ? Number(limpio) : 0
}

/**
 * Valida el formulario. Devuelve el texto del primer error (para mostrarlo tal
 * cual) o null si se puede guardar.
 */
export function validarIngreso(f = {}) {
  const valor = valorNumerico(f.valor)
  if (valor <= 0) return 'Escribe el valor que recibiste.'
  if (valor > VALOR_MAXIMO_INGRESO) return 'Ese valor parece un error de digitación. Revísalo.'
  if (!TIPOS_INGRESO.some(t => t.key === f.tipo)) return 'Elige de qué es esta plata.'
  if (!METODOS_INGRESO.includes(String(f.metodo || '').toUpperCase())) return 'Elige el medio de pago.'
  if (String(f.concepto || '').trim().length < CONCEPTO_MINIMO)
    return 'Explica el concepto: quién pagó y de qué.'
  if (exigeSoporte(f.metodo) && !f.soportePath)
    return `Un pago por ${String(f.metodo).toUpperCase()} necesita el comprobante adjunto.`
  if (f.subiendoSoporte) return 'Espera a que termine de subir el comprobante.'
  return null
}

/** Estado que se muestra: un ingreso en un cuadre CERRADO ya está cuadrado. */
export function estadoVisibleIngreso(ing) {
  if (!ing) return 'REGISTRADO'
  if (ing.estado === 'ANULADO') return 'ANULADO'
  if (ing.cuadre_id) return 'CUADRADO'
  return ing.estado === 'VALIDADO' ? 'VALIDADO' : 'REGISTRADO'
}

/** ¿Puede anularlo quien lo mira? El técnico, solo los suyos sin validar. */
export function puedeAnularIngreso(ing, { esCoordinacion = false, personalId = null } = {}) {
  if (!ing || ing.estado === 'ANULADO' || ing.cuadre_id) return false
  if (esCoordinacion) return true
  return ing.estado === 'REGISTRADO' && ing.tecnico_id === personalId
}

/** Fila de cuadre que es un ingreso adicional (no un servicio). */
export function esFilaIngreso(it) {
  return !!(it && (it.es_ingreso_adicional || it.ingreso_adicional_id))
}

/**
 * Lo que suman los ingresos adicionales dentro de un cuadre, separado de lo
 * recogido por servicios. El cuadre ya los trae dentro de efectivo/digital
 * (así `dinero_a_entregar` no cambia de fórmula); esto es para mostrarlos como
 * línea aparte y para restarlos de «Total recogido (servicios)».
 */
export function resumenIngresosCuadre(items = []) {
  let total = 0, efectivo = 0, digital = 0, n = 0
  for (const it of items || []) {
    if (!esFilaIngreso(it)) continue
    n += 1
    total    += Number(it.total_cobrado) || 0
    efectivo += Number(it.efectivo) || 0
    digital  += Number(it.digital) || 0
  }
  return { n, total, efectivo, digital }
}

/**
 * Qué ingresos pendientes de cuadrar NO están en el borrador abierto, y cuáles
 * del borrador se anularon después de generarlo. Las dos cosas se arreglan con
 * «Actualizar cuadre»; la segunda, además, bloquea el cierre en la DB.
 *   ingresos: lista de tecnico_ingresos_adicionales del técnico
 *   items:    cuadre_items del borrador abierto
 *   hasta:    fecha_hasta del borrador ('YYYY-MM-DD')
 */
export function desfaseIngresosBorrador(ingresos = [], items = [], hasta = null) {
  const enBorrador = new Set((items || []).filter(esFilaIngreso).map(it => it.ingreso_adicional_id))
  const faltan = [], anulados = []
  for (const ing of ingresos || []) {
    if (ing.cuadre_id) continue
    if (ing.estado === 'ANULADO') {
      if (enBorrador.has(ing.id)) anulados.push(ing)
      continue
    }
    if (!enBorrador.has(ing.id) && (!hasta || String(ing.fecha) <= String(hasta))) faltan.push(ing)
  }
  return { faltan, anulados }
}
