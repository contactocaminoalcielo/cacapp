// Portal público /#/recordatorios/CODIGO — la línea de tiempo de los
// recordatorios de una mascota (migración 268). Se abre desde el botón «Ver el
// avance» que la familia recibe por WhatsApp en cada etapa.
//
// Solo muestra: el backend decide las etapas y el estado de cada recordatorio, y
// manda una lista blanca (seguimiento-recordatorios-reglas.js). El dibujo, los
// colores y las fuentes viven en components/portal/Seguimiento.jsx.
//
// En el celular son tres pestañas (barra de abajo) y abre en el RECORRIDO; en
// computador se ve todo junto en una sola pantalla, sin bajar.
import { useState, useEffect, useCallback } from 'react'
import { Camera, Brush, Sparkles, Gift, UserCheck, House, Check, CalendarDays, MessageCircle, PawPrint, Route, Sprout } from 'lucide-react'
import {
  ESTILOS_SEGUIMIENTO, PETROLEO, useFuentesSeguimiento, Retrato, CajaRecuerdos, PlantaMemoria, MiniRecordatorio, Huella, Moto,
} from '@/components/portal/Seguimiento'

const API_BASE = import.meta.env.VITE_ORBIT_API_URL || 'https://orbit.orbitacac.com/api'
const ICONOS = { 1: Camera, 2: Brush, 3: Sparkles, 4: Gift, 5: UserCheck, 6: Moto, 7: House }
const iconoDe = (n, planta) => (planta && (n === 1 || n === 4) ? Sprout : ICONOS[n])
const PIEZA = {
  en_proceso: 'En proceso',
  por_comenzar: 'Por comenzar', en_elaboracion: 'En elaboración', listo: 'Listo',
  en_camino: 'En camino', entregado: 'Entregado',
}
const WHATSAPP = 'https://wa.me/573159891247'
const PRIMEROS = 3

async function pedir(codigo) {
  try {
    const res = await fetch(`${API_BASE}/portal/seguimiento/${encodeURIComponent(codigo)}`)
    const json = await res.json().catch(() => ({}))
    return { status: res.status, ...json }
  } catch {
    return { status: 0, ok: false }
  }
}

const enBogota = opciones => new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', ...opciones })
const DIA   = enBogota({ weekday: 'long', day: 'numeric', month: 'long' })
const CORTA = enBogota({ day: 'numeric', month: 'long' })
const HORA  = enBogota({ hour: 'numeric', minute: '2-digit', hour12: true })

/** Hora solo en «En camino» y en la entrega si quedó anotada: en las demás es aproximada. */
function cuando({ n, fecha } = {}, formato = DIA, conHora = false) {
  const d = fecha ? new Date(fecha) : null
  if (!d || Number.isNaN(d.getTime())) return null
  const dia = formato.format(d)
  return dia[0].toLocaleUpperCase('es-CO') + dia.slice(1) + (n === 6 || (n === 7 && conHora) ? `, ${HORA.format(d)}` : '')
}

// Las fechas estimadas llegan como 'AAAA-MM-DD': al mediodía, para no correr un día.
// Con espacios duros: «22 de enero» no se parte entre dos renglones.
const dia = f => CORTA.format(new Date(`${f}T12:00:00-05:00`)).replace(/ /g, '\u00a0')
function rango(a, b) {
  const [x, y] = [dia(a), dia(b)]
  const [mesX, mesY] = [x, y].map(t => t.split('\u00a0de\u00a0')[1])
  return `${mesX === mesY ? x.split('\u00a0')[0] : x} al ${y}`
}

/** Cuándo estarán listos: { rotulo, valor, nota } o null si no hay nada cierto que decir. */
function promesa({ estimado: e, plazo, espera, actual, planta, alFinal }) {
  if (alFinal) return { rotulo: planta ? 'Su planta estará lista' : 'Los recibirás junto con su planta', valor: 'Al finalizar el compostaje' }
  if (e?.demorado) return { rotulo: 'Tiempo estimado', valor: 'Nos está tomando un poco más' }
  if (e?.desde) return { rotulo: 'Estarán listos', valor: `Del ${rango(e.desde, e.hasta)}`, nota: e.memopet && `El Memopet, el ${dia(e.memopet)}` }
  if (e?.memopet) return { rotulo: 'El Memopet estará listo', valor: `El ${dia(e.memopet)}` }
  if (plazo) return { rotulo: 'Tiempo estimado', valor: `${plazo} días hábiles` }
  return actual === 4 && espera ? { rotulo: 'La entrega suele tomar', valor: `De ${espera} días hábiles` } : null
}

const Receso = ({ receso, conFecha }) => receso && (
  <p className="sg-receso">
    <CalendarDays size={19} aria-hidden="true" />
    <span>Estaremos en receso del {rango(receso.desde, receso.hasta)}.{conFecha && ' La fecha estimada ya lo tiene en cuenta.'}</span>
  </p>
)

const Marco = ({ children }) => (
  <main className="sg"><style>{ESTILOS_SEGUIMIENTO}</style><div className="sg-ancho">{children}</div></main>
)

function Aviso({ titulo, texto, children }) {
  return (
    <div className="max-w-[24rem] mx-auto pt-16 flex flex-col items-center text-center">
      <svg viewBox="0 0 24 24" width="56" height="56" aria-hidden="true"><Huella color={PETROLEO} /></svg>
      <h1 className="text-[25px] font-bold leading-tight mt-6">{titulo}</h1>
      <p className="sg-gris text-[16px] mt-3">{texto}</p>
      {children}
    </div>
  )
}

const BotonWhatsapp = () => (
  <a href={WHATSAPP} target="_blank" rel="noopener noreferrer" className="sg-foco sg-boton mt-7 inline-flex items-center gap-2">
    <MessageCircle size={19} aria-hidden="true" /> Escribir por WhatsApp
  </a>
)

const LECTOR = { hecha: 'Etapa cumplida', actual: 'Etapa actual', pendiente: 'Etapa pendiente' }

const pasoDe = ({ actual, etapas }) => (actual === 7 ? 'Completado'
  : `Paso ${etapas.findIndex(e => e.n === actual) + 1} de ${etapas.length}`)

function TarjetaEstado({ datos, foto, fotoEntrega }) {
  const { etapas, actual } = datos
  const hoy = etapas.find(e => e.n === actual)
  const Icono = iconoDe(actual, datos.planta)
  const paso = etapas.indexOf(hoy) + 1
  const p = promesa(datos)
  const inicio = cuando(etapas[0], CORTA)
  const ahora = actual > 1 ? cuando(hoy, CORTA, datos.conHora) : null
  return (
    <section className="sg-tarjeta" aria-label="Estado de hoy">
      <div className="flex items-start justify-between gap-3">
        <h2>{hoy.titulo}</h2>
        <span className={`sg-pildora ${actual === 7 ? 'sg-entregado' : ''}`}>{pasoDe(datos)}</span>
      </div>
      <p className="sg-gris mt-2 max-w-[26rem]">{hoy.detalle}</p>
      <div className="sg-pasos" role="img"
        aria-label={`Paso ${paso} de ${etapas.length}: ${hoy.titulo}`}>
        {etapas.map((e, i) => [
          i > 0 && <span key={`t${e.n}`} className={`sg-tramo ${e.estado === 'pendiente' ? '' : 'hecha'}`} />,
          <span key={e.n} className={`sg-paso ${e.estado}`}>
            {e.estado === 'hecha' && <Check size={13} strokeWidth={3.5} />}
            {e.estado === 'actual' && <Icono size={23} strokeWidth={2} />}
          </span>,
        ])}
      </div>
      {fotoEntrega
        ? <a href={fotoEntrega} target="_blank" rel="noopener noreferrer" className="sg-foco sg-entrega">
            <img src={fotoEntrega} alt="Foto de la entrega" />
          </a>
        : <Receso receso={datos.receso} conFecha={!!datos.estimado?.hasta} />}
      <div className="sg-pie">
        <dl>
          {inicio && <div><dt>Fotografías recibidas</dt><dd>{inicio}</dd></div>}
          {p ? <div><dt>{p.rotulo}</dt><dd>{p.valor}</dd>{p.nota && <dt>{p.nota}</dt>}</div>
            : ahora && <div><dt>{hoy.titulo}</dt><dd>{ahora}</dd></div>}
        </dl>
        {!fotoEntrega && (datos.planta ? <PlantaMemoria /> : <CajaRecuerdos foto={foto} cerrada={actual >= 4 && actual <= 6} />)}
      </div>
    </section>
  )
}

const Fila = ({ r }) => (
  <li className="sg-fila">
    <MiniRecordatorio nombre={r.nombre} />
    <div className="min-w-0 flex-1">
      <h3>{r.nombre}</h3>
      {r.cantidad > 1 && <p className="sg-gris text-[13.5px]">{r.cantidad} unidades</p>}
    </div>
    <span className={`sg-pildora sg-${r.estado}`}>{PIEZA[r.estado]}</span>
  </li>
)

function Recorrido({ etapas, planta, conHora, fotoEntrega }) {
  return (
    <ol className="sg-ruta">
      {etapas.map(e => {
        const Icono = e.estado === 'hecha' ? Check : iconoDe(e.n, planta)
        const fecha = cuando(e, DIA, conHora)
        return (
          <li key={e.n} className={e.estado} aria-current={e.estado === 'actual' ? 'step' : undefined}>
            <span className="sg-punto"><Icono size={18} strokeWidth={e.estado === 'hecha' ? 3 : 2} aria-hidden="true" /></span>
            <div className="min-w-0 pt-[7px]">
              <span className="sr-only">{LECTOR[e.estado]}: </span>
              <h3>{e.titulo}</h3>
              {e.estado === 'actual' && <p className="mt-0.5">{e.detalle}</p>}
              {fecha && <p className="sg-gris text-[14px] mt-0.5">{fecha}</p>}
              {e.n === 7 && fotoEntrega && (
                <a href={fotoEntrega} target="_blank" rel="noopener noreferrer" className="sg-foco sg-entrega sg-solo-movil">
                  <img src={fotoEntrega} alt="Foto de la entrega" loading="lazy" />
                </a>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export default function SeguimientoCliente({ codigo }) {
  useFuentesSeguimiento()
  const [pestana, setPestana] = useState('recorrido')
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
    document.title = `${datos.planta ? 'Compostaje' : 'Recordatorios'} de ${datos.mascota} · Camino al Cielo`
    return () => { document.title = antes }
  }, [datos?.mascota, datos?.planta])

  if (fase === 'cargando') return (
    <Marco><div className="flex justify-center py-32" role="status" aria-label="Cargando"><div className="spinner" /></div></Marco>
  )
  if (fase === 'no_existe') return (
    <Marco><Aviso titulo="No encontramos este enlace"
      texto="Puede que esté incompleto. Ábrelo de nuevo desde el botón del mensaje, o escríbenos por WhatsApp y te ayudamos."><BotonWhatsapp /></Aviso></Marco>
  )
  if (fase === 'error') return (
    <Marco><Aviso titulo="No pudimos abrir esta página" texto="Revisa tu conexión e inténtalo de nuevo en un momento.">
      <button type="button" onClick={() => { setFase('cargando'); cargar() }} className="sg-foco sg-boton mt-7">Intentar de nuevo</button>
    </Aviso></Marco>
  )
  if (!datos.activo) return (
    <Marco><Aviso titulo={`Los recordatorios de ${datos.mascota}`}
      texto="Este seguimiento ya no está activo. Si tienes alguna pregunta, escríbenos por WhatsApp: con gusto te ayudamos."><BotonWhatsapp /></Aviso></Marco>
  )

  const foto = datos.foto ? `${API_BASE}/portal/seguimiento/${encodeURIComponent(codigo)}/foto` : null
  const fotoEntrega = datos.fotoEntrega ? `${API_BASE}/portal/seguimiento/${encodeURIComponent(codigo)}/entrega` : null
  const lista = datos.recordatorios || []
  const p = promesa(datos)
  const de = datos.planta ? 'El compostaje de' : 'Los recordatorios de'
  const titulo = datos.planta ? 'Lo que recibirás' : 'Sus recordatorios'
  const wa = `${WHATSAPP}?text=${encodeURIComponent(`Hola, tengo una pregunta sobre ${de.toLowerCase()} ${datos.mascota}.`)}`
  const PESTANAS = [['recorrido', 'Recorrido', Route], ['estado', 'Estado', PawPrint],
    ...(lista.length ? [['recordatorios', 'Recordatorios', Gift]] : [])]
  const activa = PESTANAS.some(([id]) => id === pestana) ? pestana : 'recorrido'
  const ir = id => { setPestana(id); window.scrollTo(0, 0) }

  return (
    <Marco>
      <header className="sg-cab">
        <Retrato foto={foto} />
        <div className="min-w-0 flex-1 pt-3">
          <p className="sg-gris">{de}</p>
          <h1>{datos.mascota}</h1>
        </div>
        <a href={wa} target="_blank" rel="noopener noreferrer" className="sg-foco sg-redondo" aria-label="Escribirnos por WhatsApp">
          <MessageCircle size={22} aria-hidden="true" />
        </a>
      </header>

      <div className={`sg-rejilla mt-6 ${lista.length ? '' : 'sin-lista'}`}>
        <div className="sg-panel" data-activo={activa === 'estado'}>
          <TarjetaEstado datos={datos} foto={foto} fotoEntrega={fotoEntrega} />
          {lista.length > 0 && (
            <div className="sg-solo-movil">
              <div className="sg-titulo">
                <h2>{titulo}</h2>
                {lista.length > PRIMEROS && (
                  <button type="button" className="sg-foco sg-boton" onClick={() => ir('recordatorios')}>Ver los {lista.length}</button>
                )}
              </div>
              <ul>{lista.slice(0, PRIMEROS).map((r, i) => <Fila key={i} r={r} />)}</ul>
            </div>
          )}
          <p className="sg-gris mt-6 lg:mt-3 text-[14.5px]">
            {datos.actual === 7
              ? 'Gracias por permitirnos acompañarlos.'
              : 'Te avisaremos por WhatsApp de los avances.'}
          </p>
        </div>

        <div className="sg-panel" data-activo={activa === 'recorrido'}>
          <div className="sg-titulo">
            <h2>El recorrido</h2>
            <span className="sg-pildora sg-solo-movil" style={{ background: 'var(--tarjeta)' }}>{pasoDe(datos)}</span>
          </div>
          {p && (
            <p className="sg-promesa sg-solo-movil">
              <span className="sg-gris">{p.rotulo}</span><strong>{p.valor}</strong>{p.nota && <span className="sg-gris">{p.nota}</span>}
            </p>
          )}
          <Recorrido etapas={datos.etapas} planta={datos.planta} conHora={datos.conHora} fotoEntrega={fotoEntrega} />
          <div className="sg-solo-movil"><Receso receso={datos.receso} conFecha={!!datos.estimado?.hasta} /></div>
        </div>

        {lista.length > 0 && (
          <div className="sg-panel sg-lado" data-activo={activa === 'recordatorios'}>
            <div className="sg-titulo"><h2>{titulo}</h2></div>
            <ul className={`sg-lista ${lista.length > 6 ? 'densa' : ''}`}>{lista.map((r, i) => <Fila key={i} r={r} />)}</ul>
            <p className="sg-gris mt-4 lg:mt-2 text-[14px] lg:text-[13px]">Las imágenes son de referencia.</p>
          </div>
        )}
      </div>

      <nav className="sg-barra" aria-label="Secciones">
        {PESTANAS.map(([id, texto, Icono]) => (
          <button key={id} type="button" className="sg-foco" aria-pressed={activa === id} aria-label={texto} onClick={() => ir(id)}>
            <Icono size={20} aria-hidden="true" />{activa === id && <span>{texto}</span>}
          </button>
        ))}
      </nav>
    </Marco>
  )
}
