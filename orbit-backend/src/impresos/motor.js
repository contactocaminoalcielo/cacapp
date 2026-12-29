import sharp from 'sharp'
import { fotoPropia, leerRetrato } from '../studio-retrato.js'
import { analizarOriginal, sustituir } from './sustituciones.js'
import { distribuir, zonaRostro } from './distribucion.js'
import { extenderFondo } from './margen.js'
import { ajustarFoto } from './ajustes.js'
import { afiche, postales, imprimir } from './pdf.js'
import { PIN } from './pin.js'
import { revisarPin } from './pin-vision.js'
import { variantesPin } from './pin-variantes.js'

const fondoInicial = r => parseInt(r.id.slice(-1),16)%2 ? 'marmol' : 'dorado'
const puestos = pieza => ({pin:1, postales:2, afiche:6})[pieza]
const campos = (a,permitidos) => a && typeof a==='object' && !Array.isArray(a) &&
  Object.keys(a).every(k => permitidos.includes(k))
export function ajustesValidos(a,r) {
  const origenes=new Map()
  function origenCoherente(f,i) {
    const indice=f.indice ?? i%r.fotos.length
    if (!origenes.has(indice)) origenes.set(indice,!!f.original)
    return origenes.get(indice)===!!f.original
  }
  return campos(a,['fotos','fondo']) && Array.isArray(a.fotos) && a.fotos.length===puestos(r.pieza) &&
    (a.fondo===undefined || (r.pieza==='postales' && ['dorado','marmol'].includes(a.fondo))) &&
    a.fotos.every((f,i) => campos(f,['indice','modo','x','y','zoom','auto','brillo','color','nitidez','original','posicion']) &&
      (f.posicion===undefined || (r.pieza==='pin' && ['auto','arriba','abajo','izquierda','derecha'].includes(f.posicion))) &&
      (f.original===undefined || typeof f.original==='boolean') &&
      origenCoherente(f,i) &&
      (f.indice===undefined || (Number.isInteger(f.indice) && f.indice>=0 && f.indice<r.fotos.length)) &&
      ['auto','completa','manual'].includes(f.modo) && [f.x,f.y].every(n=>Number.isFinite(n) && n>=0 && n<=100) &&
      Number.isFinite(f.zoom) && f.zoom>=1 && f.zoom<=2.5 && typeof f.auto==='boolean' &&
      [f.brillo,f.color,f.nitidez].every(n=>Number.isInteger(n) && Math.abs(n)<=100) && f.nitidez>=0)
}

export function fondoPostal(r) {
  return r.pieza==='postales' ? r.ajustes?.fondo || fondoInicial(r) : undefined
}

function validar(r) {
  if (!['postales','afiche','pin'].includes(r.pieza)) return 'Revisa el tipo de recordatorio.'
  if (!r.fotos?.length || r.fotos.length<r.max_fotos) return 'Faltan fotos del pedido.'
  if (r.pieza==='pin' && r.fotos.length!==1) return 'Hay varias fotos para este pin. Confirma en Producción cuál eligió la familia.'
  if (r.primera && r.primera!==r.fotos[0]) return 'La primera foto difiere de la lista. Verifica el pedido en Producción.'
  if (!r.fotos.every(url => fotoPropia({...r,fotos:[url]},r.reutilizadas?.includes(url))))
    return 'Verifica el origen de las fotos en Producción.'
  if (!r.nombre?.trim() || r.nombre.length>160 || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre en la ficha.'
  if (!Number.isInteger(r.cantidad) || r.cantidad<1 || r.cantidad>20) return 'Revisa la cantidad (1 a 20 por pedido).'
  if (r.ajustes && !ajustesValidos(r.ajustes,r)) return 'Revisa los ajustes de las fotos.'
}

async function revelar(imagen, marco, e, ajuste, rostro) {
  const foto = sharp(imagen,{limitInputPixels:40000000}).rotate().flatten({background:'#fff'})
  const {left,top,width,height,interior} = e
  const pixeles = pt => Math.max(1,Math.round(pt*300/72))
  const mx=e.margen ? e.margen.left+e.margen.right : 0
  const my=e.margen ? e.margen.top+e.margen.bottom : 0
  const recorte = foto.clone().extract({left,top,width,height})
    .resize(pixeles(marco.w*interior.w*width/(width+mx)),pixeles(marco.h*interior.h*height/(height+my)),
      {fit:'inside',withoutEnlargement:true})
  const {foto:retocada,informe} = await ajustarFoto(recorte,ajuste,rostro)
  const lista=await extenderFondo(retocada,e)
  const jpeg = await lista.jpeg({quality:97,chromaSubsampling:'4:4:4'}).toBuffer()
  // La capa nítida se conserva independiente del relleno, incluso en el corazón.
  const fondo = e.completa ? await sharp(jpeg).resize(Math.round(marco.w*2),Math.round(marco.h*2))
    .blur(12).jpeg({quality:91}).toBuffer() : null
  return {imagen:{foto:jpeg,fondo,interior}, encuadre:{
    completa:e.completa,x:e.x,y:e.y,zoom:e.zoom,ppp:Math.min(e.ppp,300),
    revisar:e.revisar,texto:e.texto,margenExtra:!!e.margen,...informe,
  }}
}

export async function elaborarImpreso(r,{equipo,humana},deps={}) {
  const motivo = validar(r)
  if (motivo) return {estado:'BLOQUEADO',motivo}
  await deps.progreso?.('redactor', 'Verificando el nombre y los textos de la plantilla.')
  const nombre = r.nombre.trim().normalize('NFC')
  const pin = r.pieza==='pin'
  const fondo = fondoPostal(r)
  const plantilla = pin ? PIN.marco : postales.plantillas[fondo==='marmol' ? 1 : 0]
  const marcos = pin ? [plantilla] : fondo ? [plantilla,plantilla] : afiche.fotos
  const encuadres = [], fotos = [], elegidas = new Set()
  const minimo = 150 + Math.round(equipo.revisor.dial*1.5)
  // Analizar en serie y conservar solo bytes comprimidos hasta asignar
  // cada marco. No volver a descargar originales al ordenar el afiche.
  const entradas = []
  await deps.progreso?.('curador', 'Revisando las fotos seleccionadas y su nitidez.')
  for (const i of marcos.keys()) {
    const ajuste = r.ajustes?.fotos[i] || {}
    const indice = ajuste.indice ?? i%r.fotos.length
    // Los ajustes se refieren a la misma toma que vio el editor, incluso si
    // se intercambian dos posiciones. El cliente nunca elige una URL externa.
    const sustitucion = !pin && r.ajustes && !ajuste.original
      ? r.encuadres?.find(e=>e.indice===indice && e.sustitucion)?.sustitucion : undefined
    const url = sustitucion ? r.catalogo?.find(f=>f.huella===sustitucion.huella)?.url : r.fotos[indice]
    if (!url) return {estado:'BLOQUEADO',motivo:'La foto de reemplazo cambió. Revisa los originales del pedido.'}
    elegidas.add(url)
    const bytes = await leerRetrato({fotos:[url]},deps)
    if (!bytes) return {estado:'BLOQUEADO',motivo:'Reemplaza la foto '+(indice+1)+' en Producción.'}
    const datos=await analizarOriginal(bytes,equipo.curador.activo,deps.detectar)
    entradas.push({indice,...datos,ajuste,sustitucion})
  }
  // Un primer plano cortado del pin se señala para revisión. La elección de
  // la familia no se reemplaza por fotos de otros productos del servicio.
  await deps.progreso?.('director', 'Comprobando la distribución de las fotos y sus marcos.')
  const pendientes=!pin && !r.ajustes && equipo.curador.activo && equipo.director.activo
    ? await sustituir(r,entradas,deps) : undefined
  await deps.progreso?.('maquetador', 'Calculando el encuadre y preparando la impresión.')
  const {seleccion,opciones}=await distribuir(entradas,marcos,{
    activo:equipo.maquetador.activo,minimo,
    ordenar:!pin && equipo.curador.activo && equipo.director.activo && !r.ajustes && elegidas.size===marcos.length,
  })
  async function preparar(i,e) {
    const marco=marcos[i]
    const {entrada:{indice,bytes,sujeto,ajuste,corte,sustitucion}}=seleccion[i]
    const {imagen,encuadre} = await revelar(bytes,marco,e,ajuste,zonaRostro({...seleccion[i],e}))
    if (pin) {
      imagen.posicion=ajuste.posicion
      imagen.cabeza=sujeto?.cabeza
      imagen.recorte={...e,w:seleccion[i].w,h:seleccion[i].h}
    }
    if (!sujeto) encuadre.avisos.push('Sin detección del primer plano.')
    else if (sujeto.detalle < 10+equipo.curador.dial*.5) encuadre.avisos.push('Poco detalle en el primer plano.')
    if (encuadre.ppp<minimo) encuadre.avisos.push('Resolución inferior a '+minimo+' ppp.')
    if (sustitucion) encuadre.sustitucion=sustitucion
    if (corte?.cortada) {
      encuadre.revisar=true
      encuadre.avisos.push('Revisa la foto '+(indice+1)+' por '+corte.motivo+'.'+
        (pendientes ? ' No encontré otra toma adecuada de esta mascota.' : ''))
    }
    return {imagen,encuadre:{...encuadre,indice}}
  }
  for (const [i,{e}] of seleccion.entries()) {
    const {imagen,encuadre}=await preparar(i,e)
    fotos.push(imagen)
    encuadres.push(encuadre)
  }

  await deps.progreso?.('preprensa', 'Componiendo la prueba y el PDF de impresión.')
  const salida = await imprimir({...r,nombre},fotos,plantilla)
  if (salida.motivo) return {estado:'BLOQUEADO',motivo:salida.motivo}
  const informe = []
  function evaluar(clave,texto,alerta=false,datos={}) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave,activo,texto,indicacion:activo ? instrucciones : '',revisar:!activo || !!instrucciones || alerta,...datos})
  }
  await deps.progreso?.('revisor', pin ? 'Revisando el rostro y el nombre del pin.' : 'Comprobando encuadres y resolución.')
  if (pin) {
    const base={...salida,encuadre:encuadres[0]}
    const componer=async (e,posicion)=>{
      const {imagen,encuadre}=e===seleccion[0].e ? {imagen:fotos[0],encuadre:base.encuadre} : await preparar(0,e)
      return {...await imprimir({...r,nombre},[{...imagen,posicion}],plantilla),encuadre}
    }
    const {pin:final,vision}=await revisarPin({base,equipo,manual:!!r.ajustes,cliente:deps.consultarPin,
      alternativas:lectura=>variantesPin({base,lectura,seleccion:seleccion[0],minimo,componer})})
    const {pdf,prueba,size,posicion,sobreRostro,encuadre:e}=final
    encuadres[0]=e
    e.posicion=posicion
    if (sobreRostro) e.avisos.push('El nombre puede tapar el rostro. Revisa su posición en «Ajustar foto».')
    evaluar('curador','Se conservó la foto elegida para el pin Esperanza.',false,{revisionEncuadre:4})
    evaluar('director','Retrato circular con el nombre en blanco y contorno negro.')
    evaluar('maquetador',e.texto,e.revisar)
    evaluar('redactor',nombre+' · nombre de la ficha. '+(sobreRostro ? 'Revisa la posición sobre el rostro.' :
      size<12 ? 'Verifica que sea legible al imprimir.' : 'Se ajustó al espacio disponible.'),size<12 || sobreRostro)
    const verificado=['correcto','corregido'].includes(vision.estado)
    const dictamen=verificado ? (vision.cambios.join(' ') || 'La IA comprobó el rostro y el nombre.') : vision.problemas.join(' ')
    evaluar('revisor',e.ppp+' ppp. El objetivo es '+minimo+' ppp. '+dictamen,
      !verificado || e.avisos.length>0 || !!r.ajustes,{vision})
    evaluar('preprensa',r.cantidad+(r.cantidad===1 ? ' pin' : ' pines')+' · hasta '+PIN.hoja.porHoja+' por hoja A4.')
    return {estado:humana || informe.some(a=>a.revisar) ? 'REVISION' : 'APROBADO',pdf,prueba,encuadres,informe}
  }
  const {pdf,prueba,size}=salida
  const repetidas = elegidas.size<marcos.length
  const omitidas = new Set(r.fotos).size>elegidas.size
  const cambios = new Set(encuadres.filter(e=>e.sustitucion).map(e=>e.indice)).size
  function toma(pos) {
    const {indice,sustitucion:s}=encuadres[pos]
    if (!s) return 'foto '+(indice+1)
    return 'foto '+(s.indice+1)+(s.mismoPedido ? ' del pedido' : s.pieza==='postales' ? ' de las postales' :
      s.pieza==='afiche' ? ' del afiche' : ' de otro recordatorio')
  }
  const inicio = pos => toma(pos).replace(/^foto/,'Foto')
  evaluar('curador',elegidas.size+' fotos distintas en '+marcos.length+' espacios.'+
    (opciones>1 ? ' Se compararon '+opciones+' distribuciones por encuadre, nitidez y resolución.' :
      r.ajustes ? ' Se respetaron las posiciones elegidas.' : '')+
    (cambios ? (cambios===1 ? ' Se usó un reemplazo' : ' Se usaron '+cambios+' reemplazos')+
      ' de la misma mascota. Revisa la selección.' : '')+
    (repetidas ? ' Hay fotos repetidas.' : '')+(omitidas ? ' Hay fotos sin usar.' : ''),
    repetidas || omitidas || cambios>0,{opciones,revisionEncuadre:4,pendientes})
  evaluar('director',fondo ? (fondo==='marmol' ? 'Mármol' : 'Dorado')+' y reverso de Camino al Cielo. '+
    inicio(0)+' a la izquierda y '+toma(1)+' a la derecha.' :
    inicio(0)+' en el centro de la huella y '+toma(5)+' en el corazón.')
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
