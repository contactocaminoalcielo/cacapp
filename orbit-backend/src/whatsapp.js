// Transporte operativo de WhatsApp. Durante la transición puede enviar por
// GoHighLevel/Zolutium o directamente por Meta Cloud API.
// Puerto de supabase/functions/send-whatsapp/index.ts para que el envío de
// reportes grupales y el registro de evidencia ocurran en UNA sola operación
// transaccional del backend (cierra la ventana de inconsistencia del flujo viejo).
//
// Requiere en /opt/orbit-backend/.env:
//   GHL_TOKEN=...           (el mismo de la Edge Function)
//   GHL_LOCATION_ID=...
import { LINEA_WA_ID } from './linea-wa.js'
import { pool } from './db.js'
import { enviarPlantilla as enviarPlantillaMeta } from './whatsapp-plantillas.js'
import { enviarSobre } from './whatsapp-cloud.js'

const GHL_BASE = 'https://services.leadconnectorhq.com'

// ── Tope del ENCABEZADO de una plantilla ────────────────────────────────────
// Meta corta el encabezado de texto en 60 caracteres YA RESUELTO y rechaza el
// envío con `(#132005) Translated text too long`. NO es el tope de 1024 del
// cuerpo, que es el que vigilaban las guardas del módulo de imágenes: por eso
// un mensaje podía pasar la revisión local y aun así ser rechazado.
//
// Aquí no se puede medir el encabezado completo —el texto fijo vive en Meta, no
// en Orbit—, así que se acota el PARÁMETRO y se reserva el resto para ese texto.
// 45 sale de los datos (14-sep-2026): de 1.325 clientes, el nombre más largo
// después del caso patológico mide 38, el p99 mide 34 y la mediana 16. Con 45
// no se recorta a nadie real y quedan 15 caracteres para la parte fija —
// `alerta_fin_de_contacto_individuales` usa 9 ("Buen dia ").
export const LIMITE_HEADER_META  = 60
export const MAX_PARAM_HEADER    = 45

/**
 * Acorta los parámetros del encabezado para que Meta no rechace el envío.
 * Corta en el último espacio para no partir una palabra por la mitad, y deja
 * `…` como señal de que se recortó. Devuelve también qué se tocó, para que
 * quien envía pueda dejarlo en el log: un recorte silencioso cambiaría lo que
 * ve el cliente sin que nadie se entere.
 */
export function recortarHeaderParams(params = []) {
  const recortados = []
  const out = (params || []).map(v => {
    const s = String(v ?? '')
    if (s.length <= MAX_PARAM_HEADER) return s
    const duro  = s.slice(0, MAX_PARAM_HEADER - 1)
    const corte = duro.lastIndexOf(' ')
    // Solo se respeta la palabra si el corte no deja un resto ridículo.
    const base  = corte > MAX_PARAM_HEADER * 0.6 ? duro.slice(0, corte) : duro
    const fin   = `${base.trimEnd()}…`
    recortados.push({ de: s.length, a: fin.length, valor: fin })
    return fin
  })
  return { params: out, recortados }
}

// Bloque que fija la línea emisora. Va DENTRO de `whatsapp` y lleva el phone_number_id
// de Meta — `fromNumber` en la raíz lo ignora GHL para números importados de Meta.
// Ver linea-wa.js para el porqué y la medición del daño.
// ⚠️ El bloque exige `type`: sin él GHL responde 422 con `message: []` (sin decir qué falta),
// y `fromNumberId` en la RAÍZ se acepta pero se ignora en silencio — probado 2026-08-06.
function lineaEmisora(numero, fromNumberId) {
  return fromNumberId ? { fromNumberId, toNumber: numero } : {}
}

function normalizarTelefono(tel) {
  const solo = (tel || '').replace(/\D/g, '')
  if (!solo) return null
  if (solo.startsWith('57') && solo.length >= 12) return `+${solo}`
  if (solo.length === 10) return `+57${solo}`
  if (solo.length >= 7)   return `+57${solo}`
  return null
}

/**
 * Interruptor de corte. GHL sigue siendo el valor por defecto para que un
 * despliegue nunca cambie el canal de producción por accidente.
 */
export function transporteWhatsAppOperativo() {
  const valor = String(process.env.WHATSAPP_OPERATIONAL_TRANSPORT || 'GHL').trim().toUpperCase()
  if (!['GHL', 'META'].includes(valor)) {
    throw new Error(`WHATSAPP_OPERATIONAL_TRANSPORT inválido: ${valor}. Usa GHL o META.`)
  }
  return valor
}

async function agenteIdDeLinea(phoneNumberId, db = pool) {
  const { rows } = await db.query(
    `SELECT id, nombre, waba_id
       FROM public.agente_wa
      WHERE $1 = ANY(phone_number_ids)
      ORDER BY id`,
    [String(phoneNumberId || '')]
  )
  if (!rows.length) {
    throw new Error(`La línea ${phoneNumberId} no está asignada a ningún agente de Orbit.`)
  }
  if (rows.length > 1) {
    throw new Error(`La línea ${phoneNumberId} está asignada a más de un agente; no se puede elegir emisor con seguridad.`)
  }
  if (!rows[0].waba_id) {
    throw new Error(`El agente "${rows[0].nombre}" no tiene WABA configurada.`)
  }
  return rows[0].id
}

async function enviarPlantillaMetaDirecta({
  telefono, plantillaNombre, idioma = 'es_MX', bodyParams = [], headerParams = [],
  buttonParams = [], cabecera = null, fromNumberId = LINEA_WA_ID, personalId = null,
  db = pool,
}) {
  const agenteId = await agenteIdDeLinea(fromNumberId, db)
  // Un encabezado de más de 60 caracteres resueltos hace que Meta rechace el
  // envío entero (#132005). Antes que perder el mensaje, se acorta el nombre.
  const { params: headerSeguro, recortados } = recortarHeaderParams(headerParams)
  recortados.forEach(x =>
    console.log(`[whatsapp] encabezado de ${plantillaNombre} recortado de ${x.de} a ${x.a}: "${x.valor}"`))
  const r = await enviarPlantillaMeta({
    contacto: telefono,
    nombre: plantillaNombre,
    idioma,
    variables: bodyParams,
    variablesCabecera: headerSeguro,
    // El hueco del botón de enlace (la oferta posterior: el código del portal).
    variablesBoton: buttonParams.length ? buttonParams : null,
    cabecera,
    personalId,
    agenteId,
    // La línea viaja EXPLÍCITA, no solo el agente. Con `agenteId` a secas,
    // `contexto()` cae en `phone_number_ids[0]`: hoy cada agente tiene una sola
    // línea y acierta por casualidad, pero el día que a uno se le sume la
    // segunda, el documento saldría por la otra sin dar un solo error.
    // Ver memory/bandeja_enviar_plantilla.md — ese bug ya nos costó 17 días.
    linea: fromNumberId,
  }, db)
  if (!r?.body?.ok) {
    throw new Error(`Meta ${r?.status || 502}: ${r?.body?.error || 'No se pudo enviar la plantilla'}`)
  }
  return {
    messageId: r.body.wa_message_id || null,
    contactId: null,
    proveedor: 'META',
    estado: 'sent',
  }
}

/**
 * Envía un WhatsApp con adjunto (URL al PDF) y devuelve la evidencia.
 * @returns {{ messageId, contactId }}
 * @throws  Error con mensaje legible si GHL falla (lo captura el endpoint y lo persiste).
 */
export async function enviarWhatsAppGHL({ telefono, nombre = '', mensaje, pdfUrl, fromNumberId = LINEA_WA_ID }) {
  const GHL_TOKEN    = process.env.GHL_TOKEN
  const GHL_LOCATION = process.env.GHL_LOCATION_ID
  if (!GHL_TOKEN || !GHL_LOCATION) throw new Error('GHL no configurado en el backend (GHL_TOKEN/GHL_LOCATION_ID)')

  const numero = normalizarTelefono(telefono)
  if (!numero) throw new Error(`Teléfono inválido: ${telefono}`)

  const headers = {
    'Authorization': `Bearer ${GHL_TOKEN}`,
    'Version':       '2021-07-28',
    'Content-Type':  'application/json',
  }

  // 1. Buscar o crear contacto
  let contactId
  const buscar = await fetch(
    `${GHL_BASE}/contacts/?locationId=${GHL_LOCATION}&query=${encodeURIComponent(numero)}&limit=1`,
    { headers }
  )
  const dataBuscar = await buscar.json()
  if (!buscar.ok) throw new Error(dataBuscar.message || `Error buscando contacto: ${buscar.status}`)

  if (dataBuscar.contacts?.length) {
    contactId = dataBuscar.contacts[0].id
  } else {
    const crear = await fetch(`${GHL_BASE}/contacts/`, {
      method: 'POST', headers,
      body: JSON.stringify({
        locationId: GHL_LOCATION,
        phone:      numero,
        firstName:  nombre.split(' ')[0] || nombre,
        lastName:   nombre.split(' ').slice(1).join(' ') || '',
      }),
    })
    const creado = await crear.json()
    if (!crear.ok) throw new Error(creado.message || `Error creando contacto: ${crear.status}`)
    contactId = creado.contact?.id
  }

  // 2. Enviar mensaje
  const body = { type: 'WhatsApp', contactId, message: mensaje }
  if (pdfUrl) body.attachments = [pdfUrl]
  // Verificado 2026-08-06 con tráfico real: forzando la línea de veterinarias sobre un
  // contacto cuya ruta natural era la 315, el mensaje salió por veterinarias. El `type`
  // es obligatorio aquí (ver lineaEmisora).
  if (fromNumberId) body.whatsapp = { type: 'text', ...lineaEmisora(numero, fromNumberId) }

  const envio = await fetch(`${GHL_BASE}/conversations/messages`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  const dataEnvio = await envio.json()
  if (!envio.ok) throw new Error(dataEnvio.message || `Error enviando mensaje: ${envio.status}`)

  return { messageId: dataEnvio.messageId, contactId, proveedor: 'GHL' }
}

/**
 * Envía una PLANTILLA aprobada (HSM) — para iniciar conversación fuera de la
 * ventana de 24h (caso normal del reporte grupal). Busca/crea el contacto igual
 * que el envío de texto, luego manda la plantilla con variables + PDF de cabecera.
 *
 * ⚠️ CONTRATO A CONFIRMAR con Zolutium/GHL (dos campos): el endpoint exacto de
 * envío de plantilla y los nombres de campo (templateId/templateName, params,
 * header document). El payload de abajo sigue la forma estándar de GHL/MM-Lite;
 * si Zolutium expone otra, solo se ajusta `construirPayloadPlantilla`.
 *
 * @param variables  array posicional [{{1}}, {{2}}, {{3}}] del cuerpo de la plantilla
 */
export async function enviarPlantillaGHL({
  telefono, propietario = '', petName = '', plantillaNombre, idioma = 'es_MX', category = 'UTILITY', pdfUrl, pdfFilename,
  fromNumberId = LINEA_WA_ID,
}) {
  const GHL_TOKEN    = process.env.GHL_TOKEN
  const GHL_LOCATION = process.env.GHL_LOCATION_ID
  if (!GHL_TOKEN || !GHL_LOCATION) throw new Error('GHL no configurado en el backend (GHL_TOKEN/GHL_LOCATION_ID)')
  if (!plantillaNombre) throw new Error('Falta el nombre de la plantilla aprobada')

  const numero = normalizarTelefono(telefono)
  if (!numero) throw new Error(`Teléfono inválido: ${telefono}`)

  const headers = {
    'Authorization': `Bearer ${GHL_TOKEN}`,
    'Version':       '2021-07-28',
    'Content-Type':  'application/json',
  }

  // Buscar/crear contacto (idéntico al envío de texto)
  let contactId
  const buscar = await fetch(
    `${GHL_BASE}/contacts/?locationId=${GHL_LOCATION}&query=${encodeURIComponent(numero)}&limit=1`,
    { headers }
  )
  const dataBuscar = await buscar.json()
  if (!buscar.ok) throw new Error(dataBuscar.message || `Error buscando contacto: ${buscar.status}`)
  if (dataBuscar.contacts?.length) {
    contactId = dataBuscar.contacts[0].id
  } else {
    const crear = await fetch(`${GHL_BASE}/contacts/`, {
      method: 'POST', headers,
      body: JSON.stringify({
        locationId: GHL_LOCATION, phone: numero,
        firstName: propietario.split(' ')[0] || propietario,
        lastName:  propietario.split(' ').slice(1).join(' ') || '',
      }),
    })
    const creado = await crear.json()
    if (!crear.ok) throw new Error(creado.message || `Error creando contacto: ${crear.status}`)
    contactId = creado.contact?.id
  }

  const body = construirPayloadPlantilla({ contactId, plantillaNombre, idioma, category, propietario, petName, pdfUrl, pdfFilename, numero, fromNumberId })
  const envio = await fetch(`${GHL_BASE}/conversations/messages`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  const dataEnvio = await envio.json()
  if (!envio.ok) {
    // Persistir la respuesta completa de GHL/Twilio para diagnóstico fino
    throw new Error(`GHL ${envio.status}: ${dataEnvio.message || ''} :: ${JSON.stringify(dataEnvio)}`)
  }
  return { messageId: dataEnvio.messageId, contactId, proveedor: 'GHL' }
}

/**
 * Envía una PLANTILLA aprobada genérica (HSM) con variables de cuerpo posicionales.
 * Para el flujo de solicitud de imágenes: body = [nombre, mascota, enlace, codigo].
 * Mismo contrato real de Zolutium/GHL que enviarPlantillaGHL, pero sin header de
 * documento y con los placeholders.body que reciba quien llama.
 *
 * @param bodyParams   array posicional resuelto del CUERPO [{{1}},{{2}},...]
 * @param headerParams array posicional resuelto del ENCABEZADO (vacío si la
 *                     plantilla no tiene header con variable; algunas HSM sí lo
 *                     tienen — p.ej. el 3er contacto de imágenes lleva la mascota
 *                     en el header y Meta rechaza si no se le pasa: #132000).
 * @param mensaje      texto ya resuelto (lo que verá el cliente)
 * @returns {{ messageId, contactId }}
 */
/**
 * Plantilla con IMAGEN de cabecera generada al vuelo (los bytes, no una URL):
 * las evidencias enmarcadas del inicio del compostaje (migración 178). La
 * imagen se sube a Meta en cada envío — Meta no reutiliza la de la aprobación.
 *
 * Solo por Meta directo: el puente de GHL no sabe mandar una cabecera de
 * imagen, y fallar claro es mejor que mandar la plantilla sin la foto.
 */
export async function enviarPlantillaConImagen({
  telefono, plantillaNombre, idioma = 'es_MX', bodyParams = [],
  imagen, fromNumberId = LINEA_WA_ID, personalId = null,
}) {
  if (transporteWhatsAppOperativo() !== 'META') {
    throw new Error('Las plantillas con imagen solo salen por Meta directo (WHATSAPP_OPERATIONAL_TRANSPORT=META).')
  }
  if (!imagen?.buffer) throw new Error('Falta la imagen de la cabecera')
  return enviarPlantillaMetaDirecta({
    telefono, plantillaNombre, idioma, bodyParams,
    cabecera: { archivo: imagen.buffer, mime: imagen.mime || 'image/jpeg', nombre_archivo: imagen.nombre || 'evidencia.jpg' },
    fromNumberId, personalId,
  })
}

export async function enviarPlantillaGenerica({
  telefono, nombre = '', plantillaNombre, idioma = 'es_MX', category = 'UTILITY',
  mensaje, bodyParams = [], headerParams = [], buttonParams = [], fromNumberId = LINEA_WA_ID,
  personalId = null,
  // Digitales ya tiene el cliente del candado y no debe esperar otro del pool.
  db = pool,
  // Cabecera de imagen/documento POR ENVÍO ({ url } o { archivo, mime, … }).
  // null = la que tenga asignada la plantilla en Plantillas → Datos (si lleva).
  // La usa el aviso de la cápsula (migr. 245) con `AVISO_CAPSULA.imagen_url`.
  cabecera = null,
}) {
  if (transporteWhatsAppOperativo() === 'META') {
    return enviarPlantillaMetaDirecta({
      telefono, plantillaNombre, idioma, bodyParams, headerParams, buttonParams,
      cabecera, fromNumberId, personalId, db,
    })
  }
  // 🪤 Por GHL el botón de enlace NO viaja (`buttons: []` abajo): una plantilla
  // con hueco en el botón saldría rechazada. Hoy prod va por META.
  if (buttonParams.length) throw new Error('Esta plantilla lleva un enlace con variable y por GHL no se puede enviar: usa el transporte META.')
  // Tampoco una cabecera de imagen: fallar claro antes que mandarla sin la foto.
  if (cabecera) throw new Error('Esta plantilla lleva una imagen de cabecera y por GHL no se puede enviar: usa el transporte META.')

  const GHL_TOKEN    = process.env.GHL_TOKEN
  const GHL_LOCATION = process.env.GHL_LOCATION_ID
  if (!GHL_TOKEN || !GHL_LOCATION) throw new Error('GHL no configurado en el backend (GHL_TOKEN/GHL_LOCATION_ID)')
  if (!plantillaNombre) throw new Error('Falta el nombre de la plantilla aprobada')

  const numero = normalizarTelefono(telefono)
  if (!numero) throw new Error(`Teléfono inválido: ${telefono}`)

  const headers = {
    'Authorization': `Bearer ${GHL_TOKEN}`,
    'Version':       '2021-07-28',
    'Content-Type':  'application/json',
  }

  // Buscar/crear contacto (idéntico patrón a las otras funciones)
  let contactId
  const buscar = await fetch(
    `${GHL_BASE}/contacts/?locationId=${GHL_LOCATION}&query=${encodeURIComponent(numero)}&limit=1`,
    { headers }
  )
  const dataBuscar = await buscar.json()
  if (!buscar.ok) throw new Error(dataBuscar.message || `Error buscando contacto: ${buscar.status}`)
  if (dataBuscar.contacts?.length) {
    contactId = dataBuscar.contacts[0].id
  } else {
    const crear = await fetch(`${GHL_BASE}/contacts/`, {
      method: 'POST', headers,
      body: JSON.stringify({
        locationId: GHL_LOCATION, phone: numero,
        firstName: nombre.split(' ')[0] || nombre,
        lastName:  nombre.split(' ').slice(1).join(' ') || '',
      }),
    })
    const creado = await crear.json()
    if (!crear.ok) throw new Error(creado.message || `Error creando contacto: ${crear.status}`)
    contactId = creado.contact?.id
  }

  const body = {
    MessageType: 19,
    type:        'WhatsApp',
    contactId,
    message:     mensaje || '',
    whatsapp: {
      type: 'template',
      template: { name: plantillaNombre, lang: idioma, category },
      // Mismo recorte que en la vía Meta directa: GHL reenvía a Meta y topa con
      // el mismo límite de 60, solo que responde 201 y el rechazo aparece
      // después, al consultar el estado.
      placeholders: { header: recortarHeaderParams(headerParams).params, body: bodyParams, buttons: [] },
      ...lineaEmisora(numero, fromNumberId),
    },
  }

  const envio = await fetch(`${GHL_BASE}/conversations/messages`, {
    method: 'POST', headers, body: JSON.stringify(body),
  })
  const dataEnvio = await envio.json()
  if (!envio.ok) throw new Error(`GHL ${envio.status}: ${dataEnvio.message || ''} :: ${JSON.stringify(dataEnvio)}`)
  return { messageId: dataEnvio.messageId, contactId, proveedor: 'GHL' }
}

/**
 * Consulta el estado real de un mensaje ya aceptado por GHL. La API responde
 * 201 con messageId aunque Meta rechace la plantilla segundos después (p. ej.
 * #132005 plantilla+parámetros > 1024 chars) — el rechazo solo se ve aquí.
 * @returns {{ status, error }|null}  status: sent|delivered|read|failed
 */
export async function consultarEstadoMensajeGHL(messageId) {
  const GHL_TOKEN = process.env.GHL_TOKEN
  if (!GHL_TOKEN || !messageId) return null
  const r = await fetch(`${GHL_BASE}/conversations/messages/${messageId}`, {
    headers: { 'Authorization': `Bearer ${GHL_TOKEN}`, 'Version': '2021-07-28' },
  })
  const data = await r.json()
  if (!r.ok) throw new Error(data.message || `Error consultando mensaje: ${r.status}`)
  return { status: data.message?.status || null, error: data.message?.error || null }
}

/**
 * Estado inmediato del transporte. Meta devuelve el wamid solo cuando aceptó el
 * sobre; delivered/read/failed llegan después por webhook. GHL, en cambio,
 * necesita la consulta diferida porque puede responder 201 antes del rechazo.
 */
export async function consultarEstadoMensajeOperativo(envio) {
  if (!envio?.messageId) return null
  if (envio.proveedor === 'META') return { status: envio.estado || 'sent', error: null }
  return consultarEstadoMensajeGHL(envio.messageId)
}

/** Plantilla de certificado con PDF dinámico, seleccionando GHL o Meta. */
export async function enviarPlantillaOperativa({
  telefono, propietario = '', petName = '', plantillaNombre, idioma = 'es_MX',
  category = 'UTILITY', pdfUrl, pdfFilename, fromNumberId = LINEA_WA_ID,
  personalId = null,
}) {
  if (transporteWhatsAppOperativo() === 'GHL') {
    return enviarPlantillaGHL({
      telefono, propietario, petName, plantillaNombre, idioma, category,
      pdfUrl, pdfFilename, fromNumberId,
    })
  }
  return enviarPlantillaMetaDirecta({
    telefono,
    plantillaNombre,
    idioma,
    bodyParams: [propietario, petName],
    cabecera: pdfUrl ? { link: pdfUrl, filename: pdfFilename || 'certificado.pdf' } : null,
    fromNumberId,
    personalId,
  })
}

/**
 * Documentos operativos que antes salían por la Edge Function de GHL.
 *
 * En Meta no se puede adjuntar un documento con texto libre fuera de la
 * ventana de 24 horas. Certificados y recibos usan por eso plantillas
 * aprobadas; GHL conserva el comportamiento anterior durante la transición.
 */
export async function enviarDocumentoOperativo({
  telefono, nombre = '', mensaje = '', pdfUrl, pdfFilename = 'documento.pdf',
  tipoDocumento = 'DOCUMENTO', referencia = '', mascota = '',
  fromNumberId = LINEA_WA_ID, personalId = null,
}) {
  if (transporteWhatsAppOperativo() === 'GHL') {
    return enviarWhatsAppGHL({ telefono, nombre, mensaje, pdfUrl, fromNumberId })
  }

  if (!pdfUrl) throw new Error('El documento necesita una URL pública para enviarse por Meta')

  const tipo = String(tipoDocumento || '').trim().toUpperCase()
  if (tipo === 'CERTIFICADO') {
    return enviarPlantillaMetaDirecta({
      telefono,
      plantillaNombre: 'certificado_proceso',
      idioma: 'es_MX',
      bodyParams: [nombre || 'Familia', mascota || 'su mascota'],
      cabecera: { link: pdfUrl, filename: pdfFilename || 'certificado.pdf' },
      fromNumberId,
      personalId,
    })
  }
  if (tipo === 'RECIBO') {
    return enviarPlantillaMetaDirecta({
      telefono,
      plantillaNombre: 'envio_recibo_servicio',
      idioma: 'es_MX',
      bodyParams: [nombre || 'Cliente', referencia || 'recibo', mascota || 'su mascota', pdfUrl],
      fromNumberId,
      personalId,
    })
  }

  return enviarWhatsAppOperativo({
    telefono, nombre, mensaje, pdfUrl, pdfFilename, fromNumberId, personalId,
  })
}

/** Texto/documento dentro de la ventana de 24 h, seleccionando transporte. */
export async function enviarWhatsAppOperativo({
  telefono, nombre = '', mensaje, pdfUrl, pdfFilename = 'documento.pdf',
  fromNumberId = LINEA_WA_ID, personalId = null,
}) {
  if (transporteWhatsAppOperativo() === 'GHL') {
    return enviarWhatsAppGHL({ telefono, nombre, mensaje, pdfUrl, fromNumberId })
  }

  const payload = pdfUrl
    ? { type: 'document', document: { link: pdfUrl, filename: pdfFilename, ...(mensaje ? { caption: mensaje } : {}) } }
    : { type: 'text', text: { body: mensaje || '', preview_url: false } }
  const r = await enviarSobre({
    contacto: telefono,
    linea: fromNumberId,
    payload,
    texto: mensaje || (pdfUrl ? `[documento ${pdfFilename}]` : ''),
    tipo: pdfUrl ? 'document' : 'text',
    personalId,
  })
  if (!r?.body?.ok) {
    throw new Error(`Meta ${r?.status || 502}: ${r?.body?.error || 'No se pudo enviar el mensaje'}`)
  }
  return {
    messageId: r.body.wa_message_id || null,
    contactId: null,
    proveedor: 'META',
    estado: 'sent',
  }
}

// Payload EXACTO que usa el UI de Zolutium contra /conversations/messages
// (capturado por DevTools): message + whatsapp.placeholders con valores resueltos
// y el PDF en el header tipo document.
function construirPayloadPlantilla({ contactId, plantillaNombre, idioma, category, propietario, petName, pdfUrl, pdfFilename, numero, fromNumberId }) {
  return {
    MessageType: 19,
    type:        'WhatsApp',
    contactId,
    message: `Hola ${propietario}, le compartimos el certificado de ${petName}. Este documento certifica el proceso realizado con nuestros más altos estándares. — Camino al Cielo 🕊️ \n\nCamino al cielo funeraria para mascotas.`,
    whatsapp: {
      type: 'template',
      template: { name: plantillaNombre, lang: idioma, category },
      placeholders: {
        header: pdfUrl
          ? [{ type: 'document', document: { link: pdfUrl, filename: pdfFilename || 'certificado.pdf' } }]
          : [],
        body:    [propietario, petName],  // valores resueltos → ContentVariables {{1}},{{2}}
        buttons: [],
      },
      ...lineaEmisora(numero, fromNumberId),
    },
  }
}
