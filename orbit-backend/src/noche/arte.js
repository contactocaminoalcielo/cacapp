import {activo,automatico,comprobarCupo,ejecutarEdicion} from '../arte/generacion.js'
import {cargarItem,transaccion,vigente,exigir,ErrorArte} from '../arte/pedidos.js'
import {permisoFamilia,permisoVigente,sinRevocacion} from '../arte/familia.js'

const revision = motivo=>({estado:'REVISION',motivo})
const listo={estado:'REVISION',motivo:'Borrador listo. Compara la foto, el nombre y la dedicatoria antes de aprobar.',agente:'Revisión de Producción'}

// Visibilidad de líneas sin autorización. Jamás convertir esta consulta en una
// solicitud de pago: la única fuente automática es el permiso de la entrega.
export async function sinAutorizacion(db) {
  const {rows}=await db.query(`SELECT i.servicio_id,i.id,r.nombre,a.fecha,p.autorizado
    FROM public.studio_noche_recepciones a
    JOIN public.servicio_recordatorios i ON i.servicio_id=a.servicio_id
    JOIN public.recordatorios r ON r.id=i.recordatorio_id
    LEFT JOIN public.arte_permisos p ON p.servicio_item_id=i.id
   WHERE i.estado IN ('PENDIENTE','EN_PROCESO') AND i.origen IS DISTINCT FROM 'REMOVIDO'
     AND r.nombre ~* '^(coj[ií]n|cristal|porta ?rr?etrato)' AND r.requiere_imagen AND NOT coalesce(r.solo_nombre,false)
     AND NOT EXISTS (SELECT 1 FROM public.arte_versiones v WHERE v.servicio_item_id=i.id)
     AND NOT EXISTS (SELECT 1 FROM public.studio_noche_piezas n WHERE n.servicio_id=i.servicio_id AND n.item_id=i.id::text)`)
  return rows.map(r=>({servicio_id:r.servicio_id,item_id:r.id,fecha:r.fecha,agente:'Recepción',
    tipo:/^coj/i.test(r.nombre)?'COJIN':'CRISTAL',estado:'PENDIENTE',
    motivo:r.autorizado===false?'La familia eligió diseño sin IA. Preparar manualmente.':
      'Sin reserva de IA. Revisar selección de foto, autorización y datos en Producción.'}))
}

// La reserva se transforma en un único intento antes de contactar al proveedor.
// Tras un reinicio una generación incierta nunca se vuelve a despachar.
export async function ejecutarArte(db,tarea,{progreso,config=process.env,...deps}) {
  const {version:id,linea,portal,privada,permiso}=tarea.datos
  const origen=tarea.origen
  let trabajo
  try {
    const r=await transaccion(db,async tx=>{
      const item=await cargarItem(tx,origen,linea,true)
      const {rows:[v]}=await tx.query('SELECT * FROM public.arte_versiones WHERE id=$1 FOR UPDATE',[id])
      exigir(v && v[item.columna]===linea && item.pedido_id===tarea.servicio_id,'Comprueba la pieza de este diseño.')
      if (v.estado==='APROBADO') return {estado:'LISTO',motivo:'La versión ya está aprobada en Producción.'}
      if (['BORRADOR','SELECCIONADO'].includes(v.estado)) return listo
      if (v.estado==='GENERANDO') {
        await tx.query("UPDATE public.arte_versiones SET estado='ERROR',error='Edición interrumpida. Comprueba el consumo.' WHERE id=$1",[id])
        return revision('Edición interrumpida. Comprueba el consumo antes de generar otra versión.')
      }
      if (v.estado!=='EN_COLA' || v.intento_en) return revision('Esta versión ya se atendió o se retiró.')
      exigir(item.editable && item.recibido && vigente(item,v) && v.permiso_ia,'La foto, la mascota o el estado cambiaron.')
      exigir(activo(config) && (!portal || (automatico(config) && item.max_fotos===1 && item.fotos.length===1)),
        'La edición de arte está deshabilitada o cambió el pedido.')
      const p=await permisoFamilia(tx,item)
      exigir(!p || (p.id===permiso && permisoVigente(item,p) && await sinRevocacion(tx,p.id)),
        'La familia no autorizó el uso actual de esta foto.')
      exigir(!permiso || p?.id===permiso,'Falta el permiso específico de la familia.')
      if (v.creado_por) {
        const {rowCount}=await tx.query(`SELECT 1 FROM public.personal per JOIN public.roles_personal r ON r.id=per.rol_principal_id
          WHERE per.id=$1 AND per.activo AND r.nombre IN ('PRODUCTOR','COORDINADOR','ADMIN')`,[v.creado_por])
        exigir(rowCount,'La autorización del responsable ya no está activa.')
      } else exigir(v.permiso_id && v.permiso_id===p?.id,'Falta el permiso de la familia.')
      try { await comprobarCupo(tx,item,config) }
      catch(e) {
        if (e.status===429) return {estado:'PENDIENTE',motivo:e.message,continuar:true}
        throw e
      }
      await tx.query("UPDATE public.arte_versiones SET estado='GENERANDO',intento_en=clock_timestamp() WHERE id=$1",[id])
      trabajo={id,item,foto:v.foto,estilo:v.estilo,portal,permiso}
    })
    if(r) return r
    await progreso({agente:'Arte personalizado',motivo:'Foto y autorización verificadas. Preparando el borrador.'})
    if (privada) deps.descargar=async()=> (await db.query(
      'SELECT foto FROM public.studio_noche_fuentes WHERE version_id=$1',[id])).rows[0]?.foto
    await ejecutarEdicion({...deps,pool:db,config},trabajo)
    const {rows:[v]}=await db.query('SELECT estado,error FROM public.arte_versiones WHERE id=$1',[id])
    return v?.estado==='BORRADOR' ? listo : {estado:'ERROR',motivo:v?.error||'Revisa el resultado de la edición.'}
  } catch(e) {
    const motivo=e instanceof ErrorArte ? e.message : 'No se confirmó el intento. Revisa el arte y el consumo.'
    await db.query("UPDATE public.arte_versiones SET estado='ERROR',error=$2 WHERE id=$1 AND estado IN ('EN_COLA','GENERANDO')",[id,motivo])
    return revision(motivo)
  } finally {
    if (privada) await db.query(`DELETE FROM public.studio_noche_fuentes WHERE version_id=$1
      AND NOT EXISTS(SELECT 1 FROM public.arte_versiones WHERE id=$1 AND estado='EN_COLA')`,[id])
  }
}
