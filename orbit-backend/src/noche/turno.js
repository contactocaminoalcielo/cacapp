import {rename,writeFile,statfs} from 'node:fs/promises'
import {cpus,loadavg} from 'node:os'
import {pool,log} from '../db.js'
import {exclusivo,lista,restantes,lote} from '../../memorial/noche.mjs'
import {nocturna,cabecera,encolar,margen,taller,digitales,progreso,resultado,iniciar} from './cola.js'
import {sinAutorizacion} from './arte.js'
import {esUrgente,tiposUrgentes} from './urgencias.js'

const dir='/turnos'
const avisos='/avisos'
const pulso = 15000
const pausaTecnica = motivo => ({estado:'PENDIENTE',motivo,continuar:true})
async function turnoMotor(orden) {
  await writeFile(dir+'/turno.tmp',JSON.stringify(orden),{mode:0o644})
  await rename(dir+'/turno.tmp',dir+'/turno.json')
}

async function motor(db,p,ctx) {
  if (digitales.includes(p.tipo)) return (await import('./digitales.js')).ejecutarDigital(db,p,ctx)
  if (taller(p.tipo)) return (await import('./fisicos.js')).ejecutarFisico(db,p,ctx)
  return (await import('./arte.js')).ejecutarArte(db,p,ctx)
}

// Tanto al volver de un reinicio como en un sondeo se recibe el estado
// anterior. Sólo COLA autoriza un inicio. El adaptador debe conciliar el resto.
export async function avanzar(db,{fisico=false,ahora=Date.now(),videos,shorts,ejecutar=motor,
  escribir=turnoMotor,capacidad=true}={}) {
  const {rows:[c]}=await db.query('SELECT *,now() AS reloj FROM public.studio_noche')
  if (!c?.desde || c.pausa) return
  const noche=restantes(ahora)
  const p=await cabecera(db)
  const urgente=esUrgente(p)
  if (!noche && !urgente) return
  if (!p) {
    if (c.servicio_actual && !fisico) await db.query('UPDATE public.studio_noche SET servicio_actual=null')
    return
  }
  // Las entradas recién recibidas deben esperar a que se incorporen TODAS
  // sus piezas. Si falla un inventario, se retiene el orden hasta revisarlo.
  if (!capacidad) return
  if (!urgente && p.estado==='COLA' && (!c.sincronizado_en || p.creado_en>c.sincronizado_en ||
      +c.reloj - +c.sincronizado_en > 180000 ||
      restantes(ahora) < (p.fase==='GENERAR'?margen(p.tipo):300))) return
  if (taller(p.tipo)!==fisico) {
    if (!fisico && (!c.pulso_taller || +c.reloj - +c.pulso_taller>180000) && +c.reloj - +p.creado_en>180000) {
      const t = await iniciar(db,p)
      if (t) await resultado(db,t,t.estado==='COLA' ? pausaTecnica('El taller no responde. Comprueba el agente antes de continuar.') :
        {estado:'REVISION',motivo:'El taller dejó de responder. Comprueba si existe una versión antes de repetir.'})
    }
    return
  }
  // Retirar cualquier pase anterior ANTES de ceder el turno. Los motores de
  // vídeo y short releen el pase dentro del mismo flock del host.
  if (!fisico) await escribir({})
  const tarea=await iniciar(db,p)
  if (!tarea) return
  const contexto={
    videos,shorts,ahora,
    progreso:info=>progreso(db,p.id,info),
    async otorgar(job) {
      if (fisico || !['VIDEO','SHORT'].includes(job.tipo) || job.tipo!==p.tipo || job.lote!==lote(p.servicio_id)
          || !(job.tipo==='VIDEO'?videos:shorts)?.some(x=>x.id===job.id && x.lote===job.lote))
        throw Error('El motor no anunció este turno.')
      const at=Date.now()
      const ventana=Math.min(30000,(restantes(at)-margen(p.tipo))*1000)
      if (ventana<=0 || !capacidad) return false
      await escribir({tipo:p.tipo,lote:job.lote,id:job.id,at,hasta:at+ventana})
      return true
    },
  }
  let r
  try {
    r=await ejecutar(db,tarea,contexto)
    if (!r?.estado) throw Error('Sin resultado')
  } catch (e) {
    log('[turno] incidencia en adaptador',p.tipo,e.code || e.name)
    if (!fisico) await escribir({})
    // Ninguna excepción permite repetir una generación o publicación a ciegas.
    r={estado:'REVISION',motivo:'Operación interrumpida. Verifica el resultado y el destino antes de repetir.'}
  }
  await resultado(db,tarea,r)
}

async function obtenerAvisos(ahora) {
  const [videos,shorts]=await Promise.all(['VIDEO','SHORT'].map(t=>lista(avisos,t,ahora).catch(()=>null)))
  return {videos,shorts}
}

// El descubrimiento funciona también de día. No renderiza, no consulta
// proveedores y no necesita esperar a que termine un trabajo largo.
async function inventario() {
  const {rows:[c]}=await pool.query('SELECT desde FROM public.studio_noche')
  if (!c?.desde) return
  const [{listarDigitales,sincronizarDigitales},{listarFisicos},motores] = await Promise.all([
    import('./digitales.js'),import('./fisicos.js'),obtenerAvisos(Date.now())])
  const desde=c.desde.toISOString()
  // La marca corresponde al COMIENZO de la lectura. Un alta concurrente
  // no adelanta a un digital todavía invisible para esta lectura.
  const {rows:[{corte}]}=await pool.query('SELECT clock_timestamp() AS corte')
  const ds = await listarDigitales(pool,desde,motores)
  const fs = await listarFisicos(pool,desde)
  const manuales = await sinAutorizacion(pool)
  const db=await pool.connect()
  try {
    await db.query('BEGIN')
    await sincronizarDigitales(db,ds)
    // Serializar la incorporación de la foto con una reserva urgente que
    // se haya podido confirmar desde que se tomó el inventario.
    await db.query('SELECT id FROM public.studio_noche FOR UPDATE')
    await encolar(db,[...ds,...fs,...manuales])
    await db.query(`UPDATE public.studio_noche SET sincronizado_en=$1,incidencia=$2`,[corte,
      !motores.videos || !motores.shorts ? 'Hay un motor sin señal reciente. Revisa Cine y Short.' : null])
    await db.query('COMMIT')
  } catch(e) { await db.query('ROLLBACK'); throw e }
  finally { db.release() }
}

function programar(fn,ms,fallo) {
  let actual
  const tick=()=>{
    if (!actual) actual=fn().catch(fallo).catch(()=>{}).finally(()=>{actual=null})
  }
  const timer=setInterval(tick,ms)
  tick()
  return async()=>{ clearInterval(timer); await actual }
}

function iniciarMotor(fisico) {
  const avisar=e=>log('[turno]',fisico?'taller':'api',e.code || e.name)
  const cerrarPulso=programar(async()=>{
    await pool.query(`UPDATE public.studio_noche SET ${fisico?'pulso_taller':'pulso_api'}=clock_timestamp()`)
  },pulso,avisar)
  const cerrarCiclo=programar(async()=>{
    if (!restantes(Date.now())) {
      // La excepción diurna sólo se abre para diseños individuales solicitados
      // por el taller. No se entrega un turno de publicación ni de vídeo.
      const {rowCount}=await pool.query(`SELECT 1 FROM public.studio_noche_piezas
        WHERE estado IN ('COLA','EN_CURSO','ESPERA') AND fase='GENERAR'
          AND tipo=ANY($1::text[]) AND datos @> '{"urgente":true}' LIMIT 1`,[tiposUrgentes])
      if (!rowCount) return
    }
    // Punto único de exclusión de los motores Python, Calidad y ambos Node.
    // El lock se conserva durante TODA la llamada esperada, sin TTL.
    await exclusivo(dir,async()=>{
      const disco=await statfs(dir)
      const capacidad=disco.bavail*disco.bsize>=10*1024**3 && loadavg()[0] < Math.max(2,cpus().length*1.5)
      const motores=fisico?{}:await obtenerAvisos(Date.now())
      await avanzar(pool,{fisico,capacidad,...motores})
    })
  },10000,avisar)
  return async()=>{await cerrarCiclo();await cerrarPulso()}
}

export function iniciarFisicos() { return iniciarMotor(true) }
export function iniciarNoche() {
  if (!nocturna()) return
  programar(inventario,45000,async e=>{
    log('[turno] inventario pendiente', e.code || e.name)
    await pool.query("UPDATE public.studio_noche SET sincronizado_en=null,incidencia='No se pudo completar la selección de piezas. Verifica los agentes.'")
  })
  iniciarMotor(false)
}
