// Abertura interior de la huella superior izquierda de «MEMOPETS PDF ENCUADRE».
// Las cuatro aberturas coinciden. Curvas Bézier originales a escala 1:1, giradas
// -90° y trasladadas al origen de sus extremos reales (no al de sus controles).
// Milímetros, eje Y hacia abajo. Este módulo se usa en Studio y en el PDF.
export const ANCHO = 70.48694
export const ALTO = 57.30623
export const FOTO_ANCHO = 84.68
export const FOTO_ALTO = 62.31

export const CORAZON = `M 15.59395 0.07976
C 11.11394 0.07976 7.48055 1.31444 5.15225 3.39566
C -0.20965 8.19316 -1.30323 17.01214 1.48357 23.22064
C 3.56486 27.87703 7.12767 31.40463 10.54947 35.00275
C 13.15984 37.71893 15.31164 40.71743 17.25186 43.92753
C 19.43897 47.52566 21.52026 51.22965 25.04785 53.80475
C 29.56316 57.08544 34.50177 58.14364 39.82847 56.62683
C 45.01405 55.14523 48.50634 51.47656 51.32835 46.99656
C 53.23325 43.96285 54.85596 40.75274 57.25467 38.03643
C 59.90036 35.10855 62.65185 32.28643 65.22695 29.28803
C 69.53066 24.31415 71.40024 18.74054 70.05977 12.03815
C 68.57817 4.73604 62.79296 0.29125 55.87887 0.04434
C 51.96325 -0.09676 48.36505 1.27903 44.73166 2.37254
C 38.48783 4.20684 32.42035 4.24215 26.14126 2.30195
C 22.61387 1.24386 19.12155 -0.37885 15.59395 0.07976 Z`

// (x,y) es el centro de la fotografía, como porcentaje del marco. Zoom 1
// llena su rectángulo envolvente sin deformar la imagen de la familia.
export function colocarFoto({ x, y, zoom, aspecto }) {
  const ancho = Math.max(ANCHO, ALTO * aspecto) * zoom
  const alto = ancho / aspecto
  return { x: x * ANCHO / 100 - ancho / 2, y: y * ALTO / 100 - alto / 2, ancho, alto }
}

// Intersecciones con las dos paredes del corazón cada 0,25 mm. Por debajo
// de la hendidura superior siempre hay un solo intervalo visible por fila.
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
        const [izq, der] = filas[k] || [ANCHO, 0]
        filas[k] = [Math.min(izq,corte), Math.max(der,corte)]
      }
      x = x1
      y = y1
    }
  }
  return filas
}
const abertura = medirAbertura()
const limitar = (v,min,max) => Math.max(min, Math.min(max,v))

// El detector entrega franjas normalizadas [izquierda, arriba, derecha].
// Se protege todo el ancho de cada franja hasta el inicio de la siguiente,
// con margen para el corte, incluso donde el corazón se estrecha abajo.
function ajustar(aspecto, { bordes, fin, x, y }, maxZoom, alturaObjetivo = 43) {
  const base = colocarFoto({aspecto, zoom:1, x:50, y:50})
  const inicio = bordes[0][1]
  const extension = Math.max(...bordes.map(([a,,b]) => b-a))
  const zoomObjetivo = Math.min(maxZoom, alturaObjetivo / ((fin-inicio)*base.alto), ANCHO / (extension*base.ancho))
  let mejor, costo = Infinity
  for (let n = 0; n < 55; n++) {
    const zoom = zoomObjetivo * .96**n
    const ancho = base.ancho*zoom, alto = base.alto*zoom
    for (let arriba = 5.5; arriba <= Math.min(20, 54 - (fin-inicio)*alto); arriba += .5) {
      const top = arriba - inicio*alto
      let min = -Infinity, max = Infinity
      for (const [i, [izq, desde, der]] of bordes.entries()) {
        const hasta = bordes[i+1]?.[1] ?? fin
        const ultimo = Math.ceil((top+hasta*alto+1.5)*4)
        for (let k = Math.floor((top+desde*alto-1.5)*4); k <= ultimo; k++) {
          const [a,b] = abertura[k]
          min = Math.max(min,a+1.5-izq*ancho)
          max = Math.min(max,b-1.5-der*ancho)
        }
        if (min > max) break
      }
      if (min > max) continue
      const preferida = ANCHO/2-x*ancho
      const left = limitar(preferida, min, max)
      // Priorizar un retrato amplio con los ojos centrados y sin bandas de fondo.
      const margen = Math.max(0,left) + Math.max(0,ANCHO-left-ancho) +
        Math.max(0,top) + Math.max(0,ALTO-top-alto)
      const penalidad = 1.3*n + Math.abs(top+y*alto-ALTO*.42) + 2.5*Math.abs(left-preferida) + margen*.65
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
    if (c && !c.tocaBorde && c.bordes?.length && c.bordes.length <= 32 &&
        [c.x,c.y,c.fin].every(v => Number.isFinite(v) && v>=0 && v<=1) && c.y < c.fin &&
        c.bordes.every(([a,b,d],i) => a>=0 && a<d && d<=1 && b>=0 && b<(c.bordes[i+1]?.[1] ?? c.fin))) {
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
