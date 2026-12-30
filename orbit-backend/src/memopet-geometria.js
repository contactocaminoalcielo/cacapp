// Abertura interior de la huella superior izquierda de «MEMOPETS PDF ENCUADRE».
// Las cuatro aberturas coinciden. Curvas Bézier originales a escala 1:1, giradas
// 90° en sentido horario. La punta va hacia los dedos de la huella, arriba.
// Milímetros, eje Y hacia abajo. Este módulo se usa en Studio y en el PDF.
export const ANCHO = 70.48694
export const ALTO = 57.30623
export const FOTO_ANCHO = 84.68
export const FOTO_ALTO = 62.31
export const VERSION_MOLDE = 3
export const ZOOM_MIN = 1
export const ZOOM_MAX = 3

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

// Línea de corte: la abertura desplazada 2 mm hacia afuera, en las mismas
// coordenadas. Ese borde de papel se apoya detrás del MDF y evita que se vea
// el filo de la foto. El encuadre y los controles siguen usando CORAZON.
export const MARGEN_CORTE = 2
export const CORTE = `M 55.02218 59.22229
C 59.96840 58.90212 63.42584 58.30079 66.66793 55.40137
C 72.19985 50.45412 74.24607 40.89757 70.82863 33.26802
C 68.78678 28.70952 65.78072 25.52138 61.38312 20.92142
C 58.89866 18.32264 56.84311 15.47284 54.94543 12.34201
C 52.15540 7.73898 50.17854 4.47894 46.61650 1.88478
C 40.26081 -2.74393 34.26766 -2.42984 30.10988 -1.24389
C 24.27002 0.42184 20.40499 4.57110 17.46558 9.24491
C 15.49403 12.37976 13.91289 15.50577 11.74072 17.93740
C 8.75268 21.28237 7.16489 22.74530 3.74515 26.71235
C -0.14129 31.22078 -3.20956 37.34273 -1.53344 45.66304
C 0.12389 53.89008 6.77911 58.98233 14.53637 59.26060
C 18.79554 59.41339 22.35887 58.03022 26.32534 56.85073
C 33.03111 54.85666 38.70178 55.37651 43.76314 56.91756
C 48.51182 58.36341 50.48221 59.51617 55.02218 59.22229 Z`

const limitar = (v,min,max) => Math.max(min, Math.min(max,v))

// El origen es la esquina del rectángulo del corazón. La zona impresa se
// extiende a los cuatro lados. Zoom 1 cubre también esa zona exterior.
const izquierda = (ANCHO-FOTO_ANCHO)/2
const arriba = (ALTO-FOTO_ALTO)/2
function dimensiones({aspecto,zoom}) {
  const z = limitar(zoom,ZOOM_MIN,ZOOM_MAX)
  return {ancho:Math.max(FOTO_ANCHO,FOTO_ALTO*aspecto)*z, alto:Math.max(FOTO_ALTO,FOTO_ANCHO/aspecto)*z}
}

// Centro de la imagen en porcentajes de la abertura. Al arrastrar, el
// desplazamiento máximo es la mitad del exceso de foto en cada eje.
export function limitesEncuadre(encuadre) {
  const {ancho,alto} = dimensiones(encuadre)
  const dx = 50*(ancho-FOTO_ANCHO)/ANCHO, dy = 50*(alto-FOTO_ALTO)/ALTO
  return {x:[50-dx,50+dx],y:[50-dy,50+dy]}
}

export function limitarEncuadre({x,y,zoom,aspecto}) {
  const limites = limitesEncuadre({aspecto,zoom})
  return {x:limitar(x,...limites.x),y:limitar(y,...limites.y),zoom:limitar(zoom,ZOOM_MIN,ZOOM_MAX),aspecto}
}

export function colocarFoto(encuadre) {
  const {x,y} = limitarEncuadre(encuadre)
  const {ancho,alto} = dimensiones(encuadre)
  return {x:x*ANCHO/100-ancho/2,y:y*ALTO/100-alto/2,ancho,alto}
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
export function limitesLaterales(bordes,fin,top,ancho,alto,margen=1.5) {
  let min = -Infinity, max = Infinity
  for (const [i, [izq, desde, der]] of bordes.entries()) {
    const hasta = bordes[i+1]?.[1] ?? fin
    // Evitar saltar una fila por redondeo al recuperar la posición desde porcentajes.
    const ultimo = Math.ceil((top+hasta*alto+margen)*4-1e-7)
    for (let k = Math.floor((top+desde*alto-margen)*4+1e-7); k <= ultimo; k++) {
      const fila = abertura[k]
      if (fila?.length !== 2) return null
      min = Math.max(min,fila[0]+margen-izq*ancho)
      max = Math.min(max,fila[1]-margen-der*ancho)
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

// Buscar de mayor a menor tamaño. Cada posición debe cumplir a la vez el
// margen interior de la cabeza y la cobertura exterior de la foto impresa.
function ajustar(aspecto, { bordes, fin, x, y }, maxZoom, margen=1.5) {
  const base = dimensiones({aspecto,zoom:ZOOM_MIN})
  const inicio = bordes[0][1]
  const extension = Math.max(...bordes.map(([a,,b]) => b-a))
  const tope = Math.min(maxZoom,50/((fin-inicio)*base.alto),(ANCHO-3)/(extension*base.ancho))
  if (tope < ZOOM_MIN) return null
  for (let n = 0; ; n++) {
    const zoom = Math.max(ZOOM_MIN,tope-n*.01)
    const ancho = base.ancho*zoom, alto = base.alto*zoom
    // La hendidura empieza a 53,56 mm. El perfil está muestreado cada
    // 0,25 mm. Probar ambos extremos aunque haya muy poco desplazamiento.
    const desde = Math.max(arriba+(FOTO_ALTO-alto),2-inicio*alto)
    const hasta = Math.min(arriba,52-fin*alto)
    let mejor, costo = Infinity
    for (let k=0; k<=Math.ceil((hasta-desde)*4); k++) {
      const top = Math.min(hasta,desde+k/4)
      if (top<desde) break
      const limites = limitesLaterales(bordes,fin,top,ancho,alto,margen)
      if (!limites) continue
      const min = Math.max(limites.min,izquierda+(FOTO_ANCHO-ancho))
      const max = Math.min(limites.max,izquierda)
      if (min>max) continue
      const preferida = ANCHO/2-x*ancho
      const left = limitar(preferida,min,max)
      const penalidad = Math.abs(top+y*alto-ALTO*.52)+2.5*Math.abs(left-preferida)
      if (penalidad < costo) {
        costo = penalidad
        mejor = limitarEncuadre({aspecto,zoom,x:100*(left+ancho/2)/ANCHO,y:100*(top+alto/2)/ALTO})
      }
    }
    if (mejor || zoom===ZOOM_MIN) return mejor
  }
}

export function completaMemopet(aspecto) {
  return {aspecto,zoom:ZOOM_MIN,x:50,y:50}
}

// Si la cabeza no cabe, conservar todo el campo posible, acercar los
// rasgos a la zona ancha del MDF y pedir revisión en lugar de añadir fondo.
function centrarRasgos(aspecto,x,y,zoom=1) {
  const base = {...completaMemopet(aspecto),zoom}
  const {ancho,alto} = dimensiones(base)
  return limitarEncuadre({...base,x:50+100*(.5-x)*ancho/ANCHO,y:52+100*(.5-y)*alto/ALTO})
}

// Solo se admiten las tres referencias de la misma cabeza. Las versiones
// previas del detector no incluían estos puntos.
export function distanciaOjos(c,aspecto) {
  if (!cabezaValida(c) || c.rasgos?.length!==3 || !Array.isArray(c.rasgos) ||
      !c.rasgos.every(p=>Array.isArray(p) && p.length===2 && p.every(n=>Number.isFinite(n) && n>=0 && n<=1))) return 0
  const [[x1,y1],[x2,y2],[xn,yn]] = c.rasgos
  const d = Math.hypot(x1-x2,(y1-y2)/aspecto)
  if (d<.02 || d>.6 || Math.abs((x1+x2)/2-c.x)>.005 || Math.abs((y1+y2)/2-c.y)>.005 ||
      Math.abs(xn-c.x)>.7*d || yn<=c.y || yn>=c.fin || Math.min(y1,y2)<c.bordes[0][1]) return 0
  return d
}

export function encuadrarMemopet(aspecto, sujeto, ajustes) {
  if (ajustes?.modo === 'manual') {
    return {encuadre:limitarEncuadre({...ajustes,aspecto}), modo:'manual'}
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
        const retrato = ajustar(aspecto,{...c,bordes:[franja]},2.25)
        return {encuadre:retrato || centrarRasgos(aspecto,c.x,c.y),modo:'aproximado'}
      }
      const encuadre = ajustar(aspecto,c,ZOOM_MAX)
      if (encuadre) return {encuadre, modo:'rostro'}
      // Aprovechar incluso un margen menor si conserva la cabeza. La
      // validación de impresión sigue exigiendo los 1,5 mm completos.
      for (const margen of [1,.5,0]) {
        const rescate = ajustar(aspecto,c,1,margen)
        if (rescate) return {encuadre:rescate,modo:'recorte'}
      }
      return {encuadre:centrarRasgos(aspecto,c.x,c.y),modo:'recorte'}
    }
    const {x0,x1,y0,y1} = sujeto
    if (cabezaValida(c)) {
      const d = distanciaOjos(c,aspecto)
      const ancho = dimensiones(completaMemopet(aspecto)).ancho
      const zoom = d ? limitar(12/(d*ancho),1,ZOOM_MAX) : 1
      return {encuadre:centrarRasgos(aspecto,c.x,c.y,zoom),modo:'silueta'}
    }
    if ([x0,x1,y0,y1].every(Number.isFinite) && x1>x0 && y1>y0) {
      const x = (x0+x1)/2, y = (y0+y1)/2
      const encuadre = ajustar(aspecto,{bordes:[[x0,y0,x1]],fin:y1,x,y},1.6)
      // En un retrato de cuerpo entero, la cabeza se sitúa en el tramo
      // superior de la silueta. Centrar el cuerpo puede dejarla fuera.
      const foco = y0+Math.min((y1-y0)/2,.29*aspecto)
      return {encuadre:encuadre || centrarRasgos(aspecto,x,foco),modo:'silueta'}
    }
  }
  return {encuadre:completaMemopet(aspecto), modo:'completa'}
}
