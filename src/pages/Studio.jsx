// Orbit Studio — el taller de diseño automático de recordatorios.
//
// 🩸 POR QUÉ EXISTE: hoy cada photobook, altar, postal y portarretrato se
// diseña a mano. La meta es que los agentes de IA los diseñen a partir de las
// fotos que sube la familia y que el equipo solo imprima, arme y entregue.
//
// Los diseños se revisan en la cola sin cambiar el estado de Producción.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { AlertTriangle, ArrowLeft, Bot, HardDrive, ListChecks, MoonStar, Palette, Sparkles } from 'lucide-react'
import Topbar from '@/components/layout/Topbar'
import { useAuth } from '@/contexts/AuthContext'
import { getRoleConfig } from '@/lib/roles'
import { armarPiezas, cargarCatalogo, cargarCola, configInicial, guardarConfig, leerConfig } from '@/lib/studio'
import Inicio from './studio/Inicio'
import Agentes from './studio/Agentes'
import Disenos from './studio/Disenos'
import Cola from './studio/Cola'
import './studio/studio.css'

const Turno = lazy(() => import('./studio/Turno'))

const VISTAS = [
  ['inicio',  'Inicio',  Sparkles],
  ['turno',   'Turno nocturno', MoonStar],
  ['agentes', 'Agentes', Bot],
  ['disenos', 'Diseños', Palette],
  ['cola',    'Cola',    ListChecks],
]

export default function Studio() {
  const { personalData } = useAuth()
  const rol = getRoleConfig(personalData?.rol)
  if (!rol.routes.has('/studio')) return null
  return <Taller key={personalData.id + '/' + personalData.rol} personalData={personalData} rol={rol} />
}

function Taller({ personalData, rol }) {
  const soloLectura = !rol.gestionaStudio
  const puedeImprimir = rol.routes.has('/produccion')
  const [params, setParams] = useSearchParams()
  const vista = VISTAS.some(([k]) => k === params.get('v')) ? params.get('v') : 'inicio'
  const pedido = vista === 'cola' ? params.get('pedido') : null
  const irA = useCallback((v, pieza, pedido) => {
    const destino = v === 'inicio' ? {} : { v }
    if (pieza) destino.pieza = pieza
    if (v === 'cola' && pedido) destino.pedido = pedido
    setParams(destino)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [setParams])

  const [config, setConfig]   = useState(configInicial)
  const [pruebaId, setPruebaId] = useState(null)
  const [origen, setOrigen]   = useState('servidor')
  const [errorConfig, setErrorConfig] = useState('')
  const [catalogo, setCatalogo] = useState([])
  const [cola, setCola]       = useState([])
  const [cargando, setCargando] = useState(true)
  const [errorCola, setErrorCola] = useState('')
  const ultimaCarga = useRef(0)

  const cargarDatos = useCallback(async () => {
    const turno = ++ultimaCarga.current
    setCargando(true); setErrorCola('')
    // El catálogo y la cola son independientes: si uno falla, el otro se muestra.
    const [cat, col] = await Promise.allSettled([cargarCatalogo(), cargarCola({ soloConsulta: soloLectura })])
    // La lectura de Inicio puede terminar después de abrir el pedido del informe.
    if (turno !== ultimaCarga.current) return
    if (cat.status === 'fulfilled') setCatalogo(cat.value)
    if (col.status === 'fulfilled') setCola(col.value)
    else setErrorCola(col.reason?.message || 'Error de conexión')
    setCargando(false)
  }, [soloLectura])

  useEffect(() => {
    leerConfig()
      .then(r => { setConfig(r.config); setOrigen(r.origen); setPruebaId(r.pruebaId || null) })
      .catch(e => setErrorConfig(e.message || 'No se pudo leer la configuración'))
  }, [])

  // Un pedido de anoche puede haber salido de Producción desde que se abrió Inicio.
  const enTurno = vista === 'turno'
  useEffect(() => { if (!enTurno) cargarDatos() }, [cargarDatos, pedido, enTurno])

  // Refrescar también cuando el portal agrega el primer trabajo automático.
  useEffect(() => {
    if (vista !== 'cola') return
    const actualizar = () => {
      if (!document.hidden) cargarDatos()
    }
    const timer = setInterval(actualizar, 30000)
    document.addEventListener('visibilitychange', actualizar)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', actualizar)
    }
  }, [vista, cargarDatos])

  const piezas = useMemo(() => armarPiezas(catalogo, cola), [catalogo, cola])

  async function guardar(clave, valor) {
    if (soloLectura) throw new Error('Se necesita permiso de gestión para guardar cambios.')
    const r = await guardarConfig(clave, valor, personalData?.id ?? null)
    setConfig(c => ({ ...c, [clave]: valor }))
    setOrigen(r.origen)
    return r
  }

  return (
    <>
      {rol.isTecnico ? (
        <header className="pt-safe flex items-center justify-between gap-2 border-b border-gray-200 bg-white px-4">
          <Link to={rol.redirectTo} className="inline-flex min-h-12 items-center gap-2 text-sm font-semibold text-[#1A5CD8]">
            <ArrowLeft size={16} aria-hidden /> Volver a campo
          </Link>
          <span className="font-semibold text-[#0B1D4F]">Orbit Studio</span>
        </header>
      ) : <Topbar />}
      <div className="mx-auto w-full max-w-[1320px] space-y-5 p-4 md:p-6">

        <nav aria-label="Secciones del Studio" className="flex flex-wrap items-center gap-3">
          <div className="inline-flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-white p-1 shadow-sm" style={{ border: '1px solid rgba(11,29,79,.07)' }}>
            {VISTAS.map(([k, titulo, Icono]) => {
              const activa = vista === k
              return (
                <button type="button" key={k} onClick={() => irA(k)} aria-current={activa ? 'page' : undefined}
                  className={`relative inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-bold ${activa ? 'text-white' : 'text-gray-500 hover:text-[#0B1D4F]'}`}>
                  {activa && (
                    <motion.span layoutId="studio-seccion" aria-hidden className="absolute inset-0 rounded-xl"
                      style={{ background: 'linear-gradient(120deg, #0B1D4F, #1A5CD8)' }}
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
                  )}
                  <Icono size={15} className="relative" />
                  <span className="relative">{titulo}</span>
                  {k === 'cola' && cola.length > 0 && (
                    <span className="relative rounded-full px-1.5 text-[10.5px] font-extrabold tabular"
                      style={{ background: activa ? '#F5C842' : '#EEF3FF', color: activa ? '#0B1D4F' : '#1A5CD8' }}>{cola.length}</span>
                  )}
                </button>
              )
            })}
          </div>
          {origen === 'equipo' && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-[11.5px] font-bold text-amber-800"
              title="Falta aplicar la migración 256 en la base de datos. Mientras tanto, lo que guardes queda solo en este navegador.">
              <HardDrive size={13} /> Guardando solo en este equipo
            </span>
          )}
        </nav>

        {errorConfig && (
          <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>No se pudo leer lo guardado del Studio ({errorConfig}). Estás viendo los valores de fábrica.</span>
          </div>
        )}

        {vista === 'inicio' && (
          <Inicio soloLectura={soloLectura} nombre={personalData?.nombre || ''} config={config} piezas={piezas} cola={cola} cargando={cargando} errorCola={errorCola} irA={irA} />
        )}
        {enTurno && <Suspense fallback={<p role="status">Cargando turno…</p>}><Turno soloLectura={soloLectura}/></Suspense>}
        {vista === 'agentes' && <Agentes irA={irA} soloLectura={soloLectura} valor={config.agentes} onGuardar={soloLectura ? undefined : v => guardar('agentes', v)} />}
        {vista === 'disenos' && <Disenos soloLectura={soloLectura} valor={config.disenos} piezas={piezas} pieza={params.get('pieza')} irA={irA} onGuardar={soloLectura ? undefined : v => guardar('disenos', v)} />}
        {vista === 'cola' && <Cola key={pedido === null && !params.has('hoja') ? 'cola' : params.toString()}
          soloLectura={soloLectura} puedeImprimir={puedeImprimir}
          abrirHoja={puedeImprimir && pedido === null && params.get('hoja')==='1'}
          abrirImpreso={params.get('revisar')==='1'}
          cola={cola} inicial={params.get('pieza')} pedido={pedido} pruebaId={soloLectura ? null : pruebaId} cargando={cargando}
          error={errorCola} recargar={cargarDatos}
          onFiltrar={pieza => setParams(pieza === 'todas' ? { v: 'cola' } : { v: 'cola', pieza }, { replace: true })} />}
      </div>
    </>
  )
}
