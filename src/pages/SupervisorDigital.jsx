import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Activity, ArrowUpRight } from 'lucide-react'
import { orbitApi } from '@/lib/orbitApi'
import { estadoCanal, totalTurno, proximaLectura } from './supervisorDigital.mjs'
import { when, night } from './controlEstados.mjs'

const acciones=[['generados','Generados','generated'],['fallos','Fallos','error'],
  ['revision','En revisión','review'],['privados','Privados','private'],['publicados','Publicados','published']]
export default function SupervisorDigital({show,ready,revision=0,renovado=false}){
  const [resumen,setResumen]=useState(null)
  const [fallo,setFallo]=useState(false)
  const [actualizando,setActualizando]=useState(false)
  const [manual,setManual]=useState(0)
  useEffect(()=>{
    let stop=false,timer,loading=false,ultima=0
    async function check(){
      if(stop||document.hidden||loading)return
      clearTimeout(timer)
      loading=true
      setActualizando(true)
      let delay=90000
      try{
        const data=await orbitApi('/digitales/supervisor')
        delay=proximaLectura(data)
        if(!stop){setResumen(data);setFallo(false)}
      }catch{if(!stop)setFallo(true)}
      finally{
        loading=false
        ultima=Date.now()
        if(!stop){setActualizando(false);timer=setTimeout(check,delay)}
      }
    }
    const focus=()=>{if(Date.now()-ultima>3000)check()}
    check()
    document.addEventListener('visibilitychange',check)
    window.addEventListener('focus',focus)
    window.addEventListener('pageshow',focus)
    return()=>{
      stop=true;clearTimeout(timer)
      document.removeEventListener('visibilitychange',check)
      window.removeEventListener('focus',focus)
      window.removeEventListener('pageshow',focus)
    }
  },[revision,manual,renovado])
  const fin=resumen?.ultimo?.fin
  const total=totalTurno(resumen?.ultimo)
  const abierto=resumen&&night(resumen.now).live
  const vieja=resumen&&!abierto&&fin<night(resumen.now).end
  return <section className="rounded-2xl bg-[#0B1D4F] text-white p-4 mb-4 shadow-sm" aria-label="Supervisor de producción">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Activity className="text-teal-200" size={23} aria-hidden="true"/>
        <div><h2 className="font-bold">Supervisor de producción</h2>
          <p className="text-xs text-blue-100">{total?'Último cierre · '+when(fin)+' · Bogotá':'Cierre diario a las 6 a. m. de Bogotá'}</p></div>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">{['YOUTUBE','INSTAGRAM'].map(k=>{
        const canal=resumen?.canales?.[k]
        const s=estadoCanal(canal,resumen?.now)
        const Icon=s.ok&&!fallo?CheckCircle2:AlertTriangle
        const name=k==='YOUTUBE'?'YouTube':'Instagram'
        const label=fallo?'Sin actualizar':!resumen?'Consultando…':s.label
        return <div key={k} className="text-xs">
          <div className={'flex items-center gap-1 font-semibold '+(s.ok&&!fallo?'text-teal-200':'text-amber-200')}>
            <Icon size={15} aria-hidden="true"/>{name} · {label}</div>
          {canal?.at&&<p className="text-blue-100 mt-0.5">Lectura · {when(canal.at)}</p>}
        </div>
      })}
        <button type="button" className="min-h-11 rounded-lg border border-blue-200/40 px-3 text-xs font-semibold hover:bg-white/10"
          disabled={actualizando} onClick={()=>setManual(n=>n+1)}>{actualizando?'Consultando…':'Actualizar estado'}</button>
      </div>
    </div>
    {renovado&&resumen&&!fallo&&estadoCanal(resumen.canales?.YOUTUBE,resumen.now).ok&&
      <p role="status" className="mt-2 text-sm text-teal-100">Acceso de YouTube confirmado por Orbit. El último cierre conserva las cifras del turno.</p>}
    {fallo&&<p role="alert" className="text-amber-100 text-sm mt-2">No se pudo actualizar el resumen. Verifica el último cierre en Control.</p>}
    {vieja&&<p className="mt-2 text-amber-100 text-sm">El cierre más reciente todavía no está disponible.</p>}
    {total&&<div className="grid grid-cols-3 sm:grid-cols-6 gap-1 mt-3">
      {acciones.map(([k,label,filtro])=><button key={k} className="min-h-12 text-left rounded-lg px-2 py-1.5 bg-white/10 hover:bg-white/20 focus-visible:outline-white" onClick={()=>show(filtro,fin)}>
        <span className={'block text-lg leading-5 font-bold tabular-nums '+(k==='fallos'&&total.fallos?'text-amber-200':'')}>{total[k]}{k==='generados'?'/'+total.intentos:''}</span>
        <span className="text-xs">{label}</span></button>)}
      <button onClick={()=>show('enviar')} className="min-h-12 rounded-lg px-2 py-1.5 bg-teal-100 hover:bg-teal-200 text-left text-teal-950">
        <span className="block text-lg leading-5 font-bold">{ready??'…'}</span><span className="text-xs">Listos para enviar</span></button>
    </div>}
    <div className="flex items-center gap-x-4 flex-wrap text-sm">
      <button className="min-h-11 font-semibold text-blue-100 hover:underline" onClick={()=>show('pendientes')}>Ver fallos pendientes <ArrowUpRight className="inline" size={15}/></button>
      <button className="min-h-11 font-semibold text-blue-100 hover:underline" onClick={()=>show('faltantes')}>
        Ver pedidos sin corte{Number.isInteger(resumen?.ultimo?.sinCorte)?' · '+resumen.ultimo.sinCorte+' piezas al cierre':''} <ArrowUpRight className="inline" size={15}/></button>
      {abierto&&<button className="min-h-11 text-teal-100 hover:underline" onClick={()=>show('night')}>Ver turno en curso</button>}
      {resumen&&!fallo&&resumen.canales?.YOUTUBE?.codigo==='AUTORIZAR'&&
        <button className="min-h-11 font-semibold underline text-amber-200" onClick={()=>show('canal')}>Reconectar YouTube</button>}
      {resumen?.canales?.INSTAGRAM?.codigo==='AUTORIZAR'&&<span className="text-amber-200">Admin debe renovar la credencial de Meta.</span>}
    </div>
  </section>
}
