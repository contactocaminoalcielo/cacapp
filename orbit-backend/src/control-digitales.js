import {permisoDigital} from './difusion-digital.js'
// Solo metadatos. Mantener las finalidades y el corte de calidad alineados con
// calidad/reglas.mjs. Este informe no otorga permisos ni modifica la cola.
export const controlSQL = `
WITH cfg AS (
  SELECT valor AS mapa, (SELECT (valor #>> '{}')::timestamptz FROM public.config_operativa
    WHERE modulo='DIGITALES' AND clave='calidad_desde') AS desde
  FROM public.config_operativa WHERE modulo='DIGITALES' AND clave='recordatorios_tipo'
), solicitudes AS (
  SELECT s.id servicio, t.tipo, m.nombre mascota, m.cliente_id, s.created_at alta, cfg.desde,
    s.fecha_imagenes_recibidas fotos, s.estado estado_servicio,
    bool_or(sr.estado='EN_PROCESO') proceso, count(*)>1 duplicado
  FROM cfg CROSS JOIN (VALUES ('VIDEO'),('SHORT'),('MEMORIAL')) t(tipo)
  JOIN public.servicio_recordatorios sr ON sr.recordatorio_id::text=cfg.mapa->>t.tipo
  JOIN public.servicios s ON s.id=sr.servicio_id
  JOIN public.mascotas m ON m.id_mascota=s.mascota_id
  WHERE sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado<>'NA' AND s.estado<>'CANCELADO'
  GROUP BY s.id,t.tipo,m.nombre,m.cliente_id,s.created_at,cfg.desde,s.fecha_imagenes_recibidas,s.estado
), actividad AS (
  SELECT r.*,p.estado,p.aprobado_en,p.publicado_en,p.updated_at,p.control_auto,p.publicado_auto,
    p.aprobado_por,p.publicado_por,p.url_publica,p.ig_permalink,p.publicacion_media_id,p.error,
    CASE WHEN p.estado NOT IN ('GENERANDO','PENDIENTE','ERROR') THEN p.generado_en END generado_en,
    q.estado calidad,q.detalle,q.actualizado,q.externo,
    EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=r.servicio
       AND coalesce(e.estado,'ENVIADO')='ENVIADO') enviado
  FROM solicitudes r
  LEFT JOIN public.piezas_digitales p ON p.servicio_id=r.servicio AND p.tipo=r.tipo
  LEFT JOIN public.calidad_digital q ON q.servicio_id=r.servicio AND q.tipo=r.tipo
)
SELECT d.servicio,d.tipo,d.mascota,d.alta,d.fotos,d.proceso,d.duplicado,d.enviado,d.estado_servicio<>'ENTREGADO' vigente,
  d.alta>=d.desde nuevo,d.estado,d.calidad,d.detalle,d.actualizado,d.updated_at,d.generado_en,
  d.aprobado_en,d.publicado_en,d.error IS NOT NULL fallo,
  coalesce(d.control_auto->>'colaNocturna'='true',false) reserva,
  d.control_auto->'renderSeconds' AS segundos,d.control_auto->'renderAt' AS terminado,
  d.control_auto->'uploadSeconds' AS subida,
  CASE WHEN d.control_auto->>'rescateAnterior'='true' THEN 'anterior'
       WHEN d.control_auto->'foto'->>'reintento'='normalización de foto' THEN 'foto'
       WHEN d.control_auto->'foto'->>'reintento'='la codificación del memorial' THEN 'codificador'
       WHEN d.control_auto->'foto'->>'reintento' IS NOT NULL THEN 'reintento'
       ELSE d.control_auto->>'rescate' END AS rescate,
  coalesce(d.control_auto->'foto'->>'aplicado'='true',false) AS ajustada,
  d.control_auto->'foto'->>'reintento' IS NOT NULL AS recuperada,
  coalesce(d.control_auto->>'segundas','0')<>'0' AS segundas,
  CASE WHEN d.estado='PUBLICADO' THEN coalesce(nullif(d.ig_permalink,''),d.url_publica) END enlace,
  CASE WHEN d.estado='PUBLICADO' THEN
    CASE WHEN d.publicado_por IS NOT NULL OR d.aprobado_por IS NOT NULL OR d.publicado_auto=false THEN 'manual'
      WHEN d.publicado_auto AND d.control_auto->>'agente'='calidad-v1' AND d.control_auto->>'aprobado'='true'
        AND d.control_auto->>'permiso' IS NOT NULL AND d.publicado_en IS NOT NULL AND
          (CASE WHEN d.tipo='MEMORIAL' THEN d.publicacion_media_id IS NOT NULL AND d.control_auto->>'publicar'='true'
                ELSE d.calidad='PUBLICADO' AND d.externo IS NOT NULL END) THEN 'auto'
      ELSE 'desconocido' END
  END origen,
  permiso_actual.id IS NOT NULL permiso,
  CASE WHEN d.estado='PUBLICADO' THEN d.control_auto->>'visibilidad'
    ELSE permiso_actual.visibilidad END visibilidad
FROM actividad d
${permisoDigital({servicio:'d.servicio',cliente:'d.cliente_id',tipo:'d.tipo',alta:'d.alta',desde:'d.desde'})}
WHERE (d.estado_servicio<>'ENTREGADO' AND NOT d.enviado AND
        (d.proceso OR d.alta>=d.desde OR d.estado IS NOT NULL OR d.calidad IS NOT NULL))
   OR greatest(d.generado_en,d.publicado_en,d.actualizado,d.updated_at)>=now()-interval '7 days'
ORDER BY d.alta DESC,d.servicio,d.tipo`

let ultimo=null,consultar=0
export async function ultimoCierre(pool) {
  if(Date.now()>=consultar){
    const result=await pool.query("SELECT valor FROM public.config_operativa WHERE modulo='BALANCE_DIGITALES' ORDER BY clave DESC LIMIT 1")
    ultimo=result.rows[0]?.valor||null
    consultar=Date.now()+60000
  }
  return ultimo
}
export async function controlDigitales(pool) {
  const { rows } = await pool.query(controlSQL)
  return { now: Date.now(), items: rows, ultimo:await ultimoCierre(pool) }
}
