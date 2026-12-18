// Modo ausencia (migración 254) — vacaciones y cierres programados.
//
// Todo se gobierna por FECHAS leídas de `public.ausencias`: no hay interruptor
// que alguien deba acordarse de volver a prender. Al pasar `hasta`, cada pieza
// vuelve sola a su comportamiento normal.
//
// Qué para durante la ausencia: diseño, producción, cremación individual y
// visitas. Qué NO para: la toma de servicios — por eso el mensaje del agente
// lleva el número de servicios.
//
// Regla de oro de este archivo: **nunca tumba a quien lo llama**. Si la tabla
// no existe (migración sin aplicar) o la consulta falla, se responde "no hay
// ausencia" y el portal, la agenda y el agente siguen como siempre.
import { pool, log } from './db.js'
import { enviarTexto } from './whatsapp-cloud.js'

const MOD = '[ausencia]'
const CACHE_MS = 60_000
// El mensaje fijo no se repite en cada mensaje de la familia: una vez, y de
// nuevo solo si vuelve a escribir pasado este tiempo.
const REPETIR_TRAS_HORAS = 24

let cache = { en: 0, filas: [] }

/** Ausencias activas que aún no terminan, con "hoy" de Bogotá y la fecha de regreso. */
async function vigentes(client = pool) {
  if (Date.now() - cache.en < CACHE_MS) return cache.filas
  try {
    const { rows } = await client.query(
      `SELECT a.id, a.nombre, a.desde::text AS desde, a.hasta::text AS hasta,
              a.aviso_desde::text AS aviso_desde, a.texto_banner, a.mensaje_agente,
              a.telefono_servicios, a.agentes,
              public.fn_hoy_bogota()::text AS hoy,
              public.fn_sumar_dias_habiles(a.hasta, 1)::text AS regreso
         FROM public.ausencias a
        WHERE a.activo AND a.hasta >= public.fn_hoy_bogota()
        ORDER BY a.desde`
    )
    cache = { en: Date.now(), filas: rows }
  } catch (e) {
    // 42P01 = la tabla no existe todavía. Cualquier otro error se registra.
    if (e.code !== '42P01') log(MOD, 'no se pudo leer ausencias —', e.message)
    cache = { en: Date.now(), filas: [] }
  }
  return cache.filas
}

/** Para pruebas y para que un cambio en Configuración no espere el minuto de caché. */
export function olvidarCache() { cache = { en: 0, filas: [] } }

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
  'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']

/** "2026-12-21" → "21 de diciembre". Sin Date local: la fecha es de calendario. */
export function fechaLarga(isoDate, { conDia = false } = {}) {
  const [y, m, d] = String(isoDate).split('-').map(Number)
  const txt = `${d} de ${MESES[m - 1]}`
  if (!conDia) return txt
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${DIAS[dow]} ${txt}`
}

/** Sustituye {desde} {hasta} {regreso} {telefono} en un texto escrito a mano. */
function rellenar(texto, a) {
  return String(texto)
    .replaceAll('{desde}', fechaLarga(a.desde))
    .replaceAll('{hasta}', fechaLarga(a.hasta))
    .replaceAll('{regreso}', fechaLarga(a.regreso, { conDia: true }))
    .replaceAll('{telefono}', a.telefono_servicios || '')
}

export function textoBanner(a) {
  if (a.texto_banner?.trim()) return rellenar(a.texto_banner.trim(), a)
  return `Del ${fechaLarga(a.desde)} al ${fechaLarga(a.hasta)} nuestro equipo de diseño y producción ` +
    `estará en receso; retomamos el ${fechaLarga(a.regreso, { conDia: true })}. ` +
    'Puedes enviarnos todo con normalidad: queda guardado y lo trabajamos al regresar. ' +
    'Esos días no cuentan dentro del plazo de entrega.'
}

export function textoAgente(a) {
  if (a.mensaje_agente?.trim()) return rellenar(a.mensaje_agente.trim(), a)
  const servicio = a.telefono_servicios
    ? `\n\nSi necesitas un servicio para tu mascota durante estos días, seguimos atendiendo en el ${a.telefono_servicios}.`
    : ''
  return `Hola 🤍 Del ${fechaLarga(a.desde)} al ${fechaLarga(a.hasta)} nuestro equipo de atención a familias ` +
    `está en receso y retomamos el ${fechaLarga(a.regreso, { conDia: true })}. ` +
    'Tu mensaje queda guardado y te responderemos al regresar.' + servicio
}

/**
 * Lo que un portal público le muestra a la familia, o `null` si no hay nada
 * que anunciar. Se anuncia desde `aviso_desde` hasta el último día de ausencia.
 */
export async function avisoAusenciaPublico(client = pool) {
  const a = (await vigentes(client)).find(x => x.hoy >= x.aviso_desde)
  if (!a) return null
  return {
    desde: a.desde, hasta: a.hasta, regreso: a.regreso,
    en_curso: a.hoy >= a.desde,
    texto: textoBanner(a),
  }
}

/** ¿Esta fecha (YYYY-MM-DD) cae dentro de alguna ausencia? Para la agenda de visitas. */
export async function fechasEnAusencia(fechas, client = pool) {
  const filas = await vigentes(client)
  if (!filas.length) return new Set()
  return new Set(fechas.filter(f => filas.some(a => f >= a.desde && f <= a.hasta)))
}

/** La ausencia que HOY silencia a este agente (por clave), o null. */
export async function ausenciaDeAgente(claveAgente) {
  if (!claveAgente) return null
  const filas = await vigentes()
  return filas.find(a => a.hoy >= a.desde && (a.agentes || []).includes(claveAgente)) || null
}

/**
 * El agente está en ausencia: en vez de la IA sale el mensaje fijo.
 *
 * Devuelve `true` si la ausencia aplica (haya salido mensaje o no): quien llama
 * NO debe seguir con la respuesta normal. El chat queda SIN LEER en la bandeja,
 * que es justo lo que se quiere: al regresar se ve quién escribió.
 */
export async function responderAusencia({ agente, contacto, phoneNumberId }) {
  const a = await ausenciaDeAgente(agente?.clave)
  if (!a) return false
  try {
    // Reclamo atómico: solo uno de dos mensajes simultáneos gana la fila.
    const { rowCount } = await pool.query(
      `INSERT INTO public.ausencia_avisos_wa (ausencia_id, contacto, phone_number_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (ausencia_id, contacto, phone_number_id) DO UPDATE
          SET enviado_en = now(), veces = public.ausencia_avisos_wa.veces + 1
        WHERE public.ausencia_avisos_wa.enviado_en < now() - ($4 || ' hours')::interval`,
      [a.id, contacto, phoneNumberId, REPETIR_TRAS_HORAS]
    )
    if (!rowCount) return true   // ya se le avisó hace poco: silencio

    const env = await enviarTexto({ contacto, linea: phoneNumberId, texto: textoAgente(a), personalId: null })
      .catch(e => ({ body: { ok: false, error: e.message } }))
    if (!env?.body?.ok) {
      log(MOD, `🚨 ${contacto}: el mensaje de ausencia NO SALIÓ — ${env?.body?.error || 'Meta rechazó el envío'}`)
      // Se libera el reclamo para que el próximo mensaje lo reintente.
      await pool.query(
        `DELETE FROM public.ausencia_avisos_wa WHERE ausencia_id = $1 AND contacto = $2 AND phone_number_id = $3`,
        [a.id, contacto, phoneNumberId]
      ).catch(() => {})
    } else {
      log(MOD, `${contacto}: ${agente.clave} en ausencia (${a.nombre}) — salió el mensaje fijo`)
    }
  } catch (e) {
    log(MOD, `${contacto}: no se pudo enviar el mensaje de ausencia —`, e.message)
  }
  return true
}
