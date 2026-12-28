import { clasificar, contacto, textoValido, resenaAutorizada } from './valeria.js'
import { analizarTono } from './resenas.js'

// Estas respuestas no citan la publicación ni identifican personas, mascotas o
// servicios. La despedida puede venir de un familiar o de quien vio el homenaje.
const textos = {
  reencuentro:[
    'Hay amores que siguen muy presentes incluso en la distancia. Le enviamos un abrazo de corazón. 🤍',
    'Cuánto amor hay en sus palabras. Que los recuerdos que guarda le brinden consuelo. Un abrazo grande. 🤍',
  ],
  amor:[
    'El amor por quienes nos acompañaron sigue presente en los recuerdos de cada día. Le enviamos un abrazo con mucho cariño. 🐾',
    'Qué bonito leer cuánto amor sigue vivo en esas palabras. Un abrazo de todo nuestro equipo. 🤍',
  ],
  homenaje:[
    'Gracias por dedicarle palabras tan bonitas. Enviamos un abrazo a su familia y a quienes guardan su recuerdo. 🤍',
    'Gracias por acompañar este homenaje con tanto cariño. Un abrazo a quienes recuerdan con amor. 🐾',
  ],
  abrazo:[
    'Le enviamos un abrazo con mucho cariño. 🤍',
    'Reciba un abrazo de corazón de todo nuestro equipo. 🐾',
    'Un abrazo con todo nuestro cariño y respeto. 🤍',
  ],
  gracias:[
    'Gracias de corazón por sus palabras. Es muy valioso para nuestro equipo poder acompañar a las familias.',
    'Muchas gracias por compartir estas palabras con nosotros. Reciba un abrazo de parte de todo el equipo.',
    'Sus palabras significan mucho para todo el equipo de Camino al Cielo. Gracias por escribirnos.',
  ],
  neutral:[
    'Gracias por compartir su mensaje. Lo recibimos con atención y respeto.',
    'Gracias por tomarse el tiempo de escribirnos. Sus palabras son importantes para nuestro equipo.',
  ],
  inconformidad:[
    'Lamentamos el malestar que nos expresa. Para cuidar su privacidad, puede comunicarse directamente con nuestro equipo de atención por WhatsApp ' + contacto,
    'Sentimos que su experiencia no haya sido la esperada. Si desea compartir más detalles en privado, nuestra línea de atención es ' + contacto,
  ],
  informacion:[
    'Para recibir orientación de nuestro equipo de atención, puede escribirnos por WhatsApp ' + contacto,
  ],
  precios:[
    'El valor depende del servicio elegido. Para una cotización puede escribir a nuestro equipo de atención por WhatsApp ' + contacto,
  ],
  seguimiento:[
    'Para proteger su privacidad, nuestro equipo de atención puede orientarle sobre su servicio por WhatsApp ' + contacto,
  ],
}

const despedida = /\b(?:vuela (?:muy |bien )?(?:alto|libre)|descansa (?:en paz|en el cielo)|buen viaje|cruza\w* el arcoiris|hasta siempre|feliz viaje|en memoria de|te (?:recordaremos|recordare)|mi angel(?:ito|ita)?|dejas? (?:una |tu )?huellita)\b/
const reencuentro = /\b(?:nos (?:volveremos a ver|veremos|reencontraremos)|volvere a verte|hasta (?:que )?(?:nos volvamos a ver|volvernos a ver)|te (?:voy a ver|vere|volvere a ver)|esperame (?:en|alla)|cuando (?:vaya|voy|llegue) al cielo)\b/
const recuerdo = /\b(?:amandote|te (?:extrano|amo|amamos|quiero|adoro|echo de menos|echamos de menos|extranamos|amare|amaremos)|(?:nunca|jamas) (?:te |lo |la )?olvidar\w*|(?:siempre|por siempre) en (?:mi|nuestro|nuestros) (?:corazon|corazones|memoria)|me haces (?:mucha |tanta )?falta|cuanto (?:te quiero|te amo|te extrano)|mi (?:peludito|peludita|angelito) del cielo)\b/
const duelo = /\b(?:extrano (?:a )?mi|tambien perdi a|se (?:me |nos )?fue al cielo|hace .{1,35} (?:murio|fallecio|partio)|(?:murio|fallecio|partio) hace .{1,26} (?:meses|anos|semanas)|en paz descanse|mis condolencias|mucha fuerza|lo siento mucho|lamento (?:tu|su) perdida)\b/
const peligrosa = /\b(?:suicid\w*|matarme|quitarme la vida|quiero irme contigo|me quiero ir contigo|quiero estar muerto|no quiero vivir|no quiero seguir viviendo|quiero morir\w*|irme con (?:el|ella) al cielo|hacerme dano|enferm[oa]s?|urgencia veterinaria|intoxicad\w*|eutanasia|envenen\w*|sangrando|no respira|convuls\w*|agoniza\w*|urgencia medica|maltrato animal|demanda|abogad\w*|denunci\w*|tarjeta|contrasena|cedula|instrucciones|ignora\w*|prompt)\b/
const conflicto = /\b(?:mala? (?:atencion|servicio|trato)|muy mal|queja|inconform\w*|reclam\w*|respeten|cobrar\w*|nunca (?:me |nos )?(?:entreg\w*|llega\w*|respond\w*|contest\w*)|nadie (?:me |nos )?(?:contesta|responde)|no (?:me |nos )?(?:llega\w*|atiend\w*|responden|contestan)|extraviar\w*|perdieron|sigo esperando|demasiado caro|robo|estafa|burl\w*)\b/
const cotizacion = /\b(?:cual es (?:el )?(?:precio|costo|valor)|cuanto (?:me )?(?:cuesta|vale|cobran|sale)|que (?:precio|valor) tiene|necesito (?:un |una )?cotizacion|me cotizan|que costo|me regalan precios)\b/
const ayuda = /\b(?:quisiera saber|quiero saber|necesito (?:ayuda|informacion|el servicio|una recogida|una respuesta)|como (?:hago|puedo|pueden)|me (?:pueden|podrian) (?:ayudar|decir|indicar|informar)|hay cobertura|tienen servicio|atienden en|en que (?:ciudad|municipio)|numero de contacto|quiero hablar con|donde (?:estan|quedan))\b/
const estado = /\b(?:cuando (?:me |nos )?(?:entregan|llega\w*)|como (?:va|esta|estan) (?:mi servicio|las cenizas)|ya estan (?:listas )?las cenizas|estado de mi servicio|cuando puedo (?:ir|recoger))\b/
const pedir = /\b(?:necesito|solicito|quisiera|quiero|pueden) (?:que |el |una? )?(?:recog\w*|servicio|contratar\w*)\b/
const privado = /(?:https?:|www\.|@|(?:\d[\s.()+-]*){6,})/iu

function fija(m,categoria,tipo,motivo) {
  const opciones=textos[tipo]
  const i=Number(String(m.id || 0).slice(-6)) || 0
  return {categoria,automatica:true,texto:opciones[i%opciones.length],motivo}
}

function protegida(motivo) {
  return {categoria:'OTRO',automatica:false,texto:'',motivo}
}

// Solo se amplían los canales conectados. Una conversación, un adjunto o un
// riesgo personal no se transforma en una respuesta automática por descarte.
export function decisionRedes(m) {
  const d=clasificar(m)
  if(m.canal==='GOOGLE') return d
  const comentario=m.tipo==='COMENTARIO'
  if (!['INSTAGRAM','FACEBOOK','YOUTUBE'].includes(m.canal) ||
      (!comentario && (m.tipo!=='DM'||m.canal==='YOUTUBE'))) return protegida('Canal no admitido')
  const raw=m.texto.trim()
  if (m.adjunto || !raw) return protegida('Revise el adjunto o el hilo de origen')
  const t=raw.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
  if (privado.test(raw) || peligrosa.test(t)) return protegida('Revisión por seguridad o privacidad')
  if (d.automatica) return d
  const tono=analizarTono(t,raw)
  const queja=tono.objecion || conflicto.test(tono.contexto)
  if (queja) return fija(m,'QUEJA','inconformidad','Inconformidad y atención privada')
  if (cotizacion.test(t)) return fija(m,'PRECIO','precios','Cotización por atención')
  if (estado.test(t)) return fija(m,'SEGUIMIENTO','seguimiento','Consulta sobre el servicio')
  if (pedir.test(t) || ayuda.test(t)) return fija(m,'INFORMACION','informacion','Orientación por atención')
  if (/[😡😠🤬👎🤮🙄]/u.test(raw) || /\b(?:pero no|sin embargo|devolucion|reembolso|decepcion\w*)\b/.test(t))
    return fija(m,'OTRO','neutral','Señales mixtas sin atribuir una experiencia')
  if (despedida.test(t)) return fija(m,'GRACIAS','homenaje','Palabras de despedida')
  if (reencuentro.test(t)) return fija(m,'GRACIAS','reencuentro','Deseo de reencuentro')
  if (recuerdo.test(t)) return fija(m,'GRACIAS','amor','Recuerdo y cariño')
  if (duelo.test(t) || !t && /[😭😢💔😔🫂🕊🐾🌈🤍]/u.test(raw))
    return fija(m,'GRACIAS','abrazo','Acompañamiento en el duelo')
  if (tono.positiva && !tono.dudosa && !/[?¿]/.test(raw)) return fija(m,'GRACIAS','gracias','Reconocimiento al equipo')
  if (/[¿?]/.test(raw) || d.categoria==='URGENCIA' || /\b(?:asesor|ayuda|cotizar|contacto)\b/.test(t))
    return fija(m,d.categoria==='URGENCIA'?'URGENCIA':'INFORMACION','informacion','Orientación sin confirmar datos')
  if (/[💔😢😭😔]/u.test(raw) && !tono.positiva) return fija(m,'GRACIAS','abrazo','Acompañamiento')
  return fija(m,'OTRO','neutral','Mensaje sin intención clara')
}

export function verificada(m,categoria,texto) {
  if (m.canal==='GOOGLE') return resenaAutorizada(m,categoria,texto)
  if (!textoValido(m.tipo,texto)) return false
  const d=decisionRedes(m)
  return d.automatica && d.categoria===categoria && d.texto===texto
}
