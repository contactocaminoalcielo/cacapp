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

// ── Lugar de nacimiento (David, 1-dic-2026) ─────────────────────────────────
// «En el campo de ciudad que también se pueda elegir el departamento», y en la
// tarjeta sale como en la cédula colombiana: MEDELLÍN (ANTIOQUIA). Bogotá va
// con Cundinamarca. San Andrés va con su nombre corto: el largo no cabe.
export const DEPARTAMENTOS = [
  'Amazonas', 'Antioquia', 'Arauca', 'Atlántico', 'Bolívar', 'Boyacá', 'Caldas', 'Caquetá',
  'Casanare', 'Cauca', 'Cesar', 'Chocó', 'Córdoba', 'Cundinamarca', 'Guainía', 'Guaviare',
  'Huila', 'La Guajira', 'Magdalena', 'Meta', 'Nariño', 'Norte de Santander', 'Putumayo',
  'Quindío', 'Risaralda', 'San Andrés y Providencia', 'Santander', 'Sucre', 'Tolima',
  'Valle del Cauca', 'Vaupés', 'Vichada',
]
/** Para la mascota que nació en otro país: sale solo la ciudad. */
export const FUERA_DE_COLOMBIA = 'Fuera de Colombia'

const sinTilde = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** El departamento tal como está en la lista (sin importar tildes ni mayúsculas), o ''. */
export function departamentoValido(v) {
  const k = sinTilde(v)
  if (!k) return ''
  if (k === sinTilde(FUERA_DE_COLOMBIA)) return FUERA_DE_COLOMBIA
  return DEPARTAMENTOS.find(d => sinTilde(d) === k) || ''
}

/**
 * Lo que va impreso: `CIUDAD (DEPARTAMENTO)`. Sin departamento, fuera de
 * Colombia o si la ciudad ya trae su paréntesis, la ciudad sola. En mayúsculas.
 */
export function lugarNacimiento(ciudad, departamento) {
  const c = String(ciudad || '').trim().replace(/\s+/g, ' ')
  if (!c) return ''
  const d = departamentoValido(departamento)
  const lugar = d && d !== FUERA_DE_COLOMBIA && !/\)\s*$/.test(c) ? `${c} (${d})` : c
  return lugar.toLocaleUpperCase('es')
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
    // La huella o patica: por defecto la del diseño (`huella.png`); si la
    // familia manda la de su mascota, va esa en el mismo sitio.
    huella: { x: 12.2, y: 24.56, w: 33.45, h: 68.86 },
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
  return [...Object.keys(a.textos), ...IMAGENES.filter(k => a[k])]
}

// ── Las imágenes de la cédula ───────────────────────────────────────────────
// Además de moverse y cambiar de tamaño como los textos, a una imagen se le
// puede subir o bajar el brillo (`b`, 1 = como viene) y cortar por cada lado
// (`ct` arriba, `cb` abajo, `ci` izquierda, `cd` derecha; en % de su recuadro).
export const IMAGENES = ['foto', 'huella', 'qr']
export const BRILLO_MIN = 0.5
export const BRILLO_MAX = 1.8
export const CORTE_MAX = 45
const CORTES = ['ct', 'cb', 'ci', 'cd']

/**
 * De qué «ranura» de fotos sale cada imagen (`compra_recordatorio_items.cedula_fotos`):
 * `cara` (la foto de la mascota), `mini` (otra foto solo para la mini; si no
 * hay, la mini usa `cara`), `huella` y `qr`.
 */
export function ranuraDe(cara, clave) {
  if (clave === 'huella' || clave === 'qr') return clave
  return String(cara).startsWith('mini-') ? 'mini' : 'cara'
}

/**
 * En qué parte de la foto original va el recorte hecho a mano: { x, y, w, h } de
 * 0 a 1. Con eso el editor de recorte sigue desde donde quedó. `null` si no sirve.
 */
export function limpiarEncuadre(e) {
  if (!e || typeof e !== 'object') return null
  const [x, y, w, h] = ['x', 'y', 'w', 'h'].map(k => Math.round(Number(e[k]) * 1e5) / 1e5)
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.001 || y + h > 1.001) return null
  return { x, y, w, h }
}

/** `{ ranura: { original, recorte, encuadre } }` con solo lo que se entiende. `null` si queda vacío. */
export function limpiarFotos(crudo) {
  if (!crudo || typeof crudo !== 'object') return null
  const out = {}
  for (const r of ['cara', 'mini', 'huella', 'qr']) {
    const f = crudo[r]
    if (!f || typeof f !== 'object') continue
    const original = typeof f.original === 'string' ? f.original.trim().slice(0, 600) : ''
    const recorte = typeof f.recorte === 'string' ? f.recorte.trim().slice(0, 600) : ''
    const encuadre = original && recorte ? limpiarEncuadre(f.encuadre) : null
    if (original || recorte) out[r] = { ...(original ? { original } : {}), ...(recorte ? { recorte } : {}), ...(encuadre ? { encuadre } : {}) }
  }
  return Object.keys(out).length ? out : null
}

/**
 * La imagen que va en una ranura: `{ url, recortada }` o `null`. Manda el
 * recorte (sin fondo); si no hay, la original. La mini cae a la foto de la cara.
 */
export function fotoDe(fotos, ranura) {
  const f = fotos?.[ranura] || (ranura === 'mini' ? fotos?.cara : null)
  if (!f) return null
  if (f.recorte) return { url: f.recorte, recortada: true }
  return f.original ? { url: f.original, recortada: false } : null
}

/** CSS del brillo de una imagen ya ajustada ('' si no cambia). */
export function filtroDe(caja) {
  return caja?.b && caja.b !== 1 ? `brightness(${caja.b})` : ''
}

/** CSS del corte de una imagen ya ajustada ('' si no se corta). */
export function corteDe(caja) {
  if (!caja || !CORTES.some(k => caja[k])) return ''
  return `inset(${caja.ct || 0}% ${caja.cd || 0}% ${caja.cb || 0}% ${caja.ci || 0}%)`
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
      // Solo las imágenes llevan brillo y corte; lo que no cambia no se guarda.
      const extra = {}
      if (IMAGENES.includes(clave)) {
        const b = red(entre(Number(m.b) || 1, BRILLO_MIN, BRILLO_MAX))
        if (b !== 1) extra.b = b
        for (const k of CORTES) {
          const c = red(entre(Number(m[k]) || 0, 0, CORTE_MAX))
          if (c) extra[k] = c
        }
      }
      if (!dx && !dy && s === 1 && !Object.keys(extra).length) continue
      ;(mover[cara] ||= {})[clave] = { dx, dy, s, ...extra }
    }
  }
  // Dónde va cada tarjeta en su hoja: solo el puesto y la media vuelta, y solo
  // del FRENTE (el reverso lo sigue solo, ver `hojaDe`).
  const hoja = {}
  for (const [cara, h] of Object.entries(crudo.hoja && typeof crudo.hoja === 'object' ? crudo.hoja : {})) {
    if (!HOJA[cara] || esReverso(cara) || !h || typeof h !== 'object') continue
    const n = HOJA[cara].puestos.length
    const p = Number.isInteger(Number(h.p)) && Number(h.p) > 0 && Number(h.p) < n ? Number(h.p) : 0
    const g = Number(h.g) === 180 ? 180 : 0
    if (p || g) hoja[cara] = { ...(p ? { p } : {}), ...(g ? { g } : {}) }
  }
  const hayTextos = Object.keys(textos).length > 0, hayMover = Object.keys(mover).length > 0, hayHoja = Object.keys(hoja).length > 0
  if (!hayTextos && !hayMover && !hayHoja) return null
  return { ...(hayTextos ? { textos } : {}), ...(hayMover ? { mover } : {}), ...(hayHoja ? { hoja } : {}) }
}

// ── La hoja de impresión ────────────────────────────────────────────────────
// La plantilla de la impresora lleva DOS grandes o CUATRO minis por hoja (David,
// 1-dic-2026: «imagínate la plantilla de las grandes si no que la separas en 4»).
// Las medidas están en puntos (1 pt = 1/72 de pulgada), leídas de los .ai:
// [x0, y0, x1, y1] desde la esquina de arriba a la izquierda de la hoja A4, en
// orden de lectura (arriba antes que abajo, izquierda antes que derecha).
// `giro`: cómo está girada la tarjeta en la hoja (las minis van de lado: el
// frente se lee de abajo hacia arriba, el reverso al revés).
// 🪤 Los .ai de las minis solo traen la fila de ABAJO (el puesto de abajo de la
// grande, partido en dos). La fila de arriba es esa misma, subida lo que hay
// entre los dos puestos de la grande en su archivo (173,5 pt el frente, 172,5 el
// reverso). ⏳ Sin probar en papel al escribir esto.
// 🪤 El segundo puesto no mide exactamente lo mismo que el primero, ni el
// reverso lo mismo que el frente: así están los archivos y así se respeta.
const conFilaDeArriba = (fila, sube) => [...fila.map(([x0, y0, x1, y1]) => [x0, +(y0 - sube).toFixed(1), x1, +(y1 - sube).toFixed(1)]), ...fila]
export const HOJA = {
  'grande-frente':        { giro: 0,   puestos: [[87.5, 25.0, 335.5, 190.0], [86.5, 198.5, 338.0, 361.0]] },
  'grande-reverso':       { giro: 0,   puestos: [[85.5, 26.5, 339.5, 191.0], [86.0, 199.0, 336.0, 361.0]] },
  'mini-grande-frente':   { giro: -90, puestos: conFilaDeArriba([[83.0, 198.5, 211.0, 366.5], [213.5, 198.5, 341.5, 366.5]], 173.5) },
  'mini-grande-reverso':  { giro: 90,  puestos: conFilaDeArriba([[84.5, 198.0, 212.5, 367.0], [214.0, 198.0, 342.0, 367.0]], 172.5) },
  'mini-pequena-frente':  { giro: -90, puestos: conFilaDeArriba([[87.2, 224.2, 183.4, 360.2], [184.0, 224.2, 276.2, 360.2]], 173.5) },
  'mini-pequena-reverso': { giro: 90,  puestos: conFilaDeArriba([[146.0, 223.8, 240.0, 359.3], [241.0, 224.5, 334.5, 360.8]], 172.5) },
}
export const HOJA_PT = [595.28, 840.47] // A4 (210 × 296,5 mm, como el PDF)

export const esReverso = cara => String(cara).endsWith('-reverso')
/** La cara de frente de una tarjeta: el reverso sigue lo que se escoja en ella. */
export const frenteDe = cara => String(cara).replace(/-reverso$/, '-frente')
/** La tarjeta (grande, mini-grande o mini-pequena) a la que pertenece una cara. */
export const tarjetaDe = cara => String(cara).replace(/-(frente|reverso)$/, '')

/**
 * En qué puesto del reverso cae la tarjeta que va en el puesto `i` del frente.
 * Al voltear la hoja los puestos se INVIERTEN (David, 1-dic-2026: «No, se
 * invierte»): el primero del frente es el último del reverso. Con las cuatro
 * minis eso cambia de fila y de columna.
 */
export const puestoReverso = (n, i) => n - 1 - i

/**
 * Dónde se imprime una cara (David, 1-dic-2026: «ordenar y girar… sin dejarme
 * salir de lo establecido»). En el FRENTE se escoge en qué puesto del archivo va
 * la primera copia y si la tarjeta va con media vuelta; el puesto, su tamaño y
 * su giro de siempre no cambian. El REVERSO no se escoge: va en el puesto que le
 * corresponde al voltear la hoja y con la misma media vuelta, para que cada
 * reverso caiga detrás de su frente.
 * Devuelve los puestos en el orden en que se llenan (`indices`: cuáles son).
 */
export function hojaDe(cara, ajustes) {
  const base = HOJA[cara]
  if (!base) return null
  const n = base.puestos.length
  const h = ajustes?.hoja?.[frenteDe(cara)] || {}
  const p = Number.isInteger(h.p) && h.p > 0 && h.p < n ? h.p : 0
  const media = h.g === 180
  const orden = [p, ...[...Array(n).keys()].filter(i => i !== p)]
  const indices = esReverso(cara) ? orden.map(i => puestoReverso(n, i)) : orden
  return { puestos: indices.map(i => base.puestos[i]), indices, primero: indices[0], media, giro: base.giro + (media ? 180 : 0) }
}

/** Cómo se llaman los puestos de una cara: arriba/abajo, izquierda/derecha o los cuatro. */
export function nombresPuestos(cara) {
  const ps = HOJA[cara]?.puestos || []
  if (ps.length === 4) return ['Arriba izquierda', 'Arriba derecha', 'Abajo izquierda', 'Abajo derecha']
  const [a, b] = ps
  if (!a || !b) return ['Primero', 'Segundo']
  return Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? ['Arriba', 'Abajo'] : ['Izquierda', 'Derecha']
}

/** Cuántas hojas salen de un juego de caras con tantas copias (una hoja por cara y por cada `n` copias). */
export function hojasDe(caras, copias) {
  return (caras || []).reduce((s, c) => s + Math.ceil(Math.max(1, copias) / (HOJA[c]?.puestos.length || 2)), 0)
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
  // El brillo y los cortes viajan con el recuadro (`filtroDe`, `corteDe`).
  const extras = j => Object.fromEntries(['b', ...CORTES].filter(k => j[k]).map(k => [k, j[k]]))
  if (a.foto && m.foto) {
    // Crece desde el centro de abajo: la carita se apoya en el borde de abajo.
    const { dx, dy, s } = m.foto, w = a.foto.w * s, h = a.foto.h * s
    out.foto = { x: a.foto.x + dx - (w - a.foto.w) / 2, y: a.foto.y + dy - (h - a.foto.h), w, h, ...extras(m.foto) }
  }
  if (a.huella && m.huella) {
    // La huella crece desde su centro.
    const { dx, dy, s } = m.huella, w = a.huella.w * s, h = a.huella.h * s
    out.huella = { x: a.huella.x + dx - (w - a.huella.w) / 2, y: a.huella.y + dy - (h - a.huella.h) / 2, w, h, ...extras(m.huella) }
  }
  if (a.qr && m.qr) {
    // El QR es cuadrado y su lado va en % del ANCHO; `y` va en % del alto.
    const { dx, dy, s } = m.qr, w = a.qr.w * s, aAlto = a.mm[0] / a.mm[1]
    out.qr = { x: a.qr.x + dx - (w - a.qr.w) / 2, y: a.qr.y + dy - ((w - a.qr.w) / 2) * aAlto, w, ...extras(m.qr) }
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
