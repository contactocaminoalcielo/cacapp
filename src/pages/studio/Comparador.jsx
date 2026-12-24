// Se muestran los diseños del trabajo, incluidos los A/B anteriores a las plantillas oficiales.
import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Maximize2, Minimize2, Printer } from 'lucide-react'
import { archivoPhotobook, elegirVersion } from '@/lib/studio'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Etiqueta } from './ui'

/** La lámina se sirve con sesión: se baja y se pinta desde un object URL. */
function useLamina(trabajoId, variante) {
  const [estado, setEstado] = useState({ url: '', error: '' })
  useEffect(() => {
    const ctl = new AbortController()
    let url = ''
    setEstado({ url: '', error: '' })
    archivoPhotobook(trabajoId, `${variante}-lamina.jpg`, ctl.signal)
      .then(blob => { url = URL.createObjectURL(blob); setEstado({ url, error: '' }) })
      .catch(e => { if (e.name !== 'AbortError') setEstado({ url: '', error: e.message }) })
    return () => { ctl.abort(); if (url) URL.revokeObjectURL(url) }
  }, [trabajoId, variante])
  return estado
}

function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

function Version({ trabajo, variante, mascota, elegida, ocupado, alElegir, ampliada, alAmpliar }) {
  const lamina = useLamina(trabajo.id, variante)
  const [bajando, setBajando] = useState(false)
  const [error, setError] = useState('')
  const v = trabajo.resultado?.versiones?.[variante] || {}
  const esElegida = elegida === variante
  const titulo = v.titulo || `Versión ${variante}`

  const bajarPliego = async () => {
    if (!alElegir) return
    if (!esElegida || bajando || ocupado) return
    setBajando(true); setError('')
    try {
      const pdf = await archivoPhotobook(trabajo.id, `${variante}-pliego.pdf`)
      descargar(pdf, `Photobook ${mascota} - ${variante} - ${titulo} - Imprenta.pdf`)
    } catch (e) { setError(e.message) }
    finally { setBajando(false) }
  }

  return (
    <section className={`flex min-w-0 flex-col rounded-2xl border bg-white ${esElegida ? 'border-[#1A5CD8] ring-2 ring-[#1A5CD8]/15' : 'border-gray-200'}`}>
      <header className="flex flex-wrap items-center gap-2 px-4 pt-3.5">
        <h3 className="font-serif text-[18px] text-[#0B1D4F]">{v.titulo && <span className="mr-2 font-sans text-[12px] font-bold text-gray-500">{variante}</span>}{titulo}</h3>
        {esElegida && <Etiqueta tono="azul"><Check size={11} /> Elegida</Etiqueta>}
        <button type="button" onClick={alAmpliar} title={ampliada ? 'Ver todas' : 'Ver en grande'}
          aria-label={ampliada ? 'Ver todas las versiones' : `Ver la versión ${variante} en grande`}
          className="ml-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700">
          {ampliada ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </header>

      <div className="px-3 pt-2">
        {lamina.url ? (
          <button type="button" onClick={alAmpliar} className="block w-full overflow-hidden rounded-xl border border-gray-100">
            <img src={lamina.url} alt={`Photobook de ${mascota}, versión ${variante}, abierto pliego a pliego`} className="block w-full" />
          </button>
        ) : lamina.error ? (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-[12.5px] text-red-700">No se pudo cargar la vista: {lamina.error}</p>
        ) : (
          <div className="skeleton aspect-[1600/1168] w-full rounded-xl" />
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <ul className="space-y-1 text-[12.5px] text-gray-600">
          <li>{plural((v.plan || []).reduce((s, p) => s + p.fotos.length, 0), 'foto', 'fotos')}
            {trabajo.resultado?.guias_corte === 3 && ' · PDF de 2 páginas'}
          </li>
          {v.ajustadas?.length > 0 && (
            <li>{plural(v.ajustadas.length, 'foto con margen', 'fotos con margen')} para conservar el encuadre completo.</li>
          )}
          {v.cortes?.length > 0 && (
            <li className="text-amber-800">
              Recorte fuerte en {plural(v.cortes.length, 'foto', 'fotos')} (pág. {[...new Set(v.cortes.map(c => c.pag))].join(', ')}): revísala{v.cortes.length > 1 ? 's' : ''} antes de imprimir.
            </li>
          )}
          {v.baja_resolucion?.length > 0 && (
            <li className="text-amber-800">
              {plural(v.baja_resolucion.length, 'foto puede salir', 'fotos pueden salir')} poco nítida{v.baja_resolucion.length > 1 ? 's' : ''} (pág. {[...new Set(v.baja_resolucion.map(c => c.pag))].join(', ')}).
            </li>
          )}
        </ul>

        {error && <p role="alert" className="text-[12.5px] text-red-700">{error}</p>}

        {alElegir && <div className="mt-auto flex flex-wrap gap-2">
          {esElegida ? (
            <Button onClick={bajarPliego} disabled={bajando || !!ocupado}>
              {bajando ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />} Descargar PDF de imprenta
            </Button>
          ) : (
            <Button onClick={alElegir} disabled={!!ocupado}>
              {ocupado === variante ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Elegir esta versión
            </Button>
          )}
        </div>}
      </div>
    </section>
  )
}

export default function Comparador({ trabajo, mascota, onClose, alCambiar, soloLectura = false }) {
  const [elegida, setElegida] = useState(trabajo.elegida || '')
  const [ocupado, setOcupado] = useState('')
  const [error, setError] = useState('')
  const [ampliada, setAmpliada] = useState('')
  const r = trabajo.resultado || {}
  const versiones = Object.keys(r.versiones || {}).filter(v => ['A', 'B', 'C', 'H3'].includes(v))

  const elegir = async v => {
    if (soloLectura) return
    setOcupado(v); setError('')
    try { await elegirVersion(trabajo.id, v); setElegida(v); alCambiar?.() }
    catch (e) { setError(e.message) }
    setOcupado('')
  }

  return (
    <Modal open onClose={onClose} maxWidth="max-w-[1500px]" title={`Photobook de ${mascota}${soloLectura ? '' : ' — escoge la versión'}`}>
      <div className="space-y-4">
        <p className="text-[13px] text-gray-600">
          {plural(r.fotos || 0, 'foto', 'fotos')} en {versiones.length} diseños. {soloLectura ? 'Amplía las vistas para comparar los detalles.' : 'Amplía las vistas y elige un diseño para descargar el PDF de imprenta.'}
          {!soloLectura && r.guias_corte === 3 && ' El PDF tiene 2 páginas, una por cada cara del pliego. Imprime al 100 % a doble cara, con giro por el borde largo. Sigue las tres guías de la primera cara.'}
        </p>

        {r.metricas && (
          <p className="text-xs text-slate-600">
            Generación de los tres diseños · {Math.floor(r.metricas.duracion_ms / 60000)} min {Math.floor(r.metricas.duracion_ms / 1000) % 60} s
            {' · '}{(r.metricas.bytes / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB en PDF y vistas
          </p>
        )}

        {r.avisos?.length > 0 && (
          <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <ul className="space-y-0.5">{r.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </div>
        )}
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[13px] text-red-700">{error}</p>}

        <div className={`grid gap-4 ${ampliada ? '' : versiones.length === 3 ? 'md:grid-cols-2 xl:grid-cols-3' : 'lg:grid-cols-2'}`}>
          {versiones.filter(v => !ampliada || ampliada === v).map(v => (
            <Version key={v} trabajo={trabajo} variante={v} mascota={mascota} elegida={elegida}
              ocupado={ocupado} alElegir={soloLectura ? null : () => elegir(v)}
              ampliada={ampliada === v} alAmpliar={() => setAmpliada(ampliada === v ? '' : v)} />
          ))}
        </div>
      </div>
    </Modal>
  )
}
