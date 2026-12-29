import {lote} from '../../memorial/noche.mjs'
import {encolar} from './cola.js'

const agente={VIDEO:'Cine',SHORT:'Galería',MEMORIAL:'Herbario'}
const youtube=/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/
const instagram=/^https:\/\/(?:www\.)?instagram\.com\/(?:reel|p|tv)\/[\w-]+\/?$/
const salida=(estado,motivo,extras={})=>({estado,motivo,...extras})
const faltante=motivo=>salida('PENDIENTE',motivo,{continuar:true})
const revision=motivo=>salida('REVISION',motivo)
const enEspera=(motivo,extras)=>salida('ESPERA',motivo,extras)
const nombreMotor=tipo=>tipo==='VIDEO'?'Cine':'Galería'
const piezas=`
  SELECT sr.id AS item_id,s.id AS servicio_id,t.tipo, a.fecha, s.fecha_imagenes_recibidas AS recibida,
    count(*) OVER(PARTITION BY s.id,t.tipo)::int copias,
    coalesce(cardinality(sr.imagenes_cliente_urls),0) fotos,
    nullif(sr.imagen_cliente_url,'') IS NOT NULL AS portada,
    d.id,d.estado,d.aprobado_en,d.aprobado_por,d.generado_por,d.generado_en,d.formato,
    d.url_publica,d.publicado_en,d.ig_permalink,d.publicacion_media_id,d.error IS NOT NULL AS fallo,
    d.control_auto->>'version' AS reserva,d.control_auto->>'visibilidad' AS visibilidad,
    d.control_auto->>'publicar' = 'true' AS difundir,
    q.estado AS calidad,q.externo
  FROM public.config_operativa cfg
  CROSS JOIN (VALUES('VIDEO'),('MEMORIAL'),('SHORT')) AS t(tipo)
  JOIN public.servicio_recordatorios sr ON sr.recordatorio_id::text=cfg.valor->>t.tipo
  JOIN public.servicios s ON s.id=sr.servicio_id
  LEFT JOIN public.studio_noche_recepciones a ON a.servicio_id=s.id
  LEFT JOIN public.piezas_digitales d ON d.servicio_id=s.id AND d.tipo=t.tipo
  LEFT JOIN public.calidad_digital q ON q.servicio_id=s.id AND q.tipo=t.tipo
  WHERE cfg.modulo='DIGITALES' AND cfg.clave='recordatorios_tipo'
    AND s.fecha_imagenes_recibidas IS NOT NULL AND s.estado NOT IN ('CANCELADO','ENTREGADO')
    AND sr.estado='EN_PROCESO' AND sr.origen IS DISTINCT FROM 'REMOVIDO'
    AND NOT EXISTS (SELECT 1 FROM public.digitales_envios e WHERE e.servicio_id=s.id AND coalesce(e.estado,'ENVIADO')='ENVIADO')`

// La fecha original de recepción solo contiene el día. El trigger de la 274
// registra la primera entrega nueva con hora real. De antes se admite solo
// trabajo explícitamente pendiente en el motor o una reserva del empleado.
export async function listarDigitales(db,desde,{videos,shorts}={}) {
  const colas=[...(videos||[]),...(shorts||[])]
  const ids=[...new Set(colas.map(j=>j.lote))]
  const {rows}=await db.query(piezas+`
    AND (a.fecha >= $1::timestamptz OR
      (t.tipo='MEMORIAL' AND d.estado='PENDIENTE' AND d.control_auto->>'colaNocturna'='true')
      OR (cardinality($2::text[])>0 AND encode(sha256(convert_to(s.id::text,'UTF8')),'hex')=ANY($2::text[])))
    AND (d.id IS NULL OR d.estado='PENDIENTE') AND d.url_publica IS NULL AND d.ig_permalink IS NULL
    ORDER BY a.fecha,s.id,sr.id`,[desde,ids])
  const unicos=new Set()
  const ordenes=[]
  for (const p of rows) {
    const clave=p.servicio_id+'/'+p.tipo
    if(unicos.has(clave))continue
    unicos.add(clave)
    const aviso=colas.find(j=>j.tipo===p.tipo && j.lote===lote(p.servicio_id))
    if(!p.fecha && !aviso && !p.reserva)continue
    const datos={}
    if(aviso)datos.motor=aviso.id
    if(p.reserva)datos.reserva=p.reserva
    if(!p.fecha)datos.anterior=true
    // Los motores antiguos también anuncian rescates sin intervención del
    // equipo. No cobrar ni renderizar un histórico por ese aviso aislado.
    const revisar=datos.anterior && !p.reserva
    ordenes.push({servicio_id:p.servicio_id,item_id:p.item_id,tipo:p.tipo,
      fecha:p.fecha||new Date(aviso?.fecha??p.recibida),agente:agente[p.tipo],datos,
      ...(revisar?faltante('Aviso de un servicio anterior. Confirma el pedido manual antes de procesarlo en privado.'):{} )})
  }
  return ordenes
}

// Un corte nuevo pedido desde la bandeja puede reactivar una incidencia. Un
// mismo aviso repetido no es un mandato de reintento.
export async function sincronizarDigitales(db,ordenes) {
  const externas=ordenes.filter(x=>x.datos.motor || x.datos.reserva)
  if(!externas.length)return
  const {rows}=await db.query(`SELECT item_id,datos FROM public.studio_noche_piezas
    WHERE tipo IN ('VIDEO','SHORT','MEMORIAL') AND estado IN ('PENDIENTE','ERROR','REVISION')
      AND item_id=ANY($1::text[])`,[externas.map(x=>x.item_id)])
  const anteriores=new Map(rows.map(p=>[p.item_id,p.datos]))
  for (const pieza of externas) {
    const previa=anteriores.get(pieza.item_id)
    if(!previa || pieza.datos.anterior && !pieza.datos.reserva)continue
    const {motor,reserva}=pieza.datos
    if((motor && motor!==previa.motor) || (reserva && reserva!==previa.reserva)){
      await encolar(db,[{...pieza,manual:true}])
    }
  }
}

async function estadoActual(db,tarea){
  const {rows}=await db.query(piezas+' AND s.id=$1 AND t.tipo=$2',[tarea.servicio_id,tarea.tipo])
  return rows.length===1 && rows[0].item_id===(tarea.datos.linea||tarea.item_id)?rows[0]:null
}

export function publicado(p) {
  if(p.estado!=='PUBLICADO')return null
  const ig=p.tipo==='MEMORIAL'
  const enlace=ig?p.ig_permalink:p.url_publica
  if(!p.publicado_en||!(ig?instagram:youtube).test(enlace||''))return revision('Enlace sin confirmar. Verifica la publicación en el canal antes de repetirla.')
  if(['SUBIENDO','VERIFICAR'].includes(p.calidad) || (!ig && p.visibilidad && !['public','unlisted'].includes(p.visibilidad)))
    return revision('La carga o la visibilidad no están confirmadas por el canal.')
  if(!ig && p.calidad==='PUBLICADO' && (!p.externo || !enlace.endsWith('='+p.externo)))
    return revision('Verifica el identificador de YouTube. El enlace no coincide con el control.')
  const destino=ig?'Instagram':p.visibilidad==='unlisted'?'YouTube no listado':'YouTube'
  return salida('PUBLICADO',destino+' confirmado.',{enlace,agente:ig?'Instagram':'YouTube'})
}

async function solicitarControl(db,tarea,fase,motor,ahora) {
  const manual=!!tarea.datos.cine
  const responsable=manual || (fase==='COMPROBAR' && tarea.tipo==='VIDEO')?'Cine':fase==='COMPROBAR'?'Validación de corte':tarea.tipo==='MEMORIAL'?'Calidad':'Calidad y YouTube'
  const motivo=manual?'Comprobando la publicación manual de Cine.':fase==='COMPROBAR'?
    'Verificando el archivo final del motor.':tarea.tipo==='MEMORIAL'?
    'Validando el corte y el permiso de Instagram.':'Validando el corte, la autorización y el procesamiento de YouTube.'
  const {rows:[c]}=await db.query('SELECT * FROM public.studio_noche_control WHERE tarea_id=$1',[tarea.id])
  const mismo=c && c.fase===fase && c.motor===(motor||null)
  const reanudar=mismo && tarea.estado==='COLA' && tarea.actor &&
    (c.estado==='PENDIENTE'||(c.estado==='SOLICITADO'&&ahora-new Date(c.solicitado_en)>90000))
  if(mismo && !reanudar) {
    if(c.estado==='SOLICITADO')return ahora-new Date(c.solicitado_en)>90000 ?
      faltante('No llegó respuesta del agente de '+responsable+'. Verifica su estado.') : enEspera(motivo)
    // Recobramos el flock. Un EN_CURSO sin dueño es una interrupción. Ni
    // Calidad ni Cine despachan procesos que continúen al cerrar el candado.
    if(c.estado==='EN_CURSO')return revision('Control interrumpido. Verifica si se publicó antes de continuar.')
    if(c.estado==='GENERADO')return salida('LISTO',c.motivo)
    if(c.estado==='PUBLICADO')return publicado(await estadoActual(db,tarea)||{})||revision('Falta confirmar el enlace en Digitales.')
    return salida(c.estado,c.motivo)
  }
  if(c && !reanudar && ['EN_CURSO','SOLICITADO'].includes(c.estado))return revision('Quedó un control anterior sin resolver.')
  await db.query(`INSERT INTO public.studio_noche_control(tarea_id,servicio_id,item_id,tipo,motor,estado,fase,motivo)
    VALUES($1,$2,$3,$4,$5,'SOLICITADO',$6,$7)
    ON CONFLICT(tarea_id) DO UPDATE SET estado='SOLICITADO',motor=excluded.motor,
    fase=excluded.fase,motivo=excluded.motivo,solicitado_en=clock_timestamp(),actualizado_en=clock_timestamp()`,
    [tarea.id,tarea.servicio_id,tarea.datos.linea||tarea.item_id,tarea.tipo,motor||null,fase,motivo])
  return enEspera(motivo,{agente:responsable})
}

export async function motorExterno(db,tarea,p,ctx){
  const {ahora,otorgar}=ctx
  const {tipo,datos}=tarea
  const lista=tipo==='VIDEO'?ctx.videos:ctx.shorts
  const nombre=nombreMotor(tipo)
  if(p.fotos!==(tipo==='VIDEO'?5:3))return revision('Revisa la cantidad de fotos confirmadas para '+nombre+'.')
  const huella=lote(tarea.servicio_id)
  if(lista==null)return faltante('Falta el informe de '+nombre+'. Se conserva el trabajo en el motor.')
  const coincidencias=lista.filter(x=>x.lote===huella && x.tipo===tipo)
  if(coincidencias.length>1)return revision('Hay varios cortes en espera para la misma pieza. Revisa la selección.')
  const actual=coincidencias[0]
  if(tarea.estado==='EN_CURSO' && (!datos.motor || actual))
    return revision('Turno interrumpido. Comprueba el corte en el motor antes de volver a solicitarlo.')
  if(!actual) {
    if(datos.motor)return solicitarControl(db,tarea,'COMPROBAR',datos.motor,ahora)
    // Las bandejas preparan el material cada 60/300 segundos. Ceder el
    // turno a otro servicio aquí adelantaría el resto de la mascota.
    if(ahora-new Date(tarea.iniciado_en)<7*60000)
      return enEspera('Esperando que '+nombre+' confirme las fotos y textos de esta pieza.')
    return faltante('El motor de '+nombre+' no recibió la selección. Revisa los insumos y la bandeja.')
  }
  if(datos.motor && actual.id!==datos.motor)return revision('La selección del motor cambió. Revisa el nuevo corte.')
  if(datos.otorgado && ahora-datos.otorgado>180000 && !(tarea.estado==='COLA' && tarea.actor))
    return faltante('El motor no confirmó el inicio de este corte. Revisa su conexión.')
  // Tras un reinicio se debe poder buscar ese mismo resultado incluso si
  // el motor ya retiró el aviso de pendientes antes de recuperar la API.
  const primerPase=!datos.otorgado || tarea.estado==='COLA'
  if(primerPase)await db.query(`UPDATE public.studio_noche_piezas SET datos=datos||$2::jsonb
    WHERE id=$1 AND estado IN ('EN_CURSO','ESPERA')`,[tarea.id,{motor:actual.id,otorgado:ahora}])
  const autorizado=await otorgar({tipo,lote:huella,id:actual.id})
  if(autorizado===false)return enEspera('Falta tiempo o capacidad para iniciar el render. Se conserva el turno.')
  return enEspera('Esperando el cierre del render de '+nombre+'.',
    primerPase?{datos:{motor:actual.id,otorgado:ahora},agente:nombre}:{})
}

async function generarMemorial(db,tarea,p,ctx){
  if(p.estado==='GENERADO'||p.estado==='APROBADO')return salida('LISTO','Memorial generado y conservado.')
  if(tarea.estado==='EN_CURSO')return revision('Render interrumpido. Verifica el memorial antes de repetir.')
  if(p.estado && p.estado!=='PENDIENTE')return revision('Revisa el estado del render de Herbario. No se lanzó otra generación.')
  if(!p.portada && !p.fotos)return revision('Falta la foto del memorial.')
  const {rows:[config]}=await db.query(`SELECT valor FROM public.config_operativa WHERE modulo='MEMORIAL' AND clave='activo'`)
  if(config?.valor===false)return faltante('Herbario está en pausa.')
  let control_auto
  if(p.reserva){
    const {rows:[pieza]}=await db.query(`SELECT control_auto FROM public.piezas_digitales WHERE id=$1`,[p.id])
    if(pieza?.control_auto?.version!==p.reserva)return revision('Cambió el encuadre reservado.')
    control_auto=pieza.control_auto
  }
  const ejecutar=ctx.ejecutarMemorial||(await import('../digitales.js')).ejecutarMemorial
  await ctx.progreso?.({agente:'Herbario',motivo:'Renderizando el memorial de esta mascota.'})
  const hecho=await ejecutar({id:tarea.servicio_id,control_auto,generado_por:p.generado_por,formato:p.formato})
  const final=await estadoActual(db,tarea)
  if(final?.estado==='GENERADO')return salida('LISTO','Herbario terminó el render.')
  return hecho?salida('ERROR','No se confirmó el cierre del render de Herbario.'):revision('Revisa la fecha, foto, plan y activación del memorial.')
}

export async function ejecutarDigital(db,tarea,ctx){
  const p=await estadoActual(db,tarea)
  if(!p)return revision('La línea cambió, se retiró, se entregó o tiene otra selección. No se automatizó.')
  const {datos,tipo}=tarea
  if(datos.cine)return solicitarControl(db,tarea,'PUBLICAR','cine:'+datos.cine,ctx.ahora)
  const hecho=publicado(p)
  if(hecho)return hecho
  if(p.estado==='PUBLICANDO'||p.publicacion_media_id||p.url_publica||p.ig_permalink||['VERIFICAR','SUBIENDO','PUBLICADO'].includes(p.calidad))
    return revision('Existe una carga anterior. Conciliar el resultado antes de repetirla.')
  if(tarea.fase==='GENERAR' && datos.anterior && !datos.reserva && !tarea.actor)
    return faltante('Verifica el corte histórico antes de solicitar un render privado.')
  if(tarea.fase==='GENERAR')return tipo==='MEMORIAL'?generarMemorial(db,tarea,p,ctx):motorExterno(db,tarea,p,ctx)
  if(datos.anterior && !datos.ig)return revision('Corte de la cola anterior. Revisar antes de publicar.')
  if(tipo!=='MEMORIAL')return solicitarControl(db,tarea,'PUBLICAR',datos.motor,ctx.ahora)
  if(p.estado==='GENERADO'){
    if(p.generado_por)return revision('Memorial solicitado manualmente. Falta revisión humana.')
    const control=await solicitarControl(db,tarea,'PUBLICAR',null,ctx.ahora)
    return control.estado==='APROBADO'?enEspera('Comprobando la aprobación del memorial.'):control
  }
  if(p.estado!=='APROBADO' || p.fallo || (!datos.ig && (p.aprobado_por||!p.difundir)))
    return revision('Revisar aprobación, permiso de Instagram y resultado del corte privado.')
  if(tarea.estado==='EN_CURSO')return revision('Publicación interrumpida. Confirma el resultado del memorial antes de continuar.')
  if(datos.ig){
    const permiso=await db.query(`SELECT 1 FROM public.personal p JOIN public.roles_personal r ON r.id=p.rol_principal_id
      WHERE p.id=$1 AND p.activo AND r.nombre IN ('PRODUCTOR','COORDINADOR','ADMIN')`,[datos.ig.actor])
    if(!permiso.rowCount)return revision('La persona que solicitó la publicación ya no tiene permiso.')
  }
  await ctx.progreso?.({agente:'Instagram',motivo:'Verificando el permiso y esperando la confirmación definitiva del Reel.'})
  const ig=ctx.publicarMemorialNocturno||(await import('../digitales-ig.js')).publicarMemorialNocturno
  const respuesta=await ig(p,datos.ig)
  const fin=await estadoActual(db,tarea)
  return (fin && publicado(fin)) || (respuesta.status===403?faltante('Instagram está en pausa.'):revision('Instagram no confirmó la publicación. Revisa conexión y permiso antes de continuar.'))
}
