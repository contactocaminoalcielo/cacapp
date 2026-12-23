import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, Download, Move, Printer, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { AGENTES } from '@/lib/studio'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  ANCHO, ALTO, CORAZON, FOTO_ANCHO, FOTO_ALTO, colocarFoto, completaMemopet,
} from '../../../orbit-backend/src/memopet-geometria.js'

export const TITULOS_MEMOPET = {
  SIN_FOTO:'Esperando foto', PENDIENTE:'Turno nocturno', EN_COLA:'En cola', PAUSADO:'Generar', GENERANDO:'Generando…',
  REVISION:'Revisar prueba', APROBADO:'PDF aprobado', ERROR:'Reintentar', BLOQUEADO:'Revisar datos',
}

const base = '/studio/memopets/'
const copias = n => n === 1 ? '1 copia' : n + ' copias'
const paraImprimir = 'Imprime en A4 al 100 %, sin ajustar a la página. Recorta por la línea del corazón.'
const referencia = ({ id, version }) => ({ id, version })
const archivo = (m, tipo) => base + m.id + '/' + tipo + '?version=' + encodeURIComponent(m.version)

function useDescarga(actualizar) {
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const peticion = useRef(null)
  useEffect(() => () => peticion.current?.abort(), [])

  async function descargar(m, items) {
    const ctrl = new AbortController()
    peticion.current = ctrl
    setOcupado(true)
    setError('')
    try {
      const blob = items
        ? await orbitApiBlob(base+'lote', { method:'POST', body:{items}, signal:ctrl.signal })
        : await orbitApiBlob(archivo(m, 'pdf'), { signal:ctrl.signal })
      if (ctrl.signal.aborted) return
      if (blob.type !== 'application/pdf') throw Error('No llegó un PDF válido.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = items ? 'Memopets-lote.pdf' : 'Memopet-'+m.id+'.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch (e) {
      if (ctrl.signal.aborted) return
      setError(e.message)
      if (e.status === 409) actualizar()
    } finally { setOcupado(false) }
  }
  return { descargar, ocupado, error, limpiarError:() => setError('') }
}

function Descargar({ memopet, actualizar }) {
  const { descargar, ocupado, error } = useDescarga(actualizar)
  return <div className="space-y-2">
    <p className="text-[13px] leading-5 text-slate-700">{copias(memopet.cantidad)} · {paraImprimir}</p>
    <Button type="button" className="min-h-11" onClick={() => descargar(memopet)} disabled={ocupado}>
      <Download size={16}/>{ocupado ? 'Preparando PDF…' : 'Descargar PDF del Memopet'}
    </Button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>
}

export function MemopetProduccion({ id, foto }) {
  const [dato, setDato] = useState(null)
  const [error, setError] = useState('')
  const [intento, setIntento] = useState(0)
  const actualizar = () => setIntento(i => i+1)
  useEffect(() => {
    let activo = true
    setError('')
    setDato(null)
    orbitApi(base+id).then(r => { if (activo) setDato(r) })
      .catch(e => { if (activo) setError(e.message) })
    return () => { activo = false }
  }, [id, foto, intento])
  return <div className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
    {dato?.estado === 'APROBADO' && dato.id === id
      ? <Descargar key={dato.version} memopet={dato} actualizar={actualizar}/>
      : <div className="flex items-center justify-between gap-2">
        <span role="status">{error || dato?.motivo || (dato ? 'Orbit Studio · '+TITULOS_MEMOPET[dato.estado] : 'Consultando el Memopet…')}</span>
        <Button type="button" variant="secondary" className="min-h-11" onClick={actualizar}>Actualizar</Button>
      </div>}
  </div>
}

function SeleccionLote({ aprobados, actualizar, cerrar }) {
  const [items, setItems] = useState([])
  const [busqueda, setBusqueda] = useState('')
  const { descargar, ocupado, error, limpiarError } = useDescarga(actualizar)
  function elegir(nuevos) {
    limpiarError()
    setItems(nuevos)
  }
  // El sondeo puede traer una nueva prueba mientras se prepara la hoja.
  // Nunca sustituir silenciosamente una versión marcada por otra.
  const elegidos = items.map(i => aprobados.find(m => i.id === m.id && i.version === m.version))
  const cambio = elegidos.some(m => !m)
  const total = elegidos.reduce((n, m) => n + (m?.cantidad || 0), 0)
  const hojas = Math.ceil(total / 8)
  const filtro = busqueda.trim().toLocaleLowerCase()
  const visibles = aprobados.filter(m => [m.nombre, m.contacto].join(' ').toLocaleLowerCase().includes(filtro))

  return <Modal open title="Imprimir lote de Memopets" onClose={cerrar}>
    <div className="space-y-3 text-sm text-slate-700">
      <p>Selecciona hasta 8 pedidos aprobados y 40 copias en total. Se incluyen todas las copias de cada pedido en el orden que marques.</p>
      {(aprobados.length > 8 || busqueda) && <input type="search" aria-label="Buscar por mascota o contacto"
        className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base" placeholder="Buscar por mascota o contacto"
        value={busqueda} onChange={e => setBusqueda(e.target.value)}/>}
      <div role="group" aria-label="Memopets aprobados" className="max-h-[40vh] space-y-1.5 overflow-y-auto p-1">
        {!visibles.length && <p role="status">No hay pedidos aprobados para mostrar.</p>}
        {visibles.map(m => {
          const orden = elegidos.indexOf(m)
          const marcado = orden >= 0
          const limite = items.length >= 8 || total + m.cantidad > 40
          return <label key={m.id} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border p-3 has-disabled:cursor-default has-disabled:opacity-60 ${marcado ? 'border-blue-600 bg-blue-50' : 'border-slate-200'}`}>
            <input type="checkbox" className="size-5 shrink-0 accent-blue-700" checked={marcado} disabled={ocupado || cambio || (!marcado && limite)}
              onChange={() => elegir(marcado ? items.filter(i => i.id !== m.id) : [...items, referencia(m)])}/>
            <span className="min-w-0 flex-1 break-words">
              <strong className="block text-[#0B1D4F]">{marcado && (orden+1)+'. '}{m.nombre}</strong>
              <span className="text-xs tabular-nums">{m.contacto} · #{m.id.slice(0,8)}</span>
            </span>
            <span className="text-xs font-semibold">{copias(m.cantidad)}</span>
          </label>
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-slate-200 pt-2">
        {cambio ? <p role="alert" className="text-amber-900">Cambió un pedido. Limpia la selección y vuelve a elegir.</p>
          : <strong role="status" className="text-[#0B1D4F]">{items.length} de 8 pedidos · {copias(total)} · {hojas === 1 ? '1 hoja' : hojas+' hojas'}</strong>}
        <Button type="button" variant="ghost" className="min-h-11 text-slate-700" disabled={ocupado || !items.length}
          onClick={() => elegir([])}>Limpiar selección</Button>
      </div>
      <p className="text-[13px]">{paraImprimir}</p>
      <Button type="button" className="min-h-11 w-full" disabled={ocupado || !items.length || cambio}
        onClick={() => descargar(null, items)}>
        <Download size={16}/>{ocupado ? 'Preparando PDF…' : 'Descargar PDF del lote'}
      </Button>
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  </Modal>
}

export function LoteMemopets({ memopets, actualizar }) {
  const [abierto, setAbierto] = useState(false)
  const aprobados = memopets.filter(m => m.estado === 'APROBADO' && m.version)
  return <>
    <Button type="button" className="min-h-11" disabled={!aprobados.length} onClick={() => setAbierto(true)}>
      <Printer size={16}/> {aprobados.length ? 'Imprimir lote' : 'Sin pedidos aprobados'}
    </Button>
    {abierto && <SeleccionLote aprobados={aprobados} actualizar={actualizar} cerrar={() => setAbierto(false)}/>}
  </>
}

function useOriginal(ruta) {
  const [foto, setFoto] = useState(null)
  useEffect(() => {
    if (!ruta) return
    const ctrl = new AbortController()
    let url
    orbitApiBlob(ruta, {signal:ctrl.signal}).then(async blob => {
      if (ctrl.signal.aborted) return
      if (blob.type !== 'image/jpeg') throw Error('La foto recibida no es válida.')
      const img = new Image()
      url = img.src = URL.createObjectURL(blob)
      await img.decode()
      if (!ctrl.signal.aborted) setFoto({ruta,url})
    }).catch(e => {
      if (!ctrl.signal.aborted) setFoto({ruta,error:e.message})
    })
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  }, [ruta])
  return foto?.ruta === ruta ? foto : null
}

// El centro de la imagen se expresa en porcentajes del corazón, no del papel.
const fondo = { x:(ANCHO-FOTO_ANCHO)/2, y:(ALTO-FOTO_ALTO)/2, width:FOTO_ANCHO, height:FOTO_ALTO }
const limitar = (n, min, max) => Math.min(max, Math.max(min, n))
function limites(encuadre) {
  const { ancho, alto } = colocarFoto(encuadre)
  // El centro del marco siempre queda cubierto por la foto nítida.
  const lado = relacion => Math.min(350, Math.floor(49 * relacion))
  const dx = lado(ancho / ANCHO), dy = lado(alto / ALTO)
  return { x:[50-dx, 50+dx], y:[50-dy, 50+dy], zoom:[.1, 3] }
}

function Marco({ original, nombre, encuadre, mover, guia }) {
  const uid = useId().replaceAll(':','')
  const arrastre = useRef(null)
  const { x, y, ancho, alto } = colocarFoto(encuadre)

  function iniciar(e) {
    if (!mover || !e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const escala = e.currentTarget.getBoundingClientRect().width / FOTO_ANCHO
    arrastre.current = { x:e.clientX, y:e.clientY, inicio:encuadre, escala }
  }
  function arrastrar(e) {
    const p = arrastre.current
    if (!p || !mover || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    mover({
      ...p.inicio,
      x:p.inicio.x + (e.clientX-p.x) * 100 / (p.escala*ANCHO),
      y:p.inicio.y + (e.clientY-p.y) * 100 / (p.escala*ALTO),
    })
  }

  return <svg role="img" aria-label={guia ? 'Guía de corte de '+nombre : nombre+' dentro del corazón'}
    viewBox={[fondo.x, fondo.y, FOTO_ANCHO, FOTO_ALTO].join(' ')}
    onPointerDown={iniciar} onPointerMove={arrastrar} onLostPointerCapture={() => { arrastre.current = null }}
    className={`mx-auto block w-full max-w-[490px] select-none overflow-hidden drop-shadow-md ${mover ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}>
    <defs>
      <clipPath id={uid+'-corazon'}><path d={CORAZON}/></clipPath>
      <filter id={uid+'-fondo'} filterUnits="userSpaceOnUse" {...fondo} colorInterpolationFilters="sRGB">
        <feGaussianBlur stdDeviation="1.5" edgeMode="duplicate"/>
      </filter>
    </defs>
    <g clipPath={guia ? undefined : 'url(#'+uid+'-corazon)'} pointerEvents="none">
      <image href={original} {...fondo} preserveAspectRatio="xMidYMid slice" filter={'url(#'+uid+'-fondo)'}/>
      <image href={original} x={x} y={y} width={ancho} height={alto} preserveAspectRatio="none"/>
    </g>
    {guia && <>
      <path d={CORAZON} fill="none" stroke="white" strokeWidth=".26"/>
      <path d={CORAZON} fill="none" stroke="black" strokeWidth=".11"/>
    </>}
  </svg>
}

function Controles({ encuadre, manual, cambiar, guardar, cancelar, ocupado, cambios }) {
  const rangos = limites(encuadre)
  function ajustar(clave, valor) {
    if (clave !== 'zoom') return manual({ ...encuadre, [clave]:valor })
    // Al ampliar, el punto del retrato que se veía en el centro queda en su sitio.
    const escala = valor / encuadre.zoom
    manual({ ...encuadre, zoom:valor, x:50+(encuadre.x-50)*escala, y:50+(encuadre.y-50)*escala })
  }
  return <fieldset disabled={ocupado} className="min-w-0 space-y-2 text-sm">
    <legend className="mb-2 font-bold text-[#0B1D4F]">Ajustar foto</legend>
    {['zoom','x','y'].map((k,i) => {
      const [min,max] = rangos[k]
      const titulo = ['Ampliación','Posición horizontal','Posición vertical'][i]
      const valor = Math.round(encuadre[k] * (i ? 1 : 100))+' %'
      return <label key={k} className="block font-medium text-slate-700">
        <span className="flex justify-between">{titulo}<span className="tabular-nums">{valor}</span></span>
        <input type="range" aria-label={titulo} aria-valuetext={valor} className="h-11 w-full cursor-pointer accent-[#174daa]"
          min={min} max={max} step={i ? 1 : .01} value={encuadre[k]} onChange={e => ajustar(k,Number(e.target.value))}/>
      </label>
    })}
    <div className="flex flex-wrap gap-1.5">
      <Button type="button" variant="secondary" className="min-h-11 px-3 aria-pressed:border-blue-700 aria-pressed:bg-blue-50" aria-pressed={encuadre.modo === 'completa'}
        onClick={() => cambiar({...completaMemopet(encuadre.aspecto),modo:'completa'})}>Foto completa</Button>
      <Button type="button" variant="ghost" className="min-h-11 px-3 text-slate-700" disabled={!cambios} onClick={() => cambiar(null)}>
        <RotateCcw size={14}/> Restablecer
      </Button>
    </div>
    <p className="text-[13px] leading-5 text-slate-600">El espacio libre se rellena con la misma foto desenfocada. <strong>El informe de calidad se actualiza al generar la nueva prueba.</strong></p>
    <div className="flex flex-wrap gap-2 pt-1">
      <Button type="button" className="min-h-11 grow" disabled={!cambios} onClick={() => guardar(encuadre)}>Generar nueva prueba</Button>
      <Button type="button" variant="secondary" className="min-h-11 grow" onClick={cancelar}>Cancelar</Button>
    </div>
    <Button type="button" variant="ghost" className="min-h-11 w-full text-blue-800" onClick={() => guardar({modo:'auto'})}>
      <RefreshCw size={14}/> Regenerar automáticamente
    </Button>
  </fieldset>
}

function Resultados({ controles }) {
  return <ul className="space-y-2 pt-2 text-[13px] leading-5">
    {controles.map(a => (
      <li key={a.clave} className="break-words">
        <strong>{AGENTES.find(g => g.clave === a.clave)?.nombre}{!a.activo && ' · apagado'}</strong>
        <p>{a.texto}</p>
        {a.indicacion && <p className="mt-1 font-semibold">{a.indicacion}</p>}
      </li>
    ))}
  </ul>
}

function ControlCalidad({ informe = [] }) {
  if (!informe.length) return null
  const avisos = informe.filter(a => a.revisar)
  const restantes = informe.filter(a => !a.revisar)
  const total = avisos.length
  const titulo = <><strong>Control de calidad</strong> · {total ? total === 1 ? '1 aviso' : total+' avisos' : 'Sin avisos'}</>
  if (!total) return <details className="rounded-xl bg-emerald-50 px-3 text-emerald-950">
    <summary className="min-h-11 cursor-pointer py-3">{titulo}</summary>
    <div className="border-t border-emerald-200 pb-3"><Resultados controles={restantes}/></div>
  </details>
  return <section aria-label="Control de calidad" className="overflow-hidden rounded-xl border border-amber-200">
    <div className="bg-amber-50 p-3 text-amber-950">
      <h3>{titulo}</h3>
      <Resultados controles={avisos}/>
    </div>
    {restantes.length > 0 && <details className="px-3 text-slate-700">
      <summary className="min-h-11 cursor-pointer py-3 text-[13px] font-semibold">Controles sin avisos ({restantes.length})</summary>
      <div className="border-t border-slate-200 pb-3"><Resultados controles={restantes}/></div>
    </details>}
  </section>
}

function Prueba({ memopet, original, accion, ocupado, actualizar }) {
  const { nombre, contacto, estado, encuadre, cantidad } = memopet
  const [guia, setGuia] = useState(false)
  const [editar, setEditar] = useState(false)
  const [borrador, setBorrador] = useState(null)
  const editando = editar && estado === 'REVISION'
  const actual = (editando && borrador) || {...encuadre,modo:memopet.ajustes?.modo}

  function manual(m) {
    const zoom = limitar(m.zoom, .1, 3)
    const rango = limites({...m,zoom})
    setBorrador({ aspecto:encuadre.aspecto, modo:'manual', zoom,
      x:limitar(m.x,...rango.x), y:limitar(m.y,...rango.y) })
  }
  function generar({modo, x, y, zoom}) {
    const ajustes = modo === 'manual' ? {modo,x,y,zoom} : {modo,x:50,y:50,zoom:1}
    accion('generar', ajustes)
  }

  return <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.45fr)_minmax(282px,1fr)]">
    <section className="min-w-0 space-y-3">
      <div className="toggle-tabs" role="group" aria-label="Vista del Memopet">
        {['En el marco','Guía de corte'].map((t,i) => <button type="button" key={t} aria-pressed={guia === !!i}
          onClick={() => setGuia(!!i)} className={`toggle-tab min-h-11 text-slate-700 ${guia === !!i ? 'active' : ''}`}>{t}</button>)}
      </div>
      <div className="rounded-2xl bg-[#f1f4f9] p-3 text-center sm:p-5">
        {guia && <p className="mx-auto max-w-[490px] break-words bg-white px-1 py-1.5 text-[13px] font-medium text-slate-950">{nombre} {contacto}</p>}
        <Marco original={original} nombre={nombre} guia={guia} encuadre={actual}
          mover={editando && !ocupado ? manual : null}/>
        <p className="mt-3 flex items-center justify-center gap-2 text-xs leading-5 text-[#17365c]">
          {editando ? <><Move size={15} className="shrink-0"/>Arrastra la foto para ajustar el encuadre.</>
            : guia ? 'El nombre y el teléfono quedan fuera del corte.'
            : 'Abertura del corazón · '+[ANCHO,ALTO].map(n => n.toFixed(2).replace('.',',')).join(' × ')+' mm'}
        </p>
      </div>
    </section>
    {editando ? <Controles encuadre={actual} manual={manual} cambiar={setBorrador} guardar={generar} ocupado={ocupado} cambios={!!borrador}
      cancelar={() => { setBorrador(null); setEditar(false) }}/> :
      <div className="min-w-0 space-y-3 text-sm">
        <figure>
          <figcaption className="mb-2 font-bold text-[#17365c]">Foto de la familia</figcaption>
          <img src={original} alt={'Foto original de '+nombre} className="h-44 w-full rounded-xl bg-slate-100 object-contain md:h-52"/>
        </figure>
        <p className="break-words text-base text-[#0B1D4F]"><strong>{nombre}</strong> · {contacto}</p>
        <ControlCalidad informe={memopet.informe}/>
        {estado === 'APROBADO' ? <Descargar memopet={memopet} actualizar={actualizar}/> : <>
          <p className="leading-5 text-slate-700">{copias(cantidad)} · Verifica el nombre, el contacto y el encuadre de las orejas y el hocico.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={ocupado} className="min-h-11 grow" onClick={() => setEditar(true)}>
              <SlidersHorizontal size={16}/> Ajustar foto
            </Button>
            <Button type="button" disabled={ocupado} className="min-h-11 grow" onClick={() => accion('aprobar')}>
              <CheckCircle2 size={16}/> Aprobar para imprimir
            </Button>
          </div>
        </>}
      </div>}
  </div>
}

export function RevisarMemopet({ memopet, actualizar, cerrar }) {
  const { id, version, estado, informe = [], motivo, nombre } = memopet
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const hayPrueba = ['APROBADO','REVISION'].includes(estado)
  const original = useOriginal(hayPrueba ? archivo(memopet,'original') : null)
  async function accion(tipo, ajustes) {
    setError('')
    setOcupado(true)
    try {
      await orbitApi(base+id+'/'+tipo, {method:'POST',body:{version,ajustes}})
      await actualizar()
    } catch (e) {
      setError(e.message)
      if (e.status === 409) await actualizar()
    } finally { setOcupado(false) }
  }
  return <Modal open title={<span className="[overflow-wrap:anywhere]">Memopet de {nombre || 'la mascota'} · {TITULOS_MEMOPET[estado]}</span>} onClose={cerrar} maxWidth="max-w-5xl">
    <div className="space-y-4 text-sm">
      {motivo && <p className="font-semibold text-amber-900">{motivo}</p>}
      {estado === 'PENDIENTE' && <>
        <p>Orbit preparará la prueba en el turno de 10 p. m. a 6 a. m. de Bogotá. También puedes adelantar este pedido.</p>
        <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => accion('generar')}>Generar ahora</Button>
      </>}
      {estado === 'EN_COLA' && <p role="status">Orbit generará la prueba en cuanto termine el trabajo en curso.</p>}
      {estado === 'GENERANDO' && <p role="status">Preparando el encuadre y el PDF…</p>}
      {hayPrueba && !original && <p role="status">Cargando la foto…</p>}
      {original?.error && <>
        <p role="alert" className="text-red-700">{original.error}</p>
        <ControlCalidad informe={informe}/>
      </>}
      {hayPrueba && original?.url && <Prueba memopet={memopet} original={original.url} accion={accion} ocupado={ocupado} actualizar={actualizar}/>}
      {ocupado && <p role="status">Guardando…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {(['ERROR','BLOQUEADO','PAUSADO'].includes(estado) || (estado === 'REVISION' && original?.error)) &&
        <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => accion('generar')}>
          <RefreshCw size={14}/>{version ? 'Volver a generar' : 'Generar PDF'}
        </Button>}
      {estado === 'APROBADO' && original?.error && <Descargar memopet={memopet} actualizar={actualizar}/>}
    </div>
  </Modal>
}
