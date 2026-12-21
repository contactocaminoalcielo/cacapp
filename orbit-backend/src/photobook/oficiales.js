// Plantillas aprobadas. Cada marco corresponde a una posición, no a un archivo:
// dos elecciones de la misma foto en el pedido cuentan como dos posiciones.
import { readFileSync } from 'node:fs'
import { encuadrar, imposicion } from './motor.js'

export const CANTIDAD = 29
export const DISENOS = {
  B:  { titulo: 'Mi fotoaventura',       fuente: 'lilita-one', peso: 400, tam: 20, ancho: 64 },
  C:  { titulo: 'Pasaporte de aventuras', fuente: 'pacifico',   peso: 400, tam: 20, ancho: 68 },
  H3: { titulo: 'Luz de bosque',          fuente: 'caveat',     peso: 600, tam: 24, ancho: 53 },
}
export const variantes = Object.keys(DISENOS)
export const medidas = [319.88, 450.06]

// El original trae primero los interiores. La portada va a la derecha de
// la primera tira de la cara 2. Volteo físico por el borde largo.
export const tiras = imposicion(16).reverse().flat()
export function recurso(id, ext) {
  if (!Object.hasOwn(DISENOS, id)) throw new Error('Diseño de photobook desconocido')
  return new URL('../../pdf/photobook/' + id + '.' + ext, import.meta.url)
}

export const marcos = Object.fromEntries(variantes.map(id => {
  const lista = JSON.parse(readFileSync(recurso(id, 'json'), 'utf8'))
  if (lista.length !== CANTIDAD) throw new Error('Plantilla incompleta de ' + DISENOS[id].titulo)
  return [id, lista.map(m => ({ ...m, pag: tiras[m.tira - 1][m.lado] }))]
}))

// Asignación de coste mínimo (algoritmo húngaro, O(n³)). Un emparejamiento
// global evita gastar la única horizontal a mitad del libro o repetir fotos.
function asignar(costes) {
  const n = costes.length
  const ceros = () => Array(n + 1).fill(0)
  const u = ceros(), v = ceros(), p = ceros(), anterior = ceros()
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j = 0
    const distancia = Array(n + 1).fill(Infinity)
    const vistos = new Set()
    do {
      vistos.add(j)
      const fila = p[j]
      let delta = Infinity, sig = 0
      for (let k = 1; k <= n; k++) {
        if (vistos.has(k)) continue
        const d = costes[fila - 1][k - 1] - u[fila] - v[k]
        if (d < distancia[k]) { distancia[k] = d; anterior[k] = j }
        if (distancia[k] < delta) { delta = distancia[k]; sig = k }
      }
      if (!Number.isFinite(delta)) throw new Error('Una foto tiene dimensiones inválidas')
      for (let k = 0; k <= n; k++) {
        if (vistos.has(k)) { u[p[k]] += delta; v[k] -= delta }
        else distancia[k] -= delta
      }
      j = sig
    } while (p[j])
    do {
      const k = anterior[j]
      p[j] = p[k]
      j = k
    } while (j)
  }
  const indice = []
  for (let j = 1; j <= n; j++) indice[p[j] - 1] = j - 1
  return indice
}

function opcion(f, m) {
  const e = encuadrar(f, m, { aire: 1.32, zmax: 1.23 })
  const { izq, arr, vw, vh } = e.ventana
  const aspecto = Math.abs(Math.log((f.w / f.h) / (m.w / m.h)))
  const portada = m.pag === 1
  // Frente a un recorte del sujeto, ajustar la imagen entera con paspartú.
  const entera = e.perdida > 0.015 || (f.origen !== 'ia' && aspecto > .44)
  const escala = Math.min(m.w / f.w, m.h / f.h)
  const w = entera ? escala * f.w : m.w / vw
  const h = entera ? escala * f.h : m.h / vh
  const dpi = 25.4 * f.w / w
  const x = m.x + (entera ? (m.w - w) / 2 : -izq * w)
  const y = m.y + (entera ? (m.h - h) / 2 : -arr * h)
  const calidad = 5 - f.nota
  const coste = (entera ? 34 : 0) + 32 * aspecto + Math.max(0, 260 - dpi) * .17
    + Math.max(0, 150 - dpi) * .55 + (m.tema === f.cap ? 0 : 10)
    + (portada ? calidad * 19 + (f.cap === 'retratos' ? 0 : 14) + (entera ? 90 : 0) : calidad * m.w * .028)
  return { coste, entera, dpi: Math.floor(dpi), x, y, w, h }
}

// Distanciar selecciones idénticas en el libro sin omitirlas ni sacrificar
// la portada. Si no hay una alternativa segura conservamos el encuadre.
function separarRepetidas(fotos, huecos, opciones, indices) {
  const grupo = i => Math.floor(huecos[i].pag / 2)
  const vista = new Map()
  for (const [i, f] of fotos.entries()) {
    if (!f.src || !vista.has(f.src)) { vista.set(f.src, i); continue }
    const origen = indices.indexOf(vista.get(f.src))
    const misma = indices.indexOf(i)
    if (Math.abs(grupo(origen) - grupo(misma)) > 1) continue
    const mover = huecos[misma].pag === 1 ? origen : misma
    const fija = mover === origen ? misma : origen
    let mejor = -1, coste = 20
    for (let j = 0; j < indices.length; j++) {
      if (huecos[j].pag === 1 || Math.abs(grupo(fija) - grupo(j)) <= 1) continue
      const a = indices[mover], b = indices[j]
      if (fotos[b].src === f.src) continue
      const extra = opciones[mover][b].coste + opciones[j][a].coste - opciones[mover][a].coste - opciones[j][b].coste
      if (extra < coste) { mejor = j; coste = extra }
    }
    if (mejor >= 0) [indices[mover], indices[mejor]] = [indices[mejor], indices[mover]]
  }
}

export function planOficial(fotos, variante, portadas = new Set()) {
  if (!variantes.includes(variante)) throw new Error('Diseño inválido')
  if (fotos.length !== CANTIDAD) throw new Error('Selecciona 29 fotos para el photobook')
  const huecos = marcos[variante]
  const opciones = huecos.map(m => fotos.map(f => opcion(f, m)))
  const indices = asignar(opciones.map((fila, i) => fila.map((o, j) => {
    if (huecos[i].pag !== 1) return o.coste
    const usada = portadas.has(fotos[j].src || fotos[j].id)
    const exterior = variante === 'H3' && fotos[j].cap === 'paseos'
    return o.coste + (usada ? 29 : 0) - (exterior ? 16 : 0)
  })))
  separarRepetidas(fotos, huecos, opciones, indices)
  const plan = Array.from({ length: 16 }, (_, i) => ({
    n: i + 1, tipo: i === 0 ? 'portada' : i === 15 ? 'agradecimiento' : i === 1 ? 'dedicatoria' : 'fotos', fotos: [],
  }))
  const posiciones = indices.map((indice, i) => {
    const foto = fotos[indice].id
    const m = huecos[i]
    plan[m.pag - 1].fotos.push(foto)
    return { indice, foto, pag: m.pag, ...opciones[i][indice] }
  })
  return { posiciones, plan }
}
