// Portal público /#/recordatorios/CODIGO — la línea de tiempo de los
// recordatorios de una mascota (migración 268). Se abre desde el botón «Ver el
// avance» que la familia recibe por WhatsApp en cada etapa.
//
// Solo muestra: el backend decide las etapas y manda únicamente nombre de la
// mascota, etapas y fechas (lista blanca en seguimiento-recordatorios-reglas.js).
//
// La línea es un TALLO que crece: lo recorrido lleva hojas, la etapa de hoy es el
// brote encendido y lo que falta es una yema apagada. Forma, y no solo color,
// para que se lea sin distinguir verde de gris.
import { useState, useEffect, useCallback } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { Ilustracion, ESTILOS, PAPEL, PAPEL2, TINTA, APAGADO, HONDO, VERDE, VIVO, BORDE } from '@/components/portal/Botanica'

const API_BASE = import.meta.env.VITE_ORBIT_API_URL || 'https://orbit.orbitacac.com/api'

async function pedir(codigo) {
  try {
    const res = await fetch(`${API_BASE}/portal/seguimiento/${encodeURIComponent(codigo)}`)
    const json = await res.json().catch(() => ({}))
    return { status: res.status, ...json }
  } catch {
    return { status: 0, ok: false }
  }
}

const FRASES = {
  1: 'Ya tenemos sus fotografías. Pronto comenzaremos.',
  2: 'Estamos elaborando sus recordatorios con todo el cariño.',
  3: 'Falta muy poco para que estén terminados.',
  4: 'Ya están listos. Prepararemos su entrega.',
  5: 'Nuestro mensajero ya los tiene asignados.',
  6: 'Van en camino.',
  7: 'Ya fueron entregados.',
}

const enBogota = opciones => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', ...opciones })
const DIA  = enBogota({ weekday: 'long', day: 'numeric', month: 'long' })
const HORA = enBogota({ hour: 'numeric', minute: '2-digit', hour12: true })

/** Solo «En camino» lleva hora: en las demás puede ser aproximada y no aporta. */
function cuando({ n, fecha }) {
  const d = fecha ? new Date(fecha) : null
  if (!d || Number.isNaN(d.getTime())) return null
  const dia = DIA.format(d)
  return dia[0].toLocaleUpperCase('es-CO') + dia.slice(1) + (n === 6 ? ` · ${HORA.format(d)}` : '')
}

function Marco({ children }) {
  return (
    <main className="min-h-screen w-full"
      style={{ background: `radial-gradient(120% 80% at 50% 0%, ${PAPEL} 0%, ${PAPEL2} 100%)`, color: TINTA }}>
      <style>{ESTILOS}</style>
      <div className="mx-auto w-full max-w-[32rem] px-5 pt-10 sm:pt-14">{children}</div>
      <div className="flex flex-col items-center gap-1.5 py-10">
        <span className="block h-px w-10" style={{ background: BORDE }} />
        <p className="font-serif italic text-[14px]" style={{ color: APAGADO }}>Camino al Cielo</p>
      </div>
    </main>
  )
}

function Aviso({ titulo, texto, children }) {
  return (
    <div className="flex flex-col items-center text-center pt-10">
      <Ilustracion nombre="rama" tam={64} />
      <h1 className="font-serif text-[24px] leading-tight mt-6">{titulo}</h1>
      <p className="text-[15px] leading-relaxed mt-3 max-w-xs" style={{ color: APAGADO }}>{texto}</p>
      {children}
    </div>
  )
}

/** El nudo del tallo en cada etapa. */
function Nudo({ estado, lado, reducir }) {
  if (estado === 'pendiente') return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
      <circle cx="20" cy="20" r="5" fill={PAPEL} stroke="#B4AC9B" strokeWidth="1.8" />
    </svg>
  )
  if (estado === 'hecha') return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"
      style={{ transform: lado ? 'scaleX(-1)' : undefined }}>
      <path d="M20 26 C 24 25, 35 21, 36 9 C 26 10, 20 16, 20 26 Z" fill={VIVO} />
      <path d="M20 32 C 16 31, 7 28, 5 18 C 14 18, 20 23, 20 32 Z" fill={HONDO} />
    </svg>
  )
  return (
    <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" style={{ overflow: 'visible' }}>
      {!reducir && (
        <motion.circle cx="20" cy="20" r="13" fill="none" stroke={VIVO} strokeWidth="1.5"
          initial={{ scale: 0.9, opacity: 0.7 }} animate={{ scale: 1.55, opacity: 0 }}
          transition={{ duration: 2.4, ease: 'easeOut', repeat: Infinity, repeatDelay: 0.6 }}
          style={{ transformOrigin: '20px 20px' }} />
      )}
      <circle cx="20" cy="20" r="13" fill={VERDE} />
      <path d="M20 28 C 13 24, 13 16, 20 11 C 27 16, 27 24, 20 28 Z" fill={PAPEL} />
    </svg>
  )
}

const LECTOR = { hecha: 'Etapa cumplida', actual: 'Etapa actual', pendiente: 'Etapa pendiente' }

function Etapa({ e, i, ultima, reducir }) {
  const actual = e.estado === 'actual'
  const pendiente = e.estado === 'pendiente'
  const fecha = cuando(e)
  return (
    <motion.li className="relative flex gap-4" aria-current={actual ? 'step' : undefined}
      initial={reducir ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: 'easeOut', delay: 0.05 * i }}>
      {!ultima && (
        <span aria-hidden="true" className="absolute left-[19px] top-5 -bottom-5 w-[2px]"
          style={e.estado === 'hecha'
            ? { background: HONDO }
            : { backgroundImage: 'linear-gradient(#C9C1AF 50%, transparent 0)', backgroundSize: '2px 8px' }} />
      )}
      <span className="relative shrink-0 w-10 h-10"><Nudo estado={e.estado} lado={i % 2} reducir={reducir} /></span>
      <div className={`min-w-0 flex-1 ${ultima ? '' : 'pb-7'}`}>
        <div className={actual ? 'rounded-2xl px-4 py-3.5 -mt-1.5' : 'pt-2'}
          style={actual ? { background: '#FFFFFF', border: `1.5px solid ${VERDE}`, boxShadow: '0 10px 26px -16px rgba(47,93,69,0.55)' } : undefined}>
          <span className="sr-only">{LECTOR[e.estado]}: </span>
          <h2 className={`leading-snug ${actual ? 'font-serif text-[19px]' : 'text-[15.5px] font-bold'}`}
            style={{ color: pendiente ? APAGADO : TINTA }}>{e.titulo}</h2>
          {actual && <p className="text-[14.5px] leading-relaxed mt-1" style={{ color: APAGADO }}>{e.detalle}</p>}
          {fecha && <p className="text-[13.5px] mt-1 font-semibold" style={{ color: actual ? VERDE : APAGADO }}>{fecha}</p>}
        </div>
      </div>
    </motion.li>
  )
}

export default function SeguimientoCliente({ codigo }) {
  const reducir = useReducedMotion()
  const [fase, setFase] = useState('cargando')    // cargando | lista | no_existe | error
  const [datos, setDatos] = useState(null)

  const cargar = useCallback(async () => {
    const r = codigo ? await pedir(codigo) : { status: 404 }
    if (r.status === 404) return setFase('no_existe')
    // Al refrescar en segundo plano, un corte no borra lo que ya se estaba viendo.
    if (!r.ok) return setFase(f => (f === 'lista' ? f : 'error'))
    setDatos(r); setFase('lista')
  }, [codigo])

  useEffect(() => {
    cargar()
    // La familia deja la pestaña abierta y vuelve a mirarla: que esté al día.
    const alVolver = () => { if (document.visibilityState === 'visible') cargar() }
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [cargar])

  useEffect(() => {
    if (!datos?.mascota) return
    const antes = document.title
    document.title = `Recordatorios de ${datos.mascota} · Camino al Cielo`
    return () => { document.title = antes }
  }, [datos?.mascota])

  if (fase === 'cargando') return (
    <Marco><div className="flex justify-center py-24" role="status" aria-label="Cargando"><div className="spinner" /></div></Marco>
  )
  if (fase === 'no_existe') return (
    <Marco><Aviso titulo="No encontramos este enlace"
      texto="Puede que esté incompleto. Ábrelo de nuevo desde el botón del mensaje, o escríbenos por WhatsApp y te ayudamos." /></Marco>
  )
  if (fase === 'error') return (
    <Marco><Aviso titulo="No pudimos abrir esta página" texto="Revisa tu conexión e inténtalo de nuevo en un momento.">
      <button type="button" onClick={() => { setFase('cargando'); cargar() }}
        className="cac-foco mt-6 min-h-[48px] rounded-full px-7 text-[15px] font-semibold text-white cursor-pointer"
        style={{ background: VERDE }}>Intentar de nuevo</button>
    </Aviso></Marco>
  )
  if (!datos.activo) return (
    <Marco><Aviso titulo={`Los recordatorios de ${datos.mascota}`}
      texto="Este seguimiento ya no está activo. Si tienes alguna pregunta, escríbenos por WhatsApp: con gusto te ayudamos." /></Marco>
  )

  return (
    <Marco>
      <header className="flex flex-col items-center text-center">
        <Ilustracion nombre="rama" vivo tam={52} />
        <h1 className="mt-5">
          <span className="block text-[15px]" style={{ color: APAGADO }}>Los recordatorios de </span>
          <span className="block font-serif text-[38px] sm:text-[44px] leading-[1.1] mt-1 break-words" style={{ color: HONDO }}>
            {datos.mascota}
          </span>
        </h1>
        <p className="text-[16px] leading-relaxed mt-3 max-w-[22rem]">{FRASES[datos.actual]}</p>
        {datos.plazo && (
          <p className="text-[13.5px] leading-relaxed mt-2 max-w-[22rem]" style={{ color: APAGADO }}>
            Tiempo estimado: {datos.plazo} días hábiles desde que recibimos las fotografías.
          </p>
        )}
      </header>
      <ol className="mt-10">
        {datos.etapas.map((e, i) => (
          <Etapa key={e.n} e={e} i={i} ultima={i === datos.etapas.length - 1} reducir={reducir} />
        ))}
      </ol>
      <p className="text-[14px] leading-relaxed text-center mt-9" style={{ color: APAGADO }}>
        {datos.actual === 7
          ? 'Gracias por permitirnos acompañarlos.'
          : 'Te avisaremos por WhatsApp de los avances. Si necesitas algo, responde a ese mismo mensaje.'}
      </p>
    </Marco>
  )
}
