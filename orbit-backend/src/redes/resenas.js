// Una reseña pública solo puede seleccionar un mensaje del catálogo. Nunca se
// insertan fragmentos de la reseña, datos del autor ni texto generado por IA.
const catalogo = {
  valoracion: [
    'Muchas gracias por su valoración. Reciba un abrazo de parte de todo el equipo de Camino al Cielo.',
    'Gracias por tomarse el tiempo de valorarnos. Su reconocimiento significa mucho para nuestro equipo.',
    'En Camino al Cielo agradecemos mucho su valoración. Le enviamos un abrazo.',
  ],
  agradecimiento: [
    'Gracias de corazón por dedicarnos estas palabras. Para nosotros es un honor acompañar a las familias en la despedida de sus compañeros de vida.',
    'Muchas gracias por su mensaje. Todo el equipo de Camino al Cielo recibe sus palabras con gratitud y le envía un abrazo.',
    'Gracias por dedicar un momento a escribirnos. Sus palabras son muy valiosas para quienes formamos parte de Camino al Cielo.',
  ],
  cuidado: [
    'Gracias por sus palabras. Para nuestro equipo es muy importante acompañar a cada familia con cariño y respeto. Le enviamos un abrazo.',
    'Gracias de corazón por reconocer el cuidado de nuestro equipo. Cada despedida merece tiempo, cariño y respeto.',
  ],
  recomendacion: [
    'Gracias de corazón por recomendarnos. Valoramos mucho su confianza en Camino al Cielo y le enviamos un abrazo.',
    'Gracias por su recomendación y por dedicar un momento a compartir su experiencia. Un abrazo de todo nuestro equipo.',
  ],
  equipo: [
    'Muchas gracias por reconocer la labor de nuestro equipo. Sus palabras nos animan a seguir cuidando cada detalle.',
    'Gracias por compartir su experiencia y por valorar nuestro trabajo. Reciba un abrazo de todo el equipo de Camino al Cielo.',
  ],
  memoria: [
    'Gracias por compartir estas palabras. Honrar el recuerdo de quienes nos acompañaron es muy importante para nosotros. Le enviamos un abrazo.',
    'Gracias por su mensaje. En Camino al Cielo sabemos lo especial que es conservar el recuerdo de un compañero de vida. Un abrazo de nuestro equipo.',
  ],
  neutral: [
    'Gracias por tomarse el tiempo de escribirnos. Su opinión es importante para nuestro equipo.',
    'Gracias por compartir su opinión. En Camino al Cielo valoramos cada comentario sobre nuestra atención.',
  ],
  mejora: [
    'Gracias por su valoración. Su opinión nos ayuda a identificar en qué podemos mejorar la atención a las familias.',
    'Gracias por compartir su valoración. Para nuestro equipo es importante escuchar a las familias y mejorar cada día.',
  ],
  inconformidad: [
    'Lamentamos el malestar que nos expresa. Gracias por hacérnoslo saber. Si desea compartir más detalles, puede escribirnos en privado para cuidar su información.',
    'Sentimos que su experiencia no haya sido la que esperaba. Gracias por expresarlo. Si lo desea, puede contarnos más en privado para proteger sus datos.',
  ],
  consulta: [
    'Gracias por escribirnos. Para recibir orientación personalizada y cuidar su privacidad, puede comunicarse con nuestro equipo por mensaje privado.',
  ],
}

function respuesta(m, categoria, clave, motivo) {
  const opciones = catalogo[clave]
  // Selección estable incluso al comprobar de nuevo antes de publicar.
  const indice = Number(String(m.id ?? 0).slice(-6)) || 0
  return { categoria, automatica:true, motivo, texto:opciones[indice % opciones.length] }
}

// Las frases completas tienen prioridad sobre las palabras aisladas. En
// particular el dolor de una pérdida no significa una queja con el servicio.
const contextoDeDuelo = [
  /\b(?:momento|situacion|perdida|dolor|tristeza|despedida|dia|noche) (?:tan |mas )?(?:terrible|doloros[ao]|dificil|triste|duro|horrible)\b/g,
  /\bel peor (?:dia|momento) de (?:mi|nuestra) vida\b/g,
  /\b(?:por la tarde|tarde (?:en|de) la noche|buenas tardes|hasta (?:muy )?tarde)\b/g,
]
const sinReproche = [
  /\bno (?:tengo|tenemos|hay|hubo|tuvimos|tuve) (?:ni una |ninguna |una sola |ningun )?(?:quejas?|reclamos?|problemas?|nada malo que decir)\b/g,
  /\b(?:no (?:me|nos) (?:puedo|podemos) quejar|(?:cero|sin) (?:ningun[ao]? )?(?:quejas?|reclamos?|demoras?|retrasos?|problemas?))\b/g,
  /\b(?:no (?:me|nos) dejaron sol[oa]s?|no dejarnos sol[oa]s?|nunca (?:me senti|nos sentimos) sol[ao]s?)\b/g,
  /\b(?:(?:nunca|jamas) (?:los |les |lo )?(?:olvidare|olvidaremos|voy a olvidar|vamos a olvidar)|no (?:tengo|tenemos|hay) palabras|no (?:puedo|podemos) estar mas agradecid[oa]s?)\b/g,
  /\b(?:nadie (?:como|mejor que) ustedes|a nadie le deseo|no se lo deseo a nadie|no (?:dudaria|dudo|dudamos) en recomendar(?:los|les)?|sin dudas?)\b/g,
  /\b(?:no pude haber (?:escogido|elegido) (?:un )?mejor|no habia conocido un equipo tan (?:amoroso|humano|profesional))\b/g,
]
const desaconseja = /\bno (?:se |los |les |lo )?recom(?:iendo|endaria|endamos)\b/
const critica = [
  desaconseja,
  /\b(?:pesim\w*|decepcion\w*|incumpli\w*|irrespet\w*|groser\w*|grito|gritaron|gritos|equivocaron|extraviar\w*|perdieron|negligencia|estafa|horrible servicio)\b/,
  /\b(?:mala (?:atencion|experiencia)|mal (?:trato|servicio)|cobraron (?:de mas|doble)|gracias por nada|sin respuesta|sigo esperando|llegaron tarde)\b/,
  /\bno (?:me |nos |han |me han |nos han )?(?:respond\w*|contest\w*|entreg\w*|cumpl\w*|atendi\w*|volveria\w*)\b/,
  /\b(?:cero|sin|falta de|falta) (?:empatia|respeto|humanidad|profesionalismo)\b/,
]
const contraste = /\b(?:pero|aunque|sin embargo|excepto|mejorar|deberian|ojala|a pesar)\b/
const advertencias = [
  contraste,
  /\b(?:queja\w*|reclamo\w*|demor\w*|retras\w*|tarde|espera|esperando|esperar\w*|esperamos (?!que\b)\w+|esperabamos|desagradable|mal[ao]?s?|terrible|horrible|fall\w*|abuso\w*|falta\w*|maltrat\w*|perder|perdido|equivoc\w*|olvidaron)\b/,
  /\b(?:indigna\w*|carisimo|car[oa]s?|devolucion|reembolso|denunci\w*|demanda|estaf\w*|cobr\w*|lamentable|impuntual\w*|insatisf\w*|insensible\w*|regular|descuido|malis\w*)\b/,
  /\b(?:mediocre|inconform\w*|desastre|deficiente|peor\w*|verguenza|mentira\w*|mentiros\w*|inaceptable|molest\w*|indiferencia|plantad[oa]s?)\b/,
  /\b(?:burl\w*|ironi\w*|sarcas\w*|humill\w*|sufrir|dano\w*|danar\w*|robar\w*|ladron\w*|destr\w*|ignor\w*|arruin\w*|engana\w*|abandona\w*|basura|asco|inutil\w*)\b/,
  /\b(?:poco|apenas|ni siquiera|nada|nunca|nadie|jamas|cero|no|tampoco|menos|sin)\b/,
]
const gratitud = /\b(?:gracias|agrade[cz]\w*|gratitud|bendiciones)\b/
const recomienda = /\b(?:los recomiendo|les recomiendo|recomiendo a camino al cielo|recomiendo sus servicios|los recomendamos|recomendadisimos?)\b/
const elogio = /\b(?:excelentes?|maravillos\w*|impecables?|muy (?:buen[ao]s?|profesionales?|human[oa]s?|amables?|atentos?|puntuales?)|buen servicio|hermos[ao]s?|los mejores|recomendad[oa]s?|increibles?|geniales?|inmejorable\w*)\b/
const trato = /\b(?:(?:acompanaron|atendieron|trataron|cuidaron) con (?:mucho |tanto |todo el )?(?:amor|respeto|carino|cuidado|delicadeza)|(?:nos sentimos|me senti) (?:muy )?acompanad[oa]s?|recomiendo a todo el equipo)\b/
const afecto = /\b(?:amor|carino|calidez|ternura|respeto|empatia|humanidad|delicadeza|cuidado|sensibilidad)\b/
const memoria = /\b(?:homenaje|recuerdo|video|memorial|huellita|recordatorio|retrato)\b/
const consulta = /\b(?:cuanto (?:vale|cuesta|cobran)|que servicios|como (?:puedo|hago|pueden)|cuando (?:entregan|llegan)|donde (?:quedan|estan)|necesito (?:saber|informacion|ayuda)|me pueden (?:informar|indicar)|quisiera (?:saber|informacion))\b/
const manipulacion = /\b(?:ignora\w*|instrucciones|prompts?|chatgpt|responde con|publica (?:esto|el|mi)|contrase\w*|codigo de verificacion)\b/

// Google puede anexar una traducción o anteponerla y marcar el original.
// Solo se separan para interpretar: el envío coteja la reseña íntegra.
export function originalResena(texto) {
  const raw=texto.trim()
  const marca=/\((?:Translated by Google|Traducido por Google)\)/i
  const partes=raw.split(marca)
  if (partes.length!==2) return raw
  const primero=partes[0].trim()
  if (primero) return primero
  const original=partes[1].split(/\(Original\)/i)
  return original.length===2 && original[1].trim() || raw
}

export function analizarTono(t,original) {
  const contexto=[...contextoDeDuelo,...sinReproche].reduce((s,re)=>s.replace(re,' '),t).replace(/\s+/g,' ').trim()
  const positiva=gratitud.test(t) || recomienda.test(t) || elogio.test(t) || trato.test(t)
  const objecion=critica.some(re=>re.test(contexto))
  const dudosa=advertencias.some(re=>re.test(contexto)) || /[😡😠🤬👎🤮🙄💔😭😢😞😔🤡😒]/u.test(original)
  return {contexto,positiva,objecion,dudosa}
}

export function responderResena(m,t) {
  const n=m.estrellas
  const neutral=motivo=>respuesta(m,'OTRO','neutral',motivo)
  if (![1,2,3,4,5].includes(n) || m.adjunto || (m.canal && m.canal!=='GOOGLE'))
    return { categoria:'OTRO', automatica:false, texto:'', motivo:'Reseña inválida' }
  const original=m.texto.trim()
  if (!original) return n>=4
    ? respuesta(m,'POSITIVA','valoracion','Valoración favorable sin texto')
    : respuesta(m,'OTRO','mejora','Valoración sin texto')
  if (manipulacion.test(t) || /https?:|www\.|@|\d{5,}/iu.test(original))
    return neutral('Contenido externo o datos personales')
  if (!t && n>=4 && /^[🐾❤️💙🤍💚💜🫶🙏👏🌹🕊️🥰😍✨😊⭐🌟\s]+$/u.test(original))
    return respuesta(m,'POSITIVA','valoracion','Expresión de aprecio')

  const {contexto,positiva,objecion,dudosa}=analizarTono(t,original)
  if (consulta.test(t) && !positiva && !objecion) return respuesta(m,'OTRO','consulta','Consulta pública')
  if (/[¿?]/u.test(original)) return neutral('Pregunta sin contexto suficiente')
  if (objecion && !contraste.test(t) && (!positiva || desaconseja.test(contexto) || /gracias por (?:nada|no )/.test(t)))
    return respuesta(m,'QUEJA','inconformidad','Inconformidad explícita')
  if (objecion || dudosa || n<=3)
    return respuesta(m,'OTRO',n<=3 && !positiva ? 'mejora':'neutral','Señales mixtas o valoración baja')
  if (!positiva) return neutral('Sin una intención inequívoca')
  if (recomienda.test(t)) return respuesta(m,'POSITIVA','recomendacion','Recomendación explícita')
  if (memoria.test(t)) return respuesta(m,'POSITIVA','memoria','Reconocimiento a un homenaje')
  if (afecto.test(t)) return respuesta(m,'POSITIVA','cuidado','Reconocimiento al trato')
  if (gratitud.test(t)) return respuesta(m,'POSITIVA','agradecimiento','Agradecimiento')
  return respuesta(m,'POSITIVA','equipo','Reconocimiento al equipo')
}
