// El backend es el único que da turnos. Las dos colas aisladas publican
// identificadores opacos, sin fotos, nombres ni credenciales.
import {open,readFile,writeFile,rename,statfs} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createHash} from 'node:crypto'

const reloj=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Bogota',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
const orden=['VIDEO','SHORT','MEMORIAL','PHOTOBOOK']
const margen={VIDEO:45,SHORT:31,MEMORIAL:13,PHOTOBOOK:10}
export const MARGEN_PHOTOBOOK = margen.PHOTOBOOK * 60
export const lote=id=>createHash('sha256').update(id).digest('hex')
export function restantes(now){
  const [h,m,s]=reloj.format(now).split(':').map(Number)
  if(h>=6 && h<22)return 0
  return ((h>=22?30:6)-h)*3600-m*60-s
}

// La mascota que quedó a medias conserva su turno, incluso tras un reinicio.
// Si ya no cabe su primera pieza disponible, no adelantamos otra de ese lote.
export function elegir(pedidos,anterior,now){
  const grupos=new Map()
  for(const p of pedidos){
    if(!orden.includes(p.tipo)||!Number.isFinite(p.fecha))continue
    const grupo=grupos.get(p.lote)??{lote:p.lote,fecha:p.fecha,primero:p}
    grupo.fecha=Math.min(p.fecha,grupo.fecha)
    if(orden.indexOf(p.tipo)<orden.indexOf(grupo.primero.tipo))grupo.primero=p
    grupos.set(p.lote,grupo)
  }
  const segundos=restantes(now)
  const opciones=[...grupos.values()].sort((a,b)=>Number(b.lote===anterior)-Number(a.lote===anterior)
    ||a.fecha-b.fecha||a.lote.localeCompare(b.lote))
  return opciones.find(g=>segundos>=margen[g.primero.tipo]*60)?.primero
}

// flock sobre el mismo inodo en Linux, sin archivo de PID ni espera activa.
// El descriptor que hereda flock es un duplicado del abierto por Node. El
// bloqueo persiste hasta cerrar aquí el último descriptor, incluso si muere
// flock. Los motores Python usan el mismo bloqueo hasta terminar el MP4.
export async function exclusivo(dir,fn){
  const fd=await open(dir,'r')
  try{
    const child=spawn('flock',['-n','3'],{stdio:['ignore','ignore','ignore',fd.fd]})
    const [code]=await once(child,'close')
    if(code===1)return
    if(code!==0)throw Error('No se pudo bloquear el turno')
    return await fn()
  }finally{await fd.close()}
}

async function leer(file){
  try{return JSON.parse(await readFile(file,'utf8'))}
  catch(e){if(e.code!=='ENOENT')throw e;return null}
}
const clave=/^[a-f0-9]{64}$/
export async function lista(dir,tipo,now){
  const r=await leer(dir+'/'+tipo+'/lista.json')
  if(!r||!Number.isFinite(r.at)||now-r.at>90000||r.at>now+2000||!Array.isArray(r.jobs))return null
  const id=tipo==='VIDEO'?/^[a-f0-9-]{36}$/:clave
  return r.jobs.filter(j=>clave.test(j?.lote)&&id.test(j.id)&&Number.isSafeInteger(j.fecha))
    .map(({lote,id,fecha})=>({tipo,lote,id,fecha}))
}

export async function coordinar({dir='/turnos',avisos='/avisos',memoriales,ejecutar,ahora=Date.now,log}){
  if(!restantes(ahora()))return
  return exclusivo(dir,async()=>{
    const now=ahora()
    const [videos,shorts,prev,disco]=await Promise.all([
      lista(avisos,'VIDEO',now),lista(avisos,'SHORT',now),leer(dir+'/turno.json'),statfs(dir)])
    if(!videos||!shorts){log('[noche] esperando informe de motor',!videos?'VIDEO':'SHORT');return}
    if(disco.bavail*disco.bsize<10*1024**3){log('[noche] espacio bajo');return}
    const pendientes=[...videos,...shorts,...await memoriales()]
    while(pendientes.length){
      const t=ahora()
      const p=elegir(pendientes,prev?.lote,t)
      if(!p)return
      const {lote,tipo}=p
      const turno={lote,tipo,at:t,hasta:t+Math.min(30000,(restantes(t)-margen[tipo]*60)*1000)}
      const externo=tipo==='VIDEO'||tipo==='SHORT'
      if(externo)turno.id=p.id
      await writeFile(dir+'/turno.tmp',JSON.stringify(turno),{mode:0o644})
      await rename(dir+'/turno.tmp',dir+'/turno.json')
      if(externo)return tipo
      if(await ejecutar(p))return tipo
      // Una foto inválida o un retiro no detiene a las demás familias.
      pendientes.splice(pendientes.indexOf(p),1)
    }
  })
}
