import {fail} from './cine-cola.js'

const dia=86400000
const tamano=25
const resultados=['fallo','verificar','revision','privado','publicado']
const fecha=ms=>new Date(ms).toISOString().slice(0,10)
function valida(n){
  if(typeof n!=='string'||!/^20\d\d-\d\d-\d\d$/.test(n)||!Number.isFinite(Date.parse(n))||fecha(Date.parse(n))!==n)
    fail('Selecciona la fecha de inicio de una noche válida.',400)
  return n
}
function filtros(b){
  if(!b||typeof b!=='object'||Array.isArray(b))fail('Revisa los filtros.',400)
  const {noche='',buscar='',estado='',pagina=1}=b
  if(typeof buscar!=='string'||buscar.length>80||!['',...resultados].includes(estado)||
    !Number.isInteger(pagina)||pagina<1||pagina>10000)fail('Revisa los filtros del historial.',400)
  const nombre=buscar.trim().replace(/^#/,'').trim()
  if(noche==='todas'&&nombre.length<2)fail('Escribe al menos dos letras del nombre o el número de pedido.',400)
  if(noche!==''&&noche!=='todas')valida(noche)
  return {noche,nombre,estado,pagina}
}

// Solo se interpolan expresiones SQL constantes. La vista diaria usa el índice
// de noche. El cruce con pedidos activos y entregas se limita a la página visible.
const normal=col=>"translate(lower("+col+"),'áéíóúüñ','aeiouun')"
export function consultaHistorial(todas,buscar){
  return `WITH encontrados AS MATERIALIZED (
    SELECT h.noche,h.servicio_id,h.tipo,h.resultado,h.momento,h.motivo,h.motor,h.corte,h.reconstruido,
      m.nombre AS mascota,s.estado AS servicio_estado,s.fecha_imagenes_recibidas AS fotos
    FROM public.historial_nocturno h
    JOIN public.servicios s ON s.id=h.servicio_id
    JOIN public.mascotas m ON m.id_mascota=s.mascota_id
    WHERE ${todas?"$1::date IS NULL":"h.noche=$1::date"}
    AND ${buscar?`(strpos(${normal('m.nombre')},${normal('$2::text')})>0 OR left(h.servicio_id::text,8)=lower($2))`:"$2::text=''"}
  ), pagina AS (
    SELECT * FROM encontrados WHERE ($3::text='' OR resultado=$3)
    ORDER BY noche DESC,CASE resultado WHEN 'fallo' THEN 1 WHEN 'verificar' THEN 2 WHEN 'revision' THEN 3 WHEN 'privado' THEN 4 ELSE 5 END,
      momento,servicio_id,tipo LIMIT 25 OFFSET $4
  ), filas AS (
    SELECT to_char(h.noche,'YYYY-MM-DD') AS noche,h.servicio_id AS servicio,h.tipo,h.resultado,h.momento,
      h.motivo,h.mascota,h.motor,h.corte,h.reconstruido,
      CASE WHEN p.estado='PUBLICADO' THEN coalesce(nullif(p.ig_permalink,''),p.url_publica) END AS enlace,
      p.estado,p.formato,p.updated_at,p.publicado_en,p.control_auto->>'visibilidad' AS visibilidad,
      q.estado AS calidad,
      EXISTS(SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=h.servicio_id AND coalesce(e.estado,'ENVIADO')='ENVIADO') AS enviado,
      CASE WHEN h.resultado='fallo' THEN
        h.servicio_estado NOT IN ('CANCELADO','ENTREGADO') AND h.fotos IS NOT NULL
        AND p.publicacion_media_id IS NULL AND p.url_publica IS NULL AND p.ig_permalink IS NULL
        AND coalesce(q.estado,'') NOT IN ('SUBIENDO','PUBLICADO','VERIFICAR','APROBADO')
        AND (SELECT count(*)=1 AND bool_and(sr.estado='EN_PROCESO') FROM public.servicio_recordatorios sr
          JOIN public.config_operativa cfg ON cfg.modulo='DIGITALES' AND cfg.clave='recordatorios_tipo'
            AND cfg.valor->>h.tipo=sr.recordatorio_id::text
          WHERE sr.servicio_id=h.servicio_id AND sr.origen IS DISTINCT FROM 'REMOVIDO')
        AND NOT EXISTS(SELECT 1 FROM public.historial_nocturno nuevo WHERE nuevo.servicio_id=h.servicio_id
          AND nuevo.tipo=h.tipo AND nuevo.noche>h.noche)
      ELSE false END AS vigente
    FROM pagina h
    LEFT JOIN public.piezas_digitales p ON p.servicio_id=h.servicio_id AND p.tipo=h.tipo
    LEFT JOIN public.calidad_digital q ON q.servicio_id=h.servicio_id AND q.tipo=h.tipo
  ) SELECT
    (SELECT jsonb_object_agg(resultado,n) FROM (SELECT resultado,count(*) AS n FROM encontrados GROUP BY resultado) a) AS totales,
    (SELECT json_agg(f ORDER BY f.noche DESC,CASE resultado WHEN 'fallo' THEN 1 WHEN 'verificar' THEN 2 WHEN 'revision' THEN 3 WHEN 'privado' THEN 4 ELSE 5 END,
      f.momento,f.servicio,f.tipo) FROM filas f) AS filas,
    (SELECT sum((g.value->>'fallidos')::int)::int FROM public.config_operativa c
      CROSS JOIN LATERAL jsonb_each(c.valor->'grupos') g
      WHERE c.modulo='BALANCE_DIGITALES' AND c.clave=to_char($1::date+1,'YYYY-MM-DD')) AS fallos`
}

async function presentar(row,jobs){
  const {motor,corte,vigente,updated_at,formato,...item}=row
  if(item.resultado!=='fallo'||!vigente||item.enviado)return item
  if(item.tipo==='MEMORIAL'){
    if(item.estado==='ERROR'&&Date.parse(updated_at)===Date.parse(item.momento))
      item.retry={path:'generar',body:{servicio_id:item.servicio,formato,fallido:true}}
    return item
  }
  if((item.estado&&item.estado!=='PENDIENTE')||!/^[a-f0-9]{64}$/.test(motor||''))return item
  if(item.tipo==='SHORT'){
    item.retry={path:'shorts/'+motor+'/generar',id:motor}
    return item
  }
  // Solo los fallos aún activos de esta página necesitan los dos JSON de su corte.
  try{
    const {job,result}=await jobs.load(motor)
    if(!job||job.service!==item.servicio||job.upload||job.approval||job.mediaReleased)return item
    if(job.cut!==corte){
      item.posterior=result?.state==='revisar'?'Corte nuevo':result?.state==='error'?'Nuevo intento fallido':'En cola o en proceso'
    }else if(result?.anterior && result?.state!=='error'){
      item.posterior=result.state==='revisar'?'Recuperado en privado':'Recuperación en curso'
    }else if(result?.state==='error'&&!result.digest){
      if(result.rescates && /3D ni retrato|foto ilegible|rostro|rostros|Cambió un original/i.test(result.error||'')){
        item.posterior='Revisión automática agotada. Comprueba la raza y las fotos.'
        return item
      }
      item.retry={path:'cine/'+motor+'/generar',body:{choice:job.choice==='lectura'?'lectura':'normal',cut:corte,fallido:true}}
    }
  }catch{item.posterior='Estado actual sin confirmar'}
  return item
}

export async function historial(pool,jobs,body){
  const {noche,nombre,estado,pagina}=filtros(body)
  const todas=noche==='todas'
  const {rows:[limites]}=await pool.query(`SELECT min(clave) AS desde,max(clave) AS hasta
    FROM public.config_operativa WHERE modulo='BALANCE_DIGITALES' AND clave ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'`)
  if(!limites.hasta)return {filas:[],totales:{},ultima:null}
  // El agregado tiene la fecha de cierre. La persona elige la de apertura.
  const primera=fecha(Date.parse(limites.desde)-dia),ultima=fecha(Date.parse(limites.hasta)-dia)
  const diaElegido=todas?null:noche||ultima
  const args=[diaElegido,nombre,estado,(pagina-1)*tamano]
  const {rows:[r]}=await pool.query(consultaHistorial(todas,!!nombre),args)
  const totales=r.totales||{}
  const faltantes=!todas&&!nombre?Math.max(0,(r.fallos||0)-(totales.fallo||0)):0
  const filas=await Promise.all((r.filas||[]).map(row=>presentar(row,jobs)))
  return {primera,ultima,noche:diaElegido||'todas',pagina,tamano,totales,filas,faltantes,cerrada:todas||r.fallos!=null}
}
