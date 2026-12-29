import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, BookOpen, ChevronDown, ChevronRight, Frame, Heart, Mail, MoonStar, PanelTop, PawPrint, RefreshCw, Square, Volume2 } from 'lucide-react'
import { orbitApi } from '@/lib/orbitApi'
import { compartirLectura, sondearVisible } from '@/lib/sondeos'
import { PIEZAS } from '@/lib/studio'
import clara from './Clara.svg'
import { demoraCierre, duracionInforme, prepararInforme } from './informeNocturno.mjs'

const fecha = new Intl.DateTimeFormat('es-CO', { timeZone:'America/Bogota', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
const iconos = { altar:Frame, memopet:Heart, photobook:BookOpen, postales:Mail, afiche:PanelTop, pin:PawPrint }

// Leer solo el resumen agregado, con una voz local y por solicitud del usuario.
function Escuchar({ texto }) {
  const [voz, setVoz] = useState(null)
  const [leyendo, setLeyendo] = useState(false)
  const [error, setError] = useState('')
  const actual = useRef(null)
  useEffect(() => {
    const motor = window.speechSynthesis
    if (!motor || !window.SpeechSynthesisUtterance) return
    function elegir() {
      const voces = motor.getVoices().filter(v => v.localService && /^es(?:[-_]|$)/i.test(v.lang))
      setVoz(voces.find(v => /^es[-_]CO$/i.test(v.lang)) || voces[0] || null)
    }
    elegir()
    motor.addEventListener?.('voiceschanged', elegir)
    return () => {
      motor.removeEventListener?.('voiceschanged', elegir)
      if (actual.current) {
        actual.current = null
        motor.cancel()
      }
    }
  }, [])

  function alternar() {
    const motor = window.speechSynthesis
    if (actual.current) {
      actual.current = null
      setLeyendo(false)
      motor.cancel()
      return
    }
    if (motor.speaking || motor.pending) return setError('Ya hay una lectura en curso. Inténtalo cuando termine.')
    setError('')
    try {
      const mensaje = new window.SpeechSynthesisUtterance(texto)
      mensaje.voice = voz
      mensaje.lang = voz.lang
      mensaje.onend = mensaje.onerror = evento => {
        if (mensaje !== actual.current) return
        actual.current = null
        setLeyendo(false)
        if (evento.error) setError('No se pudo reproducir el informe.')
      }
      actual.current = mensaje
      setLeyendo(true)
      motor.speak(mensaje)
    } catch {
      actual.current = null
      setLeyendo(false)
      setError('No se pudo reproducir el informe.')
    }
  }

  if (!voz && !leyendo) return null
  return <>
    <button type="button" onClick={alternar}
      className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-white/40 px-3 text-[13px] font-bold hover:bg-white/15 focus-visible:outline-white">
      {leyendo ? <><Square size={14} fill="currentColor" aria-hidden/> Detener</> : <><Volume2 size={16} aria-hidden/> Escuchar informe</>}
    </button>
    {error && <span role="alert" className="basis-full text-sm text-amber-100">{error}</span>}
  </>
}

function Resultado({ clave, datos, irA }) {
  const Icono = iconos[clave]
  const nombre = PIEZAS.find(p => p.clave === clave).nombre
  const alertas = []
  if (datos?.bloqueados) alertas.push(datos.bloqueados === 1 ? '1 bloqueo' : datos.bloqueados+' bloqueos')
  if (datos?.errores) alertas.push(datos.errores === 1 ? '1 error' : datos.errores+' errores')
  const estados = []
  if (datos?.aprobados) estados.push(datos.aprobados === 1 ? '1 aprobado' : datos.aprobados+' aprobados')
  if (datos?.revision) estados.push(datos.revision+' para revisión')
  const tiempo = duracionInforme(datos?.promedioMs)
  return <li>
    <button type="button" onClick={() => irA('cola',clave)}
      className="studio-informe-fila min-h-12 w-full cursor-pointer rounded-lg py-1.5 text-left hover:bg-[#F4F7FF]">
      <span className="flex min-w-0 items-center gap-2">
        <Icono size={16} className="shrink-0 text-[#1A5CD8]" aria-hidden/>
        <span className="text-[13px] font-bold text-[#0B1D4F]">{nombre}</span>
      </span>
      <span className="font-bold text-[#0B1D4F]">{datos?.generados ?? '—'}<span className="sr-only"> pedidos generados.</span></span>
      <span>{datos?.copias ?? '—'}<span className="sr-only">{clave === 'postales' ? ' postales.' : ' copias.'}</span></span>
      <span>{tiempo || '—'}<span className="sr-only">{tiempo ? ' por pedido en promedio.' : ' Sin mediciones.'}</span></span>
      <ChevronRight size={15} aria-hidden/>
      <span className="col-span-full text-left text-xs leading-4 text-slate-600">
        {!datos ? 'Sin datos' : !estados.length && !alertas.length ? 'Sin actividad' : estados.join(' · ')}
        {!!alertas.length && <span className="font-bold text-amber-800">{estados.length ? ' · ' : ''}{alertas.join(' · ')}</span>}
        <span className="sr-only"> Abrir cola de {nombre}</span>
      </span>
    </button>
  </li>
}

const cierre = { REVISION:'Para revisión', ERROR:'Error', BLOQUEADO:'Bloqueado' }
const situacion = { RESUELTO:'Resuelto', NUEVA_VERSION:'Hay otra versión', FUERA_DE_COLA:'Fuera de la cola' }

function Pedido({ pedido, irA }) {
  const { nombre, clave, id, estado, avisos } = pedido
  const activo = pedido.situacion === 'PENDIENTE'
  const cambio = pedido.situacion === 'NUEVA_VERSION'
  const pieza = PIEZAS.find(p => p.clave === clave).nombre
  const prioridad = activo && (estado !== 'REVISION' || avisos.length > 0)
  const motivo = estado !== 'REVISION' ? 'No se registró el motivo.'
    : clave === 'photobook' ? 'Al cierre faltaba elegir la versión de imprenta.' : 'La prueba quedó pendiente de aprobación.'
  return <li className="studio-informe-pedido grid items-start gap-x-4 gap-y-2 py-3 text-sm">
    <div className="min-w-0">
      <h3 className="break-words font-bold text-[#0B1D4F]">{nombre || 'Sin nombre'}</h3>
      <span className="text-[13px] text-slate-600">{pieza}</span>
    </div>
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-bold">
        <span className={prioridad ? 'inline-flex items-center gap-1.5 text-amber-800' : 'text-slate-700'}>
          {prioridad && <AlertTriangle size={14} aria-hidden/>}
          {cierre[estado]} al cierre
        </span>
        {!activo && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{situacion[pedido.situacion]}</span>}
      </div>
      {avisos.length ? <ul className="mt-0.5 space-y-0.5 break-words text-[13px] leading-5 text-slate-700">
        {avisos.map(a => <li key={a}>{a}</li>)}
      </ul> : <p className="mt-0.5 text-[13px] leading-5 text-slate-600">{motivo}</p>}
    </div>
    {(activo || cambio) && <button type="button" onClick={() => irA('cola',clave,id)}
      className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-blue-50 px-3 text-[13px] font-bold text-[#174daa] hover:bg-blue-100">
      {cambio ? 'Ver versión actual' : 'Abrir pedido'}<span className="sr-only">{pieza} de {nombre}</span><ArrowRight size={14} aria-hidden/>
    </button>}
  </li>
}

function Pedidos({ informe, irA }) {
  const { detalle, totales:t } = informe
  const total = t.revision + t.errores + t.bloqueados
  if (!total) return null
  if (!detalle?.pedidos.length) return <p className="col-span-full border-t border-slate-100 px-5 py-3 text-sm text-slate-700">
    No hay detalle por pedido para este turno. Puedes consultar la cola de cada pieza.
  </p>
  const pendientes = detalle.activos.length
  const estado = !detalle.completo ? 'Detalle parcial' :
    pendientes === 0 ? 'Sin pendientes de esas versiones' : pendientes === 1 ? '1 pendiente en la cola' : pendientes+' pendientes en la cola'
  return <details key={informe.hasta} className="studio-informe-pedidos col-span-full border-t border-slate-200">
    <summary className="flex min-h-14 cursor-pointer items-center gap-2 px-4 py-2 text-sm text-[#0B1D4F] hover:bg-slate-50 sm:px-6">
      <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <strong>Revisiones e incidencias del turno ({total})</strong>
        <span className={`text-[13px] font-semibold ${pendientes ? 'text-amber-800' : 'text-slate-600'}`}>{estado}</span>
      </span>
      <ChevronDown size={16} aria-hidden/>
    </summary>
    <div className="px-4 pb-2 sm:px-6">
      <p className="pb-2 text-[13px] leading-5 text-slate-600">Primero aparecen los errores, bloqueos y avisos que siguen pendientes. La cola muestra la versión actual.</p>
      <ul className="divide-y divide-slate-100 border-t border-slate-100">
        {detalle.pedidos.map(p => <Pedido key={p.id} pedido={p} irA={irA}/>)}
      </ul>
    </div>
  </details>
}

export default function InformeNoche({ nombre, irA }) {
  const [informe, setInforme] = useState(null)
  const [leyendo, setLeyendo] = useState(true)
  const [fallo, setFallo] = useState(false)
  const [revision, setRevision] = useState(0)
  const [consultar] = useState(() => compartirLectura(() => orbitApi('/studio/informe-noche')))
  useEffect(() => {
    const reloj = setTimeout(() => {
      // Una petición iniciada antes del cierre pertenece al turno anterior.
      consultar.invalidar('anoche')
      setRevision(n => n+1)
    }, demoraCierre())
    return () => clearTimeout(reloj)
  }, [consultar,revision])
  useEffect(() => sondearVisible(15*60*1000, async vigente => {
    setLeyendo(true)
    try {
      const datos = await consultar('anoche')
      if (vigente()) {
        setInforme(prepararInforme(datos))
        setFallo(false)
      }
    } catch {
      if (vigente()) { setInforme(null); setFallo(true) }
    } finally { if (vigente()) setLeyendo(false) }
  }), [consultar,revision])

  const primerNombre = nombre?.trim().split(/\s+/)[0]
  const resumen = informe?.resumen || (leyendo ? 'Estoy consultando el último turno del equipo.'
    : fallo ? 'No pude consultar el informe. Puedes volver a intentarlo o abrir la cola.' : 'Aún no tengo datos del último turno para compartir.')
  return <section className="studio-card studio-cierre overflow-hidden" aria-labelledby="studio-turno">
    <header className="studio-hero studio-cierre-presentacion relative overflow-hidden text-white">
      <figure className="studio-clara relative text-center">
        <img src={clara} alt="" width="240" height="232" className="mx-auto w-full" />
        <figcaption className="leading-tight">
          <strong className="block text-base">Clara</strong>
          <span className="text-xs text-blue-100">Agente virtual</span>
        </figcaption>
      </figure>
      <div className="studio-cierre-titulo relative min-w-0">
        <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.11em] text-[#FFDB72]">
          <MoonStar aria-hidden size={15}/> Orbit Studio
        </span>
        <h1 id="studio-turno" className="mt-2 font-serif text-[28px] leading-tight md:text-[32px]">Informe nocturno</h1>
        {informe && <p className="mt-2 text-[13px] leading-5 text-blue-100">
          <time dateTime={informe.desde}>{fecha.format(new Date(informe.desde))}</time>{' – '}
          <time dateTime={informe.hasta}>{fecha.format(new Date(informe.hasta))}</time> · Bogotá
        </p>}
      </div>
      <div className="studio-cierre-voz relative min-w-0">
        <p role={fallo ? 'alert' : 'status'} className="break-words text-[15px] leading-6">
          Hola{primerNombre ? ', '+primerNombre : ''}. {resumen}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => irA('turno')}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#F5C842] px-3.5 text-[13px] font-extrabold text-[#0B1D4F] hover:bg-[#FFDA70] focus-visible:outline-white">
            Ver turno por mascota <ArrowRight aria-hidden size={15}/>
          </button>
          <button type="button" onClick={() => irA('cola')} className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-white/40 px-3 text-[13px] font-bold text-white hover:bg-white/10">
            Abrir cola de diseños
          </button>
          {informe && <Escuchar key={informe.hasta+informe.texto} texto={informe.texto}/>}
        </div>
        {!!(informe?.totales.conAvisos || informe?.totales.recuperados) && (
          <p className="mt-3 text-[13px] leading-5 text-blue-100">
            {[informe.totales.conAvisos > 0 && (informe.totales.conAvisos === 1 ? '1 pedido con avisos' : informe.totales.conAvisos+' pedidos con avisos'),
              informe.totales.recuperados > 0 && (informe.totales.recuperados === 1 ? '1 recuperado tras un error' : informe.totales.recuperados+' recuperados tras un error')].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
    </header>
    <div className="flex min-w-0 flex-col justify-center px-3 pb-3 pt-2 sm:px-5 sm:pb-4 sm:pt-3">
      <div className="flex flex-wrap items-center justify-between gap-1 pl-2">
        <h2 className="text-[15px] font-bold text-[#0B1D4F]">Al cierre del turno</h2>
        <button type="button" disabled={leyendo} onClick={() => setRevision(n => n+1)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-[#174daa] hover:bg-blue-50 disabled:cursor-wait">
          <RefreshCw size={14} aria-hidden className={leyendo ? 'animate-spin' : ''}/>
          {leyendo ? 'Consultando' : fallo ? 'Reintentar' : 'Actualizar'}
        </button>
      </div>
      {informe ? <>
        <div className="studio-informe-fila pb-1 text-xs text-slate-600" aria-hidden>
          <span className="text-left">Pieza</span><span>Pedidos</span><span>Copias</span><span>Promedio</span>
        </div>
        <ul className="mt-1 divide-y divide-slate-100 border-t border-slate-100">
          {informe.piezas.map(p => <Resultado key={p.clave} {...p} irA={irA}/>)}
        </ul>
      </> : leyendo ? <div aria-hidden className="space-y-3 p-2">
        {[0,1,2].map(n => <div className="skeleton h-14 rounded-xl" key={n}/>)}
      </div> : <p className="my-auto px-2 py-6 text-sm leading-6 text-slate-600">
        {fallo ? 'El informe no está disponible. La cola se consulta por separado.' : 'El turno nocturno va de 10 p. m. a 6 a. m. de Bogotá.'}
      </p>}
    </div>
    {informe && <Pedidos informe={informe} irA={irA}/>}
  </section>
}
