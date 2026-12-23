import sharp from 'sharp'
import { medirRetrato, revisarBrillo } from './memopet-calidad.js'

// La zona de decisión es la cara o, en su defecto, el interior de la guía.
// Una foto sin señal en las sombras o luces no se puede recuperar con brillo.
function intensidad(m) {
  if (!m || !revisarBrillo(m).revisar || m.desviacion<2 || m.negrosRecortados+m.blancosRecortados>.85) return 0
  if (m.brillo<50 || (m.sombras>=.25 && m.brillo<110)) {
    return Math.min(2.65, Math.max(.45, 1.85+(50-m.brillo)*.032))
  }
  if (m.brillo>210 || (m.luces>=.25 && m.brillo>160)) {
    return -Math.min(1.5,Math.max(.3,.44+(m.brillo-210)*.021))
  }
  return 0
}

// Curva continua y monótona. Se ancla el negro y el blanco, y se reduce
// la ganancia cerca de los reflejos para que no se pierda su textura.
// En retratos muy claros se aplica la curva simétrica a las altas luces.
function curva(valor) {
  const fuerza=Math.abs(valor)
  const tabla=new Float64Array(256)
  for(let i=0;i<256;i++){
    const x=(valor>0?i:255-i)/255
    // Atenuar el levantamiento de los tonos más profundos. Se conserva
    // la base negra del pelo y los ojos no adquieren un velo gris.
    const peso=valor>0 ? i/(i+8) : 1
    const cambio=255*fuerza*x*(1-x)**2*peso/(1+fuerza*x)
    tabla[i]=i+Math.sign(valor)*cambio
  }
  return tabla
}

async function aplicar(imagen,valor) {
  const {data,info:{width,height}}=await sharp(imagen).removeAlpha().toColourspace('srgb')
    .raw().toBuffer({resolveWithObject:true})
  const tabla=curva(valor)
  for (let i=0;i<data.length;i+=3) {
    const r=data[i],g=data[i+1],b=data[i+2]
    const y=.2126*r+.7152*g+.0722*b
    if (y<1 || y>=254) continue
    const base=Math.floor(y)
    const luz=tabla[base]+(tabla[base+1]-tabla[base])*(y-base)
    // Mantener el matiz. Limitar la crominancia antes de cuantizar para
    // evitar canales recortados en collares, pelajes cálidos y fondos.
    const alto=Math.max(r,g,b)-y, bajo=y-Math.min(r,g,b)
    const croma=Math.min(1+.5*(luz-y)/y, alto>0?(255-luz)/alto:1, bajo>0?luz/bajo:1)
    data[i]=Math.round(luz+croma*(r-y))
    data[i+1]=Math.round(luz+croma*(g-y))
    data[i+2]=Math.round(luz+croma*(b-y))
  }
  return sharp(data,{raw:{width,height,channels:3}})
    .jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer()
}

export async function corregirIluminacion(imagen,medida,rect,cabeza,extension) {
  const valor=intensidad(medida)
  if (!valor) return null
  const jpeg=await aplicar(imagen,valor)
  // Medir sobre los píxeles que irán al PDF, sin incluir el borde añadido.
  const final=await medirRetrato(jpeg,rect,cabeza,extension)
  if (!final || Math.sign(valor)*(final.brillo-medida.brillo)<2 ||
      Math.abs(final.brillo-128)>=Math.abs(medida.brillo-128) ||
      final.negrosRecortados>medida.negrosRecortados+.01 || final.blancosRecortados>medida.blancosRecortados+.01) return null
  const porcentaje=m=>Math.round(m.brillo*100/255)
  const antes=porcentaje(medida), despues=porcentaje(final)
  if (antes===despues) return null
  return {imagen:jpeg,medida:final,iluminacion:{antes,despues}}
}

export function informeIluminacion(medida,cabeza,correccion) {
  if (!correccion) return revisarBrillo(medida,cabeza)
  const {antes,despues}=correccion.iluminacion
  const zona=cabeza?'del rostro':'de la zona visible'
  const accion=antes<despues?'Aclaré las sombras.':'Reduje el brillo de las zonas claras.'
  const texto=accion+' Brillo '+zona+' del '+antes+' % al '+despues+' %.'
  const control=revisarBrillo(correccion.medida,cabeza)
  const perdida=medida.negrosRecortados>=.2 || medida.blancosRecortados>=.2
  const aviso=perdida ? ' La foto original tiene zonas sin detalle. Revísalas antes de imprimir.'
    : control.revisar ? ' Verifica la iluminación antes de imprimir.' : ''
  return {texto:texto+aviso,revisar:perdida || control.revisar}
}
