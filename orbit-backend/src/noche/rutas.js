import {nocturna,orden} from './cola.js'
import {restantes} from '../../memorial/noche.mjs'
import {transaccion,uuid} from '../arte/pedidos.js'
import {GESTION_STUDIO} from '../studio-permisos.js'

function seguro(enlace) {
  if (!enlace) return null
  if (/^\/studio\?[^\\]*$/.test(enlace)) return enlace
  try {
    const u=new URL(enlace)
    if (u.protocol==='https:' && /^(?:www\.)?(?:youtube\.com|youtu\.be|instagram\.com)$/.test(u.hostname)
        && !u.username && !u.password) return u.href
  } catch {}
  return null
}

export async function informe(db,gestion=false) {
  const {rows:[c]}=await db.query(`SELECT pausa,desde,incidencia,pulso_taller,pulso_api,sincronizado_en,servicio_actual,
    clock_timestamp() AS actualizado_en FROM public.studio_noche`)
  const {rows}=await db.query(`WITH recientes AS (
    (SELECT servicio_id FROM public.studio_noche_piezas WHERE actualizado_en>now()-interval '30 days'
      GROUP BY servicio_id ORDER BY max(actualizado_en) DESC LIMIT 100)
    UNION SELECT servicio_id FROM public.studio_noche_piezas WHERE estado IN ('COLA','ESPERA','EN_CURSO')
  )
  SELECT p.id,p.servicio_id,p.tipo,p.origen,coalesce(p.datos->>'linea',p.item_id) AS item_id,
    p.fecha,p.estado,p.fase,p.agente,p.motivo,p.enlace,p.actualizado_en,p.continuar,
    p.datos->'agentes' AS agentes,p.datos @> '{"urgente":true}' AS urgente,m.nombre AS mascota,
    (SELECT json_agg(e) FROM (SELECT fecha,agente,estado,fase,motivo FROM public.studio_noche_eventos
       WHERE pieza_id=p.id ORDER BY id DESC LIMIT 30) e) AS eventos
    FROM public.studio_noche_piezas p JOIN recientes r ON r.servicio_id=p.servicio_id
    LEFT JOIN public.servicios s ON p.origen='servicio' AND s.id=p.servicio_id
    LEFT JOIN public.compras_recordatorios b ON p.origen='compra' AND b.id=p.servicio_id
    LEFT JOIN public.mascotas m ON m.id_mascota=coalesce(s.mascota_id,b.mascota_id)
    ORDER BY array_position($1::text[],p.tipo),p.creado_en`,[orden])
  const casos=new Map()
  const prioridad=['EN_CURSO','ESPERA','COLA','ERROR','PENDIENTE','REVISION','LISTO','PUBLICADO']
  for(const {servicio_id,mascota,fecha,enlace,agentes,...p} of rows) {
    const caso=casos.get(servicio_id)||{servicio_id,mascota,fecha,estado:p.estado,piezas:[]}
    if (+fecha<+caso.fecha) caso.fecha=fecha
    if(prioridad.indexOf(p.estado)<prioridad.indexOf(caso.estado)) caso.estado=p.estado
    caso.piezas.push({...p,enlace:gestion ? seguro(enlace) : null,agentes:Array.isArray(agentes)?
      agentes.map(({clave,activo,revisar})=>({clave,activo,revisar})):[]})
    casos.set(servicio_id,caso)
  }
  const cola=x=>prioridad.indexOf(x.estado)<3
  const posicion=x=>['EN_CURSO','ESPERA'].includes(x.estado) ? 0
    : x.piezas.some(p=>p.estado==='COLA' && p.urgente) ? 1 : x.servicio_id===c.servicio_actual ? 2 : 3
  const retraso=+c.actualizado_en - +c.pulso_taller>180000 || +c.actualizado_en - +c.pulso_api>180000
  return {...c,activo:nocturna() && !!c.desde,horario:!!restantes(Date.now()),
    incidencia:c.incidencia || (retraso?'Falta la señal reciente del coordinador o el taller.':null),
    casos:[...casos.values()].sort((a,b)=>posicion(a)-posicion(b)
      || Number(cola(b))-Number(cola(a)) || (cola(a)?a.fecha-b.fecha:b.fecha-a.fecha))}
}

export function rutasNoche(app,pool,auth,leer,gestionar) {
  app.get('/studio/turno',auth,leer,async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    try { res.json(await informe(pool,GESTION_STUDIO.includes(req.personal.rol))) }
    catch {res.status(503).json({error:'No se pudo leer la cola nocturna.'})}
  })
  app.post('/studio/turno',auth,gestionar,async(req,res)=>{
    const {accion,id}=req.body||{}
    if(!['pausar','reanudar','continuar'].includes(accion) || (accion==='continuar' && !uuid(id)))
      return res.status(400).json({error:'Acción de turno no válida.'})
    try{
      const ok=await transaccion(pool,async db=>{
        const actor=req.personal.id
        if(accion==='continuar'){
          const {rowCount}=await db.query(`UPDATE public.studio_noche_piezas SET estado='COLA',iniciado_en=null,
            actualizado_en=clock_timestamp(),agente='Coordinación',motivo='Se solicitó continuar esta pieza.',
            continuar=false,actor=$2 WHERE id=$1 AND estado='PENDIENTE' AND continuar`,[id,actor])
          return !!rowCount
        }
        const pausa=accion==='pausar'
        await db.query('UPDATE public.studio_noche SET pausa=$1,cambiado_por=$2,actualizado_en=now()',[pausa,actor])
        await db.query(`INSERT INTO public.studio_noche_eventos(estado,fase,agente,motivo,actor)
          VALUES($1,'CONTROL','Coordinación',$2,$3)`,[pausa?'PAUSA':'ACTIVO',pausa?'Se pausó la cola.':'Se reanudó la cola.',actor])
        return true
      })
      if(!ok) return res.status(409).json({error:'La pieza cambió o requiere revisión antes de continuar.'})
      res.json({ok:true})
    }catch{res.status(503).json({error:'No se confirmó el cambio del turno.'})}
  })
}
