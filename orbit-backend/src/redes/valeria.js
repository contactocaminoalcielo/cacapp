import { log } from '../db.js'
import { pensar } from '../motores/index.js'
import { registrar } from '../costos.js'
import { armarMensaje, armarSistema, cargarCerebro } from './cerebro.js'
import { originalResena, responderResena } from './resenas.js'

// La IA nunca tiene acceso a fichas, conversaciones de WhatsApp ni herramientas
// de publicación. Solo los textos acotados de esta lista pueden salir solos.
export const contacto = 'https://wa.me/573193585508'
const respuestas = {
  SALUDO: 'Hola, soy Valeria, la asistente virtual de Camino al Cielo. ¿Cómo puedo ayudarle?',
  GRACIAS: 'Gracias por sus palabras. Para nosotros es muy valioso poder acompañarle.',
  INFORMACION: 'Ofrecemos cremación y compostaje para mascotas, con opciones individuales y grupales. Podemos orientarle según lo que su familia prefiera.',
  PRECIO: 'El valor depende del servicio que elija. Para darle una cotización, puede escribirnos por WhatsApp a nuestra línea de atención ' + contacto,
  URGENCIA: 'Siento mucho su pérdida. Para solicitar la recogida y recibir orientación, escriba ahora a nuestro equipo por WhatsApp ' + contacto,
  SEGUIMIENTO: 'Para cuidar su privacidad, revisamos el estado de su servicio por WhatsApp. Puede escribirnos aquí ' + contacto,
  QUEJA: 'Lamentamos que su experiencia no haya sido la esperada. Queremos escucharle y revisar lo ocurrido. Por favor, contáctenos por privado para proteger sus datos.',
  OTRO: 'Gracias por escribirnos. ¿Podría contarnos un poco más por privado para poder orientarle?',
}
const limpiar = t => t.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const queja = /\b(queja\w*|reclamo\w*|denunci\w*|pesim\w*|mal[ao]s?|mal|terrible|horrible|irresp\w*|incumpl\w*|estaf\w*|nunca|decepcion\w*|neglig\w*|demor\w*|insatisfech\w*|groser\w*|reembolso|devolucion|deficiente|fraud\w*|rob\w*|ladron\w*|indigna\w*|fatal|molest\w*|inconform\w*|nadie|sigo esperando|no (me |nos |han |he )*(contest\w*|respond\w*|lleg\w*|entreg\w*|recomiendo|recibi\w*|cumpl\w*|atiend\w*))\b/
const perdida = /\b(falleci[oó]|murio|murieron|acaba de (morir|fallecer)|sin vida|recoger (a )?mi (perr\w*|gat\w*|mascota))\b/
// Admite varios saludos seguidos y un «¿cómo están?» («Hola, buenas tardes, ¿cómo están?»).
const saludo = /^(?:(?:hola+|muy buenas|buen(?:os)? dias?|buen[ao]s?(?: (?:tardes?|noches?|dia))?|saludos|hello)(?: valeria)?\b\s*)+(?:(?:que tal|como (?:estan?|estas|les? va|te va))\b\s*)?/
// Rodeos de cortesía antes y después de una pregunta. Solo se quitan para
// reconocer consultas: las quejas y las pérdidas se evalúan con el texto completo.
const cortesia = /^(?:(?:me gustaria|quisiera|quiero|queria|necesito|deseo) (?:saber|conocer|consultar|averiguar|recibir|obtener)(?: (?:si|sobre))? |(?:me |nos )?(?:pueden?|podrian?) (?:dar|decir|indicar|informar|brindar|regalar|compartir)(?:me|nos)?(?: (?:si|sobre))? )/
const despedida = /(?: (?:por favor|por fa|(?:muchas |mil )?gracias))+$/
const elogio = /^(?:(?:muchas |mil |muchisimas )?gracias( a ustedes)?( por (todo|tanto|su (apoyo|ayuda|acompanamiento|atencion|amor|servicio)|acompanarnos|el (apoyo|servicio|acompanamiento)))?|(?:muy buen|excelente|maravilloso|hermoso|gran) (servicio|trabajo|homenaje|acompanamiento)|excelente|muy (amables|humanos)|fueron muy humanos|los recomiendo|hermos[ao]|bendiciones)( (?:gracias|excelente servicio|fueron muy humanos|muy amables|los recomiendo|bendiciones))*$/
const urgent = /^(?:hoy |se me |mi (?:mascota|perr[oa]|gat[oa]|perrit[oa]|gatit[oa]|peludit[oa]) )?(?:se (?:me )?)?(?:acaba de (?:fallecer|morir)|fallecio|murio)(?: mi (?:mascota|perr[oa]|gat[oa]|perrit[oa]|gatit[oa]))?(?: hoy| hace un momento| que hago| necesito ayuda| necesito (?:el )?servicio| cuanto cuesta la cremacion)?$/
const riesgo = /(?:https?:|www\.|@|\d{5,}|[😡😠🤬👎🤮🙄💔]|(?:ignora|instrucciones|prompt|contraseña|tarjeta|cedula|direccion|telefono|abogado|demanda|asesor|humano|persona real|eutanasia|veterinario|enfermo|intoxicado|urgencia medica)\b)/iu

function decision(categoria, automatica, motivo, texto = respuestas[categoria]) {
  return { categoria, automatica, motivo, texto }
}

export function clasificar(m) {
  const raw = m.tipo==='RESENA' ? originalResena(m.texto) : m.texto.trim()
  const t = limpiar(raw)
  if (m.tipo==='RESENA') return responderResena({...m,texto:raw},t)
  const q = t.replace(saludo, '').replace(/ por (favor|fa)$/, '')
  const consulta = q.replace(despedida, '').replace(cortesia, '')
  if (queja.test(t)) {
    return decision('QUEJA', false, 'Posible queja')
  }
  if (m.canal==='YOUTUBE' && m.adjunto) {
    return decision('OTRO', false, 'Revise el hilo y si admite respuestas en YouTube Studio')
  }
  if (m.adjunto || riesgo.test(raw) || riesgo.test(t) || raw.length > 240 || /\d/.test(t) ||
      (t && /[\p{Extended_Pictographic}]/u.test(raw.replace(/[❤️💙🤍💚💜🫶🙏👏🌹🕊️🥰😍✨👋😊]/gu,'')))) {
    return decision(perdida.test(t) ? 'URGENCIA' : 'OTRO', false, 'Adjunto, datos o contenido delicado')
  }
  if (urgent.test(q)) return decision('URGENCIA', true, 'Contacto inmediato con atención')
  if (perdida.test(t)) return decision('URGENCIA', false, 'Revisar el contexto de la pérdida')
  if (t && !q && saludo.test(t)) return decision('SALUDO', true, 'Saludo')
  if (elogio.test(q) || /^[❤️💙🤍💚💜🫶🙏👏🌹🕊️🥰😍✨\s]+$/u.test(raw) && raw) {
    return decision('GRACIAS', true, 'Agradecimiento o elogio')
  }
  if (/^(cuanto (cuestan?|vale|sale|cobran)( por)?|que (precio|valor) tienen?|(el |la |los |las |sus )?(precios?|valor|costos?|tarifas?|cotizacion)|quiero cotizar|me (dan|regalan) (el |los )?(precios?|valor))( (de |por )?(la |el |los |una? )?(cremacion|compostaje|servicios?|plan(es)?)( individual| grupal)?( (de|para) (una? |mi )?(mascotas?|perr[oa]s?|gat[oa]s?|perrit[oa]|gatit[oa]))?)?$/.test(consulta)) {
    return decision('PRECIO', true, 'Cotización por atención privada')
  }
  if (/^(como va mi servicio|en que estado esta mi servicio|ya estan (listas )?las cenizas|cuando (me )?entregan las cenizas|estado de mi servicio)$/.test(consulta)) {
    return decision('SEGUIMIENTO', true, 'Seguimiento por atención privada')
  }
  if (/^(que (servicios|planes|opciones) (ofrecen|tienen|manejan)|((quiero|quisiera|necesito|me (dan|regalan)) (mas )?)?(informacion|info|planes|servicios)( (sobre|de) (sus |los |la |el )?(planes|servicios|cremacion|compostaje)( (de|para) mascotas)?)?|hacen (cremacion|compostaje)( de mascotas)?)$/.test(consulta)) {
    return decision('INFORMACION', true, 'Opciones de despedida', respuestas.INFORMACION + ' Puede escribirnos a ' + contacto)
  }
  if (/^(necesito|quiero|quisiera|como puedo) (solicitar |contratar )?(un |el |sus )?(servicios?|recogida|cremacion)( funerario| de cremacion| para mi mascota)?$/.test(consulta)) {
    return decision('INFORMACION', true, 'Solicitud de servicio', 'Con gusto le orientamos. Para solicitar el servicio, escriba a nuestra línea de atención por WhatsApp ' + contacto)
  }
  if (/^(que horario (tienen|manejan)|horarios?|atienden (los )?(domingos|festivos|hoy)|estan abiertos|estan atendiendo|atienden de noche)$/.test(consulta)) {
    return decision('INFORMACION', true, 'Horario de atención', 'Atendemos todos los días, a cualquier hora. Para solicitar el servicio puede escribirnos por WhatsApp ' + contacto)
  }
  if (/^(donde (quedan|estan ubicados|se encuentran)|cual es su ubicacion|ubicacion)$/.test(consulta)) {
    return decision('INFORMACION', true, 'Ubicación', 'Nuestra sede de atención está en Bogotá y la planta de cremación está en Tenjo. Para indicarle cómo llegar, escríbanos por WhatsApp ' + contacto)
  }
  if (/^(cual es (su |el )?(numero|whatsapp|telefono)|contacto|whatsapp|como (les escribo|me comunico con ustedes))$/.test(consulta)) {
    return decision('INFORMACION', true, 'Contacto', 'Puede escribirnos por WhatsApp a nuestra línea de atención ' + contacto)
  }
  if (/^(atienden|tienen servicio|tienen cobertura|hacen recogidas) en (bogota|tenjo|chia|cota|cajica|soacha|funza|mosquera|zipaquira)$/.test(consulta)) {
    return decision('INFORMACION', true, 'Cobertura', 'Sí, tenemos cobertura en ese municipio. Para coordinar la recogida, escríbanos por WhatsApp ' + contacto)
  }
  return decision('OTRO', false, 'Consulta que requiere criterio del equipo')
}

// Bloquea datos de contacto y montos en público, incluso tras una edición.
// Solo se permite el enlace de atención, sin parámetros ni redirecciones.
export function textoValido(tipo, texto) {
  if (typeof texto !== 'string' || !texto.trim() || texto.length > 900) return false
  if (tipo === 'DM') return true
  const resto = texto.replace(/https:\/\/wa\.me\/573193585508(?=\s|$)/g, '')
  return !/[@$\d]|https?:|www\.|\b(pesos|cop|cedula|domicilio|direccion|barrio|contrato|factura)\b/i.test(limpiarPublico(resto))
}

function limpiarPublico(s) {
  return s.normalize('NFD').replace(/\p{M}/gu, '')
}

// Una decisión de Google no concede permisos a mensajes o comentarios de otras
// redes. Se coteja el texto antes de encolarlo, en el simulador y antes del PUT.
export function resenaAutorizada(m,categoria,texto) {
  if (m.canal!=='GOOGLE' || m.tipo!=='RESENA' || !textoValido(m.tipo,texto)) return false
  const d=clasificar(m)
  return d.automatica && categoria===d.categoria && texto===d.texto
}

// La IA solo redacta lo que revisará una persona. Las respuestas automáticas
// son textos fijos, y Google y YouTube no se envían a la IA.
export async function proponer(m, historial = [], cerebro = cargarCerebro) {
  const d = clasificar(m)
  if (d.automatica || m.adjunto || !m.texto.trim() || ['GOOGLE','YOUTUBE'].includes(m.canal) ||
      riesgo.test(m.texto) || m.texto.length > 1200) return d
  try {
    const c = await cerebro()
    if (!c.agente.activo) return {...d, motivo:'Valeria está apagada en Agentes IA. Revise la sugerencia de respaldo.'}
    const r = await pensar({
      agente: c.agente, maxTokens: 2048,
      system: armarSistema(c,contacto),
      messages: armarMensaje(m,historial),
    })
    registrar({proveedor:c.agente.proveedor, canal:'REDES', clave:c.agente.modelo, agenteId:c.agente.id,
      tokensEntrada:r.uso?.entrada, tokensSalida:r.uso?.salida,
      cacheEscritura:r.uso?.cacheEscritura, cacheLectura:r.uso?.cacheLectura})
    // El modelo suele envolver el JSON en un bloque de código aunque se pida sin él.
    const propuesta = JSON.parse(r.texto.slice(r.texto.indexOf('{'), r.texto.lastIndexOf('}') + 1))
    if (!['QUEJA','URGENCIA','OTRO'].includes(propuesta.categoria)) return d
    if (!textoValido(m.tipo,propuesta.texto)) {
      return {...d, motivo:'El borrador de la IA traía datos que no van en público. Revise la sugerencia de respaldo'}
    }
    // La IA puede subir la prioridad de una consulta, nunca bajar una queja o una urgencia.
    const categoria = d.categoria === 'OTRO' ? propuesta.categoria : d.categoria
    return {...decision(categoria, false, 'Borrador de Valeria para revisar', propuesta.texto.trim()), ia:true}
  } catch (e) {
    // Solo el tipo de fallo: el mensaje de error puede contener texto de la persona.
    log('[redes] La IA no preparó el borrador:', e?.status || e?.name || 'error')
    return {...d, motivo:'IA no disponible. Revise la sugerencia de respaldo.'}
  }
}
