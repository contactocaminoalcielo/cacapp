import { readFileSync } from 'node:fs'

export const CUENTA = '17841455550775023'
export const USUARIO = 'memorialcaminoalcielo'
export const FINALIDAD = 'MEMORIAL_INSTAGRAM'
const ruta = '/run/secrets/orbit_memoriales_ig'

export function credencial() {
  try {
    const valor = readFileSync(ruta, 'utf8').trim()
    return /^EAA[\w.~-]{50,4000}$/.test(valor) ? valor : null
  } catch { return null }
}

// Cargar una clave nunca habilita la publicación. El corte impide procesar históricos.
export function estadoIG(env = process.env, disponible = !!credencial()) {
  const desde = env.IG_PUBLICAR_DESDE
  const fecha = /^\d{4}-\d\d-\d\dT.*Z$/.test(desde) && Number.isFinite(Date.parse(desde))
  const activa = disponible && env.IG_PUBLICAR === '1' && fecha && Date.parse(desde) <= Date.now()
  return { ig_configurado: !!activa, ig_credencial: disponible, ig_desde: activa ? desde : null }
}

export async function marcarMemoriales(client, items, servicio, cfg = estadoIG()) {
  if (!items.length) return
  const nuevo = cfg.ig_configurado && servicio?.created_at &&
    new Date(servicio.created_at).getTime() >= Date.parse(cfg.ig_desde)
  if (!nuevo || ['CANCELADO','ENTREGADO'].includes(servicio.estado)) {
    for (const item of items) item.memorial_ig = false
    return
  }
  const { rows } = await client.query(
    "SELECT valor->>'MEMORIAL' AS id FROM public.config_operativa WHERE modulo='DIGITALES' AND clave='recordatorios_tipo'"
  )
  const id = rows[0]?.id
  for (const item of items) item.memorial_ig = !!id && item.recordatorio?.id === id && item.estado !== 'ENTREGADO'
}

export function autorizaIG(payload, items, declinados) {
  const a = payload?.autorizacion
  return a?.aceptada === true && a.politica_version === '1.2' &&
    a.modalidad_memorial === 'INSTAGRAM' && a.memorial_instagram === true &&
    items.some(it => it.memorial_ig === true && !declinados.has(String(it.sr_id)))
}

// Solo vale una decisión específica del portal para el titular y servicio actuales.
// Un nuevo envío sin marcar la casilla o una revocación posterior corta el acceso.
export const permisoSQL = `EXISTS (
  SELECT 1 FROM public.autorizaciones_datos a
  WHERE a.servicio_id=s.id AND a.cliente_id=m.cliente_id AND a.origen='PORTAL_FOTOS'
    AND a.accion='AUTORIZA' AND a.medio='PORTAL_WEB' AND a.politica_version='1.2'
    AND 'MEMORIAL_INSTAGRAM'=ANY(a.finalidades)
    AND NOT EXISTS (
      SELECT 1 FROM public.autorizaciones_datos b
      WHERE b.created_at>=a.created_at AND b.id<>a.id AND (
        (b.servicio_id=s.id AND (b.accion='REVOCA' OR b.origen='PORTAL_FOTOS'))
        OR (b.servicio_id IS NULL AND b.cliente_id=m.cliente_id AND b.accion='REVOCA')
      )
    )
)`

export function confirmaRevision(body, pieza) {
  return body?.solo_mascota === true && typeof body.aprobado_en === 'string' &&
    pieza?.aprobado_en instanceof Date && pieza.aprobado_en.toISOString() === body.aprobado_en
}
