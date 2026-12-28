import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, Download, Move, Printer, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { AGENTES } from '@/lib/studio'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import {
  ANCHO, ALTO, CORAZON, FOTO_ANCHO, FOTO_ALTO, colocarFoto,
  limitarEncuadre, limitesEncuadre, ZOOM_MIN, ZOOM_MAX,
} from '../../../orbit-backend/src/memopet-geometria.js'
import HojaMemopets from './HojaMemopets'
import { tituloPrueba } from './estadoPrueba.js'

const base = '/studio/memopets/'
const copias = n => n === 1 ? '1 copia' : n + ' copias'
const paraImprimir = 'Imprime en A4 al 100 %, sin ajustar a la página. Recorta por la línea del corazón.'
const archivo = (m, tipo) => base + m.id + '/' + tipo + '?version=' + encodeURIComponent(m.version)
const fotoCorregida = encuadre => !!(encuadre?.iluminacion || encuadre?.nitidez)

function rutasPrueba(m) {
  if (!['APROBADO','REVISION'].includes(m.estado)) return {}
  return { original:archivo(m,'original'), corregida:fotoCorregida(m.encuadre) ? archivo(m,'prueba') : null }
}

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
        <span role="status">{error || dato?.motivo || (dato ? 'Orbit Studio · '+tituloPrueba('memopet', dato.estado) : 'Consultando el Memopet…')}</span>
        <Button type="button" variant="secondary" className="min-h-11" onClick={actualizar}>Actualizar</Button>
      </div>}
  </div>
}

function SeleccionLote({ aprobados, actualizar, cerrar, cargando, fallo }) {
  const descarga = useDescarga(actualizar)
  return <HojaMemopets {...{aprobados,actualizar,cerrar,cargando,fallo,descarga}}/>
}

export function LoteMemopets({ memopets, actualizar }) {
  const [abierto, setAbierto] = useState(false)
  const aprobados = memopets.filter(m => m.estado === 'APROBADO' && m.version)
  return <>
    <Button type="button" className="min-h-11" disabled={!aprobados.length} onClick={() => setAbierto(true)}>
      <Printer size={16}/> {aprobados.length ? 'Armar hojas A4 ('+aprobados.length+')' : 'Sin pedidos aprobados'}
    </Button>
    {abierto && <SeleccionLote aprobados={aprobados} actualizar={actualizar} cerrar={() => setAbierto(false)}/>}
  </>
}

export function HojasMemopetsProduccion() {
  const [abierto, setAbierto] = useState(false)
  const [intento, setIntento] = useState(0)
  const [lista, setLista] = useState({})
  useEffect(() => {
    if (!abierto) return
    const ctrl = new AbortController()
    setLista({cargando:true})
    orbitApi(base+'imprimibles', {signal:ctrl.signal})
      .then(aprobados => { if (!ctrl.signal.aborted) setLista({aprobados}) })
      .catch(e => { if (!ctrl.signal.aborted) setLista({fallo:e.message}) })
    return () => ctrl.abort()
  }, [abierto, intento])
  return <>
    <Button type="button" variant="secondary" className="min-h-11" onClick={() => { setLista({cargando:true}); setAbierto(true) }}>
      <Printer size={16}/> Armar hojas de Memopets
    </Button>
    {abierto && <SeleccionLote {...lista} actualizar={() => setIntento(i=>i+1)}
      cerrar={() => { setAbierto(false); setLista({}) }}/>}
  </>
}

export function useOriginal(ruta) {
  const [foto, setFoto] = useState(null)
  const [intento, setIntento] = useState(0)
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
      if (!ctrl.signal.aborted) setFoto({ruta,error:e?.message || 'No se pudo cargar la foto.'})
    })
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  }, [ruta, intento])
  if (!ruta || foto?.ruta !== ruta) return null
  return foto.error ? { ...foto, reintentar:() => { setFoto(null); setIntento(i => i+1) } } : foto
}

// Las dos vistas usan la misma foto y las coordenadas del PDF en milímetros.
const areaFoto = [(ANCHO-FOTO_ANCHO)/2, (ALTO-FOTO_ALTO)/2, FOTO_ANCHO, FOTO_ALTO].join(' ')
const desplazable = ([min,max]) => max-min > 1e-6

export function Marco({ original, nombre, encuadre, mover, guia }) {
  const uid = useId().replaceAll(':','')
  const arrastre = useRef(null)
  const posicion = limitarEncuadre(encuadre)
  const { x, y, ancho, alto } = colocarFoto(posicion)

  function iniciar(e) {
    if (!mover || !e.isPrimary || e.button !== 0) return
    const escala = e.currentTarget.getBoundingClientRect().width / FOTO_ANCHO
    if (!escala) return
    e.currentTarget.setPointerCapture(e.pointerId)
    arrastre.current = { x:e.clientX, y:e.clientY, posicion, escala }
  }
  function arrastrar(e) {
    const p = arrastre.current
    if (!p || !mover || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    // Partir siempre de la última posición permitida para poder volver desde
    // un borde de inmediato aunque el puntero se haya salido de la imagen.
    const siguiente = limitarEncuadre({
      ...p.posicion,
      x:p.posicion.x + (e.clientX-p.x) * 100 / (p.escala*ANCHO),
      y:p.posicion.y + (e.clientY-p.y) * 100 / (p.escala*ALTO),
    })
    arrastre.current = { x:e.clientX, y:e.clientY, posicion:siguiente, escala:p.escala }
    if (p.posicion.x !== siguiente.x || p.posicion.y !== siguiente.y) mover(siguiente)
  }

  return <svg role="img" aria-label={guia ? 'Guía de corte de '+nombre : nombre+' dentro del corazón'}
    viewBox={areaFoto}
    onPointerDown={iniciar} onPointerMove={arrastrar} onLostPointerCapture={() => { arrastre.current = null }}
    className={`mx-auto block w-full max-w-[490px] select-none overflow-hidden ${mover ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}>
    <defs>
      <clipPath id={uid+'-corazon'}><path d={CORAZON}/></clipPath>
    </defs>
    <image href={original} x={x} y={y} width={ancho} height={alto} preserveAspectRatio="xMidYMid slice"
      clipPath={guia ? undefined : 'url(#'+uid+'-corazon)'} pointerEvents="none"/>
    {guia && <>
      <path d={CORAZON} fill="none" stroke="white" strokeWidth=".26"/>
      <path d={CORAZON} fill="none" stroke="black" strokeWidth=".11"/>
    </>}
  </svg>
}

function Controles({ encuadre, rangos, manual, cambiar, guardar, cancelar, ocupado, cambios }) {
  function ajustar(clave, valor) {
    if (clave !== 'zoom') {
      const [min,max] = rangos[clave]
      return manual({ ...encuadre, [clave]:min + (max-min)*valor/100 })
    }
    // Al ampliar, el punto del retrato que se veía en el centro queda en su sitio.
    const escala = valor / encuadre.zoom
    manual({ ...encuadre, zoom:valor, x:50+(encuadre.x-50)*escala, y:50+(encuadre.y-50)*escala })
  }
  return <fieldset disabled={ocupado} className="min-w-0 space-y-2 text-sm">
    <legend className="mb-2 font-bold text-[#0B1D4F]">Ajustar foto</legend>
    {['zoom','x','y'].map((k,i) => {
      const zoom = k === 'zoom'
      const [min,max] = zoom ? [ZOOM_MIN, ZOOM_MAX] : rangos[k]
      const fijo = !zoom && !desplazable(rangos[k])
      // En los ejes, el 0 y el 100 son los extremos posibles para esta ampliación.
      const posicion = zoom ? encuadre.zoom : fijo ? 50 : 100*(encuadre[k]-min)/(max-min)
      const titulo = ['Ampliación','Posición horizontal','Posición vertical'][i]
      const valor = fijo ? 'Centrada' : Math.round(posicion * (zoom ? 100 : 1))+' %'
      return <label key={k} className="block font-medium text-slate-700">
        <span className="flex justify-between">{titulo}<span className="tabular-nums">{valor}</span></span>
        <input type="range" aria-label={titulo} aria-valuetext={valor} disabled={fijo}
          className="h-11 w-full cursor-pointer accent-[#174daa] disabled:cursor-default disabled:opacity-50"
          min={zoom ? min : 0} max={zoom ? max : 100} step={zoom ? .01 : .1}
          value={posicion} onChange={e => ajustar(k,Number(e.target.value))}/>
      </label>
    })}
    <div className="flex flex-wrap gap-1.5">
      <Button type="button" variant="ghost" className="min-h-11 px-3 text-slate-700" disabled={!cambios} onClick={() => cambiar(null)}>
        <RotateCcw size={14}/> Restablecer
      </Button>
    </div>
    <p className="text-[13px] leading-5 text-slate-600">Amplía para acercarte o mover la foto. <strong>El informe de calidad se actualiza al generar la nueva prueba.</strong></p>
    <div className="flex flex-wrap gap-2 pt-1">
      <Button type="button" className="min-h-11 grow" disabled={!cambios} onClick={() => guardar(encuadre)}>Generar nueva prueba</Button>
      <Button type="button" variant="secondary" className="min-h-11 grow" onClick={cancelar}>Cancelar</Button>
    </div>
    <div role="group" aria-label="Volver a encuadrar" className="space-y-1.5 border-t border-slate-200 pt-3">
      <p className="font-semibold text-slate-700">O vuelve a encuadrar desde el original</p>
      {[['auto','Mascota entera (automático)'],['completa','Foto completa, sin recortes'],['rostro','Acercar a la cara']].map(([modo,texto]) =>
        <Button key={modo} type="button" variant="ghost" className="min-h-11 w-full justify-start text-blue-800" onClick={() => guardar({modo})}>
          <RefreshCw size={14}/> {texto}
        </Button>)}
    </div>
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

function Prueba({ memopet, original, corregida, accion, ocupado, actualizar, soloLectura = false, puedeImprimir = !soloLectura }) {
  const { nombre, contacto, estado, encuadre, cantidad } = memopet
  // Si hay ajustes, la aprobación debe esperar al mismo JPEG que usa el PDF.
  const conAjustes = fotoCorregida(encuadre)
  const impresion = conAjustes ? corregida?.url : original
  const ajuste = encuadre.iluminacion && encuadre.nitidez ? 'Luz y nitidez ajustadas'
    : encuadre.nitidez ? 'Nitidez ajustada' : 'Luz ajustada'
  const { antes, despues } = encuadre.iluminacion || {}
  const detalleLuz = [antes, despues].every(v => Number.isFinite(v) && v >= 0 && v <= 100)
    && Math.round(antes) !== Math.round(despues)
  const { left, right, top, bottom, width, height } = encuadre.extension || {}
  const recorteOriginal = 'foto-familia-'+useId().replaceAll(':','')
  const [guia, setGuia] = useState(false)
  const [editar, setEditar] = useState(false)
  const [borrador, setBorrador] = useState(null)
  const editando = !soloLectura && editar && estado === 'REVISION' && !!impresion
  const actual = (editando && borrador) || limitarEncuadre(encuadre)
  const rangos = limitesEncuadre(actual)
  const horizontal = desplazable(rangos.x), vertical = desplazable(rangos.y)
  const instruccion = horizontal && vertical ? 'Arrastra la foto para acomodarla.'
    : horizontal ? 'Arrastra la foto a la izquierda o a la derecha.'
    : vertical ? 'Arrastra la foto hacia arriba o hacia abajo.'
    : 'Amplía la foto para poder desplazarla.'

  function manual(m) {
    setBorrador({ ...limitarEncuadre(m), modo:'manual' })
  }
  function generar({modo, x, y, zoom}) {
    const ajustes = modo === 'manual' ? {modo,x,y,zoom} : {modo,x:50,y:50,zoom:1}
    accion('generar', ajustes)
  }

  return <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.45fr)_minmax(282px,1fr)]">
    <section className="min-w-0 space-y-3">
      {!impresion && !corregida?.error && <p role="status" className="p-4 text-sm text-slate-700">Cargando la prueba de impresión…</p>}
      {corregida?.error && (
        <div className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950">
          <p role="alert">No se pudo cargar la prueba de impresión.</p>
          <Button type="button" variant="secondary" className="min-h-11" onClick={corregida.reintentar}>Reintentar carga</Button>
        </div>
      )}
      {impresion && <div className="toggle-tabs" role="group" aria-label="Vista del Memopet">
        {['En el marco','Guía de corte'].map((t,i) => <button type="button" key={t} aria-pressed={guia === !!i}
          onClick={() => setGuia(!!i)} className={`toggle-tab min-h-11 text-slate-700 ${guia === !!i ? 'active' : ''}`}>{t}</button>)}
      </div>}
      {impresion && <div className="rounded-2xl bg-[#f1f4f9] p-3 text-center sm:p-5">
        {guia && <p className="mx-auto max-w-[490px] break-words bg-white px-1 py-1.5 text-[13px] font-medium text-slate-950">{nombre} {contacto}</p>}
        <Marco original={impresion} nombre={nombre} guia={guia} encuadre={actual}
          mover={editando && !ocupado && (horizontal || vertical) ? manual : null}/>
        <p className="mt-3 flex items-center justify-center gap-2 text-xs leading-5 text-[#17365c]">
          {editando ? <><Move size={15} aria-hidden className="shrink-0"/>{instruccion}</>
            : guia ? 'El nombre y el teléfono quedan fuera del corte.'
            : 'Abertura del corazón · '+[ANCHO,ALTO].map(n => n.toFixed(2).replace('.',',')).join(' × ')+' mm'}
        </p>
        {conAjustes && <p className="mt-1 text-xs leading-5 text-slate-700">
          {ajuste} automáticamente para impresión.{detalleLuz && !editando && ` Brillo del ${Math.round(antes)} % al ${Math.round(despues)} %.`}
        </p>}
      </div>}
    </section>
    {editando ? <Controles encuadre={actual} rangos={rangos} manual={manual} cambiar={setBorrador} guardar={generar} ocupado={ocupado} cambios={!!borrador}
      cancelar={() => { setBorrador(null); setEditar(false) }}/> :
      <div className="min-w-0 space-y-3 text-sm">
        <figure>
          <figcaption className="mb-2 font-bold text-[#17365c]">Foto de la familia</figcaption>
          {encuadre.extension ? <>
            <svg role="img" aria-label={'Foto original de '+nombre} viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="xMidYMid meet" className="block h-44 w-full rounded-xl bg-slate-100 md:h-52">
              {/* El área de la vista puede ser más ancha o alta que la foto de la familia. */}
              <defs><clipPath id={recorteOriginal}><rect width={width} height={height}/></clipPath></defs>
              <image href={original} x={-left} y={-top} width={width+left+right} height={height+top+bottom}
                preserveAspectRatio="none" clipPath={'url(#'+recorteOriginal+')'}/>
            </svg>
            <p className="mt-2 text-xs leading-5 text-slate-600">{encuadre.extension.relleno ? 'En la prueba difuminamos los colores de la foto alrededor para no recortarla.'
              : 'En la prueba añadimos espacio en los bordes para proteger la cara.'}</p>
          </> : <img src={original} alt={'Foto original de '+nombre} className="h-44 w-full rounded-xl bg-slate-100 object-contain md:h-52"/>}
        </figure>
        <p className="break-words text-base text-[#0B1D4F]"><strong>{nombre}</strong>{contacto && ' · '+contacto}</p>
        <ControlCalidad informe={memopet.informe}/>
        {soloLectura && <p className="text-slate-700">{copias(cantidad)}</p>}
        {puedeImprimir && estado === 'APROBADO' && <Descargar memopet={memopet} actualizar={actualizar}/>}
        {!soloLectura && estado === 'REVISION' && impresion && <>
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

export function RevisarMemopet({ memopet, actualizar, cerrar, soloLectura = false, puedeImprimir = !soloLectura }) {
  const { id, version, estado, informe = [], motivo, nombre } = memopet
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const rutas = rutasPrueba(memopet)
  const original = useOriginal(rutas.original)
  const corregida = useOriginal(rutas.corregida)
  async function accion(tipo, ajustes) {
    if (soloLectura) return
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
  return <Modal open title={<span className="[overflow-wrap:anywhere]">Memopet de {nombre || 'la mascota'} · {tituloPrueba('memopet', estado, soloLectura)}</span>} onClose={cerrar} maxWidth="max-w-5xl">
    <div className="space-y-4 text-sm">
      {motivo && <p className="font-semibold text-amber-900">{motivo}</p>}
      {estado === 'PENDIENTE' && <>
        <p>Orbit preparará la prueba en el turno de 10 p. m. a 6 a. m. de Bogotá.{!soloLectura && ' También puedes adelantar este pedido.'}</p>
        {!soloLectura && <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => accion('generar')}>Generar ahora</Button>}
      </>}
      {estado === 'EN_COLA' && <p role="status">Orbit generará la prueba en cuanto termine el trabajo en curso.</p>}
      {estado === 'GENERANDO' && <p role="status">Preparando el encuadre y el PDF…</p>}
      {rutas.original && !original && <p role="status">Cargando la foto…</p>}
      {original?.error && <>
        <p role="alert" className="text-red-700">{original.error}</p>
        <ControlCalidad informe={informe}/>
      </>}
      {original?.url && <Prueba soloLectura={soloLectura} puedeImprimir={puedeImprimir} memopet={memopet} original={original.url} corregida={corregida} accion={accion} ocupado={ocupado} actualizar={actualizar}/>}
      {ocupado && <p role="status">Guardando…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {!soloLectura && (['ERROR','BLOQUEADO','PAUSADO'].includes(estado) || (estado === 'REVISION' && original?.error)) &&
        <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => accion('generar')}>
          <RefreshCw size={14}/>{version ? 'Volver a generar' : 'Generar PDF'}
        </Button>}
      {puedeImprimir && estado === 'APROBADO' && original?.error && <Descargar memopet={memopet} actualizar={actualizar}/>}
    </div>
  </Modal>
}
