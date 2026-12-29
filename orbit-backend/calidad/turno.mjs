// Globalmente hay un solo encargo válido. El agente nunca selecciona otro
// servicio por cuenta propia. El resultado del proveedor se relee de la base.
export async function ejecutarCalidad(orden,{db,servicio,datos,procesar}) {
  const {servicio_id,tipo,item_id,motor,fase}=orden
  const candidatas=(await servicio(servicio_id)).filter(d=>d.tipo===tipo && d.item===item_id)
  if(candidatas.length!==1)return {estado:'PENDIENTE',motivo:'Revisar elegibilidad de la pieza, configuración de Calidad y selección de fotos.'}
  const d=candidatas[0]
  if(['VERIFICAR','SUBIENDO','PUBLICADO'].includes(d.previa))
    return {estado:'REVISION',motivo:'Ya existe un intento de publicación. Conciliar el canal antes de continuar.'}
  const o=await datos(d)
  if(!o)return {estado:'ERROR',motivo:'El motor no entregó un corte listo para revisar. Consulta el informe del motor.'}
  if(tipo!=='MEMORIAL' && (!motor || (tipo==='VIDEO'?o.job?.cut:o.sel?.id)!==motor))
    return {estado:'REVISION',motivo:'Cambió el corte entre la solicitud y la entrega del motor.'}
  if(fase==='COMPROBAR')return {estado:'GENERADO',motivo:'El motor confirmó el corte y su identidad.'}
  // No confundir una carga, una aprobación o un enlace privado de la familia
  // con publicación. procesar valida permiso, huella y visibilidad hasta el final.
  await procesar(d,o)
  const {rows:[r]}=await db.query(`SELECT q.estado, q.detalle, p.estado AS pieza,
    p.url_publica, p.publicado_en, p.control_auto->>'visibilidad' AS visibilidad, q.externo
    FROM public.calidad_digital q LEFT JOIN public.piezas_digitales p
      ON p.servicio_id=q.servicio_id AND p.tipo=q.tipo
    WHERE q.servicio_id=$1 AND q.tipo=$2 AND q.corte=$3`,[servicio_id,tipo,o.corte])
  if(!r)return {estado:'REVISION',motivo:'No se pudo verificar el resultado de Calidad para este corte.'}
  if(r.estado==='PRIVADO')return {estado:'REVISION',motivo:'No hay permiso de difusión vigente. La pieza se conserva en privado.'}
  if(r.estado==='REVISION')return {estado:'REVISION',motivo: r.detalle?.startsWith('YouTube pendiente')
    ?'Canal de YouTube pendiente de conexión. No se publicó el corte.'
    :'Revisa las observaciones de Calidad en Digitales antes de publicar.'}
  if(tipo==='MEMORIAL' && r.estado==='APROBADO' && r.pieza==='APROBADO' && d.permiso)
    return {estado:'APROBADO',motivo:'Calidad confirmó el memorial y el permiso de Instagram.'}
  if(tipo!=='MEMORIAL' && r.estado==='PUBLICADO' && r.pieza==='PUBLICADO' && r.publicado_en &&
     ['public','unlisted'].includes(r.visibilidad) && r.visibilidad===d.visibilidad &&
     /^[\w-]{11}$/.test(r.externo) && r.url_publica==='https://www.youtube.com/watch?v='+r.externo)
    return {estado:'PUBLICADO',motivo:r.visibilidad==='public'?'YouTube público verificado.':'YouTube no listado verificado según el permiso de la familia.'}
  return {estado:'REVISION',motivo:'Publicación sin confirmar. Verifica el destino antes de repetir la carga.'}
}
