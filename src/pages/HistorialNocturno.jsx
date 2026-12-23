import {useEffect,useState,useRef} from 'react'
import {ArrowUpRight,ChevronLeft,ChevronRight,History,Loader2,RefreshCw,Search} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {useConfirm} from '@/contexts/ConfirmContext'
import {orbitApi} from '@/lib/orbitApi'
import {types,when} from './controlEstados.mjs'
import {youtubeLink} from './shortsGestion.mjs'

const estados={
  publicado:['Publicados','Publicado','bg-emerald-50 text-emerald-800'],
  fallo:['Fallos','Falló','bg-red-50 text-red-800'],
  revision:['En revisión','En revisión','bg-amber-50 text-amber-900'],
  privado:['Privados','Privado','bg-slate-100 text-slate-700'],
  verificar:['Por verificar','Por verificar','bg-orange-50 text-orange-900'],
}
const rescates={
  anterior:'El agente reprocesó un fallo anterior en privado.',
  foto:'El agente corrigió la lectura y orientación de la foto.',
  codificador:'El agente redujo el uso del procesador al comprimir el video.',
  retrato:'El agente recurrió a las fotos originales al fallar el control 3D.',
  reintento:'El agente recuperó una operación interrumpida.',
}
const motivos={
  recuperado:'Nuevo corte para revisión privada.',
  auto:'Publicación automática',manual:'Registro manual',registrado:'Enlace registrado',
  sin_enlace:'Falta confirmar el enlace.',carga:'Comprueba la carga en la plataforma antes de repetir.',
  rostro:'Faltó confirmar el parecido en 3D. Revisa las fotos del rostro.',
  foto_audio:'Falló el memorial. Revisa la foto y el audio.',generacion:'No se completó la generación.',
  persona:'Posible persona en la foto.',encuadre:'Revisar especie, encuadre o número de mascotas.',
  codigo:'Posible código en la foto.',conexion:'Revisar la conexión del canal.',
  datos:'Revisar el nombre y los datos visibles.',fotografico:'Falta comprobar el parecido en 3D.',
  aprobado:'Aprobado al cierre, pendiente de subir.',calidad:'Requiere revisión de calidad.',
  familia:'Entrega privada a la familia.',permiso:'Sin autorización para este canal.',
}
const campo='h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 w-full min-w-0'
const mover=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)
const rotulo=d=>new Date(d+'T12:00:00Z').toLocaleDateString('es-CO',{day:'numeric',month:'short',year:'numeric',timeZone:'America/Bogota'})
const consulta=body=>orbitApi('/digitales/cine/historial',{method:'POST',body})
const clave=x=>[x.noche,x.servicio,x.tipo].join('/')
function destino(x){
  if(!x.enlace)return null
  return x.tipo==='MEMORIAL'?(/^https:\/\/(www\.)?instagram\.com\/(reel|p|tv)\/[\w-]+\/?$/.test(x.enlace)?x.enlace:null):youtubeLink(x.enlace)
}
function accionActual(x){
  if(x.enviado)return 'Entrega registrada'
  if(x.posterior)return x.posterior
  if(x.estado==='PENDIENTE'&&x.tipo==='MEMORIAL')return 'En cola nocturna'
  if(x.estado==='GENERANDO')return 'En producción'
  if(x.estado==='PUBLICANDO'||x.calidad==='SUBIENDO')return 'Subida en curso'
  if(x.calidad==='VERIFICAR'||x.estado==='PUBLICADO')return 'Verificar enlace'
  if(x.resultado==='fallo'){
    if(['GENERADO','APROBADO'].includes(x.estado))return 'Nuevo corte disponible'
    return 'Revisar el intento más reciente'
  }
  return ''
}

export default function HistorialNocturno(){
  const {confirm}=useConfirm()
  const [f,setF]=useState({noche:'',buscar:'',estado:'',pagina:1})
  const [texto,setTexto]=useState('')
  const [data,setData]=useState(null)
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState('')
  const [pendientes,setPendientes]=useState(new Set())
  const envio=useRef(false)
  useEffect(()=>{
    let closed=false
    setLoading(true);setError('')
    // Cargar al abrir o cambiar filtros. Evitar una segunda consulta en StrictMode.
    const timer=setTimeout(()=>consulta(f).then(r=>{if(!closed)setData(r)})
      .catch(e=>{if(!closed)setError(e.message)})
      .finally(()=>{if(!closed)setLoading(false)}),0)
    return()=>{closed=true;clearTimeout(timer)}
  },[f])
  const cambio=patch=>{setNotice('');setF(prev=>({...prev,pagina:1,...patch}))}
  const dia=f.noche==='todas'?data?.ultima:f.noche||data?.ultima
  const todas=f.noche==='todas'
  const totals=data?.totales||{}
  const total=Object.values(totals).reduce((s,n)=>s+n,0)
  const count=f.estado?totals[f.estado]||0:total
  const paginas=Math.ceil(count/(data?.tamano||25))
  const disabled=!!busy||loading
  const fecha=noche=>{if(noche)cambio({noche,estado:''})}
  async function regenerar(x){
    if(envio.current||!x.retry)return
    envio.current=true
    try{
      if(!await confirm('Orbit usará las fotos del pedido. El turno empieza a las 10 p. m. de Bogotá. Se mantienen los controles de calidad y los permisos de publicación. WhatsApp requiere confirmación aparte.',
        {title:'Regenerar '+types[x.tipo].toLowerCase()+' de '+x.mascota+' · #'+x.servicio.slice(0,8),confirmLabel:'Poner en cola'}))return
      setBusy(clave(x));setNotice('')
      const actual=await consulta({noche:x.noche,buscar:'#'+x.servicio.slice(0,8),estado:'fallo'})
      const fresh=actual.filas.find(y=>clave(y)===clave(x))?.retry
      if(!fresh||fresh.path!==x.retry.path)throw Error('El pedido cambió. Comprueba el intento más reciente.')
      if(x.tipo==='SHORT'){
        const {jobs}=await orbitApi('/digitales/shorts/bandeja')
        const j=jobs.find(j=>j.service===x.servicio&&j.id===fresh.id)
        if(j?.state!=='error'||j.digest||Math.round(j.at*1000)!==Date.parse(x.momento))
          throw Error('El Short cambió. Comprueba su estado en Shorts.')
      }
      const r=await orbitApi('/digitales/'+fresh.path,{method:'POST',body:fresh.body||{}})
      if(x.tipo==='SHORT'&&!['cola','descargando','generando'].includes(r?.state))throw Error('No se pudo confirmar la cola del Short.')
      setPendientes(prev=>new Set(prev).add(clave(x)))
      setNotice(types[x.tipo]+' de '+x.mascota+' en cola. El fallo seguirá visible en esta noche.')
    }catch(e){setNotice(e.message||'Revisa el estado actual antes de volver a intentarlo.')}
    finally{envio.current=false;setBusy('')}
  }
  return <section aria-label="Historial de producción nocturna" className="space-y-4">
    <div className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <div><h2 className="text-lg font-bold text-[#0B1D4F] flex items-center gap-2"><History size={20}/>Historial nocturno</h2>
          <p className="text-sm text-slate-600">Cada fecha corresponde a la noche que empieza a las 10 p. m. y cierra a las 6 a. m. de Bogotá.</p>
        </div>
        <Button variant="secondary" disabled={disabled} onClick={()=>{cambio({noche:'',buscar:'',estado:''});setTexto('')}}>
          <RefreshCw size={15}/>Último cierre
        </Button>
      </div>
      <div className="grid lg:grid-cols-[minmax(260px,0.85fr)_minmax(310px,1.3fr)] gap-4 items-end">
        <div><label htmlFor="hist-noche" className="block text-sm font-semibold mb-1 text-slate-700">Noche del</label>
          <div className="flex gap-1">
            <Button variant="secondary" className="h-11 px-3" aria-label="Noche anterior" disabled={disabled||todas||!dia||dia<=data?.primera} onClick={()=>fecha(mover(dia,-1))}><ChevronLeft size={17}/></Button>
            <input type="date" id="hist-noche" value={todas?'':dia||''} min={data?.primera} max={data?.ultima}
              disabled={!!busy} onChange={e=>{if(e.target.validity.valid)fecha(e.target.value)}} className={campo}/>
            <Button variant="secondary" className="h-11 px-3" aria-label="Noche siguiente" disabled={disabled||todas||!dia||dia>=data?.ultima} onClick={()=>fecha(mover(dia,1))}><ChevronRight size={17}/></Button>
          </div></div>
        <form onSubmit={e=>{e.preventDefault();if(!disabled)cambio({buscar:texto.trim(),estado:'',noche:todas&&texto.trim().length<2?'':f.noche})}}>
          <label htmlFor="hist-mascota" className="block text-sm font-semibold mb-1 text-slate-700">Mascota o número de pedido</label>
          <div className="flex gap-2">
            <input id="hist-mascota" type="search" value={texto} maxLength={80} placeholder="Nombre o # de pedido"
              className={campo} onChange={e=>{setTexto(e.target.value);if(!e.target.value&&f.buscar)cambio({buscar:'',noche:todas?'':f.noche})}}/>
            <Button type="submit" className="h-11" disabled={disabled}><Search size={15}/>Buscar</Button>
          </div>
        </form>
      </div>
      <div className="flex flex-wrap gap-2 items-center justify-between">
        <p className="text-sm font-medium text-[#0B1D4F]">{todas?'Todas las noches':dia?rotulo(dia)+' al '+rotulo(mover(dia,1)):''}{f.buscar?' · '+f.buscar:''}</p>
        <button type="button" className="text-sm font-semibold text-blue-800 underline underline-offset-2 min-h-10 disabled:text-slate-400 disabled:no-underline" disabled={disabled||texto.trim().replace(/^#/,'').length<2}
          onClick={()=>cambio({noche:todas?'':'todas',buscar:texto.trim(),estado:''})}>
          {todas?'Ver última noche':'Buscar en todas las noches'}
        </button>
      </div>
      {!loading&&!error&&data?.ultima&&<div role="group" aria-label="Filtrar por resultado" className="flex flex-wrap gap-2">
        {[['','Todos',total],...Object.entries(estados).map(([k,v])=>[k,v[0],totals[k]||0])].map(([k,title,n])=>
          <button key={k} onClick={()=>cambio({estado:k})} aria-pressed={f.estado===k} disabled={disabled}
            className={'text-[13px] font-medium rounded-lg min-h-11 px-3 inline-flex items-center gap-2 '+(f.estado===k?'bg-[#0B1D4F] text-white':'bg-slate-100 text-slate-800 hover:bg-slate-200')}>
            {title}<strong className="tabular-nums">{n}</strong>
          </button>)}
      </div>}
    </div>
    {notice&&<div role="status" className="rounded-xl p-3 bg-blue-50 text-blue-950 text-sm">{notice}</div>}
    {loading?<p role="status" className="flex gap-2 items-center text-sm"><Loader2 size={16} className="animate-spin"/>Consultando el historial…</p>:
      error?<div role="alert" className="text-red-800 bg-red-50 rounded-xl p-3">{error} <Button variant="secondary" onClick={()=>cambio({})}>Reintentar</Button></div>:
      !data?.ultima||!data.cerrada?<p className="text-sm p-4">No se encontró un cierre para esta noche.</p>:<>
        {data.faltantes>0&&<p className="rounded-xl bg-amber-50 text-amber-950 p-3 text-sm">
          El cierre original incluye {data.faltantes} {data.faltantes===1?'fallo adicional sin pedido identificado':'fallos adicionales sin pedido identificado'}. Los filtros cuentan solo los resultados identificados.
        </p>}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="hidden md:grid grid-cols-[1.1fr_.85fr_1.7fr_1.1fr] gap-3 px-4 py-3 text-sm font-semibold bg-slate-50 text-slate-700">
            <span>Mascota</span><span>Digital y hora</span><span>Resultado al cierre</span><span>Estado actual</span>
          </div>
          {data.filas.map(x=>{
            const [motivo,rescate]=(x.motivo||'').split('|')
            const url=destino(x),[,label,color]=estados[x.resultado]
            const enCola=pendientes.has(clave(x))&&x.retry
            return <article key={clave(x)} className="border-t border-slate-100 grid grid-cols-2 md:grid-cols-[1.1fr_.85fr_1.7fr_1.1fr] gap-3 p-4 items-center text-sm">
              <div className="min-w-0"><h3 className="font-semibold text-slate-900 break-words">{x.mascota}</h3>
                <span className="text-xs text-slate-500">#{x.servicio.slice(0,8)}</span></div>
              <div>{types[x.tipo]}<p className="text-xs text-slate-600 tabular-nums">{when(Date.parse(x.momento))}</p></div>
              <div className="col-span-2 md:col-span-1"><span className={'inline-block text-xs font-semibold py-1 px-2 rounded-lg '+color}>{label}</span>
                <p className="text-[13px] text-slate-600 mt-1">{motivos[motivo]}</p>
                {rescates[rescate] && <p className="mt-1 text-xs font-medium text-slate-700">{rescates[rescate]}</p>}</div>
              <div className="col-span-2 md:col-span-1 text-[13px] text-slate-700">
                {url?<a href={url} rel="noopener noreferrer" target="_blank" className="inline-flex items-center text-blue-800 font-semibold underline underline-offset-2 gap-1 min-h-11">
                  Ver en {x.tipo==='MEMORIAL'?'Instagram':'YouTube'}<ArrowUpRight size={15}/></a>:
                  enCola?'En cola nocturna':x.retry?<Button variant="secondary" className="min-h-11" disabled={disabled} onClick={()=>regenerar(x)}>
                    {busy===clave(x)?<Loader2 className="animate-spin" size={15}/>:<RefreshCw size={15}/>}Regenerar
                  </Button>:accionActual(x)||'Sin publicar'}
                {url&&x.resultado!=='publicado'&&<p>Publicado después del cierre</p>}
                {url&&x.visibilidad&&<p>{x.visibilidad==='public'?'Público':'Oculto'}</p>}
                {url&&x.enviado&&<p>Entrega registrada</p>}
              </div>
            </article>
          })}
          {!data.filas.length&&<p className="p-6 text-center text-slate-600 text-sm">No hay resultados con estos filtros.</p>}
          {paginas>1&&<div className="border-t p-3 flex flex-wrap items-center justify-between text-sm">
            <Button variant="secondary" disabled={disabled||f.pagina===1} onClick={()=>cambio({pagina:f.pagina-1})}>Anterior</Button>
            <span>{f.pagina} de {paginas}</span>
            <Button variant="secondary" disabled={disabled||f.pagina>=paginas} onClick={()=>cambio({pagina:f.pagina+1})}>Siguiente</Button>
          </div>}
        </div>
      </>}
  </section>
}
