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
  if (!servicio?.created_at || ['CANCELADO','ENTREGADO'].includes(servicio.estado)) {
    for (const item of items) { item.memorial_ig = false; item.youtube_tipo = null; item.youtube_publico=false }
    return
  }
  const { rows } = await client.query(
    `SELECT valor->>'MEMORIAL' AS id, valor->>'SHORT' AS corto, valor->>'VIDEO' AS pelicula,
       (SELECT valor #>> '{}' FROM public.config_operativa WHERE modulo='DIGITALES' AND clave='calidad_desde') AS desde,
       (SELECT valor #>> '{}' FROM public.config_operativa WHERE modulo='DIGITALES' AND clave='youtube_publico_desde'
         AND jsonb_typeof(valor)='string') AS publico
     FROM public.config_operativa WHERE modulo='DIGITALES' AND clave='recordatorios_tipo'`
  )
  const {id,corto,pelicula,desde,publico} = rows[0] || {}
  for (const item of items) {
    const rec=item.estado!=='ENTREGADO' && item.recordatorio?.id
    item.digital_fotos = !!rec && [id, corto, pelicula].includes(rec)
    item.memorial_ig = !!nuevo && !!id && rec===id
    item.youtube_tipo = rec && +new Date(servicio.created_at)>=Date.parse(desde)
      ? (rec===corto?'SHORT':rec===pelicula?'VIDEO':null) : null
    item.youtube_publico=!!item.youtube_tipo && +new Date(servicio.created_at)>=Date.parse(publico)
      && +new Date(servicio.created_at)<=Date.now()
  }
}

export function permisosYT(payload,items,declinados) {
  const a=payload?.autorizacion
  if (a?.aceptada!==true || !['1.3','1.4','1.5'].includes(a.politica_version) || !Array.isArray(a.piezas_youtube)) return []
  const publico=['1.4','1.5'].includes(a.politica_version) && a.youtube_publico===true && a.youtube_oculto===false
  const oculto=a.youtube_oculto===true && (a.youtube_publico===undefined || a.youtube_publico===false)
  if(!publico&&!oculto)return []
  return ['VIDEO','SHORT'].filter(t=>a.piezas_youtube.includes(t) &&
    items.some(i=>i.youtube_tipo===t && (!publico||i.youtube_publico===true) &&
      !declinados.has(String(i.sr_id)))).map(t=>t+(publico?'_YOUTUBE_PUBLICO':'_YOUTUBE'))
}

export function autorizaIG(payload, items, declinados) {
  const a = payload?.autorizacion
  return a?.aceptada === true && ['1.2','1.3','1.4','1.5'].includes(a.politica_version) &&
    a.modalidad_memorial === 'INSTAGRAM' && a.memorial_instagram === true &&
    items.some(it => it.memorial_ig === true && !declinados.has(String(it.sr_id)))
}

// Solo vale una decisión específica del portal para el titular y servicio actuales.
// Un nuevo envío sin marcar la casilla o una revocación posterior corta el acceso.
export const permisoSQL = `EXISTS (
  SELECT 1 FROM public.autorizaciones_datos a
  WHERE a.servicio_id=s.id AND a.cliente_id=m.cliente_id AND a.origen='PORTAL_FOTOS'
    AND a.accion='AUTORIZA' AND a.medio='PORTAL_WEB' AND a.politica_version IN ('1.2','1.3','1.4','1.5')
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
