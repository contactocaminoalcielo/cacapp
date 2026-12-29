// Studio › Cola. Lo que hay por diseñar HOY, leído de producción: recordatorios
// con foto, pendientes o en proceso. El estado físico sigue en Producción.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Camera, CameraOff, Eye, Loader2, RefreshCw, RotateCcw, Wand2 } from 'lucide-react'
import { piezaDeFila, PIEZAS, tieneFotos, cargarTrabajos, cargarPhotobookPrueba, generarPhotobook, FOTOS_PHOTOBOOK } from '@/lib/studio'
import { orbitApi } from '@/lib/orbitApi'
import MiniaturaDigital from '@/components/imagenes/MiniaturaDigital'
import { sondearVisible } from '@/lib/sondeos'
import { RevisarAltar } from './Altar'
import { RevisarMemopet, LoteMemopets } from './Memopet'
import { RevisarImpreso, LotePostales, esImpreso } from './Impresos'
import { tituloPrueba } from './estadoPrueba.js'
import { HojaPostales } from './HojaPostales'
import { HojaPines } from './HojaPines'
import { Modal } from '@/components/ui/dialog'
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

/** La celda «Diseño» de un photobook: generar → cómo va → comparar los diseños. */
function Diseno({ fila, trabajo, disponible, pidiendo, alGenerar, alVer, alAdelantar }) {
  const nFotos = fila.cantidad_fotos ?? fila.imagenes_cliente_urls?.length ?? 0
  if (!disponible) return <Etiqueta>Sin generar</Etiqueta>
  if (trabajo?.estado === 'EN_COLA') return trabajo.resultado?.urgente
    ? <Etiqueta tono="azul">En cola prioritaria</Etiqueta>
    : <div className="flex flex-wrap items-center justify-end gap-2">
        <Etiqueta tono="azul">En cola nocturna</Etiqueta>
        {alAdelantar && <Button size="sm" disabled={pidiendo} onClick={() => alAdelantar(trabajo.id)}>Generar ahora</Button>}
      </div>
  if (trabajo?.estado === 'GENERANDO')
    return (
      <span className="inline-flex items-center justify-end gap-1.5 text-[12px] font-semibold text-[#1A5CD8]" role="status">
        <Loader2 size={13} className="shrink-0 animate-spin" /> {trabajo.progreso || 'Generando'}
      </span>
    )
  if (trabajo?.estado === 'LISTO')
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {trabajo.elegida ? <Etiqueta tono="verde">Elegida la {trabajo.elegida}</Etiqueta> : <Etiqueta tono="oro">Por escoger</Etiqueta>}
        <Button size="sm" variant={trabajo.elegida ? 'secondary' : 'primary'} onClick={alVer}><Eye size={13} /> Ver versiones</Button>
        {alAdelantar && !trabajo.elegida && <Button size="sm" variant="secondary" onClick={() => alAdelantar()} disabled={pidiendo}>
          Regenerar ahora
        </Button>}
        {alGenerar && <button type="button" onClick={alGenerar} disabled={pidiendo} title="Volver a generar" aria-label="Volver a generar el photobook"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50">
          <RotateCcw size={13} />
        </button>}
      </div>
    )
  if (!alGenerar && trabajo?.estado === 'ERROR') return <Etiqueta tono="ambar">Error de generación</Etiqueta>
  if (nFotos < FOTOS_PHOTOBOOK)
    return <span className="text-[12px] text-gray-400">{nFotos} de {FOTOS_PHOTOBOOK} fotos · {FOTOS_PHOTOBOOK - nFotos === 1 ? 'Falta 1' : `Faltan ${FOTOS_PHOTOBOOK - nFotos}`}</span>
  if (!alGenerar) return <Etiqueta>Fotos completas</Etiqueta>
  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" onClick={alGenerar} disabled={pidiendo}>
        {pidiendo ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} {nFotos > FOTOS_PHOTOBOOK ? 'Seleccionar 29' : trabajo?.estado === 'ERROR' ? 'Reprogramar' : 'Programar 3 diseños'}
      </Button>
      {alAdelantar && nFotos===FOTOS_PHOTOBOOK && <Button size="sm" variant="secondary" disabled={pidiendo}
        onClick={() => alAdelantar()}>Generar ahora</Button>}
      {trabajo?.estado === 'ERROR' && <span className="max-w-[230px] text-right text-[11.5px] leading-snug text-red-600">{trabajo.error}</span>}
    </div>
  )
}

function Seleccion({ fila, onClose, alGenerar }) {
  const urls = fila.imagenes_cliente_urls
  const [elegidas, setElegidas] = useState(() => urls.slice(0, FOTOS_PHOTOBOOK).map((_, i) => i))
  const llena = elegidas.length === FOTOS_PHOTOBOOK
  return (
    <Modal open onClose={onClose} maxWidth="max-w-4xl" title="Fotos para el photobook">
      <p className="mb-3 text-sm text-gray-600">El pedido trae {urls.length} fotos. Marca las 29 que deben aparecer en los tres diseños.</p>
      <div className="grid max-h-[52vh] grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-5 lg:grid-cols-6">
        {urls.map((url, i) => {
          const activa = elegidas.includes(i)
          return (
            <button key={i} type="button" aria-label={'Foto ' + (i + 1)} aria-pressed={activa}
              disabled={llena && !activa}
              onClick={() => setElegidas(activa ? elegidas.filter(j => j !== i) : [...elegidas, i])}
              className={'relative cursor-pointer overflow-hidden rounded-lg border-2 bg-gray-50 disabled:cursor-default ' +
                (activa ? 'border-blue-600' : 'border-transparent opacity-60')}>
              <MiniaturaDigital foto={url} lado={320} ajuste="contain" originalSiFalla alt="" className="aspect-square w-full object-contain" />
              <span className={'absolute bottom-1 left-1 rounded px-1.5 text-xs text-white ' + (activa ? 'bg-blue-700' : 'bg-slate-800')}>
                {activa && '✓ '}{i + 1}
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="text-sm">{elegidas.length} de 29 marcadas</span>
        <Button variant="secondary" onClick={() => setElegidas([])}>Desmarcar todas</Button>
        <Button disabled={!llena} onClick={() => alGenerar([...elegidas].sort((a, b) => a - b))}>Programar 3 diseños</Button>
        <Button variant="secondary" disabled={!llena} onClick={() => alGenerar([...elegidas].sort((a,b) => a-b),true)}>Generar ahora</Button>
      </div>
    </Modal>
  )
}

function IndicadoresAltar({altares}) {
  const [m,setM] = useState()
  useEffect(()=>{
    let activo=true, leyendo=false
    async function cargar() {
      if (leyendo) return
      leyendo=true
      try {
        const resultado=await orbitApi('/studio/altares/metricas')
        if (activo) setM(resultado)
      } catch { if (activo) setM(null) } finally { leyendo=false }
    }
    const detener = sondearVisible(30000, cargar)
    return ()=>{activo=false;detener()}
  },[])
  const filas=Object.values(altares)
  const enRevision=filas.filter(a=>a.estado==='REVISION')
  const avisos=enRevision.filter(a=>a.informe?.some(i=>i.revisar)).length
  const pendientes=filas.filter(a=>['PENDIENTE','GENERANDO','EN_COLA'].includes(a.estado)).length
  const bloqueos=filas.filter(a=>['BLOQUEADO','ERROR'].includes(a.estado)).length
  const pulso=m?.pulso
  const estado = !m?'Consultando':pulso?.activo?'Activo':'Sin señal'
  return <section aria-label="Seguimiento de altares" className="studio-card p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-serif text-xl text-[#0B1D4F]">Taller de altares</h3>
      <span className={`rounded-full px-3 py-1 text-xs font-bold ${pulso?.activo?'bg-emerald-50 text-emerald-800':'bg-amber-50 text-amber-900'}`}>
        Generador · {m===null?'Sin conexión':estado}
      </span>
    </div>
    <dl className="grid grid-cols-2 gap-x-3 gap-y-4 py-4 md:grid-cols-4">
      {[[enRevision.length,'Por revisar',avisos+' con avisos'],[pendientes,'En la cola',bloqueos+' con bloqueo o error'],
        [m?.generados ?? '—','PDF en 24 h',(m?.errores ?? '—')+' intentos fallidos'],
        [m?.segundos==null?'—':m.segundos+' s','Tiempo medio','Por PDF en 24 h']].map(([v,t,d])=>
        <div key={t}><dt className="text-[13px] font-semibold text-slate-700">{t}</dt>
          <dd className="text-2xl font-bold tabular-nums text-[#0B1D4F]">{v}</dd><dd className="text-xs text-slate-600">{d}</dd></div>)}
    </dl>
    <div className="flex flex-wrap gap-x-5 gap-y-2 border-t border-gray-100 pt-3 text-xs text-slate-600">
      <span>CPU del generador <b>{pulso?.activo && pulso.cpu!=null?pulso.cpu+' % de 1 núcleo':'—'}</b></span>
      <span>Memoria <b>{pulso?.activo && pulso.memoria!=null?pulso.memoria+' MiB de 1536':'—'}</b></span>
      <span>Historial y archivos <b>{m?.bytes!=null?(m.bytes/1048576).toFixed(1)+' MiB':'—'}</b></span>
      <span>Actualización cada 30 s</span>
    </div>
  </section>
}

// Una lectura por tipo visible al refrescar la cola de Studio (cada 30 s).
// Solo se acelera el sondeo del taller cuya prueba está abierta.
function usePruebas(ruta, visible, abierta, cargando) {
  const [porId, setPorId] = useState({})
  const [error, setError] = useState('')
  const secuencia = useRef(0)
  const actualizar = useCallback(async () => {
    const turno = ++secuencia.current
    try {
      const datos = await orbitApi(ruta)
      if (turno !== secuencia.current) return
      setPorId(Object.fromEntries(datos.map(a => [a.id, a])))
      setError('')
    } catch (e) {
      if (turno === secuencia.current) { setError(e.message); setPorId({}) }
    }
  }, [ruta])
  useEffect(() => {
    if (!visible) { setPorId({}); setError(''); return }
    if (!cargando && !document.hidden) actualizar()
    return () => { secuencia.current++ }
  }, [visible, cargando, actualizar])
  useEffect(() => {
    if (!visible || !abierta || cargando) return
    return sondearVisible(5000, actualizar, { inmediato: false })
  }, [visible, abierta, cargando, actualizar])
  return { porId, error, actualizar }
}

function BotonPrueba({ pieza, dato, abrir, soloLectura }) {
  return (
    <button type="button" onClick={abrir} disabled={!dato || dato.estado === 'SIN_FOTO'}
      className="min-h-11 cursor-pointer rounded-lg bg-blue-50 px-3 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:cursor-default disabled:bg-gray-100 disabled:text-gray-600">
      {dato?.estado === 'SIN_FOTO' && esImpreso(pieza) && pieza!=='pin'
        ? `${dato.recibidas} de ${dato.esperadas} fotos` : tituloPrueba(pieza, dato?.estado, soloLectura, dato?.urgente)}
    </button>
  )
}

const Arte = lazy(() => import('@/components/produccion/ArtePersonalizado'))
const disponibles = PIEZAS.filter(p => p.etapa === 'disponible' || p.etapa === 'arte').map(p => p.clave)

export default function Cola({ cola, inicial, pedido = null, abrirImpreso = false, abrirHoja = false, pruebaId: pruebaFijada, cargando, error, recargar, onFiltrar, soloLectura = false, puedeImprimir = !soloLectura }) {
  const pruebaId = soloLectura ? null : pruebaFijada
  const permisos = { soloLectura, puedeImprimir }
  const filtro = inicial === 'otra' || PIEZAS.some(p => p.clave === inicial) ? inicial : 'todas'
  // Clara enlaza una línea de la cola actual. Nunca buscar por nombre de mascota
  // ni usar el identificador del enlace para cargar un photobook terminado.
  const individual = pedido !== null
  const actual = individual && !error && disponibles.includes(filtro)
    ? cola.find(f => f.id === pedido.toLowerCase() && piezaDeFila(f) === filtro) : null
  const visible = pieza => individual ? !!actual && filtro === pieza
    : filtro === pieza || (filtro === 'todas' && cola.some(f => piezaDeFila(f) === pieza))
  const mostrarLibros = individual ? visible('photobook') : filtro === 'todas' || filtro === 'photobook'
  const [prueba, setPrueba] = useState(null)
  const [errorPrueba, setErrorPrueba] = useState(false)
  useEffect(() => {
    if (individual || !mostrarLibros || !pruebaId || cargando) return
    let vigente = true
    cargarPhotobookPrueba(pruebaId).then(f => {
      if (vigente) { setPrueba(f); setErrorPrueba(false) }
    }).catch(() => {
      if (vigente) { setPrueba(null); setErrorPrueba(true) }
    })
    return () => { vigente = false }
  }, [individual, mostrarLibros, pruebaId, cargando])

  // Un enlace de Producción abre la vista sin enviar ninguna orden de generación.
  // La fila debe seguir en la cola y coincidir con la pieza del enlace.
  const directa = individual && abrirImpreso && (esImpreso(filtro) || filtro==='altar' || filtro==='memopet')
  const [revision, setRevision] = useState(() => directa ? {id:pedido.toLowerCase(),pieza:filtro} : null)
  const id = individual && !actual ? null : revision?.id
  const altares = usePruebas('/studio/altares', visible('altar'), revision?.pieza === 'altar', cargando)
  const memopets = usePruebas('/studio/memopets', visible('memopet'), revision?.pieza === 'memopet', cargando)
  const impresos = usePruebas('/studio/impresos', visible('postales') || visible('afiche') || visible('pin'), !!id && esImpreso(revision?.pieza), cargando)
  const talleres = { altar: altares, memopet: memopets, postales: impresos, afiche: impresos, pin: impresos }
  const aprobadas = Object.values(impresos.porId).filter(p=>p.pieza==='postales' && p.estado==='APROBADO')

  const [trabajos, setTrabajos] = useState({ disponible: false, porItem: {} })
  const [pidiendo, setPidiendo] = useState('')
  const [aviso, setAviso] = useState('')
  const [seleccion, setSeleccion] = useState(null)
  const [viendo, setViendo] = useState(null)      // { trabajo, mascota }

  const leerTrabajos = useCallback(async () => {
    try { setTrabajos(await cargarTrabajos()) }
    catch (e) { setAviso('No se pudo leer el estado de los diseños: ' + e.message) }
  }, [])
  useEffect(() => {
    if (mostrarLibros) leerTrabajos()
  }, [mostrarLibros, leerTrabajos, cola])

  // Mientras haya algo generándose se vuelve a mirar cada 4 s; si no, nada.
  const hayVivos = mostrarLibros && Object.values(trabajos.porItem).some(t =>
    t.estado === 'GENERANDO' || (t.estado==='EN_COLA' && t.resultado?.urgente))
  useEffect(() => {
    if (!hayVivos) return
    return sondearVisible(4000, leerTrabajos, { inmediato: false })
  }, [hayVivos, leerTrabajos])

  const generar = async (fila, indices, urgente = false, trabajoId) => {
    if (soloLectura || pidiendo) return
    const cantidad = fila.imagenes_cliente_urls?.length || 0
    if (!trabajoId && !indices && cantidad > FOTOS_PHOTOBOOK) return setSeleccion(fila)
    if (cantidad < FOTOS_PHOTOBOOK) return setAviso('Completa las 29 fotos del pedido antes de volver a generar.')
    setSeleccion(null)
    setPidiendo(fila.id); setAviso('')
    try { await generarPhotobook(fila.id, indices, urgente, trabajoId) }
    catch (e) { setAviso(e.message) }
    await leerTrabajos()
    setPidiendo('')
  }

  const grupos = useMemo(() => {
    const cuenta = { todas: cola.length }
    for (const f of cola) { const k = piezaDeFila(f); cuenta[k] = (cuenta[k] || 0) + 1 }
    return [['todas', 'Todas'], ...PIEZAS.map(p => [p.clave, p.nombre]), ['otra', 'Otras']]
      .filter(([k]) => k === 'todas' || k === filtro || disponibles.includes(k) || cuenta[k])
      .map(([k, t]) => [k, t, cuenta[k] || 0])
  }, [cola, filtro])

  const filas = useMemo(() => {
    if (individual) return actual ? [actual] : []
    const lista = filtro === 'todas' ? cola : cola.filter(f => piezaDeFila(f) === filtro)
    // Primero lo que ya se puede diseñar (tiene fotos); dentro, lo que vence antes.
    return [...lista].sort((a, b) => {
      const fa = tieneFotos(a) ? 0 : 1, fb = tieneFotos(b) ? 0 : 1
      if (fa !== fb) return fa - fb
      return String(a.servicios?.fecha_limite_entrega || '9').localeCompare(String(b.servicios?.fecha_limite_entrega || '9'))
    })
  }, [cola, filtro, individual, actual])

  const listas = cola.filter(tieneFotos).length
  const mostrarPrueba = !individual && pruebaId && mostrarLibros && !cola.some(f => f.id === pruebaId)
  const trabajoPrueba = trabajos.porItem[pruebaId]
  const tarjetas = (individual || talleres[filtro]) && filas.length > 0
  const lote = useMemo(() => filtro === 'memopet'
    ? filas.map(f => memopets.porId[f.id]).filter(Boolean) : [], [filtro, filas, memopets.porId])

  function accion(fila) {
    const pieza = piezaDeFila(fila)
    if (talleres[pieza]) return <BotonPrueba soloLectura={soloLectura} pieza={pieza} dato={talleres[pieza].porId[fila.id]}
      abrir={() => setRevision({ pieza, id: fila.id })} />
    if (pieza === 'cojin' || pieza === 'portarretrato') return soloLectura
      ? <Etiqueta>Ver turno nocturno</Etiqueta>
      : <Suspense fallback="Cargando…"><Arte item={fila} /></Suspense>
    if (pieza !== 'photobook') return <Etiqueta>Próximamente</Etiqueta>
    return <Diseno fila={fila} trabajo={trabajos.porItem[fila.id]} disponible={trabajos.disponible}
      pidiendo={!!pidiendo} alGenerar={soloLectura ? null : () => generar(fila)}
      alAdelantar={soloLectura ? null : trabajoId => generar(fila,undefined,true,trabajoId)}
      alVer={() => setViendo({ trabajo: trabajos.porItem[fila.id], mascota: fila.servicios?.mascotas?.nombre || 'la mascota' })} />
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-[22px] leading-tight text-[#0B1D4F]">{directa ? 'Prueba de impresión' : individual ? 'Pedido del informe de Clara' : 'Por diseñar'}</h2>
          <p className="mt-1 max-w-xl text-[13px] text-gray-600">
            {directa && !soloLectura ? 'Revisa el encuadre y la luz antes de aprobar el PDF. La generación conserva las fotos originales.'
              : individual ? 'El estado actual puede haber cambiado desde el cierre del turno.'
              : soloLectura ? 'Consulta el estado de los pedidos, las pruebas de diseño y los avisos de los agentes.'
              : filtro === 'photobook' ? 'Programa los tres diseños para la noche o elige Generar ahora. Si el pedido ya está en cola, se conservan las 29 fotos elegidas.'
              : 'El turno automático va de 10 p. m. a 6 a. m. de Bogotá. Para una urgencia, abre el pedido y elige Generar ahora. El taller terminará la pieza en curso antes de empezar.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {individual && <Button type="button" variant="secondary" className="min-h-11" onClick={() => onFiltrar('todas')}>Ver toda la cola</Button>}
          <Button variant="secondary" className="min-h-11" onClick={recargar} disabled={cargando}>
            <RefreshCw size={14} className={cargando ? 'animate-spin' : ''} /> Actualizar
          </Button>
        </div>
      </div>

      {altares.error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Altares · {altares.error}</p>}
      {memopets.error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Memopets · {memopets.error}</p>}
      {impresos.error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Impresos · {impresos.error}</p>}
      {esImpreso(revision?.pieza) && impresos.porId[id]?.pieza===revision.pieza && impresos.porId[id].estado!=='SIN_FOTO' && <RevisarImpreso {...permisos}
        key={id+'-'+impresos.porId[id].version} pieza={impresos.porId[id]} fila={cola.find(f=>f.id===id)}
        actualizar={impresos.actualizar} cerrar={() => setRevision(null)} />}
      {revision?.pieza === 'memopet' && memopets.porId[id] && memopets.porId[id].estado!=='SIN_FOTO' && <RevisarMemopet {...permisos} key={id+'-'+memopets.porId[id].version}
        memopet={memopets.porId[id]} actualizar={memopets.actualizar} cerrar={() => setRevision(null)} />}
      {revision?.pieza === 'altar' && altares.porId[id] && altares.porId[id].estado!=='SIN_FOTO' && <RevisarAltar {...permisos} key={id+'-'+altares.porId[id].version} altar={altares.porId[id]} actualizar={altares.actualizar} cerrar={() => setRevision(null)}
        nombre={cola.find(f => f.id === id)?.servicios?.mascotas?.nombre || 'la mascota'} />}
      {error && (
        <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-[13px] text-red-700">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>No se pudo leer la cola: {error}</span>
        </div>
      )}

      {mostrarLibros && aviso && (
        <div role="alert" className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" /><span>{aviso}</span>
        </div>
      )}

      {!individual && <div className="flex flex-wrap items-center gap-2">
        {grupos.map(([k, t, n]) => (
          <button type="button" key={k} aria-pressed={filtro === k} onClick={() => onFiltrar(k)}
            className={`min-h-11 cursor-pointer rounded-full px-3.5 text-[12.5px] font-bold ${filtro === k ? 'bg-[#0B1D4F] text-white' : 'border border-gray-200 bg-white text-gray-600 hover:border-[#C0D0F0]'}`}>
            {t} <span className={filtro === k ? 'text-white/60' : 'text-gray-400'}>{n}</span>
          </button>
        ))}
        {!cargando && cola.length > 0 && (
          <span className="ml-auto text-[12px] font-semibold text-gray-500">{listas} de {cola.length} ya tienen fotos</span>
        )}
      </div>}

      {mostrarPrueba && errorPrueba && <p role="alert" className="text-sm text-amber-800">No se pudo cargar la prueba del photobook. Pulsa Actualizar.</p>}
      {mostrarPrueba && prueba?.id === pruebaId && (
        <section aria-label="Prueba de photobook" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#C0D0F0] bg-[#F4F7FF] p-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Etiqueta tono="azul">Prueba de photobook</Etiqueta>
              <span className="text-xs text-gray-600">{FOTOS_PHOTOBOOK} fotos recibidas el {fecha(prueba.servicios.fecha_imagenes_recibidas)}</span>
            </div>
            <h3 className="mt-2 font-serif text-xl text-[#0B1D4F]">{prueba.servicios.mascotas.nombre}</h3>
            <p className="mt-1 text-[13px] text-gray-600">Los diseños se guardan en Studio. El pedido sigue listo en Producción y no se envía nada a la familia.</p>
          </div>
          <Diseno fila={prueba} trabajo={trabajoPrueba} disponible={trabajos.disponible} pidiendo={pidiendo === pruebaId}
            alGenerar={trabajoPrueba?.estado === 'LISTO' ? null : () => generar(prueba)}
            alVer={() => setViendo({ trabajo: trabajoPrueba, mascota: prueba.servicios.mascotas.nombre })} />
        </section>
      )}

      {!individual && filtro === 'altar' && !altares.error && <IndicadoresAltar altares={altares.porId} />}
      {puedeImprimir && !individual && filtro==='pin' && !impresos.error &&
        <HojaPines pedidos={filas.map(f=>impresos.porId[f.id]).filter(p=>p?.pieza==='pin')}
          actualizar={impresos.actualizar} />}
      {puedeImprimir && (filtro==='postales' || filtro==='todas') && <HojaPostales puedeRevisar={!soloLectura} abrir={abrirHoja} />}
      {puedeImprimir && !individual && filtro==='postales' && aprobadas.length>=2 && aprobadas.some(p=>p.cantidad>1) &&
        <details className="rounded-xl border border-slate-200 bg-white">
          <summary className="cursor-pointer p-3 text-sm font-semibold text-slate-700">Imprimir todas las copias de varios pedidos aprobados</summary>
          <LotePostales pedidos={aprobadas} actualizar={impresos.actualizar}/>
        </details>}
      {puedeImprimir && !individual && filtro === 'memopet' && !memopets.error && (
        <section className="studio-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div>
            <h3 className="font-serif text-xl text-[#0B1D4F]">Memopets para imprimir</h3>
            <p className="mt-1 text-sm text-slate-700">Hasta ocho fotos por hoja A4. Imprime al 100 %, sin ajustar a la página.</p>
          </div>
          <LoteMemopets memopets={lote} actualizar={memopets.actualizar} />
        </section>
      )}
      {individual && !actual && !error && <p role="status" className="studio-card p-5 text-sm text-slate-700">
        {cargando ? 'Buscando el pedido…' : 'Este pedido ya no figura en la cola de esta pieza. Puedes consultar la cola completa.'}
      </p>}
      {tarjetas && <ul className={individual ? '' : 'grid gap-2 md:hidden'}>
        {filas.map(f=>{
          return <li key={f.id} className={`studio-card flex flex-wrap items-center justify-between gap-3 p-4 ${individual ? 'ring-2 ring-blue-200 sm:p-6' : ''}`}>
            <div className="min-w-0 break-words">
              {individual && <p className="mb-1 text-xs font-semibold text-blue-800">{f.recordatorios?.nombre} · #{f.id.slice(0,8)}</p>}
              <strong className={`text-[#0B1D4F] ${individual ? 'text-lg' : 'text-sm'}`}>{f.servicios?.mascotas?.nombre || 'Sin nombre'}</strong>
              <p className="text-xs text-slate-600">{individual && ESTADO[f.estado] && ESTADO[f.estado]+' · '}Entrega · {fecha(f.servicios?.fecha_limite_entrega)}</p>
            </div>
            {accion(f)}
          </li>
        })}
      </ul>}
      {!individual && <section className={`studio-card overflow-hidden ${tarjetas ? 'hidden md:block' : ''}`}>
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
                  const lista = tieneFotos(f)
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
                      <td className="px-5 py-3 text-right">{accion(f)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>}

      {!soloLectura && seleccion && (!individual || actual) && (
        <Seleccion fila={seleccion} onClose={() => setSeleccion(null)} alGenerar={(indices,urgente) => generar(seleccion, indices, urgente)} />
      )}
      {viendo && (!individual || actual) && (
        <Comparador soloLectura={soloLectura} trabajo={viendo.trabajo} mascota={viendo.mascota}
          onClose={() => setViendo(null)} alCambiar={leerTrabajos} />
      )}
    </div>
  )
}
