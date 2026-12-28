import sharp from 'sharp'
import { ALTO, ANCHO, FOTO_ALTO, FOTO_ANCHO, ZOOM_MAX, limitesLaterales } from './memopet-geometria.js'
import { mascaraRetrato } from './memopet-nitidez.js'
import { prepararRectangulo } from './memopet-rescate.js'

// Encuadre predeterminado: la mascota de cuerpo entero dentro del corazón, o
// la foto completa si es un collage. Lo que la foto no alcanza a cubrir se
// rellena con sus propios colores difuminados.
const LADO = 320
const limitar = (v,min,max) => Math.max(min,Math.min(max,v))

// Franjas [izquierda, arriba, derecha] de la silueta, como las de la cabeza.
export function franjasSilueta(mascara) {
  const filas = []
  for (let y=0; y<LADO; y++) {
    let izq=-1, der=-1
    for (let x=0; x<LADO; x++) {
      const k = y*LADO+x
      if (!(mascara[k>>3] & (128>>(k%8)))) continue
      if (izq<0) izq = x
      der = x
    }
    if (izq>=0) filas.push([izq,y,der+1])
  }
  if (!filas.length) return null
  const paso = Math.ceil(filas.length/32), bordes = []
  for (let i=0; i<filas.length; i+=paso) {
    const tramo = filas.slice(i,i+paso)
    bordes.push([Math.min(...tramo.map(f=>f[0]))/LADO,tramo[0][1]/LADO,Math.max(...tramo.map(f=>f[2]))/LADO])
  }
  return {bordes,fin:(filas.at(-1)[1]+1)/LADO}
}

const FOTO = {bordes:[[0,0,1]],fin:1}

// El mayor tamaño en que toda la forma queda dentro de la guía. A igual
// tamaño se elige la posición más centrada. No se limita a cubrir el papel.
// La máscara tiene 320 celdas por lado: 1,8 mm garantizan los 1,5 mm reales.
export function inscribir({bordes,fin},aspecto,tope,margen=1.8) {
  const inicio = bordes[0][1]
  const centro = (Math.min(...bordes.map(b=>b[0]))+Math.max(...bordes.map(b=>b[2])))/2
  for (let ancho=tope; ancho>4; ancho*=.99) {
    const alto = ancho/aspecto
    let mejor, costo = Infinity
    for (let arriba=1.5; arriba+(fin-inicio)*alto<=52; arriba+=.25) {
      const y = arriba-inicio*alto
      const limites = limitesLaterales(bordes,fin,y,ancho,alto,margen)
      if (!limites) continue
      const preferida = ANCHO/2-centro*ancho
      const x = limitar(preferida,limites.min,limites.max)
      if (Math.abs(x-preferida)<costo) {
        costo = Math.abs(x-preferida)
        mejor = {x,y,ancho,alto}
      }
    }
    if (mejor) return mejor
  }
}

// Quitar los restos sueltos que el detector confunde con la mascota (dibujos,
// letras, manchas). Se conservan las demás siluetas de tamaño apreciable.
export function limpiarMascara(mascara) {
  const visto = new Uint8Array(LADO*LADO), grupos = []
  const dentro = k => mascara[k>>3] & (128>>(k%8))
  for (let i=0; i<visto.length; i++) {
    if (visto[i] || !dentro(i)) continue
    const grupo = [i]
    visto[i] = 1
    for (let n=0; n<grupo.length; n++) {
      const k = grupo[n], x = k%LADO
      for (const v of [x ? k-1 : -1, x<LADO-1 ? k+1 : -1, k-LADO, k+LADO]) {
        if (v<0 || v>=visto.length || visto[v] || !dentro(v)) continue
        visto[v] = 1
        grupo.push(v)
      }
    }
    grupos.push(grupo)
  }
  const mayor = Math.max(0,...grupos.map(g=>g.length))
  const limpia = Buffer.alloc(mascara.length)
  for (const grupo of grupos) if (grupo.length>=.06*mayor) for (const k of grupo) limpia[k>>3] |= 128>>(k%8)
  return limpia
}

// Bordes rectos de la imagen. Para cada línea: el tramo seguido más largo y el
// total de puntos en que cambia el color, como fracción de la línea.
function lineas({data,width,height},vertical,grados) {
  const largo = vertical ? height : width, ancho = vertical ? width : height
  const paso = vertical ? 3 : 3*width, avance = vertical ? 3*width : 3
  const m = Math.tan(grados*Math.PI/180), salida = []
  for (let linea=4; linea<ancho-4; linea++) {
    let seguido=0, tramo=0, total=0, fallos=0
    for (let i=0; i<largo; i++) {
      const l = Math.round(linea+m*(i-largo/2))
      if (l<4 || l>=ancho-4) { seguido=0; continue }
      const k = l*paso+i*avance
      let cambio = 0
      for (let c=k; c<k+3; c++)
        cambio = Math.max(cambio,Math.abs(data[c+paso]+data[c+2*paso]-data[c-paso]-data[c-2*paso]))
      if (cambio>=44) { seguido++; total++; fallos=0 }
      else if (++fallos>3) seguido=0
      tramo = Math.max(tramo,seguido)
    }
    salida.push({en:linea/ancho,tramo:tramo/largo,total:total/largo})
  }
  // En el pasto o una tela hay cambios en todas partes. Un borde de verdad
  // destaca sobre las líneas de su alrededor.
  return salida.map((l,i) => {
    const cerca = salida.slice(Math.max(0,i-12),i+13).filter((_,j)=>Math.abs(j+Math.max(0,i-12)-i)>3)
      .map(v=>v.total).sort((a,b)=>a-b)
    return {...l,resalta:l.total-(cerca[cerca.length>>1] ?? 0)}
  })
}

// Media y varianza máxima por canal de cada fila o columna.
function franjasLisas({data,width,height},vertical) {
  const largo = vertical ? height : width, ancho = vertical ? width : height
  return Array.from({length:ancho},(_,l) => {
    let varianza = 0, claro = 0, oscuro = 255
    for (let c=0; c<3; c++) {
      let suma=0, cuadrados=0
      for (let i=0; i<largo; i++) {
        const v = data[3*(vertical ? i*width+l : l*width+i)+c]
        suma += v
        cuadrados += v*v
      }
      const media = suma/largo
      varianza = Math.max(varianza,cuadrados/largo-media**2)
      claro = Math.max(claro,media)
      oscuro = Math.min(oscuro,media)
    }
    return {lisa:varianza<=6,borde:varianza<=6 && (claro<=10 || oscuro>=246)}
  })
}

// Una franja lisa de lado a lado, con foto de verdad a ambos lados.
function separador(foto,vertical) {
  const franjas = franjasLisas(foto,vertical).map(f=>f.lisa), minimo = .1*franjas.length
  const total = franjas.filter(l=>!l).length
  let antes = 0
  for (const lisa of franjas) {
    if (!lisa) antes++
    else if (antes>=minimo && total-antes>=minimo) return true
  }
  return false
}

async function reducida(imagen) {
  const {data,info} = await sharp(imagen).resize(480,480,{fit:'inside'})
    .removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
  return {data,width:info.width,height:info.height}
}

// Las capturas de pantalla traen la foto entre franjas negras o blancas. No
// son parte de la foto y la dejarían diminuta. Se conserva el bloque mayor e
// ignora marcas sueltas del teléfono, siempre que lo demás sea liso.
export async function quitarFranjas(imagen) {
  const recta = await sharp(imagen).rotate().toBuffer()
  const foto = await reducida(recta)
  const {width,height} = await sharp(recta).metadata()
  const tramo = vertical => {
    const franjas = franjasLisas(foto,vertical), n = franjas.length
    const bloques = []
    franjas.forEach((f,i) => {
      if (f.borde) return
      if (bloques.at(-1)?.[1]===i) bloques.at(-1)[1] = i+1
      else bloques.push([i,i+1])
    })
    const mayor = [...bloques].sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]))[0]
    if (!mayor || bloques.some(b=>b!==mayor && b[1]-b[0]>.04*n)) return [0,1]
    const [desde,hasta] = mayor
    return hasta-desde<.2*n || desde+n-hasta<.04*n ? [0,1] : [desde ? (desde+1)/n : 0, hasta<n ? (hasta-1)/n : 1]
  }
  const [x0,x1] = tramo(true), [y0,y1] = tramo(false)
  if (x0===0 && x1===1 && y0===0 && y1===1) return imagen
  const left = Math.round(x0*width), top = Math.round(y0*height)
  return sharp(recta).extract({left,top,width:Math.round(x1*width)-left,height:Math.round(y1*height)-top})
    .jpeg({quality:98,chromaSubsampling:'4:4:4'}).toBuffer()
}

// Los paneles rectos dejan una costura o una franja de lado a lado. En los
// collages decorados se busca un marco: cuatro lados con el mismo giro. Una
// foto suelta con marco se trata igual, porque así tampoco se corta nada.
export async function esCollage(imagen) {
  const foto = await reducida(imagen)
  for (const vertical of [true,false]) {
    if (separador(foto,vertical)) return true
    if (lineas(foto,vertical,0).some(l=>l.en>.08 && l.en<.92 && l.total>=.8 && l.resalta>=.3)) return true
  }
  const dosLados = lista => {
    const largas = lista.filter(l=>l.tramo>=.3 && l.resalta>=.12).map(l=>l.en)
    return largas.length>0 && largas.at(-1)-largas[0]>=.25
  }
  for (let grados=-12; grados<=12; grados++) {
    if (dosLados(lineas(foto,true,-grados)) && dosLados(lineas(foto,false,grados))) return true
  }
  return false
}

export async function encuadrarEntera(imagen,sujeto,completa,minimo) {
  const {width,height} = await sharp(imagen).metadata()
  const aspecto = width/height
  const mascara = mascaraRetrato(sujeto?.vision)
  const collage = !completa && await esCollage(imagen)
  const forma = !completa && !collage && mascara && franjasSilueta(limpiarMascara(mascara))
  if (forma) {
    const tope = ZOOM_MAX*Math.max(FOTO_ANCHO,FOTO_ALTO*aspecto)
    let rect = inscribir(forma,aspecto,tope)
    // Ceder hasta un 20 % de tamaño si con eso alcanza la resolución.
    const nitido = 25.4*width/minimo
    if (rect && nitido<rect.ancho && nitido>=.8*rect.ancho) rect = inscribir(forma,aspecto,nitido) || rect
    const encuadre = rect && prepararRectangulo(rect,width,height,'fundido')
    if (encuadre) return {encuadre,modo:'entera'}
  }
  const rect = inscribir(FOTO,aspecto,ANCHO,1)
  const encuadre = rect && prepararRectangulo(rect,width,height,'limpio')
  return encuadre && {encuadre,modo:collage ? 'collage' : 'completa'}
}

// Fondo a partir de los bordes de la propia foto, muy difuminado. En una foto
// suelta la unión se funde en 2 mm. En un collage el borde queda intacto.
export async function fondoDifuso(imagen,e) {
  const {width:w,height:h,left,right,top,bottom} = e
  const ancho = left+w+right, alto = top+h+bottom
  const escala = Math.min(1,480/Math.max(ancho,alto))
  const r = n => Math.round(n*escala)
  const chica = await sharp(imagen).resize(Math.max(1,r(w)),Math.max(1,r(h)),{fit:'fill'})
    .extend({left:r(left),right:r(right),top:r(top),bottom:r(bottom),extendWith:'copy'}).png().toBuffer()
  // En pasos separados: sharp amplía antes de difuminar dentro de una misma cadena.
  const difuso = await sharp(chica).blur(30).png().toBuffer()
  const fondo = await sharp(difuso).resize(ancho,alto,{fit:'fill',kernel:'cubic'}).png({compressionLevel:1}).toBuffer()
  let foto = imagen
  if (e.relleno==='fundido') {
    const {data} = await sharp(imagen).removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
    const rgba = Buffer.alloc(w*h*4)
    const franja = Math.max(1,Math.round(2*Math.min(ancho/FOTO_ANCHO,alto/FOTO_ALTO)))
    // Fundir solo los lados que lindan con el fondo añadido.
    const peso = (i,largo,antes,despues) => Math.min(1,
      antes ? (i+.5)/franja : 1, despues ? (largo-i-.5)/franja : 1)
    for (let y=0; y<h; y++) {
      const py = peso(y,h,top,bottom)
      for (let x=0; x<w; x++) {
        const i = y*w+x, p = py*peso(x,w,left,right)
        rgba[4*i] = data[3*i]
        rgba[4*i+1] = data[3*i+1]
        rgba[4*i+2] = data[3*i+2]
        rgba[4*i+3] = Math.round(255*p*p*(3-2*p))
      }
    }
    foto = await sharp(rgba,{raw:{width:w,height:h,channels:4}}).png({compressionLevel:1}).toBuffer()
  }
  return sharp(fondo).composite([{input:foto,left,top}]).removeAlpha()
    .jpeg({quality:97,chromaSubsampling:'4:4:4'}).toBuffer()
}
