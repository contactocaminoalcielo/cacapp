import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowRight, ArrowUpRight, Bot, CheckCircle2, ChevronDown,
  Clock3, History, MoonStar, Pause, Play, RefreshCw, Search,
} from 'lucide-react'
import { useConfirm } from '@/contexts/ConfirmContext'
import { orbitApi } from '@/lib/orbitApi'
import { compartirLectura, sondearVisible } from '@/lib/sondeos'
import { AGENTES } from '@/lib/studio'
import { activo, buscar, destino, digital, enCola, enNoche, estadoPieza, nocheDe, revisar, rutaPrueba, tipoDe, tipos, ultimoCierre } from './estadoTurno.mjs'

const Arte = lazy(() => import('@/components/produccion/ArtePersonalizado'))
const fecha = new Intl.DateTimeFormat('es-CO', { timeZone:'America/Bogota', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
const cuando = t => Number.isFinite(Date.parse(t)) ? fecha.format(new Date(t)) : ''
const porAgente = Object.fromEntries(AGENTES.map(a => [a.clave, a.nombre]))
const agente = clave => porAgente[String(clave).toLowerCase()] || clave
const nombre = p => tipos[tipoDe(p)] || p.tipo
const filtros = [
  ['Todos', () => true], ['En cola o en curso', enCola], ['Por revisar', revisar],
  ['Fallos', p => p.estado === 'ERROR'], ['Publicaciones', p => p.estado === 'PUBLICADO'],
]
const boton = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[13px] font-bold disabled:opacity-50 enabled:cursor-pointer'
const accion = boton+' bg-blue-50 text-blue-800 hover:bg-blue-100'
const campo = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900'

function Estado({ pieza }) {
  const color = pieza.estado === 'ERROR' ? 'bg-red-50 text-red-800'
    : revisar(pieza) ? 'bg-amber-50 text-amber-900'
    : activo(pieza) ? 'bg-blue-100 text-blue-900'
    : ['LISTO','PUBLICADO'].includes(pieza.estado) ? 'bg-emerald-50 text-emerald-900'
    : 'bg-slate-100 text-slate-700'
  return <span className={'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold '+color}>
    {estadoPieza(pieza)}
  </span>
}

function Actividad({ pieza, noche }) {
  const eventos = (pieza.eventos || []).filter(e => !noche || nocheDe(e.fecha) === noche)
    .sort((a,b) => Date.parse(a.fecha)-Date.parse(b.fecha))
  if (!eventos.length && !pieza.agentes?.length) return null
  return <details className="mt-1 group">
    <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg text-xs font-bold text-blue-800">
      <History size={14} aria-hidden/> Actividad de agentes {eventos.length > 0 && '· '+eventos.length}
      <ChevronDown size={14} aria-hidden className="group-open:rotate-180"/>
    </summary>
    <div className="rounded-xl bg-slate-50 px-3 py-2.5">
      {pieza.agentes?.length > 0 && <ul className="flex flex-wrap gap-1.5 py-1 text-xs" aria-label="Agentes de la pieza">
        {pieza.agentes.map(a => <li key={a.clave} className={'rounded-lg border px-2 py-1 '+(a.activo === false || a.revisar
          ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-700')}>
          {agente(a.clave)} · {a.activo === false ? 'Apagado' : a.revisar ? 'Requiere revisión' : 'Activo'}
        </li>)}
      </ul>}
      <ol className="divide-y divide-slate-200">
        {eventos.map((e, i) => <li key={i} className="grid gap-x-3 py-2 text-xs leading-5 sm:grid-cols-[9rem_1fr]">
          <time className="text-slate-600 tabular-nums" dateTime={e.fecha}>{cuando(e.fecha)}</time>
          <div>
            <span className="font-bold text-slate-800">{agente(e.agente) || 'Studio'}</span>
            {' · '}{estadoPieza({ ...e, tipo:pieza.tipo })}
            {e.motivo && <p className="text-slate-600">{e.motivo}</p>}
          </div>
        </li>)}
      </ol>
    </div>
  </details>
}

function Pieza({ pieza, numero, mascota, noche, soloLectura, enviar, bloqueado }) {
  const url = !soloLectura && destino(pieza)
  const prueba = rutaPrueba(pieza)
  const adelantar = prueba && !soloLectura && pieza.estado==='COLA' && !pieza.urgente && pieza.fase==='GENERAR'
  const arte = ['cojin','cristal','portarretrato'].includes(tipoDe(pieza)) && pieza.item_id && !soloLectura
  return <li className="flex items-start gap-3 py-3 [overflow-wrap:anywhere]">
    <span className={'mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums '+
      (activo(pieza) ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-600')}>{numero}</span>
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-bold text-[#0B1D4F]">{nombre(pieza)}</h3>
          <Estado pieza={pieza}/>
        </div>
        <time className="text-xs tabular-nums text-slate-500" dateTime={pieza.actualizado_en}>{cuando(pieza.actualizado_en)}</time>
      </div>
      {pieza.agente && <p className="mt-1 flex items-start gap-1.5 text-[13px] text-slate-700">
        <Bot size={15} aria-hidden className="mt-0.5 shrink-0"/> {agente(pieza.agente)}
        {pieza.fase === 'PUBLICAR' && buscar(pieza.agente) !== 'publicacion' && ' · Publicación'}
      </p>}
      {pieza.motivo && <p className={'mt-1 text-[13px] leading-5 '+(revisar(pieza) ? 'text-amber-900' : 'text-slate-700')}>{pieza.motivo}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {url && <a className={accion+' mt-2'} href={url.href} rel="noopener noreferrer" target="_blank">
          Ver en {url.sitio}<ArrowUpRight size={15} aria-hidden/>
        </a>}
        {prueba && <Link to={adelantar ? prueba+'&revisar=1' : prueba} className={accion+' mt-2'}>
          {adelantar ? 'Adelantar pedido' : 'Abrir pedido'}<ArrowRight size={15} aria-hidden/></Link>}
        {arte && <div className="mt-2"><Suspense fallback="Cargando…">
          <Arte item={{ id:pieza.item_id, __compra:pieza.origen === 'compra' }}/>
        </Suspense></div>}
        {!soloLectura && pieza.continuar === true && <button type="button" className={accion+' mt-2'}
          disabled={bloqueado} onClick={() => enviar('continuar', pieza, mascota)}>
          <Play size={14} aria-hidden/> Continuar en cola
        </button>}
      </div>
      <Actividad pieza={pieza} noche={noche}/>
    </div>
  </li>
}

function Caso({ caso, posicion, filtro, ...resto }) {
  const [expandido, setExpandido] = useState(false)
  const piezas = caso.piezas
  const revisarCuenta = piezas.filter(revisar).length
  const publicadas = piezas.filter(p => p.estado === 'PUBLICADO').length
  const responsable = piezas.find(activo)
  const titulo = caso.mascota || 'Sin nombre'
  const cuenta = piezas.filter(p => enNoche(p, resto.noche) && filtros[filtro][1](p)).length
  return <article className="studio-card min-w-0 px-3 sm:px-5">
    <h2>
      <button type="button" aria-expanded={expandido} onClick={() => setExpandido(!expandido)}
        className="flex min-h-16 w-full cursor-pointer items-center gap-3 py-3.5 text-left sm:gap-4">
        <span aria-hidden className={'grid size-10 shrink-0 place-items-center rounded-2xl font-bold '+(responsable
          ? 'bg-blue-700 text-white' : posicion ? 'bg-blue-50 text-blue-800' : 'bg-slate-100 text-slate-600')}>
          {posicion || (revisarCuenta ? <AlertTriangle size={18}/> : <CheckCircle2 size={19}/>)}
        </span>
        <span className="min-w-0 flex-1 items-center justify-between gap-4 sm:flex">
          <span className="block min-w-0 [overflow-wrap:anywhere]">
            <span className="block text-base font-bold text-[#0B1D4F]">{titulo}</span>
            <span className="block text-xs leading-5 text-slate-600">#{caso.servicio_id.slice(0,8)} · {cuando(caso.fecha)}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:mt-0 sm:justify-end">
            {responsable && <strong className="text-blue-800">{nombre(responsable)} · {estadoPieza(responsable)}</strong>}
            <span className="font-medium text-slate-600">{cuenta < piezas.length ? cuenta+' de ' : ''}{piezas.length} {piezas.length === 1 ? 'pieza' : 'piezas'}</span>
            {publicadas > 0 && <span className="font-bold text-emerald-800">{publicadas} {publicadas === 1 ? 'publicación' : 'publicaciones'}</span>}
            {revisarCuenta > 0 && <span className="rounded-full bg-amber-50 px-2.5 py-1 font-bold text-amber-900">{revisarCuenta} por revisar</span>}
          </span>
        </span>
        <ChevronDown size={18} className={'shrink-0 text-slate-500 '+(expandido ? 'rotate-180' : '')} aria-hidden/>
      </button>
    </h2>
    {expandido && <ol className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
      {piezas.map((p, i) => enNoche(p, resto.noche) && filtros[filtro][1](p) &&
        <Pieza key={p.id} pieza={p} numero={i+1} mascota={titulo} {...resto}/>)}
    </ol>}
  </article>
}

export default function Turno({ soloLectura }) {
  const { confirm } = useConfirm()
  const [datos, setDatos] = useState(null)
  const [fallo, setFallo] = useState('')
  const [aviso, setAviso] = useState('')
  const [leyendo, setLeyendo] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [filtro, setFiltro] = useState(0)
  const [texto, setTexto] = useState('')
  const [noche, setNoche] = useState('')
  const consulta = useMemo(() => compartirLectura(() => orbitApi('/studio/turno')), [])
  const secuencia = useRef(0)
  const operando = useRef(false)
  const cargar = useCallback(async (vigente = () => true) => {
    const turno = ++secuencia.current
    setLeyendo(true)
    try {
      const r = await consulta('turno')
      if (turno !== secuencia.current || !vigente()) return
      if (!Array.isArray(r?.casos)) throw new Error()
      setDatos(r)
      setFallo('')
    } catch (e) {
      if (turno !== secuencia.current || !vigente()) return
      setDatos(null)
      setFallo(e.status === 403 ? 'Tu cuenta no tiene acceso al turno.' : 'No se pudo consultar el turno. Actualiza para volver a intentarlo.')
    } finally { if (turno === secuencia.current && vigente()) setLeyendo(false) }
  }, [consulta])
  useEffect(() => sondearVisible(30000, cargar), [cargar])
  async function enviar(tipo, pieza, mascota) {
    if (soloLectura || operando.current || (tipo === 'continuar' && !pieza?.continuar)) return
    operando.current = true
    setOcupado(true)
    const pausa = tipo === 'pausar'
    const titulo = pieza ? 'Continuar · '+nombre(pieza)+' de '+mascota : pausa ? 'Pausar el turno' : 'Reanudar el turno'
    try {
      if (!await confirm(pieza
        ? 'El servidor comprobará si puede continuar con esta pieza en el turno nocturno. Se conservan los permisos y los límites de gasto.'
        : pausa ? 'Se detendrán los nuevos inicios. La actividad en curso puede terminar y las nuevas solicitudes seguirán en cola.'
          : 'La cola retomará los trabajos elegibles en el horario de Bogotá. Se conservarán las pausas de los agentes.',
      {title:titulo, variant:pausa ? 'warning' : 'info', confirmLabel:pieza ? 'Continuar en cola' : pausa ? 'Pausar' : 'Reanudar'})) return
      setAviso('')
      try {
        await orbitApi('/studio/turno', { method:'POST', body:pieza ? {accion:tipo, id:pieza.id} : {accion:tipo} })
        setAviso(pieza ? 'Solicitud registrada. Comprueba el estado de la pieza.' : pausa ? 'Turno en pausa.' : 'Turno reanudado.')
      } catch {
        setAviso('No se pudo confirmar el cambio. Se consultará el estado actual antes de continuar.')
      }
      consulta.invalidar()
      await cargar()
    } finally { setOcupado(false); operando.current = false }
  }

  const casos = datos?.casos || []
  const enOrden = casos.filter(c => c.piezas.some(enCola))
  const actual = casos.flatMap(c => c.piezas.filter(activo).map(p => ({c,p})))[0]
  const busqueda = buscar(texto).replace(/^#/,'')
  const coinciden = casos.filter(c => !busqueda || buscar(c.mascota).includes(busqueda) || c.servicio_id.toLowerCase().startsWith(busqueda))
  const filtrados = coinciden.filter(c => c.piezas.some(p => enNoche(p,noche) && filtros[filtro][1](p)))
  const piezas = coinciden.flatMap(c => c.piezas.filter(p => enNoche(p,noche)))
  const pendientes = piezas.filter(p => !digital(p) && p.estado === 'REVISION').length
  const enPausa = datos?.pausa
  const estado = !datos ? 'Sin confirmar' : !datos.activo ? 'Desactivado' : enPausa ? 'En pausa' : datos.incidencia ? 'Revisar turno' : datos.horario ? 'Horario de ejecución' : 'Recibiendo solicitudes'
  return <section className="space-y-4" aria-label="Turno nocturno de Studio">
    <div className="studio-card space-y-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="flex items-center gap-2 font-serif text-2xl text-[#0B1D4F]"><MoonStar size={22} aria-hidden/>Turno nocturno</h1>
            <span className={'rounded-full px-2.5 py-1 text-xs font-bold '+(datos?.activo && !enPausa && !datos.incidencia
              ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900')}>{estado}</span>
          </div>
          <p className="text-[13px] text-slate-600">Turno automático de 10 p. m. a 6 a. m. de Bogotá. Las urgencias se preparan en cuanto termina la pieza en curso.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={accion} disabled={leyendo || ocupado} onClick={() => cargar()}>
            <RefreshCw size={15} className={leyendo ? 'animate-spin' : ''} aria-hidden/>Actualizar
          </button>
          {!soloLectura && datos?.activo && <button type="button" className={boton+' bg-[#0B1D4F] text-white'}
            disabled={ocupado} onClick={() => enviar(enPausa ? 'reanudar' : 'pausar')}>
            {enPausa ? <Play size={14} aria-hidden/> : <Pause size={14} aria-hidden/>}{enPausa ? 'Reanudar turno' : 'Pausar turno'}
          </button>}
        </div>
      </header>
      {fallo && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-900">{fallo}</p>}
      {datos?.incidencia && <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
        <AlertTriangle className="mt-0.5 shrink-0" size={16} aria-hidden/>{datos.incidencia}
      </p>}
      {aviso && <p role="status" className="rounded-xl bg-blue-50 p-3 text-sm text-blue-900">{aviso}</p>}
      {!datos && leyendo && <p role="status" className="text-sm">Consultando los pedidos…</p>}
      {datos && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-3 text-sm text-slate-700">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-bold text-[#0B1D4F]">{actual ? [actual.c.mascota, nombre(actual.p), estadoPieza(actual.p)].join(' · ')
            : enOrden.length ? 'Siguiente en cola · '+enOrden[0].mascota : 'Sin trabajos en cola'}</p>
          <p className="mt-1 text-xs">{enOrden.length} {enOrden.length === 1 ? 'pedido en turno' : 'pedidos en turno'} · Actualizado el {cuando(datos.actualizado_en)}</p>
        </div>
        <Link to="/studio?v=agentes" className={accion}><Bot size={16} aria-hidden/>{soloLectura ? 'Ver agentes' : 'Gestionar agentes'}</Link>
      </div>}
      {datos && <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
        {[['Coordinador',datos.pulso_api],['Taller',datos.pulso_taller],['Sincronización',datos.sincronizado_en]].map(([nombre,t]) =>
          <span key={nombre}>{nombre} · {cuando(t) || 'Sin señal'}</span>)}
      </div>}
    </div>
    {datos && <>
      <div className="studio-card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3 text-[13px] font-bold text-[#0B1D4F]">
          <label className="min-w-0 grow basis-64 space-y-1.5">
            <span className="flex items-center gap-1.5"><Search size={14} aria-hidden/>Mascota o número de pedido</span>
            <input className={campo+' font-normal'} type="search" value={texto} maxLength={80} onChange={e => setTexto(e.target.value)}/>
          </label>
          <label className="min-w-0 grow basis-44 space-y-1.5">
            <span className="flex items-center gap-1.5"><Clock3 size={14} aria-hidden/>Actividad en la noche del</span>
            <input className={campo+' font-normal'} type="date" value={noche} onChange={e => setNoche(e.target.value)}/>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={accion} onClick={() => { setNoche(ultimoCierre(datos.actualizado_en)); setTexto(''); setFiltro(0) }}>Último cierre</button>
            <button type="button" className={accion} onClick={() => { setNoche(''); setTexto(''); setFiltro(0) }}>Ver todo</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar piezas por estado">
          {filtros.map(([etiqueta, aplica],i) => <button type="button" key={etiqueta} aria-pressed={filtro === i}
            onClick={() => setFiltro(i)} className={boton+(filtro === i ? ' bg-blue-700 text-white' : ' bg-slate-100 text-slate-800 hover:bg-slate-200')}>
            {etiqueta} <strong className="tabular-nums">{piezas.filter(aplica).length}</strong>
          </button>)}
        </div>
        <p className="text-xs leading-5 text-slate-600">
          Cola y últimos 100 pedidos de 30 días. Cada pieza muestra su estado actual y hasta 30 eventos.
          {noche && ' La fecha filtra la actividad de esa noche. El estado actual puede haber cambiado.'}
          {pendientes > 0 && <strong className="text-amber-900"> {pendientes} {pendientes === 1 ? 'diseño pendiente de revisión' : 'diseños pendientes de revisión'} antes de imprimir.</strong>}
        </p>
      </div>
      <div className="space-y-3">
        {!filtrados.length && <p className="studio-card p-5 text-sm text-slate-600">{casos.length
          ? 'No hay piezas con esos filtros.' : 'Los pedidos aparecerán aquí cuando se reciban las fotos.'}</p>}
        {filtrados.map(c => <Caso key={c.servicio_id} caso={c} filtro={filtro} noche={noche} posicion={enOrden.indexOf(c)+1}
          soloLectura={soloLectura} enviar={enviar} bloqueado={ocupado || !datos.activo}/>)}
      </div>
    </>}
  </section>
}
