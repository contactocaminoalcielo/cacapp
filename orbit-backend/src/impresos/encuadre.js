import sharp from 'sharp'
import { componerRostro } from './rostro.js'
import { protegerPerfil } from './margen.js'
import { ajustesValidos, calcularEncuadre } from '../altar-foto.js'

// Mapa de píxeles exteriores acumulados. Una consulta comprueba la franja
// completa, incluso si atraviesa el entrante del corazón entre ambos lóbulos.
const N = 256
async function zonaVisible(marco, mw, mh) {
  const {x=0, y=0, w=mw, h=mh, radio=h/6, clip} = marco || {}
  if (![x,y,w,h,radio].every(Number.isFinite) || w<=0 || h<=0 || radio<0 ||
      (clip && !/^[MLCZ0-9., +\-\s]+$/.test(clip))) throw Error('MARCO')
  const figura = clip ? `<path d="${clip}"/>` :
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${radio}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"
    viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none">${figura}</svg>`
  const alfa = await sharp(Buffer.from(svg)).extractChannel('alpha').raw().toBuffer()
  const paso = N+1, suma = new Uint32Array(paso*paso)
  for (let f=0; f<N; f++) {
    let fuera = 0
    for (let c=0; c<N; c++) {
      if (alfa[f*N+c]<255) fuera++
      suma[(f+1)*paso+c+1] = suma[f*paso+c+1] + fuera
    }
  }
  return (l,t,r,b) => l>=0 && t>=0 && r<=N && b<=N &&
    suma[b*paso+r]-suma[t*paso+r]-suma[b*paso+l]+suma[t*paso+l]===0
}

// Mayor rectángulo de la proporción original que cabe íntegro en el recorte.
// El fondo puede llenarse por separado sin estirar la imagen ni tapar los bordes.
function fotoEntera(visible, proporcion) {
  let min=1, max=N, mejor
  while (min<=max) {
    const lado = Math.floor((min+max)/2)
    const w = lado*Math.min(1,proporcion), h = lado*Math.min(1,1/proporcion)
    const a = Math.ceil(w), b = Math.ceil(h)
    let distancia = Infinity
    for (let y=0; y<=N-b; y++) {
      for (let x=0; x<=N-a; x++) {
        if (!visible(x,y,x+a,y+b)) continue
        const d = (x+a/2-N/2)**2+(y+b/2-N/2)**2
        if (d>=distancia) continue
        distancia = d
        mejor = {x:(x+(a-w)/2)/N, y:(y+(b-h)/2)/N, w:w/N, h:h/N}
      }
    }
    if (Number.isFinite(distancia)) min=lado+1
    else max=lado-1
  }
  if (!mejor) throw Error('MARCO')
  return mejor
}

const unidad = n => Number.isFinite(n) && n>=0 && n<=1
function franjas(s) {
  if (!s) return null
  const c = s.cabeza
  if (!c) {
    if (![s.x0,s.y0,s.x1,s.y1].every(unidad) || s.x0>=s.x1 || s.y0>=s.y1) return null
    return [[s.x0,s.y0,s.x1,s.y1]]
  }
  if (c.tocaBorde || ![c.x,c.y,c.fin].every(unidad) ||
      !Array.isArray(c.bordes) || !c.bordes.length) return null
  const zonas = []
  for (const fila of c.bordes) {
    if (!Array.isArray(fila) || fila.length!==3 || !fila.every(unidad)) return null
    const [l,t,r] = fila
    if (l>=r || t>=c.fin || (zonas.length && t<=zonas.at(-1)[1])) return null
    if (zonas.length) zonas.at(-1)[3] = t
    zonas.push([l,t,r,c.fin])
  }
  return zonas
}

// El encuadre de Studio ya centra los ojos y reserva las orejas. En una
// silueta irregular se busca el menor desplazamiento que proteja cada franja.
function proteger(visible, zonas, {w,h}, {left,top,width,height}) {
  const cabe = (x,y) => zonas.every(([l,t,r,b]) => visible(
    Math.floor(N*(l*w-x)/width)-2, Math.floor(N*(t*h-y)/height)-2,
    Math.ceil(N*(r*w-x)/width)+2, Math.ceil(N*(b*h-y)/height)+2))
  if (cabe(left,top)) return {left,top}
  // A zoom 1 solo sobra imagen en un eje. Conservar siempre el área máxima.
  const horizontal = width<w
  for (let i=1; i<=N; i++) {
    for (const signo of [-1,1]) {
      const d = signo*i/N
      const x = horizontal ? Math.round(left+d*width) : left
      const y = horizontal ? top : Math.round(top+d*height)
      if (x>=0 && y>=0 && x+width<=w && y+height<=h && cabe(x,y)) return {left:x,top:y}
    }
  }
  return null
}

// Una oreja junto al borde o un cuerpo que llega hasta abajo no invalidan
// la posición de los ojos. Si la silueta completa no cabe, buscar una prueba
// a sangre que mantenga el centro del rostro dentro de la máscara real.
function acercar(visible, {w,h,mw,mh}, marco, cabeza, detalle) {
  const ojos = unidad(cabeza?.x) && unidad(cabeza.y) && unidad(cabeza.fin) &&
    cabeza.fin>cabeza.y && franjas({cabeza:{...cabeza,tocaBorde:false}})
  const foco = ojos ? cabeza : detalle
  if (!unidad(foco?.x) || !unidad(foco?.y)) return null
  const corazon = marco?.id==='corazon'
  const ancho = Math.min(w,h*mw/mh), alto = Math.min(h,w*mh/mw)
  const ppp = 25.4*Math.min(ancho/mw,alto/mh)
  // El punto de detalle puede caer en los bigotes. Sin ojos confirmados,
  // conservar el plano más amplio y no ampliar una cara ya muy cercana.
  const limite = ojos ? Math.max(1, Math.min(corazon ? 1.85 : 1.32, ppp/235)) : 1
  const objetivo = corazon ? .43 : .39
  const limitar = (v,max) => Math.max(0,Math.min(max,Math.round(v)))
  let mejor, coste=Infinity
  // El corazón tiene una entrada profunda entre los lóbulos. Buscar el
  // desplazamiento y la ampliación en conjunto, sin inventar píxeles.
  for (let paso=0; paso<=Math.floor((limite-1)*50); paso++) {
    const zoom = 1+paso/50
    const width = Math.max(1,Math.round(ancho/zoom)), height = Math.max(1,Math.round(alto/zoom))
    for (const cx of [.5,.44,.56,.38,.62]) for (const cy of [objetivo,objetivo+.045,objetivo-.045]) {
      const left = limitar(foco.x*w-cx*width,w-width), top = limitar(foco.y*h-cy*height,h-height)
      const x = (foco.x*w-left)/width, y = (foco.y*h-top)/height
      const margen = corazon ? .105 : .13
      const libre = (dx,dy) => visible(Math.floor((x-dx)*N),Math.floor((y-dy)*N),
        Math.ceil((x+dx)*N),Math.ceil((y+dy)*N))
      if (!libre(.05,.045)) continue
      const menton = ojos ? (cabeza.fin*h-top)/height : y+.16
      const perdida = (x-.5)**2 + (y-objetivo)**2 + (zoom-1)**2*(corazon ? .006 : .065)
        + (libre(margen,margen) ? 0 : .035) + Math.max(0,menton-(corazon ? .8 : .95))**2
      if (perdida>=coste) continue
      coste = perdida
      mejor = {completa:false,left,top,width,height,zoom,
        x:width===w ? 50 : left*100/(w-width),y:height===h ? 50 : top*100/(h-height),
        interior:{x:0,y:0,w:1,h:1},ppp:Math.floor(25.4*Math.min(width/mw,height/mh)),
        revisar:true,texto:ojos ? 'Encuadre por los ojos. Comprueba los bordes del rostro y las orejas.'
          : 'Encuadre por detalle de la imagen. Confirma que el rostro esté completo.'}
    }
  }
  return mejor
}

// w,h son píxeles tras orientar el original. mw,mh son milímetros de impresión.
// left,top,width,height van a sharp.extract e interior son fracciones del marco.
export async function encuadreImpreso({w,h,mw,mh}, {sujeto,completa,ajustes,marco,detalle,minimo=255,pareja}={}) {
  if (![w,h].every(Number.isSafeInteger) || ![w,h,mw,mh].every(n => Number.isFinite(n) && n>0))
    throw Error('MEDIDAS')
  if (ajustes && !ajustesValidos({mejorar:true, ...ajustes})) throw Error('AJUSTES')
  const manual = ajustes?.modo==='manual'
  const zonas = franjas(sujeto)
  const medidas = {w,h,mw,mh}
  const base = calcularEncuadre(medidas, 'rectangulo', {sujeto:zonas ? sujeto : null, completa, ajustes})
  const visible = await zonaVisible(marco, mw, mh)
  const automatico = !manual && !completa && ajustes?.modo!=='completa'
  const dentro=(l,t,r,b)=>visible(Math.floor(l*N),Math.floor(t*N),Math.ceil(r*N),Math.ceil(b*N))
  const rasgos = automatico && sujeto?.cabeza?.rasgos?.length===3
  if (rasgos) {
    const rostro=componerRostro(medidas,marco,sujeto.cabeza,
      franjas({cabeza:{...sujeto.cabeza,tocaBorde:false}}),dentro,minimo,pareja)
    if (rostro) return rostro
  }
  const perfil=automatico && !sujeto?.cabeza && detalle ? protegerPerfil(medidas,sujeto,detalle,dentro) : null
  if (perfil && !perfil.sinEspacio) return perfil
  if (!base.completa && !rasgos && !perfil) {
    const width = Math.max(1,Math.round(Math.min(w,h*mw/mh)/base.zoom))
    const height = Math.max(1,Math.round(Math.min(h,w*mh/mw)/base.zoom))
    const ventana = {width, height, left:Math.round((w-width)*base.x/100), top:Math.round((h-height)*base.y/100)}
    const posicion = manual ? ventana : proteger(visible, zonas, medidas, ventana)
    if (posicion) {
      const {left,top} = posicion
      return {completa:false, left, top, width, height, zoom:base.zoom,
        x:width===w ? 50 : left*100/(w-width), y:height===h ? 50 : top*100/(h-height),
        interior:{x:0,y:0,w:1,h:1}, ppp:Math.floor(25.4*Math.min(width/mw,height/mh)),
        revisar:manual || !sujeto?.cabeza,
        texto:manual ? 'Encuadre manual. Revisa el rostro y las orejas.'
          : sujeto.cabeza ? 'Rostro y orejas dentro del marco.' : 'Primer plano visible. Verifica el rostro.'}
    }
  }
  // Un punto de detalle puede ser la nariz. Si la silueta no cabe,
  // centrarlo como si fueran los ojos corta la frente en una postal.
  // También proteger los retratos que perderían más de 1/4 de su altura.
  const soloDetalle = !sujeto?.cabeza && (!marco?.id || w*mh/mw < .75*h)
  if (automatico && !rasgos && !perfil && !soloDetalle) {
    const alternativa = acercar(visible,medidas,marco,sujeto?.cabeza,detalle)
    if (alternativa) return alternativa
  }
  const interior = fotoEntera(visible, w*mh/(h*mw))
  return {completa:true, left:0, top:0, width:w, height:h, zoom:1, x:50, y:50, interior,
    ppp:Math.floor(25.4*Math.min(w/(mw*interior.w),h/(mh*interior.h))), revisar:true,
    texto:ajustes?.modo==='completa' || completa ? 'Foto completa. Revisa el tamaño de la mascota.'
      : rasgos || perfil ? 'El marco taparía un ojo o parte del hocico. Revisa la foto completa.'
      : !zonas ? 'Sin detección segura. Revisa la foto completa.'
      : 'El primer plano no cabe en el marco. Se conservó la foto completa.'}
}
