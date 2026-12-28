import sharp from 'sharp'
import { medirRetrato, revisarBrillo } from './memopet-calidad.js'

// Medir sobre la mascota a la misma escala que usa el segmentador.
// La prueba de impresión puede tener bordes añadidos. Se excluyen antes de
// contar los píxeles, al igual que el fondo y el contorno de la silueta.
export async function detalleSilueta(imagen,mascara,extension) {
  if (!mascara || mascara.length!==12800) return null
  const f=sharp(imagen)
  if (extension) {
    const {left,top,width,height}=extension
    f.extract({left,top,width,height})
  }
  const {data,info:{width:w,height:h}}=await f.resize(1600,1600,{fit:'inside',withoutEnlargement:true})
    .removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
  const gris=new Uint8Array(w*h), dentro=new Uint8Array(w*h)
  for(let y=0;y<h;y++){
    const fila=Math.floor((y+.5)*320/h)*320
    for(let x=0;x<w;x++){
      const k=fila+Math.floor((x+.5)*320/w)
      if(!(mascara[k>>3]&(128>>(k%8)))) continue
      const i=y*w+x
      dentro[i]=1
      gris[i]=Math.round(.299*data[3*i]+.587*data[3*i+1]+.114*data[3*i+2])
    }
  }
  let n=0,suma=0,cuadrados=0
  for(let y=1;y<h-1;y++) for(let i=y*w+1;i<(y+1)*w-1;i++) {
    if (!dentro[i] || !dentro[i-1] || !dentro[i+1] || !dentro[i-w] || !dentro[i+w]) continue
    const v=gris[i-1]+gris[i+1]+gris[i-w]+gris[i+w]-4*gris[i]
    suma+=v
    cuadrados+=v*v
    n++
  }
  return n>=Math.max(200,w*h*.02) ? cuadrados/n-(suma/n)**2 : null
}

export function mascaraRetrato(vision) {
  if (typeof vision?.mask!=='string' || vision.mask.length!==17068) return null
  const bits=Buffer.from(vision.mask,'base64')
  return bits.length===12800 ? bits : null
}

// Comprobar el JPEG que realmente quedará en el PDF. Si se conserva un aviso,
// nunca sustituir la medición de origen por el valor alto de otro sector.
export async function corregirNitidez(imagen,medida,sujeto,rect,cabeza,extension,umbral) {
  if (!medida || !sujeto || (medida.detalle>=umbral && sujeto.detalle>=umbral)) return
  const mascara=mascaraRetrato(sujeto.vision)
  if (!mascara || medida.desviacion<7 || medida.detalle<5 || sujeto.detalle<4) return
  const antes=await detalleSilueta(imagen,mascara,extension)
  if (!antes || antes<4) return
  // Las intensidades se prueban desde la misma referencia, sin acumular filtros.
  let mejor
  for (const [sigma,m1,m2] of [[1.15,.45,.7],[1.7,.6,1.1],[2.25,1,1.45]]) {
    const jpeg=await sharp(imagen).sharpen({sigma,m1,m2,x1:2,y2:5,y3:8})
      .jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer()
    const final=await medirRetrato(jpeg,rect,cabeza,extension)
    if (!final || Math.abs(final.brillo-medida.brillo)>2 ||
        final.negrosRecortados>medida.negrosRecortados+.005 ||
        final.blancosRecortados>medida.blancosRecortados+.005 ||
        (!revisarBrillo(medida).revisar && revisarBrillo(final).revisar)) continue
    const despues=await detalleSilueta(jpeg,mascara,extension)
    if (!(despues>antes*1.06 && final.detalle>medida.detalle*1.02)) continue
    const redondear=n=>Math.round(n*10)/10
    const revisar=final.detalle<umbral || despues<umbral
    const candidato={imagen:jpeg,medida:final, revisar, nitidez:{antes:redondear(antes),despues:redondear(despues)}}
    if (!revisar) return candidato
    mejor??=candidato
  }
  return mejor
}
