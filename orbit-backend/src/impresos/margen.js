import sharp from 'sharp'

// Separar la ventana de composición del extracto real de la foto. Nunca
// se pide a Sharp un píxel fuera del original ni se estira la cara.
export function limitarVentana(e,w,h) {
  const left=Math.max(0,-e.left), top=Math.max(0,-e.top)
  const right=Math.max(0,e.left+e.width-w), bottom=Math.max(0,e.top+e.height-h)
  if (!left && !top && !right && !bottom) return e
  const width=e.width-left-right, height=e.height-top-bottom
  if (width<1 || height<1) throw Error('MARGEN')
  return {...e,left:e.left+left,top:e.top+top,width,height,
    x:width===w ? 50 : 100*(e.left+left)/(w-width),
    y:height===h ? 50 : 100*(e.top+top)/(h-height),
    margen:{left,top,right,bottom},revisar:true}
}

// Rellenar exclusivamente las franjas exteriores con el color difuminado
// de su borde. La transición empieza en el borde, sin clonar ojos ni nariz.
export async function extenderFondo(foto,e) {
  if (!e.margen) return foto
  const {data,info}=await foto.raw().toBuffer({resolveWithObject:true})
  const {width:w,height:h,channels}=info
  const borde={}
  for (const [lado,n] of Object.entries(e.margen)) {
    const escala=lado==='left'||lado==='right' ? w/e.width : h/e.height
    borde[lado]=Math.round(n*escala)
  }
  const {left,top,right,bottom}=borde
  if (!(left+top+right+bottom)) return sharp(data,{raw:info})
  const width=w+left+right, height=h+top+bottom, raw={width,height,channels}
  const base=await sharp(data,{raw:info}).extend({...borde,extendWith:'copy'}).raw().toBuffer()
  const radio=Math.min(width,height)
  const suave=await sharp(base,{raw}).blur(Math.max(.5,.016*radio)).raw().toBuffer()
  const fondo=await sharp(base,{raw}).blur(Math.max(.5,.087*radio)).raw().toBuffer()
  // Un perfil muy al borde acabaría con una raya oscura desde la
  // nariz. Difuminar hacia el tono del fondo superior de ese mismo lado.
  const perfil=e.perfil
  const esquina=(Math.min(top+Math.floor(h*.04),height-1)*width+(perfil>0 ? width-1 : 0))*channels
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const distancia=Math.max(left-x,top-y,x-left-w+1,y-top-h+1)
    if (distancia<=0) continue
    const t=Math.min(1,distancia/(.018*radio)), u=Math.min(1,distancia/(.082*radio))
    const exterior=perfil>0 ? x-left-w+1 : left-x
    const mezcla=perfil && exterior>0 ? Math.min(1,exterior/(.045*radio)) *
      Math.min(1,Math.max(0,(.76-(y-top)/h)/.25)) : 0
    const offset=(y*width+x)*channels
    for (let i=offset;i<offset+channels;i++)
      base[i]=Math.round((1-mezcla)*((1-t)*base[i]+t*((1-u)*suave[i]+u*fondo[i]))+
        mezcla*fondo[esquina+i-offset])
  }
  return sharp(base,{raw})
}

// Sin una pareja de ojos fiable, una silueta que termina en el borde del
// lado de mayor detalle puede ser un perfil. Proteger esa franja completa
// en vez de tomar los bigotes como centro del rostro.
export function protegerPerfil(d,sujeto,foco,dentro) {
  if (!sujeto || sujeto.cabeza || !foco || foco.y>.69 || sujeto.y0>.14) return null
  const derecha=sujeto.x1>=.985 && foco.x>=.68
  const izquierda=sujeto.x0<=.015 && foco.x<=.32
  if (!derecha && !izquierda) return null
  const {w,h,mw,mh}=d
  const width=Math.max(1,Math.round(Math.min(w,h*mw/mh)))
  const height=Math.max(1,Math.round(Math.min(h,w*mh/mw)))
  const desde=Math.max(.12,foco.y-.22), hasta=Math.min(.72,foco.y+.09)
  let mejor
  for (let i=0;i<=11;i++) for (let j=0;j<=18;j++) {
    const a=i/100, b=j/100
    const left=derecha ? w-width+Math.round(b*width) : -Math.round(b*width)
    const top=-Math.round(a*height)
    const extremo=((derecha ? w : 0)-left)/width
    const x=(foco.x*w-left)/width, y=(foco.y*h-top)/height
    const l=Math.min(x,extremo), r=Math.max(x,extremo)
    if (!dentro(l-.012,(desde*h-top)/height,r+.012,(hasta*h-top)/height)) continue
    const coste=4*b*b+1.4*a*a+.15*(x-.5)**2+.3*(y-.5)**2
    if (mejor && coste>=mejor.coste) continue
    mejor={left,top,width,height,zoom:1,completa:false,revisar:true,coste,perfil:derecha ? 1 : -1,
      ppp:Math.floor(25.4*Math.min(width/mw,height/mh)),interior:{x:0,y:0,w:1,h:1},
      texto:'Posible perfil al borde del original. Comprueba el hocico y elige otra toma si ya venía cortado.'}
  }
  // Un perfil detectado que no cabe ni con margen debe ir completo.
  // No volver al recorte por detalle, que podría ocultar el hocico.
  return mejor ? limitarVentana(mejor,w,h) : {sinEspacio:true}
}
