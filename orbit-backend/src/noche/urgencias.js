// Una urgencia corresponde a una única versión. Sólo los endpoints de
// generación autenticados pueden solicitarla, nunca el inventario del portal.
export const tallerUrgente = ['ALTAR','PHOTOBOOK','MEMOPET','POSTAL','AFICHE','PIN']
export const tiposUrgentes = [...tallerUrgente, 'COJIN','CRISTAL']
export const esUrgente = p => p?.fase==='GENERAR' && tiposUrgentes.includes(p.tipo) && p.datos?.urgente===true

// Sólo para los encargos físicos de Studio. El permiso de servicio no puede
// activar arte generativo de cojines/cristales ni publicación de digitales.
export async function permiteTaller(db, servicio) {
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

const motivo = 'Generación inmediata solicitada. En espera del primer turno libre.'

// El llamador ya ha reservado la versión en su propia transacción. Bloquear
// también el coordinador evita que el inventario desfasado duplique la fila.
export async function priorizar(db,{linea,tipo,version,manual,actor}) {
  if (!tallerUrgente.includes(tipo) || !linea || !version || !actor) return null
  const {rows:[s]}=await db.query(`SELECT sr.servicio_id,coalesce(r.fecha,clock_timestamp()) AS fecha
    FROM public.servicio_recordatorios sr CROSS JOIN public.studio_noche c
    LEFT JOIN public.studio_noche_recepciones r ON r.servicio_id=sr.servicio_id
    WHERE sr.id=$1 AND sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
      AND c.desde IS NOT NULL AND NOT c.pausa FOR UPDATE OF c`,[linea])
  if (!s) return null
  const {rows:[previa]}=await db.query(`SELECT id,estado,datos FROM public.studio_noche_piezas
    WHERE servicio_id=$1 AND tipo=$2 AND fase='GENERAR'
      AND (item_id=$3 OR (item_id=$4 AND (datos->>'version' IS NULL OR datos->>'version'=$3)))
    ORDER BY (estado IN ('EN_CURSO','ESPERA')) DESC,(item_id=$3) DESC LIMIT 1 FOR UPDATE`,
    [s.servicio_id,tipo,version,linea])
  const datos={linea,version,manual:!!manual,urgente:true}
  if (previa) {
    if (previa.estado==='COLA' && previa.datos.urgente===true) return previa
    if (previa.estado!=='COLA' && previa.estado!=='PENDIENTE') return null
    // Reutilizar la orden de recepción aunque la versión se haya reservado después.
    return (await db.query(`UPDATE public.studio_noche_piezas SET datos=datos||$2::jsonb,
      estado='COLA',actualizado_en=clock_timestamp(),iniciado_en=null,continuar=false,
      actor=$3,agente='curador',motivo=$4 WHERE id=$1 RETURNING *`,
      [previa.id,datos,actor,motivo])).rows[0]
  }
  return (await db.query(`INSERT INTO public.studio_noche_piezas
    (servicio_id,tipo,item_id,fecha,fase,estado,agente,motivo,datos,actor)
    VALUES($1,$2,$3,$4,'GENERAR','COLA','curador',$5,$6,$7)
    ON CONFLICT DO NOTHING RETURNING *`,
    [s.servicio_id,tipo,manual?version:linea,s.fecha,motivo,datos,actor])).rows[0] || null
}

// Los borradores de IA ya tienen reserva, permisos y límite de consumo.
// Adelantar esa misma reserva no crea otro intento ni modifica sus datos.
export async function adelantarArte(db,item,version,actor) {
  const {rowCount}=await db.query(`UPDATE public.studio_noche_piezas p
    SET datos=datos||'{"urgente":true}'::jsonb,actualizado_en=clock_timestamp(),actor=$5,motivo=$6
    WHERE p.tipo IN ('COJIN','CRISTAL') AND p.item_id=$1 AND p.datos->>'version'=$1
      AND p.servicio_id=$2 AND p.origen=$3 AND p.datos->>'linea'=$4
      AND p.fase='GENERAR' AND p.estado='COLA'
      AND EXISTS (SELECT 1 FROM public.studio_noche WHERE desde IS NOT NULL AND NOT pausa)`,
    [version,item.pedido_id,item.compra?'compra':'servicio',item.id,actor,motivo])
  return rowCount===1
}
