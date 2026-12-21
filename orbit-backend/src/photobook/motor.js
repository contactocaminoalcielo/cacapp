// Motor del photobook «Aventura» (Orbit Studio).
//
// Entra: las fotos del cliente ya preparadas (ver fotos.js) + lo que dijo el
// Curador de cada una (curador.js): dónde está la mascota, de qué va la foto y
// qué tan buena es. Sale: el HTML del librito, que pdf.js imprime con Chromium.
//
// Nadie acomoda nada a mano: `planificar` reparte las fotos por capítulos y
// páginas, y `encuadrar` recorta cada una sin cortar a la mascota. Con la
// variante 'A' o 'B' salen dos acomodos distintos del mismo libro, para que el
// equipo escoja el que mejor quedó.
//
// Este archivo es PURO (no toca red, disco ni base de datos): así se prueba solo.
// Formato: el mismo del photobook que ya se imprime — páginas de 160 × 112,5 mm,
// 4 tiras de 32 × 11,25 cm por cara en un pliego de 32 × 45 cm.

export const PAG = { w: 160, h: 112.5 }
export const MIN_FOTOS = 8
const DPI_MIN = 150

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const r2 = v => Math.round(v * 100) / 100
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const esRetrato = f => f.w / f.h < 1.05

function azar(semilla) {
  let a = semilla >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const entre = (rng, a, b) => a + rng() * (b - a)
const elige = (rng, lista) => lista[Math.floor(rng() * lista.length)]

// ─── Encuadre ────────────────────────────────────────────────────────────────
// Recorta la foto al hueco SIN cortar al sujeto, y se acerca un poco cuando la
// mascota quedó pequeña en la toma. Devuelve el estilo del <img>, cuánto del
// sujeto se perdió (0 = nada) y a cuántos dpi queda impresa.
export function encuadrar(f, hueco, o = {}) {
  const a = hueco.w / hueco.h, A = f.w / f.h
  let fw, fh
  if (A > a) { fh = 1; fw = a / A } else { fw = 1; fh = A / a }
  const [x0, y0, x1, y1] = f.caja.map(v => v / 100)
  const bw = x1 - x0, bh = y1 - y0
  const aire = o.aire ?? 1.45
  const zDpi = (fw * f.w * 25.4) / (hueco.w * DPI_MIN)
  const z = Math.max(1, Math.min(fw / (bw * aire), fh / (bh * aire), o.zmax ?? 1.3, zDpi))
  const vw = fw / z, vh = fh / z
  const cx = (x0 + x1) / 2 * 0.6 + (f.foco[0] / 100) * 0.4
  const cy = (y0 + y1) / 2 * 0.6 + (f.foco[1] / 100) * 0.4
  let izq = cx - vw / 2, arr = cy - vh * (o.ancla ?? 0.5)
  if (bw <= vw) izq = clamp(izq, x1 - vw, x0)
  if (bh <= vh) arr = clamp(arr, y1 - vh, y0)
  izq = clamp(izq, 0, 1 - vw); arr = clamp(arr, 0, 1 - vh)
  const ix = Math.max(0, Math.min(x1, izq + vw) - Math.max(x0, izq))
  const iy = Math.max(0, Math.min(y1, arr + vh) - Math.max(y0, arr))
  // La cara manda: si el foco queda fuera o pegado al borde, cuenta como pérdida grave.
  const fx = (f.foco[0] / 100 - izq) / vw, fy = (f.foco[1] / 100 - arr) / vh
  const borde = Math.min(fx, 1 - fx, fy, 1 - fy)
  return {
    css: `width:${r2(100 / vw)}%;height:${r2(100 / vh)}%;left:${r2(-izq / vw * 100)}%;top:${r2(-arr / vh * 100)}%`,
    perdida: 1 - (ix * iy) / (bw * bh) + (borde < 0.08 ? 1 : 0),
    ventana: { izq, arr, vw, vh },
    dpi: (vw * f.w) / (hueco.w / 25.4),
    z,
  }
}

// ─── Plantillas de página (mm) ───────────────────────────────────────────────
const PLANTILLAS = {
  'sangre':       { fotos: [[0, 0, 160, 112.5]], titulo: [9, 92, 90, 12] },
  'marco':        { fotos: [[20, 9, 120, 82]], titulo: [20, 93.5, 120, 12] },
  'dos-retratos': { fotos: [[9, 9, 69.5, 94.5], [81.5, 9, 69.5, 94.5]] },
  'dos-desnivel': { fotos: [[9, 9, 76, 94.5], [95, 37, 56, 66.5]], titulo: [95, 9, 56, 24] },
  'tres-fila':    { fotos: [[9, 27, 45.33, 69], [57.33, 27, 45.33, 69], [105.67, 27, 45.33, 69]], titulo: [9, 9, 142, 13] },
  'tres-columna': { fotos: [[9, 9, 72, 94.5], [84, 9, 67, 45.75], [84, 57.75, 67, 45.75]] },
  'uno-retrato':  { fotos: [[9, 9, 66, 94.5]], titulo: [86, 9, 65, 94.5] },
}
function disposicion(nombre, espejo) {
  const p = PLANTILLAS[nombre]
  const esp = ([x, y, w, h]) => (espejo ? [r2(PAG.w - x - w), y, w, h] : [x, y, w, h])
  return { fotos: p.fotos.map(esp), titulo: p.titulo ? esp(p.titulo) : null }
}

// ─── Planificación ───────────────────────────────────────────────────────────
export const CAPITULOS = {
  retratos: 'Tu mirada', juguetes: 'Tus juguetes', casa: 'Tu rincón',
  amigos: 'Tus amigos', familia: 'Tu familia', paseos: 'Tus paseos', momentos: 'Tus momentos',
}
const ORDEN = {
  A: ['retratos', 'juguetes', 'casa', 'amigos', 'familia', 'paseos', 'momentos'],
  B: ['retratos', 'familia', 'paseos', 'amigos', 'juguetes', 'casa', 'momentos'],
}

function permutaciones(xs) {
  if (xs.length <= 1) return [xs]
  return xs.flatMap((x, i) => permutaciones([...xs.slice(0, i), ...xs.slice(i + 1)]).map(p => [x, ...p]))
}
/** Reparte las fotos de la página en los huecos: gana el acomodo que menos corta. */
function asignar(fotos, layout, espejo) {
  const d = disposicion(layout, espejo)
  let mejor = null
  for (const perm of permutaciones(fotos)) {
    const costo = perm.reduce((s, f, i) => {
      const [, , w, h] = d.fotos[i]
      const e = encuadrar(f, { w, h })
      return s + e.perdida * 10 + (e.dpi < DPI_MIN ? 0.5 : 0)
    }, 0)
    if (!mejor || costo < mejor.costo - 1e-6) mejor = { perm, costo }
  }
  return mejor
}

/** Cuántas páginas lleva el librito según las fotos que hay (siempre múltiplo de 4). */
export const paginasPara = n => (n >= 16 ? 16 : n >= 12 ? 12 : 8)

/**
 * Decide qué foto va en qué página y con qué plantilla.
 * Devuelve { paginas, sobrantes }: `sobrantes` son las fotos que no cupieron
 * (más de 3 por página interior), las de menor nota.
 */
export function planificar(todas, variante = 'A') {
  if (todas.length < MIN_FOTOS) throw new Error(`Se necesitan al menos ${MIN_FOTOS} fotos y hay ${todas.length}`)
  const nPag = paginasPara(todas.length)
  const INTERIORES = nPag - 4
  const tope = INTERIORES * 3 + 4
  let fotos = todas, sobrantes = []
  if (todas.length > tope) {
    const quedan = new Set([...todas].sort((a, b) => b.nota - a.nota || a.id - b.id).slice(0, tope).map(f => f.id))
    fotos = todas.filter(f => quedan.has(f.id)); sobrantes = todas.filter(f => !quedan.has(f.id))
  }

  // Las cuatro páginas con nombre propio se llevan las mejores fotos verticales.
  const rango = f => f.nota + (f.cap === 'retratos' ? 1.5 : 0) + (esRetrato(f) ? 0.6 : 0)
  const mejores = [...fotos].sort((a, b) => rango(b) - rango(a) || a.id - b.id)
  let [portada, intro, contra, cierre] = mejores
  if (variante === 'B') [portada, intro] = [intro, portada]
  const usados = new Set([portada, intro, contra, cierre].map(f => f.id))
  const resto = fotos.filter(f => !usados.has(f.id))

  const orden = ORDEN[variante]
  const capDe = f => (orden.includes(f.cap) ? f.cap : 'momentos')
  let grupos = orden.map(cap => {
    const fs = resto.filter(f => capDe(f) === cap)
    return { cap, retr: fs.filter(esRetrato), pais: fs.filter(f => !esRetrato(f)) }
  }).filter(g => g.retr.length + g.pais.length)

  // Un capítulo de una sola foto vertical no merece página propia: se une al vecino.
  for (let i = 0; i < grupos.length && grupos.length > 1; i++) {
    const g = grupos[i]
    if (g.retr.length === 1 && !g.pais.length) {
      const vecino = grupos[i > 0 ? i - 1 : 1]
      if (i > 0) vecino.retr.push(...g.retr); else vecino.retr.unshift(...g.retr)
      grupos.splice(i--, 1)
    }
  }
  const minimo = g => Math.ceil(g.retr.length / 3) + g.pais.length
  const total = () => grupos.reduce((s, g) => s + (g.k ?? Math.ceil(g.retr.length / 3)) + g.pais.length, 0)
  // Si no caben: primero las apaisadas dejan de tener página propia; después se unen capítulos.
  while (grupos.reduce((s, g) => s + minimo(g), 0) > INTERIORES) {
    const conPais = grupos.filter(g => g.pais.length).sort((a, b) => b.pais.length - a.pais.length)[0]
    if (conPais) { conPais.retr.push(conPais.pais.pop()); continue }
    if (grupos.length === 1) break
    let j = 0
    for (let i = 1; i < grupos.length - 1; i++)
      if (grupos[i].retr.length + grupos[i + 1].retr.length < grupos[j].retr.length + grupos[j + 1].retr.length) j = i
    grupos[j].retr.push(...grupos[j + 1].retr); grupos.splice(j + 1, 1)
  }
  for (const g of grupos) g.k = Math.ceil(g.retr.length / 3)
  while (total() < INTERIORES) {
    const c = grupos.filter(g => g.k < g.retr.length).sort((a, b) => b.retr.length / b.k - a.retr.length / a.k)[0]
    if (!c) break
    c.k++
  }
  if (total() !== INTERIORES)
    throw new Error(`No se pudo repartir ${fotos.length} fotos en ${INTERIORES} páginas interiores (salen ${total()})`)

  const paginas = [{ tipo: 'portada', fotos: [portada] }, { tipo: 'intro', fotos: [intro] }]
  let nPais = variante === 'B' ? 1 : 0, nCap = 0
  for (const g of grupos) {
    nCap++
    const base = Math.floor(g.retr.length / (g.k || 1)), sobra = g.retr.length % (g.k || 1)
    const tam = Array.from({ length: g.k }, (_, i) => base + ((variante === 'A' ? i < sobra : i >= g.k - sobra) ? 1 : 0))
    let i = 0
    const deRetratos = tam.map(n => ({ fotos: g.retr.slice(i, (i += n)) }))
    const dePaisaje = g.pais.map(f => ({ fotos: [f], paisaje: true }))
    const mezcla = []
    const [prim, seg] = variante === 'A' ? [dePaisaje, deRetratos] : [deRetratos, dePaisaje]
    while (prim.length || seg.length) { if (prim.length) mezcla.push(prim.shift()); if (seg.length) mezcla.push(seg.shift()) }
    mezcla.forEach((pg, j) => {
      const inicioCap = j === 0
      let layout
      if (pg.paisaje) layout = nPais++ % 2 === 0 ? 'sangre' : 'marco'
      else if (pg.fotos.length === 1) layout = 'uno-retrato'
      else if (pg.fotos.length === 2) layout = inicioCap ? 'dos-desnivel' : 'dos-retratos'
      else layout = inicioCap ? 'tres-fila' : 'tres-columna'
      paginas.push({ tipo: 'fotos', fotos: pg.fotos, layout, cap: g.cap, inicioCap, nCap })
    })
  }
  paginas.push({ tipo: 'cierre', fotos: [cierre] }, { tipo: 'contra', fotos: [contra] })

  paginas.forEach((pg, i) => {
    pg.n = i + 1
    pg.espejo = pg.n % 2 === 1 ? variante === 'A' : variante !== 'A'
    if (pg.tipo !== 'fotos') return
    let a = asignar(pg.fotos, pg.layout, pg.espejo)
    // Tres con dos huecos apaisados: si alguna foto no aguanta el corte, van en fila.
    if (pg.layout === 'tres-columna' && a.costo > 0.6) { pg.layout = 'tres-fila'; a = asignar(pg.fotos, pg.layout, pg.espejo) }
    pg.fotos = a.perm
  })
  return { paginas, sobrantes }
}

// ─── Piezas comunes de dibujo ────────────────────────────────────────────────
function ft(ctx, f, R, o = {}) {
  const m = o.marco || { t: 0, r: 0, b: 0, l: 0 }
  const e = encuadrar(f, { w: R.w - m.l - m.r, h: R.h - m.t - m.b }, o)
  ctx.informe.push({ pag: ctx.pag, foto: f.id, perdida: r2(e.perdida), dpi: Math.round(e.dpi), zoom: r2(e.z) })
  return `<div class="ft ${o.cls || ''}" style="left:${r2(R.x)}mm;top:${r2(R.y)}mm;width:${r2(R.w)}mm;height:${r2(R.h)}mm;${o.rot ? `transform:rotate(${r2(o.rot)}deg);` : ''}">` +
    `${o.antes || ''}<div class="ft-i" style="inset:${m.t}mm ${m.r}mm ${m.b}mm ${m.l}mm;${o.radio ? `border-radius:${o.radio};` : ''}">` +
    `<img src="${f[ctx.campo]}" style="${e.css}"></div>${o.extra || ''}</div>`
}
const caja = (x, y, w, h, html, cls = '', est = '') =>
  `<div class="abs ${cls}" style="left:${r2(x)}mm;top:${r2(y)}mm;width:${r2(w)}mm;height:${r2(h)}mm;${est}">${html}</div>`
const svg = (x, y, t, rot, dentro, vb = '0 0 100 100', est = '') =>
  `<svg class="abs" style="left:${r2(x)}mm;top:${r2(y)}mm;width:${r2(t)}mm;height:${r2(t)}mm;transform:rotate(${r2(rot)}deg);${est}" viewBox="${vb}">${dentro}</svg>`
const ajustar = (base, texto, anchoMm, factor = 0.5) => r2(Math.min(base, (anchoMm * 2.8346) / (Math.max(texto.length, 3) * factor)))
const R = ([x, y, w, h]) => ({ x, y, w, h })
const seccion = (cls, n, html) => `<section class="pg ${cls}" data-p="${n}">${html}</section>`
const lineas = (x, y, w, n, paso, color, est = 'solid') =>
  Array.from({ length: n }, (_, i) => `<i class="abs" style="left:${x}mm;top:${r2(y + i * paso)}mm;width:${w}mm;border-top:.2mm ${est} ${color}"></i>`).join('')

const PATA = '<ellipse cx="50" cy="68" rx="21" ry="17"/><ellipse cx="22" cy="43" rx="8.5" ry="11.5" transform="rotate(-18 22 43)"/><ellipse cx="40" cy="25" rx="9" ry="12.5" transform="rotate(-6 40 25)"/><ellipse cx="60" cy="25" rx="9" ry="12.5" transform="rotate(6 60 25)"/><ellipse cx="78" cy="43" rx="8.5" ry="11.5" transform="rotate(18 78 43)"/>'
const DESTELLO = 'M50 0C52 38 62 48 100 50C62 52 52 62 50 100C48 62 38 52 0 50C38 48 48 38 50 0Z'
const CORAZON = 'M50 88C20 62 4 46 4 28C4 14 15 5 27 5C37 5 45 10 50 19C55 10 63 5 73 5C85 5 96 14 96 28C96 46 80 62 50 88Z'

const BASE_CSS = `
@page{size:${PAG.w}mm ${PAG.h}mm;margin:0}
*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{background:#fff}
.pg{position:relative;width:${PAG.w}mm;height:${PAG.h}mm;overflow:hidden;break-after:page}
.abs{position:absolute}
.ft{position:absolute}
.ft-i{position:absolute;overflow:hidden;background:#d8d4cc}
.ft-i img{position:absolute;max-width:none;display:block}
.fondo{position:absolute;inset:0;width:100%;height:100%}
`

// ═══ TEMA · AVENTURA ═════════════════════════════════════════════════════════
// Álbum de recortes: papel punteado, fotos como copias con cinta, garabatos.
// Conserva el espíritu del «Mi foto aventura» de hoy, pero ordenado y parejo.
const AV = { crema: '#FBF4E6', menta: '#2F9C95', mentaClara: '#BFE3DC', mostaza: '#F6B93B', coral: '#F0725C', tinta: '#37302B' }
const av = {
  papel: `<svg class="fondo" viewBox="0 0 160 112.5"><defs><pattern id="pt" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".26" fill="#DDCFB3"/></pattern></defs><rect width="160" height="112.5" fill="${AV.crema}"/><rect width="160" height="112.5" fill="url(#pt)"/></svg>`,
  garabato(rng, x, y, t) {
    const color = elige(rng, [AV.mostaza, AV.coral, AV.menta, AV.mentaClara])
    const rot = entre(rng, -25, 25)
    const tipo = elige(rng, ['pata', 'pata', 'destello', 'corazon', 'onda', 'aro'])
    if (tipo === 'pata') return svg(x, y, t, rot, `<g fill="${color}">${PATA}</g>`)
    if (tipo === 'destello') return svg(x, y, t * 0.8, rot, `<path d="${DESTELLO}" fill="${color}"/>`)
    if (tipo === 'corazon') return svg(x, y, t * 0.7, rot, `<path d="${CORAZON}" fill="${AV.coral}"/>`)
    if (tipo === 'aro') return svg(x, y, t, rot, `<circle cx="50" cy="50" r="42" fill="none" stroke="${color}" stroke-width="5" stroke-dasharray="3 13" stroke-linecap="round"/>`)
    return svg(x, y, t * 1.3, rot, `<path d="M4 50Q16 30 28 50T52 50T76 50T98 50" fill="none" stroke="${color}" stroke-width="5.5" stroke-linecap="round"/>`)
  },
  garabatos(rng, n = 3, evita = null) {
    const sitios = [[3, 3], [142, 2], [2, 94], [143, 95], [72, 1], [74, 97]].filter(([x, y]) =>
      !evita || x + 17 < evita[0] - 2 || x > evita[0] + evita[2] + 2 || y + 17 < evita[1] - 2 || y > evita[1] + evita[3] + 2)
    const out = []
    for (let i = 0; i < n && sitios.length; i++) {
      const [x, y] = sitios.splice(Math.floor(rng() * sitios.length), 1)[0]
      out.push(this.garabato(rng, x + entre(rng, -1.5, 1.5), y + entre(rng, -1.5, 1.5), entre(rng, 13, 17)))
    }
    return out.join('')
  },
  cinta(rng, lado = 'centro') {
    const color = elige(rng, [AV.mostaza, AV.coral, AV.mentaClara])
    const pos = lado === 'centro' ? 'left:calc(50% - 7.5mm);top:-2.3mm' : lado === 'izq' ? 'left:-4mm;top:1.5mm' : 'right:-4mm;top:1.5mm'
    const rot = lado === 'centro' ? entre(rng, -5, 5) : lado === 'izq' ? entre(rng, -42, -30) : entre(rng, 30, 42)
    return `<i class="cinta" style="${pos};background:${color};transform:rotate(${r2(rot)}deg)"></i>`
  },
  copia(ctx, f, rect, rng, o = {}) {
    const k = o.encoge ?? 0.955
    const Rr = { x: rect.x + rect.w * (1 - k) / 2, y: rect.y + rect.h * (1 - k) / 2, w: rect.w * k, h: rect.h * k }
    const b = o.borde ?? 2.2
    return ft(ctx, f, Rr, {
      cls: 'copia', marco: { t: b, r: b, b: o.pie ?? b, l: b }, rot: o.rot ?? entre(rng, 1, 2.6) * (rng() < 0.5 ? -1 : 1),
      extra: (o.cintas ?? (rng() < 0.7 ? ['centro'] : [])).map(l => this.cinta(rng, l)).join('') + (o.extra || ''), ...o.encuadre,
    })
  },
  titulo: (texto, pt = 15) => `<h2 class="res" style="font-size:${pt}pt">${esc(texto)}</h2>`,
}
const aventura = {
  clave: 'aventura', nombre: 'Aventura',
  css: () => `
.avn{color:${AV.tinta};font-family:'Nunito',sans-serif}
.avn .copia{background:#fff;box-shadow:0 .5mm 1.7mm rgba(70,48,20,.30)}
.avn .cinta{position:absolute;display:block;width:15mm;height:4.6mm;opacity:.86;clip-path:polygon(0 0,100% 0,97% 25%,100% 50%,97% 75%,100% 100%,0 100%,3% 75%,0 50%,3% 25%)}
.avn h2{font-weight:900;line-height:1.05;letter-spacing:-.01em}
.avn .res{display:inline-block;position:relative;z-index:0;padding:0 1.2mm}
.avn .res::before{content:'';position:absolute;z-index:-1;left:0;right:0;bottom:.3mm;height:44%;background:${AV.mostaza};border-radius:.8mm;transform:rotate(-1deg)}
.avn .pf{font-family:'Playfair Display',serif;font-style:italic}
.avn .etq{background:${AV.menta};color:#fff;font-weight:900;font-size:12.5pt;padding:1.6mm 4.4mm 2mm;border-radius:1.6mm;box-shadow:0 .4mm 1.2mm rgba(70,48,20,.28);width:auto;height:auto;white-space:nowrap}
.avn .nom{font-weight:900;text-align:center;color:${AV.menta};position:absolute;left:0;right:0}
`,
  portada(ctx, pg) {
    const rng = azar(ctx.semilla + 1)
    const patas = Array.from({ length: 13 }, () => svg(entre(rng, -6, 150), entre(rng, -6, 100), entre(rng, 9, 17), entre(rng, -40, 40), `<g fill="#3BAAA2">${PATA}</g>`)).join('')
    const n = esc(ctx.nombre)
    return seccion('avn', pg.n,
      `<div class="fondo" style="background:${AV.menta}"></div>${patas}` +
      `<h1 class="abs" style="left:11mm;top:27mm;font-weight:900;font-size:31pt;line-height:.98;color:${AV.crema};letter-spacing:-.015em">Mi foto<br><span style="color:${AV.mostaza}">aventura</span></h1>` +
      svg(11, 55, 34, 0, `<path d="M3 12Q14 2 25 12T47 12T69 12T97 12" fill="none" stroke="${AV.crema}" stroke-width="2.6" stroke-linecap="round"/>`, '0 0 100 24', 'height:8mm') +
      `<div class="abs pf" style="left:11.5mm;top:67mm;width:56mm;font-size:9.5pt;line-height:1.35;color:${AV.crema}">Los días más felices,<br>en un solo lugar.</div>` +
      svg(52, 14, 9, 12, `<path d="${DESTELLO}" fill="${AV.mostaza}"/>`) + svg(60, 88, 6, 0, `<path d="${DESTELLO}" fill="${AV.crema}"/>`) +
      av.copia(ctx, pg.fotos[0], { x: 78, y: 7, w: 70, h: 98 }, rng, {
        encoge: 1, borde: 3, pie: 15, rot: 3.2, cintas: ['centro'], encuadre: { zmax: 1 },
        extra: `<div class="nom" style="bottom:3mm;font-size:${ajustar(19, n, 60, 0.6)}pt">${n}</div>`,
      }))
  },
  intro(ctx, pg) {
    const rng = azar(ctx.semilla + pg.n)
    return seccion('avn', pg.n, av.papel + av.garabatos(rng, 2) +
      av.copia(ctx, pg.fotos[0], { x: 9, y: 8, w: 68, h: 96 }, rng, { rot: -2.2, cintas: ['izq', 'der'] }) +
      `<div class="abs" style="left:88mm;top:25mm">${av.titulo(ctx.nombre, ajustar(26, ctx.nombre, 58, 0.62))}</div>` +
      `<div class="abs pf" style="left:89mm;top:45mm;width:60mm;font-size:12.5pt;line-height:1.32">${esc(ctx.frase)}</div>` +
      svg(128, 82, 13, 14, `<path d="${CORAZON}" fill="${AV.coral}"/>`) + svg(92, 84, 15, -18, `<g fill="${AV.mentaClara}">${PATA}</g>`))
  },
  pagina(ctx, pg) {
    const rng = azar(ctx.semilla + pg.n * 7)
    const d = disposicion(pg.layout, pg.espejo)
    const cap = CAPITULOS[pg.cap]
    let fotos, t = ''
    if (pg.layout === 'sangre' || pg.layout === 'marco') {
      const rect = pg.layout === 'sangre' ? { x: 11, y: 7, w: 138, h: 93 } : { x: 21, y: 7, w: 118, h: 82 }
      fotos = av.copia(ctx, pg.fotos[0], rect, rng, { encoge: 1, borde: 2.6, rot: entre(rng, 0.7, 1.4) * (pg.espejo ? 1 : -1), cintas: ['izq', 'der'] })
      if (pg.layout === 'marco') t = caja(21, 94, 118, 12, av.titulo(pg.inicioCap ? cap : ctx.nombre, 14), '', 'text-align:center')
      else if (pg.inicioCap) t = `<div class="abs etq" style="${pg.espejo ? 'right' : 'left'}:15mm;bottom:5.5mm;transform:rotate(${pg.espejo ? 2.5 : -2.5}deg)">${esc(cap)}</div>`
    } else {
      fotos = pg.fotos.map((f, i) => av.copia(ctx, f, R(d.fotos[i]), rng)).join('')
      if (d.titulo) {
        const [x, y, w, h] = d.titulo
        if (pg.layout === 'tres-fila')
          t = caja(x, y, w, h, (pg.inicioCap ? av.titulo(cap, 16) : '<span></span>'), '', 'display:flex;align-items:center;justify-content:space-between') +
              svg(pg.inicioCap ? 128 : 70, 9, 22, 0, `<path d="M4 50Q16 30 28 50T52 50T76 50T98 50" fill="none" stroke="${AV.coral}" stroke-width="4.5" stroke-linecap="round"/>`) +
              svg(pg.inicioCap ? 112 : 54, 10, 10, -14, `<g fill="${AV.mentaClara}">${PATA}</g>`)
        else if (pg.inicioCap || pg.layout === 'uno-retrato')
          t = caja(x, y, w, h, av.titulo(pg.inicioCap ? cap : ctx.nombre, 16), '', 'display:flex;align-items:center;justify-content:center') +
              svg(x + w - 13, y + 17, 9, 16, `<path d="${DESTELLO}" fill="${AV.coral}"/>`)
      }
    }
    return seccion('avn', pg.n, av.papel + av.garabatos(rng, pg.layout === 'tres-fila' ? 2 : 3, t && d.titulo && pg.layout !== 'sangre' ? d.titulo : null) + fotos + t)
  },
  cierre(ctx, pg) {
    const rng = azar(ctx.semilla + pg.n)
    const n = esc(ctx.nombre)
    return seccion('avn', pg.n, av.papel +
      `<div class="abs" style="left:10mm;top:11mm">${av.titulo('Te quiero decir:', 17)}</div>` +
      lineas(10, 36, 78, 7, 9.6, '#9CCFC8', 'dashed') +
      svg(76, 9, 12, 14, `<path d="${CORAZON}" fill="${AV.coral}"/>`) +
      av.copia(ctx, pg.fotos[0], { x: 97, y: 9, w: 54, h: 82 }, rng, {
        encoge: 1, borde: 2.6, pie: 12, rot: 2.6, cintas: ['centro'],
        extra: `<div class="nom" style="bottom:2.6mm;font-size:${ajustar(14, n, 44, 0.6)}pt">${n}</div>`,
      }) + svg(132, 92, 14, 20, `<g fill="${AV.mostaza}">${PATA}</g>`))
  },
  contra(ctx, pg) {
    const rng = azar(ctx.semilla + 99)
    const patas = Array.from({ length: 11 }, () => svg(entre(rng, -6, 150), entre(rng, -6, 100), entre(rng, 9, 16), entre(rng, -40, 40), `<g fill="#3BAAA2">${PATA}</g>`)).join('')
    return seccion('avn', pg.n,
      `<div class="fondo" style="background:${AV.menta}"></div>${patas}` +
      av.copia(ctx, pg.fotos[0], { x: 14, y: 16, w: 46, h: 58 }, rng, { encoge: 1, borde: 2.4, pie: 8, rot: -4, cintas: ['centro'], encuadre: { aire: 1.7 } }) +
      `<h1 class="abs" style="left:70mm;top:17mm;font-weight:900;font-size:32pt;line-height:1;color:${AV.mostaza};letter-spacing:-.015em">¡Gracias!</h1>` +
      `<div class="abs pf" style="left:70.5mm;top:36mm;width:76mm;font-size:10pt;line-height:1.42;color:${AV.crema}">${esc(ctx.gracias)}</div>` +
      `<div class="abs" style="left:113mm;top:73mm;width:31mm;height:31mm;border-radius:50%;background:${AV.crema};box-shadow:0 .5mm 1.6mm rgba(20,50,45,.35);transform:rotate(6deg)"><img src="${ctx.logo}" style="position:absolute;left:5mm;top:5.6mm;width:21mm"></div>`)
  },
}


/**
 * El libro completo.
 * @param fotos      [{ id, w, h, src, mini, caja, foco, cap, nota }]  (src/mini: data URI)
 * @param variante   'A' | 'B'
 * @param datos      { nombre, frase?, gracias? }
 * @param recursos   { fuentesCss, logo }  — vienen de pdf-recursos.js
 * @returns { html, pliego, lamina, paginas, sobrantes, informe }
 */
export function componer({ fotos, variante = 'A', datos, recursos }) {
  const ctx = {
    nombre: String(datos.nombre || '').trim() || 'Mi mascota',
    frase: datos.frase || 'Cada foto guarda un pedacito de nuestra historia juntos.',
    gracias: datos.gracias || 'Las palabras que busco no existen, pues mi agradecimiento hacia ti no tiene comparación.',
    logo: recursos.logo, semilla: variante === 'A' ? 1207 : 4391, informe: [], pag: 0, campo: 'src',
  }
  const { paginas, sobrantes } = planificar(fotos, variante)
  const dibujar = campo => {
    ctx.campo = campo; ctx.informe = []
    return paginas.map(pg => { ctx.pag = pg.n; return aventura[pg.tipo === 'fotos' ? 'pagina' : pg.tipo](ctx, pg) })
  }
  const css = recursos.fuentesCss + BASE_CSS + aventura.css(ctx)
  const titulo = `${esc(ctx.nombre)} — photobook ${variante}`
  const minis = dibujar('mini')
  const secciones = dibujar('src')          // la última pasada deja el informe de la versión de imprenta
  return {
    html: documento(titulo, css, secciones.join('\n')),
    pliego: pliego(titulo, css, secciones),
    lamina: lamina(titulo, css, minis),
    paginas, sobrantes, informe: ctx.informe,
  }
}

const documento = (titulo, css, cuerpo) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title><style>${css}</style></head><body>\n${cuerpo}\n</body></html>`

// ─── Lámina de vista ─────────────────────────────────────────────────────────
// El libro abierto, pliego a pliego, en una sola imagen: es lo que el equipo
// mira para escoger entre la versión A y la B. Usa las miniaturas (pesa poco).
export const LAMINA = { ancho: 1600, escala: 0.62 }
export function altoLamina(nPaginas) {
  const filas = Math.ceil((nPaginas / 2) / 2)
  return Math.round(24 * 2 + filas * (PAG.h * 3.7795 * LAMINA.escala) + (filas - 1) * 22)
}
function lamina(titulo, css, secciones) {
  const n = secciones.length
  const pares = [[n, 1]]
  for (let p = 2; p < n; p += 2) pares.push([p, p + 1])
  const cssLamina = css.replace(/@page\{[^}]*\}/, '') + `
html,body{background:#ECE9E4}
.lam{display:grid;grid-template-columns:1fr 1fr;gap:22px 26px;padding:24px;width:${LAMINA.ancho}px}
.par{display:flex;justify-content:center}
.par>div{display:flex;zoom:${LAMINA.escala};box-shadow:0 2mm 5mm rgba(60,50,40,.22)}
.par .pg{break-after:auto;flex:none}
.par .pg+.pg{border-left:.2mm solid rgba(0,0,0,.14)}
`
  return documento(titulo + ' · vista', cssLamina,
    `<div class="lam">${pares.map(([a, b]) => `<div class="par"><div>${secciones[a - 1]}${secciones[b - 1]}</div></div>`).join('')}</div>`)
}

// ─── Pliego de imprenta ──────────────────────────────────────────────────────
// El mismo montaje que el photobook de hoy: pliego de 32 × 45 cm por las dos
// caras, 4 tiras de 32 × 11,25 por cara. Cada tira se corta, se dobla al medio y
// se anida: la de ARRIBA es la de afuera (portada) y la de ABAJO la del centro.
// La cara 2 va detrás de la 1 volteando el pliego por el lado largo (como un libro).
export const PLIEGO = { w: 320, h: 450, tiras: 4 }
export function imposicion(nPaginas = 16) {
  const tiras = nPaginas / 4
  const cara1 = [], cara2 = []
  for (let k = 1; k <= tiras; k++) {
    cara1.push([nPaginas + 2 - 2 * k, 2 * k - 1])      // por fuera:  16|1 · 14|3 · 12|5 · 10|7
    cara2.push([2 * k, nPaginas + 1 - 2 * k])          // por dentro:  2|15 · 4|13 · 6|11 · 8|9
  }
  return [cara1, cara2]
}
function pliego(titulo, css, secciones) {
  const marcas = Array.from({ length: PLIEGO.tiras - 1 }, (_, i) => {
    const y = r2((i + 1) * PAG.h)
    return `<i class="corte" style="left:0;top:${y}mm"></i><i class="corte" style="right:0;top:${y}mm"></i>`
  }).join('')
  const caras = imposicion(secciones.length).map(filas =>
    `<div class="pliego">${filas.map(([izq, der], f) =>
      `<div class="celda" style="left:0;top:${r2(f * PAG.h)}mm">${secciones[izq - 1]}</div>` +
      `<div class="celda" style="left:${PAG.w}mm;top:${r2(f * PAG.h)}mm">${secciones[der - 1]}</div>`).join('')}${marcas}</div>`).join('\n')
  const cssPliego = css.replace(/@page\{[^}]*\}/, `@page{size:${PLIEGO.w}mm ${PLIEGO.h}mm;margin:0}`) + `
.pliego{position:relative;width:${PLIEGO.w}mm;height:${PLIEGO.h}mm;overflow:hidden;break-after:page}
.celda{position:absolute;width:${PAG.w}mm;height:${PAG.h}mm}
.celda .pg{break-after:auto}
.corte{position:absolute;display:block;width:7mm;border-top:.12mm solid #6b6b6b}
`
  return documento(titulo + ' · pliego', cssPliego, caras)
}
