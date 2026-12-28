// Las dos lecturas de AP-10K aportan dos ojos y una nariz en el original
// ya orientado. Se prueba cada recorte en la silueta real, en píxeles.
import { limitarVentana } from './margen.js'
const unidad = n => Number.isFinite(n) && n>=0 && n<=1
const limitar = (v,max) => Math.max(0,Math.min(max,Math.round(v)))

export function componerRostro(d, marco, cabeza, zonas, dentro, minimo, pareja) {
  if (!zonas || !Array.isArray(cabeza?.rasgos) || cabeza.rasgos.length!==3 ||
      !cabeza.rasgos.every(p=>Array.isArray(p) && p.length===2 && p.every(unidad))) return null
  const {w,h,mw,mh} = d
  const [a,b,nariz] = cabeza.rasgos.map(([x,y])=>[x*w,y*h])
  if ([a,b].some(([x,y])=>Math.min(x,w-x,y,h-y)<.008*Math.min(w,h))) return null
  const ox=(a[0]+b[0])/2, oy=(a[1]+b[1])/2
  const pupilas = Math.hypot(a[0]-b[0],a[1]-b[1])
  const arriba = zonas[0][1]*h, menton=cabeza.fin*h
  if (pupilas<2 || arriba>=oy || menton<=nariz[1] || nariz[1]<=oy) return null

  const corazon = marco?.id==='corazon', postal = !marco?.id
  const ancho=Math.min(w,h*mw/mh), alto=Math.min(h,w*mh/mw)
  const ppp=25.4*Math.min(ancho/mw,alto/mh)
  const tope=Math.max(1,Math.min(corazon ? 2.2 : 1.8,ppp/minimo))
  const objetivoY=pareja?.mirada ?? (corazon ? .46 : .39)
  const objetivoAlto=pareja?.tamano ?? (corazon ? .61 : postal ? .68 : .64)
  // Las franjas inferiores del detector incluyen a veces el lomo. Limitar
  // su anchura por la separación de ojos sin quitar las puntas de oreja.
  const franjas=zonas.map(([l,t,r,f])=>{
    const radio=pupilas*(t*h<oy ? 1.6 : 1.08)
    return [Math.max(l*w,ox-radio),t*h,Math.min(r*w,ox+radio),f*h]
  }).filter(([l,,r])=>l<r)
  if (!franjas.length) return null
  const puntos = [a,b,nariz,[ox,oy]]
  // Una toma vertical puede perder las orejas aunque los ojos estén
  // centrados. En un primer plano alto, permitir alejar la cámara virtual
  // y prolongar el fondo a los lados sin estirar ni reducir el original.
  const altoRostro=(menton-arriba)/alto
  const vertical=h>w && !corazon && marco?.id!=='principal' && altoRostro>.78
  const limite=vertical ? (postal ? .56 : .76) : 1
  // La silueta a veces empieza en la frente y omite un adorno o pelo fino.
  const inicio=postal && vertical ? Math.max(0,Math.min(arriba,oy-1.52*pupilas)) : arriba
  const alturas=vertical ? [0,-.04,.04,.08,-.08,.12,.16,.2] : [0,-.04,.04,.08,-.08,.12]
  const intentos = new Set()
  let mejor
  for (let paso=Math.round((limite-1)*25); paso<=Math.floor((tope-1)*25); paso++) {
    const escala=(25+paso)/25, zoom=Math.max(1,escala)
    const width=Math.max(1,Math.round(ancho/escala)), height=Math.max(1,Math.round(alto/escala))
    if (height>h) continue
    const margen=Math.min(width,height)
    // Cuando la frente ya toca el extremo del original, dejar aire por
    // encima en vez de agrandar el rostro hasta perder las orejas.
    const aire=Math.round(.12*Math.min(width,height))
    const superior=arriba<.075*h ? Math.round((vertical && !postal ? .17 : .085)*height) : 0
    const lateral=width>w ? Math.ceil((width-w)/2+.065*width) : cabeza.tocaBorde ? aire : 0
    for (const cx of [.5,.46,.54,.42,.58,.36,.64]) for (const dy of alturas) {
      const left=limitar(ox-width*cx+lateral,w-width+2*lateral)-lateral
      const top=limitar(oy-height*(objetivoY+dy)+superior,h-height+superior)-superior
      const codigo=left+top*(w+2*lateral+1)
      if (intentos.has(codigo)) continue
      intentos.add(codigo)
      const libre=(x,y,r=0)=>dentro((x-left-r)/width,(y-top-r)/height,(x-left+r)/width,(y-top+r)/height)
      // Ninguna propuesta puede ocultar un ojo ni la nariz. Proteger también
      // el segmento entre los ojos ante la hendidura del corazón.
      const ojos=(r)=>dentro((Math.min(a[0],b[0])-left-r)/width,(Math.min(a[1],b[1])-top-r)/height,
        (Math.max(a[0],b[0])-left+r)/width,(Math.max(a[1],b[1])-top+r)/height)
      if (!puntos.every(([x,y])=>libre(x,y,.035*margen)) || !ojos(.025*margen)) continue
      // La punta de la nariz puede caber aunque el labio y el mentón
      // queden fuera de una curva. Comprobar la zona del hocico completa.
      const rx=.43*pupilas, ry=.18*pupilas
      const hocico=dentro((nariz[0]-rx-left)/width,(nariz[1]-ry-top)/height,
        (nariz[0]+rx-left)/width,(menton-top)/height)
      if (!hocico) continue
      const seguro=ojos(.07*margen) && libre(...nariz,.07*margen)
      const x=(ox-left)/width, y=(oy-top)/height, tamano=(menton-arriba)/height
      let perdidas=0
      for (const [l,t,r,f] of franjas) {
        if (dentro((l-left)/width,(t-top)/height,(r-left)/width,(f-top)/height)) continue
        // Distinguir un extremo de pelo de una franja completa fuera del marco.
        for (let k=0;k<=4;k++) if (!libre(l+(r-l)*k/4,(t+f)/2)) perdidas++
      }
      const corte=perdidas/(5*franjas.length)
      const protegido=!cabeza.tocaBorde && seguro && zonas.every(([l,t,r,f])=>
        dentro((l*w-left)/width-.012,(t*h-top)/height-.012,(r*w-left)/width+.012,(f*h-top)/height+.012))
      const extra=(Math.max(-left,left+width-w,0)+Math.max(-top,0))/margen
      const perdidaSuperior=vertical ? Math.max(0,(top-inicio)/height+.033) : 0
      const coste=5*(x-.5)**2+6*(y-objetivoY)**2+1.7*(tamano-objetivoAlto)**2+1.8*extra**2+
        (vertical ? 8 : 3.4)*corte+4*perdidaSuperior+(seguro ? 0 : .55)+(protegido ? 0 : .09)+.07*(zoom-1)**2+
        (libre(nariz[0],menton,.02*margen) ? 0 : .23)
      if (mejor && coste>=mejor.coste) continue
      mejor={coste,tamano,mirada:y,completa:false,left,top,width,height,zoom,
        x:width===w ? 50 : left*100/(w-width),y:height===h ? 50 : top*100/(h-height),
        interior:{x:0,y:0,w:1,h:1},ppp:Math.floor(25.4*Math.min(width/mw,height/mh)),
        revisar:!protegido,texto:protegido ? 'Rostro y orejas dentro del marco.' :
          'Ambos ojos y el hocico quedan dentro del marco. Revisa las orejas y el borde del original.'}
    }
    intentos.clear()
  }
  return mejor ? limitarVentana(mejor,w,h) : null
}
