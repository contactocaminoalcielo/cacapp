// Instagram de Memoriales. La clave se monta fuera de la imagen y del repositorio.
import { pool, log } from './db.js'
import { urlArchivoAbsoluta, cargarConfigDigitales, uuidOrNull } from './digitales.js'
import { CUENTA, USUARIO, FINALIDAD, estadoIG, credencial, permisoSQL, confirmaRevision } from './ig-permisos.js'

const error = (status, mensaje) => ({ status, body: { error: mensaje } })
const pausa = ms => new Promise(resolve => setTimeout(resolve, ms))
const ruta = 'https://graph.facebook.com/v25.0/'
const idMeta = valor => typeof valor === 'string' && /^[0-9]+$/.test(valor)

// Ninguna URL, clave ni respuesta cruda de Meta se escribe en los registros.
async function graph(path, params, post = false) {
  const token = credencial()
  if (!token || (post && !estadoIG().ig_configurado)) throw new Error('Instagram en pausa')
  const datos = new URLSearchParams(params)
  const res = await fetch(ruta + path + (post ? '' : '?' + datos), {
    redirect: 'error', signal: AbortSignal.timeout(25000),
    headers: { Authorization: 'Bearer ' + token },
    method: post ? 'POST' : 'GET',
    body: post ? datos : undefined,
  })
  const json = await res.json()
  if (!res.ok || json.error) throw new Error('Meta no confirmó la operación')
  return json
}

export async function verificarInstagram() {
  const cuenta = await graph(CUENTA, {fields:'id,username'})
  if (cuenta.id !== CUENTA || cuenta.username !== USUARIO) throw new Error('Cuenta no verificada')
  return { cuenta: cuenta.username, ...estadoIG() }
}

export async function revocarInstagram({id, personalId}) {
  const actor = uuidOrNull(personalId)
  if (!actor || !uuidOrNull(id)) return error(403,'Falta identificar al responsable o la pieza.')
  const r = await pool.query(
    `INSERT INTO public.autorizaciones_datos
       (origen, medio, accion, politica_version, finalidades, servicio_id, cliente_id, declarada_por, notas)
     SELECT 'REGISTRO_INTERNO','DECLARADA_POR_PERSONAL','REVOCA','IG-v1',ARRAY[$3::text],
            s.id,m.cliente_id,$2,'Retiro de permiso de Instagram comunicado por la familia'
     FROM public.piezas_digitales p JOIN public.servicios s ON s.id=p.servicio_id
       JOIN public.mascotas m ON m.id_mascota=s.mascota_id
     WHERE p.id=$1 AND p.tipo='MEMORIAL' AND ${permisoSQL}`,[id,actor,FINALIDAD])
  if (!r.rowCount) return error(409,'No se encontró un permiso vigente para este memorial.')
  return {status:200,body:{ok:true}}
}

// Mismas condiciones al reservar la pieza y al salir a Instagram.
const vigente = `p.servicio_id=s.id AND p.tipo='MEMORIAL' AND p.plataforma='INSTAGRAM'
  AND s.created_at >= $2::timestamptz AND s.estado NOT IN ('CANCELADO','ENTREGADO')
  AND p.aprobado_en >= p.generado_en AND p.aprobado_por IS NOT NULL
  AND p.archivo_path IS NOT NULL AND p.url_publica IS NULL AND p.ig_permalink IS NULL AND p.publicado_en IS NULL
  AND s.fecha_imagenes_recibidas IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.servicio_recordatorios sr
       JOIN public.config_operativa c ON c.modulo='DIGITALES' AND c.clave='recordatorios_tipo'
         AND c.valor->>'MEMORIAL'=sr.recordatorio_id::text
       WHERE sr.servicio_id=s.id AND sr.origen IS DISTINCT FROM 'REMOVIDO'
         AND sr.estado NOT IN ('NA','ENTREGADO'))
  AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id
         AND coalesce(e.estado,'ENVIADO')='ENVIADO')
  AND ${permisoSQL}`

export async function publicarInstagram({id, personalId, revision}) {
  const cfg = estadoIG()
  if (!cfg.ig_configurado) return error(403,'La publicación en Instagram está pausada.')
  const actor = uuidOrNull(personalId)
  if (!actor || !uuidOrNull(id)) return error(403,'Identificación no válida.')
  const {rows} = await pool.query('SELECT aprobado_en FROM public.piezas_digitales WHERE id=$1',[id])
  if (!confirmaRevision(revision,rows[0])) return error(409,'Confirma el corte aprobado y que solo aparece la mascota.')
  const config = await cargarConfigDigitales()
  const reserva = await pool.query(
    `UPDATE public.piezas_digitales p SET estado='PUBLICANDO',error=NULL,updated_at=now()
      FROM public.servicios s JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      WHERE p.id=$1 AND p.estado='APROBADO' AND p.publicacion_media_id IS NULL
        AND date_trunc('milliseconds',p.aprobado_en)=$3::timestamptz AND ${vigente}
      RETURNING p.mascota_nombre`,[id,cfg.ig_desde,revision.aprobado_en])
  if (!reserva.rowCount) return error(409,'Revisa la autorización de Instagram, el estado del servicio y la aprobación del memorial.')
  const plantilla = typeof config.caption_instagram === 'string' ? config.caption_instagram : 'En memoria de {mascota} 🕊️'
  const caption = plantilla.replaceAll('{mascota}',reserva.rows[0].mascota_nombre || '')
  try {
    await verificarInstagram()
    const resultado = await graph(CUENTA + '/media', {
      media_type:'REELS', video_url:urlArchivoAbsoluta(id, 1200, revision.aprobado_en), caption, share_to_feed:'true',
    },true)
    if (!idMeta(resultado.id)) throw new Error('Falta contenedor')
    const guardado = await pool.query(
      `UPDATE public.piezas_digitales SET publicacion_media_id=$2, updated_at=now()
         WHERE id=$1 AND estado='PUBLICANDO' AND publicacion_media_id IS NULL`, [id,resultado.id])
    if (!guardado.rowCount) return error(409,'La pieza cambió. No se publicará.')
    esperarContenedor(id,resultado.id,actor,cfg.ig_desde).catch(()=>log('[digitales/ig] revisar contenedor',id))
    return {status:200,body:{ok:true,estado:'PUBLICANDO'}}
  } catch {
    await liberar(id,null)
    return error(502,'No se confirmó la preparación del Reel. No se solicitó su publicación.')
  }
}

async function liberar(id,contenedor) {
  await pool.query(
    `UPDATE public.piezas_digitales SET estado='APROBADO',publicacion_media_id=NULL,
        error='Instagram no publicó. Revisa el permiso y la conexión.',updated_at=now()
     WHERE id=$1 AND estado='PUBLICANDO' AND publicacion_media_id IS NOT DISTINCT FROM $2`,
    [id,contenedor])
}

async function esperarContenedor(id,contenedor,actor,desde) {
  let enviado = false
  try {
    let listo = false
    for (let i=0; i<40; i++) {
      await pausa(i<6 ? 5000 : 12000)
      const st = await graph(contenedor,{fields:'status_code'})
      if (st.status_code==='FINISHED') { listo=true; break }
      if (['ERROR','EXPIRED'].includes(st.status_code)) break
    }
    if (!listo || !estadoIG().ig_configurado) return liberar(id,contenedor)
    const actual = await pool.query(
      `SELECT 1 FROM public.piezas_digitales p, public.servicios s
        JOIN public.mascotas m ON m.id_mascota=s.mascota_id
       WHERE p.id=$1 AND p.estado='PUBLICANDO' AND p.publicacion_media_id=$3 AND ${vigente}`,
      [id,desde,contenedor])
    if (!actual.rowCount) return liberar(id,contenedor)
    enviado = true
    const pub = await graph(CUENTA + '/media_publish',{creation_id:contenedor},true)
    if (!idMeta(pub.id)) throw new Error('Publicación sin confirmar')
    let link = null
    try {
      const {permalink} = await graph(pub.id,{fields:'permalink'})
      if (/^https:\/\/(www\.)?instagram\.com\/(reel|p|tv)\/[\w-]+\/?$/.test(permalink)) link=permalink
    } catch { /* Se conserva el identificador para conciliación manual. */ }
    await pool.query(
      `UPDATE public.piezas_digitales SET estado='PUBLICADO',ig_permalink=$2,
         publicacion_media_id=$3,publicado_auto=true,publicado_por=$4,publicado_en=now(),
         error=NULL,updated_at=now() WHERE id=$1 AND estado='PUBLICANDO' AND publicacion_media_id=$5`,
      [id,link,pub.id,actor,contenedor])
  } catch {
    if (!enviado) return liberar(id,contenedor)
    // Un timeout puede ocultar un éxito. No se debe crear otro Reel al reintentar.
    await pool.query(
      `UPDATE public.piezas_digitales SET error='Verifica el resultado en Instagram antes de registrar el enlace.'
       WHERE id=$1 AND estado='PUBLICANDO' AND publicacion_media_id=$2`,[id,contenedor])
  }
}
