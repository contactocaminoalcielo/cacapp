// Abertura interior de la huella superior izquierda de «MEMOPETS PDF ENCUADRE».
// Las cuatro aberturas coinciden. Curvas Bézier originales a escala 1:1, giradas
// 90° en sentido horario. La punta va hacia los dedos de la huella, arriba.
// Milímetros, eje Y hacia abajo. Este módulo se usa en Studio y en el PDF.
export const ANCHO = 70.48694
export const ALTO = 57.30623
export const FOTO_ANCHO = 84.68
export const FOTO_ALTO = 62.31
export const VERSION_MOLDE = 2

export const CORAZON = `M 54.89299 57.22647
C 59.37300 57.22647 63.00639 55.99179 65.33469 53.91057
C 70.69659 49.11307 71.79017 40.29409 69.00337 34.08559
C 66.92208 29.42920 63.35927 25.90160 59.93747 22.30348
C 57.32710 19.58730 55.17530 16.58880 53.23508 13.37870
C 51.04797 9.78057 48.96668 6.07658 45.43909 3.50148
C 40.92378 0.22079 35.98517 -0.83741 30.65847 0.67940
C 25.47289 2.16100 21.98060 5.82967 19.15859 10.30967
C 17.25369 13.34338 15.63098 16.55349 13.23227 19.26980
C 10.58658 22.19768 7.83509 25.01980 5.25999 28.01820
C 0.95628 32.99208 -0.91330 38.56569 0.42717 45.26808
C 1.90877 52.57019 7.69398 57.01498 14.60807 57.26189
C 18.52369 57.40299 22.12189 56.02720 25.75528 54.93369
C 31.99911 53.09939 38.06659 53.06408 44.34568 55.00428
C 47.87307 56.06237 51.36539 57.68508 54.89299 57.22647 Z`

// (x,y) es el centro de la fotografía, como porcentaje del marco. Zoom 1
// llena su rectángulo envolvente sin deformar la imagen de la familia.
export function colocarFoto({ x, y, zoom, aspecto }) {
  const ancho = Math.max(ANCHO, ALTO * aspecto) * zoom
  const alto = ancho / aspecto
  return { x: x * ANCHO / 100 - ancho / 2, y: y * ALTO / 100 - alto / 2, ancho, alto }
}

// Por debajo de la hendidura hay dos intervalos visibles, uno por lóbulo.
function medirAbertura() {
  const filas = []
  const puntos = CORAZON.match(/-?\d+\.\d+/g).map(Number)
  const bezier = (i, t, u) => u**3 * puntos[i] + 3*t*u*u * puntos[i+2] +
    3*t*t*u * puntos[i+4] + t**3 * puntos[i+6]
  for (let i = 0; i + 7 < puntos.length; i += 6) {
    let x = puntos[i], y = puntos[i+1]
    for (let j = 1; j <= 80; j++) {
      const t = j/80
      const x1 = bezier(i,t,1-t), y1 = bezier(i+1,t,1-t)
      for (let k = Math.ceil(4*Math.min(y,y1)); k < 4*Math.max(y,y1); k++) {
        const corte = x + (x1-x)*(k/4-y)/(y1-y)
        if (!filas[k]) filas[k] = []
        filas[k].push(corte)
      }
      x = x1
      y = y1
    }
  }
  return filas.map(fila => fila.sort((a,b) => a-b))
}
const abertura = medirAbertura()
const limitar = (v,min,max) => Math.max(min, Math.min(max,v))

export function dentroDeAbertura(x,y) {
  const fila = abertura[Math.round(y*4)]
  if (!fila) return false
  for (let i = 0; i < fila.length; i += 2) {
    if (x >= fila[i] && x <= fila[i+1]) return true
  }
  return false
}

export function cabezaValida(c) {
  const fracciones = valores => valores.every(v => Number.isFinite(v) && v>=0 && v<=1)
  return !!c && Array.isArray(c.bordes) && c.bordes.length > 0 && c.bordes.length <= 32 &&
    fracciones([c.x,c.y,c.fin]) && c.y < c.fin &&
    c.bordes.every((fila,i) => Array.isArray(fila) && fila.length===3 && fracciones(fila) &&
      fila[0]<fila[2] && fila[1]<(c.bordes[i+1]?.[1] ?? c.fin)) && c.bordes[0][1] <= c.y
}

// El detector entrega franjas normalizadas [izquierda, arriba, derecha].
// Se protege todo el ancho de cada franja hasta el inicio de la siguiente,
// con margen para el corte, incluso donde la huella se estrecha sobre las orejas.
function limitesLaterales(bordes,fin,top,ancho,alto) {
  let min = -Infinity, max = Infinity
  for (const [i, [izq, desde, der]] of bordes.entries()) {
    const hasta = bordes[i+1]?.[1] ?? fin
    // Evitar saltar una fila por redondeo al recuperar la posición desde porcentajes.
    const ultimo = Math.ceil((top+hasta*alto+1.5)*4-1e-7)
    for (let k = Math.floor((top+desde*alto-1.5)*4+1e-7); k <= ultimo; k++) {
      const fila = abertura[k]
      if (fila?.length !== 2) return null
      min = Math.max(min,fila[0]+1.5-izq*ancho)
      max = Math.min(max,fila[1]-1.5-der*ancho)
    }
    if (min > max) return null
  }
  return {min,max}
}

// Verificar la posición final, también después de ampliar o arrastrar la foto.
export function cabezaEnMarco({x,y,ancho,alto}, cabeza) {
  const limites = limitesLaterales(cabeza.bordes,cabeza.fin,y,ancho,alto)
  return !!limites && x >= limites.min-1e-6 && x <= limites.max+1e-6
}

function ajustar(aspecto, { bordes, fin, x, y }, maxZoom, alturaObjetivo = 43) {
  const base = colocarFoto({aspecto, zoom:1, x:50, y:50})
  const inicio = bordes[0][1]
  const extension = Math.max(...bordes.map(([a,,b]) => b-a))
  const zoomObjetivo = Math.min(maxZoom, alturaObjetivo / ((fin-inicio)*base.alto), ANCHO / (extension*base.ancho))
  let mejor, costo = Infinity
  for (let n = 0; n < 55; n++) {
    const zoom = zoomObjetivo * .96**n
    const ancho = base.ancho*zoom, alto = base.alto*zoom
    // La hendidura empieza a 53,56 mm. Reservar 1,5 mm más el redondeo
    // del muestreo e incluir la zona ancha inferior en la búsqueda.
    for (let arriba = 3.5; arriba <= 51.5 - (fin-inicio)*alto; arriba += .5) {
      const top = arriba - inicio*alto
      const limites = limitesLaterales(bordes,fin,top,ancho,alto)
      if (!limites) continue
      const preferida = ANCHO/2-x*ancho
      const left = limitar(preferida, limites.min, limites.max)
      // Priorizar un retrato amplio con los ojos centrados y sin bandas de fondo.
      const margen = Math.max(0,left) + Math.max(0,ANCHO-left-ancho) +
        Math.max(0,top) + Math.max(0,ALTO-top-alto)
      const penalidad = 1.3*n + Math.abs(top+y*alto-ALTO*.52) + 2.5*Math.abs(left-preferida) + margen*.65
      if (penalidad < costo) {
        costo = penalidad
        mejor = {aspecto, zoom, x:100*(left+ancho/2)/ANCHO, y:100*(top+alto/2)/ALTO}
      }
    }
    if (1.3*n >= costo) break
  }
  return mejor
}

export function completaMemopet(aspecto) {
  return ajustar(aspecto, {bordes:[[0,0,1]], fin:1, x:.5, y:.5}, 1)
}

export function encuadrarMemopet(aspecto, sujeto, ajustes) {
  if (ajustes?.modo === 'manual') {
    const {x,y,zoom} = ajustes
    return {encuadre:{x,y,zoom,aspecto}, modo:'manual'}
  }
  if (sujeto && ajustes?.modo !== 'completa') {
    const c = sujeto.cabeza
    if (cabezaValida(c) && !c.tocaBorde && c.fin<1) {
      // Un rascador o una silla unidos a la silueta pueden ocupar casi
      // toda la foto. Usar los rasgos como referencia para una propuesta
      // revisable cuando la máscara supera mucho el tamaño de la cara.
      const distancia = c.fin - c.y
      const ancho = Math.max(...c.bordes.map(([a,,b]) => b-a)) * aspecto
      if (c.y - c.bordes[0][1] > 2.7*distancia && ancho > 4.2*distancia) {
        const radio = 1.3*distancia/aspecto
        const franja = [Math.max(0,c.x-radio),Math.max(0,c.y-1.55*distancia),Math.min(1,c.x+radio)]
        const retrato = ajustar(aspecto,{...c,bordes:[franja]},2.25,38)
        if (retrato) return {encuadre:retrato,modo:'aproximado'}
      }
      const encuadre = ajustar(aspecto,c,2.25,36)
      if (encuadre) return {encuadre, modo:'rostro'}
    }
    const {x0,x1,y0,y1} = sujeto
    const encuadre = ajustar(aspecto, {bordes:[[x0,y0,x1]], fin:y1, x:(x0+x1)/2, y:(y0+y1)/2}, 1.6)
    if (encuadre) return {encuadre, modo:'silueta'}
  }
  return {encuadre:completaMemopet(aspecto), modo:'completa'}
}
