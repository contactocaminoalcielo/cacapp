// El arte real de la cédula: dónde va cada dato sobre la plantilla (migr. 229).
//
// De dónde sale: de los archivos de Illustrator de David (27-nov-2026). A cada
// diseño se le quitaron los datos y la foto de ejemplo y quedó el arte fijo
// (`src/assets/cedulas/*.webp`). Aquí están las medidas que se leyeron del
// mismo archivo: posición en % de la tarjeta y tamaño de letra en % del ANCHO
// (`cqw`), para que la tarjeta se vea igual en un celular que en el computador.
//
// Sin imports a propósito: lo usan la vista previa del formulario y las pruebas.

/** Solo dígitos. */
const dig = v => String(v || '').replace(/\D/g, '')

/** `AAAA-MM-DD` → `DD/MM/AAAA` (como va impresa). Vacío si no es una fecha. */
export function fechaCorta(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

/**
 * El «Nº_ID» de la cédula, con la regla que ya usa el diseño:
 * - si la mascota tiene chip, el número del chip;
 * - si no, la fecha de nacimiento pegada + las iniciales del adulto
 *   responsable (15/11/2013 + Rafael Andrade → `15112013_RA`).
 */
export function numeroId({ chip, nacimiento, responsable } = {}) {
  const c = dig(chip)
  if (c) return c
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(nacimiento || ''))
  if (!m) return ''
  const ini = String(responsable || '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(p => p[0].toLocaleUpperCase('es')).join('')
  return `${m[3]}${m[2]}${m[1]}${ini ? `_${ini}` : ''}`
}

/**
 * Cuánto encoger un texto largo para que no se salga de su espacio: `cabe` es
 * cuántas letras entran al tamaño del diseño. Nunca baja de `minimo` (55 %).
 */
export function encoger(texto, cabe, minimo = 0.55) {
  const n = String(texto || '').length
  return n <= cabe ? 1 : Math.max(minimo, cabe / n)
}

/** Enlace del QR de la mini: abre el WhatsApp del adulto responsable. */
export function enlaceWhatsApp(numero) {
  const d = dig(numero)
  if (d.length < 10) return ''
  return `https://wa.me/${d.length === 10 ? `57${d}` : d}`
}

// Posiciones. `x`/`y` en % de la tarjeta, `t` = tamaño de letra en cqw,
// `cabe` = letras que entran, `al` = alineación ('i' izquierda, 'c' centro
// sobre `x`, 'd' derecha con `x` medido desde el borde derecho).
// `cy: true` = `y` es el CENTRO del renglón (para textos que cambian de tamaño)
// y `min` = hasta dónde se puede encoger.
//
// 🪤 Las minis se distinguen por TAMAÑO, no por el nombre del archivo de
// diseño: raza grande = 59,3 × 45,2 mm · raza pequeña = 48 × 33,9 mm. En las
// dos el nombre va centrado y tan grande como quepa (así lo hace el diseñador:
// «Milo» a 13,6 pt, «CHIMUELO ALVAREZ» a 10 pt).
export const ARTE = {
  'grande-frente': {
    mm: [87.5, 58.2],
    foto: { x: 60.7, y: 11.5, w: 35.5, h: 59 },
    textos: {
      nombre:      { x: 7.5, y: 31.5, t: 3.62, cabe: 23, al: 'i' },
      raza:        { x: 7.5, y: 43.0, t: 3.62, cabe: 23, al: 'i' },
      especie:     { x: 7.5, y: 55.2, t: 3.62, cabe: 12, al: 'i' },
      sexo:        { x: 7.5, y: 67.9, t: 3.62, cabe: 12, al: 'i' },
      responsable: { x: 30.3, y: 79.2, t: 2.42, cabe: 34, al: 'c' },
      id:          { x: 77.7, y: 81.2, t: 3.4, cabe: 16, al: 'c' },
    },
  },
  'grande-reverso': {
    mm: [89.6, 58.0],
    textos: {
      nacimiento: { x: 6.9, y: 10.3, t: 3.31, cabe: 12, al: 'd' },
      expedicion: { x: 6.9, y: 21.9, t: 3.31, cabe: 12, al: 'd' },
      ciudad:     { x: 6.9, y: 33.7, t: 3.31, cabe: 18, al: 'd' },
      color:      { x: 6.9, y: 50.7, t: 2.67, cabe: 24, al: 'd' },
    },
  },
  'mini-grande-frente': {
    mm: [59.3, 45.2],
    foto: { x: 62, y: 42, w: 33, h: 46 },
    textos: {
      nombre:      { x: 40, y: 63.2, t: 10, cabe: 9, min: 0.3, al: 'c', cy: true },
      responsable: { x: 37, y: 70.8, t: 3.57, cabe: 22, al: 'c' },
    },
  },
  'mini-grande-reverso': {
    mm: [59.6, 45.2],
    qr: { x: 33.1, y: 31.2, w: 29.2 },
    textos: {
      contacto:  { x: 48.2, y: 70.5, t: 8.9, cabe: 12, al: 'c' },
      adicional: { x: 48.2, y: 80.5, t: 8.9, cabe: 12, al: 'c' },
    },
  },
  'mini-pequena-frente': {
    mm: [48.0, 33.9],
    foto: { x: 58.5, y: 41, w: 36.5, h: 56 },
    textos: {
      nombre:      { x: 31.9, y: 71.8, t: 10, cabe: 5, min: 0.3, al: 'c', cy: true },
      responsable: { x: 31.1, y: 81.2, t: 4.35, cabe: 14, al: 'c' },
    },
  },
  'mini-pequena-reverso': {
    mm: [47.8, 33.2],
    qr: { x: 34.1, y: 36.2, w: 26.6 },
    textos: {
      contacto:  { x: 46.2, y: 75.3, t: 6.64, cabe: 12, al: 'c' },
      adicional: { x: 46.2, y: 85.0, t: 6.64, cabe: 12, al: 'c' },
    },
  },
}

// ── Ajustes a mano de UNA cédula (David, 30-nov-2026) ───────────────────────
// «Desde Orbit pueda hacer ajustes de ubicación o si requiero modificar un
// texto y ya; diseño no.» El arte no se toca: de una cédula solo se puede
//   · mover un dato, la foto o el QR (`dx`/`dy`, en % de la tarjeta),
//   · agrandarlo o achicarlo (`s`, 1 = como viene),
//   · cambiar lo que dice un texto (`textos`), tal cual se escriba.
// Forma: { textos: { campo: 'TEXTO' }, mover: { cara: { clave: { dx, dy, s } } } }
// con `clave` = un campo de texto de esa cara, 'foto' o 'qr'.
export const TOPE_MOVER = 40      // % de la tarjeta, para cada lado
export const ESCALA_MIN = 0.4
export const ESCALA_MAX = 2.5
export const TEXTO_MAX = 60

const entre = (n, a, b) => Math.min(b, Math.max(a, n))
const red = n => Math.round(n * 100) / 100

/** Las claves que se pueden mover en una cara. */
export function clavesDe(cara) {
  const a = ARTE[cara]
  if (!a) return []
  return [...Object.keys(a.textos), ...(a.foto ? ['foto'] : []), ...(a.qr ? ['qr'] : [])]
}

/**
 * Deja solo lo que se entiende y dentro de los topes. Devuelve `null` si no
 * queda ningún ajuste (así la columna queda vacía y la cédula sale como siempre).
 * Lo usa el backend antes de guardar: nada del navegador entra sin pasar por aquí.
 */
export function limpiarAjustes(crudo) {
  if (!crudo || typeof crudo !== 'object') return null
  const campos = new Set(Object.values(ARTE).flatMap(a => Object.keys(a.textos)))
  const textos = {}
  for (const [k, v] of Object.entries(crudo.textos && typeof crudo.textos === 'object' ? crudo.textos : {})) {
    if (!campos.has(k) || typeof v !== 'string') continue
    // Un texto vacío vale: es «este dato no va» (por ejemplo, sin segundo número).
    textos[k] = v.replace(/\s+/g, ' ').trim().slice(0, TEXTO_MAX)
  }
  const mover = {}
  for (const [cara, cosas] of Object.entries(crudo.mover && typeof crudo.mover === 'object' ? crudo.mover : {})) {
    const validas = clavesDe(cara)
    if (!validas.length || !cosas || typeof cosas !== 'object') continue
    for (const [clave, m] of Object.entries(cosas)) {
      if (!validas.includes(clave) || !m || typeof m !== 'object') continue
      const dx = red(entre(Number(m.dx) || 0, -TOPE_MOVER, TOPE_MOVER))
      const dy = red(entre(Number(m.dy) || 0, -TOPE_MOVER, TOPE_MOVER))
      const s = red(entre(Number(m.s) || 1, ESCALA_MIN, ESCALA_MAX))
      if (!dx && !dy && s === 1) continue
      ;(mover[cara] ||= {})[clave] = { dx, dy, s }
    }
  }
  const hayTextos = Object.keys(textos).length > 0, hayMover = Object.keys(mover).length > 0
  if (!hayTextos && !hayMover) return null
  return { ...(hayTextos ? { textos } : {}), ...(hayMover ? { mover } : {}) }
}

/**
 * El arte de una cara con los ajustes ya aplicados (mismas llaves que `ARTE`).
 * `dx` positivo = a la derecha, `dy` positivo = hacia abajo, siempre.
 */
export function arteAjustado(cara, ajustes) {
  const a = ARTE[cara]
  const m = ajustes?.mover?.[cara]
  if (!a || !m) return a
  const textos = {}
  for (const [k, p] of Object.entries(a.textos)) {
    const j = m[k]
    // Los alineados a la derecha miden `x` desde el borde derecho: se resta.
    textos[k] = j ? { ...p, x: p.al === 'd' ? p.x - j.dx : p.x + j.dx, y: p.y + j.dy, t: p.t * j.s } : p
  }
  const out = { ...a, textos }
  if (a.foto && m.foto) {
    // Crece desde el centro de abajo: la carita se apoya en el borde de abajo.
    const { dx, dy, s } = m.foto, w = a.foto.w * s, h = a.foto.h * s
    out.foto = { x: a.foto.x + dx - (w - a.foto.w) / 2, y: a.foto.y + dy - (h - a.foto.h), w, h }
  }
  if (a.qr && m.qr) {
    // El QR es cuadrado y su lado va en % del ANCHO; `y` va en % del alto.
    const { dx, dy, s } = m.qr, w = a.qr.w * s, aAlto = a.mm[0] / a.mm[1]
    out.qr = { x: a.qr.x + dx - (w - a.qr.w) / 2, y: a.qr.y + dy - ((w - a.qr.w) / 2) * aAlto, w }
  }
  return out
}

/** Los textos de la cédula con lo que se cambió a mano encima. */
export function valoresAjustados(valores, ajustes) {
  const t = ajustes?.textos
  return t && typeof t === 'object' ? { ...valores, ...t } : valores
}

/**
 * Qué caras lleva cada producto (`recordatorios.cedula_tipo`). La mini depende
 * del tamaño que escogieron; mientras no escojan, se muestra la de raza pequeña.
 */
export function carasDe(tipo, tamano) {
  const g = ['grande-frente', 'grande-reverso']
  const m = /grande/i.test(String(tamano || ''))
    ? ['mini-grande-frente', 'mini-grande-reverso']
    : ['mini-pequena-frente', 'mini-pequena-reverso']
  return tipo === 'MINI' ? m : tipo === 'COMBO' ? [...g, ...m] : g
}
