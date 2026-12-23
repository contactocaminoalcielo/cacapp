import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, BookOpen, ChevronRight, Frame, Heart, MoonStar, RefreshCw, Square, Volume2 } from 'lucide-react'
import { orbitApi } from '@/lib/orbitApi'
import { compartirLectura, sondearVisible } from '@/lib/sondeos'
import { PIEZAS } from '@/lib/studio'
import clara from './Clara.svg'
import { prepararInforme } from './informeNocturno.mjs'

const fecha = new Intl.DateTimeFormat('es-CO', { timeZone:'America/Bogota', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
const iconos = { altar:Frame, memopet:Heart, photobook:BookOpen }
const consultar = compartirLectura(() => orbitApi('/studio/informe-noche'))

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
  return <li>
    <button type="button" onClick={() => irA('cola',clave)}
      className="group flex min-h-16 w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-[#F4F7FF]">
      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${clave === 'altar' ? 'bg-violet-50 text-violet-700' : clave === 'memopet' ? 'bg-rose-50 text-rose-700' : 'bg-blue-50 text-blue-700'}`}>
        <Icono size={18} aria-hidden/>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-[#0B1D4F]">{nombre}</span>
        <span className="block text-xs leading-5 text-slate-600">
          {!datos ? 'Sin datos' : datos.generados
            ? datos.aprobados+(datos.aprobados === 1 ? ' aprobado · ' : ' aprobados · ')+datos.revision+' para revisión'
            : !alertas.length ? 'Sin actividad' : null}
        </span>
        {!!alertas.length && <span className="flex items-center gap-1 text-xs font-bold leading-5 text-amber-800">
          <AlertTriangle aria-hidden size={13}/>{alertas.join(' · ')}
        </span>}
      </span>
      <span className="text-xl font-bold tabular-nums text-[#0B1D4F]">{datos?.generados ?? '—'}
        <span className="sr-only">{datos ? datos.generados === 1 ? ' diseño generado.' : ' diseños generados.' : ''} Abrir cola de {nombre}</span></span>
      <ChevronRight aria-hidden size={16} className="shrink-0 text-slate-500 group-hover:text-blue-700"/>
    </button>
  </li>
}

export default function InformeNoche({ nombre, irA }) {
  const [informe, setInforme] = useState(null)
  const [leyendo, setLeyendo] = useState(true)
  const [fallo, setFallo] = useState(false)
  const [revision, setRevision] = useState(0)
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
  }), [revision])

  const primerNombre = nombre?.trim().split(/\s+/)[0]
  const resumen = informe?.texto || (leyendo ? 'Estoy consultando el último turno del equipo.'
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
          <button type="button" onClick={() => irA('cola')}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-[#F5C842] px-3.5 text-[13px] font-extrabold text-[#0B1D4F] hover:bg-[#FFDA70] focus-visible:outline-white">
            Abrir cola <ArrowRight aria-hidden size={15}/>
          </button>
          {informe && <Escuchar key={informe.hasta+informe.texto} texto={informe.texto}/>}
        </div>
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
        <div className="flex justify-between px-2 text-xs text-slate-600"><span>Pieza</span><span className="mr-7">Diseños generados</span></div>
        <ul className="mt-1 divide-y divide-slate-100 border-t border-slate-100">
          {informe.piezas.map(p => <Resultado key={p.clave} {...p} irA={irA}/>)}
        </ul>
      </> : leyendo ? <div aria-hidden className="space-y-3 p-2">
        {[0,1,2].map(n => <div className="skeleton h-14 rounded-xl" key={n}/>)}
      </div> : <p className="my-auto px-2 py-6 text-sm leading-6 text-slate-600">
        {fallo ? 'El informe no está disponible. La cola se consulta por separado.' : 'El turno nocturno va de 10 p. m. a 6 a. m. de Bogotá.'}
      </p>}
    </div>
  </section>
}
