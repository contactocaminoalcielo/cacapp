// Solo pedidos nuevos. El corte de activación se persiste en config_operativa y
// nunca se calcula en cada reinicio. El servicio se vuelve a leer bajo bloqueo.
export const candidatosSQL=`
 SELECT s.id,s.fecha_imagenes_recibidas AS received
 FROM public.servicios s
 JOIN public.mascotas m ON m.id_mascota=s.mascota_id
 LEFT JOIN public.planes p ON p.id=s.plan_id
 JOIN public.servicio_recordatorios r ON r.servicio_id=s.id AND r.recordatorio_id=$1::uuid
 WHERE s.created_at >= $2::timestamptz
   AND s.estado NOT IN ('CANCELADO','ENTREGADO')
   AND s.fecha_imagenes_recibidas IS NOT NULL AND s.fecha_ingreso IS NOT NULL
   AND nullif(btrim(m.nombre),'') IS NOT NULL
   AND (p.codigo IS NULL OR NOT(p.codigo=ANY($3::text[])))
   AND r.origen IS DISTINCT FROM 'REMOVIDO' AND r.estado='EN_PROCESO'
   AND (nullif(r.imagen_cliente_url,'') IS NOT NULL OR r.imagenes_cliente_urls[1] IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM public.piezas_digitales d WHERE d.servicio_id=s.id AND d.tipo='MEMORIAL')
   AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id AND coalesce(e.estado,'ENVIADO')='ENVIADO')
 ORDER BY s.fecha_imagenes_recibidas,s.id`

export function corte(cfg){
  const iso=cfg.herbario_desde
  if(cfg.activo===false||typeof iso!=='string'||!/^\d{4}-\d\d-\d\dT/.test(iso)||!Number.isFinite(Date.parse(iso)))return null
  return iso
}

export function iniciarCola({siguiente,log}){
  let corriendo=false
  async function turno(){
    if(corriendo)return
    corriendo=true
    try{await siguiente()}catch(err){log('[herbario] fallo de cola',err.code||err.name)}
    finally{corriendo=false}
  }
  const timer=setInterval(turno,15000)
  timer.unref()
  void turno()
  return timer
}
