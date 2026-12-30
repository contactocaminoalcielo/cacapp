// Envío AUTOMÁTICO del primer contacto de imágenes (migr. 263).
//
// Pedido de David (22-dic-2026): que el enlace para subir las fotos salga solo,
// y que se sepa si se envió, si no se envió o si quedó en error.
//
// `jobContactosImagenes` prepara las solicitudes a las 7:00; desde `hora_desde`
// este job las envía con `enviarSolicitud`, la MISMA función del botón: misma
// plantilla, misma evidencia y misma ancla para el 2º y 3er contacto.
//
// 🪤 Nunca dos veces: `enviarSolicitud` guarda el resultado DESPUÉS de hablar con
// Meta. A una persona le basta; a un job no: si el proceso se cae en medio, la
// solicitud vuelve a POR_VALIDAR y saldría otra vez a los 10 minutos. Por eso aquí
// se RESERVA antes el contacto 1 (fila ENVIANDO). Lo que quede reservado pasa a
// ERROR y solo lo repite una persona.
//
// Durante una ausencia (vacaciones, migr. 254) SÍ sale: el portal sigue recibiendo
// fotos y sin este enlace la familia nueva no tiene cómo mandarlas (David, 30-dic-2026).
// Por eso no usa fn_es_dia_habil, que cuenta las vacaciones como festivo. El 2º y el
// 3er contacto sí se callan en vacaciones.
import { pool, log } from '../db.js'
import { cargarConfigImagenes } from '../reglas-imagenes.js'
import { enviarSolicitud } from '../imagenes.js'
import { esFestivoColombia } from '../festivos-colombia.js'

const MODULO = 'IMAGENES_CONTACTO_1'
const TAG = '[contacto1-imagenes/job]'
const HORA_HASTA = 18
const MAX_INTENTOS = 3
export const INTERRUMPIDO = 'Envío interrumpido: revisa en la bandeja si le llegó antes de repetirlo'

/** Acotadas: un valor raro en la config no puede disparar un envío masivo. */
export function reglasContacto1(cfg = {}) {
  const n = (v, def, min, max) => {
    const x = parseInt(v)
    return Math.min(Math.max(Number.isNaN(x) ? def : x, min), max)
  }
  const arranque = String(cfg.arranque_desde ?? '').replace(/"/g, '')
  return {
    activo:   cfg.activo === true || cfg.activo === 'true',
    arranque: /^\d{4}-\d{2}-\d{2}$/.test(arranque) ? arranque : null,
    hora:     n(cfg.hora_desde, 9, 7, HORA_HASTA - 1),
    tope:     n(cfg.max_envios_por_corrida, 20, 1, 100),
  }
}

export async function cargarReglasContacto1() {
  const { rows } = await pool.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = $1`, [MODULO])
  return reglasContacto1(Object.fromEntries(rows.map(r => [r.clave, r.valor])))
}

// A quién le toca. $1 = arranque_desde · $2 = estados en que el portal recibe fotos.
// Un ERROR solo se reintenta solo si Meta CONTESTÓ que lo rechazaba (no salió nada).
// Un corte de red deja la duda, y ahí decide una persona. Si ya arrancó la cadena de
// contacto (migr. 186), el problema es el número y lo lleva ella.
const PENDIENTES = `
  SELECT sol.id, sol.servicio_id
    FROM public.solicitudes_imagenes sol
    JOIN public.servicios s ON s.id = sol.servicio_id
    LEFT JOIN public.solicitud_imagenes_contactos c1
           ON c1.solicitud_id = sol.id AND c1.numero = 1
   WHERE sol.estado IN ('POR_VALIDAR', 'ERROR')
     AND sol.fecha_solicitud >= $1::date
     AND sol.seguimiento_pausado IS NOT TRUE
     AND s.fecha_imagenes_recibidas IS NULL
     AND s.estado::text = ANY($2::text[])
     AND (c1.id IS NULL
          OR (c1.estado = 'ERROR'
              AND c1.message_id IS NULL
              AND c1.ultimo_error LIKE 'Meta %'
              AND c1.ultimo_error NOT LIKE '%No se pudo contactar%'
              AND c1.ultimo_error !~ 'Error 5[0-9][0-9]'
              AND c1.updated_at < now() - interval '1 hour'
              AND sol.intentos < ${MAX_INTENTOS}
              AND NOT EXISTS (SELECT 1 FROM public.solicitud_imagenes_cadena k
                               WHERE k.solicitud_id = sol.id)))`

/** Toma el turno de UNA solicitud, revalidando todo en ese instante. */
async function reservar(id, params) {
  const { rowCount } = await pool.query(
    `INSERT INTO public.solicitud_imagenes_contactos
       (solicitud_id, servicio_id, numero, estado, automatico, programado_para)
     SELECT p.id, p.servicio_id, 1, 'ENVIANDO', true, public.fn_hoy_bogota()
       FROM (${PENDIENTES} AND sol.id = $3) p
     ON CONFLICT (solicitud_id, numero) DO UPDATE
       SET estado = 'ENVIANDO', automatico = true, ultimo_error = NULL
     WHERE solicitud_imagenes_contactos.estado = 'ERROR'`,
    [...params, id])
  return rowCount === 1
}

/** Deja en ERROR, a la vista, una reserva que no terminó en envío. */
async function dejarEnError(id, motivo) {
  await pool.query(
    `WITH c AS (
       UPDATE public.solicitud_imagenes_contactos SET estado = 'ERROR', ultimo_error = $2
        WHERE solicitud_id = $1 AND numero = 1 AND estado = 'ENVIANDO'
        RETURNING solicitud_id)
     UPDATE public.solicitudes_imagenes sol SET estado = 'ERROR', ultimo_error = $2
       FROM c WHERE sol.id = c.solicitud_id AND sol.estado IN ('POR_VALIDAR', 'ERROR')`,
    [id, String(motivo || 'No se pudo enviar').slice(0, 900)])
}

async function avisarErrores(n) {
  await pool.query(
    `INSERT INTO public.notificaciones (para_personal_id, tipo, titulo, mensaje, datos)
     SELECT p.id, 'IMAGENES_ERROR_ENVIO', 'Solicitudes de imágenes con error', $1, '{}'::jsonb
       FROM public.personal p JOIN public.roles_personal r ON r.id = p.rol_principal_id
      WHERE r.nombre IN ('COORDINADOR','ADMIN') AND p.activo`,
    [`${n} enlace(s) de imágenes no se pudieron enviar. Revísalos en Seguimiento de imágenes → Error.`]
  ).catch(e => log(TAG, 'aviso de errores no enviado —', e.message))
}

let corriendo = false
export async function jobContacto1Imagenes({ dryRun = false } = {}) {
  if (corriendo) return { ocupado: true }
  corriendo = true
  try {
    const r = await cargarReglasContacto1()
    if (!r.activo && !dryRun) return { apagado: true }

    const { rows: [ahora] } = await pool.query(
      `SELECT public.fn_hoy_bogota()::text AS hoy,
              extract(isodow FROM public.fn_hoy_bogota()) < 6
                AND NOT EXISTS (SELECT 1 FROM public.festivos f
                                 WHERE f.fecha = public.fn_hoy_bogota()
                                   AND f.ausencia_id IS NULL) AS habil,
              extract(hour FROM now() AT TIME ZONE 'America/Bogota')::int AS hora`)
    // Apagado no tiene arranque: el ensayo muestra lo que saldría si se enciende hoy.
    const arranque = r.arranque || (dryRun ? ahora.hoy : null)
    if (!arranque) return { motivo: 'sin_arranque_desde' }

    const config = await cargarConfigImagenes(pool)
    const portal = Array.isArray(config.estados_portal)
      ? config.estados_portal : ['EN_CUARTO_FRIO', 'EN_PROCESO', 'EN_PRODUCCION']
    const params = [arranque, portal]

    const res = { candidatos: 0, enviados: 0, errores: 0, interrumpidos: 0, dry_run: dryRun }

    if (!dryRun) {
      // Reservas de una corrida que se cayó: no se sabe si salieron.
      const { rows: colgadas } = await pool.query(
        `SELECT solicitud_id FROM public.solicitud_imagenes_contactos
          WHERE numero = 1 AND automatico AND estado = 'ENVIANDO'
            AND updated_at < now() - interval '30 minutes'`)
      for (const c of colgadas) await dejarEnError(c.solicitud_id, INTERRUMPIDO)
      res.interrumpidos = colgadas.length

      const motivo = !ahora.habil || esFestivoColombia(ahora.hoy) ? 'no_es_dia_habil'
        : (ahora.hora < r.hora || ahora.hora >= HORA_HASTA) ? 'fuera_de_horario'
        // Es un problema de configuración, no de cada familia: no se marca nada en error.
        : !(config.usar_plantilla === true || config.usar_plantilla === 'true') ? 'sin_plantilla'
        : null
      if (motivo) {
        if (res.interrumpidos) await avisarErrores(res.interrumpidos)
        return { ...res, motivo }
      }
    }

    const { rows } = await pool.query(
      `${PENDIENTES} ORDER BY sol.fecha_solicitud, sol.created_at LIMIT ${r.tope}`, params)
    res.candidatos = rows.length
    if (dryRun) return res

    for (const { id } of rows) {
      try {
        if (!await reservar(id, params)) continue   // otra persona lo tomó, o ya no aplica
        const e = await enviarSolicitud({ solicitudId: id, personalId: null, automatico: true })
        if (e.body.ok) { res.enviados++; continue }
        res.errores++
        // Si `enviarSolicitud` ya registró el rechazo de Meta, esto no toca nada.
        await dejarEnError(id, e.body.error)
      } catch (e) {
        // Pudo haber salido. La reserva queda puesta y una corrida posterior la pasa a ERROR.
        log(TAG, 'ERROR', id, e.message)
      }
    }
    if (res.errores + res.interrumpidos) await avisarErrores(res.errores + res.interrumpidos)
    log(TAG, JSON.stringify(res))
    return res
  } finally { corriendo = false }
}
