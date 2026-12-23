// Las dos lecturas de AP-10K aportan dos ojos y una nariz en el original
// ya orientado. Se prueba cada recorte en la silueta real, en píxeles.
const unidad = n => Number.isFinite(n) && n>=0 && n<=1
const limitar = (v,max) => Math.max(0,Math.min(max,Math.round(v)))

export function componerRostro(d, marco, cabeza, zonas, dentro, minimo, pareja) {
  if (!zonas || !Array.isArray(cabeza?.rasgos) || cabeza.rasgos.length!==3 ||
      !cabeza.rasgos.every(p=>Array.isArray(p) && p.length===2 && p.every(unidad))) return null
  const {w,h,mw,mh} = d
  const [a,b,nariz] = cabeza.rasgos.map(([x,y])=>[x*w,y*h])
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
  const intentos = new Set()
  let mejor
  for (let paso=0; paso<=Math.floor((tope-1)*25); paso++) {
    const zoom=(25+paso)/25
    const width=Math.max(1,Math.round(ancho/zoom)), height=Math.max(1,Math.round(alto/zoom))
    const margen=Math.min(width,height)
    for (const cx of [.5,.46,.54,.42,.58,.36,.64]) for (const dy of [0,-.04,.04,.08,-.08,.12]) {
      const left=limitar(ox-width*cx,w-width), top=limitar(oy-height*(objetivoY+dy),h-height)
      const codigo=left+top*w
      if (intentos.has(codigo)) continue
      intentos.add(codigo)
      const libre=(x,y,r=0)=>dentro((x-left-r)/width,(y-top-r)/height,(x-left+r)/width,(y-top+r)/height)
      // Ninguna propuesta puede ocultar un ojo ni la nariz. Proteger también
      // el segmento entre los ojos ante la hendidura del corazón.
      const ojos=(r)=>dentro((Math.min(a[0],b[0])-left-r)/width,(Math.min(a[1],b[1])-top-r)/height,
        (Math.max(a[0],b[0])-left+r)/width,(Math.max(a[1],b[1])-top+r)/height)
      if (!puntos.every(([x,y])=>libre(x,y,.035*margen)) || !ojos(.025*margen)) continue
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
      const coste=5*(x-.5)**2+6*(y-objetivoY)**2+1.7*(tamano-objetivoAlto)**2+
        3.4*corte+(seguro ? 0 : .55)+(protegido ? 0 : .09)+.07*(zoom-1)**2+
        (libre(nariz[0],menton,.02*margen) ? 0 : .23)
      if (mejor && coste>=mejor.coste) continue
      mejor={coste,tamano,mirada:y,completa:false,left,top,width,height,zoom,
        x:width===w ? 50 : left*100/(w-width),y:height===h ? 50 : top*100/(h-height),
        interior:{x:0,y:0,w:1,h:1},ppp:Math.floor(25.4*Math.min(width/mw,height/mh)),
        revisar:!protegido,texto:protegido ? 'Rostro y orejas dentro del marco.' :
          'Ambos ojos y la nariz están visibles. Revisa las orejas y el borde del rostro.'}
    }
    intentos.clear()
  }
  return mejor
}
