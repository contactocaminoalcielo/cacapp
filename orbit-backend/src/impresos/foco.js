import sharp from 'sharp'

// Guía para una prueba revisable si la visión no pudo localizar los ojos.
// Mide dónde se concentra el detalle de la foto, no identifica a la mascota.
export async function focoVisual(imagen) {
  const {data:gris,info:{width:w,height:h}} = await sharp(imagen,{limitInputPixels:40000000})
    .rotate().flatten({background:'#fff'})
    .resize(192,192,{fit:'inside',withoutEnlargement:true})
    .greyscale().raw().toBuffer({resolveWithObject:true})
  if (Math.min(w,h)<16) return null

  // Limitar el contraste de cada borde para que un objeto aislado muy claro
  // no gane frente a una zona con muchos detalles próximos (ojos y pelo).
  const energia = Buffer.alloc(w*h)
  for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) {
    const i = y*w+x
    const gradiente = Math.hypot(gris[i+1]-gris[i-1],gris[i+w]-gris[i-w])/2
    energia[i] = Math.round(255*Math.min(1,gradiente/48))
  }
  const mapa = await sharp(energia,{raw:{width:w,height:h,channels:1}})
    .blur(.098*Math.min(w,h)).greyscale().raw().toBuffer()

  // Priorizar la mitad superior sin imponer una cara centrada. Excluir los
  // extremos para que el propio borde de la imagen no se convierta en foco.
  let mejor=0, suma=0, n=0, foco=null
  for (let y=Math.floor(h*.12);y<h*.8;y++) for (let x=Math.floor(w*.11);x<w*.89;x++) {
    const detalle = mapa[w*y+x]
    const valor = detalle*Math.exp(-.5*((x/w-.50)/.56)**2-.5*((y/h-.34)/.40)**2)
    suma+=detalle
    n++
    if (valor>mejor) {
      mejor=valor
      foco={x:x/w,y:y/h}
    }
  }
  // Una foto plana o con textura uniforme no aporta una posición defendible.
  return mejor>=10 && mejor>1.05*suma/n ? foco : null
}
