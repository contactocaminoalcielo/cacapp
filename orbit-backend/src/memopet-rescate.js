import sharp from 'sharp'
import {
  ALTO, ANCHO, FOTO_ALTO, FOTO_ANCHO, ZOOM_MAX, cabezaValida,
  colocarFoto, distanciaOjos, limitesLaterales, limitarEncuadre,
} from './memopet-geometria.js'

// Milímetros sobre el MDF. Un artículo que ya cabe con margen se conserva.
// En los demás se permite recuperar parte del sangrado, sin alterar la guía.
const izq = (ANCHO-FOTO_ANCHO)/2, arriba = (ALTO-FOTO_ALTO)/2
const limitar = (v,min,max) => Math.max(min,Math.min(max,v))

export function extensionValida(e) {
  if (!e) return false
  const {relleno,...lados} = e
  if (relleno!==undefined) return rellenoValido(relleno,lados)
  return Object.keys(e).length===6 &&
    [e.width,e.height].every(n=>Number.isInteger(n) && n>0 && n<=2600) &&
    [e.left,e.right,e.top,e.bottom].every(n=>Number.isInteger(n) && n>=0) &&
    e.left+e.right<=e.width*.4 && e.top+e.bottom<=e.height*.4
}

// El fondo difuminado puede ocupar mucho más que la foto (un panel vertical
// en el corazón deja libres ambos lados). Acotar solo el lienzo resultante.
function rellenoValido(relleno,e) {
  return ['fundido','limpio'].includes(relleno) && Object.keys(e).length===6 &&
    [e.width,e.height].every(n=>Number.isInteger(n) && n>0 && n<=2600) &&
    [e.left,e.right,e.top,e.bottom].every(n=>Number.isInteger(n) && n>=0) &&
    e.width+e.left+e.right<=6000 && e.height+e.top+e.bottom<=6000
}

// Limitar el espacio añadido al borde exterior. No modificar proporciones,
// píxeles ni posición relativa de las facciones.
function acotar(ancho,aspecto,x,y) {
  const alto = ancho/aspecto
  const mx = Math.min(15,ancho*.22), my = Math.min(15,alto*.23)
  return {ancho,alto,x:limitar(x,izq+FOTO_ANCHO-ancho-mx,izq+mx),
    y:limitar(y,arriba+FOTO_ALTO-alto-my,arriba+my)}
}

function conRasgos(c,aspecto,d,modo) {
  // Una cara secundaria en un collage puede estar lejos del centro.
  // El tamaño de los ojos es más estable que el área del objeto segmentado.
  const base = Math.max(FOTO_ANCHO,FOTO_ALTO*aspecto)
  const primerPlano = modo==='rostro'
  const separacion = primerPlano ? 14.5 : c.tocaBorde && d<.11 ? 11 : 12
  const ideal = limitar(separacion/d,Math.max(ANCHO,ALTO*aspecto),base*ZOOM_MAX)
  const objetivoY = limitar(46-(c.fin-c.y)*ideal/aspecto,23,30)
  let mejor, costo = Infinity
  // Preferir una posición que proteja hasta la última franja de las orejas.
  // Si la máscara llega a los lados puede incluir lomo, manos u otro objeto.
  if (!c.tocaBorde && c.fin<1) {
    for(let paso=0;paso<=30;paso++){
      const w = ideal*(1.1-paso*.01), h = w/aspecto
      if (w<ANCHO*.94 || h<ALTO || w>base*ZOOM_MAX) continue
      for(let mirada=23;mirada<=35;mirada+=.5) {
        const top = mirada-c.y*h
        const limites = limitesLaterales(c.bordes,c.fin,top,w,h)
        if (!limites) continue
        const left = limitar(ANCHO/2-c.x*w,limites.min,limites.max)
        const rect = acotar(w,aspecto,left,top)
        if (rect.x!==left || rect.y!==top) continue
        const perdida = Math.abs(mirada-objetivoY)+2*Math.abs(left+c.x*w-ANCHO/2)+45*Math.abs(w/ideal-1)
        if (perdida<costo) { costo=perdida; mejor=rect }
      }
    }
  }
  if (mejor) return mejor
  // Cuando la máscara incluye otros objetos, favorecer los ojos y el hocico.
  // Mantener la advertencia si no se puede verificar todo el contorno.
  const nariz = c.rasgos[2]
  const mirada = limitar(49-(nariz[1]-c.y)*ideal/aspecto,25,d>.16 ? 31 : 33)
  return acotar(ideal,aspecto,ANCHO/2-c.x*ideal+limitar((c.x-.5)*14,0,2),mirada-c.y*ideal/aspecto)
}

export async function centroPanel(imagen,sujeto) {
  if (!sujeto || sujeto.cabeza || sujeto.x1-sujeto.x0<.95 || sujeto.y0<.22 || sujeto.y1>.8) return
  const {data,info:{width,height}}=await sharp(imagen).resize({width:240}).greyscale().raw().toBuffer({resolveWithObject:true})
  const top=Math.max(1,Math.round(sujeto.y0*height))
  const fin=Math.min(height-1,Math.round((sujeto.y0+.32*(sujeto.y1-sujeto.y0))*height))
  // La textura vertical cerca del inicio de la silueta orienta el recorte
  // hacia las orejas y los ojos. Evitar los separadores verticales del collage.
  const columnas=new Float64Array(width)
  for(let y=top;y<fin;y++)for(let x=Math.floor(.18*width);x<.82*width;x++){
    const k=y*width+x
    const detalle=Math.min(80,Math.max(0,Math.abs(data[k-width]-data[k+width])-12))
    columnas[x]+=detalle
  }
  const interes=columnas.reduce((a,b)=>a+b,0)/width
  if (!interes) return .5
  const x0=columnas.findIndex(n=>n>interes)
  const x1=columnas.findLastIndex(n=>n>interes)
  return limitar((x0+x1+1)/(2*width),.38,.62)
}

function perfil(s,aspecto,centro=.5) {
  // Los perfiles y las cabezas inclinadas no siempre tienen dos ojos
  // identificables. Reservar primero la parte alta en retratos verticales.
  const {x0,x1,y0,y1} = s
  if (![x0,x1,y0,y1].every(n=>Number.isFinite(n)&&n>=0&&n<=1) || x0>=x1 || y0>=y1) return
  const alto = (y1-y0)/aspecto
  // En una composición de varias fotos, aislar el panel identificado.
  if (x1-x0>.95 && y0>.22 && y1<.8 && alto>.35 && alto<.65) {
    const w = limitar((FOTO_ALTO-7)/alto,FOTO_ANCHO,1.6*FOTO_ANCHO)
    return acotar(w,aspecto,ANCHO/2-centro*w,7.5-y0*w/aspecto)
  }
  if (aspecto>1.1 || alto<.55) return
  const entero = alto>1.08
  const w = entero ? ANCHO+2 : limitar(49/alto,Math.max(ANCHO,ALTO*aspecto),FOTO_ANCHO)
  const lado = x1>.98 && x0>.02 ? 1 : x0<.02 && x1<.98 ? -1 : 0
  const libre = lado>0 ? x0 : 1-x1
  const left = (ANCHO-w)/2+(entero ? lado*limitar(11-libre*w,1,6) : 0)
  const top = (entero ? 13 : Math.max(7,(ALTO-alto*w)/2)) - y0*w/aspecto
  return acotar(w,aspecto,left,top)
}

// Incorporar únicamente el espacio faltante para el rectángulo de papel.
// Las medidas guardadas se expresan en píxeles de la foto de impresión.
export function prepararRectangulo({x,y,ancho,alto},width,height,relleno) {
  const px = width/ancho
  const falta = mm=>Math.max(0, Math.ceil(mm*px-1e-6))
  const left=falta(x-izq), right=falta(izq+FOTO_ANCHO-x-ancho)
  const top=falta(y-arriba), bottom=falta(arriba+FOTO_ALTO-y-alto)
  const extension={width,height,left,right,top,bottom,...(relleno && {relleno})}
  if (!extensionValida(extension)) return
  const w = width+left+right, h = height+top+bottom, aspecto=w/h
  const encuadre=limitarEncuadre({
    aspecto, zoom:w/px/Math.max(FOTO_ANCHO,FOTO_ALTO*aspecto),
    x:100*(x+(w/2-left)/px)/ANCHO, y:100*(y+(h/2-top)/px)/ALTO,
  })
  if (left+right+top+bottom) encuadre.extension=extension
  return encuadre
}

export function rescatarEncuadre(sujeto,width,height,modo,propuesta,centro) {
  if (!sujeto || !['recorte','silueta','aproximado','rostro'].includes(modo)) return
  const c=sujeto.cabeza, aspecto=width/height
  const d=distanciaOjos(c,aspecto)
  if (modo==='rostro' && (!d || !propuesta || d*colocarFoto(propuesta).ancho<=16)) return
  const rect=d ? conRasgos(c,aspecto,d,modo) : !cabezaValida(c) && perfil(sujeto,aspecto,centro)
  if (rect) return prepararRectangulo(rect,width,height)
}

// Para evaluar la calidad se excluye la prolongación exterior. Las franjas
// y los rasgos se refieren exclusivamente a las coordenadas del original.
export function rectanguloOriginal(encuadre) {
  const f=colocarFoto(encuadre)
  const e=encuadre.extension
  if (!e) return f
  const mm=f.ancho/(e.width+e.left+e.right)
  return {x:f.x+e.left*mm,y:f.y+e.top*mm,ancho:e.width*mm,alto:e.height*mm}
}

export async function extenderBordes(imagen,e) {
  if (!e) return imagen
  if (!extensionValida(e)) throw Error('BORDE_MEMOPET')
  const {left,right,top,bottom,width:w,height:h}=e
  const {data,info}=await sharp(imagen).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
  if (info.width!==w || info.height!==h || info.channels!==3) throw Error('DIMENSIONES_MEMOPET')
  const width=left+w+right, height=top+h+bottom
  const out=Buffer.alloc(width*height*3)
  // Muestrear solo una franja estrecha del exterior de la foto. Reflejar
  // todo el margen repetiría las orejas en retratos cercanos al borde.
  const franja = (distancia,largo,limite) => Math.min(limite-1,Math.floor(distancia*limite/largo))
  const lateral=Math.max(1,Math.floor(w*.044))
  const superior=Math.max(1,Math.floor(h*.014))
  const inferior=Math.max(1,Math.floor(h*.032))
  for(let y=0;y<height;y++) {
    const v=y-top
    const sy=v<0 ? franja(-1-v,top,Math.min(top,superior)) :
      v>=h ? h-1-franja(v-h,bottom,Math.min(bottom,inferior)) : v
    const fila=(y*width+left)*3
    data.copy(out,fila,sy*w*3,(sy+1)*w*3)
    for(const lado of [-1,1]) {
      const tam=lado<0?left:right
      for(let d=0;d<tam;d++) {
        const u=franja(d,tam,Math.min(tam,lateral))
        const desde=3*(sy*w+(lado<0 ? u : w-1-u))
        const hasta=fila+3*(lado<0 ? -1-d : w+d)
        out[hasta]=data[desde]
        out[hasta+1]=data[desde+1]
        out[hasta+2]=data[desde+2]
      }
    }
  }
  return sharp(out,{raw:{width,height,channels:3}}).jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer()
}
