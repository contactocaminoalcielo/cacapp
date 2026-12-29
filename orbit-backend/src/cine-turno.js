// Protocolo del agente de Calidad y de las publicaciones manuales de Cine.
// El mismo inodo que bloquean los motores sin red y el coordinador de Orbit.
import {open} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {once} from 'node:events'

export async function conTurno(fn, python=false) {
  const fd=await open('/turnos','r')
  try {
    // Calidad contiene Python y no requiere instalar util-linux. El bloqueo
    // pertenece a la descripción abierta, también en el padre tras cerrar el hijo.
    const child=python
      ? spawn('python',['-c','import fcntl; fcntl.flock(3,fcntl.LOCK_EX|fcntl.LOCK_NB)'],{stdio:['ignore','ignore','ignore',fd.fd]})
      : spawn('flock',['-n','3'],{stdio:['ignore','ignore','ignore',fd.fd]})
    const [code]=await once(child,'close')
    if(code!==0)return
    return await fn()
  } finally {await fd.close()}
}

const elegible=`c.estado='SOLICITADO' AND c.solicitado_en>=clock_timestamp()-interval '90 seconds'
  AND p.id=c.tarea_id AND p.estado='ESPERA' AND p.servicio_id=c.servicio_id AND p.tipo=c.tipo
  AND p.fase=CASE WHEN c.fase='COMPROBAR' THEN 'GENERAR' ELSE 'PUBLICAR' END
  AND EXISTS (SELECT 1 FROM public.studio_noche n WHERE NOT n.pausa AND n.desde<=clock_timestamp())
  AND (coalesce(c.motor LIKE 'cine:%',false) OR (c.tipo='VIDEO' AND c.fase='COMPROBAR')) = $1::boolean
  AND (localtime_orbit.hora>=22 OR localtime_orbit.hora<6)`
const fuente=`public.studio_noche_control c JOIN public.studio_noche_piezas p ON p.id=c.tarea_id
  CROSS JOIN (SELECT extract(hour from clock_timestamp() at time zone 'America/Bogota') hora) localtime_orbit`

export async function atenderTurno({db,cine=false,ejecutar,bloquear=conTurno}) {
  // No contender por el disco si no hay invitación del coordinador.
  if (!(await db.query(`SELECT 1 FROM ${fuente} WHERE ${elegible} LIMIT 1`,[cine])).rowCount)return
  return bloquear(async()=>{
    const {rows:[orden]}=await db.query(`WITH solicitud AS (
        SELECT c.tarea_id FROM ${fuente} WHERE ${elegible}
        ORDER BY c.solicitado_en LIMIT 1 FOR UPDATE OF c SKIP LOCKED)
      UPDATE public.studio_noche_control c SET estado='EN_CURSO',actualizado_en=now()
      FROM solicitud s WHERE c.tarea_id=s.tarea_id AND c.estado='SOLICITADO' RETURNING c.*`,[cine])
    if (!orden)return
    let salida
    try {salida=await ejecutar(orden)}
    catch {salida={estado:'REVISION',motivo:'Revisar el corte y el canal antes de continuar. No se repitió el intento.'}}
    await db.query(`UPDATE public.studio_noche_control SET estado=$2,motivo=$3,actualizado_en=now()
      WHERE tarea_id=$1 AND estado='EN_CURSO'`,[orden.tarea_id,salida.estado,salida.motivo])
    return salida
  },!cine)
}
