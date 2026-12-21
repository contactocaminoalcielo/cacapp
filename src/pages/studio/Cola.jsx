// Studio › Cola. Lo que hay por diseñar HOY, leído de producción: recordatorios
// con foto, pendientes o en proceso. El estado físico sigue en Producción.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Camera, CameraOff, RefreshCw } from 'lucide-react'
import { piezaDeFila, PIEZAS, tieneFotos } from '@/lib/studio'
import { orbitApi } from '@/lib/orbitApi'
import { RevisarAltar, TITULOS } from './Altar'
import { Button } from '@/components/ui/button'
import { Etiqueta } from './ui'

// Una fecha sola ('2026-12-24') se interpreta en UTC y en Bogotá cae el día
// anterior: se ancla al mediodía para que diga el día correcto.
const fecha = v => {
  if (!v) return '—'
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T12:00:00' : v)
  return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
}

const ESTADO = { PENDIENTE: 'Pendiente', EN_PROCESO: 'En proceso' }

export default function Cola({ cola, inicial, cargando, error, recargar }) {
  const [filtro, setFiltro] = useState(inicial==='altar' ? 'altar' : 'todas')
  const [altares, setAltares] = useState({})
  const [errorMotor, setErrorMotor] = useState('')
  const [id, setId] = useState(null)
  const secuencia = useRef(0)
  const actualizar = useCallback(async () => {
    const turno = ++secuencia.current
    try {
      const datos = await orbitApi('/studio/altares')
      if (turno !== secuencia.current) return
      setAltares(Object.fromEntries(datos.map(a => [a.id,a])))
      setErrorMotor('')
    } catch (e) {
      if (turno === secuencia.current) { setErrorMotor(e.message); setAltares({}) }
    }
  },[])
  useEffect(() => {
    if (cargando) return
    actualizar()
    const timer = setInterval(actualizar,id ? 5000 : 30000)
    return () => { clearInterval(timer); secuencia.current++ }
  },[cargando,id,actualizar])

  const grupos = useMemo(() => {
    const cuenta = { todas: cola.length }
    for (const f of cola) { const k = piezaDeFila(f); cuenta[k] = (cuenta[k] || 0) + 1 }
    return [['todas', 'Todas'], ...PIEZAS.map(p => [p.clave, p.nombre]), ['otra', 'Otras']]
      .filter(([k]) => k === 'todas' || k === 'altar' || cuenta[k])
      .map(([k, t]) => [k, t, cuenta[k] || 0])
  }, [cola])

  const filas = useMemo(() => {
    const lista = filtro === 'todas' ? cola : cola.filter(f => piezaDeFila(f) === filtro)
    // Primero lo que ya se puede diseñar (tiene fotos); dentro, lo que vence antes.
    return [...lista].sort((a, b) => {
      const fa = tieneFotos(a) ? 0 : 1, fb = tieneFotos(b) ? 0 : 1
      if (fa !== fb) return fa - fb
      return String(a.servicios?.fecha_limite_entrega || '9').localeCompare(String(b.servicios?.fecha_limite_entrega || '9'))
    })
  }, [cola, filtro])

  const listas = cola.filter(tieneFotos).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-[22px] leading-tight text-[#0B1D4F]">Por diseñar</h2>
          <p className="mt-1 max-w-xl text-[13px] text-gray-600">
            Revisa las pruebas del altar y aprueba el PDF para que Producción pueda descargarlo.
          </p>
        </div>
        <Button variant="secondary" onClick={recargar} disabled={cargando}>
          <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} /> Actualizar
        </Button>
      </div>

      {errorMotor && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Altares · {errorMotor}</p>}
      {id && altares[id] && <RevisarAltar altar={altares[id]} actualizar={actualizar} cerrar={() => setId(null)}
        nombre={cola.find(f => f.id === id)?.servicios?.mascotas?.nombre || 'la mascota'} />}
      {error && (
        <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>No se pudo leer la cola: {error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {grupos.map(([k, t, n]) => (
          <button type="button" key={k} aria-pressed={filtro === k} onClick={() => setFiltro(k)}
            className={`min-h-9 cursor-pointer rounded-full px-3.5 text-[12.5px] font-bold ${filtro === k ? 'bg-[#0B1D4F] text-white' : 'border border-gray-200 bg-white text-gray-600 hover:border-[#C0D0F0]'}`}>
            {t} <span className={filtro === k ? 'text-white/60' : 'text-gray-400'}>{n}</span>
          </button>
        ))}
        {!cargando && cola.length > 0 && (
          <span className="ml-auto text-[12px] font-semibold text-gray-500">{listas} de {cola.length} ya tienen fotos</span>
        )}
      </div>

      <section className="studio-card overflow-hidden">
        {cargando && !cola.length ? (
          <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map(i => <div key={i} className="skeleton h-12 rounded-xl" />)}</div>
        ) : !filas.length ? (
          <p className="px-4 py-14 text-center text-[13px] text-gray-500">
            {error ? 'Sin datos.' : 'No hay piezas con foto por diseñar en este momento.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-gray-100 text-[10.5px] font-bold uppercase tracking-[0.08em] text-gray-400">
                  <th className="px-5 py-3 font-bold">Mascota</th>
                  <th className="px-3 py-3 font-bold">Pieza</th>
                  <th className="px-3 py-3 font-bold">Fotos</th>
                  <th className="px-3 py-3 font-bold">Producción</th>
                  <th className="px-3 py-3 font-bold">Entrega</th>
                  <th className="px-5 py-3 text-right font-bold">Diseño</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filas.map(f => {
                  const s = f.servicios || {}
                  const lista = tieneFotos(f)
                  const altar = altares[f.id]
                  return (
                    <tr key={f.id} className="hover:bg-[#F8FAFF]">
                      <td className="px-5 py-3">
                        <div className="font-bold text-gray-900">{s.mascotas?.nombre || 'Sin nombre'}</div>
                        <div className="text-[11.5px] text-gray-500">{s.mascotas?.especies?.nombre || ''}</div>
                      </td>
                      <td className="px-3 py-3 font-semibold text-gray-700">
                        {f.recordatorios?.nombre}
                        {f.recordatorios?.max_fotos ? <span className="ml-1.5 text-[11.5px] font-semibold text-gray-400">{f.recordatorios.max_fotos} foto{f.recordatorios.max_fotos > 1 ? 's' : ''}</span> : null}
                      </td>
                      <td className="px-3 py-3">
                        {lista
                          ? <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><Camera size={14} /> {s.fecha_imagenes_recibidas ? 'Desde el '+fecha(s.fecha_imagenes_recibidas) : 'Recibida'}</span>
                          : <span className="inline-flex items-center gap-1.5 text-gray-400"><CameraOff size={14} /> Esperando</span>}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`prod-pill-${f.estado} inline-block rounded-full px-2 py-0.5 text-[11px] font-bold`}>{ESTADO[f.estado] || f.estado}</span>
                      </td>
                      <td className="px-3 py-3 tabular text-gray-700">{fecha(s.fecha_limite_entrega)}</td>
                      <td className="px-5 py-3 text-right">
                        {altar ? <button type="button" onClick={() => setId(f.id)} disabled={altar.estado==='SIN_FOTO'}
                          className="min-h-11 cursor-pointer rounded-lg bg-blue-50 px-3 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:cursor-default disabled:bg-gray-100 disabled:text-gray-600">
                          {TITULOS[altar.estado]}</button> : <Etiqueta>{piezaDeFila(f)==='altar' ? 'Sin estado' : 'Sin generar'}</Etiqueta>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
