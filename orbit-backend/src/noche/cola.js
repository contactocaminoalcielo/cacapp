import { esUrgente, tiposUrgentes } from './urgencias.js'

// La identidad de la solicitud sobrevive a dos entregas simultáneas, a un
// cambio de noche y a cualquier reinicio. Un escaneo nunca reactiva un final.
export const digitales = ['VIDEO','MEMORIAL','SHORT']
export const orden = [...digitales,'ALTAR','PHOTOBOOK','POSTAL','PIN','AFICHE','MEMOPET','COJIN','CRISTAL']
export const taller = tipo => ![...digitales,'COJIN','CRISTAL'].includes(tipo)
export const margen = t => ({VIDEO:45,MEMORIAL:13,SHORT:31,PHOTOBOOK:10,ALTAR:10,COJIN:6,CRISTAL:6}[t] || 6) * 60
export const nocturna = () => process.env.STUDIO_NOCHE_UNICA === 'true'

export async function encolar(db, piezas) {
  if (!piezas.length) return []
  const filas = piezas.map(p => ({
    servicio_id:p.servicio_id, tipo:p.tipo, item_id:String(p.item_id), fecha:p.fecha ? new Date(p.fecha) : new Date(),
    origen:p.origen || 'servicio', fase:p.fase || 'GENERAR', agente:p.agente || 'Recepción',
    estado:['PENDIENTE','REVISION','ERROR'].includes(p.estado) ? p.estado : 'COLA',
    motivo:p.motivo || 'Solicitud registrada para el turno nocturno.', datos:p.datos || {}, continuar:p.continuar===true,
  }))
  // Solo admite reactivar una fila con una orden individual explícita. Nunca
  // cambia una publicación terminada ni una operación en curso.
  const manual = piezas.length === 1 && piezas[0].manual === true
  return (await db.query(`INSERT INTO public.studio_noche_piezas AS n
      (servicio_id,tipo,item_id,origen,fecha,fase,estado,agente,motivo,datos,continuar)
    SELECT DISTINCT ON(x.servicio_id,x.tipo,x.item_id)
      x.servicio_id,x.tipo,x.item_id,x.origen,coalesce(r.fecha,x.fecha),x.fase,x.estado,x.agente,x.motivo,x.datos,x.continuar
    FROM jsonb_to_recordset($1::jsonb) x(servicio_id uuid,tipo text,item_id text,origen text,fecha timestamptz,
      fase text,estado text,agente text,motivo text,datos jsonb,continuar bool)
    LEFT JOIN public.studio_noche_recepciones r ON r.servicio_id=x.servicio_id
    WHERE NOT EXISTS (SELECT 1 FROM public.studio_noche_piezas u
      WHERE u.servicio_id=x.servicio_id AND u.tipo=x.tipo AND u.datos @> '{"urgente":true}'
        AND u.datos->>'linea'=x.datos->>'linea'
        AND (x.datos->>'version' IS NULL OR u.datos->>'version'=x.datos->>'version'))
    ON CONFLICT (servicio_id,tipo,item_id) DO ${manual ? `UPDATE SET
      estado='COLA',fase=excluded.fase,agente=excluded.agente,motivo=excluded.motivo,datos=excluded.datos,
      actualizado_en=now(),iniciado_en=null,continuar=false,enlace=null
      WHERE n.estado IN ('PENDIENTE','REVISION','ERROR') AND n.datos IS DISTINCT FROM excluded.datos` : 'NOTHING'}
    RETURNING *`,[JSON.stringify(filas)])).rows
}

// No adelantar una mascota que quepa en el margen si la de cabecera no cabe.
// Una publicación o espera pendiente tiene prioridad sobre cualquier otra fase.
export async function cabecera(db) {
  const {rows:[p]} = await db.query(`SELECT p.* FROM public.studio_noche_piezas p,public.studio_noche c
    WHERE p.estado IN ('COLA','EN_CURSO','ESPERA')
    ORDER BY (p.estado IN ('EN_CURSO','ESPERA')) DESC,
      CASE WHEN p.fase='GENERAR' AND p.tipo=ANY($2::text[]) AND p.datos @> '{"urgente":true}'
        THEN p.actualizado_en END ASC NULLS LAST,
      coalesce(p.servicio_id=c.servicio_actual,false) DESC,
      min(p.fecha) OVER (PARTITION BY p.servicio_id),p.servicio_id,
      (p.fase='PUBLICAR' AND p.iniciado_en IS NOT NULL) DESC,
      array_position($1::text[],p.tipo),p.creado_en,p.id LIMIT 1`, [orden,tiposUrgentes])
  return p
}

export async function progreso(db,id,{agente,motivo}) {
  await db.query(`UPDATE public.studio_noche_piezas SET agente=coalesce($2,agente),
    motivo=coalesce($3,motivo),actualizado_en=clock_timestamp() WHERE id=$1
    AND estado IN ('EN_CURSO','ESPERA')`, [id,agente,motivo])
}

export async function resultado(db,p,r) {
  if (!['PUBLICADO','LISTO','REVISION','PENDIENTE','ERROR','ESPERA'].includes(r?.estado)) throw Error('Estado de pieza inválido')
  const publicar = digitales.includes(p.tipo) && r.estado === 'LISTO' && p.fase === 'GENERAR'
  const estado = publicar ? 'COLA' : r.estado
  const fase = publicar ? 'PUBLICAR' : p.fase
  const motivo = r.motivo || (publicar ? 'Generación terminada. Falta confirmar la publicación.' : 'Resultado registrado.')
  // Evitar eventos repetidos y escrituras continuas mientras el motor responde.
  if (estado==='ESPERA' && p.estado===estado && p.motivo===motivo && !r.datos && !r.agente) return
  await db.query(`UPDATE public.studio_noche_piezas SET estado=$2, fase=$3, motivo=$4,
    agente=coalesce($5,agente), enlace=coalesce($6,enlace), datos=datos||$7::jsonb, continuar=$8,
    actualizado_en=clock_timestamp() WHERE id=$1 AND estado IN ('EN_CURSO','ESPERA')`,
  [p.id,estado,fase,motivo,r.agente,r.enlace,JSON.stringify(r.datos || {}),estado==='PENDIENTE' && r.continuar===true])
}

export async function iniciar(db,p) {
  if (p.estado !== 'COLA') return p
  const {rows:[t]}=await db.query(`WITH actual AS (
    UPDATE public.studio_noche SET servicio_actual=CASE WHEN $3 THEN servicio_actual ELSE $1 END
      WHERE NOT pausa AND desde IS NOT NULL RETURNING id
  ) UPDATE public.studio_noche_piezas SET estado='EN_CURSO', iniciado_en=clock_timestamp(),
      actualizado_en=clock_timestamp(),motivo=CASE WHEN fase='PUBLICAR' THEN 'Verificando publicación y permisos.'
      ELSE 'Validando insumos y permisos.' END, continuar=false
    WHERE id=$2 AND estado='COLA' AND EXISTS(SELECT 1 FROM actual) RETURNING *`,[p.servicio_id,p.id,esUrgente(p)])
  return t && {...t,estado:'COLA'}
}
