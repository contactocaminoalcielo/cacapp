import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { prepararFoto } from './altar-foto.js'
import { fotoPropia, detectar, leerRetrato } from './studio-retrato.js'
import { VERSION_MOLDE, ZOOM_MIN, ZOOM_MAX, cabezaValida, cabezaEnMarco, dentroDeAbertura, encuadrarMemopet } from './memopet-geometria.js'
import { centroPanel, rescatarEncuadre, rectanguloOriginal, extenderBordes, extensionValida } from './memopet-rescate.js'
import { cuidarResolucion, medirRetrato, revisarEncuadre } from './memopet-calidad.js'
import { encuadrarEntera, fondoDifuso, quitarFranjas } from './memopet-entera.js'
import { medirCabeza, ajustarCabeza } from './memopet-contorno.js'
import { corregirNitidez } from './memopet-nitidez.js'
import { corregirIluminacion, informeIluminacion } from './memopet-iluminacion.js'
import { imprimirMemopet } from './pdf-plantillas/memopet.js'

export { reglasRetrato as reglasMemopet } from './studio-retrato.js'
export { conMargenDeCorte, imprimirLoteMemopets } from './pdf-plantillas/memopet.js'

export function fuenteMemopet(r, {equipo, humana}, encuadre = 'encuadre-auto-v4') {
  return createHash('sha256').update(JSON.stringify([
    'memopet-v'+VERSION_MOLDE,'calidad-v4',r.id,r.servicio,r.mascota,r.nombre,r.contacto,r.cantidad,
    r.fotos,r.oferta,r.reutilizada,equipo,humana,
    ...(r.ajustes?.modo==='manual' ? [] : [encuadre]),
  ])).digest('hex')
}

export function ajustesMemopetValidos(a) {
  return !!a && typeof a === 'object' && !Array.isArray(a) &&
    Object.keys(a).every(k => ['modo','x','y','zoom'].includes(k)) &&
    ['auto','completa','rostro','manual'].includes(a.modo) &&
    [a.x,a.y].every(Number.isFinite) &&
    Number.isFinite(a.zoom) && a.zoom>=ZOOM_MIN && a.zoom<=ZOOM_MAX
}

export function validarMemopet(r) {
  if (!r.fotos?.length) return 'Falta la foto del Memopet.'
  if (r.fotos.length!==1) return 'Hay varias fotos distintas para este Memopet. Revisa cuál corresponde en Producción.'
  if (!fotoPropia(r,r.reutilizada===true)) return 'Verifica el origen de la foto y reemplázala desde Producción.'
  if (!r.nombre?.trim() || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre de la mascota en la ficha.'
  if (!/^\+?\d{7,15}$/.test(r.contacto)) return 'Completa el WhatsApp o el teléfono de la familia en la ficha.'
  if (!Number.isInteger(r.cantidad) || r.cantidad<1 || r.cantidad>20) return 'Revisa la cantidad del Memopet (1 a 20 copias por pedido).'
  if (r.ajustes) {
    const {extension,...ajustes}=r.ajustes
    if (!ajustesMemopetValidos(ajustes) || (extension!==undefined &&
        (['auto','rostro'].includes(ajustes.modo) || !extensionValida(extension)))) return 'Revisa el ajuste de la foto.'
  }
  return null
}

export async function elaborarMemopet(r, {equipo, humana}, deps = {}) {
  await deps.progreso?.('redactor', 'Comprobando los datos y la foto de la ficha.')
  const motivo = validarMemopet(r)
  if (motivo) return {estado:'BLOQUEADO', motivo}
  const recibida = await leerRetrato(r, deps)
  if (!recibida) return {estado:'BLOQUEADO', motivo:'Reemplaza la imagen por un JPG, PNG o WebP válido en Producción.'}
  const imagen = await quitarFranjas(recibida)
  const preparada = await prepararFoto(imagen,false)
  const {width,height} = await sharp(preparada.imagen).metadata()
  const aspecto = width/height
  if (aspecto<1/6 || aspecto>6) return {estado:'BLOQUEADO',motivo:'La foto es demasiado alargada. Revisa la imagen en Producción.'}

  let sujeto
  await deps.progreso?.('curador', 'Revisando el retrato y localizando la silueta.')
  if (equipo.curador.activo) {
    try { sujeto = await (deps.detectar || detectar)(imagen,'memopet') }
    catch { /* Se centra la foto y se exige revisión. */ }
  }
  const minimo = 150 + Math.round(equipo.revisor.dial*1.5)
  // Un ajuste humano se aplica sobre la misma imagen que se vio en Studio.
  // Volver a automático siempre parte de la foto de la familia.
  const margen=r.ajustes?.modo==='manual' ? r.ajustes.extension : undefined
  if (margen && (margen.width!==width || margen.height!==height))
    return {estado:'BLOQUEADO',motivo:'Cambió la foto. Restablece el encuadre automático.'}
  const relacion=margen ? (width+margen.left+margen.right)/(height+margen.top+margen.bottom) : aspecto
  await deps.progreso?.('maquetador', 'Ajustando la foto dentro de la guía del corazón.')
  const objetivo=equipo.maquetador.activo ? sujeto : null
  // La mascota entera es el resultado normal. Acercar a la cara o mover la
  // foto son decisiones de una persona.
  const entera=!['manual','rostro'].includes(r.ajustes?.modo) &&
    await encuadrarEntera(preparada.imagen,objetivo,r.ajustes?.modo==='completa',minimo)
  const {encuadre:propuesta,modo} = entera || encuadrarMemopet(relacion, objetivo, r.ajustes)
  const centro=modo==='silueta' ? await centroPanel(preparada.imagen,objetivo) : undefined
  const rescate=entera ? undefined : rescatarEncuadre(objetivo,width,height,modo,propuesta,centro)
  const optimizar=!rescate && modo==='rostro' && equipo.revisor.activo
  let encuadre = rescate ?? (optimizar ? cuidarResolucion(propuesta,sujeto.cabeza,width,minimo) : propuesta)
  if (margen) encuadre.extension=margen
  const inicial = cabezaValida(sujeto?.cabeza) ? sujeto.cabeza : null
  let verificada
  if (!entera && objetivo?.vision && !['manual','completa'].includes(modo) &&
      (!inicial || inicial.tocaBorde || modo==='aproximado' || !cabezaEnMarco(rectanguloOriginal(encuadre),inicial))) {
    const contorno=await medirCabeza(preparada.imagen,objetivo.vision,aspecto)
    const nuevo=contorno && ajustarCabeza(contorno,encuadre,width,height,equipo.revisor.activo?minimo:150)
    if (nuevo) {
      encuadre=nuevo
      verificada=contorno
    }
  }
  const rect = rectanguloOriginal(encuadre)
  const cabeza = inicial || verificada || null
  const medida = await medirRetrato(preparada.imagen,rect,cabeza)
  const referencia=encuadre.extension?.relleno ? await fondoDifuso(preparada.imagen,encuadre.extension)
    : await extenderBordes(preparada.imagen,encuadre.extension)
  await deps.progreso?.('director', 'Comprobando la iluminación y el detalle de la fotografía.')
  const correccion=equipo.director.activo
    ? await corregirIluminacion(referencia,medida,rect,cabeza,encuadre.extension) : null
  const exigencia=10+equipo.curador.dial*.5
  const iluminada=correccion?.imagen ?? referencia
  const enfoque=equipo.curador.activo ? await corregirNitidez(iluminada,correccion?.medida??medida,
    sujeto,rect,cabeza,encuadre.extension,exigencia) : null
  if (correccion) {
    if (enfoque) {
      correccion.medida=enfoque.medida
      correccion.iluminacion.despues=Math.round(enfoque.medida.brillo*100/255)
    }
    encuadre.iluminacion=correccion.iluminacion
  }
  if (enfoque) encuadre.nitidez=enfoque.nitidez
  const resultado = await imprimirMemopet(r,enfoque?.imagen ?? iluminada,encuadre)
  if (resultado.motivo) return {estado:'BLOQUEADO',motivo:resultado.motivo}
  const {pdf,ppp,size} = resultado
  await deps.progreso?.('revisor', 'Evaluando la resolución y el margen de corte de la prueba.')
  const informe = []
  function evaluar(clave, texto, alerta = false) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave,activo,texto,indicacion:activo ? instrucciones : '',
      revisar:!activo || !!instrucciones || alerta})
  }
  const nitidez = enfoque ? (enfoque.revisar ? 'El detalle sigue por debajo del mínimo. Comprueba el original.' : null)
    : !medida ? 'No hay suficiente área visible para comprobar la nitidez.'
    : medida.detalle<exigencia ? (cabeza ? 'Poco detalle en el rostro. Revisa el enfoque.' : 'La foto visible tiene poco detalle.')
    : !sujeto ? 'No se localizó la mascota. Comprueba la nitidez del rostro.'
    : sujeto.detalle<exigencia ? 'Poco detalle en la mascota. Comprueba la nitidez.' : null
  const detalle = nitidez || (cabeza ? 'Buen detalle en el rostro y la silueta.' : 'Buen detalle en la silueta.')
  evaluar('curador',(enfoque?'Mejoré la nitidez de la copia de impresión. ':'')+detalle,!!nitidez)
  const luz = informeIluminacion(medida,cabeza,correccion)
  evaluar('director',luz.texto,luz.revisar)
  const recuperada=rescate && modo==='recorte' && cabeza && !cabeza.tocaBorde && cabezaEnMarco(rect,cabeza)
  let aviso = revisarEncuadre(recuperada?'rostro':modo,rect,cabeza)
  let accion = ''
  if (verificada) {
    accion = verificada.perfil ? 'Ajusté el perfil a partir del ojo visible y el hocico. ' :
      'Separé la cabeza del resto de la silueta y ajusté el encuadre. '
    aviso = revisarEncuadre('rostro',rect,verificada)
  } else if (rescate && cabeza) {
    // No confundir el contorno de todo el animal o del collage con la
    // posición de los ojos. Revisar siempre un margen que no se pudo validar.
    const visibles = cabeza.rasgos.every(([x,y])=>[-1.5,1.5].every(dx=>[-1.5,1.5].every(dy=>
      dentroDeAbertura(rect.x+x*rect.ancho+dx,rect.y+y*rect.alto+dy))))
    if (!visibles) aviso='Verifica los ojos y el hocico. Algún rasgo queda cerca del corte.'
    else {
      accion='Centré los ojos y el hocico dentro de la guía. '
      if (cabeza.tocaBorde) aviso='La silueta toca el borde de la foto original. Confirma las puntas de las orejas.'
      else if (modo==='recorte' && !recuperada) aviso='Comprueba el contorno de las orejas. No pude confirmar todo el margen de corte.'
    }
  } else if (rescate) {
    accion=centro===undefined ? 'Reencuadré la parte superior de la silueta. ' : 'Aislé el retrato central. '
    aviso='Confirma la cara y las orejas. No pude localizar ambos ojos con certeza.'
  }
  const conforme = modo==='entera' ? 'La mascota completa queda dentro del corazón con 1,5 mm de margen.'
    : 'La cabeza queda dentro del corazón con 1,5 mm de margen.'
  evaluar('maquetador',accion+(aviso || conforme),!!aviso)
  evaluar('redactor','Nombre y teléfono de la ficha fuera del área de corte.')
  const resolucion = ppp+' ppp efectivos · mínimo '+minimo+' ppp.'
  const ajuste = optimizar && encuadre!==propuesta ? ' Se redujo la ampliación para conservar el detalle.' : ''
  evaluar('revisor',resolucion+ajuste+(ppp<minimo ? ' Reduce la ampliación o pide una foto de mayor resolución.' : '')+
    (size<10 ? ' Comprueba el tamaño del texto.' : ''),ppp<minimo || size<10)
  const hojas = Math.ceil(r.cantidad/8)
  const copias = r.cantidad === 1 ? '1 copia' : r.cantidad+' copias'
  evaluar('preprensa',copias+' en '+(hojas === 1 ? '1 hoja' : hojas+' hojas')+' A4. Corte con 2 mm de apoyo alrededor de la abertura de 70,49 × 57,31 mm. Imprime al 100 %.')
  const revision = humana || informe.some(a => a.revisar)
  const original=encuadre.extension ? await sharp(referencia).resize(1152,1152,{fit:'inside',withoutEnlargement:true})
    .jpeg({quality:91}).toBuffer() : preparada.original
  return {estado:revision ? 'REVISION' : 'APROBADO',informe,pdf,original,encuadre}
}
