import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { prepararFoto } from './altar-foto.js'
import { fotoPropia, detectar, leerRetrato } from './studio-retrato.js'
import { ANCHO, ALTO, VERSION_MOLDE, cabezaValida, colocarFoto, encuadrarMemopet } from './memopet-geometria.js'
import { cuidarResolucion, medirRetrato, revisarBrillo, revisarEncuadre } from './memopet-calidad.js'
import { imprimirMemopet } from './pdf-plantillas/memopet.js'

export { reglasRetrato as reglasMemopet } from './studio-retrato.js'
export { imprimirLoteMemopets } from './pdf-plantillas/memopet.js'

export function fuenteMemopet(r, {equipo, humana}) {
  return createHash('sha256').update(JSON.stringify([
    'memopet-v'+VERSION_MOLDE,'calidad-v2',r.id,r.servicio,r.mascota,r.nombre,r.contacto,r.cantidad,
    r.fotos,r.oferta,r.reutilizada,equipo,humana,
  ])).digest('hex')
}

export function ajustesMemopetValidos(a) {
  return !!a && typeof a === 'object' && !Array.isArray(a) &&
    Object.keys(a).every(k => ['modo','x','y','zoom'].includes(k)) &&
    ['auto','completa','manual'].includes(a.modo) &&
    [a.x,a.y].every(v => Number.isFinite(v) && v>=-300 && v<=400) &&
    Number.isFinite(a.zoom) && a.zoom>=.1 && a.zoom<=3
}

export function validarMemopet(r) {
  if (!r.fotos?.length) return 'Falta la foto del Memopet.'
  if (r.fotos.length!==1) return 'Hay varias fotos distintas para este Memopet. Revisa cuál corresponde en Producción.'
  if (!fotoPropia(r,r.reutilizada===true)) return 'Verifica el origen de la foto y reemplázala desde Producción.'
  if (!r.nombre?.trim() || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre de la mascota en la ficha.'
  if (!/^\+?\d{7,15}$/.test(r.contacto)) return 'Completa el WhatsApp o el teléfono de la familia en la ficha.'
  if (!Number.isInteger(r.cantidad) || r.cantidad<1 || r.cantidad>20) return 'Revisa la cantidad del Memopet (1 a 20 copias por pedido).'
  if (r.ajustes && !ajustesMemopetValidos(r.ajustes)) return 'Revisa el ajuste de la foto.'
  return null
}

export async function elaborarMemopet(r, {equipo, humana}, deps = {}) {
  const motivo = validarMemopet(r)
  if (motivo) return {estado:'BLOQUEADO', motivo}
  const imagen = await leerRetrato(r, deps)
  if (!imagen) return {estado:'BLOQUEADO', motivo:'Reemplaza la imagen por un JPG, PNG o WebP válido en Producción.'}
  const preparada = await prepararFoto(imagen,false)
  const {width,height} = await sharp(preparada.imagen).metadata()
  const aspecto = width/height
  if (aspecto<1/6 || aspecto>6) return {estado:'BLOQUEADO',motivo:'La foto es demasiado alargada. Revisa la imagen en Producción.'}

  let sujeto
  if (equipo.curador.activo) {
    try { sujeto = await (deps.detectar || detectar)(imagen) }
    catch { /* Se conserva la foto completa y se exige revisión. */ }
  }
  const minimo = 150 + Math.round(equipo.revisor.dial*1.5)
  const {encuadre:propuesta,modo} = encuadrarMemopet(aspecto, equipo.maquetador.activo ? sujeto : null, r.ajustes)
  const encuadre = modo==='rostro' && equipo.revisor.activo
    ? cuidarResolucion(propuesta,sujeto.cabeza,width,minimo) : propuesta
  const rect = colocarFoto(encuadre)
  if (modo==='manual' && (rect.x>ANCHO/2 || rect.y>ALTO/2 || rect.x+rect.ancho<ANCHO/2 || rect.y+rect.alto<ALTO/2))
    return {estado:'BLOQUEADO',motivo:'La foto debe cubrir el centro del corazón. Restablece el encuadre.'}
  const resultado = await imprimirMemopet(r,preparada.imagen,encuadre)
  if (resultado.motivo) return {estado:'BLOQUEADO',motivo:resultado.motivo}
  const {pdf,ppp,size} = resultado
  const informe = []
  function evaluar(clave, texto, alerta = false) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave,activo,texto,indicacion:activo ? instrucciones : '',
      revisar:!activo || !!instrucciones || alerta})
  }
  const cabeza = cabezaValida(sujeto?.cabeza) ? sujeto.cabeza : null
  const medida = await medirRetrato(preparada.imagen,rect,cabeza)
  const exigencia = 10 + equipo.curador.dial*.5
  const nitidez = !medida ? 'No hay suficiente área visible para comprobar la nitidez.'
    : medida.detalle<exigencia ? (cabeza ? 'Poco detalle en el rostro. Revisa el enfoque.' : 'La foto visible tiene poco detalle.')
    : !sujeto ? 'No se localizó la mascota. Comprueba la nitidez del rostro.'
    : sujeto.detalle<exigencia ? 'Poco detalle en la mascota. Comprueba la nitidez.' : null
  evaluar('curador',nitidez || (cabeza ? 'Buen detalle en el rostro y la silueta.' : 'Buen detalle en la silueta.'),!!nitidez)
  const luz = revisarBrillo(medida,cabeza)
  evaluar('director',luz.texto,luz.revisar)
  const aviso = revisarEncuadre(modo,rect,cabeza)
  evaluar('maquetador',aviso || 'La cabeza queda dentro del corazón con 1,5 mm de margen.',!!aviso)
  evaluar('redactor','Nombre y teléfono de la ficha fuera del área de corte.')
  const resolucion = ppp+' ppp efectivos · mínimo '+minimo+' ppp.'
  const ajuste = encuadre!==propuesta ? ' Se redujo la ampliación para conservar el detalle.' : ''
  evaluar('revisor',resolucion+ajuste+(ppp<minimo ? ' Reduce la ampliación o pide una foto de mayor resolución.' : '')+
    (size<10 ? ' Comprueba el tamaño del texto.' : ''),ppp<minimo || size<10)
  const hojas = Math.ceil(r.cantidad/8)
  const copias = r.cantidad === 1 ? '1 copia' : r.cantidad+' copias'
  evaluar('preprensa',copias+' en '+(hojas === 1 ? '1 hoja' : hojas+' hojas')+' A4. Guía de 70,49 × 57,31 mm. Imprime al 100 %.')
  const revision = humana || informe.some(a => a.revisar)
  return {estado:revision ? 'REVISION' : 'APROBADO',informe,pdf,original:preparada.original,encuadre}
}
