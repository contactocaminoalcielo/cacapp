import sharp from 'sharp'
import { fotoPropia, leerRetrato, detectar } from '../studio-retrato.js'
import { encuadreImpreso } from './encuadre.js'
import { focoVisual } from './foco.js'
import { ajustarFoto } from './ajustes.js'
import { afiche, postales, imprimir } from './pdf.js'

const fondoInicial = r => parseInt(r.id.slice(-1),16)%2 ? 'marmol' : 'dorado'
const puestos = pieza => pieza==='postales' ? 2 : 6
const campos = (a,permitidos) => a && typeof a==='object' && !Array.isArray(a) &&
  Object.keys(a).every(k => permitidos.includes(k))
export function ajustesValidos(a,r) {
  return campos(a,['fotos','fondo']) && Array.isArray(a.fotos) && a.fotos.length===puestos(r.pieza) &&
    (a.fondo===undefined || (r.pieza==='postales' && ['dorado','marmol'].includes(a.fondo))) &&
    a.fotos.every(f => campos(f,['indice','modo','x','y','zoom','auto','brillo','color','nitidez']) &&
      (f.indice===undefined || (Number.isInteger(f.indice) && f.indice>=0 && f.indice<r.fotos.length)) &&
      ['auto','completa','manual'].includes(f.modo) && [f.x,f.y].every(n=>Number.isFinite(n) && n>=0 && n<=100) &&
      Number.isFinite(f.zoom) && f.zoom>=1 && f.zoom<=2.5 && typeof f.auto==='boolean' &&
      [f.brillo,f.color,f.nitidez].every(n=>Number.isInteger(n) && Math.abs(n)<=100) && f.nitidez>=0)
}

export function fondoPostal(r) {
  return r.pieza==='postales' ? r.ajustes?.fondo || fondoInicial(r) : undefined
}

function validar(r) {
  if (!['postales','afiche'].includes(r.pieza)) return 'Revisa el tipo de recordatorio.'
  if (!r.fotos?.length || r.fotos.length<r.max_fotos) return 'Faltan fotos del pedido.'
  if (r.primera && r.primera!==r.fotos[0]) return 'La primera foto difiere de la lista. Verifica el pedido en Producción.'
  if (!r.fotos.every(url => fotoPropia({...r,fotos:[url]},r.reutilizadas?.includes(url))))
    return 'Verifica el origen de las fotos en Producción.'
  if (!r.nombre?.trim() || r.nombre.length>160 || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre en la ficha.'
  if (!Number.isInteger(r.cantidad) || r.cantidad<1 || r.cantidad>20) return 'Revisa la cantidad (1 a 20 por pedido).'
  if (r.ajustes && !ajustesValidos(r.ajustes,r)) return 'Revisa los ajustes de las fotos.'
}

async function revelar(imagen, marco, sujeto, ajuste, activo) {
  const foto = sharp(imagen,{limitInputPixels:40000000}).rotate().flatten({background:'#fff'})
  const meta = await foto.metadata()
  const [w,h] = meta.orientation>=5 ? [meta.height,meta.width] : [meta.width,meta.height]
  const {modo='auto',x=50,y=50,zoom=1} = ajuste
  const detalle = activo && modo==='auto' && !sujeto?.cabeza ? await focoVisual(imagen) : null
  const e = await encuadreImpreso({w,h,mw:marco.w*25.4/72,mh:marco.h*25.4/72},
    {marco,sujeto,detalle,completa:!activo,ajustes:{modo,x,y,zoom}})
  const {left,top,width,height,interior} = e
  const pixeles = pt => Math.max(1,Math.round(pt*300/72))
  const recorte = foto.clone().extract({left,top,width,height})
    .resize(pixeles(marco.w*interior.w),pixeles(marco.h*interior.h),{fit:'inside',withoutEnlargement:true})
  const {foto:lista,informe} = await ajustarFoto(recorte,ajuste)
  const jpeg = await lista.jpeg({quality:97,chromaSubsampling:'4:4:4'}).toBuffer()
  // La capa nítida se conserva independiente del relleno, incluso en el corazón.
  const fondo = e.completa ? await sharp(jpeg).resize(Math.round(marco.w*2),Math.round(marco.h*2))
    .blur(12).jpeg({quality:91}).toBuffer() : null
  return {imagen:{foto:jpeg,fondo,interior}, encuadre:{
    completa:e.completa,x:e.x,y:e.y,zoom:e.zoom,ppp:Math.min(e.ppp,300),
    revisar:e.revisar,texto:e.texto,...informe,
  }}
}

// La almohadilla es el espacio de mayor tamaño. Priorizar el área útil
// después del recorte y el detalle medido. Los dos óvalos laterales admiten
// mejor las cabezas pegadas a un borde que los dos óvalos superiores.
async function distribuirHuella(entradas) {
  const candidatas = entradas.slice(0,5)
  if (candidatas.some(f=>!Number.isFinite(f.sujeto?.detalle))) return
  const marco = afiche.fotos[0]
  for (const f of candidatas) {
    const meta = await sharp(f.bytes,{limitInputPixels:40000000}).metadata()
    const [w,h] = meta.orientation>=5 ? [meta.height,meta.width] : [meta.width,meta.height]
    const escala = Math.min(w/marco.w,h/marco.h)
    const area = (marco.w*marco.h*escala**2)/(w*h)
    const resolucion = Math.min(1,escala*72/300)
    const detalle = Math.log1p(Math.min(500,Math.max(0,f.sujeto.detalle)))/Math.log(501)
    f.nota = .4*area + .35*resolucion + .25*detalle
  }
  const principal = candidatas.reduce((a,b)=>b.nota>a.nota ? b : a)
  const borde = f => Number(!!f.sujeto.cabeza?.tocaBorde)
  const dedos = candidatas.filter(f=>f!==principal).sort((a,b)=>borde(a)-borde(b))
  entradas.splice(0,5,principal,...dedos)
}

export async function elaborarImpreso(r,{equipo,humana},deps={}) {
  const motivo = validar(r)
  if (motivo) return {estado:'BLOQUEADO',motivo}
  const nombre = r.nombre.trim().normalize('NFC')
  const fondo = fondoPostal(r)
  const plantilla = postales.plantillas[fondo==='marmol' ? 1 : 0]
  const marcos = fondo ? [plantilla,plantilla] : afiche.fotos
  const encuadres = [], fotos = [], elegidas = new Set()
  const minimo = 150 + Math.round(equipo.revisor.dial*1.5)
  // Analizar en serie y conservar solo bytes comprimidos hasta asignar
  // cada marco. No volver a descargar originales al ordenar el afiche.
  const entradas = []
  for (const i of marcos.keys()) {
    const ajuste = r.ajustes?.fotos[i] || {}
    const indice = ajuste.indice ?? i%r.fotos.length
    const url = r.fotos[indice]
    elegidas.add(url)
    const bytes = await leerRetrato({fotos:[url]},deps)
    if (!bytes) return {estado:'BLOQUEADO',motivo:'Reemplaza la foto '+(indice+1)+' en Producción.'}
    let sujeto
    if (equipo.curador.activo) {
      try { sujeto = await (deps.detectar || detectar)(bytes) }
      catch { /* Sin visión local se exige revisión. */ }
    }
    entradas.push({indice,bytes,sujeto,ajuste})
  }
  if (!fondo && equipo.curador.activo && equipo.maquetador.activo && !r.ajustes && elegidas.size===6)
    await distribuirHuella(entradas)
  for (const marco of marcos) {
    const {indice,bytes,sujeto,ajuste} = entradas.shift()
    const {imagen,encuadre} = await revelar(bytes,marco,sujeto,ajuste,equipo.maquetador.activo)
    if (!sujeto) encuadre.avisos.push('Sin detección del primer plano.')
    else if (sujeto.detalle < 10+equipo.curador.dial*.5) encuadre.avisos.push('Poco detalle en el primer plano.')
    if (encuadre.ppp<minimo) encuadre.avisos.push('Resolución inferior a '+minimo+' ppp.')
    fotos.push(imagen)
    encuadres.push({...encuadre,indice})
  }

  const {pdf,prueba,size,motivo:error} = await imprimir({...r,nombre},fotos,plantilla)
  if (error) return {estado:'BLOQUEADO',motivo:error}
  const informe = []
  function evaluar(clave,texto,alerta=false) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave,activo,texto,indicacion:activo ? instrucciones : '',revisar:!activo || !!instrucciones || alerta})
  }
  const repetidas = elegidas.size<marcos.length
  const omitidas = new Set(r.fotos).size>elegidas.size
  evaluar('curador',elegidas.size+' fotos distintas en '+marcos.length+' espacios.'+
    (repetidas ? ' Hay fotos repetidas.' : '')+(omitidas ? ' Hay fotos sin usar.' : ''),repetidas || omitidas)
  evaluar('director',fondo ? (fondo==='marmol' ? 'Mármol' : 'Dorado')+' y reverso de Camino al Cielo.' :
    'Foto '+(encuadres[0].indice+1)+' en el centro de la huella y foto '+(encuadres[5].indice+1)+' en el corazón.')
  const revisar = encuadres.filter(e=>e.revisar).length
  evaluar('maquetador',revisar ? 'Comprueba el encuadre de '+revisar+' de '+marcos.length+' fotos.' :
    'Rostros dentro de los marcos.', revisar>0)
  evaluar('redactor',nombre+' · nombre de la ficha y frases de la plantilla.',size<(fondo ? 22 : 56))
  const minimoReal = Math.min(...encuadres.map(e=>e.ppp))
  evaluar('revisor','La foto de menor resolución tiene '+minimoReal+' ppp. El objetivo es '+minimo+' ppp. Revisa luz, nitidez y color.',
    encuadres.some(e=>e.avisos.length) || !!r.ajustes)
  evaluar('preprensa',fondo ? 'A3 · '+r.cantidad+(r.cantidad===1 ? ' pareja' : ' parejas')+' · '+Math.ceil(r.cantidad/4)*2+' páginas a doble cara.' :
    '29,7 × 43 cm · '+r.cantidad+(r.cantidad===1 ? ' afiche.' : ' afiches.')+' Imprime al 100 %.')
  return {estado:humana || informe.some(a=>a.revisar) ? 'REVISION' : 'APROBADO',pdf,prueba,encuadres,informe}
}
