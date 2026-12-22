// Vista de consulta de la misma cola. Se monta sin cargar la configuración,
// las fotos de familias o los endpoints de gestión reservados a coordinación.
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import { cargarCola, cargarTrabajos, PIEZAS, piezaDeFila } from '@/lib/studio'
import { ArtePieza, Etiqueta } from './ui'

const piezas = PIEZAS.filter(p => p.etapa === 'disponible')
const estado = { EN_COLA: 'En cola nocturna', GENERANDO: 'Generando', ERROR: 'Por revisar' }
const fecha = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })

function avance(f, trabajos) {
  if (piezaDeFila(f) === 'photobook') {
    const t = trabajos?.porItem[f.id]
    if (t?.estado === 'LISTO') return t.elegida ? 'Diseño ' + t.elegida + ' elegido' : 'Por elegir'
    if (estado[t?.estado]) return estado[t.estado]
  }
  return f.estado === 'EN_PROCESO' ? 'En proceso' : 'Pendiente'
}

export default function Consulta({ campo, produccion }) {
  const [params, setParams] = useSearchParams()
  const seleccion = piezas.find(p => p.clave === params.get('pieza'))
  const filtro = seleccion?.clave
  const [cola, setCola] = useState([])
  const [trabajos, setTrabajos] = useState(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [revision, actualizar] = useState(0)

  useEffect(() => {
    let vigente = true
    setCargando(true)
    setError('')
    Promise.all([cargarCola({ soloConsulta: true }), cargarTrabajos({ soloConsulta: true })])
      .then(([filas, datos]) => {
        if (!vigente) return
        setCola(filas.sort((a, b) => String(a.servicios?.fecha_limite_entrega || '9').localeCompare(String(b.servicios?.fecha_limite_entrega || '9'))))
        setTrabajos(datos)
      })
      .catch(() => { if (vigente) setError('No se pudo actualizar la cola. Intenta de nuevo.') })
      .finally(() => { if (vigente) setCargando(false) })
    return () => { vigente = false }
  }, [revision])

  const filas = filtro ? cola.filter(f => piezaDeFila(f) === filtro) : cola
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 p-4 md:p-6">
      {campo && <header className="pt-safe flex items-center justify-between gap-2">
        <Link to="/tecnico" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#1A5CD8]">
          <ArrowLeft size={16} /> Volver a campo
        </Link>
        <h1 className="font-serif text-xl text-[#0B1D4F]">Orbit Studio</h1>
      </header>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl text-[#0B1D4F]">Cola de diseño</h2>
          <p className="mt-1 text-sm text-slate-600">Vista de consulta · Coordinación revisa y elige los diseños.</p>
        </div>
        <button type="button" onClick={() => actualizar(n => n + 1)} disabled={cargando}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 text-sm font-semibold text-[#0B1D4F] hover:bg-blue-50">
          <RefreshCw size={15} className={cargando ? 'animate-spin' : ''} /> Actualizar
        </button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        {piezas.map(p => (
          <button type="button" key={p.clave} aria-pressed={filtro === p.clave}
            onClick={() => setParams(filtro === p.clave ? {} : { v: 'cola', pieza: p.clave })}
            className="studio-card flex cursor-pointer flex-col-reverse items-start justify-between gap-1 p-4 text-left hover:outline hover:outline-blue-200 sm:flex-row sm:items-center"
            style={filtro === p.clave ? { outline: '2px solid #1A5CD8' } : undefined}>
            <div>
              <h3 className="font-bold text-[#0B1D4F]">{p.nombre}</h3>
              <p className="my-1 min-h-8 text-xs text-slate-600 sm:min-h-0">{p.clave === 'photobook' ? '29 fotos · PDF de 2 páginas' : p.lema}</p>
              <Etiqueta tono="azul">{cargando || error ? '—' : cola.filter(f => piezaDeFila(f) === p.clave).length} en cola</Etiqueta>
            </div>
            <div aria-hidden className="h-16 w-24 max-w-full"><ArtePieza pieza={p.clave} /></div>
          </button>
        ))}
      </div>
      <section className="studio-card">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h3 className="font-bold text-[#0B1D4F]">{seleccion?.nombre || 'Todas las piezas'}</h3>
          {filtro && <button type="button" onClick={() => setParams({})} className="min-h-11 text-sm font-semibold text-[#1A5CD8]">Ver todas</button>}
        </div>
        {cargando && <p role="status" className="p-4 text-sm text-slate-600">Consultando la cola…</p>}
        {!cargando && !error && !filas.length && <p className="p-4 text-sm text-slate-600">No hay piezas pendientes.</p>}
        {!cargando && !error && filas.map(f => {
          const dia = f.servicios?.fecha_limite_entrega?.slice(0, 10)
          return (
            <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-800">{f.recordatorios.nombre}</p>
                <p className="text-xs text-slate-600">{dia ? 'Entrega · ' + fecha.format(new Date(dia + 'T12:00:00')) : 'Sin fecha de entrega'}</p>
              </div>
              <Etiqueta tono="azul">{avance(f, trabajos)}</Etiqueta>
            </div>
          )
        })}
      </section>
      {produccion && <Link to="/produccion" className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-[#1A5CD8]">
        Abrir Producción <ArrowRight size={16} />
      </Link>}
    </div>
  )
}
