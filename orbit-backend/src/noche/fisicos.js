// Los lotes del portal y las solicitudes expresas son el inventario de la cola.
// No buscamos antiguas fotos sin diseño. Cada motor relee su propia línea antes
// de reservar y termina su escritura dentro del turno del coordinador.
import { restantes, MARGEN_PHOTOBOOK } from '../../memorial/noche.mjs'
import { tallerAltares } from '../studio-altares.js'
import { tallerImpresos } from '../studio-impresos.js'
import { tallerMemopets } from '../studio-memopets.js'
import { procesarLibroNocturno } from '../photobook/index.js'
import { SQL_PIN } from '../impresos/tipo-pin.js'
import { reglasRetrato } from '../studio-retrato.js'

const piezas = {
  ALTAR: ['altar', tallerAltares, 'studio_altares'],
  PHOTOBOOK: ['photobook'],
  POSTAL: ['postales', tallerImpresos, 'studio_impresos'],
  PIN: ['pin', tallerImpresos, 'studio_impresos'],
  AFICHE: ['afiche', tallerImpresos, 'studio_impresos'],
  MEMOPET: ['memopet', tallerMemopets, 'studio_memopets'],
}

// Recuperar también versiones EN_COLA anteriores al cambio, sin resucitar una
// versión reemplazada por otra. Las entregas nuevas provienen del disparador
// de la recepción completa y no de la fecha (a veces solo de calendario) de la ficha.
export async function listarFisicos(db, desde) {
  const {rows} = await db.query(`
    WITH candidatas AS (
      SELECT sr.id FROM public.studio_noche_recepciones c
        JOIN public.servicio_recordatorios sr ON sr.servicio_id=c.servicio_id
        WHERE c.fecha >= $1::timestamptz
      UNION SELECT item FROM public.studio_altares WHERE estado='EN_COLA'
      UNION SELECT item FROM public.studio_memopets WHERE estado='EN_COLA'
      UNION SELECT item FROM public.studio_impresos WHERE estado='EN_COLA'
      UNION SELECT servicio_recordatorio_id FROM public.studio_trabajos
        WHERE pieza='photobook' AND estado='EN_COLA'
    ), lineas AS (
      SELECT sr.id,sr.servicio_id,c.fecha,
        CASE
          WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* 'photo[[:space:]]*book|fotolibro|foto aventura|álbum|album' THEN 'PHOTOBOOK'
          WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\maltar\\M' THEN 'ALTAR'
          WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\mmemo\\s*pets?\\M' THEN 'MEMOPET'
          WHEN ${SQL_PIN} THEN 'PIN'
          WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\mpostal(es)?\\M' THEN 'POSTAL'
          WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\mafiches?\\M' THEN 'AFICHE'
        END AS tipo
      FROM candidatas x
      JOIN public.servicio_recordatorios sr ON sr.id=x.id
      JOIN public.servicios s ON s.id=sr.servicio_id
      JOIN public.recordatorios r ON r.id=sr.recordatorio_id
      LEFT JOIN public.studio_noche_recepciones c ON c.servicio_id=sr.servicio_id AND c.fecha >= $1::timestamptz
      WHERE sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
        AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.mascota_id IS NOT NULL
        AND r.requiere_imagen AND r.solo_nombre IS NOT TRUE AND r.max_fotos>0
        AND coalesce(r.nombre,'') !~* 'memorial|short|video|youtube'
    )
    SELECT l.servicio_id,l.id AS linea,l.tipo,v.version,v.manual,
      CASE WHEN v.manual THEN v.fecha ELSE coalesce(l.fecha,v.fecha) END AS fecha
    FROM lineas l
    LEFT JOIN LATERAL (
      (SELECT version,estado,actualizado AS fecha,true AS manual FROM public.studio_altares
        WHERE l.tipo='ALTAR' AND item=l.id ORDER BY numero DESC LIMIT 1)
      UNION ALL
      (SELECT version,estado,actualizado,true FROM public.studio_memopets
        WHERE l.tipo='MEMOPET' AND item=l.id ORDER BY numero DESC LIMIT 1)
      UNION ALL
      (SELECT version,estado,actualizado,true FROM public.studio_impresos
        WHERE l.tipo IN ('POSTAL','PIN','AFICHE') AND item=l.id ORDER BY numero DESC LIMIT 1)
      UNION ALL
      (SELECT id,estado,created_at,resultado->>'automatico' IS DISTINCT FROM 'true'
        FROM public.studio_trabajos WHERE l.tipo='PHOTOBOOK' AND pieza='photobook'
        AND servicio_recordatorio_id=l.id ORDER BY created_at DESC,id DESC LIMIT 1)
    ) v ON true
    WHERE l.tipo IS NOT NULL AND (v.estado='EN_COLA' OR (l.fecha IS NOT NULL AND v.version IS NULL))
      AND NOT EXISTS (SELECT 1 FROM public.studio_noche_piezas p
        WHERE p.servicio_id=l.servicio_id AND p.tipo=l.tipo
          AND p.item_id=(CASE WHEN v.manual THEN v.version ELSE l.id END)::text)
    ORDER BY fecha,l.id`,[desde])
  return rows.map(({servicio_id, linea, tipo, fecha, version, manual}) => ({
    servicio_id,tipo,fecha,agente:'curador',item_id:manual ? version : linea,
    datos:{linea,version,manual:!!manual},
  }))
}

const pendiente = (motivo,continuar=false) => ({estado:'PENDIENTE',motivo,continuar})
const espera = motivo => ({estado:'ESPERA',motivo})
const error = motivo => ({estado:'ERROR',motivo})
const interrumpido = 'La generación se interrumpió. Comprueba el resultado y el consumo antes de pedir otra versión.'
const cambiado = 'El pedido o la selección cambió. Revisa la línea en Producción antes de continuar.'
const pausado = 'Piloto automático pausado en Studio. Reanuda el agente y vuelve a poner la pieza en cola.'

// Sólo para los encargos físicos de Studio. El permiso de servicio no puede
// activar arte generativo de cojines/cristales ni publicación de digitales.
async function permiteTaller(db, servicio) {
  const {rows}=await db.query(`
    SELECT 1 FROM public.servicios s
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      JOIN public.autorizaciones_datos a ON a.servicio_id=s.id AND a.cliente_id=m.cliente_id
    WHERE s.id=$1 AND a.accion='AUTORIZA' AND a.origen='PORTAL_FOTOS'
      AND 'SERVICIO'=ANY(a.finalidades) AND NOT EXISTS (
        SELECT 1 FROM public.autorizaciones_datos b WHERE b.accion='REVOCA'
          AND b.created_at>=a.created_at AND (b.servicio_id=s.id OR
             (b.servicio_id IS NULL AND b.cliente_id=m.cliente_id))
      ) LIMIT 1`,[servicio])
  return rows.length>0
}

const sinPermiso = () => pendiente('No consta autorización vigente del titular para el uso de las fotos del servicio.',true)

function agentes(informe) {
  // El dictamen original puede contener nombre, indicaciones privadas y datos
  // de contacto. El informe de turno solo necesita el resultado por agente.
  return (informe || []).filter(a=>a?.clave && Object.hasOwn(reglasRetrato().equipo,a.clave))
    .map(({clave,activo,revisar})=>({clave,activo:!!activo,revisar:!!revisar}))
}

function seguimiento(equipo, progreso) {
  return async (agente, motivo) => {
    if (equipo[agente]?.activo) await progreso?.({agente,motivo})
  }
}

async function retrato(db,tarea,{progreso,ahora, talleres}) {
  const [nombre,tallerPredeterminado,tabla] = piezas[tarea.tipo]
  const taller = talleres?.[tarea.tipo] || tallerPredeterminado
  const {linea,version,manual} = tarea.datos
  const p = await taller.consultar(db,linea)
  if (!p || p.r.servicio !== tarea.servicio_id || (p.r.pieza && p.r.pieza !== nombre)) return pendiente(cambiado)
  if (manual && !version) return pendiente(cambiado)
  if (version && p.r.version !== version) return pendiente('Hay una solicitud posterior para esta pieza.')
  if (p.estado==='SIN_FOTO') return pendiente('Faltan fotos para completar esta pieza.',true)
  if (p.r.version && !p.vigente) return pendiente(cambiado)

  async function resultado(actual) {
    const {rows:[fila]}=await db.query(`SELECT estado,motivo,informe FROM public.${tabla}
      WHERE item=$1 AND version=$2 AND numero=(SELECT max(numero) FROM public.${tabla} WHERE item=$1)`,[linea,actual])
    if (!fila) return pendiente(cambiado)
    if (fila.estado==='GENERANDO') {
      // Solo se recupera con exclusión del worker anterior y del resto de Studio.
      if (tarea.estado!=='EN_CURSO') return espera('La pieza se está componiendo.')
      await db.query(`UPDATE public.${tabla} SET estado='ERROR',motivo=$3,actualizado=now()
        WHERE item=$1 AND version=$2 AND estado='GENERANDO'`,[linea,actual,interrumpido])
      return error(interrumpido)
    }
    if (fila.estado==='ERROR') return error(fila.motivo || 'No se pudo completar la prueba.')
    if (fila.estado==='BLOQUEADO') return pendiente(fila.motivo || 'Revisa las fotos y los datos de la ficha.')
    if (fila.estado==='EN_COLA') return espera('A la espera de la reserva del taller.')
    if (!['REVISION','APROBADO'].includes(fila.estado)) return error('Estado de prueba desconocido.')
    const ultima = await taller.consultar(db,linea)
    if (!ultima?.vigente || ultima.r.version!==actual || ultima.r.servicio!==tarea.servicio_id) return pendiente(cambiado)
    const equipo=agentes(fila.informe)
    const avisos=equipo.filter(a=>a.revisar).length
    const dictamen=fila.informe?.find(a=>a.clave==='revisor')?.vision?.estado
    const alerta=['omitido','error'].includes(dictamen) ? ' El control visual del pin no pudo completarse.' : ''
    return {
      estado:fila.estado==='REVISION' ? 'REVISION' : 'LISTO', agente:'preprensa',
      motivo:(fila.estado==='APROBADO' ? 'Prueba aprobada previamente.' :
        'Prueba lista para revisión humana.' + (avisos ? ' Agentes con observaciones: '+avisos+'.' : '')) + alerta,
      datos:{linea,version:actual,agentes:equipo},
    }
  }
  if (p.r.version && p.estado!=='EN_COLA') return resultado(p.r.version)
  if (!manual && (!p.reglas.automatico || p.estado==='PAUSADO')) return pendiente(pausado,true)
  if (!manual && p.estado==='EN_COLA') return pendiente('Hay una solicitud manual en cola para esta pieza.')
  if (!['EN_COLA','PENDIENTE'].includes(p.estado)) return pendiente(cambiado)
  if (!await permiteTaller(db,tarea.servicio_id)) return sinPermiso()
  if (!restantes(ahora())) return espera('Pendiente del siguiente turno nocturno.')
  const reservada = await taller.reservar(db,p)
  if (!reservada) return espera('La reserva cambió. Se comprobará su estado sin repetirla.')
  await taller.generar(db,p,reservada,seguimiento(p.reglas.equipo,progreso))
  return resultado(reservada)
}

async function libro(db,tarea,{progreso, ahora, generarLibro=procesarLibroNocturno}) {
  const {linea, version, manual} = tarea.datos
  const {rows:[item]}=await db.query(`
    SELECT t.id, t.estado, t.resultado->>'automatico'='true' AS automatico,
      cardinality(i.imagenes_cliente_urls) AS fotos,
      (SELECT valor FROM public.studio_config WHERE clave='agentes') AS config
    FROM public.servicio_recordatorios i
    JOIN public.servicios s ON s.id=i.servicio_id
    JOIN public.recordatorios r ON r.id=i.recordatorio_id
    LEFT JOIN LATERAL (SELECT id,estado,resultado FROM public.studio_trabajos
      WHERE servicio_recordatorio_id=i.id AND pieza='photobook' ORDER BY created_at DESC,id DESC LIMIT 1) t ON true
    WHERE i.id=$1 AND i.servicio_id=$2 AND i.estado IN ('PENDIENTE','EN_PROCESO')
      AND i.origen IS DISTINCT FROM 'REMOVIDO' AND s.estado NOT IN ('CANCELADO','ENTREGADO')
      AND r.requiere_imagen AND r.solo_nombre IS NOT TRUE
      AND concat_ws(' ',r.nombre,r.nombre_cliente) ~* 'photo[[:space:]]*book|fotolibro|foto aventura|álbum|album'
      AND r.nombre !~* 'memorial|short|video|youtube'`,[linea,tarea.servicio_id])
  if (!item || (version && item.id!==version) || (manual && !version)) return pendiente(cambiado)
  const {equipo,automatico}=reglasRetrato(item.config)
  const informar=seguimiento(equipo,progreso)
  if ((!item.id || item.estado==='EN_COLA') && !await permiteTaller(db,tarea.servicio_id)) return sinPermiso()
  if (!item.id) {
    if (!automatico) return pendiente(pausado,true)
    if (item.fotos!==29) return pendiente('Faltan las 29 fotos del photobook o su selección manual.',true)
    // La primera recepción es la única señal válida para rescatar una reserva
    // perdida por el trigger de Studio. Nunca iniciar un libro por un barrido.
    const {rows:[nueva]} = await db.query(`
      INSERT INTO public.studio_trabajos(servicio_recordatorio_id,pieza,estado,progreso,resultado)
      SELECT $1,'photobook','EN_COLA','En cola nocturna','{"automatico":true}'::jsonb
      FROM public.studio_noche_recepciones WHERE servicio_id=$2
      AND NOT EXISTS (SELECT 1 FROM public.studio_trabajos WHERE servicio_recordatorio_id=$1)
      ON CONFLICT DO NOTHING RETURNING id`,[linea,tarea.servicio_id])
    if (!nueva) return pendiente('Revisa la reserva del photobook en Studio.')
    Object.assign(item,{id:nueva.id,estado:'EN_COLA',automatico:true})
  }
  if (item.estado==='EN_COLA') {
    if (item.automatico && !automatico) return pendiente(pausado,true)
    if (!item.automatico && !manual) return pendiente('Se recibió una selección manual para esta pieza.')
    if (restantes(ahora()) < MARGEN_PHOTOBOOK) return espera('No queda margen para iniciar un photobook esta noche.')
    await generarLibro(item.id,informar)
  }
  const {rows:[t]}=await db.query(`SELECT estado,resultado->'curador' AS curador,
      (resultado->'versiones') ?& array['B','C','H3'] AS completo
    FROM public.studio_trabajos WHERE id=$1 AND servicio_recordatorio_id=$2`,[item.id,linea])
  if (!t) return pendiente(cambiado)
  if (t.estado==='EN_COLA') return espera('Descarga pendiente del photobook. Reintento local antes del Curador.')
  if (t.estado==='GENERANDO') {
    if (tarea.estado!=='EN_CURSO') return espera('El photobook está en composición.')
    await db.query(`UPDATE public.studio_trabajos SET estado='ERROR',progreso=NULL,error=$2,updated_at=now()
      WHERE id=$1 AND estado='GENERANDO'`,[item.id,interrumpido])
    return error(interrumpido)
  }
  if (t.estado!=='LISTO' || !t.completo) return error('No se completaron las tres propuestas. Revisa el detalle del photobook.')
  const revisar = t.curador?.activo===false || t.curador?.sin_lectura>0
  return {estado:'REVISION',agente:'preprensa',
    motivo:'Tres propuestas listas para elegir en Studio.' + (revisar ? ' Revisa las fotos sin lectura del Curador.' : ''),
    datos:{linea,version:item.id,agentes:Object.entries(equipo).map(([clave,a])=>({
      clave,activo:a.activo,revisar:!a.activo || !!a.instrucciones || (clave==='curador' && revisar),
    }))}}
}

// El llamador mantiene la exclusión global hasta recibir el resultado de
// esta promesa. No se devuelve LISTO por reservar una versión o abrir un PDF.
export async function ejecutarFisico(db,tarea,opciones={}) {
  const pieza=Object.hasOwn(piezas,tarea.tipo) && piezas[tarea.tipo]
  if (!pieza || !tarea.datos?.linea) return pendiente('Falta identificar la pieza de Studio.')
  const deps={...opciones, ahora:typeof opciones.ahora==='function' ? opciones.ahora :
    () => opciones.ahora ?? Date.now()}
  const salida=await (tarea.tipo==='PHOTOBOOK' ? libro : retrato)(db,tarea,deps)
  return {
    agente:tarea.agente || 'curador', ...salida,
    datos:{...tarea.datos,...salida.datos},
    enlace:'/studio?v=cola&pieza='+pieza[0]+'&pedido='+encodeURIComponent(tarea.datos.linea),
  }
}
