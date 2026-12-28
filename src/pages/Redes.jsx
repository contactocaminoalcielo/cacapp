import { useEffect, useState, useCallback, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Instagram, Facebook, Youtube, MapPin, Inbox, Send, RefreshCw, ShieldCheck, Clock, MessageCircle, ExternalLink, GraduationCap } from 'lucide-react'
import Topbar from '@/components/layout/Topbar'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/contexts/AuthContext'
import { orbitApi } from '@/lib/orbitApi'

const entrenable = m=>['FACEBOOK','INSTAGRAM'].includes(m.canal) && ['QUEJA','URGENCIA','OTRO'].includes(m.categoria)
const categorias = { SALUDO:'Saludos', GRACIAS:'Agradecimientos', POSITIVA:'Reseñas positivas',
  INFORMACION:'Servicios y cobertura', PRECIO:'Cotizaciones', URGENCIA:'Fallecimiento reciente',
  SEGUIMIENTO:'Seguimiento', QUEJA:'Inconformidad', OTRO:'Otras consultas' }
const categoriaVisible=m=>m.tipo==='RESENA' && m.categoria==='OTRO' ? 'Respuesta neutral' : categorias[m.categoria]
const tipos = { DM:'Mensaje privado', COMENTARIO:'Comentario público', RESENA:'Reseña de Google' }
const canales = {INSTAGRAM:['Instagram',Instagram], FACEBOOK:['Facebook',Facebook], GOOGLE:['Google',MapPin], YOUTUBE:['YouTube',Youtube]}
const estados = {REVISION:'Por revisar', ENVIADO:'Enviado', FALLIDO:'Falló el envío', VERIFICAR:'Comprobar entrega',
  PENDIENTE:'En cola', PROCESANDO:'Preparando', LISTO:'Listo para enviar', ENVIANDO:'Enviando', DESCARTADO:'Cerrado sin envío'}
const campo = 'min-h-11 min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm focus:outline-2 focus:outline-blue-600'
const tarjeta = 'rounded-xl bg-white border border-slate-200 p-4 md:p-5'
const hora = d=>new Date(d).toLocaleString('es-CO',{dateStyle:'short',timeStyle:'short',timeZone:'America/Bogota'})
const post = (path,body)=>orbitApi('/redes/'+path,{method:'POST',body})
const enlace = canal=>canal==='YOUTUBE'?'https://studio.youtube.com/channel/UC8p1lP83a1Z9VAUs2Bc4u2w/comments':
  canal==='GOOGLE'?'https://business.google.com/reviews':'https://business.facebook.com/latest/inbox?business_id=745476895792948'
function Canal({cuenta}) {
  const [red,Icono]=canales[cuenta.canal]
  return <div className="flex items-center gap-2 text-sm font-semibold break-words">
    <Icono size={17} className="shrink-0 text-blue-700" aria-hidden/>{red} · {cuenta.nombre}</div>
}
function Mensaje({m,cuenta,recargar}) {
  const [texto,setTexto]=useState(m.respuesta || '')
  const [leccion,setLeccion]=useState('')
  const [historia,setHistoria]=useState(null)
  const [ocupado,setOcupado]=useState(false)
  const [error,setError]=useState('')
  const [cerrar,setCerrar]=useState(false)
  const revisar=['REVISION','FALLIDO','VERIFICAR'].includes(m.estado)
  const disponible=cuenta.enviar && !m.vencido && m.estado!=='VERIFICAR'
  const corregido=entrenable(m) && texto.trim() && texto.trim()!==(m.borrador || '').trim()
  async function accion(tipo) {
    setError(''); setOcupado(true)
    try {
      if (tipo==='contexto') setHistoria((await orbitApi('/redes/'+m.id+'/contexto')).mensajes)
      else { await post(m.id+'/revisar',{accion:tipo,texto,leccion:corregido?leccion:''}); await recargar() }
    } catch(e){setError(e.message)}
    finally {setOcupado(false)}
  }
  return <article className={tarjeta+' space-y-3 break-words'}>
    <header className="flex flex-wrap justify-between gap-2">
      <Canal cuenta={cuenta}/>
      <span className="text-xs text-slate-600">{hora(m.fecha)} · {estados[m.estado]}</span>
    </header>
    <div className="text-sm text-slate-600">{tipos[m.tipo]} {m.estrellas && '· '+m.estrellas+' de 5 estrellas'}
      {m.categoria && <span className={['QUEJA','URGENCIA'].includes(m.categoria)?'text-red-800 font-semibold':''}> · {categoriaVisible(m)}</span>}</div>
    {m.tipo==='DM' && (historia===null ? <Button variant="secondary" disabled={ocupado} onClick={()=>accion('contexto')}>Ver contexto de las últimas 24 h</Button> :
      <div className="border-l-2 border-slate-200 pl-3 text-sm space-y-2">
        {!historia.length && <p>Sin mensajes anteriores en este periodo.</p>}
        {historia.map((h,i)=><div key={i}><p>{hora(h.fecha)} · {h.texto || 'Adjunto'}</p>
          {h.estado==='ENVIADO' && <p className="text-blue-800">Equipo · {h.respuesta}</p>}</div>)}</div>)}
    <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{m.texto || (m.adjunto?'Contenido adjunto':'Sin comentario')}</p>
    {m.adjunto && <p className="text-sm">Consulte el contenido original en la aplicación antes de responder.</p>}
    {m.error && <p className="text-sm text-red-800">{m.error}</p>}
    {revisar ? <>
      <label className="block text-sm font-semibold">Respuesta {m.tipo==='DM'?'privada':'pública'}
        <textarea className={campo+' mt-1 block min-h-28 w-full font-normal'} value={texto} maxLength={900}
          onChange={e=>setTexto(e.target.value)} disabled={ocupado || !disponible}/></label>
      {disponible && corregido && <label className="block rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-900">¿Qué debe aprender Valeria de este cambio? (opcional)
        <textarea className={campo+' mt-1 block min-h-16 w-full font-normal text-slate-900'} value={leccion} maxLength={2000} disabled={ocupado}
          placeholder="Por ejemplo, cuando pregunten por visitas indique que se agendan con anticipación."
          onChange={e=>setLeccion(e.target.value)}/>
        <span className="mt-1 block font-normal text-slate-700">Quien revisa a Valeria decide si se vuelve regla. No escriba nombres ni datos de la persona.</span></label>}
      <p className="text-sm text-slate-600">{m.motivo}. {m.vencido?'Ventana cerrada. ':!cuenta.enviar?'Envíos en pausa. ':''}
        {m.tipo!=='DM' && 'Evite incluir información personal, precios o datos de un servicio.'}</p>
      <div className="flex flex-wrap gap-2 items-center">
        {cerrar ? <>
          <span className="text-sm">¿Cerrar sin responder desde Orbit?</span>
          <Button variant="danger" disabled={ocupado} onClick={()=>accion('descartar')}>Confirmar cierre</Button>
          <Button variant="secondary" onClick={()=>setCerrar(false)}>Cancelar</Button>
        </> : <>
          <Button disabled={!disponible || ocupado || !texto.trim()} onClick={()=>accion('enviar')}>
            <Send size={16}/>{m.tipo==='DM'?'Enviar mensaje':'Publicar respuesta'}</Button>
          <Button variant="secondary" disabled={ocupado} onClick={()=>setCerrar(true)}>Cerrar sin enviar</Button>
          <a className="inline-flex min-h-11 items-center gap-1 px-2 text-sm text-blue-800 underline" href={enlace(m.canal)} target="_blank" rel="noreferrer">Abrir {m.canal==='YOUTUBE'?'YouTube Studio':m.canal==='GOOGLE'?'Google':'Meta'}<ExternalLink size={14}/></a>
        </>}
      </div>
    </> : m.respuesta && <p className="text-sm leading-relaxed whitespace-pre-wrap">{m.publicado ? (m.manual?'Equipo':'Valeria')+' · '+hora(m.publicado) : 'Propuesta'} · {m.respuesta}</p>}
    {error && <p role="alert" className="text-red-800">{error}</p>}
  </article>
}

function Simulador({resena=false}) {
  const [tipo,tipoA]=useState(resena?'RESENA':'DM'),[estrellas,estrellasA]=useState(5),[texto,textoA]=useState(resena?'':'¿Cuánto cuesta la cremación?')
  const [copiado,copiar]=useState('')
  const [resultado,mostrar]=useState(null),[ocupado,esperar]=useState(false)
  async function copiarRespuesta() {
    try { await navigator.clipboard.writeText(resultado.texto); copiar('Ejemplo copiado.') }
    catch { copiar('Seleccione la respuesta y cópiela manualmente.') }
  }
  async function probar(e){
    e.preventDefault(); esperar(true); copiar('')
    try { mostrar(await post('simular',{tipo,estrellas,texto})) }
    catch(e){ mostrar({error:e.message}) }
    finally { esperar(false) }
  }
  return <form onSubmit={probar} onChange={()=>mostrar(null)} className={tarjeta+' space-y-4'}>
    <h2 className="font-semibold">{resena?'Simular una reseña de Google':'Probar a Valeria'}</h2>
    <p className="text-sm text-slate-600">{tipo==='RESENA'?'Seleccione las estrellas y use un ejemplo sin datos personales. La simulación no guarda ni publica. La redacción puede variar entre reseñas.':'Use un mensaje ficticio. Esta prueba no guarda ni envía mensajes al cliente.'}</p>
    <fieldset disabled={ocupado} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {!resena && <select aria-label="Tipo de mensaje" className={campo} value={tipo} onChange={e=>tipoA(e.target.value)}>
          {Object.entries(tipos).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>}
        {tipo==='RESENA' && <select aria-label="Estrellas" className={campo} value={estrellas} onChange={e=>estrellasA(Number(e.target.value))}>
          {[5,4,3,2,1].map(n=><option key={n} value={n}>{n} de 5 estrellas</option>)}</select>}
      </div>
      <textarea aria-label={resena?'Texto de la reseña':'Mensaje de prueba'} placeholder={resena?'Puede dejar el campo vacío si solo hay estrellas.':''} className={campo+' w-full min-h-24'} value={texto} maxLength={2000} onChange={e=>textoA(e.target.value)}/>
      <Button disabled={ocupado || (tipo!=='RESENA' && !texto.trim())}><MessageCircle size={16}/>Simular respuesta</Button>
    </fieldset>
    <div aria-live="polite">{resultado && (resultado.error ? <p className="text-red-800">{resultado.error}</p> :
      <div className="rounded-lg bg-blue-50 p-4 space-y-2"><p className="text-sm font-semibold text-blue-900">{categoriaVisible({...resultado,tipo})} · {resultado.automatica?'Automática con envío habilitado':'Revisión humana'}</p>
        <p className="break-words whitespace-pre-wrap">{resultado.texto}</p>
        {tipo==='RESENA' ? <p className="text-sm text-slate-700">{resultado.motivo} · Ejemplo sin publicar</p> : <p className="text-sm text-slate-700">{resultado.ia?'Redactada por la IA con lo que se le ha enseñado.':
          resultado.motivo.replace(/\.$/,'')+'. Es un texto fijo. Las reglas solo cambian lo que redacta la IA.'}</p>}
        {resena && <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button type="button" variant="secondary" onClick={copiarRespuesta}>Copiar respuesta</Button>
          <a className="text-blue-800 underline" href={enlace('GOOGLE')} target="_blank" rel="noreferrer">Abrir reseñas de Google</a>
          <span>{copiado}</span></div>}</div>)}</div>
  </form>
}

export default function Redes(){
  const {personalData}=useAuth()
  const [params]=useSearchParams()
  const entrena=['ADMIN','COORDINADOR'].includes(personalData?.rol)
  const [vista,ver]=useState(['prueba','google'].includes(params.get('vista'))?params.get('vista'):'revision'),[cuenta,elegir]=useState(''),[paginas,paginar]=useState([])
  const [datos,mostrar]=useState(null),[error,avisar]=useState(''),[ocupado,esperar]=useState(false)
  const secuencia=useRef(0)
  const cargar=useCallback(async()=>{
    const id=++secuencia.current
    try {
      const r=await orbitApi('/redes?'+new URLSearchParams({vista,cuenta,antes:paginas.at(-1)||''}))
      if(id===secuencia.current){mostrar(r);avisar('')}
    } catch(e){if(id===secuencia.current)avisar(e.message)}
  },[cuenta,vista,paginas])
  useEffect(()=>{
    cargar()
    const timer=setInterval(()=>{if(!document.hidden)cargar()},20000)
    return ()=>{clearInterval(timer);secuencia.current++}
  },[cargar])
  const revisar = async c=>{
    esperar(true)
    try{ await post('categorias/'+c.clave,{automatica:!c.automatica});await cargar() }
    catch(e){avisar(e.message)}
    finally{esperar(false)}
  }
  const activas=datos?.cuentas.filter(c=>c.enviar).length || 0
  const cola=['revision','cola','historial'].includes(vista)
  const cambiar=fn=>{mostrar(null);paginar([]);fn()}
  return <>
    <Topbar/>
    <main className="mx-auto max-w-5xl p-4 sm:p-6 space-y-4 text-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-semibold">Valeria · Atención en redes</h1>
          <p className="mt-1 text-sm text-slate-600">WhatsApp de atención · 319 358 5508</p></div>
        <div className="flex flex-wrap gap-2">
          {entrena && <Button asChild variant="secondary"><Link to="/agentes/REDES" className="no-underline"><GraduationCap size={16}/>Entrenar</Link></Button>}
          <Button variant="secondary" onClick={cargar}><RefreshCw size={16}/>Actualizar</Button></div>
      </header>
      {datos && <div className="grid gap-3 sm:grid-cols-3">
        {[[Inbox,'Por revisar',datos.totales.revision],[Clock,'Enviadas en 24 h',datos.totales.enviadas],[ShieldCheck,'Cuentas con envío habilitado',activas+' de '+datos.cuentas.length]].map(([Icono,label,v])=>
          <div key={label} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <Icono size={20} className="text-blue-700"/><span className="flex-1 text-sm text-slate-600">{label}</span><strong className="whitespace-nowrap text-lg">{v}</strong></div>)}
      </div>}
      <nav aria-label="Secciones de Redes" className="flex flex-wrap border-b border-slate-200">
        {[['revision','Por revisar'],['cola','En proceso'],['historial','Historial'],['cuentas','Conexiones'],['reglas','Respuestas'],['google','Reseñas de Google'],['prueba','Simulador']].map(([k,label])=>
          <button key={k} type="button" aria-pressed={vista===k} onClick={()=>{if(vista!==k)cambiar(()=>ver(k))}}
            className={'cursor-pointer min-h-11 px-3 text-sm font-semibold border-b-2 '+(vista===k?'border-blue-700 text-blue-800':'border-transparent text-slate-600 hover:bg-slate-100')}>{label}</button>)}
      </nav>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
      {!datos && !error && <p role="status">Cargando bandeja…</p>}
      {vista==='prueba' && <Simulador/>}
      {vista==='google' && <>
        <section className={tarjeta+' space-y-3'}>
          <h2 className="font-semibold">Publicación automática en Google</h2>
          <p className="text-sm text-slate-600">Valeria consulta cada sede aproximadamente cada diez minutos. Responde a las reseñas nuevas de una a cinco estrellas sin pedir aprobación. Si la reseña cambió o ya tiene respuesta, detiene el envío.</p>
          {datos?.cuentas.filter(c=>c.canal==='GOOGLE').map(c=><article key={c.clave} className="border-t border-slate-200 pt-3 flex flex-wrap gap-3 items-center justify-between">
            <div className="space-y-1 text-sm">
              <Canal cuenta={c}/>
              <p className={c.enviar&&!c.error?'text-teal-800 font-semibold':'text-amber-900'}>{c.error?'Revisar conexión':c.enviar?'Envío automático habilitado':'Envío en pausa'}</p>
              {c.consulta && <p>Última consulta · {hora(c.consulta)}</p>}
              {c.ultima_publicacion && <p>Última respuesta automática · {hora(c.ultima_publicacion)}</p>}
              {c.consulta && !c.error && !c.por_revisar && <p className="text-slate-600">Sin reseñas por revisar</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {c.por_revisar>0 && <Button variant="secondary" onClick={()=>cambiar(()=>{elegir(c.clave);ver('revision')})}>Por revisar · {c.por_revisar}</Button>}
              <Button variant="secondary" onClick={()=>cambiar(()=>{elegir(c.clave);ver('historial')})}>Ver historial</Button>
            </div>
          </article>)}
        </section>
        <Simulador resena/>
      </>}
      {datos && cola && <>
        <select className={campo+' w-full sm:w-auto'} aria-label="Filtrar por cuenta" value={cuenta} onChange={e=>cambiar(()=>elegir(e.target.value))}>
          <option value="">Todas las cuentas</option>
          {datos.cuentas.map(c=><option key={c.clave} value={c.clave}>{canales[c.canal][0]} · {c.nombre}</option>)}</select>
        {!datos.mensajes.length && <div className={tarjeta+' text-center py-10 space-y-3'}>
          <Inbox className="mx-auto text-slate-500" size={28}/><h2 className="font-semibold">{activas?'No hay mensajes en esta vista':'Los envíos están en pausa'}</h2>
          {!activas && <><p className="text-sm text-slate-600">Revise las conexiones o pruebe cómo respondería Valeria.</p>
            <Button onClick={()=>cambiar(()=>ver('cuentas'))}>Ver conexiones</Button></>}</div>}
        {datos.mensajes.map(m=><Mensaje key={m.id+'-'+m.estado} m={m} cuenta={datos.cuentas.find(c=>c.clave===m.cuenta)} recargar={cargar}/>)}
        <div className="flex gap-3">{!!paginas.length && <Button variant="secondary" onClick={()=>{mostrar(null);paginar(p=>p.slice(0,-1))}}>Anterior</Button>}
        {datos.hayMas && <Button variant="secondary" onClick={()=>{mostrar(null);paginar(p=>[...p,datos.mensajes.at(-1).id])}}>Siguiente</Button>}</div>
      </>}
      {datos && vista==='cuentas' && <div className="grid gap-3 md:grid-cols-2">
        {datos.cuentas.map(c=><article key={c.clave} className={tarjeta+' space-y-2'}>
          <Canal cuenta={c}/>
          <p className={'text-sm font-semibold '+(c.enviar&&!c.error?'text-teal-800':'text-amber-900')}>{c.error?'Revisar conexión':c.enviar?'Envío habilitado':c.activa?'Solo borradores':'Pendiente de conexión'}</p>
          <p className="text-sm text-slate-600">{c.error || (c.faltan.length?'Falta configurar '+c.faltan.join(', ')+'.':c.ultimo_evento?'Último mensaje · '+hora(c.ultimo_evento):'Aún no se han recibido mensajes.')}</p>
          {c.canal==='YOUTUBE' && <p className="text-sm text-slate-600">Comentarios nuevos de videos y Shorts. Los hilos con conversación requieren revisión.</p>}
          {c.consulta && <p className="text-sm">Consulta más reciente · {hora(c.consulta)}</p>}
          <a href={enlace(c.canal)} target="_blank" rel="noreferrer" className="inline-flex gap-2 items-center min-h-11 text-blue-800 text-sm underline">Abrir {c.canal==='YOUTUBE'?'YouTube Studio':c.canal==='GOOGLE'?'reseñas de Google':'Meta Business Suite'}<ExternalLink size={14}/></a>
        </article>)}
      </div>}
      {datos && vista==='reglas' && <section className={tarjeta}>
        <h2 className="font-semibold">Quién responde</h2>
        <p className="mt-2 mb-4 text-sm text-slate-600">Estas reglas aplican a los mensajes y comentarios de Facebook, Instagram y YouTube. Google usa respuestas automáticas de una a cinco estrellas en las sedes habilitadas. Consulte su estado en Reseñas de Google.</p>
        {datos.categorias.filter(c=>c.clave!=='POSITIVA').map(c=>{
          const bloqueada=['QUEJA','OTRO'].includes(c.clave)
          return <div key={c.clave} className="flex flex-wrap items-center gap-2 border-t border-slate-100 py-3 text-sm">
            <p className="flex-1 min-w-36 font-medium">{categorias[c.clave]}</p>
            <span className={c.automatica?'text-teal-800':'text-slate-700'}>{c.automatica?'Automática':bloqueada?'Siempre humana':'Revisión humana'}</span>
            {!bloqueada && personalData?.rol==='ADMIN' && <Button variant="secondary" disabled={ocupado} onClick={()=>revisar(c)}>{c.automatica?'Pausar':'Activar'}</Button>}
          </div>
        })}
      </section>}
    </main>
  </>
}
