import { useEffect, useState, useCallback, useRef } from 'react'
import { Film, CheckCircle2, Lock, RefreshCw, Youtube, Loader2, AlertTriangle } from 'lucide-react'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Button } from '@/components/ui/button'

const base='/digitales/cine/'
const styles={normal:'El vuelo · ritmo habitual',lectura:'Lectura más pausada',paisaje:'Paisaje sin personaje'}
const format=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')

function Corte({job,run,busy,account,enabled}){
  const [src,setSrc]=useState(''),[error,setError]=useState('')
  const [checked,setChecked]=useState(false),[choice,setChoice]=useState(styles[job.choice]?job.choice:'normal')
  const [consent,setConsent]=useState(false),[onlyPet,setOnlyPet]=useState(false)
  const [kids,setKids]=useState(''),[evidence,setEvidence]=useState('')
  const ready=!!job.digest
  useEffect(()=>{
    if(!ready)return
    let closed=false,url
    orbitApiBlob(base+job.id+'/video/'+job.cut).then(blob=>{
      if(!closed){url=URL.createObjectURL(blob);setSrc(url)}
    }).catch(e=>{if(!closed)setError(e.message)})
    return ()=>{closed=true;if(url)URL.revokeObjectURL(url)}
  },[job.id,job.cut,ready])
  const mayPublish=account&&enabled&&job.eligible&&job.privateOnly===false
  const save=publish=>run(job.id+'/aprobar',{cut:job.cut,digest:job.digest,checked,publish,
    channel:account?.id,kids:kids==='si',permission:consent,onlyPet,evidence},
    publish?'Carga iniciada. La entrega a la familia sigue apagada.':'Aprobación guardada en Orbit.')
  return <article className="space-y-4 p-4 sm:p-5 rounded-2xl bg-white border border-gray-200 min-w-0">
    <div className="flex flex-wrap gap-3 justify-between items-center">
      <div><p className="text-xs uppercase tracking-widest text-gray-500">Homenaje · {job.species}</p>
      <h2 className="text-2xl font-semibold text-[#263218]">{job.name}</h2></div>
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1.5 text-xs text-amber-900"><Lock size={13}/> {job.privateOnly?'Solo revisión privada':'Revisión en Orbit'}</span>
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {ready ? src?<video className="w-full rounded-xl aspect-video bg-stone-950" controls controlsList="nodownload" playsInline src={src}/>:
      !error&&<p className="text-sm text-gray-500">Cargando la película privada…</p>:
      <div className="p-5 bg-stone-50 rounded-xl text-sm">
        {job.error?<p className="text-red-700">{job.error}</p>:<>
        <div className="flex gap-2 items-center"><Loader2 className="animate-spin" size={16}/>{job.state==='generando'?'Generando la película · '+job.progress+' %':'Esperando turno'}</div>
        <progress className="mt-3 w-full accent-[#456138]" value={job.progress} max="100"/></>}
      </div>}
    {job.quality&&<p className="flex items-center gap-2 text-sm text-green-800"><CheckCircle2 size={16}/>{format(job.seconds)} · {job.quality.shots} planos · Imagen y sonido verificados</p>}
    {job.team?.length>0&&<details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Equipo de producción · {job.team.length} de 5 etapas{job.policyVersion!=null && ` · Configuración ${job.policyVersion}`}</summary>
      <dl className="mt-3 space-y-2">{job.team.map(({role,decision})=><div key={role}>
        <dt className="font-medium">{role}</dt><dd>{decision}</dd>
      </div>)}</dl>
    </details>}
    {job.review&&<div className="rounded-lg bg-teal-50 text-teal-950 p-3 text-sm">
      <strong>Claude · Revisión técnica</strong>
      <p>{job.review.note||'Sin respuesta confirmada. Revisa el corte manualmente.'}</p>
      <p className="mt-1">Solo métricas del archivo. El parecido requiere tu revisión.</p>
    </div>}
    {enabled&&job.eligible===false&&<p className="text-sm text-gray-600">Pedido anterior a la activación. Sin publicación ni entrega automática.</p>}
    {job.model&&<p className="text-sm">Base 3D · {job.model}. Compara cara, orejas y pelaje con las fotos antes de aprobar.</p>}
    {job.warnings?.length>0&&<div className="bg-amber-50 text-amber-900 text-sm p-3 rounded-lg">{job.warnings.map((w,i)=><p key={i}>{w}</p>)}</div>}
    <details className="text-sm"><summary className="cursor-pointer font-semibold">Selección de la familia</summary>
      <p className="my-2">{Array.isArray(job.qualities)&&job.qualities.join(' · ')}</p>
      {Array.isArray(job.texts)&&job.texts.map((s,i)=><blockquote key={i} className="border-l-2 border-amber-500 pl-3 my-3 whitespace-pre-wrap break-words">{s}</blockquote>)}
    </details>
    {['revisar','error'].includes(job.state)&&<div className="flex gap-2 flex-wrap items-center">
      <select aria-label="Montaje" className="rounded-lg p-2 text-sm border border-gray-200 bg-white" value={choice} onChange={e=>setChoice(e.target.value)}>
        {Object.entries(styles).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <Button variant="secondary" disabled={busy} onClick={()=>run(job.id+'/generar',{choice},'Nueva versión en cola.')}>{ready?'Crear otro corte':'Reintentar'}</Button>
    </div>}
    {['revisar','aprobado'].includes(job.state)&&<div className="space-y-3 border-t border-gray-100 pt-4 text-sm">
      {job.state==='aprobado'&&<p className="text-green-800 font-semibold">Aprobado en Orbit</p>}
      {(job.state==='revisar'||mayPublish)&&<label className="flex items-start gap-2"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>Revisé el parecido del personaje con las fotos, el orden, los textos y el sonido.</label>}
      {job.state==='revisar'&&<Button disabled={!checked||!src||busy} onClick={()=>save(false)}>Aprobar sin publicar</Button>}
      {mayPublish&&<div className="space-y-3">
        <p>YouTube oculto · {account.title} · Cualquier persona con el enlace podrá verlo.</p>
        <label className="block"><input type="checkbox" checked={onlyPet} onChange={e=>setOnlyPet(e.target.checked)}/> Solo aparece la mascota, sin información privada.</label>
        <label className="block"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> Verifiqué la autorización de difusión.</label>
        <input className="border rounded-lg w-full p-2" maxLength={160} placeholder="Referencia de autorización en Orbit" value={evidence} onChange={e=>setEvidence(e.target.value)}/>
        <select className="border p-2 rounded-lg mr-2" value={kids} onChange={e=>setKids(e.target.value)}><option value="">¿Dirigido a niños?</option><option value="no">No</option><option value="si">Sí</option></select>
        <Button disabled={!checked||!src||!onlyPet||!consent||!kids||!evidence.trim()||busy} onClick={()=>save(true)}>Aprobar, subir oculto y entregar al completar el pedido</Button>
      </div>}
    </div>}
  </article>
}

export default function CineOrbit(){
  const [data,setData]=useState(null),[selected,select]=useState(''),[busy,setBusy]=useState(false)
  const [error,setError]=useState(''),[message,setMessage]=useState('')
  const version=useRef(0)
  const refresh=useCallback(async()=>{
    const v=++version.current
    try{const result=await orbitApi(base+'bandeja');if(v===version.current){setData(result);setError('')}}
    catch(e){if(v===version.current){setData(null);setError(e.message)}}
  },[])
  useEffect(()=>{refresh();const t=setInterval(refresh,15000);window.addEventListener('focus',refresh)
    return()=>{clearInterval(t);window.removeEventListener('focus',refresh);version.current++}},[refresh])
  async function run(endpoint,body,label){
    if(busy)return
    setBusy(true);setMessage('')
    try{
      const result=await orbitApi(base+endpoint,{method:'POST',body})
      if(endpoint==='google'){window.location.assign(result.url);return}
      await refresh();setMessage(label)
    }catch(e){setMessage(e.message)}finally{setBusy(false)}
  }
  async function connect(e){
    const file=e.target.files?.[0];e.target.value=''
    if(!file)return
    try{
      if(file.size>24000)throw new Error()
      const {web}=JSON.parse(await file.text())
      if(!web)throw new Error()
      await run('google',{web})
    }catch{setMessage('Selecciona el JSON del cliente OAuth de aplicación web.')}
  }
  const job=data?.jobs.find(x=>x.id===selected)||data?.jobs[0]
  return <div className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3 items-center">
      <div><h1 className="flex items-center gap-2 font-bold text-xl text-[#263218]"><Film size={21}/> Videos conmemorativos</h1>
      <p className="text-sm text-gray-500 mt-1">Producción automática cada cinco minutos · Envíos a familias apagados</p></div>
      <Button variant="secondary" onClick={refresh}><RefreshCw size={14}/> Actualizar</Button>
    </div>
    {error&&<p role="alert" className="bg-red-50 text-red-800 p-3 rounded-lg">{error}</p>}
    {message&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-blue-950">{message}</p>}
    {!data&&!error&&<p>Consultando videos…</p>}
    {data&&<>
      <div className="flex gap-2 flex-wrap text-sm">
        <span className="rounded-full px-3 py-1 bg-white">{data.jobs.length} pendientes</span>
        <span className="rounded-full px-3 py-1 bg-white">{data.jobs.filter(j=>j.state==='revisar').length} por revisar</span>
        <span className="rounded-full px-3 py-1 bg-white">{data.worker?'Motor conectado':'Esperando motor'}</span>
        {data.last&&<span className="px-3 py-1 text-gray-500">Última lectura {new Date(data.last).toLocaleTimeString('es-CO')}</span>}
      </div>
      {data.problem&&<p className="text-amber-900 flex gap-2"><AlertTriangle/> Hay un problema de sincronización. Orbit volverá a intentarlo.</p>}
      <details className="bg-white border border-gray-200 p-4 rounded-xl text-sm">
        <summary className="cursor-pointer"><Youtube className="inline text-red-600 mr-2" size={18}/>YouTube · {data.account?.title||'Sin conectar'}{!data.enabled?' · Publicación apagada':''}</summary>
        {data.admin?data.account?<Button variant="secondary" disabled={busy} onClick={()=>run('desconectar',{},'Canal desconectado de Orbit.')}>Desconectar de Orbit</Button>:
        <div className="mt-3 space-y-3"><p>Activa YouTube Data API v3 en Google Cloud. Crea el cliente OAuth de aplicación web con esta URI exacta.</p>
        <code className="block break-all">{data.redirect}</code>
        <label className="block">Conectar el canal con el JSON de Google <input disabled={busy} type="file" accept=".json" onChange={connect}/></label>
        <p>El alta del canal no publica videos. La conexión queda guardada en el servidor hasta desconectarla o hasta que Google revoque el acceso.</p></div>:<p>El administrador gestiona el canal de YouTube.</p>}
      </details>
      {job?<div className="grid gap-4 items-start lg:grid-cols-[18rem_1fr]">
        <div className="space-y-2">{data.jobs.map(j=><button key={j.id} onClick={()=>{select(j.id);setMessage('')}} aria-pressed={job.id===j.id}
          className={'w-full text-left p-4 rounded-xl border '+(j.id===job.id?'bg-[#263218] text-white border-[#263218]':'bg-white border-gray-200')}>
          <span className="block font-semibold">{j.name}</span><span className="text-sm opacity-80">{j.species} · {j.state}{j.state==='generando'?' '+j.progress+' %':''}</span>
        </button>)}</div>
        <Corte key={job.id+job.cut} job={job} account={data.account} enabled={data.enabled} run={run} busy={busy}/>
      </div>:<p className="text-sm p-6 bg-white rounded-xl">No hay pedidos pendientes de video. Las selecciones nuevas aparecerán aquí.</p>}
    </>}
  </div>
}
