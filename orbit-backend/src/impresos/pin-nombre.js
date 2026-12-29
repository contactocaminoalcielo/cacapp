import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import fontkit from '@pdf-lib/fontkit'
import { LineJoinStyle, popGraphicsState, pushGraphicsState, rgb, setLineJoin } from 'pdf-lib'
import sharp from 'sharp'
import { PIN } from './pin.js'

const require = createRequire(import.meta.url)
const fuente = fontkit.create(readFileSync(require.resolve('@fontsource/pacifico/files/pacifico-latin-400-normal.woff')))
const lado = PIN.marco.w

// Coordenadas del detector en el original orientado → círculo ya compuesto.
// Incluye el margen extendido y el modo de foto entera sobre fondo difuminado.
function zonas({cabeza,recorte:e,interior:i}) {
  if (!cabeza || !e) return []
  const {left=0,right=0,top=0,bottom=0} = e.margen || {}
  const px = x=>i.x+i.w*(x*e.w-e.left+left)/(e.width+left+right)
  const py = y=>i.y+i.h*(y*e.h-e.top+top)/(e.height+top+bottom)
  const puntos = cabeza.rasgos?.length===3 ? cabeza.rasgos : [[cabeza.x,cabeza.y]]
  const rasgos = puntos.map(([x,y])=>({x:px(x),y:py(y),margen:.09,facial:true}))
  for (const [a,y,b] of cabeza.bordes || []) {
    for (const x of [a,(a+b)/2,b]) rasgos.push({x:px(x),y:py(y),margen:.03,facial:false})
  }
  return rasgos
}

// Mide el espacio libre en la copia que se imprimirá. Si dos lugares evitan
// el rostro, preferir el menos recargado y conservar el tamaño de las letras.
async function colocar({minX,minY,maxX,maxY},imagen) {
  const {posicion='auto',interior:i} = imagen
  const protegidas = zonas(imagen)
  const n = 96
  const gris = await sharp(imagen.foto).resize(n,n,{fit:'fill'}).greyscale().raw().toBuffer()
  const ancho = maxX-minX, alto = maxY-minY
  const ideal = Math.min(.124/alto,.15/fuente.unitsPerEm)
  const opciones = []
  for (const lugar of ['abajo','arriba','izquierda','derecha']) {
    if (posicion!=='auto' && posicion!==lugar) continue
    const lateral = lugar==='izquierda' || lugar==='derecha'
    const escala = Math.min(ideal,(lateral ? .37 : .65)/ancho)
    const w = ancho*escala, h = alto*escala
    // Las cuatro esquinas del nombre quedan dentro de un radio de seguridad,
    // aun en nombres largos y con el trazo negro por fuera de las letras.
    const limite = Math.sqrt(.458**2-((lateral ? h : w)/2)**2)
    const d = Math.min(lateral ? .28 : .36,limite-(lateral ? w : h)/2)
    const cx = .5+(lugar==='izquierda' ? -d : lugar==='derecha' ? d : 0)
    const cy = .5+(lugar==='arriba' ? -d : lugar==='abajo' ? d : 0)
    let detalle=0, muestras=0
    for (let y=cy-h/2;y<cy+h/2;y+=1/n) for (let x=cx-w/2;x<cx+w/2;x+=1/n) {
      const u=Math.floor(n*(x-i.x)/i.w), v=Math.floor(n*(y-i.y)/i.h)
      if (u>0 && u<n && v>0 && v<n) {
        const k=v*n+u
        detalle+=Math.abs(gris[k]-gris[k-1])+Math.abs(gris[k]-gris[k-n])
      }
      muestras++
    }
    let coste=detalle/Math.max(muestras,1)+30*(1-escala/ideal)+(lateral ? 5 : lugar==='arriba' ? 2 : 0)
    let sobreRostro=false
    for (const {x,y,margen,facial} of protegidas) {
      if (Math.abs(x-cx)<w/2+margen && Math.abs(y-cy)<h/2+margen) {
        coste+=facial ? 100 : 2
        if (facial) sobreRostro=true
      }
    }
    if (lateral && posicion==='auto' && escala*lado*fuente.unitsPerEm<8) continue
    opciones.push({lugar,coste,sobreRostro,escala:escala*lado,x:(cx-w/2)*lado,y:(cy-h/2)*lado})
  }
  return opciones.sort((a,b)=>Number(a.sobreRostro)-Number(b.sobreRostro) || a.coste-b.coste)[0]
}

// El contorno se traza alrededor del nombre completo, antes del relleno
// blanco. Así no aparecen rayas negras entre las letras enlazadas.
export async function rotularPin(nombre,imagen) {
  if ([...nombre].some(c=>!fuente.hasGlyphForCodePoint(c.codePointAt(0)))) return null
  const {glyphs,positions,bbox} = fuente.layout(nombre)
  if (!(bbox.maxX>bbox.minX && bbox.maxY>bbox.minY)) return null
  const {lugar,x,y,escala,sobreRostro} = await colocar(bbox,imagen)
  let avance = 0
  const curva = glyphs.map((g,j)=>{
    const {xAdvance,xOffset,yOffset}=positions[j]
    const d=g.path.scale(1,-1).translate(avance+xOffset-bbox.minX,bbox.maxY-yOffset).toSVG()
    avance+=xAdvance
    return d
  }).join(' ')
  const escribir = (pagina,dx,dy)=>{
    const punto={x:dx+x,y:pagina.getHeight()-dy-y,scale:escala}
    pagina.pushOperators(pushGraphicsState(),setLineJoin(LineJoinStyle.Round))
    pagina.drawSvgPath(curva,{...punto,borderColor:rgb(0,0,0),borderWidth:.075*fuente.unitsPerEm})
    pagina.drawSvgPath(curva,{...punto,color:rgb(1,1,1)})
    pagina.pushOperators(popGraphicsState())
    return escala*fuente.unitsPerEm
  }
  escribir.posicion=lugar
  escribir.sobreRostro=sobreRostro
  return escribir
}
