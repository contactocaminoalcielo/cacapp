// Solo se evalúa la toma original ya orientada. Un recorte de la plantilla
// se corrige durante la composición y no justifica cambiar la fotografía.
const unidad = n => Number.isFinite(n) && n>=0 && n<=1
const descartar = (motivo='',cortada=false) => ({cortada,apta:false,motivo,calidad:0})

function perfil(s,foco) {
  // Un perfil puede ocultar un ojo al detector. Exigir un primer plano
  // que termine en un solo lateral, con el foco de detalle hacia ese extremo.
  // Un lomo en el borde, una silueta sin foco o un fondo no son suficientes.
  const {x0,y0,x1,y1,detalle}=s
  if (![x0,y0,x1,y1,foco?.x,foco?.y].every(unidad) || !Number.isFinite(detalle) ||
      detalle<10 || y0>.1 || y1-y0<.55 || x1-x0<.34 ||
      foco.y<y0+.10 || foco.y>Math.min(.65,y1-.10)) return descartar()
  const centro=(x0+x1)/2
  const derecha=x1>=.995 && x0>.04 && foco.x>=.75 && foco.x>centro
  const izquierda=x0<=.005 && x1<.96 && foco.x<=.25 && foco.x<centro
  if (!derecha && !izquierda) return descartar()
  return descartar('posible hocico cortado en el borde '+(derecha ? 'derecho' : 'izquierdo')+' del original',true)
}

export function evaluarCorte(sujeto,foco,{w,h}={}) {
  if (!sujeto) return descartar()
  const c=sujeto.cabeza
  if (!c) return perfil(sujeto,foco)
  if (![c.x,c.y,c.fin].every(unidad) || !Array.isArray(c.rasgos) || c.rasgos.length!==3 ||
      !Array.from(c.rasgos).every(p=>Array.isArray(p) && p.length===2 && unidad(p[0]) && unidad(p[1])))
    return descartar()
  const [[ax,ay],[bx,by],[nx,ny]]=c.rasgos
  if (Math.abs((ax+bx)/2-c.x)>.005 || Math.abs((ay+by)/2-c.y)>.005 ||
      ny<=c.y || ny>=c.fin || Math.abs(ax-bx)<.03) return descartar()

  // Medir los márgenes en distancias entre ojos. Sin dimensiones usar la
  // proyección horizontal y la cota del mentón de AP-10K (nariz + 0,70 d).
  const aspecto=Number.isFinite(w) && Number.isFinite(h) && w>0 && h>0 ? w/h : null
  const dx=aspecto ? Math.hypot(ax-bx,(ay-by)/aspecto) : Math.abs(ax-bx)
  const dy=aspecto ? dx*aspecto : Math.max((c.fin-ny)/.70,(ny-c.y)/1.5)
  if (Math.abs(nx-c.x)>.75*dx || Math.abs(ay-by)>.65*dy || ny-c.y>1.55*dy) return descartar()
  const ojos=Math.min(Math.min(ax,bx,1-ax,1-bx)/dx,Math.min(ay,by)/dy)
  const hocico=Math.min(Math.min(nx,1-nx)/dx,(1-ny)/dy)
  if (ojos<.12) return descartar('ojo cortado en la foto original',true)
  if (hocico<.22) return descartar('hocico cortado en la foto original',true)

  // Conservar una toma dudosa del pedido, pero nunca usarla como sustituta.
  // El indicador tocaBorde por sí solo también incluye orejas y hombros.
  const {detalle}=sujeto
  if (c.tocaBorde!==false || c.fin>=.98 || ojos<.45 || hocico<.5 ||
      !Number.isFinite(detalle) || detalle<25) return descartar()
  const nitidez=Math.log1p(Math.min(600,detalle))/Math.log(601)
  const tamano=Math.min(1,dx/.18)
  const espacio=Math.min(1,ojos,hocico)
  return {cortada:false,apta:true,motivo:'',calidad:.55*nitidez+.25*tamano+.20*espacio}
}
