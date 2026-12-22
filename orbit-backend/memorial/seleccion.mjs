import {MARCO} from './encuadre.mjs'
import {revelarFoto} from './revelado.mjs'

// Comparar el mismo encuadre antes de codificar. Las medidas son técnicas,
// no una valoración del parecido, de la identidad ni del permiso de difusión.
const luma=(b,i)=>(54*b[i]+183*b[i+1]+19*b[i+2])/256
const redondear=x=>Math.round(100*x)/100

export function evaluarFoto(original, propuesta){
  const {salida,informe}=propuesta
  const {ancho:w,alto:h}=MARCO
  if(!Buffer.isBuffer(original)||original.length!==w*h*3||!Buffer.isBuffer(salida)||salida.length!==original.length)
    throw Error('Tamaño incorrecto en la comparación fotográfica.')
  if(!informe.aplicado){
    if(!salida.equals(original))throw Error('El reporte fotográfico no coincide con la imagen.')
    return {salida:original,informe:{...informe,control:{version:1,decision:'sin_cambio'}}}
  }
  let n=0,recorte=0,tonos=0,bordes=0,planos=0
  let luzA=0,luzB=0,detalleA=0,detalleB=0,ruidoA=0,ruidoB=0
  // Muestreo intercalado. Comparar el detalle sobre los mismos bordes del
  // original y medir el grano aparte en zonas inicialmente uniformes.
  for(let y=1;y<h-1;y+=2)for(let x=1+((y>>1)&1);x<w-1;x+=2){
    const i=(y*w+x)*3
    const a=luma(original,i),b=luma(salida,i)
    n++
    if((a>2 && b<=2)||(a<253 && b>=253))recorte++
    if((informe.sombras && a>3 && a<110)||(informe.luces && a>156 && a<252)){
      tonos++
      luzA+=a
      luzB+=b
    }
    const dx=luma(original,i+3)-luma(original,i-3)
    const dy=luma(original,i+3*w)-luma(original,i-3*w)
    const g=Math.abs(dx)+Math.abs(dy)
    if(g>=10 && g<=80){
      bordes++
      detalleA+=g
      detalleB+=Math.abs(luma(salida,i+3)-luma(salida,i-3))+Math.abs(luma(salida,i+3*w)-luma(salida,i-3*w))
    }else if(g<=4){
      const residual=Math.abs(a-(luma(original,i+3)+luma(original,i-3)+luma(original,i+3*w)+luma(original,i-3*w))/4)
      if(residual>3)continue
      planos++
      ruidoA+=residual
      ruidoB+=Math.abs(b-(luma(salida,i+3)+luma(salida,i-3)+luma(salida,i+3*w)+luma(salida,i-3*w))/4)
    }
  }
  const par=(a,b,total)=>total?[redondear(a/total),redondear(b/total)]:null
  const luz=par(luzA,luzB,tonos),detalle=par(detalleA,detalleB,bordes),grano=par(ruidoA,ruidoB,planos)
  const ganaLuz=tonos>=n*.01 && (informe.sombras?luz[1]-luz[0]:luz[0]-luz[1])>=.5
  const ganaDetalle=bordes>=n*.01 && informe.nitidez>0 && detalle[1]>=detalle[0]*1.005
  // Márgenes conservadores para cambios menores que un nivel de luminancia.
  const decision=recorte>n*.001?'saturacion':
    planos>=n*.01 && grano[1]>grano[0]+.35?'grano':
    bordes>=n*.01 && detalle[1]<detalle[0]*.95?'perdida_detalle':
    ganaLuz||ganaDetalle?'ajuste':'sin_ganancia'
  const control={version:1,decision,luz,detalle,grano,recorte,muestras:n}
  if(decision==='ajuste')return {salida,informe:{...informe,control}}
  return {salida:original,informe:{version:1,sombras:0,luces:0,nitidez:0,aplicado:false,control}}
}

export function seleccionarFoto(original){
  const propuesta=revelarFoto(original)
  const primera=evaluarFoto(original,propuesta)
  const {nitidez,sombras,luces}=propuesta.informe
  if(primera.informe.aplicado || !nitidez || !(sombras||luces))return primera
  // Si la combinación falló, probar solo la luz sobre el original, nunca
  // aplicar un segundo filtro sobre una imagen que ya ha sido procesada.
  const segunda=evaluarFoto(original,revelarFoto(original,{soloLuz:true}))
  segunda.informe.control.descartado=primera.informe.control.decision
  return segunda
}
