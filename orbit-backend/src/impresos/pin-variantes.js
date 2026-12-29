import { limitarVentana } from './margen.js'
import { PIN } from './pin.js'

const limite=(x,a,b)=>Math.max(a,Math.min(x,b))
const lugares=['abajo','arriba','izquierda','derecha']

// Recuperar el borde señalado o cambiar la escala sin pedir coordenadas al
// modelo. Un margen corto se rellena con el borde difuminado de la misma foto.
function recorte({entrada,w,h,e},direccion,factor,minimo) {
  const {left=0,right=0,top=0,bottom=0}=e.margen || {}
  const ancho=e.width+left+right, alto=e.height+top+bottom
  const lado=e.completa ? Math.min(w,h) : Math.max(ancho,alto)
  const centroX=e.left-left+ancho/2, centroY=e.top-top+alto/2
  const menor=Math.min(w,h)
  const mm=PIN.marco.w*25.4/72
  const inferior=Math.min(menor,Math.ceil(Math.min(minimo,e.ppp)*mm/25.4))
  const n=limite(Math.round(lado*factor),Math.max(1,Math.ceil(menor/2.5),inferior),Math.floor(menor*1.30))
  if (factor<1 && n>=lado || factor>1 && n<=lado) return null
  const dx=direccion==='izquierda' ? -1 : direccion==='derecha' ? 1 : 0
  const dy=direccion==='arriba' ? -1 : direccion==='abajo' ? 1 : 0
  const cara=entrada.sujeto?.cabeza
  const foco=cara || entrada.foco
  const cx=factor<1 && Number.isFinite(foco?.x) ? foco.x*w : centroX
  const cy=factor<1 && Number.isFinite(foco?.y) ? foco.y*h+(cara ? n*.10 : 0) : centroY
  const aire=Math.ceil(n*.15)
  const inicio=(c,d,max)=>limite(Math.round(c+n*(.14*d-.5)),-aire,max-n+aire)
  const x=inicio(cx,dx,w),y=inicio(cy,dy,h)
  const rasgos=cara?.rasgos || []
  if (rasgos.some(([a,b])=>Math.hypot((a*w-x)/n-.5,(b*h-y)/n-.5)>.43)) return null
  const ventana=limitarVentana({left:x,top:y,width:n,height:n,completa:false,
    interior:{x:0,y:0,w:1,h:1},zoom:Math.max(1,menor/n),
    x:w===n ? 50 : 100*x/(w-n),y:h===n ? 50 : 100*y/(h-n),
    ppp:Math.floor(25.4*n/mm),revisar:true,texto:'Encuadre corregido con IA. Comprueba los bordes del rostro y las orejas.'},w,h)
  if (ventana.ppp<Math.min(minimo,e.ppp) || (!e.completa && ancho===n && e.left-left===x && e.top-top===y)) return null
  return ventana
}

export async function variantesPin({base,lectura,seleccion,minimo,componer}) {
  const opciones=[]
  const borde=lectura.encuadre
  const texto=lectura.nombre!=='bien' || base.sobreRostro || base.size<12
  const preferencia=[...new Set([lectura.posicion,...lugares])].filter(p=>p!==base.posicion)
  const vistas=new Set()
  async function probar(e,posicion) {
    if (!e || opciones.length>=4) return
    const nueva=await componer(e,posicion)
    if (nueva.motivo || nueva.sobreRostro || nueva.size<12) return
    const clave=JSON.stringify([e.left,e.top,e.width,e.height,e.margen,e.completa,nueva.posicion])
    if (vistas.has(clave) || (e===seleccion.e && nueva.posicion===base.posicion)) return
    vistas.add(clave)
    opciones.push(nueva)
  }
  if (borde==='bien') {
    for (const p of preferencia) await probar(seleccion.e,p)
  }
  const factores=borde==='acercar' ? [.76,.58] : borde==='bien' ? [1.18] :
    borde==='incierto' ? [1.20,.80] : [1.12,1.30]
  for (const factor of factores) {
    const e=recorte(seleccion,borde,factor,minimo)
    await probar(e,texto ? preferencia[0] : 'auto')
    if (borde!=='bien') await probar(e,texto ? 'auto' : lectura.posicion)
  }
  return opciones
}
