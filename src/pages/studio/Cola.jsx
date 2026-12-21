// Studio › Cola. Lo que hay por diseñar HOY, leído de producción: recordatorios
// con foto, pendientes o en proceso. El estado del recordatorio se sigue
// moviendo en Producción; aquí el photobook se manda a generar, se comparan sus
// dos versiones y se baja el PDF de imprenta (migración 257).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Camera, CameraOff, Eye, Loader2, RefreshCw, RotateCcw, Wand2 } from 'lucide-react'
import { cargarTrabajos, generarPhotobook, MIN_FOTOS_PHOTOBOOK, piezaDeFila, PIEZAS, TRABAJO_VIVO } from '@/lib/studio'
import { Button } from '@/components/ui/button'
import { Etiqueta } from './ui'
import Comparador from './Comparador'

// Una fecha sola ('2026-12-24') se interpreta en UTC y en Bogotá cae el día
// anterior: se ancla al mediodía para que diga el día correcto.
const fecha = v => {
  if (!v) return '—'
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T12:00:00' : v)
  return d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
}

const ESTADO = { PENDIENTE: 'Pendiente', EN_PROCESO: 'En proceso' }

/** La celda «Diseño» de un photobook: generar → cómo va → ver las dos versiones. */
function Diseno({ fila, trabajo, disponible, pidiendo, alGenerar, alVer }) {
  const nFotos = (fila.imagenes_cliente_urls || []).length
  if (!disponible) return <Etiqueta>Sin generar</Etiqueta>
  if (trabajo && TRABAJO_VIVO.includes(trabajo.estado))
    return (
      <span className="inline-flex items-center justify-end gap-1.5 text-[12px] font-semibold text-[#1A5CD8]" role="status">
        <Loader2 size={13} className="shrink-0 animate-spin" /> {trabajo.progreso || 'Generando'}
      </span>
    )
  if (trabajo?.estado === 'LISTO')
    return (
      <div className="flex items-center justify-end gap-2">
        {trabajo.elegida ? <Etiqueta tono="verde">Elegida la {trabajo.elegida}</Etiqueta> : <Etiqueta tono="oro">Por escoger</Etiqueta>}
        <Button size="sm" variant={trabajo.elegida ? 'secondary' : 'primary'} onClick={alVer}><Eye size={13} /> Ver versiones</Button>
        <button type="button" onClick={alGenerar} disabled={pidiendo} title="Volver a generar" aria-label="Volver a generar el photobook"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50">
          <RotateCcw size={13} />
        </button>
      </div>
    )
  if (nFotos < MIN_FOTOS_PHOTOBOOK)
    return <span className="text-[12px] text-gray-400">{nFotos ? `${nFotos} de ${MIN_FOTOS_PHOTOBOOK} fotos mínimas` : 'Faltan las fotos'}</span>
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" onClick={alGenerar} disabled={pidiendo}>
        {pidiendo ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} {trabajo?.estado === 'ERROR' ? 'Reintentar' : 'Generar'}
      </Button>
      {trabajo?.estado === 'ERROR' && <span className="max-w-[230px] text-right text-[11.5px] leading-snug text-red-600">{trabajo.error}</span>}
    </div>
  )
}

export default function Cola({ cola, cargando, error, recargar }) {
  const [filtro, setFiltro] = useState('todas')
  const [trabajos, setTrabajos] = useState({ disponible: false, porItem: {} })
  const [pidiendo, setPidiendo] = useState('')
  const [aviso, setAviso] = useState('')
  const [viendo, setViendo] = useState(null)      // { trabajo, mascota }

  const leerTrabajos = useCallback(async () => {
    try { setTrabajos(await cargarTrabajos()) }
    catch (e) { setAviso('No se pudo leer el estado de los diseños: ' + e.message) }
  }, [])
  useEffect(() => { leerTrabajos() }, [leerTrabajos, cola])

  // Mientras haya algo generándose se vuelve a mirar cada 4 s; si no, nada.
  const hayVivos = Object.values(trabajos.porItem).some(t => TRABAJO_VIVO.includes(t.estado))
  useEffect(() => {
    if (!hayVivos) return
    const t = setInterval(leerTrabajos, 4000)
    return () => clearInterval(t)
  }, [hayVivos, leerTrabajos])

  const generar = async fila => {
    setPidiendo(fila.id); setAviso('')
    try { await generarPhotobook(fila.id) }
    catch (e) { if (e.status !== 409) setAviso(e.message) }     // 409 = ya se está generando
    await leerTrabajos()
    setPidiendo('')
  }

  const grupos = useMemo(() => {
    const cuenta = { todas: cola.length }
    for (const f of cola) { const k = piezaDeFila(f); cuenta[k] = (cuenta[k] || 0) + 1 }
    return [['todas', 'Todas'], ...PIEZAS.map(p => [p.clave, p.nombre]), ['otra', 'Otras']]
      .filter(([k]) => k === 'todas' || cuenta[k])
      .map(([k, t]) => [k, t, cuenta[k] || 0])
  }, [cola])

  const filas = useMemo(() => {
    const lista = filtro === 'todas' ? cola : cola.filter(f => piezaDeFila(f) === filtro)
    // Primero lo que ya se puede diseñar (tiene fotos); dentro, lo que vence antes.
    return [...lista].sort((a, b) => {
      const fa = a.servicios?.fecha_imagenes_recibidas ? 0 : 1, fb = b.servicios?.fecha_imagenes_recibidas ? 0 : 1
      if (fa !== fb) return fa - fb
      return String(a.servicios?.fecha_limite_entrega || '9').localeCompare(String(b.servicios?.fecha_limite_entrega || '9'))
    })
  }, [cola, filtro])

  const listas = cola.filter(f => f.servicios?.fecha_imagenes_recibidas).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-[22px] leading-tight text-[#0B1D4F]">Por diseñar</h2>
          <p className="mt-1 max-w-xl text-[13px] text-gray-600">
            Recordatorios con foto que están en producción. El photobook ya se genera aquí: Orbit mejora las fotos, las acomoda y entrega dos versiones para escoger.
          </p>
        </div>
        <Button variant="secondary" onClick={recargar} disabled={cargando}>
          <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} /> Actualizar
        </Button>
      </div>

      {error && (
        <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>No se pudo leer la cola: {error}</span>
        </div>
      )}

      {aviso && (
        <div role="alert" className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>{aviso}</span>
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
            <table className="w-full min-w-[820px] text-left text-[13px]">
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
                  const lista = !!s.fecha_imagenes_recibidas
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
                          ? <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><Camera size={14} /> Desde el {fecha(s.fecha_imagenes_recibidas)}</span>
                          : <span className="inline-flex items-center gap-1.5 text-gray-400"><CameraOff size={14} /> Esperando</span>}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`prod-pill-${f.estado} inline-block rounded-full px-2 py-0.5 text-[11px] font-bold`}>{ESTADO[f.estado] || f.estado}</span>
                      </td>
                      <td className="px-3 py-3 tabular text-gray-700">{fecha(s.fecha_limite_entrega)}</td>
                      <td className="px-5 py-3 text-right">
                        {piezaDeFila(f) === 'photobook'
                          ? <Diseno fila={f} trabajo={trabajos.porItem[f.id]} disponible={trabajos.disponible} pidiendo={pidiendo === f.id}
                              alGenerar={() => generar(f)}
                              alVer={() => setViendo({ trabajo: trabajos.porItem[f.id], mascota: s.mascotas?.nombre || 'la mascota' })} />
                          : <Etiqueta>Próximamente</Etiqueta>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {viendo && (
        <Comparador trabajo={viendo.trabajo} mascota={viendo.mascota}
          onClose={() => setViendo(null)} alCambiar={leerTrabajos} />
      )}
    </div>
  )
}
