import sharp from 'sharp'
import { ZOOM_MIN, limitarEncuadre, colocarFoto, cabezaEnMarco, dentroDeAbertura } from './memopet-geometria.js'

const ALTURA_MINIMA = 18

// Solo en rostros automáticos. Reducir el zoom alrededor del centro del MDF
// para recuperar resolución sin añadir relleno ni sacrificar el margen de corte.
export function cuidarResolucion(encuadre, cabeza, pixeles, minimo) {
  const ppp = 25.4*pixeles/colocarFoto(encuadre).ancho
  const escala = ppp/minimo
  if (escala<.8 || escala>=1 || encuadre.zoom*escala<ZOOM_MIN) return encuadre
  const nuevo = limitarEncuadre({...encuadre,zoom:encuadre.zoom*escala,
    x:50+(encuadre.x-50)*escala, y:50+(encuadre.y-50)*escala})
  const f = colocarFoto(nuevo)
  if ((cabeza.fin-cabeza.bordes[0][1])*f.alto<ALTURA_MINIMA || !cabezaEnMarco(f,cabeza)) return encuadre
  return nuevo
}

// Evaluar la única fotografía de impresión a escala física.
// Si hay ojos y barbilla, limitar la muestra a la zona central de la cara.
// Sin rasgos fiables solo podemos informar sobre la foto visible.
export async function medirRetrato(imagen, rect, cabeza, extension) {
  const foto=sharp(imagen)
  if (extension) {
    const {left,top,width,height}=extension
    foto.extract({left,top,width,height})
  }
  const {data,info:{width,height}} = await foto
    .resize({width:Math.round(rect.ancho*4),withoutEnlargement:true})
    .greyscale().raw().toBuffer({resolveWithObject:true})
  const dentro = new Uint8Array(width*height)
  const radio = cabeza && cabeza.fin-cabeza.y
  let n=0, suma=0, sombras=0, luces=0, banda=0
  let cuadrados=0, negrosRecortados=0, blancosRecortados=0
  for (let y=0; y<height; y++) {
    const v = (y+.5)/height
    let desde=0, hasta=width
    if (cabeza) {
      if (v<cabeza.bordes[0][1] || v<cabeza.y-.55*radio || v>cabeza.fin) continue
      while (cabeza.bordes[banda+1]?.[1]<=v) banda++
      const [izq,,der] = cabeza.bordes[banda]
      const dx = radio*rect.alto/rect.ancho
      desde = Math.ceil(Math.max(izq,cabeza.x-dx)*width-.5)
      hasta = Math.ceil(Math.min(der,cabeza.x+dx)*width-.5)
    }
    const yy = rect.y+v*rect.alto
    for (let x=desde; x<hasta; x++) {
      const u = (x+.5)/width
      if (!dentroDeAbertura(rect.x+u*rect.ancho,yy)) continue
      const i = y*width+x
      dentro[i] = 1
      const valor = data[i]
      suma += valor
      cuadrados += valor*valor
      if (valor<=4) negrosRecortados++
      if (valor>=251) blancosRecortados++
      n++
      if (valor<=12) sombras++
      if (valor>=245) luces++
    }
  }
  // No contar como detalle los bordes de la máscara o el corte del papel.
  let total=0, lap=0, lap2=0
  for (let y=1; y<height-1; y++) {
    for (let i=y*width+1; i<(y+1)*width-1; i++) {
      if (!dentro[i] || !dentro[i-1] || !dentro[i+1] || !dentro[i-width] || !dentro[i+width]) continue
      const valor = data[i-1]+data[i+1]+data[i-width]+data[i+width]-4*data[i]
      lap += valor
      lap2 += valor*valor
      total++
    }
  }
  if (total<200) return null
  return {brillo:suma/n, sombras:sombras/n, luces:luces/n, detalle:lap2/total-(lap/total)**2,
    desviacion:Math.sqrt(Math.max(0,cuadrados/n-(suma/n)**2)),
    negrosRecortados:negrosRecortados/n, blancosRecortados:blancosRecortados/n}
}

export function revisarBrillo(medida, cabeza) {
  if (!medida) return {texto:'Muestra insuficiente para medir el brillo. Revisa la foto.',revisar:true}
  const {brillo,sombras,luces} = medida
  const zona = cabeza ? 'del rostro' : 'de la foto visible'
  const nivel = 'Brillo '+zona+' de '+Math.round(brillo*100/255)+' %.'
  const avisos = []
  if (brillo<50 || sombras>=.25) avisos.push('Comprueba el detalle en las sombras.')
  if (brillo>210 || luces>=.25) avisos.push('Comprueba si se pierde detalle en las zonas claras.')
  return {texto:[nivel,...avisos].join(' '),revisar:avisos.length>0}
}

export function revisarEncuadre(modo, rect, cabeza) {
  if (modo==='collage') return 'Parece un collage. Se conserva la foto completa, sin cortar ninguna imagen. Confírmalo.'
  if (modo==='completa') return 'Foto completa, sin recortes. Comprueba que la mascota se vea bien a este tamaño.'
  if (modo==='entera') {
    if (!cabeza) return 'La silueta completa queda dentro del corazón. No localicé ambos ojos: confirma la cara y las orejas.'
    return cabeza.tocaBorde ? 'La silueta toca el borde de la foto original. Confirma las puntas de las orejas.' : null
  }
  if (modo==='aproximado') return 'El contorno puede incluir otros objetos. Comprueba las orejas y el hocico.'
  if (cabeza) {
    if (cabeza.tocaBorde || cabeza.fin===1)
      return 'La cabeza llega al borde de la foto original. Comprueba si falta una oreja o el hocico.'
    if (modo==='recorte') return 'La cabeza invade el margen de corte incluso con la ampliación mínima. Revisa las orejas y el hocico o pide una foto con más espacio alrededor.'
    if (!cabezaEnMarco(rect,cabeza))
      return 'La cabeza invade el margen de corte. Ajusta la posición o reduce la ampliación.'
    const alto = (cabeza.fin-cabeza.bordes[0][1])*rect.alto
    if (alto<ALTURA_MINIMA) return 'La cabeza mide menos de '+ALTURA_MINIMA+' mm. Amplía la foto o elige una más cercana.'
    if (modo==='rostro') return null
  }
  if (modo==='manual') return 'Ajuste manual. Revisa las orejas y el hocico.'
  return 'Solo se detectó la silueta. Comprueba la cabeza y las orejas.'
}
