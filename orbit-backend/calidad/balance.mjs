import {controlSQL} from '../src/control-digitales.js'
import {faltaCorte} from '../src/supervisor-digital.js'

// Bogotá UTC-5. Solo se cierra un turno completo, nunca se extrapola uno en curso.
const hora=3600000,dia=24*hora
export function turnoCerrado(now){
  const fin=Math.floor((now-11*hora)/dia)*dia+11*hora
  return {inicio:fin-8*hora,fin}
}

export function resumen(turno,items,motores,piloto){
  const dentro=ms=>ms>=turno.inicio && ms<turno.fin
  const grupos={}
  for(const tipo of ['VIDEO','SHORT','MEMORIAL']){
    grupos[tipo]={generados:0,fallidos:0,automaticos:0,manuales:0,privados:0,revision:0,
      segundos:0,medidos:0,ajustes:0,recuperados:0,segundas:0}
  }
  const vistos=new Set()
  let sinCorte=0
  for(const d of items){
    const key=d.tipo+'/'+d.servicio
    if(vistos.has(key))continue
    vistos.add(key)
    const g=grupos[d.tipo],j=motores.get(key)
    if(faltaCorte(d,j??undefined,turno.inicio))sinCorte++
    const fecha=Number(d.terminado||j?.updated||j?.at)*1000
    const generado=dentro(Date.parse(d.generado_en)) ||
      (dentro(fecha) && (d.terminado || (j?.state==='revisar' && j.digest)))
    const publicado=d.estado==='PUBLICADO' && dentro(Date.parse(d.publicado_en)) && d.enlace
    if(publicado && d.origen==='auto')g.automaticos++
    if(publicado && d.origen==='manual')g.manuales++
    if(!generado){
      if((d.estado==='ERROR' && dentro(Date.parse(d.updated_at))) ||
         (j?.state==='error' && dentro(fecha)))g.fallidos++
      continue
    }
    g.generados++
    const s=Number(d.segundos||j?.renderSeconds)
    if(Number.isFinite(s)&&s>0){g.medidos++;g.segundos+=s}
    if(d.ajustada)g.ajustes++
    if(d.recuperada)g.recuperados++
    if(d.segundas)g.segundas++
    if(!publicado){
      if(d.calidad==='PRIVADO'||!d.permiso||!d.nuevo)g.privados++
      else g.revision++
    }
  }
  const registros=piloto.filter(x=>dentro(x.at))
  const revisados=registros.filter(x=>x.state==='revisado' && Number.isSafeInteger(x.input) && Number.isSafeInteger(x.output))
  const tokens=revisados.reduce((n,x)=>n+x.input+x.output,0)
  return {...turno,grupos,sinCorte,piloto:{intentos:registros.length,confirmados:revisados.length,tokens}}
}

// Se ejecuta en Calidad bajo el mismo bloqueo. Solo metadatos por pedido,
// un registro agregado por turno, sin nombres, textos, URL, imágenes ni MP4.
export function cierreDiario({read,sql,idFor,sqlShort,identify}){
  let siguiente=0
  return async(db,now=Date.now())=>{
    if(now<siguiente)return
    const turno=turnoCerrado(now)
    siguiente=now+5*60000
    if(now>=turno.fin+16*hora)return
    const clave=new Date(turno.fin).toISOString().slice(0,10)
    const hecho=await db.query("SELECT 1 FROM public.config_operativa WHERE modulo='BALANCE_DIGITALES' AND clave=$1",[clave])
    if(!hecho.rowCount){
      const {rows}=await db.query(controlSQL)
      const motores=new Map()
      for(const {pedido} of (await db.query(sql)).rows){
        const job=await read('/privado/'+idFor(pedido)+'.json')
        if(!/^[a-f0-9-]{36}$/.test(job?.cut||''))continue
        motores.set('VIDEO/'+pedido.service,await read('/cola/'+job.cut+'/resultado.json'))
      }
      for(const pedido of (await db.query(sqlShort)).rows){
        const {id}=identify(pedido)
        motores.set('SHORT/'+pedido.service,await read('/shorts/'+id+'/resultado.json'))
      }
      const piloto=await read('/privado/piloto-claude.json')||[]
      const informe=resumen(turno,rows,motores,piloto)
      await db.query(`INSERT INTO public.config_operativa(modulo,clave,valor)
        VALUES('BALANCE_DIGITALES',$1,$2::jsonb) ON CONFLICT(modulo,clave) DO NOTHING`,[clave,informe])
    }
    siguiente=turno.fin+dia
  }
}
