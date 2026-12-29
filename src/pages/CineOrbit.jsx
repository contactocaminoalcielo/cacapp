import { useEffect, useState, useCallback, useRef } from 'react'
import { Film, CheckCircle2, Lock, RefreshCw, Youtube, Loader2, AlertTriangle } from 'lucide-react'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Button } from '@/components/ui/button'

import {portadaCine} from './portadaCine.mjs'
import {when} from './controlEstados.mjs'
import {videoRows,labels} from './cineEstados.mjs'

const base='/digitales/cine/'
const styles={normal:'El vuelo · ritmo habitual',lectura:'Lectura más pausada'}
const format=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')

const uploading=c=>['subiendo','procesando'].includes(c.publication?.state)
const visibility=p=>p.privacy==='public'?'Público':'Oculto'
function AvisoCorreccion({job,disponibles,enviar,sending,openOrder}){
  const p=job.publication
  if(!p)return null
  if(p.state==='publicada'){
    const pedido=disponibles.find(s=>s.servicio_id===p.service&&s.piezas.some(x=>x.tipo==='VIDEO'&&x.url_publica===p.url))
    return <div className="space-y-2">
      <p role="status" className="font-semibold text-green-800">Enlace actualizado en Orbit</p>
      <div className="flex flex-wrap items-center gap-3">
        <a className="font-semibold text-red-700 underline underline-offset-2" href={p.url} target="_blank" rel="noreferrer">Ver en YouTube</a>
        {pedido?<Button size="sm" disabled={!!sending['envio:'+p.service]} onClick={()=>enviar(pedido)}>Revisar envío por WhatsApp</Button>:
          <Button size="sm" variant="secondary" onClick={()=>openOrder(p.service)}>Ver pedido</Button>}
      </div>
    </div>
  }
  if(uploading(job))return <p role="status" className="flex items-center gap-2 text-blue-900"><Loader2 size={15} className="animate-spin"/>
    {p.state==='subiendo'?'Subiendo a YouTube…':'YouTube está procesando la corrección…'} El enlace anterior sigue vigente.</p>
  if(p.state==='bloqueada')return <p className="text-amber-900">{p.reason}</p>
  if(p.state==='verificar')return <p className="text-amber-900">{p.reason} Carga pendiente de confirmación. Abre la corrección para verificarla sin volver a subirla.</p>
  return <div className="text-stone-600">
    <p>{job.approvedAt?'Aprobada en privado · Pendiente de subida':'Pendiente de revisión'} · YouTube {visibility(p).toLowerCase()}</p>
    {p.reason&&<p role="alert" className="text-amber-900">{p.reason}</p>}
  </div>
}

function Corte({job,run,busy,account,enabled}){
  const [src,setSrc]=useState(''),[error,setError]=useState('')
  const [checked,setChecked]=useState(false),[choice,setChoice]=useState(styles[job.choice]?job.choice:'normal')
  const [consent,setConsent]=useState(false),[onlyPet,setOnlyPet]=useState(false)
  const [kids,setKids]=useState(''),[evidence,setEvidence]=useState('')
  const publication=job.publication
  const ready=!!job.digest
  useEffect(()=>{
    if(!ready)return
    const controller=new AbortController()
    let closed=false,url
    // Posponer un turno evita iniciar dos descargas en StrictMode.
    setSrc('');setError('');setChecked(false)
    const route=job.retake?'correcciones/'+job.cut+'/'+job.digest:job.id+'/video/'+job.cut
    const timer=setTimeout(()=>orbitApiBlob(base+route,{signal:controller.signal}).then(async blob=>{
      if(closed)return
      const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
      if(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')!==job.digest)
        throw new Error('La vista previa no corresponde al archivo de este corte. Vuelva a abrir el pedido.')
      if(!closed){url=URL.createObjectURL(blob);setSrc(url)}
    }).catch(e=>{if(!closed)setError(e.message)}),0)
    return ()=>{closed=true;clearTimeout(timer);controller.abort();if(url)URL.revokeObjectURL(url)}
  },[job.id,job.cut,job.digest,job.retake,ready])
  const [poster,setPoster]=useState('')
  useEffect(()=>{
    if(src&&job.verifiedPet)return portadaCine(src,setPoster)
  },[src,job.verifiedPet])
  const mayPublish=!job.retake&&job.verifiedPet&&account&&enabled&&job.eligible&&job.privateOnly===false
  const save=publish=>run(job.id+'/aprobar',{cut:job.cut,digest:job.digest,checked,publish,
    channel:account?.id,kids:kids==='si',permission:consent,onlyPet,evidence},
    publish?'Carga iniciada. Orbit verificará la autorización y los demás productos antes del envío.':'Aprobación guardada en Orbit.')
  return <article className="space-y-4 p-4 sm:p-5 rounded-2xl bg-white border border-gray-200 min-w-0">
    <div className="flex flex-wrap gap-3 justify-between items-center">
      <div><p className="text-xs uppercase tracking-widest text-gray-500">Homenaje · {job.species}</p>
      <h2 className="text-2xl font-semibold text-[#263218]">{job.name}</h2></div>
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-3 py-1.5 text-xs text-amber-900"><Lock size={13}/> {job.retake?'Corrección en revisión':job.privateOnly?'Solo revisión privada':'Revisión en Orbit'}</span>
    </div>
    {error&&<p role="alert" className="text-red-700">{error}</p>}
    {ready ? src?<video className="w-full rounded-xl aspect-video bg-stone-950" controls controlsList="nodownload" playsInline src={src} poster={poster||undefined}/>:
      !error&&<p className="text-sm text-gray-500">Cargando la película privada…</p>:
      <div className="p-5 bg-stone-50 rounded-xl text-sm">
        {job.error?<p className="text-red-700">{job.error}</p>:<>
        <div className="flex gap-2 items-center"><Loader2 className="animate-spin" size={16}/>{job.state==='generando'?'Generando la película · '+job.progress+' %':'En cola nocturna · desde las 10 p. m. de Bogotá'}</div>
        <progress className="mt-3 w-full accent-[#456138]" value={job.progress} max="100"/></>}
      </div>}
    {job.template==='album-nocturno'&&<p className="text-xs text-stone-600">Álbum oficial · Cierre nocturno de Mono{job.expires?' · Archivo temporal hasta '+new Date(job.expires).toLocaleString('es-CO'):''}</p>}
    {job.quality&&job.verifiedPet&&<p className="flex items-center gap-2 text-sm text-green-800"><CheckCircle2 size={16}/>{format(job.seconds)} · Mascota visible en {job.quality.presence.length} planos animados. Verifique el parecido con las fotos.</p>}
    {ready&&job.template==='retrato-privado'&&<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
      Borrador con fotos originales. El parecido 3D sigue sin confirmar. Puedes ver este corte en privado y regenerarlo cuando ajustes las referencias.
    </p>}
    {ready&&!job.verifiedPet&&job.template!=='retrato-privado'&&<p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
      Falta verificar la mascota en la portada, las dedicatorias y el cierre. Genere otro corte antes de aprobar o publicar.
    </p>}
    {job.team?.length>0&&<details open className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Equipo de producción · {job.team.length} controles{job.policyVersion!=null && ` · Configuración ${job.policyVersion}`}</summary>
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
    {!job.retake&&<details className="text-sm"><summary className="cursor-pointer font-semibold">Selección de la familia</summary>
      <p className="my-2">{Array.isArray(job.qualities)&&job.qualities.join(' · ')}</p>
      {Array.isArray(job.texts)&&job.texts.map((s,i)=><blockquote key={i} className="border-l-2 border-amber-500 pl-3 my-3 whitespace-pre-wrap break-words">{s}</blockquote>)}
    </details>}
    {!job.retake&&['revisar','error'].includes(job.state)&&<div className="flex gap-2 flex-wrap items-center">
      <select aria-label="Montaje" className="rounded-lg p-2 text-sm border border-gray-200 bg-white" value={choice} onChange={e=>setChoice(e.target.value)}>
        {Object.entries(styles).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <Button variant="secondary" disabled={busy} onClick={()=>run(job.id+'/generar',{choice},'Nueva versión en cola.')}>{ready?'Crear otro corte':'Reintentar'}</Button>
    </div>}
    {job.retake&&job.verifiedPet&&<div className="space-y-3 border-t border-gray-100 pt-4 text-sm">
      {job.approvedAt&&<p className="font-medium text-stone-600">Revisión privada guardada el {when(job.approvedAt)} · Bogotá</p>}
      {(!job.approvedAt||publication?.revision)&&<label className="flex items-start gap-2">
        <input type="checkbox" disabled={!src||busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        Revisé el parecido, las fotos, los textos, el sonido y las advertencias de esta corrección.
      </label>}
      {publication?.revision&&<div className="space-y-3 rounded-xl border border-stone-200 p-4">
        <h3 className="font-semibold flex gap-2 items-center"><Youtube size={18} className="text-red-700"/> {account?.title} · {visibility(publication)}</h3>
        <p>{publication.privacy==='public'?'Cualquier persona podrá buscar y ver esta película.':'Podrá verla quien tenga el enlace.'} Orbit cambiará el <a className="underline" href={publication.previous} target="_blank" rel="noreferrer">enlace actual</a> al verificar el video. El anterior seguirá en YouTube.</p>
        <label className="flex items-start gap-2">
          <input type="checkbox" disabled={!src||busy} checked={onlyPet} onChange={e=>setOnlyPet(e.target.checked)}/>
          Confirmo que no aparecen datos privados y que, si aparecen personas, la familia lo aceptó.
        </label>
        <Button className="min-h-11 h-auto py-2 whitespace-normal" disabled={!checked||!src||!onlyPet||busy} onClick={()=>run('correcciones/'+job.cut+'/publicar',
          {digest:job.digest,revision:publication.revision,privacy:publication.privacy,checked,onlyPet,publish:true,verifyOnly:publication.state==='verificar'},'')}>
          {publication.state==='verificar'?'Verificar en YouTube y actualizar enlace':'Aprobar y subir a YouTube'}
        </Button>
        <p className="text-stone-600">WhatsApp requiere otra confirmación cuando estén todos los digitales.</p>
      </div>}
      {!job.approvedAt&&<Button className="min-h-10" variant="secondary" disabled={!checked||!src||busy} onClick={()=>run('correcciones/'+job.cut+'/aprobar',
        {digest:job.digest,checked,publish:false},'Revisión privada guardada. Se conserva el enlace vigente.')}>
        Guardar solo la revisión privada
      </Button>}
      <p className="text-gray-600">Copia temporal hasta el {when(job.expires)} · Bogotá.</p>
    </div>}
    {!job.retake&&job.verifiedPet&&['revisar','aprobado'].includes(job.state)&&<div className="space-y-3 border-t border-gray-100 pt-4 text-sm">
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

export default function CineOrbit({services,reload,openOrder,loading,refreshSupervisor,disponibles=[],enviar,sending={}}){
  const [board,setBoard]=useState(null),[filter,setFilter]=useState('active')
  const [search,setSearch]=useState(''),[page,setPage]=useState(0)
  const statusRequest=useRef(0)
  const deliveries=useCallback(async()=>{
    const request=++statusRequest.current
    try{
      const info=await orbitApi(base+'entregas')
      if(request===statusRequest.current)setBoard(info)
    }catch{if(request===statusRequest.current)setBoard(null)}
  },[])
  const [data,setData]=useState(null),[selected,select]=useState(''),[busy,setBusy]=useState(false)
  const [error,setError]=useState(''),[message,setMessage]=useState('')
  const version=useRef(0)
  const refresh=useCallback(async()=>{
    const v=++version.current
    try{const result=await orbitApi(base+'bandeja');if(v===version.current){setData(result);setError('')}}
    catch(e){if(v===version.current){setData(null);setError(e.message)}}
  },[])
  const update=useCallback(()=>{refresh();deliveries();reload()},[refresh,deliveries,reload])
  const [versionPrivada,verPrivada]=useState('')
  const publishing=data?.retakes?.some(uploading)
  const moving=data&&[...data.jobs,...(data.retakes||[])].some(j=>['generando','en cola','subiendo','procesando'].includes(j.state))
  useEffect(()=>{
    refresh();deliveries()
    return()=>{version.current++;statusRequest.current++}
  },[refresh,deliveries])
  useEffect(()=>{
    const tick=()=>{if(!document.hidden)update()}
    const t=setInterval(tick,90000)
    const fast=publishing||moving?setInterval(()=>{if(!document.hidden)refresh()},publishing?8000:20000):null
    document.addEventListener('visibilitychange',tick)
    return()=>{clearInterval(t);clearInterval(fast);document.removeEventListener('visibilitychange',tick)}
  },[moving,publishing,refresh,update])
  const updated=useRef(new Set())
  useEffect(()=>{
    const stale=data?.retakes?.filter(({publication:p})=>p?.state==='publicada'&&!updated.current.has(p.url)&&
      !services.some(s=>s.servicio_id===p.service&&s.piezas.some(x=>x.tipo==='VIDEO'&&x.url_publica===p.url)))
    if(stale?.length){
      stale.forEach(c=>updated.current.add(c.publication.url))
      deliveries();reload();refreshSupervisor?.()
    }
  },[data,services,deliveries,reload,refreshSupervisor])
  const previous=useRef([])
  useEffect(()=>{
    if(!data)return
    if(previous.current.some(j=>['procesando','subiendo'].includes(j.state)&&!data.jobs.some(x=>x.id===j.id))){
      deliveries();reload()
    }
    previous.current=data.jobs
    if(selected&&!data.jobs.some(j=>j.id+':'+j.cut===selected))select('')
  },[data,selected,deliveries,reload])
  async function run(endpoint,body,label){
    if(busy)return
    setBusy(true);setMessage('')
    try{
      const result=await orbitApi(base+endpoint,{method:'POST',body})
      if(endpoint==='google'||endpoint==='reconectar'){window.location.assign(result.url);return}
      if(endpoint.endsWith('/publicar'))verPrivada('')
      await refresh();setMessage(result?.estado==='COLA'
        ? 'Publicación en cola nocturna. Consulta el resultado en Orbit Studio.'
        : label)
    }catch(e){if(endpoint.endsWith('/publicar'))await refresh();setMessage(e.message)}finally{setBusy(false)}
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
  const rows=videoRows(services,data?.jobs||[],board)
  const job=rows.find(r=>r.job&&r.job.id+':'+r.job.cut===selected)?.job
  const filters={active:'Pendientes',...labels,all:'Todos'}
  const norm=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  const matches=rows.filter(r=>norm([r.name,r.id,r.owner,r.plan].join(' ')).includes(norm(search.trim().replace(/^#/,''))))
  const includes=(r,k)=>k==='all'||(k==='active'?r.group!=='sent':r.group===k)
  const count=k=>matches.filter(r=>includes(r,k)).length
  const filtered=matches.filter(r=>includes(r,filter))
  const pages=Math.max(1,Math.ceil(filtered.length/25))
  const current=Math.min(page,pages-1),visible=filtered.slice(current*25,current*25+25)
  return <div className="space-y-4">
    <div className="flex flex-wrap justify-between gap-3 items-center">
      <div><h1 className="flex items-center gap-2 font-bold text-xl text-[#263218]"><Film size={21}/> Videos conmemorativos</h1>
      <p className="text-sm text-gray-500 mt-1">Plantilla oficial · Álbum con cierre nocturno de Mono</p></div>
      <Button variant="secondary" onClick={()=>{update();refreshSupervisor?.()}}><RefreshCw size={14}/> Actualizar</Button>
    </div>
    {error&&<p role="alert" className="bg-red-50 text-red-800 p-3 rounded-lg">{error}</p>}
    {message&&<p role="status" className="rounded-xl bg-blue-50 p-3 text-blue-950">{message}</p>}
    {!data&&!error&&<p>Consultando videos…</p>}
    {data&&<>
      <div className="flex gap-2 flex-wrap text-sm">
        <span className="rounded-full px-3 py-1 bg-white">{board?.automatic?'Envío automático con autorización':board?'Confirma el WhatsApp en Digitales':'Envío sin verificar'}</span>
        <span className="rounded-full px-3 py-1 bg-white">{data.worker?'Motor conectado':'Esperando motor'}</span>
        {data.last&&<span className="px-3 py-1 text-gray-500">Última lectura {new Date(data.last).toLocaleTimeString('es-CO')}</span>}
      </div>
      {data.problem&&<p className="text-amber-900 flex gap-2"><AlertTriangle/> Hay un problema de sincronización. Orbit volverá a intentarlo.</p>}
      {!job&&data.retakes?.length>0&&<section aria-label="Correcciones de video" className="rounded-xl border border-stone-200 bg-white p-4 space-y-2">
        <h2 className="font-semibold text-[#263218]">Correcciones de video</h2>
        <p className="text-sm text-stone-600">Revisa cada película antes de subirla. El envío a la familia se confirma por separado.</p>
        {data.retakes.map(c=><div key={c.cut} className="border-t border-stone-100 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><div><strong>{c.name}</strong>
            <AvisoCorreccion job={c} disponibles={disponibles} enviar={enviar} sending={sending} openOrder={openOrder}/></div>
          {uploading(c)||c.publication?.state==='publicada'?null:c.digest?<Button size="sm" variant="secondary" onClick={()=>verPrivada(versionPrivada===c.cut?'':c.cut)}>{versionPrivada===c.cut?'Cerrar':'Ver corrección'}</Button>:
            <span>{c.error||(c.state==='generando'?'Generando · '+c.progress+' %':'En cola')}</span>}</div>
          {c.digest&&versionPrivada===c.cut&&!uploading(c)&&c.publication?.state!=='publicada'&&<Corte key={c.digest+':'+c.publication?.revision} job={c} run={run} busy={busy} account={data.account}/>}
        </div>)}
      </section>}
      <details id="canal-youtube" open={new URLSearchParams(window.location.hash.split('?')[1]).has('canal')} className="bg-white border border-gray-200 p-4 rounded-xl text-sm">
        <summary className="cursor-pointer"><Youtube className="inline text-red-600 mr-2" size={18}/>YouTube · {data.account?.title||'Sin conectar'}{!data.enabled?' · Publicación apagada':''}</summary>
        {data.admin?data.account?<div className="mt-3 flex flex-wrap items-center gap-3">
        <p className="w-full text-sm">Para renovar, usa la cuenta que administra este canal y acepta lectura y subida. No hace falta volver a cargar el JSON.</p>
        <Button disabled={busy} onClick={()=>run('reconectar',{})}>Renovar acceso a YouTube</Button>
        <Button variant="secondary" disabled={busy} onClick={()=>{if(window.confirm('¿Desconectar el canal y eliminar la conexión guardada? Para renovarla usa «Renovar acceso a YouTube».'))run('desconectar',{},'Canal desconectado de Orbit.')}}>Desconectar de Orbit</Button></div>:
        <div className="mt-3 space-y-3"><p>Activa YouTube Data API v3 en Google Cloud. Crea el cliente OAuth de aplicación web con esta URI exacta.</p>
        <code className="block break-all">{data.redirect}</code>
        <label className="block">Conectar el canal con el JSON de Google <input disabled={busy} type="file" accept=".json" onChange={connect}/></label>
        <p>El alta del canal no publica videos. La conexión queda guardada en el servidor hasta desconectarla o hasta que Google revoque el acceso.</p></div>:<p>El administrador gestiona el canal de YouTube.</p>}
      </details>
      {job?<div className="space-y-3">
        <Button variant="secondary" onClick={()=>select('')} disabled={busy}>← Volver al gestor</Button>
        <Corte key={job.id+job.cut+(job.digest||'')} job={job} account={data.account} enabled={data.enabled&&board?.automatic} run={run} busy={busy}/>
      </div>:<>
        <div className="flex flex-wrap gap-2 items-center">
          <input type="search" value={search} placeholder="Buscar mascota, cliente o pedido" aria-label="Buscar vídeo"
            className="bg-white rounded-lg border px-3 py-2 text-sm flex-1 min-w-48"
            onChange={e=>{setSearch(e.target.value);setPage(0)}}/>
          <select className="rounded-lg border bg-white px-3 py-2 text-sm" aria-label="Estado de los vídeos"
            value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}>
            {Object.entries(filters).map(([key,title])=><option key={key} value={key}>{title} ({count(key)})</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          {['active','ready','review','waiting','issue','sent'].map(key=><button key={key} aria-pressed={filter===key}
            onClick={()=>{setFilter(key);setPage(0)}} className={'rounded-full border px-3 py-1.5 text-sm '+(filter===key?'border-[#263218] bg-[#263218] text-white':'bg-white text-stone-700')}>
            {filters[key]} · {count(key)}</button>)}
        </div>
        <div className="rounded-xl border bg-white overflow-hidden text-sm">
          <div className="hidden md:grid grid-cols-[1fr_1.25fr_1fr] gap-3 px-4 py-3 bg-stone-50 text-xs uppercase tracking-wide text-stone-600">
            <span>Mascota y pedido</span><span>Estado y siguiente paso</span><span className="text-right">Acciones</span>
          </div>
          {visible.map(row=><div key={row.id} className="grid md:grid-cols-[1fr_1.25fr_1fr] items-center gap-3 px-4 py-3 border-t first:border-0">
            <div className="min-w-0 break-words">
              <p className="font-semibold text-[#263218]">{row.name} <span className="text-xs font-normal text-gray-500">#{row.id.slice(0,8)}</span></p>
              <p className="text-xs text-stone-600">{[row.owner,row.plan,row.date?.slice(0,10)].filter(Boolean).join(' · ')}</p>
            </div>
            <div><span className={'inline-block px-2 py-1 rounded-md font-medium '+(row.group==='ready'?'bg-green-100 text-green-900':row.group==='issue'?'bg-red-50 text-red-800':row.group==='review'?'bg-amber-50 text-amber-900':'bg-stone-100 text-stone-700')}>{row.status}</span>
              <p className="mt-1 text-xs text-stone-600 break-words">{row.note}</p></div>
            <div className="flex gap-3 flex-wrap items-center md:justify-end">
              {row.url&&<a href={row.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold hover:underline"><Youtube size={17} className="text-red-600"/>Ver en YouTube</a>}
              {row.job?.state==='caducado'&&<Button size="sm" disabled={busy} onClick={()=>run(row.job.id+'/generar',{choice:styles[row.job.choice]?row.job.choice:'normal'},'Nuevo corte en cola. Requiere otra revisión.')}>Regenerar</Button>}
              {row.job&&['revisar','aprobado','error'].includes(row.job.state)&&<Button size="sm" onClick={()=>{select(row.job.id+':'+row.job.cut);setMessage('')}}>{row.job.state==='error'?'Reintentar':'Editar'}</Button>}
              {row.order&&<Button size="sm" variant="secondary" onClick={()=>openOrder(row.id)}>Pedido</Button>}
            </div>
          </div>)}
          {!visible.length&&<p className="p-6 text-gray-600">{loading?'Consultando pedidos…':'No hay vídeos para este filtro.'}</p>}
        </div>
        <div className="flex flex-wrap gap-3 items-center text-sm text-gray-600">
          <span className="mr-auto">{filtered.length} resultados · Página {current+1} de {pages}</span>
          <Button variant="secondary" size="sm" disabled={!current} onClick={()=>setPage(current-1)}>Anterior</Button>
          <Button variant="secondary" size="sm" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Siguiente</Button>
        </div>
        <p className="text-xs text-gray-600">Historial de los últimos 1.000 pedidos enviados de Digitales. Los vídeos publicados se consultan en YouTube. Solo «Editar» descarga el corte privado. Los nuevos cortes caducan en siete días y se regeneran bajo demanda.</p>
      </>}

    </>}
  </div>
}
