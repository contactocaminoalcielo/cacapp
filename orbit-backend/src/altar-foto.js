import { createRequire } from 'node:module'
const sharp = createRequire(import.meta.url)('sharp')

export function ajustesValidos(a) {
  return !!a && typeof a === 'object' && !Array.isArray(a) &&
    Object.keys(a).every(k => ['modo','x','y','zoom','mejorar'].includes(k)) &&
    ['auto','manual','completa'].includes(a.modo) && typeof a.mejorar === 'boolean' &&
    [a.x,a.y].every(v => Number.isFinite(v) && v>=0 && v<=100) &&
    Number.isFinite(a.zoom) && a.zoom>=1 && a.zoom<=2.5
}

// Orientar una vez y quitar EXIF. El original de la familia nunca se sobrescribe.
export async function prepararFoto(bytes, mejorar) {
  const foto = sharp(bytes,{limitInputPixels:40000000}).rotate().flatten({background:'#fff'})
  const original = await foto.clone().resize(1152,1152,{fit:'inside',withoutEnlargement:true}).jpeg({quality:91}).toBuffer()
  let brillo = 1
  let impresion = foto.resize(2600,2600,{fit:'inside',withoutEnlargement:true})
  if (mejorar) {
    const {channels:[r,g,b]} = await sharp(original).stats()
    const luz = .213*r.mean + .715*g.mean + .072*b.mean
    brillo = Math.min(1.13,Math.max(.94, luz<105 ? 1+(105-luz)/350 : luz>177 ? 1-(luz-177)/540 : 1))
    if (brillo!==1) impresion = impresion.modulate({brightness:brillo})
    impresion = impresion.sharpen({sigma:.8,m1:.3,m2:.65,x1:2,y2:5,y3:8})
  }
  const imagen = await impresion.jpeg({quality:97,chromaSubsampling:'4:4:4'}).toBuffer()
  return {original,imagen,brillo:Math.round(brillo*100),mejorar}
}

const limitar = (n,a,b) => Math.max(a,Math.min(b,n))

// El encuadre se calcula con medidas originales, antes de reducir a la escala del papel.
// x e y indican la fracción de la parte sobrante que se deja detrás del marco.
export function calcularEncuadre({w,h,mw,mh},estilo,{sujeto,completa,ajustes}={}) {
  const ancho=Math.min(1,h*mw/(mh*w)), alto=Math.min(1,w*mh/(mw*h))
  const conArco = ['azahar','jardin'].includes(estilo)
  const entero = {completa:true,x:50,y:50,zoom:1}
  if (ajustes?.modo==='completa') return entero
  if (ajustes?.modo==='manual') return {completa:false,x:ajustes.x,y:ajustes.y,zoom:ajustes.zoom}
  if (completa || !sujeto) return entero
  const c = sujeto.cabeza
  const posicion = (x,y) => ({completa:false, zoom:1,
    x:ancho===1 ? 50 : 100*x/(1-ancho),y:alto===1 ? 50 : 100*y/(1-alto)})
  if (c?.bordes?.length && Number.isFinite(c.fin) && Number.isFinite(c.x) && Number.isFinite(c.y)) {
    if (c.tocaBorde) return entero
    // Probar varias alturas. Para cada una intersectar los márgenes que
    // necesita la silueta en cada franja, incluidas las puntas de las orejas.
    const arriba = c.bordes[0][1]
    const desde = Math.max(0,c.fin-.98*alto)
    const hasta = Math.min(1-alto, arriba-.025*alto)
    if (desde>hasta) return entero
    const preferida = limitar(c.y-.39*alto,desde,hasta)
    const radio = mw/(2*mh)
    for(let paso=0;paso<=20;paso++){
      const y=preferida+(hasta-preferida)*paso/20
      let min=0,max=1-ancho
      for (const [izq,top,der] of c.bordes) {
        const t=(top-y)/alto
        const dy = conArco ? limitar(1-t/radio,0,1) : 0
        const margen = (.018+(1-Math.sqrt(1-dy*dy))/2)*ancho
        min=Math.max(min,der+margen-ancho)
        max=Math.min(max,izq-margen)
      }
      if (min<=max) return posicion(limitar(c.x-ancho/2,min,max),y)
    }
    return entero
  }
  // Si no hay rasgos fiables se conserva el primer plano y se exige revisión.
  const x=limitar((sujeto.x0+sujeto.x1-ancho)/2,0,1-ancho)
  const y=limitar(sujeto.y0-.12*alto,0,1-alto)
  const dx=Math.max(x-sujeto.x0+ancho/2,sujeto.x1-x-ancho/2)/(ancho/2)
  const dy=Math.max(0,1-(sujeto.y0-y)/(.4*alto))
  if(dx>1 || (conArco && dx*dx+dy*dy>1) || sujeto.y1>y+alto+.02) return entero
  return posicion(x,y)
}
