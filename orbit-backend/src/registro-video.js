// Solo VIDEO procedente del Estudio. No reemplaza la edición manual de Digitales.
import { createHash } from 'node:crypto'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const digest = /^[a-f0-9]{64}$/
const youtube = /^https:\/\/www\.youtube\.com\/watch\?v=[a-zA-Z0-9_-]{11}$/

// Misma representación que json.dumps(..., sort_keys=True, ensure_ascii=False) en bandeja.py.
function canonical(x) {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(', ') + ']'
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(k =>
    JSON.stringify(k) + ': ' + canonical(x[k])).join(', ') + '}'
  return JSON.stringify(x)
}
export const huellaSeleccion = row => createHash('sha256').update(canonical(row)).digest('hex')

export const consultaSeleccion = `
  SELECT row_to_json(sel) AS pedido FROM (
    SELECT s.id AS service, sr.id AS item, m.nombre AS name, r.campos_texto AS fields,
           sr.imagenes_cliente_urls AS urls, sr.datos_cliente AS words, r.max_fotos AS expected,
           1 AS copies, s.fecha_imagenes_recibidas AS received
      FROM public.config_operativa c
      JOIN public.recordatorios r ON r.id::text=c.valor->>'VIDEO'
      JOIN public.servicio_recordatorios sr ON sr.recordatorio_id=r.id
      JOIN public.servicios s ON s.id=sr.servicio_id
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
     WHERE s.id=$1 AND c.modulo='DIGITALES' AND c.clave='recordatorios_tipo'
       AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado='EN_PROCESO'
       AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_imagenes_recibidas IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id
         AND coalesce(e.estado,'ENVIADO')='ENVIADO')
     FOR UPDATE OF s,sr,m
  ) sel`

const conflict = { status:409, body:{error:'Verifica si el pedido cambió, se envió o ya tiene otro video.'} }
const done = pieza => ({status:200,body:{ok:true,pieza}})

export async function registrarVideoEstudio(pool, actor, input) {
  const {service,item,url,revision,privacy,approved,deliver}=input || {}
  if (![service,item,actor].every(x=>typeof x==='string' && uuid.test(x)) ||
      typeof url!=='string' || !youtube.test(url) || !digest.test(revision || '') ||
      approved!==true || deliver!==true || privacy!=='unlisted')
    return {status:422,body:{error:'Revisa el servicio, la versión aprobada y el enlace oculto.'}}
  const db=await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query("SET LOCAL lock_timeout = '4s'")
    // Las operaciones concurrentes del Estudio sobre el mismo video se serializan.
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[url])
    const current=await db.query(consultaSeleccion,[service])
    const {rows}=await db.query(`SELECT id,servicio_id,tipo,estado,url_publica FROM public.piezas_digitales
      WHERE tipo='VIDEO' AND (servicio_id=$1 OR url_publica=$2) FOR UPDATE`,[service,url])
    const matching=await db.query(`SELECT estado FROM public.estudio_entregas
      WHERE servicio_id=$1 AND revision=$2 AND item_id=$3 AND video_url=$4`,[service,revision,item,url])
    if(matching.rowCount===1 && rows.length===1 && rows[0].servicio_id===service && rows[0].url_publica===url && rows[0].estado==='PUBLICADO'){
      await db.query('COMMIT')
      return done(rows[0])
    }
    const row=current.rows[0]?.pedido
    if (current.rows.length!==1 || row?.item!==item || huellaSeleccion(row)!==revision ||
        rows.some(r=>r.servicio_id!==service || r.estado!=='PENDIENTE' || r.url_publica!==null)){
      await db.query('ROLLBACK')
      return conflict
    }
    const inserted=await db.query(`INSERT INTO public.piezas_digitales AS p
        (servicio_id,tipo,plataforma,estado,mascota_nombre,formato,url_publica,publicado_auto,publicado_por,publicado_en)
        VALUES ($1,'VIDEO','YOUTUBE','PUBLICADO',$2,NULL,$3,true,$4,now())
        ON CONFLICT (servicio_id,tipo) DO UPDATE SET estado='PUBLICADO', plataforma='YOUTUBE',
          url_publica=EXCLUDED.url_publica, publicado_auto=true, publicado_por=EXCLUDED.publicado_por,
          publicado_en=now(), updated_at=now(), error=NULL
        WHERE p.estado='PENDIENTE' AND p.url_publica IS NULL
        RETURNING id,servicio_id,tipo,estado,url_publica`,[service,row.name,url,actor])
    if (!inserted.rowCount){await db.query('ROLLBACK');return conflict}
    await db.query(`INSERT INTO public.estudio_entregas(servicio_id,item_id,revision,video_url,aprobado_por)
      VALUES ($1,$2,$3,$4,$5)`,[service,item,revision,url,actor])
    await db.query('COMMIT')
    return done(inserted.rows[0])
  } catch (err) {
    await db.query('ROLLBACK').catch(()=>{})
    throw err
  } finally { db.release() }
}

// Solo el planificador existente dispara este recorrido. No se leen pedidos históricos.
export async function despacharEstudio(pool, preparar, enviar, {dryRun=false,limite=5}={}) {
  const report={ok:true,activo:true,modo:'estudio',dry_run:dryRun,candidatos:0,enviados:0,errores:[]}
  const db=await pool.connect()
  let locked=false
  const setState=async (id,state,from)=>db.query(`UPDATE public.estudio_entregas
      SET estado=$2,actualizado=now() WHERE servicio_id=$1 AND estado=$3 RETURNING servicio_id`,[id,state,from])
  try {
    locked=(await db.query("SELECT pg_try_advisory_lock(hashtext('orbit:digitales:envio-automatico')) AS ok")).rows[0].ok
    if(!locked)return {...report,omitido:'Ya hay una corrida activa'}
    // Si el proceso se interrumpió entre la llamada al proveedor y la evidencia,
    // nunca se reintenta a ciegas.
    if(!dryRun)await db.query("UPDATE public.estudio_entregas SET estado='REVISAR', actualizado=now() WHERE estado='ENVIANDO'")
    const {rows}=await db.query("SELECT * FROM public.estudio_entregas WHERE estado='ESPERA' ORDER BY actualizado,servicio_id LIMIT 40")
    for(const item of rows){
      if(report.candidatos>=limite)break
      const id=item.servicio_id
      let from='ESPERA'
      try {
        const current=await db.query(consultaSeleccion,[id])
        const row=current.rows[0]?.pedido
        if(current.rows.length!==1 || row?.item!==item.item_id || huellaSeleccion(row)!==item.revision)
          throw new Error('Revisar vigencia del pedido')
        const prep=await preparar({servicioId:id})
        if(!prep.ok && prep.status===422 && prep.error?.startsWith('Faltan piezas por publicar')){
          if(!dryRun)await setState(id,'ESPERA','ESPERA')
          continue
        }
        if(!prep.ok || !prep.enlaces.some(x=>x.tipo==='VIDEO' && x.url===item.video_url))
          throw new Error('Revisar destinatario, plantilla o piezas')
        report.candidatos++
        if(dryRun)continue
        if(!(await setState(id,'ENVIANDO','ESPERA')).rowCount)continue
        from='ENVIANDO'
        const r=await enviar({servicioId:id,personalId:item.aprobado_por,videoEsperado:item.video_url})
        if(r.status!==200 || !r.body?.ok)throw new Error('Envío sin confirmar')
        await setState(id,'ENVIADO',from)
        report.enviados++
      } catch {
        report.ok=false
        report.errores.push({servicio_id:id,error:'Revisión necesaria. No reenviar sin comprobar la evidencia.'})
        if(!dryRun)await setState(id,'REVISAR',from)
      }
    }
    return report
  } finally {
    if(locked)await db.query("SELECT pg_advisory_unlock(hashtext('orbit:digitales:envio-automatico'))").catch(()=>{})
    db.release()
  }
}
