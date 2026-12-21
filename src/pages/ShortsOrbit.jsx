import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, ExternalLink, Film, Loader2, Play, RefreshCw, Search, Youtube } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/dialog'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { filters, labels, selectShorts, shortRows } from './shortsGestion.mjs'

const base = '/digitales/shorts/'
const perPage = 15
const canQueue = ['pendiente', 'descarga', 'error', 'caducado']
const eventDate = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Bogota' })

function dateLabel(row) {
  if (row.published) return 'Registro del ' + eventDate.format(new Date(row.published))
  if (!row.received) return ''
  return 'Fotos del ' + eventDate.format(new Date(row.received.slice(0, 10) + 'T12:00:00Z'))
}

function CutPreview({ job, close }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    let objectUrl
    orbitApiBlob(base + job.id + '/video/' + job.digest, { signal: controller.signal })
      .then(blob => {
        if (controller.signal.aborted) return
        if (!blob.size || !blob.type.startsWith('video/mp4')) throw new Error()
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      }).catch(e => {
        if (!controller.signal.aborted) setError(e.message || 'El corte ya no está disponible. Actualiza la bandeja.')
      })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [job.id, job.digest])

  return <Modal open onClose={close} title={'Corte privado · ' + job.name} maxWidth="max-w-md" footer={<>
    <Button variant="secondary" onClick={close}>Cerrar</Button>
    {url && <Button asChild><a href={url} download={job.name + '-short.mp4'}><Download size={16} /> Descargar</a></Button>}
  </>}>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p>
      : url ? <video className="mx-auto max-h-[58vh] w-full rounded-xl bg-black" src={url} controls playsInline />
        : <p role="status" className="flex items-center gap-2 text-sm"><Loader2 size={16} className="animate-spin" /> Cargando corte…</p>}
  </Modal>
}

function ShortRow({ row, openOrder, preview, queue, processing }) {
  const published = row.group === 'published'
  const review = row.group === 'review'
  const needsHelp = ['datos', 'descarga', 'error', 'caducado'].includes(row.state)
  const tone = published ? 'bg-emerald-50 text-emerald-800' : review ? 'bg-blue-50 text-blue-800'
    : needsHelp ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'
  const phrases = review && Array.isArray(row.copy?.[0]) && row.copy[0].map(pair => pair?.[1]).filter(Boolean).join(' · ')
  const seconds = Math.round(row.renderSeconds || 0)
  const detail = [dateLabel(row), seconds > 0 && ('Producción en ' + Math.floor(seconds / 60) + ' min ' + seconds % 60 + ' s'),
    published && (row.sent ? 'Envío registrado' : 'Sin envío registrado')].filter(Boolean).join(' · ')
  return <li className="flex flex-col gap-3 px-4 py-4 sm:px-5 md:flex-row md:items-center md:justify-between">
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-base text-[#0B1D4F] break-words max-w-full">{row.name}</h3>
        <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + tone}>
          {labels[row.state] || 'Comprobar estado'}{row.state === 'generando' && row.progress > 0 ? ' · ' + row.progress + ' %' : ''}
        </span>
      </div>
      {row.order?.propietario && <p className="mt-1 text-sm text-gray-700 break-words">{row.order.propietario}</p>}
      <p className="mt-1 text-[13px] text-gray-600">{detail}</p>
      {row.state === 'datos' && <p className="mt-1 text-sm text-red-800">Comprueba el nombre y las tres fotos seleccionadas.</p>}
      {phrases && <p className="mt-2 text-sm text-slate-700 break-words">{phrases}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {row.order && <Button variant="secondary" className="h-11 px-3" onClick={() => openOrder(row.order.servicio_id)}>Ver pedido</Button>}
      {published && (row.link ?
        <Button asChild variant="secondary" className="h-11 px-3"><a target="_blank" rel="noopener noreferrer" href={row.link}>
          <Youtube size={17} className="text-red-600" /> Ver en YouTube <ExternalLink size={14} />
        </a></Button> : <span className="text-sm text-red-700">Revisar enlace</span>)}
      {review && <Button className="h-11 px-3" onClick={() => preview(row)} disabled={!row.digest}><Play size={15} /> Ver corte</Button>}
      {canQueue.includes(row.state) && <Button className="h-11 px-3" disabled={!!processing} onClick={() => queue(row.id)}>
        {processing === row.id && <Loader2 size={16} className="animate-spin" />}
        {row.state === 'pendiente' ? 'Poner en cola' : 'Reintentar'}
      </Button>}
    </div>
  </li>
}

export default function ShortsOrbit({ services, reload, openOrder }) {
  const [jobs, setJobs] = useState([])
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState('')
  const [cut, setCut] = useState(null)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const request = useRef(0)
  const previous = useRef([])
  const refresh = useCallback(async (full = true) => {
    const current = ++request.current
    if (full) setLoading(true)
    try {
      const data = await orbitApi(base + 'bandeja')
      if (current !== request.current) return
      if (!Array.isArray(data.jobs)) throw new Error('No se pudo leer la bandeja de Shorts.')
      const ids = new Set(data.jobs.map(j => j.id))
      const changed = previous.current.some(id => !ids.has(id))
      setJobs(data.jobs)
      if (full || changed) {
        const result = await orbitApi(base + 'publicados')
        if (current !== request.current) return
        if (!Array.isArray(result.items)) throw new Error('No se pudo leer el historial de Shorts.')
        setHistory(result.items)
      }
      previous.current = [...ids]
      setError('')
    } catch (e) {
      if (current === request.current) setError(e.message || 'No se pudo actualizar. Inténtalo de nuevo.')
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
    return () => { request.current++ }
  }, [refresh])

  // Los cambios de enlace desde «Ver pedido» se reflejan al guardar en Digitales.
  const registered = jobs.some(j => services.some(s => s.servicio_id === j.service &&
    s.piezas?.some(p => p.tipo === 'SHORT' && p.estado === 'PUBLICADO' && p.url_publica)))
  useEffect(() => { if (registered) refresh() }, [registered, refresh])

  useEffect(() => {
    if (cut || processing || loading || error) return
    const moving = jobs.some(j => ['generando', 'descargando', 'retirando'].includes(j.state))
    const timer = setInterval(() => {
      if (!document.hidden) refresh(false)
    }, moving ? 20000 : 90000)
    return () => clearInterval(timer)
  }, [jobs, cut, processing, loading, error, refresh])

  async function queue(id) {
    setProcessing(id)
    try {
      await orbitApi(base + id + '/generar', { method: 'POST' })
      await refresh()
    } catch (e) {
      setError(e.message || 'No se pudo poner el Short en cola.')
    } finally {
      setProcessing('')
    }
  }

  const rows = useMemo(() => shortRows(jobs, history, services), [jobs, history, services])
  const { matches, counts } = useMemo(() => selectShorts(rows, query, filter), [rows, query, filter])
  const pages = Math.max(1, Math.ceil(matches.length / perPage))
  const current = Math.min(page, pages)
  const offset = (current - 1) * perPage

  return <section aria-label="Shorts de YouTube" className="rounded-2xl border border-gray-200 bg-white shadow-sm">
    <div className="p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-[#0B1D4F]"><Film size={20} /> Shorts de YouTube</h2>
          <p className="mt-1 text-sm text-gray-600">La galería · Vertical 9:16 · 24 s</p>
        </div>
        <Button variant="secondary" className="h-11" disabled={loading || !!processing} onClick={() => { refresh(); reload() }}>
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Actualizar
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar Shorts">
          {filters.map(([key, title]) => <button key={key} aria-pressed={key === filter}
            onClick={() => { setFilter(key); setPage(1) }}
            className={'min-h-11 rounded-lg px-3 text-[13px] font-semibold focus-visible:outline-blue-600 ' +
              (key === filter ? 'bg-[#0B1D4F] text-white' : 'text-slate-700 bg-slate-100 hover:bg-slate-200')}>
            {title} <span className="ml-1 tabular-nums">{counts[key]}</span>
          </button>)}
        </div>
        <label className="relative w-full lg:max-w-xs">
          <Search size={16} className="absolute top-3.5 left-3 text-gray-500" />
          <input type="search" value={query} aria-label="Buscar Shorts" placeholder="Mascota, familia o pedido"
            onChange={e => { setQuery(e.target.value); setPage(1) }}
            className="w-full h-11 pl-9 pr-3 rounded-lg border border-gray-300 text-sm focus:outline-blue-600" />
        </label>
      </div>
      <p className="text-[13px] leading-5 text-slate-600">Producción nocturna desde las 10 p. m. de Bogotá. El envío por WhatsApp requiere confirmación.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    </div>
    <div aria-busy={loading} className="border-t border-gray-200">
      {matches.length > 0 ? <ul className="divide-y divide-gray-100">
        {matches.slice(offset, offset + perPage).map(row =>
          <ShortRow key={row.id} row={row} openOrder={openOrder} preview={setCut} queue={queue} processing={processing} />)}
      </ul> : !error && <p role="status" className="p-8 text-center text-sm text-gray-600">
        {loading ? 'Cargando Shorts…' : query ? 'No hay coincidencias en este filtro.' : 'No hay Shorts en esta sección.'}
      </p>}
    </div>
    {pages > 1 && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 p-4">
      <span aria-live="polite" className="text-sm text-gray-600">{offset + 1}–{Math.min(offset + perPage, matches.length)} de {matches.length}</span>
      <div className="flex gap-2">
        <Button variant="secondary" className="size-11 p-0" aria-label="Anterior" disabled={current === 1} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></Button>
        <Button variant="secondary" className="size-11 p-0" aria-label="Siguiente" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></Button>
      </div>
    </div>}
    {cut && <CutPreview job={cut} close={() => setCut(null)} />}
  </section>
}
