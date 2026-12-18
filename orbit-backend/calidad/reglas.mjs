import {fotoUnica,fechaLarga} from '../memorial/datos.mjs'
import {hash,visiblePet} from '../src/cine-cola.js'

export const motivos={
  privado:'Sin permiso para YouTube. Conservar en revisión privada.',
  calidad:'El montaje tiene advertencias. Revisión humana necesaria.',
  fuente:'Cambió el archivo o la selección de fotos.',
  datos:'Revisar nombre, fecha o datos personales antes de compartir.',
  tecnico:'No se pudo completar el control. Revisar el material.',
}
export function revision(datos,seleccion,resultado,job) {
  const {tipo,mascota,fecha,item,servicio_id,control_auto}=datos
  if(!mascota || !/^[\p{L}\p{M} .’'-]{1,50}$/u.test(mascota.trim()))return motivos.datos
  if(!/^[a-f0-9]{64}$/.test(resultado?.digest||''))return motivos.fuente
  if(tipo==='MEMORIAL'){
    if(datos.mascota_nombre!==mascota||!fechaLarga(fecha)||fechaLarga(fecha)!==datos.fecha_texto)return motivos.datos
    if(!seleccion || control_auto?.item!==item || control_auto?.digest!==resultado.digest || datos.generado_por ||
        Object.keys(datos.ajuste_foto||{}).length)return motivos.calidad
  }else{
    if(resultado.state!=='revisar'||seleccion?.item!==item||seleccion?.service!==servicio_id||seleccion.name.trim()!==mascota.trim())return motivos.fuente
    if(tipo==='VIDEO'){
      if(!visiblePet(job,resultado,datos.especie))return 'Falta verificar la mascota en la película. Generar un nuevo corte.'
      const q=resultado.quality
      if(!job||job.actor||job.approval||job.upload||job.mediaReleased||job.service!==servicio_id||
        job.breed!==(seleccion.raza||null)||resultado.privateOnly!==false||!Array.isArray(resultado.warnings)||resultado.warnings.length||
        !q||!Number.isFinite(resultado.seconds)||resultado.seconds<60||q.samples!==resultado.seconds*2||
        !Number.isFinite(q.rmsDb)||q.rmsDb< -60||!Number.isFinite(q.maxDifference)||q.maxDifference>9)return motivos.calidad
    }else if(tipo!=='SHORT'||!seleccion.ok||resultado.seconds!==24)return motivos.calidad
    const textos=JSON.stringify([seleccion.words,seleccion.qualities,resultado.copy])
    if(/https?:|www\.|@|(?:\d[\s.-]*){7}|(?:tel[eé]fono|celular|whatsapp|direcci[oó]n|c[eé]dula)\b/i.test(textos))return motivos.datos
  }
  return null
}
export const fuentes=(d)=>fotoUnica([{...d,id:d.item}],d.servicio_id)
export function huella(d,seleccion,r,job){
  return hash(JSON.stringify([d.mascota,d.especie,d.item,d.fecha,d.permiso,d.tipo,d.servicio_id,d.generado_en,
    d.control_auto?.fuente,seleccion,job?.cut,r.digest]))
}
export function originalesValidos(bytes,hashes){
  return Array.isArray(hashes)&&bytes.length===hashes.length&&bytes.length>0&&new Set(hashes).size===hashes.length&&
    bytes.every((b,i)=>hash(b)===hashes[i])
}
export const candidatas=`
SELECT s.id servicio_id, sr.id item, t.tipo, m.nombre mascota, esp.nombre especie,
       to_char(s.fecha_ingreso,'YYYY-MM-DD') fecha,sr.imagen_cliente_url,sr.imagenes_cliente_urls,
       p.id,p.generado_por,p.generado_en,p.mascota_nombre,p.fecha_texto,p.ajuste_foto,p.control_auto,p.archivo_path,
       q.estado previa,q.corte anterior,q.actualizado,
       (SELECT a.id FROM public.autorizaciones_datos a WHERE a.servicio_id=s.id AND a.cliente_id=m.cliente_id
         AND a.origen='PORTAL_FOTOS' AND a.accion='AUTORIZA' AND a.medio='PORTAL_WEB' AND a.politica_version='1.3'
         AND a.created_at>=(cfg.valor #>> '{}')::timestamptz
         AND (CASE WHEN t.tipo='MEMORIAL' THEN 'MEMORIAL_INSTAGRAM' ELSE t.tipo||'_YOUTUBE' END)=ANY(a.finalidades)
         AND NOT EXISTS (SELECT 1 FROM public.autorizaciones_datos b WHERE b.id<>a.id AND b.created_at>=a.created_at AND
          ((b.servicio_id=s.id AND (b.accion='REVOCA' OR b.origen='PORTAL_FOTOS')) OR
           (b.servicio_id IS NULL AND b.cliente_id=m.cliente_id AND b.accion='REVOCA')))
         ORDER BY a.created_at DESC LIMIT 1) permiso
FROM public.config_operativa cfg
JOIN public.config_operativa mapa ON mapa.modulo='DIGITALES' AND mapa.clave='recordatorios_tipo'
CROSS JOIN (VALUES ('MEMORIAL'),('VIDEO'),('SHORT')) t(tipo)
JOIN public.servicio_recordatorios sr ON sr.recordatorio_id::text=mapa.valor->>t.tipo
JOIN public.servicios s ON s.id=sr.servicio_id
JOIN public.mascotas m ON m.id_mascota=s.mascota_id
LEFT JOIN public.especies esp ON esp.id=m.especie_id
LEFT JOIN public.piezas_digitales p ON p.servicio_id=s.id AND p.tipo=t.tipo
LEFT JOIN public.calidad_digital q ON q.servicio_id=s.id AND q.tipo=t.tipo
WHERE cfg.modulo='DIGITALES' AND cfg.clave='calidad_desde'
  AND s.created_at>=(cfg.valor #>> '{}')::timestamptz AND s.created_at<=now()
  AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_imagenes_recibidas IS NOT NULL
  AND sr.origen IS DISTINCT FROM 'REMOVIDO' AND sr.estado='EN_PROCESO'
  AND NOT EXISTS(SELECT 1 FROM public.servicio_recordatorios otro WHERE otro.servicio_id=s.id AND otro.recordatorio_id=sr.recordatorio_id
    AND otro.id<>sr.id AND otro.origen IS DISTINCT FROM 'REMOVIDO' AND otro.estado NOT IN ('NA'))
  AND NOT EXISTS(SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id AND coalesce(e.estado,'ENVIADO')='ENVIADO')
  AND ((t.tipo='MEMORIAL' AND p.estado='GENERADO' AND p.control_auto IS NOT NULL AND p.url_publica IS NULL AND p.ig_permalink IS NULL)
    OR (t.tipo<>'MEMORIAL' AND (p.id IS NULL OR (p.estado='PENDIENTE' AND p.url_publica IS NULL))))
  AND ($1::uuid IS NULL OR s.id=$1) ORDER BY s.created_at,t.tipo`
