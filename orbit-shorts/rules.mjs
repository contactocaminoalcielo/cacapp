import {createHash} from 'node:crypto'
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export const version='galeria-continua-1'
export const sql=`
SELECT s.id as service,sr.id as item,trim(m.nombre) AS name,s.fecha_imagenes_recibidas as received,
 sr.imagenes_cliente_urls AS urls,r.max_fotos AS expected,
 count(*) over(partition by s.id) as copies,
 (SELECT to_jsonb(v.datos_cliente)->'Cualidad' FROM servicio_recordatorios v
   WHERE v.servicio_id=s.id AND v.recordatorio_id::text=c.valor->>'VIDEO'
   AND v.origen IS DISTINCT FROM 'REMOVIDO'
   ORDER BY v.id LIMIT 1) as qualities
FROM public.config_operativa c
JOIN public.recordatorios r ON r.id::text=c.valor->>'SHORT'
JOIN public.servicio_recordatorios sr ON sr.recordatorio_id=r.id
JOIN public.servicios s ON s.id=sr.servicio_id
JOIN public.mascotas m ON m.id_mascota=s.mascota_id
WHERE c.modulo='DIGITALES' AND c.clave='recordatorios_tipo'
 AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado='EN_PROCESO'
 AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_imagenes_recibidas IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.piezas_digitales p WHERE p.servicio_id=s.id
   AND p.tipo='SHORT' AND (p.estado<>'PENDIENTE' OR p.url_publica IS NOT NULL))
 AND NOT EXISTS(SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id
   AND coalesce(e.estado,'ENVIADO')='ENVIADO')
ORDER BY received,sr.id`
// El historial incluye entregados que ya no aparecen en la lista de trabajo.
// Nunca devolver rutas de archivos, fotos ni datos de contacto aquí.
export const publicadosSQL=`
SELECT p.servicio_id AS service, coalesce(nullif(trim(p.mascota_nombre),''),m.nombre) AS name,
       trim(p.url_publica) AS url, p.publicado_en AS published,
       to_char(s.fecha_imagenes_recibidas,'YYYY-MM-DD') AS received,
       EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=p.servicio_id
               AND coalesce(e.estado,'ENVIADO')='ENVIADO') AS sent
FROM public.piezas_digitales p
JOIN public.servicios s ON s.id=p.servicio_id
JOIN public.mascotas m ON m.id_mascota=s.mascota_id
WHERE p.tipo='SHORT' AND p.estado='PUBLICADO' AND s.estado<>'CANCELADO'
  AND nullif(trim(p.url_publica),'') IS NOT NULL
ORDER BY p.publicado_en DESC NULLS LAST, s.fecha_imagenes_recibidas DESC NULLS LAST, p.id`
export function valid(p){
 const prefix='https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'+p.service+'/'+p.item+'/'
 return !!p.name && p.name.length<=100 && +p.copies===1 && p.expected===3 &&
 Array.isArray(p.urls) && p.urls.length===3 && p.urls.every(u=>typeof u==='string' &&
 u.startsWith(prefix) && /^[-\w.]+$/.test(u.slice(prefix.length)) && !['.','..'].includes(u.slice(prefix.length)))
}
export function identify(p){
 const qualities=Array.isArray(p.qualities)?p.qualities.filter(x=>typeof x==='string'&&x.length<100).slice(0,5):[]
 const id=sha(JSON.stringify([version,p.service,p.item,p.name,p.urls,qualities]))
 return {...p,id,qualities,ok:valid(p)}
}
export function auto(p,start){
 return p.ok && Number.isFinite(Date.parse(start)) && new Date(p.received).getTime()>=Date.parse(start)
}
