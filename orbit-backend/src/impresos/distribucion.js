import sharp from 'sharp'
import { encuadreImpreso } from './encuadre.js'
import { focoVisual } from './foco.js'

async function analizar(entrada,activo) {
  const {bytes,sujeto,ajuste}=entrada
  if (entrada.w && entrada.h) return {w:entrada.w,h:entrada.h,detalle:activo ? entrada.foco : null}
  const meta=await sharp(bytes,{limitInputPixels:40000000}).metadata()
  const [w,h]=meta.orientation>=5 ? [meta.height,meta.width] : [meta.width,meta.height]
  const detalle=activo && !sujeto?.cabeza && (!ajuste.modo || ajuste.modo==='auto')
    ? await focoVisual(bytes) : null
  return {w,h,detalle}
}

async function candidato(entrada,datos,marco,activo,minimo,pareja) {
  const {sujeto,ajuste}=entrada
  const {w,h,detalle}=datos
  const {modo='auto',x=50,y=50,zoom=1}=ajuste
  const e=await encuadreImpreso({w,h,mw:marco.w*25.4/72,mh:marco.h*25.4/72},
    {marco,sujeto,detalle,completa:!activo,ajustes:{modo,x,y,zoom},minimo,pareja})
  const foco=sujeto?.cabeza || detalle
  const area=e.width*e.height/(w*h)
  const nitidez=Math.log1p(Math.min(600,Math.max(0,sujeto?.detalle || 0)))/Math.log(601)
  const resolucion=Math.min(1,e.ppp/300)
  const lateral=marco.id?.startsWith('lateral')
  const central=marco.id==='principal', corazon=marco.id==='corazon'
  const peso=central ? 3 : lateral ? .75 : corazon ? 1 : 1.35
  const mx=e.margen?.left || 0, my=e.margen?.top || 0
  const ancho=e.width+mx+(e.margen?.right || 0), alto=e.height+my+(e.margen?.bottom || 0)
  const mirada=e.mirada ?? (foco ? (foco.y*h-e.top+my)/alto : .39)
  const tamano=e.tamano ?? (sujeto?.cabeza ?
    (sujeto.cabeza.fin-sujeto.cabeza.bordes?.[0]?.[1])*h/e.height : null)
  const sinOjos=!sujeto?.cabeza
  const distancia=foco ? Math.abs((foco.x*w-e.left+mx)/ancho-.5) : .5
  const coste=e.coste ?? (e.completa ? 4 : (sinOjos ? .14 : .04)+distancia**2*3+3*(mirada-.39)**2)
  // El centro se imprime mucho más grande. Un primer plano nítido puede
  // servir ahí, pero sin rasgos es especialmente arriesgado en el corazón.
  let valor=peso*(1.25*nitidez+.86*resolucion-coste)
  if (central) valor+=1.7*area-1.5*Math.max(0,1-e.ppp/minimo)
  if (corazon && sinOjos) valor-=2.4
  if (!central && !lateral && sinOjos) valor-=.5
  // En los dedos laterales preferir los perfiles orientados hacia la
  // almohadilla. Dar prioridad siempre a que el hocico quepa entero.
  if (lateral) {
    const c=sujeto?.cabeza
    const giro=c?.rasgos?.length===3 ? Math.max(-1,Math.min(1,12*(c.rasgos[2][0]-c.x))) : e.perfil || 0
    valor+=.14*giro*(marco.id==='lateralIzquierda' ? 1 : -1)
  }
  if (e.completa) valor-=12
  return {entrada,e,valor,mirada,tamano:Number.isFinite(tamano) ? tamano : null,w,h}
}

// Medir la luz entre los ojos y el hocico antes de añadir el fondo.
// Los controles manuales también pueden desplazar el rostro fuera del recorte.
export function zonaRostro({entrada,e,w,h}) {
  const puntos=entrada.sujeto?.cabeza?.rasgos
  if (!Array.isArray(puntos) || puntos.length!==3 ||
      !puntos.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite))) return
  const [a,b,n]=puntos.map(([x,y])=>[x*w-e.left,y*h-e.top])
  if ([a,b,n].some(([x,y])=>x<0 || y<0 || x>=e.width || y>=e.height)) return
  const distancia=Math.hypot(a[0]-b[0],a[1]-b[1])
  return {x:(a[0]+b[0]+n[0])/3/e.width,y:(a[1]+b[1]+n[1])/3/e.height,
    rx:Math.min(.5,distancia/e.width),ry:Math.min(.5,1.06*distancia/e.height)}
}

function desequilibrio(a,b) {
  const diferencia=a.tamano!==null && b.tamano!==null ? Math.abs(a.tamano-b.tamano) : 0
  return 1.6*Math.abs(a.mirada-b.mirada)+.85*diferencia
}

// Una sola evaluación por combinación de foto y máscara. Puntuar seis
// posiciones usa 36 encuadres, no 720 juegos de descargas o de imágenes.
export async function distribuir(entradas,marcos,{activo,ordenar,minimo}) {
  const datos=[]
  for (const entrada of entradas) datos.push(await analizar(entrada,activo))
  const variar=ordenar && activo && entradas.some((f,i)=>f.sujeto || datos[i].detalle)
  const tabla=[]
  for (const [p,marco] of marcos.entries()) {
    // Las dos postales comparten exactamente el mismo marco.
    if (variar && p===1 && marco===marcos[0]) { tabla.push(tabla[0]); continue }
    const candidatas=[]
    for (const [i,entrada] of entradas.entries()) {
      if (variar || i===p) candidatas.push(await candidato(entrada,datos[i],marco,activo,minimo))
    }
    tabla.push(candidatas)
  }
  if (variar && marcos.length===2 && tabla[0].every(f=>!f.e.completa && Number.isFinite(f.mirada))) {
    // Volver a encuadrar con una línea de mirada común, sin sacrificar
    // rasgos protegidos ni forzar el aumento de un primer plano.
    const [a,b]=tabla[0]
    const pareja={mirada:Math.max(.33,Math.min(.44,(a.mirada+b.mirada)/2))}
    if (a.tamano && b.tamano) pareja.tamano=Math.max(.58,Math.min(.73,(a.tamano+b.tamano)/2))
    const nuevos=[]
    for (const [i,f] of tabla[0].entries()) {
      nuevos.push(f.entrada.sujeto?.cabeza?.rasgos ?
        await candidato(f.entrada,datos[i],marcos[i],activo,minimo,pareja) : f)
    }
    if (nuevos.every((f,i)=>!f.e.completa && (!f.e.revisar || tabla[0][i].e.revisar)) &&
        desequilibrio(...nuevos)<desequilibrio(a,b)) tabla[0]=tabla[1]=nuevos
  }
  const usados=new Set(), actual=[]
  let opciones=0, seleccion, mejor=-Infinity
  function probar(valor) {
    const pos=actual.length
    if (pos===marcos.length) {
      opciones++
      if (pos===6) valor-=desequilibrio(actual[1],actual[2])+desequilibrio(actual[3],actual[4])
      else {
        // Los dos retratos deben mirarse hacia el interior cuando se distingue
        // el giro por la posición del hocico respecto al eje de los ojos.
        for (const [i,{entrada:{sujeto}}] of actual.entries()) {
          const c=sujeto?.cabeza
          if (c?.rasgos?.length===3) {
            const giro=c.rasgos[2][0]-c.x
            valor+=Math.max(-.15,Math.min(.15,giro*(i ? -2 : 2)))
          }
        }
      }
      if (valor>mejor+1e-8) { mejor=valor; seleccion=actual.slice() }
      return
    }
    for (const propuesta of tabla[pos]) {
      if (usados.has(propuesta.entrada)) continue
      usados.add(propuesta.entrada)
      actual.push(propuesta)
      probar(valor+propuesta.valor)
      actual.pop()
      usados.delete(propuesta.entrada)
    }
  }
  probar(0)
  return {seleccion,opciones}
}
