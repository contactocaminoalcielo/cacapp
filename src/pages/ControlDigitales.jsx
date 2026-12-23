import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock3, ExternalLink, Film, Instagram, LockKeyhole, Moon, RefreshCw, Search, Youtube } from 'lucide-react'
import { useConfirm } from '@/contexts/ConfirmContext'
import { orbitApi } from '@/lib/orbitApi'
import { Button } from '@/components/ui/button'
import { buildBoard, duration, selectBoard, states, types, when } from './controlEstados.mjs'

const badges = {
  automatic:'bg-emerald-50 text-emerald-800', manual:'bg-slate-100 text-slate-700',
  working:'bg-blue-50 text-blue-800', publishing:'bg-blue-50 text-blue-800',
  review:'bg-amber-50 text-amber-900', private:'bg-orange-50 text-orange-900',
  error:'bg-red-50 text-red-800', photos:'bg-slate-100 text-slate-600',
  queue:'bg-indigo-50 text-indigo-800', unknown:'bg-stone-100 text-stone-700',
}
const metrics = [
  ['generated','Generados', Film], ['automatic','Publicación automática', CheckCircle2],
  ['manual','Registro manual', Clock3], ['error','Incidencias', AlertTriangle],
]
const pageSize = 10
const input = 'h-11 min-w-0 rounded-lg bg-white border border-slate-300 px-3 text-sm text-slate-800 focus:outline-blue-600'
const request = path => orbitApi('/digitales/' + path)

async function snapshot() {
  const [primary, cine, shorts] = await Promise.allSettled([
    request('control'), request('cine/bandeja'), request('shorts/bandeja'),
  ])
  if (!Array.isArray(primary.value?.items) || !Number.isFinite(primary.value.now))
    throw new Error(primary.reason?.message || 'No se pudo consultar el centro de control.')
  const missing = []
  const jobs = (source, kind) => {
    if (!Array.isArray(source.value?.jobs) || source.value.problem) {
      missing.push(kind)
      return null
    }
    return source.value.jobs
  }
  const board = buildBoard({ ...primary.value, VIDEO: jobs(cine,'películas'), SHORT: jobs(shorts,'Shorts') })
  return { ...board, missing, ultimo:primary.value.ultimo }
}

function Detail({ item, retry, pending }) {
  const { state, note, link, published, generated, render, upload, tipo } = item
  const Icon = state === 'error' ? AlertTriangle : state === 'private' ? LockKeyhole :
    state === 'automatic' ? CheckCircle2 : state === 'working' ? Activity : null
  const elapsed = generated && published && published >= generated ? duration((published - generated) / 1000) : ''
  return <div className="min-w-0 space-y-1.5 text-[13px] leading-5">
    <div className="flex items-center gap-2 flex-wrap">
      <strong className="md:hidden text-slate-800">{types[tipo]}</strong>
      <span className={'inline-flex items-center gap-1.5 font-semibold text-xs px-2.5 py-1 rounded-full ' + badges[state]}>
        {Icon && <Icon size={14} aria-hidden="true" />}{states[state]}
      </span>
    </div>
    <p className="text-slate-700 break-words">{note}</p>
    {item.nuevo===false&&item.sinCorte&&<p className="text-amber-900">Anterior a la publicación automática.</p>}
    {item.retry && <Button className="min-h-11" variant="secondary" disabled={pending}
      onClick={()=>retry(item)}>Regenerar {types[tipo].toLowerCase()}</Button>}
    {item.visibilidad && <p className="text-slate-600">YouTube · {item.visibilidad==='public'?'Público':'Oculto'}</p>}
    {(item.ajustada || item.recuperada || item.segundas) && <p className="text-teal-800">
      {[item.ajustada && 'Foto ajustada',item.recuperada && 'Fallo recuperado',item.segundas && 'Segunda lectura visual'].filter(Boolean).join(' · ')}
    </p>}
    {generated > 0 && <div className="text-slate-600">
      <p>Generado · {when(generated)}</p>
      <p>Producción · {duration(render) || 'Sin medición'}</p>
    </div>}
    {published > 0 && <div className="text-slate-600">
      <p>{state === 'manual' ? 'Registro' : 'Publicado'} · {when(published)}</p>
      {upload > 0 ? <p>Subida y verificación · {duration(upload)}</p> :
        elapsed && state === 'automatic' && <p>Del corte a publicación · {elapsed}</p>}
    </div>}
    {link && <a href={link} rel="noopener noreferrer" target="_blank"
      className="inline-flex min-h-11 items-center gap-1.5 text-blue-700 hover:underline font-semibold">
      {tipo === 'MEMORIAL' ? <Instagram size={16} /> : <Youtube size={17} />}
      {tipo === 'MEMORIAL' ? 'Ver en Instagram' : 'Ver en YouTube'} <ExternalLink size={13} />
    </a>}
  </div>
}

function Cierre({data}) {
  if (!data?.grupos || !data.piloto || !Number.isFinite(data.fin)) return null
  const filas=Object.keys(types).map(tipo=>[tipo,data.grupos[tipo]])
  if(filas.some(([,g])=>!g))return null
  const total=clave=>filas.reduce((n,[,g])=>n+g[clave],0)
  const generados=total('generados'), intentos=generados+total('fallidos')
  const ia=data.piloto
  return <section className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700" aria-label="Informe automático">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="font-semibold text-[#0B1D4F]">Cierre automático · {when(data.fin)} · Bogotá</h3>
      <span>{intentos ? generados+' de '+intentos+' generados ('+(generados*100/intentos).toLocaleString('es-CO',{maximumFractionDigits:1})+' %)' : 'Sin intentos registrados'} · Meta 95 %</span>
    </div>
    <div className="overflow-x-auto mt-2">
      <table className="w-full text-right whitespace-nowrap text-xs sm:text-sm tabular-nums">
        <thead className="text-slate-600"><tr>{['Producto','Generados','Fallos','Privados','En revisión','Publicación auto.','Tiempo medio'].map(t=><th key={t} className="p-2 first:text-left font-medium">{t}</th>)}</tr></thead>
        <tbody>{filas.map(([tipo,g])=><tr className="border-t border-slate-100" key={tipo}>
          <th className="text-left p-2 font-semibold">{types[tipo]}</th>
          {[g.generados,g.fallidos,g.privados,g.revision,g.automaticos,g.medidos?duration(g.segundos/g.medidos):'—'].map((v,i)=><td key={i} className={'p-2 '+(i===1&&v?'font-semibold text-red-700':'')}>{v}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="mt-2 text-xs leading-5">Fotos ajustadas · {total('ajustes')}　Recuperaciones · {total('recuperados')}　Piezas aprobadas tras segunda lectura · {total('segundas')}</p>
    <p className="text-xs leading-5">Piloto de Claude · {ia.confirmados} de {ia.intentos} revisiones confirmadas · {ia.tokens} tokens registrados. El porcentaje mide generación y los tiempos usan los cortes con medición.</p>
  </section>
}

function Night({ board, select, pressed }) {
  const { range, metrics:values } = board
  return <section className="rounded-2xl bg-[#0B1D4F] text-white px-4 sm:px-6 py-5" aria-label="Resumen nocturno">
    <div className="flex items-center flex-wrap justify-between gap-3">
      <div className="flex items-center gap-3">
        <Moon className="text-[#F5C842] shrink-0" size={22} />
        <div>
          <h3 className="font-bold text-[15px]">{range.live ? 'Turno nocturno en curso' : 'Último turno nocturno'}</h3>
          <p className="text-[13px] text-blue-100">{when(range.start)} – {when(range.end)} · Bogotá</p>
        </div>
      </div>
      <button onClick={select} aria-pressed={pressed} className="min-h-11 rounded-lg border border-blue-200/50 px-3 font-semibold text-sm hover:bg-white/10">
        {pressed ? 'Volver a todos' : 'Ver turno'}
      </button>
    </div>
    <div className="grid grid-cols-2 lg:grid-cols-4 mt-4 gap-x-3 gap-y-4 border-t border-white/20 pt-4">
      {metrics.map(([key, text, Icon]) => <div key={key} className="flex gap-2.5 items-center">
        <span className="text-[26px] font-bold tabular-nums">{values[key]}</span>
        <span className="leading-4 text-[13px] text-blue-50"><Icon size={14} className="inline mr-1.5 text-blue-200" />{text}</span>
      </div>)}
    </div>
    <p className="text-xs text-blue-100 mt-3">Se cuentan digitales por evento registrado en el turno. Una pieza puede generarse y publicarse en la misma noche.</p>
  </section>
}

export default function ControlDigitales({ services, openOrder, vista, disponibles=[], enviar, busy={}, refresh }) {
  const {confirm}=useConfirm()
  const [pending,setPending]=useState(false)
  const [notice,setNotice]=useState('')
  const [cierre,setCierre]=useState(null)
  const [enCola,setEnCola]=useState(new Set())
  const ready=useMemo(()=>new Map(disponibles.map(s=>[s.servicio_id,s])),[disponibles])
  async function retry(item){
    if(pending||!item.retry)return
    const mem=services.find(s=>s.servicio_id===item.servicio)?.piezas?.find(p=>p.tipo==='MEMORIAL')
    if(item.tipo==='MEMORIAL' && mem?.estado!=='ERROR'){
      setNotice('El memorial cambió. Actualiza el pedido.');return
    }
    if(!await confirm('Se pondrá en la cola nocturna de Bogotá con las fotos del pedido. Esta acción no envía WhatsApp.',
        {title:'Regenerar '+types[item.tipo].toLowerCase()+' de '+item.mascota,confirmLabel:'Poner en cola'}))return
    setPending(true)
    setNotice('')
    try{
      const body=mem && item.tipo==='MEMORIAL'?{servicio_id:item.servicio,formato:mem.formato||'1080x1350',ajuste:mem.ajuste_foto||null,fallido:true}:item.retry.body
      const result=await orbitApi('/digitales/'+item.retry.path,{method:'POST',body})
      if(item.tipo==='SHORT'&&!['cola','descargando','generando'].includes(result?.state))throw Error('El Short no quedó en cola. Actualiza su estado.')
      setEnCola(prev=>new Set(prev).add(item.servicio+item.tipo+item.changed))
      setNotice(types[item.tipo]+' de '+item.mascota+' en cola para el turno nocturno.')
      setRevision(v=>v+1)
      await refresh()
    }catch(e){setNotice(e.message||'No se pudo confirmar el reintento. Actualiza antes de repetir.')}
    finally{setPending(false)}
  }
  const [board, setBoard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState('all')
  const [state, setState] = useState('')
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const list = useRef(null)
  useEffect(() => {
    let closed = false, timer
    async function run() {
      if (document.hidden) { timer = setTimeout(run, 30000); return }
      setLoading(true)
      let delay = 90000
      try {
        const data = await snapshot()
        if (closed) return
        setBoard(data)
        setError('')
        if (data.range.live || data.rows.some(p => ['working','publishing'].includes(p.state))) delay = 30000
      } catch (e) {
        if (!closed) setError(e.message || 'No se pudo consultar el panel.')
      } finally {
        if (!closed) { setLoading(false); timer = setTimeout(run, delay) }
      }
    }
    run()
    return () => { closed = true; clearTimeout(timer) }
  }, [revision])
  useEffect(()=>{
    if(!vista)return
    setCierre(vista.fin?vista:null)
    setScope(vista.fin?'cierre':vista.filtro)
    setState(['error','private','review'].includes(vista.filtro)?vista.filtro:'')
    setQuery('');setType('');setPage(1)
  },[vista])
  const result = useMemo(() => board && selectBoard(board, { query, scope, state, type, cierre }), [board, query, scope, state, type,cierre])
  const known = useMemo(() => new Set(services.map(s => s.servicio_id)), [services])
  const total = result?.pets.length || 0
  const pendientes=useMemo(()=>board?.rows.filter(p=>p.sinCorte)||[],[board])
  const nuevos=pendientes.filter(p=>p.nuevo===true).length
  const anteriores=pendientes.filter(p=>p.nuevo===false).length
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(page, pages)
  const start = (current - 1) * pageSize
  const change = fn => e => { fn(e.target.value); setPage(1) }
  const show = key => { setScope(key); setState(''); setType(''); setQuery(''); setPage(1) }
  const shift = n => { setPage(n); list.current?.scrollIntoView({ block:'start' }) }
  return <section aria-label="Centro de control audiovisual" className="space-y-4">
    <div className="flex flex-wrap items-center gap-3 justify-between">
      <div>
        <h2 className="text-xl font-bold text-[#0B1D4F]">Centro de control audiovisual</h2>
        <p className="text-sm text-slate-600 mt-1" role="status">
          {board ? 'Última consulta · ' + when(board.now) + ' · Bogotá' : loading ? 'Consultando la producción…' : 'Consulta pendiente'}
        </p>
      </div>
      <Button className="h-11" variant="secondary" disabled={loading} onClick={() => {setRevision(v => v + 1);refresh?.()}}>
        <RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Actualizar
      </Button>
    </div>
    {error && <p role="alert" className="p-3 text-sm rounded-lg bg-red-50 text-red-800">{error} {board && 'Se conserva la última consulta.'}</p>}
    {!!board?.missing.length && <p role="alert" className="p-3 text-sm rounded-lg bg-amber-50 text-amber-900">
      Datos parciales. No se pudo leer la cola de {board.missing.join(' y ')}. Los totales pueden estar incompletos.
    </p>}
    {board && <>
      {notice&&<p role="status" className="rounded-xl bg-blue-50 text-blue-950 px-4 py-3">{notice}</p>}
      {!vista&&<Night board={board} pressed={scope === 'night'} select={() => show(scope === 'night' ? 'all' : 'night')} />}
      <details open={!vista} className="rounded-xl bg-white border border-slate-200"><summary className="cursor-pointer p-3 text-sm font-medium">Detalle del último cierre y tiempos por producto</summary><Cierre data={board.ultimo}/></details>
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden scroll-mt-20" ref={list}>
        <div className="p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <h3 className="text-base font-bold text-[#0B1D4F]">Seguimiento por mascota</h3>
            <span aria-live="polite" className="text-sm text-slate-600">{total} pedidos · {state ? result.counts[state] || 0 : result.counts.all} digitales</span>
          </div>
          {scope==='cierre'&&<p className="text-sm text-slate-600">El resumen conserva las cifras del cierre. La lista refleja el estado actual de cada pieza.</p>}
          {['faltantes','nuevos','anteriores'].includes(scope)&&<div>
            <p className="text-sm text-slate-600">Pedidos en proceso con fotos registradas hasta el día del último turno cerrado. Incluye fallos y piezas sin intento registrado.</p>
            <div className="flex flex-wrap gap-2 mt-2" role="group" aria-label="Sin corte desde la activación de Calidad">
              {[['faltantes','Todos',pendientes.length],['nuevos','Desde la activación',nuevos],['anteriores','Anteriores',anteriores]].map(([k,txt,n])=>
                <button key={k} aria-pressed={scope===k} className={'rounded-lg px-3 min-h-11 font-semibold text-sm '+(scope===k?'bg-blue-950 text-white':'bg-slate-100 text-blue-950')}
                  onClick={()=>show(k)}>{txt} · {n}</button>)}
            </div>
          </div>}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="relative min-w-0">
              <Search size={16} className="absolute top-3.5 left-3 text-slate-500" />
              <input aria-label="Buscar mascota o pedido" placeholder="Mascota o pedido" type="search" value={query} onChange={change(setQuery)} className={input + ' w-full pl-9'} />
            </label>
            <select className={input} aria-label="Periodo" value={scope} onChange={change(setScope)}>
              <option value="all">Activos e historial reciente</option>
              {cierre&&<option value="cierre">{({error:'Fallos',generated:'Generados',private:'Privados',review:'En revisión',published:'Publicados'})[cierre.filtro]} · {when(cierre.fin)}</option>}
              <option value="pendientes">Fallos sin envío</option>
              <option value="faltantes">Sin corte del último turno o anteriores</option>
              <option value="nuevos">Sin corte desde la activación</option>
              <option value="anteriores">Sin corte antes de la activación</option>
              <option value="active">Sin envío registrado</option>
              <option value="night">{board.range.live ? 'Turno en curso' : 'Último turno'}</option>
              <option value="week">Actividad de 7 días</option>
            </select>
            <select className={input} aria-label="Producto" value={type} onChange={change(setType)}>
              <option value="">Todos los productos</option>
              {Object.entries(types).map(([k,v]) => <option value={k} key={k}>{v}</option>)}
            </select>
            <select className={input} aria-label="Estado" value={state} onChange={change(setState)}>
              <option value="">Todos los estados ({result.counts.all})</option>
              {Object.entries(states).map(([k,v]) => <option value={k} key={k}>{v} ({result.counts[k] || 0})</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Estados frecuentes">
            {Object.entries(states).filter(([k]) => result.counts[k] || state === k).map(([k,v]) =>
              <button key={k} aria-pressed={state === k} onClick={() => { setState(state === k ? '' : k); setPage(1) }}
                className={'rounded-lg text-[13px] font-semibold min-h-11 px-3 hover:underline ' +
                  (state === k ? 'bg-[#0B1D4F] text-white' : badges[k])}>{v} · {result.counts[k] || 0}</button>)}
          </div>
          <p className="text-[13px] text-slate-600">Automática exige confirmación de la plataforma y del agente. Manual incluye enlaces registrados por el equipo. WhatsApp requiere confirmación.</p>
        </div>
        {total === 0 ? <div className="border-t p-7 text-center text-slate-600 text-sm">
          <p>{scope === 'night' && !query && !type && !state ? 'No hay actividad registrada para este turno.' : 'No hay digitales que coincidan con estos filtros.'}</p>
          <Button variant="ghost" className="mt-2 h-11 text-blue-700" onClick={() => show('all')}>Ver todos</Button>
        </div> : <>
          <div className="hidden md:grid grid-cols-4 bg-slate-50 text-[#0B1D4F] font-semibold text-sm px-5 py-3 gap-4 border-t border-slate-200">
            <span>Pedido</span>
            {Object.entries(types).map(([k,v]) => <span className="flex items-center gap-2" key={k}>
              {k === 'MEMORIAL' ? <Instagram size={15} /> : <Youtube size={16} />}{v}
            </span>)}
          </div>
          {result.pets.slice(start, start + pageSize).map(group =>
            <article key={group.id} className="grid md:grid-cols-4 gap-4 p-4 md:p-5 border-t border-slate-200">
              <div className="flex flex-wrap md:block items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <h4 className="text-base font-bold text-[#0B1D4F] break-words">{group.name || 'Sin nombre'}</h4>
                  <p className="text-xs text-slate-600 mt-1">#{group.id.slice(0,8)}{group.sent ? ' · Envío registrado' : ''}</p>
                </div>
                {known.has(group.id) && <Button className="md:mt-2 h-11 px-3" variant="secondary" onClick={() => openOrder(group.id)}>Ver pedido</Button>}
                {!group.sent&&ready.has(group.id)&&<Button className="mt-2 min-h-11" disabled={!!busy['envio:'+group.id]}
                  onClick={()=>enviar(ready.get(group.id))}>Revisar envío</Button>}
              </div>
              {Object.keys(types).map(k => group.pieces[k] ?
                <Detail key={k} item={group.pieces[k]} retry={retry} pending={pending||enCola.has(group.id+k+group.pieces[k].changed)} /> :
                <span key={k} className="hidden md:block text-slate-400" aria-label="Sin pieza visible">—</span>)}
            </article>)}
          {pages > 1 && <div className="flex flex-wrap gap-2 items-center justify-between p-4 border-t border-slate-200">
            <p className="text-sm text-slate-600">Pedidos {start + 1}–{Math.min(start + pageSize,total)} de {total}</p>
            <div className="flex gap-2">
              <Button className="size-11 p-0" variant="secondary" aria-label="Anterior" disabled={current === 1} onClick={() => shift(current-1)}><ChevronLeft size={17} /></Button>
              <Button className="size-11 p-0" variant="secondary" aria-label="Siguiente" disabled={current === pages} onClick={() => shift(current+1)}><ChevronRight size={17} /></Button>
            </div>
          </div>}
        </>}
      </div>
    </>}
  </section>
}
