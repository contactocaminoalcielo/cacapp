import sharp from 'sharp'
import { ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO, cabezaEnMarco, limitesLaterales, dentroDeAbertura } from './memopet-geometria.js'
import { prepararRectangulo, rectanguloOriginal } from './memopet-rescate.js'
import { mascaraRetrato } from './memopet-nitidez.js'

const N=320
const acotar=(v,a,b)=>Math.max(a,Math.min(b,v))
const activo=(mask,k)=>mask[k>>3]&(128>>(k%8))

// Conservar el componente de la cabeza. Una pata, una corona o una segunda
// foto del mismo collage no deben ensanchar cada franja horizontal.
function componente(mask,x,y,fin) {
  const cola=new Int32Array(N*fin)
  const visto=new Uint8Array(N*fin)
  let n=0,desde=0
  function incluir(i) {
    if(i>=0 && i<visto.length && !visto[i] && activo(mask,i)) {
      visto[i]=1
      cola[n++]=i
    }
  }
  incluir(y*N+x)
  while(desde<n) {
    const i=cola[desde++]
    incluir(i-N)
    incluir(i+N)
    if(i%N) incluir(i-1)
    if(i%N<N-1) incluir(i+1)
  }
  return n>=150 ? visto : null
}

// AP-10K mira la foto en ambos sentidos. En un perfil, el segundo ojo es
// una estimación del modelo. La comprobación usa el ojo visible y el hocico.
function pose(vision,aspecto,mask) {
  const {p,c}=vision
  if (![p,c].every(a=>Array.isArray(a) && a.length===2 &&
      a.every(b=>Array.isArray(b)&&b.length===3)) ||
      !p.flat().every(a=>Array.isArray(a)&&a.length===2&&a.every(n=>Number.isFinite(n)&&n>0&&n<1)) ||
      !c.flat().every(n=>Number.isFinite(n)&&n>=.65)) return
  const distancia=(a,b)=>Math.hypot(a[0]-b[0],(a[1]-b[1])/aspecto)
  const rasgos=p[0].map((a,i)=>a.map((n,j)=>(n+p[1][i][j])/2))
  const [a,b,nariz]=rasgos
  const x=(a[0]+b[0])/2,y=(a[1]+b[1])/2
  const d=distancia(a,b), lateral=Math.abs(nariz[0]-x)
  const perfil=lateral>.68*d
  const radio=Math.max(d,lateral*.8)
  if (d<.035 || d>.45 || Math.abs(a[1]-b[1])>d*aspecto*.85 ||
      nariz[1]<=y || nariz[1]-y>radio*aspecto*1.65 || lateral>d*3 ||
      p[0].some((a,i)=>distancia(a,p[1][i])>.2*radio+1/N)) return
  // En ojos oscuros o con destellos puede haber huecos en la máscara.
  for(const [u,v] of rasgos){
    let cerca=false
    const r=Math.ceil(.3*radio*N)
    for(let i=-r;i<=r&&!cerca;i++)for(let j=-r;j<=r;j++){
      const col=Math.floor(u*N)+i,fila=Math.floor(v*N)+j
      if(col>=0&&col<N&&fila>=0&&fila<N&&activo(mask,fila*N+col)) { cerca=true;break }
    }
    if(!cerca)return
  }
  return {x,y,rasgos,d,perfil,radio,nariz}
}

function franjas(mask,datos,aspecto,extra) {
  const {x,y,nariz,d,perfil,radio,rasgos}=datos
  const fin=Math.ceil((nariz[1]+(perfil && d<.09 ? .89 : .68)*radio*aspecto)*N)
  if (fin>=N-1 || fin<1) return
  // Desde el puente del hocico se sigue la silueta hasta el cuello. Al formar
  // las franjas se excluye el lomo o la pata unidos por debajo del cuello.
  const vista=componente(mask,Math.floor(x*N),Math.floor(y*N),fin)
  if (!vista) return
  const filas=[]
  for(let j=0;j<fin;j++){
    let inicio=N,ultimo=-1
    for(let i=0;i<N;i++)if(vista[j*N+i]){
      if(i<inicio) inicio=i
      ultimo=i
    }
    if (ultimo<0) continue
    if(extra) {
      // Recuperar orejas oscuras separadas de la frente por pelo claro.
      const r=Math.ceil(.45*d*N)
      for(let i=Math.max(0,inicio-r), fin=Math.min(N-1,ultimo+r);i<=fin;i++){
        if(activo(extra,j*N+i)) {
          inicio=Math.min(inicio,i)
          ultimo=Math.max(ultimo,i)
        }
      }
    }
    let izq=inicio/N,der=(ultimo+1)/N
    if (perfil && j/N>y) {
      // Si aparece una extremidad, proteger como mínimo el ancho de
      // la parte superior y toda la boca, incluido el extremo del hocico.
      const anterior=filas.at(-1)
      if(anterior){
        const bloque=radio*.38
        if (nariz[0]<x && der>anterior[2]+bloque) der=Math.max(anterior[2],x+1.85*radio)
        if (nariz[0]>x && izq<anterior[0]-bloque) izq=Math.min(anterior[0],x-1.85*radio)
      }
    }
    if (izq<=.006 || der>=.994 || j<3) return
    filas.push([izq,j/N,der])
  }
  if(filas.length<12 || filas[0][1]>y-.4*radio*aspecto ||
     filas[0][1]<y-2.35*radio*aspecto) return
  const izquierda=Math.min(...filas.map(f=>f[0])),derecha=Math.max(...filas.map(f=>f[2]))
  if (derecha-izquierda<1.5*d || rasgos.some(([u,v])=>u<izquierda-.1*radio || u>derecha+.1*radio || v<filas[0][1])) return
  const bordes=[]
  for(let i=0;i<filas.length;){
    const j=Math.min(filas.length,i+Math.ceil(filas.length/32))
    const banda=filas.slice(i,j)
    bordes.push([Math.min(...banda.map(f=>f[0])),banda[0][1],Math.max(...banda.map(f=>f[2]))])
    i=j
  }
  return {x,y,fin:fin/N,bordes,rasgos,perfil,izquierda,derecha}
}

// En un animal de pelaje oscuro sobre una manta clara se comprueba también
// la región continua del mismo tono que la frente, las mejillas y el hocico.
async function separarPelaje(imagen,mask,datos,aspecto) {
  const rgb=await sharp(imagen).resize(N,N,{fit:'fill'}).removeAlpha().toColourspace('srgb').raw().toBuffer()
  const gris=new Uint8Array(N*N)
  for(let i=0;i<N*N;i++)gris[i]=Math.max(rgb[3*i],rgb[3*i+1],rgb[3*i+2])
  const {x,y,d}=datos
  const tonos=[]
  for (let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
    const u=Math.floor((x+i*d/6)*N),v=Math.floor((y+j*d*aspecto/7)*N)
    if (u>0&&u<N&&v>0&&v<N&&activo(mask,v*N+u)) tonos.push(gris[v*N+u])
  }
  tonos.sort((a,b)=>a-b)
  if(tonos.length<60 || tonos[Math.floor(tonos.length*.75)]>98) return
  const tope=Math.min(140,tonos[Math.floor(tonos.length*.75)]+52)
  const m=Buffer.from(mask)
  for(let i=0;i<N*N;i++) if (gris[i]>tope) m[i>>3]&=~(128>>(i%8))
  // Las uniones finas del cuerpo con una manta se eliminan solo en la
  // máscara de análisis. Mantener el borde exterior para la comprobación.
  const interior=Buffer.from(m)
  for(let i=N+1;i<N*N-N-1;i++){
    if(!activo(m,i-1)||!activo(m,i+1)||!activo(m,i-N)||!activo(m,i+N)) interior[i>>3]&=~(128>>(i%8))
  }
  const cara=franjas(interior,datos,aspecto,m)
  if(!cara)return
  const inicio=cara.bordes[0][1]
  const alto=cara.fin-inicio
  // Reservar también el pelo más claro sobre la frente.
  const margen=Math.min(.1*alto,.12*d*aspecto)
  if (inicio<margen+.01 || cara.izquierda<.015 || cara.derecha>.985)return
  for(const banda of cara.bordes){
    banda[0]-=.01
    banda[2]+=.01
    banda[1]-=margen*(cara.fin-banda[1])/alto
  }
  return cara
}

export async function medirCabeza(imagen,vision,aspecto) {
  const mask=mascaraRetrato(vision)
  if (!mask || !Number.isFinite(aspecto) || aspecto<1/6 || aspecto>6) return
  const datos=pose(vision,aspecto,mask)
  if (!datos) return
  const contorno=franjas(mask,datos,aspecto)
  if (contorno) return contorno
  if(!datos.perfil && datos.x>datos.d && datos.x<1-datos.d) return separarPelaje(imagen,mask,datos,aspecto)
}

// Buscar el mayor retrato centrado que proteja el contorno de la cabeza.
// El papel sigue midiendo lo mismo. La extensión solo completa el sangrado
// y se comprueba de nuevo tras redondear a píxeles enteros.
export function ajustarCabeza(c,previo,width,height,minimo) {
  const aspecto=width/height
  const base=rectanguloOriginal(previo)
  const centro=c.perfil ? (c.izquierda+c.derecha)/2 : c.x
  const tam=c.derecha-c.izquierda
  const tope=Math.min(3*Math.max(FOTO_ANCHO,FOTO_ALTO*aspecto), 25.4*width/minimo)
  const panel=c.perfil && c.bordes[0][1]>.3 && c.fin<.7 && base.y<-.25*base.alto
  const meta=Math.min(tope,Math.max(62,base.ancho*(panel?1.16:1)),56/tam)
  const menor=Math.max(FOTO_ANCHO/1.395,18*aspecto/(c.fin-c.bordes[0][1]))
  let mejor,costo=Infinity
  for (let w=meta;w>=menor;w-=.45) {
    const h=w/aspecto
    const desde=Math.max(panel ? 15 : 20,2+(c.y-c.bordes[0][1])*h)
    const hasta=Math.min(40,51.8-(c.fin-c.y)*h)
    for(let mirada=desde;mirada<=hasta;mirada+=.5) {
      const top=mirada-c.y*h
      if(panel && (top>base.y+(base.alto-h)/3 || top+2*h/3<ALTO)) continue
      const limites=limitesLaterales(c.bordes,c.fin,top,w,h,1.9)
      if (!limites) continue
      const left=acotar(ANCHO/2-centro*w,limites.min,limites.max)
      const dx=left+centro*w-ANCHO/2
      const objetivo=acotar(ALTO*.51-((c.fin+c.bordes[0][1])/2-c.y)*h,25,37)
      const faltaX=Math.max(0,left)+Math.max(0,ANCHO-left-w)
      const faltaY=Math.max(0,top)+Math.max(0,ALTO-top-h)
      if (faltaX>12 || faltaY>14 || Math.abs(dx)>8) continue
      const penalidad=40*Math.abs(1-w/meta)+2.5*Math.abs(dx)+Math.abs(mirada-objetivo)+.22*(faltaX+faltaY)
      if(penalidad>=costo) continue
      const encuadre=prepararRectangulo({x:left,y:top,ancho:w,alto:h},width,height)
      if(!encuadre) continue
      const r=rectanguloOriginal(encuadre)
      if(!cabezaEnMarco(r,c) || (c.fin-c.bordes[0][1])*r.alto<18) continue
      if(!c.rasgos.every(([u,v])=>[-2,2].every(dx=>[-2,2].every(dy=>
        dentroDeAbertura(r.x+r.ancho*u+dx,r.y+r.alto*v+dy))))) continue
      mejor=encuadre
      costo=penalidad
    }
  }
  return mejor
}
