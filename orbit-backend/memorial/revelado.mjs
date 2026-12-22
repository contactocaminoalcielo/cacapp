// El revelado trabaja una sola vez sobre los píxeles del encuadre a tamaño final.
// No reemplaza el archivo original ni interviene en la validación de sus huellas.
import {MARCO} from './encuadre.mjs'

const limitar=(x,min,max)=>Math.max(min,Math.min(x,max))
function percentil(hist,total,q){
  let n=0
  for(let i=0;i<hist.length;i++)if((n+=hist[i])>=total*q)return i
  return hist.length-1
}

// Suavizado separable de luminancia. Los colores del pelo y el fondo no se afilan.
function suavizar(y,w,h,paso=1){
  const tmp=new Float32Array(y.length),out=new Float32Array(y.length)
  for(let i=0;i<y.length;i++){
    const x=i%w
    tmp[i]=(y[x<paso?i:i-paso]+2*y[i]+y[x>=w-paso?i:i+paso])/4
  }
  const fila=paso*w
  for(let i=0;i<y.length;i++)
    out[i]=(tmp[i<fila?i:i-fila]+2*tmp[i]+tmp[i+fila<y.length?i+fila:i])/4
  return out
}

export function revelarFoto(rgb,{soloLuz=false}={}){
  const {ancho:w,alto:h}=MARCO
  const n=w*h
  if(!Buffer.isBuffer(rgb)||rgb.length!==3*n)throw Error('El encuadre no tiene el tamaño previsto.')
  const y=new Float32Array(n),hist=new Uint32Array(256),bordes=new Uint32Array(256)
  const centro=new Uint32Array(256)
  let muestras=0
  for(let i=0,j=0;i<n;i++,j+=3){
    y[i]=.2126*rgb[j]+.7152*rgb[j+1]+.0722*rgb[j+2]
    hist[Math.round(y[i])]++
    if(i%w>w*.25 && i%w<w*.75 && i>n*.2 && i<n*.75){
      centro[Math.round(y[i])]++
      muestras++
    }
  }
  const base=suavizar(y,w,h)
  for(let i=0;i<n;i++)bordes[Math.round(Math.abs(y[i]-base[i]))]++
  const mediana=percentil(hist,n,.5),bajos=percentil(hist,n,.2),altos=percentil(hist,n,.9)
  // Límites conservadores. La curva se desvanece en negro puro y blanco puro.
  const sujeto=percentil(centro,muestras,.5)
  // Un paso de uno o dos niveles no justifica alterar una exposición equilibrada.
  const correccion=(v,max)=>v<2.5?0:Math.min(Math.round(v),max)
  const sombras=correccion(Math.max((115-mediana)*.38,(60-bajos)*.4,(110-sujeto)*.28),23)
  const luces=correccion(Math.min((mediana-156)*.36,(altos-200)*.4),15)
  const ruido=percentil(bordes,n,.5),detalle=percentil(bordes,n,.95)
  // No amplificar grano, bloques de JPEG ni contornos que ya tienen mucho contraste.
  const nitidez=soloLuz||detalle<1||ruido>=5?0:limitar(68-2*detalle-8*ruido,0,60)
  const amplia=nitidez?suavizar(base,w,h,3):base
  const umbral=1+ruido
  const salida=Buffer.allocUnsafe(rgb.length)
  let cambios=0,realzados=0
  for(let i=0,j=0;i<n;i++,j+=3){
    const t=y[i]/255,resto=y[i]-base[i]
    const luz=6.75*t*(1-t)*(sombras*(1-t)-luces*t)
    const fino=Math.sign(resto)*Math.max(0,Math.abs(resto)-umbral)
    // Dar definición a detalles suaves de varios píxeles, sin halos intensos.
    const realce=limitar((fino+.85*(base[i]-amplia[i]))*nitidez/100,-9,9)
    const ajuste=Math.round(luz+realce)
    let cambia=false
    for(let k=j;k<j+3;k++){
      const v=rgb[k]
      // Reducir la corrección al acercarse a la saturación de cada canal.
      const margen=ajuste>=0?255-v:v
      salida[k]=limitar(v+Math.round(ajuste*Math.min(1,margen/32)),0,255)
      if(salida[k]!==v)cambia=true
    }
    if(cambia)cambios++
    if(cambia && ajuste!==Math.round(luz))realzados++
  }
  return {salida, informe:{version:1,sombras,luces,nitidez:realzados?nitidez:0,aplicado:cambios>0}}
}
