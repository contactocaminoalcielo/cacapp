// WhatsApp Cloud API — bandejas y envíos aislados por línea.
//
// Complementa a `whatsapp-cloud-webhook.js` (que recibe). Aquí vive lo que
// consume la pantalla de Orbit: listar conversaciones, abrir un hilo, marcar
// leído y responder.
//
// `whatsapp.js` selecciona el transporte de los procesos operativos y reutiliza
// este módulo para texto/documentos directos dentro de la ventana de 24 horas.
//
// Variables en /opt/orbit-backend/.env:
//   WHATSAPP_ACCESS_TOKEN      — token permanente de la app de Meta
//   WHATSAPP_API_VERSION       — v26.0
//   WHATSAPP_ALLOWED_PHONE_IDS — de dónde se envía (se usa el primero como default)
import { pool, log } from './db.js'

const MOD = '[wa-bandeja]'
const GRAPH = 'https://graph.facebook.com'

/** Tope duro de WhatsApp para un mensaje de texto. */
const MAX_CARACTERES = 4096

/** Mensajes que se cargan al abrir un hilo. */
const MAX_HILO = 300

// ─────────────────────────────────────────────────────────────────────────────
// Lectura
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Lista de conversaciones ordenada por actividad, con nombre resuelto contra
 * aliados/clientes, no leídos y estado de la ventana de 24h.
 * @param q  filtro de texto libre (nombre o número)
 */
/**
 * La línea de una conversación, cuando quien llama no la trae.
 *
 * 🩸 ES UNA RED DE TRANSICIÓN, NO UN ATAJO. Desde la migración 109 una
 * conversación es (línea, número): un contacto que escribe a dos líneas son DOS
 * conversaciones distintas. Si quien llama no dice cuál, solo se puede deducir
 * cuando no hay ambigüedad.
 *
 * Y cuando la hay, DA ERROR en vez de elegir una. Elegir "la más probable" es
 * exactamente el fallo que se vino a arreglar: responderle a una clínica por la
 * línea equivocada, en silencio.
 */
async function lineaDe(contacto, linea) {
  if (linea) return { linea }
  const { rows } = await pool.query(
    `SELECT phone_number_id FROM public.whatsapp_contactos WHERE contacto = $1`,
    [contacto]
  )
  if (rows.length === 1) return { linea: rows[0].phone_number_id }
  if (!rows.length) return { error: 'Conversación no encontrada' }
  return { error: 'Este número habla por varias líneas: hay que decir por cuál responder' }
}

// La campana no necesita el directorio, las etiquetas ni los textos de toda la
// bandeja. Se cuentan los mismos contactos que en la lista completa. Solo los
// 50 más recientes resuelven el nombre y el texto necesarios para los avisos.
async function resumenConversaciones(linea, dias, tope) {
  const { rows: [r] } = await pool.query(
    `WITH recientes AS MATERIALIZED (
       SELECT c.contacto, c.phone_number_id, c.ultimo_mensaje_en, c.ultimo_leido_en
         FROM public.whatsapp_contactos c
        WHERE ($1::text IS NULL OR c.phone_number_id = $1)
          AND (c.ultimo_mensaje_en IS NULL OR c.ultimo_mensaje_en > now() - ($2::int || ' days')::interval)
        ORDER BY c.ultimo_mensaje_en DESC NULLS LAST, c.phone_number_id, c.contacto
        LIMIT $3::int
     ), contados AS MATERIALIZED (
       SELECT r.*, (SELECT count(*) FROM public.whatsapp_mensajes m
                     WHERE m.contacto = r.contacto AND m.phone_number_id = r.phone_number_id
                       AND m.direccion = 'IN'
                       AND (r.ultimo_leido_en IS NULL OR m.ocurrido_en > r.ultimo_leido_en)) AS sin_leer
         FROM recientes r
     ), totales AS (
       SELECT phone_number_id, count(*) AS total, sum(sin_leer) AS sin_leer
         FROM contados GROUP BY phone_number_id
     ), ultimas AS (
       SELECT * FROM contados
        ORDER BY ultimo_mensaje_en DESC NULLS LAST, phone_number_id, contacto LIMIT 50
     ), avisos AS (
       SELECT u.contacto, u.phone_number_id, u.ultimo_mensaje_en, u.sin_leer,
              v.nombre, v.ultima_direccion, v.ultimo_texto
         FROM ultimas u
         JOIN LATERAL (
           SELECT nombre, ultima_direccion, left(ultimo_texto, 240) AS ultimo_texto
             FROM public.v_whatsapp_conversaciones
            WHERE contacto = u.contacto AND phone_number_id = u.phone_number_id
            LIMIT 1
         ) v ON true
     )
     SELECT (SELECT json_agg(t ORDER BY t.phone_number_id) FROM totales t) AS lineas,
            (SELECT json_agg(a ORDER BY a.ultimo_mensaje_en DESC NULLS LAST, a.phone_number_id, a.contacto)
               FROM avisos a) AS avisos`,
    [linea || null, dias, tope],
  )
  const lineas = r.lineas || []
  return {
    ok: true, lineas, avisos: r.avisos || [],
    total: lineas.reduce((n, l) => n + l.total, 0),
    sin_leer_total: lineas.reduce((n, l) => n + l.sin_leer, 0),
  }
}

export async function listarConversaciones({ q = null, linea = null, resumen = false } = {}) {
  const filtro = (q || '').trim().toLowerCase() || null

  // Cuánto pasado trae la bandeja por defecto y cuántas filas como mucho. Ambos
  // por variable de entorno para poder afinarlos sin volver a construir la
  // imagen. 90 días cubre de sobra la operación (con 6.334 conversaciones, solo
  // 690 tuvieron actividad en los últimos 30 días); el tope es la red de
  // seguridad para que un día raro no repita el colapso del 7-sep.
  const DIAS_BANDEJA = parseInt(process.env.BANDEJA_DIAS || '90') || 90
  const TOPE_BANDEJA = parseInt(process.env.BANDEJA_TOPE || '400') || 400
  if (resumen && !filtro) return resumenConversaciones(linea, DIAS_BANDEJA, TOPE_BANDEJA)

  // Las etiquetas viajan con cada conversación: la bandeja las pinta y arma con
  // ellas sus listas (Novedades, Servicios, …) sin una segunda consulta. Van en
  // un LATERAL agregado para no multiplicar filas cuando hay varias.
  const { rows } = await pool.query(
    `SELECT v.contacto, v.nombre, v.nombre_perfil, v.tipo_contacto, v.aliado_id, v.cliente_id,
            v.ultimo_mensaje_en, v.ultimo_entrante_en, v.ultimo_texto, v.ultima_direccion,
            v.sin_leer, v.ventana_abierta, v.ventana_hasta,
            -- La línea viaja SIEMPRE: la bandeja la pinta y la devuelve al
            -- responder, para que la respuesta salga por donde llegó.
            v.phone_number_id,
            -- Se lee de la tabla y no de la vista: añadir una columna a la vista
            -- obliga a recrearla entera, y esta no la necesita nadie más.
            COALESCE(ct.agente_activo, true) AS agente_activo,
            COALESCE(ct.bloqueado, false) AS bloqueado, ct.bloqueado_motivo,
            COALESCE(e.etiquetas, '[]'::json) AS etiquetas
       FROM public.v_whatsapp_conversaciones v
       LEFT JOIN public.whatsapp_contactos ct
              ON ct.contacto = v.contacto AND ct.phone_number_id = v.phone_number_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'clave', t.clave, 'nombre', t.nombre, 'grupo', t.grupo,
                  'color', t.color, 'origen', ce.origen, 'motivo', ce.motivo
                ) ORDER BY t.orden) AS etiquetas
           FROM public.whatsapp_conversacion_etiquetas ce
           JOIN public.whatsapp_etiquetas t ON t.id = ce.etiqueta_id AND t.activo
          WHERE ce.contacto = v.contacto AND ce.phone_number_id = v.phone_number_id
       ) e ON true
      WHERE ($2::text IS NULL OR v.phone_number_id = $2)
        AND ($1::text IS NULL
         OR lower(COALESCE(v.nombre, '')) LIKE '%' || $1 || '%'
         OR v.contacto LIKE '%' || $1 || '%')
        -- 🩸 2026-09-07 — SIN esta ventana, la bandeja devolvía las 6.334
        -- conversaciones ENTERAS en cada sondeo. Y no es una lista barata: la
        -- vista, por CADA fila, cruza aliados y clientes por teléfono y
        -- corre tres subconsultas sobre 114.000 mensajes (último texto, última
        -- dirección y no leídas). Medido ese día: 1.232 ms la lista completa
        -- contra 22 ms acotada. Con varias bandejas abiertas sondeando, las
        -- llamadas se solapaban y dejaban al backend —Node, un solo hilo— al
        -- 97 % de CPU: no cargaban las conversaciones, no avanzaban los
        -- renders de memoriales y la operación entera se caía.
        --
        -- La ventana NO se aplica al buscar: quien escribe en el buscador
        -- quiere encontrar una conversación vieja, y esa consulta es puntual y
        -- la dispara una persona, no un temporizador.
        AND ($1::text IS NOT NULL
             OR v.ultimo_mensaje_en IS NULL
             OR v.ultimo_mensaje_en > now() - ($3::int || ' days')::interval)
      ORDER BY v.ultimo_mensaje_en DESC NULLS LAST, v.phone_number_id, v.contacto
      LIMIT $4::int`,
    [filtro, linea || null, DIAS_BANDEJA, TOPE_BANDEJA]
  )

  return {
    ok: true,
    total: rows.length,
    sin_leer_total: rows.reduce((a, r) => a + Number(r.sin_leer || 0), 0),
    conversaciones: rows.map((r) => ({ ...r, sin_leer: Number(r.sin_leer || 0) })),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Etiquetas
// ─────────────────────────────────────────────────────────────────────────────

/** El catálogo. Es una tabla a propósito: las categorías se ajustan con el uso. */
export async function listarEtiquetas() {
  const { rows } = await pool.query(
    `SELECT clave, nombre, grupo, color, descripcion, orden
       FROM public.whatsapp_etiquetas WHERE activo ORDER BY orden, id`
  )
  return { ok: true, etiquetas: rows }
}

/**
 * Pone una etiqueta en una conversación. Idempotente: repetirla no duplica ni
 * falla — el agente puede insistir con la misma sin ensuciar nada.
 */
export async function etiquetar({ contacto, linea = null, agenteId = null, clave, origen = 'MANUAL', motivo = null, personalId = null }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  // La misma clínica puede estar en "Comercial" por una línea y en "Novedades"
  // por otra: la etiqueta es de la conversación, no del número.
  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  // Las claves son únicas DENTRO de un agente, no en toda la tabla. Cuando la
  // llamada viene del agente se limita a su catálogo (más las etiquetas
  // globales del sistema); así dos empresas pueden tener una etiqueta
  // `RECLAMO` sin que una conversación termine en el tablero de la otra.
  //
  // `alerta` se lee por `to_jsonb` y no como columna: si este backend llegara
  // antes que la migración 171, un `SELECT alerta` reventaría y el agente
  // dejaría de etiquetar — justo la señal que la alerta viene a reforzar.
  const { rows: [etq] } = await pool.query(
    `SELECT id, to_jsonb(t) ->> 'alerta' AS alerta FROM public.whatsapp_etiquetas t
      WHERE clave = $1 AND activo
        AND ($2::integer IS NULL OR agente_id IS NULL OR agente_id = $2)
      ORDER BY (agente_id = $2) DESC NULLS LAST, id
      LIMIT 1`,
    [clave, Number(agenteId) || null]
  )
  if (!etq) return { status: 404, body: { ok: false, error: `No existe la etiqueta ${clave}` } }

  await pool.query(
    `INSERT INTO public.whatsapp_conversacion_etiquetas
       (phone_number_id, contacto, etiqueta_id, origen, motivo, creado_por)
     VALUES ($6, $1, $2, $3, $4, $5)
     ON CONFLICT (phone_number_id, contacto, etiqueta_id) DO UPDATE
       SET motivo = COALESCE(EXCLUDED.motivo, public.whatsapp_conversacion_etiquetas.motivo)`,
    [num, etq.id, origen, motivo, personalId, desde]
  )

  // Solo cuando la pone el AGENTE: es él quien le dijo a alguien "coordinación
  // te responde". Si la pone una persona, esa persona ya está en el hilo.
  if (origen === 'AGENTE' && etq.alerta) {
    await abrirEspera({ linea: desde, contacto: num, etiquetaId: etq.id, nivel: etq.alerta, motivo })
  }
  return { status: 200, body: { ok: true } }
}

// ─────────────────────────────────────────────────────────────────────────────
// Esperas de coordinación (migración 171)
//
// Cuando el agente escala, alguien queda esperando a una persona. La etiqueta
// sola no bastaba: se veía solo entrando a la bandeja. Una espera es lo que
// alimenta la alerta que sale en cualquier pantalla de Orbit.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Abre (o refresca) la espera de una conversación. Nunca lanza: una alerta que
 * no se pudo abrir no puede tumbar la etiqueta, que es la señal de respaldo.
 *
 * Si ya había una abierta, es la MISMA espera: se actualiza el motivo y sube a
 * INMEDIATA si toca, pero el reloj no vuelve a cero — la clínica lleva
 * esperando desde la primera vez.
 */
async function abrirEspera({ linea, contacto, etiquetaId, nivel, motivo }) {
  try {
    // La línea de FAMILIAS no abre esperas (David, 24-sep): la alerta es de
    // coordinación de veterinarias, y sonar por familias interrumpía sin
    // necesidad. Se decide por el agente asignado a la línea — no por un id
    // quemado — para que la regla siga a la línea si algún día se muda.
    // Cubre las DOS vías de una sola vez: etiqueta del agente y promesa.
    const { rows: [esFamilias] } = await pool.query(
      `SELECT 1 FROM public.agente_wa WHERE clave = 'FAMILIAS' AND $1 = ANY(phone_number_ids)`,
      [linea]
    )
    if (esFamilias) {
      log(MOD, `${contacto}: sin espera — la línea es del agente FAMILIAS`)
      return
    }
    await pool.query(
      `INSERT INTO public.whatsapp_esperas (phone_number_id, contacto, etiqueta_id, nivel, motivo)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (phone_number_id, contacto) WHERE cerrada_en IS NULL DO UPDATE
         -- Sin etiqueta = viene de la promesa del texto, que llega DESPUÉS de
         -- que el agente etiquetó en la misma respuesta: no pisa el motivo
         -- de la etiqueta ("de 4:20 a 5:00, LUNA"), que dice más.
         SET motivo      = CASE WHEN EXCLUDED.etiqueta_id IS NULL
                                THEN COALESCE(public.whatsapp_esperas.motivo, EXCLUDED.motivo)
                                ELSE COALESCE(EXCLUDED.motivo, public.whatsapp_esperas.motivo) END,
             etiqueta_id = CASE WHEN EXCLUDED.etiqueta_id IS NOT NULL
                                 AND (EXCLUDED.nivel = 'INMEDIATA'
                                      OR public.whatsapp_esperas.nivel = 'ESPERA')
                                THEN EXCLUDED.etiqueta_id
                                ELSE public.whatsapp_esperas.etiqueta_id END,
             nivel       = CASE WHEN EXCLUDED.nivel = 'INMEDIATA'
                                THEN 'INMEDIATA' ELSE public.whatsapp_esperas.nivel END`,
      [linea, contacto, etiquetaId, nivel, motivo]
    )
    log(MOD, `${contacto}: espera de coordinación abierta (${nivel})`)
  } catch (e) {
    log(MOD, `NO se pudo abrir la espera de ${contacto} —`, e.message)
  }
}

// 🩸 La etiqueta sola NO bastó (prueba de David, 23-sep, el mismo día en que salió
// la alerta): el agente registró la solicitud de Lupe, escribió "Coordinación
// confirma la hora directamente por aquí" y solo etiquetó SOLICITUD, que no avisa.
// Cuando le preguntaron "¿a qué horas pasan?", volvió a etiquetar SOLICITUD.
// En 14 días el agente nombró a coordinación en 114 de 410 respuestas, casi
// siempre prometiendo que alguien iba a responder. Lo que promete es lo que
// deja a alguien esperando, así que se lee de lo que DIJO, no de la etiqueta.
//
// Calibrado con esas frases reales. Queda fuera a propósito lo que solo
// informa ("coordinación lo revisa y aprueba", del enlace de afiliación):
// eso no deja a nadie esperando una respuesta en el chat.
// Verbos con que se promete una respuesta, en presente, futuro y subjuntivo
// ("te confirma", "te confirmará", "que te escriba").
const V = '(?:confirma|confirman|confirmara|confirmaran|confirme|confirmen|escribe|escriben|escribira|escribiran|escriba|escriban|contacta|contactan|contactara|contacte|contacten|llama|llaman|llamara|llame|llamen|responde|responden|respondera|responda|respondan|avisa|avisan|avisara|avise|comunica|comunican|comunicara|comunique|atiende|atienda|de|den|da|dan)'
const PROMESAS = [
  // "Coordinación confirma la hora…", "coordinación te escribe", "que coordinación te escriba",
  // "coordinación se comunicará contigo", "coordinación revisa la información y te confirma"
  new RegExp(String.raw`\bcoordinacion\s+(?:directamente\s+)?(?:te|le|les|los|las|lo|la|se)?\s*${V}\b`),
  new RegExp(String.raw`\bcoordinacion\b[^.!?\n]{0,80}\b(?:te|le|les)\s+(?:lo\s+|la\s+|los\s+|las\s+)?${V}\b`),
  // "Coordinación va a contactarte", "estará en contacto"
  /\bcoordinacion\s+(?:va a (?:contactar|escribir|llamar|confirmar|comunicar)|estara en contacto)/,
  // "te la confirma coordinación", "lo maneja directamente coordinación"
  /\b(?:confirma|confirman|maneja|manejan)\s+(?:directamente\s+)?coordinacion\b/,
  // "le paso esto a coordinación", "quedó pasado a coordinación", "se lo hago llegar a…",
  // "voy a pasar tu caso al equipo de coordinación", "te dejo con coordinación"
  /\b(?:paso|pase|pasado|pasada|pasar|llegar|escalo|escale|escalado|escalada|escalar|escalando|aviso|avise|avisar|informe|informo|reporto|reporte|dejo|deje|remito|remiti)\b[^.!?\n]{0,40}\b(?:a|al equipo de|con)\s+coordinacion\b/,
  // "lo escalo ya", "ya quedó escalado": escalar es siempre pasárselo a una persona
  /\b(?:lo|la|te|se lo|se la|ya)\s+(?:\w+\s+)?(?:escalo|escale|escalando|escalado|escalada)\b/,
  // "para que coordinación revise", "necesito que coordinación confirme", "te lo confirmo con coordinación"
  /\b(?:para|necesito) que (?:alguien de |el equipo de )?coordinacion\b/,
  /\bconfirmo con coordinacion\b/,
  // "voy a escalar tu caso"
  /\bvoy a escalar\b/,
  // "Te escribimos apenas coordinación tenga novedades"
  /\bte (?:escribimos|contactamos|llamamos|confirmamos)\b/,
  // "en cuanto coordinación confirme", "pendiente de lo que te confirme coordinación"
  /\b(?:en cuanto|cuando|lo que)\s+(?:te\s+)?(?:coordinacion\s+confirme|confirme\s+coordinacion)\b/,
  // "…y te escriben por aquí", "te confirman por acá"
  /\bte\s+(?:escriben|confirman|contactan|llaman|responden)\s+(?:por\s+(?:aqui|aca)|en seguida|enseguida|de inmediato)\b/,
  // Línea de familias: "un asesor te escribe", "un asesor continúe contigo"
  new RegExp(String.raw`\b(?:asesor|asesora|asesores)\s+(?:del equipo\s+)?(?:(?:te|le)\s+${V}|continue)\b`),
]

/**
 * La frase en la que el agente promete que una persona va a responder, o
 * `null` si no promete nada. Se exporta para poder probarla sin base.
 */
export function promesaDeCoordinacion(texto) {
  const plano = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  if (!PROMESAS.some(re => re.test(plano))) return null
  // La frase original (con tildes) que contiene la promesa: es lo que el
  // coordinador lee en la alerta para saber qué se prometió.
  const frases = String(texto).split(/(?<=[.!?])\s+|\n+/)
  const frase = frases.find(f => {
    const p = f.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    return PROMESAS.some(re => re.test(p))
  })
  return (frase || texto).trim().slice(0, 240)
}

/**
 * Si la respuesta que el agente acaba de ENVIAR promete a coordinación, abre la
 * espera. Nunca lanza. No sube de nivel una espera que ya estaba (ESPERA no
 * pisa INMEDIATA) y no reinicia su reloj.
 */
export async function abrirEsperaSiPrometio({ linea, contacto, texto }) {
  const frase = promesaDeCoordinacion(texto)
  if (!frase) return false
  await abrirEspera({
    linea, contacto: soloDigitos(contacto), etiquetaId: null, nivel: 'ESPERA',
    motivo: `El agente le dijo: «${frase}»`,
  })
  return true
}

/**
 * Las esperas abiertas, de la más vieja a la más nueva.
 *
 * Antes de listar cierra las que ya tuvieron respuesta: una persona escribió en
 * ese hilo desde Orbit (`enviado_por`) después de abrirse. Se hace aquí y no en
 * cada vía de envío (texto, plantilla, archivo, voz, interactivo…) porque son
 * muchas y basta con olvidar una para que la alerta no se apague nunca.
 *
 * No cuentan: un envío que falló (a la clínica no le llegó) ni un envío masivo
 * (lleva `enviado_por`, pero no es alguien contestándole a ELLA).
 */
export async function listarEsperas() {
  await pool.query(
    `WITH respondidas AS (
       SELECT e.id, r.ocurrido_en, r.enviado_por
         FROM public.whatsapp_esperas e
         CROSS JOIN LATERAL (
           SELECT m.ocurrido_en, m.enviado_por
             FROM public.whatsapp_mensajes m
            WHERE m.phone_number_id = e.phone_number_id AND m.contacto = e.contacto
              AND m.direccion = 'OUT' AND m.enviado_por IS NOT NULL
              AND m.ocurrido_en >= e.abierta_en
              AND m.estado IS DISTINCT FROM 'failed'
              AND NOT EXISTS (
                SELECT 1 FROM public.whatsapp_campana_destinos d
                 WHERE d.wa_message_id = m.wa_message_id)
            ORDER BY m.ocurrido_en
            LIMIT 1
         ) r
        WHERE e.cerrada_en IS NULL
     )
     UPDATE public.whatsapp_esperas e
        SET cerrada_en = r.ocurrido_en, cierre = 'RESPUESTA', cerrada_por = r.enviado_por
       FROM respondidas r
      WHERE e.id = r.id AND e.cerrada_en IS NULL`
  )

  // Lo último que dijo la clínica va en la alerta: sin eso, quien la ve tiene
  // que abrir el hilo solo para saber de qué se trata.
  const { rows } = await pool.query(
    `SELECT e.id, e.phone_number_id, e.contacto, e.nivel, e.motivo, e.abierta_en,
            t.clave AS etiqueta_clave, t.nombre AS etiqueta_nombre, t.color AS etiqueta_color,
            v.nombre, v.tipo_contacto,
            (SELECT m.texto FROM public.whatsapp_mensajes m
              WHERE m.phone_number_id = e.phone_number_id AND m.contacto = e.contacto
                AND m.direccion = 'IN'
              ORDER BY m.ocurrido_en DESC, m.id DESC LIMIT 1) AS ultimo_entrante
       FROM public.whatsapp_esperas e
       LEFT JOIN public.whatsapp_etiquetas t ON t.id = e.etiqueta_id
       LEFT JOIN public.v_whatsapp_conversaciones v
              ON v.contacto = e.contacto AND v.phone_number_id = e.phone_number_id
      WHERE e.cerrada_en IS NULL
      ORDER BY e.abierta_en`
  )
  // La hora del servidor viaja con la lista: el reloj de la alerta se cuenta
  // contra ella, no contra el del computador de quien la mira.
  const { rows: [{ ahora }] } = await pool.query('SELECT now() AS ahora')
  return { ok: true, ahora, esperas: rows }
}

/** "Ya lo resolví" — por teléfono o por otro lado. Queda quién y cuándo. */
export async function cerrarEspera({ id, personalId }) {
  const n = parseInt(id)
  if (!n) return { status: 400, body: { ok: false, error: 'Espera inválida' } }
  const { rowCount } = await pool.query(
    `UPDATE public.whatsapp_esperas
        SET cerrada_en = now(), cierre = 'MANUAL', cerrada_por = $2
      WHERE id = $1 AND cerrada_en IS NULL`,
    [n, personalId]
  )
  return { status: 200, body: { ok: true, cerrada: rowCount > 0 } }
}

/** Quitarla es cómo se cierra una novedad: la conversación sale de la lista. */
export async function desetiquetar({ contacto, linea = null, clave }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  const { rowCount } = await pool.query(
    `DELETE FROM public.whatsapp_conversacion_etiquetas ce
      USING public.whatsapp_etiquetas t
      WHERE t.id = ce.etiqueta_id AND ce.contacto = $1 AND t.clave = $2
        AND ce.phone_number_id = $3`,
    [num, clave, desde]
  )
  return { status: 200, body: { ok: true, quitadas: rowCount } }
}

/** Hilo completo de un contacto, del más viejo al más nuevo (orden de lectura). */
export async function hilo({ contacto, linea = null, limite = MAX_HILO }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  // 🩸 Sin la línea, el hilo salía MEZCLADO: los mensajes de las dos líneas
  // intercalados por hora, como si fueran una sola conversación.
  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  const tope = Math.max(1, Math.min(parseInt(limite) || MAX_HILO, MAX_HILO))

  const [cab, msgs] = await Promise.all([
    pool.query(
      `SELECT v.contacto, v.nombre, v.nombre_perfil, v.tipo_contacto, v.aliado_id, v.cliente_id,
              v.ventana_abierta, v.ventana_hasta, v.ultimo_entrante_en,
              COALESCE(ct.agente_activo, true) AS agente_activo,
              COALESCE(ct.bloqueado, false) AS bloqueado, ct.bloqueado_motivo,
              ct.agente_cambiado_en,
              TRIM(CONCAT_WS(' ', pe.nombre, pe.apellido)) AS agente_cambiado_por
         FROM public.v_whatsapp_conversaciones v
         LEFT JOIN public.whatsapp_contactos ct
                ON ct.contacto = v.contacto AND ct.phone_number_id = v.phone_number_id
         LEFT JOIN public.personal pe ON pe.id = ct.agente_cambiado_por
        WHERE v.contacto = $1 AND v.phone_number_id = $2`,
      [num, desde]
    ),
    // Se piden los ÚLTIMOS `tope` (DESC + LIMIT) y se invierten en JS: con DESC
    // el LIMIT corta los más viejos, que es lo que se quiere. Con ASC cortaría
    // los más nuevos y el hilo se quedaría sin lo recién llegado.
    pool.query(
      // Los BYTES del adjunto no viajan aquí: solo si hay y de qué tipo. El hilo
      // se recarga con el polling de la bandeja, y mandar las fotos en cada
      // vuelta serían megabytes por refresco. La pantalla las pide una a una.
      `SELECT m.id, m.direccion, m.tipo, m.texto, m.estado, m.estado_en, m.error,
              m.ocurrido_en, m.wa_message_id,
              -- Texto y botones de una plantilla, como los vio quien la recibió.
              m.payload->'vista' AS vista,
              -- El id crudo ADEMAS del nombre: es lo que distingue una respuesta
              -- del AGENTE (NULL) de una escrita por una persona, y de eso
              -- depende cual se puede valorar (migracion 099). Deducirlo de la
              -- ausencia de nombre falla con un registro de personal sin nombre
              -- cargado: su respuesta pasaria por del agente.
              m.enviado_por,
              TRIM(CONCAT_WS(' ', p.nombre, p.apellido)) AS enviado_por_nombre,
              (md.archivo IS NOT NULL) AS tiene_archivo,
              md.mime   AS archivo_mime,
              md.bytes  AS archivo_bytes,
              md.error  AS archivo_error,
              -- Con qué nombre se guarda al bajarlo. Un certificado sale como
              -- plantilla, así que su nombre NO está en el texto del mensaje.
              md.nombre AS archivo_nombre
         FROM public.whatsapp_mensajes m
         LEFT JOIN public.personal p ON p.id = m.enviado_por
         LEFT JOIN public.whatsapp_media md ON md.mensaje_id = m.id
        WHERE m.contacto = $1 AND m.phone_number_id = $3
        ORDER BY m.ocurrido_en DESC, m.id DESC
        LIMIT $2`,
      [num, tope, desde]
    ),
  ])

  if (!cab.rows[0]) return { status: 404, body: { ok: false, error: 'Conversación no encontrada' } }

  return {
    status: 200,
    body: { ok: true, contacto: cab.rows[0], mensajes: msgs.rows.reverse() },
  }
}

/**
 * Le dice a WhatsApp que leímos el mensaje y que estamos escribiendo.
 *
 * ⚠️ NO confundir con `marcarLeido()`, que está justo debajo. Son dos cosas
 * distintas que suenan igual:
 *   · esto  → el doble check AZUL y el "escribiendo…" que ve la veterinaria
 *   · aquel → `ultimo_leido_en`, el badge de no leídos de NUESTRA bandeja
 * Mezclarlas fue el bug del 11-ago: el agente apagaba el badge de coordinación
 * al responder. Aquí no se toca la base de datos a propósito — una conversación
 * que atendió el agente sigue contando como no leída para el coordinador.
 *
 * El indicador dura hasta 25 s o hasta que se envía el mensaje, lo que pase
 * antes; por eso se refresca justo antes de llamar al modelo.
 *
 * Nunca lanza y nunca bloquea: si Meta rechaza esto, la respuesta tiene que
 * salir igual. Es cosmético — importante para la percepción, pero cosmético.
 */
export async function acusarLectura({ phoneNumberId, contacto, waMessageId, escribiendo = true }) {
  const num = soloDigitos(contacto)
  const token = process.env.WHATSAPP_ACCESS_TOKEN
  if (!num || !waMessageId || !token) return false

  const desde = phoneNumberId || primerPhoneIdPermitido()
  if (!desde) return false

  const version = process.env.WHATSAPP_API_VERSION || 'v26.0'
  try {
    const r = await fetch(`${GRAPH}/${version}/${desde}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: waMessageId,
        ...(escribiendo ? { typing_indicator: { type: 'text' } } : {}),
      }),
    })
    if (!r.ok) {
      const data = await r.json().catch(() => ({}))
      log(MOD, `acuse de lectura rechazado para ${num} —`, data?.error?.message || `Error ${r.status}`)
      return false
    }
    return true
  } catch (e) {
    log(MOD, 'no se pudo acusar lectura a', num, '—', e.message)
    return false
  }
}

/** Marca la conversación como leída hasta ahora. */
/**
 * Enciende o apaga el agente en UNA conversación (migración 105).
 *
 * ⚠️ No caduca. Es a propósito —"de esta clínica me encargo yo" no dura doce
 * horas—, pero significa que un apagado olvidado deja a esa clínica sin agente
 * para siempre. Por eso la bandeja lo enseña también en la lista.
 */
export async function cambiarAgente({ contacto, linea = null, activo, personalId = null }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  // El interruptor es por conversación, así que también por línea: callar al
  // agente en una línea no puede callarlo en la otra.
  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  const { rows } = await pool.query(
    `UPDATE public.whatsapp_contactos
        SET agente_activo = $2, agente_cambiado_por = $3, agente_cambiado_en = now()
      WHERE contacto = $1 AND phone_number_id = $4
      RETURNING agente_activo`,
    [num, activo === true, personalId, desde]
  )
  if (!rows.length) return { status: 404, body: { ok: false, error: 'Conversación no encontrada' } }

  log(MOD, `${num}: agente ${rows[0].agente_activo ? 'ENCENDIDO' : 'APAGADO'}`)
  return { status: 200, body: { ok: true, agente_activo: rows[0].agente_activo } }
}

/**
 * Bloquea o desbloquea UNA conversación (migración 131).
 *
 * Diferencia con `cambiarAgente`, y no es un matiz: **pausar** es del día a día
 * —"de esta me encargo yo"— y se enciende y apaga sin ceremonia. **Bloquear**
 * dice "aquí nunca debe contestar una máquina": el agente ni siquiera acusa
 * recibo ni muestra "escribiendo…", porque cualquier señal de vida invita a un
 * bot a seguir escribiendo.
 *
 * Lo que NO hace: impedir que los mensajes entren, ni que una persona conteste
 * a mano. Para callar a Orbit entero está la lista blanca de números del `.env`,
 * que es otra capa.
 */
export async function bloquearConversacion({ contacto, linea = null, bloqueado, motivo = null, personalId = null }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  const activar = bloqueado === true
  const { rows } = await pool.query(
    `UPDATE public.whatsapp_contactos
        SET bloqueado        = $2,
            bloqueado_motivo = CASE WHEN $2 THEN $3 ELSE NULL END,
            bloqueado_en     = CASE WHEN $2 THEN now() ELSE NULL END,
            bloqueado_por    = CASE WHEN $2 THEN $4::uuid ELSE NULL END,
            -- Bloquear implica pausar; desbloquear NO reactiva solo, porque el
            -- agente pudo estar pausado por otra razón antes del bloqueo.
            agente_activo    = CASE WHEN $2 THEN false ELSE agente_activo END
      WHERE contacto = $1 AND phone_number_id = $5
      RETURNING bloqueado, bloqueado_motivo`,
    [num, activar, String(motivo || '').slice(0, 300) || null, personalId, desde]
  )
  if (!rows.length) return { status: 404, body: { ok: false, error: 'Conversación no encontrada' } }

  log(MOD, `${num} @${desde}: conversación ${rows[0].bloqueado ? 'BLOQUEADA' : 'desbloqueada'}`
    + `${rows[0].bloqueado_motivo ? ` — ${rows[0].bloqueado_motivo}` : ''}`)
  return { status: 200, body: { ok: true, bloqueado: rows[0].bloqueado, motivo: rows[0].bloqueado_motivo } }
}

export async function marcarLeido({ contacto, linea = null }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  const { linea: desde, error } = await lineaDe(num, linea)
  if (error) return { status: 404, body: { ok: false, error } }

  await pool.query(
    `UPDATE public.whatsapp_contactos SET ultimo_leido_en = now()
      WHERE contacto = $1 AND phone_number_id = $2`,
    [num, desde]
  )
  return { status: 200, body: { ok: true } }
}

/**
 * Le pone (o quita) el nombre a un contacto desde la bandeja (migración 221).
 *
 * Es para quien todavía no está en Orbit: un propietario al que coordinación le
 * escribe primero. NO va en `nombre_perfil` porque el webhook lo pisa con el
 * perfil de WhatsApp en cuanto la persona responde.
 *
 * La línea es OBLIGATORIA, no se deduce: el nombre es de la conversación
 * (línea, número), y si el número habla por dos líneas, adivinar es justo el
 * fallo de la migración 109. Y la fila tiene que existir: la crea el primer
 * mensaje (trigger `fn_wa_touch_contacto`), así que se nombra DESPUÉS de enviar.
 * Nombre vacío = quitarlo.
 */
export async function nombrarContacto({ contacto, linea, nombre, personalId = null }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }
  if (!linea) return { status: 400, body: { ok: false, error: 'Falta la línea de la conversación' } }

  const limpio = String(nombre ?? '').replace(/\s+/g, ' ').trim()
  if (limpio.length > 120) return { status: 400, body: { ok: false, error: 'El nombre no puede pasar de 120 caracteres' } }

  const { rows } = await pool.query(
    `UPDATE public.whatsapp_contactos
        SET nombre_manual = $3, nombre_manual_por = $4, nombre_manual_en = now()
      WHERE contacto = $1 AND phone_number_id = $2
      RETURNING nombre_manual`,
    [num, String(linea), limpio || null, personalId]
  )
  if (!rows.length) {
    return { status: 404, body: { ok: false, error: 'Esa conversación todavía no existe: se crea al enviar el primer mensaje' } }
  }
  log(MOD, `contacto ${num} (línea ${linea}) nombrado: ${limpio || '(sin nombre)'}`)
  return { status: 200, body: { ok: true, nombre: rows[0].nombre_manual } }
}

// ─────────────────────────────────────────────────────────────────────────────
// Envío
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Responde texto libre a una conversación abierta.
 *
 * ⚠️ Ventana de 24h: Meta solo permite texto libre dentro de las 24h siguientes
 * al último mensaje del cliente. Fuera de eso hay que usar una plantilla
 * aprobada (todavía no implementado). Se valida ANTES de llamar a Meta para dar
 * un mensaje entendible en vez del error 131047 crudo.
 */
/**
 * Manda CUALQUIER mensaje por la línea, y es el único sitio que habla con Meta
 * para enviar. Texto, botones, menús y botón de enlace pasan todos por aquí.
 *
 * Se generalizó al añadir los interactivos (migración 100) en vez de copiar la
 * función: la ventana de 24 h, el rastro del fallo y la regla de `ultimo_leido_en`
 * son reglas que no pueden vivir en dos implementaciones — una se quedaría atrás
 * y el fallo sería mudo.
 *
 * @param {object} payload  lo específico del tipo, sin `messaging_product`/`to`
 * @param {string} texto    cómo se ve en la bandeja (un botón no tiene "texto" propio)
 */
export async function enviarSobre({ contacto, linea = null, payload, texto, tipo = 'text', personalId }) {
  const num = soloDigitos(contacto)
  if (!num) return { status: 400, body: { ok: false, error: 'Contacto inválido' } }

  // 🩸 AQUÍ SE DECIDE POR DÓNDE SALE. Antes se leía "la línea del contacto",
  // que era la ÚLTIMA que le había escrito: con dos líneas, responderle a una
  // clínica por la que no era, en silencio. Es el mismo fallo que costó el
  // 6,9 % de los envíos en la época de GHL.
  const { linea: elegida, error: errLinea } = await lineaDe(num, linea)
  if (errLinea) return { status: 404, body: { ok: false, error: errLinea } }

  const cuerpo = (texto || '').trim()

  const token = process.env.WHATSAPP_ACCESS_TOKEN
  if (!token) {
    log(MOD, 'ERROR: falta WHATSAPP_ACCESS_TOKEN en el .env')
    return { status: 500, body: { ok: false, error: 'WhatsApp no está configurado en el servidor' } }
  }

  const { rows } = await pool.query(
    `SELECT phone_number_id, ventana_abierta, ventana_hasta
       FROM public.v_whatsapp_conversaciones
      WHERE contacto = $1 AND phone_number_id = $2`,
    [num, elegida]
  )
  const conv = rows[0]
  if (!conv) return { status: 404, body: { ok: false, error: 'Conversación no encontrada' } }

  // Vale para TODO lo que no sea plantilla: los interactivos tampoco salen
  // fuera de la ventana, y Meta los rechaza con un error que no lo explica.
  if (!conv.ventana_abierta) {
    return {
      status: 409,
      body: {
        ok: false,
        error: 'La ventana de 24 horas se cerró. Para retomar esta conversación hay que enviar una plantilla aprobada.',
        ventana_cerrada: true,
        ventana_hasta: conv.ventana_hasta,
      },
    }
  }

  // Ya no hay respaldo a "la primera línea permitida": si la conversación
  // existe, su línea existe. Caer a otra sería adivinar con la marca de la
  // empresa de por medio.
  const desde = conv.phone_number_id
  if (!desde) {
    return { status: 500, body: { ok: false, error: 'No hay número configurado para enviar (WHATSAPP_ALLOWED_PHONE_IDS)' } }
  }

  const version = process.env.WHATSAPP_API_VERSION || 'v26.0'
  let data = {}
  let r

  try {
    r = await fetch(`${GRAPH}/${version}/${desde}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: num,
        ...payload,
      }),
    })
    data = await r.json().catch(() => ({}))
  } catch (e) {
    // Ni siquiera se pudo hablar con Meta (red, DNS). No hay nada enviado.
    log(MOD, 'ERROR de red enviando a', num, '—', e.message)
    return { status: 502, body: { ok: false, error: `No se pudo contactar a WhatsApp: ${e.message}` } }
  }

  if (!r.ok) {
    const detalle = data?.error?.error_user_msg || data?.error?.message || `Error ${r.status}`
    log(MOD, `Meta RECHAZÓ el envío a ${num} —`, JSON.stringify(data?.error || {}))

    // Se deja rastro en el hilo: el coordinador ve que intentó y por qué falló,
    // en vez de que el mensaje desaparezca sin dejar huella.
    await pool.query(
      `INSERT INTO public.whatsapp_mensajes
         (phone_number_id, contacto, direccion, tipo, texto, estado, estado_en, error, enviado_por)
       VALUES ($1, $2, 'OUT', $3, $4, 'failed', now(), $5, $6)`,
      [desde, num, tipo, cuerpo, detalle, personalId || null]
    ).catch((e) => log(MOD, 'no se pudo registrar el fallo —', e.message))

    return { status: 502, body: { ok: false, error: detalle } }
  }

  const wamid = data?.messages?.[0]?.id || null

  const { rows: guardado } = await pool.query(
    `INSERT INTO public.whatsapp_mensajes
       (phone_number_id, contacto, direccion, wa_message_id, tipo, texto, estado, estado_en, enviado_por)
     VALUES ($1, $2, 'OUT', $3, $4, $5, 'sent', now(), $6)
     ON CONFLICT DO NOTHING
     RETURNING id, direccion, tipo, texto, estado, estado_en, ocurrido_en, wa_message_id`,
    [desde, num, wamid, tipo, cuerpo, personalId || null]
  )

  // Responder implica haber leído: evita que la conversación quede marcada
  // como no leída justo después de contestarla.
  //
  // ⚠️ Solo cuando responde una PERSONA (`personalId`). El agente también envía
  // por aquí, y si sus respuestas marcaran leído, cada conversación que atienda
  // quedaría en cero no leídos: el badge de coordinación se apagaría y las que
  // el agente dice que va a escalar no las vería nadie. La vet oye "coordinación
  // te escribe en seguida" y no le escribe nadie.
  if (personalId) {
    await pool.query(
      `UPDATE public.whatsapp_contactos SET ultimo_leido_en = now()
        WHERE contacto = $1 AND phone_number_id = $2`,
      [num, desde]
    )
  }

  log(MOD, `enviado a ${num} por ${desde} (wamid=${wamid || '-'}, tipo=${tipo})`)
  return { status: 200, body: { ok: true, mensaje: guardado[0] || null, wa_message_id: wamid } }
}

/**
 * WhatsApp NO entiende Markdown: su negrita es `*así*` y `**así**` se ve tal
 * cual, con los asteriscos. El modelo escribe Markdown por defecto, así que la
 * veterinaria de Quiripets recibió el 14-ago la lista de planes llena de
 * `**Eco-grupal**` y `**Precio:**` — 7 mensajes salieron así.
 *
 * Se traduce al ENVIAR y no se le pide al modelo en el contexto: una regla de
 * formato es de las que se saltan (lo demostró el enlace de registro), y aquí no
 * hay nada que decidir. Solo se toca lo que escribe el AGENTE: reescribir lo que
 * teclea una persona sería cambiarle sus palabras.
 */
function aFormatoWhatsapp(texto) {
  return String(texto)
    // Negrita y cursiva de Markdown → las de WhatsApp.
    .replace(/\*\*\*(.+?)\*\*\*/gs, '_*$1*_')
    .replace(/\*\*(.+?)\*\*/gs, '*$1*')
    .replace(/__(.+?)__/gs, '_$1_')
    // Los títulos `## Algo` no existen en WhatsApp: quedan en negrita.
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
}

/** Texto libre. Es `enviarSobre` con la validación propia del texto. */
export async function enviarTexto({ contacto, linea = null, texto, personalId }) {
  const cuerpo = (personalId ? (texto || '') : aFormatoWhatsapp(texto || '')).trim()
  if (!cuerpo) return { status: 400, body: { ok: false, error: 'El mensaje está vacío' } }
  if (cuerpo.length > MAX_CARACTERES) {
    return { status: 400, body: { ok: false, error: `El mensaje supera los ${MAX_CARACTERES} caracteres` } }
  }
  return enviarSobre({
    contacto,
    linea,
    payload: { type: 'text', text: { preview_url: true, body: cuerpo } },
    texto: cuerpo,
    tipo: 'text',
    personalId,
  })
}

// ─────────────────────────────────────────────────────────────────────────────

/** Meta manda y espera el número sin '+' ni separadores: 573001234567. */
function soloDigitos(v) {
  const s = String(v ?? '').replace(/\D/g, '')
  return s.length >= 10 ? s : null
}

function primerPhoneIdPermitido() {
  return (process.env.WHATSAPP_ALLOWED_PHONE_IDS || '')
    .split(',').map((s) => s.trim()).filter(Boolean)[0] || null
}
