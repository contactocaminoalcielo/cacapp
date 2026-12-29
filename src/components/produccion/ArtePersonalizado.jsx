// El editor sólo consulta el backend al abrirse. Una generación sigue en el
// servidor si se cierra la ventana. La vista previa y el PDF usan el mismo lienzo.
import { useEffect, useRef, useState } from 'react'
import { Check, Download, Loader2, Plus, Sparkles, ZoomIn, ZoomOut } from 'lucide-react'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'

const ESTILOS = {
  cojin:   { dorado: 'Dorado y hojas', floral: 'Rosa y margaritas' },
  cristal: { natural: 'Fondo natural', estudio: 'Retrato de estudio' },
}
const ESTADOS = {
  EN_COLA: 'En cola nocturna', GENERANDO: 'Generando', ERROR: 'Falló', BORRADOR: 'Borrador',
  SELECCIONADO: 'Seleccionado', APROBADO: 'Aprobado', DESCARTADO: 'Descartado',
}
const campo = 'block text-xs font-bold text-ink2 space-y-1 [&>span]:block'
const aviso = 'rounded-xl p-3 bg-amber-50 border border-amber-200 text-xs text-amber-900'
const valido = texto => texto.trim().length >= 5 && texto.trim().length <= 500
const formato = tipo => tipo === 'cojin' ? 'Cojín · A4 vertical' : 'Cristal · 11 × 16 cm'

function Espera({ children }) {
  return <span role="status" className="flex items-center justify-center gap-2 text-xs text-ink2">
    <Loader2 className="animate-spin shrink-0" size={16} /> {children}
  </span>
}

// Nunca mostramos el archivo anterior al cambiar de foto o versión, ni
// conservamos una URL de objeto viva después de cerrar el editor.
function useArchivo(ruta) {
  const [archivo, setArchivo] = useState(null)
  useEffect(() => {
    setArchivo(null)
    if (!ruta) return
    let vivo = true, url
    orbitApiBlob(ruta).then(blob => {
      if (!vivo) return
      url = URL.createObjectURL(blob)
      setArchivo({ ruta, blob, url })
    }).catch(e => { if (vivo) setArchivo({ ruta, error: e.message }) })
    return () => {
      vivo = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [ruta])
  return archivo?.ruta === ruta ? archivo : null
}

function useLienzo(imagen, tipo, estilo, nombre, dedicatoria) {
  const [previa, setPrevia] = useState(null)
  const clave = JSON.stringify([tipo, estilo, nombre, dedicatoria])
  useEffect(() => {
    if (!imagen || !nombre) return
    let vivo = true
    const timer = setTimeout(async () => {
      try {
        const { componerArte } = await import('@/lib/arteImpresion')
        if (!vivo) return
        const canvas = await componerArte({ tipo, estilo, nombre, dedicatoria, imagen })
        if (vivo) setPrevia({ imagen, clave, canvas })
      } catch (e) {
        if (vivo) setPrevia({ imagen, clave, error: e.message })
      }
    }, 250)
    return () => { vivo = false; clearTimeout(timer) }
  }, [imagen, clave, tipo, estilo, nombre, dedicatoria])
  return previa && previa.imagen === imagen && previa.clave === clave ? previa : null
}

function PanelImagen({ titulo, ampliado, alAmpliar, children }) {
  return (
    <figure className="min-w-0">
      <figcaption className="flex items-center justify-between gap-1 text-xs text-ink2 font-bold mb-1.5">
        {titulo}
        <button type="button" className="p-1.5 rounded-md hover:bg-blue-50" onClick={alAmpliar}
          aria-label={`${ampliado ? 'Reducir' : 'Ampliar'} ${titulo}`}>
          {ampliado ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
        </button>
      </figcaption>
      <div className={`grid place-items-center bg-slate-100 rounded-xl p-2 ${ampliado ? 'min-h-64' : 'min-h-40'}`}>
        {children}
      </div>
    </figure>
  )
}

// En una pantalla pequeña el navegador puede descartar trazos enteros de una
// letra si reduce directamente los 3508 px del lienzo por CSS. El PDF siempre
// conserva la resolución original.
function Miniatura({ canvas, nombre }) {
  const ref = useRef(null)
  useEffect(() => {
    const vista = ref.current
    const ajustar = new ResizeObserver(([{ contentRect }]) => {
      const ancho = Math.min(canvas.width, Math.round(contentRect.width * window.devicePixelRatio))
      const alto = Math.round(ancho * canvas.height / canvas.width)
      if (!ancho || !alto) return
      vista.width = ancho
      vista.height = alto
      const c = vista.getContext('2d')
      c.imageSmoothingQuality = 'high'
      c.drawImage(canvas, 0, 0, ancho, alto)
    })
    ajustar.observe(vista)
    return () => ajustar.disconnect()
  }, [canvas])
  return <canvas ref={ref} role="img" style={{ aspectRatio: canvas.width / canvas.height }}
    className="w-full shadow-sm" aria-label={`Vista previa del diseño de ${nombre}`} />
}

function Textos({ nombre, dedicatoria, cristal, setNombre, setDedicatoria, bloqueado }) {
  return (
    <>
      <label className={campo}>
        <span>Nombre en el diseño</span>
        <Input value={nombre} maxLength={80} disabled={bloqueado} onChange={e => setNombre(e.target.value)} />
      </label>
      {cristal && (
        <label className={campo}>
          <span>Dedicatoria · {dedicatoria.length}/600</span>
          <Textarea rows={4} value={dedicatoria} maxLength={600} disabled={bloqueado}
            placeholder="Opcional. Usa el mensaje de la familia." onChange={e => setDedicatoria(e.target.value)} />
        </label>
      )}
      {(!nombre.trim() || nombre.length > 80 || dedicatoria.length > 600) && (
        <p className={aviso}>Revisa el texto. Se requiere el nombre (hasta 80 caracteres) y la dedicatoria admite hasta 600.</p>
      )}
    </>
  )
}

function Estilo({ tipo, estilo, setEstilo, ocupado }) {
  return (
    <label className={campo}>
      <span>Estilo</span>
      <Select value={estilo} onChange={e => setEstilo(e.target.value)} disabled={ocupado}>
        {Object.entries(ESTILOS[tipo]).map(([id, texto]) => <option key={id} value={id}>{texto}</option>)}
      </Select>
    </label>
  )
}

function Programacion({ datos, enviar, ocupado }) {
  const { tipo, programa, programable, configurado } = datos
  const [estilo, setEstilo] = useState(programa?.estilo || Object.keys(ESTILOS[tipo])[0])
  const [permiso, setPermiso] = useState(false)
  const [evidencia, setEvidencia] = useState('')
  if (programa?.estado === 'PENDIENTE') return (
    <div className="space-y-3 bg-blue-50 p-4 rounded-xl text-ink">
      <p className="text-sm font-bold">Borrador programado · {ESTILOS[tipo][programa.estilo]}</p>
      {datos.fotos.length > 0 ? <p className="text-xs">
        Ya hay fotos. Actualiza el estado para comprobar si la solicitud entró en la cola nocturna.
      </p> : <p className="text-xs">Cuando la familia envíe una sola foto autorizada por el portal,
        Orbit pondrá un único borrador en la cola nocturna para revisión. Si la familia elige el diseño sin IA, se respetará su decisión.</p>
      }
      <Button variant="secondary" disabled={ocupado} onClick={() => enviar('/cancelar', {})}>Cancelar programación</Button>
    </div>
  )
  if (!configurado) return <p className={aviso}>La generación con IA no está configurada en el servidor.</p>
  if (!programable) return <p className={aviso}>Agrega una foto a este recordatorio para empezar.</p>
  return (
    <div className="space-y-4 text-ink">
      <div className="rounded-xl p-4 bg-blue-50 space-y-1">
        {datos.familia_automatica ? <>
          <p className="text-sm font-bold">Borrador automático con permiso de la familia</p>
          <p className="text-xs">No necesitas programarlo. Cuando la familia entregue una foto y autorice el uso de IA
            para esta pieza, Orbit programará un borrador {tipo === 'cojin' ? 'dorado' : 'natural'} para el turno nocturno.
            Si no lo autoriza, prepara el diseño manualmente.</p>
          <p className="text-xs font-bold pt-2">Opcional · Programa otro estilo si ya tienes autorización expresa.</p>
        </> : <>
        <p className="text-sm font-bold">Prepara el primer borrador antes de recibir la foto</p>
        <p className="text-xs">Si la familia envía una sola foto para este recordatorio por el portal, Orbit programará
          un borrador para el turno nocturno. Si envía varias, podrás elegir aquí. La aprobación y el envío a la familia
          quedan a cargo de Producción.</p>
        </>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Estilo {...{ tipo, estilo, setEstilo, ocupado }} />
        <label className={campo}>
          <span>Evidencia del permiso · 5 a 500 caracteres</span>
          <Textarea value={evidencia} disabled={ocupado} maxLength={500} onChange={e => setEvidencia(e.target.value)}
            placeholder="Indica quién autorizó, cuándo y por qué medio." />
        </label>
      </div>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={permiso} disabled={ocupado} onChange={e => setPermiso(e.target.checked)} />
        Confirmo que tengo permiso explícito para enviar automáticamente a OpenAI la única foto que elija la familia
        y autorizo el costo de una generación.
      </label>
      <Button disabled={ocupado || !permiso || !valido(evidencia)} onClick={() => enviar('/programar', {
        estilo, permiso_ia: true, evidencia: evidencia.trim(), revision: datos.revision,
      })}>
        <Sparkles size={15} /> Programar borrador
      </Button>
    </div>
  )
}

function Generacion({ datos, base, inicial, enviar, ocupado }) {
  const { tipo, fotos, configurado } = datos
  const [fotoId, setFotoId] = useState(inicial?.foto_id || fotos[0]?.id || '')
  const [estilo, setEstilo] = useState(inicial?.estilo || Object.keys(ESTILOS[tipo])[0])
  const [nombre, setNombre] = useState(inicial?.nombre ?? datos.nombre ?? '')
  const [dedicatoria, setDedicatoria] = useState(tipo === 'cristal' ? inicial?.dedicatoria ?? datos.dedicatoria ?? '' : '')
  const [eleccion, setEleccion] = useState('')
  const [motivo, setMotivo] = useState('')
  const [permiso, setPermiso] = useState(false)
  const [cargada, setCargada] = useState('')
  const [fallo, setFallo] = useState('')
  const solicitud = useRef(null)
  const foto = useArchivo(fotoId ? `${base}/foto/${fotoId}` : null)
  const puede = configurado && foto?.url && foto.url === cargada && foto.url !== fallo && permiso && eleccion
    && (eleccion === 'CLIENTE' || valido(motivo))
    && nombre.trim() && nombre.length <= 80 && dedicatoria.length <= 600

  function generar(urgente) {
    const body = {
      foto_id: fotoId, estilo, nombre: nombre.trim(), dedicatoria: dedicatoria.trim(),
      ultima_version: datos.versiones[0]?.id ?? null,
      eleccion, motivo: eleccion === 'INTERNA' ? motivo.trim() : '', permiso_ia: true, revision: datos.revision,
    }
    // Si se pierde la respuesta, el mismo intento conserva su clave.
    const clave = JSON.stringify(body)
    if (solicitud.current?.clave !== clave) solicitud.current = { clave, id: crypto.randomUUID() }
    enviar('/generar', { ...body, solicitud_id: solicitud.current.id, ...(urgente ? {urgente:true} : {}) })
  }

  if (datos.permiso_familia === false) return (
    <p className={aviso}>La familia no autorizó el uso de IA. Sigue con la preparación manual.</p>
  )
  if (!fotos.length || datos.programa?.estado === 'PENDIENTE') {
    return <Programacion key={datos.programa?.estado} {...{ datos, enviar, ocupado }} />
  }
  return (
    <div className="grid md:grid-cols-2 gap-5">
      <div className="space-y-3 min-w-0">
        <label className={campo}>
          <span>Foto del recordatorio</span>
          <Select value={fotoId} disabled={ocupado || fotos.length === 1} onChange={e => {
            setFotoId(e.target.value); setEleccion(''); setMotivo(''); setPermiso(false)
          }}>
            {fotos.map((f, i) => <option key={f.id} value={f.id}>Foto {i + 1} de {fotos.length}</option>)}
          </Select>
        </label>
        <div className="bg-slate-100 rounded-xl p-3 grid place-items-center min-h-48">
          {foto?.url && <img src={foto.url} alt="Foto elegida de la mascota" className="max-h-80 object-contain rounded-lg"
            onLoad={() => setCargada(foto.url)} onError={() => setFallo(foto.url)} />}
          {foto?.error || foto?.url === fallo ? (
            <p role="alert" className={aviso}>{foto.error || 'El navegador no pudo abrir esta foto.'}</p>
          ) : !foto?.url || cargada !== foto.url ? <Espera>Cargando foto…</Espera> : null}
        </div>
        <label className={campo}>
          <span>Elección de la foto</span>
          <Select disabled={ocupado} value={eleccion} onChange={e => setEleccion(e.target.value)}>
            <option value="">¿Quién eligió esta foto?</option>
            <option value="CLIENTE">La familia</option>
            <option value="INTERNA">El equipo, con autorización</option>
          </Select>
        </label>
        {eleccion === 'INTERNA' && <label className={campo}>
          <span>Autorización para elegir · 5 a 500 caracteres</span>
          <Textarea value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={500} disabled={ocupado}
            placeholder="Indica quién autorizó, cuándo y por qué medio." />
        </label>}
      </div>
      <div className="min-w-0 space-y-3">
        <Estilo {...{ tipo, estilo, setEstilo, ocupado }} />
        <Textos {...{ nombre, setNombre, dedicatoria, setDedicatoria }} cristal={tipo === 'cristal'} bloqueado={ocupado} />
        <p className="text-xs text-gray-600">
          Orbit compone el texto en tu equipo. Podrás corregirlo sin pagar otra generación.
        </p>
        {configurado ? (
          <div className="rounded-xl bg-blue-50 p-3 text-xs text-ink space-y-3">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={permiso} disabled={ocupado}
                onChange={e => setPermiso(e.target.checked)} />
              <span>Confirmo que hay autorización para enviar esta foto a OpenAI y procesarla con IA.</span>
            </label>
            <p>Puedes programar el borrador para la noche o pedirlo ahora. El costo se aplica al intentar la edición. Revisa el resultado antes de aprobar.</p>
            <Button className="w-full" disabled={ocupado || !puede} onClick={() => generar(false)}>
              <Sparkles size={15} /> Poner en cola con IA
            </Button>
            <Button className="w-full" variant="secondary" disabled={ocupado || !puede} onClick={() => generar(true)}>
              Generar ahora
            </Button>
          </div>
        ) : <p className={aviso}>La generación con IA no está configurada en el servidor.</p>}
      </div>
    </div>
  )
}

function Revision({ datos, base, version, enviar, ocupado, bloquear, alDescargar }) {
  const { tipo, fotos } = datos
  const { id, estilo, estado, vigente, numero } = version
  const [nombre, setNombre] = useState(version.nombre)
  const [dedicatoria, setDedicatoria] = useState(version.dedicatoria || '')
  const [autorizacion, setAutorizacion] = useState('')
  const [evidencia, setEvidencia] = useState('')
  const [retirando, setRetirando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [zoom, setZoom] = useState(null)
  const [verificada, setVerificada] = useState(false)
  const [falloFoto, setFalloFoto] = useState(false)
  const [revisado, setRevisado] = useState(false)
  const tieneArte = ['BORRADOR', 'SELECCIONADO', 'APROBADO', 'DESCARTADO'].includes(estado)
  const foto = useArchivo(vigente ? `${base}/foto/${version.foto_id}` : null)
  const imagen = useArchivo(tieneArte ? `${base}/imagen/${id}` : null)
  const previa = useLienzo(imagen?.blob, tipo, estilo, nombre.trim(), dedicatoria.trim())
  const canvas = previa?.canvas
  const cambio = nombre.trim() !== version.nombre || dedicatoria.trim() !== (version.dedicatoria || '')
  const editable = datos.editable && vigente && !bloquear && ['BORRADOR', 'SELECCIONADO'].includes(estado)
  const puedeRetirar = datos.editable && ['EN_COLA', 'BORRADOR', 'SELECCIONADO', 'APROBADO'].includes(estado)
  const accion = body => enviar(`/version/${id}`, body)
  const error = imagen?.error || previa?.error
  const numFoto = fotos.findIndex(f => f.id === version.foto_id) + 1
  return (
    <div className="space-y-4">
      {estado === 'EN_COLA' && <div className="space-y-2 rounded-xl bg-blue-50 p-3 text-[13px] text-blue-900">
        <p role="status">{version.espera || (version.urgente
          ? 'Versión '+numero+' en cola prioritaria. Se preparará al quedar libre el taller.'
          : 'Versión '+numero+' en cola nocturna. Orbit la preparará entre las 10 p. m. y las 6 a. m. de Bogotá.')}</p>
        {!version.espera && !version.urgente && datos.configurado && datos.editable && vigente &&
          <Button disabled={ocupado} onClick={() => accion({accion:'adelantar'})}>Generar ahora</Button>}
        <p>Se conserva la misma solicitud y su costo. El borrador quedará pendiente de revisión.</p>
      </div>}
      {estado === 'GENERANDO' && <p className="bg-blue-50 rounded-xl p-3">
        <Espera>Generando la versión {numero}… Puedes cerrar esta ventana y volver después.</Espera>
      </p>}
      {estado === 'ERROR' && <p role="alert" className={aviso}>{version.error || 'No se pudo generar esta versión.'}</p>}
      {!vigente && <p className={aviso}>Cambió la foto o el pedido. Esta versión ya no está vigente.</p>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className={`grid items-start gap-3 min-w-0 ${!zoom && tieneArte && vigente ? 'grid-cols-2' : ''}`}>
          {vigente && zoom !== 'arte' && (
            <PanelImagen titulo={`Original · foto ${numFoto}`} ampliado={!!zoom} alAmpliar={() => setZoom(zoom ? null : 'foto')}>
              {foto?.error || falloFoto ? <p className={aviso}>{foto?.error || 'No se pudo abrir la foto.'}</p>
                : foto?.url ? <img src={foto.url} className="w-full object-contain max-h-[68vh] rounded-lg"
                  alt="Original de la familia" onLoad={() => setVerificada(true)} onError={() => setFalloFoto(true)} />
                : <Espera>Cargando foto…</Espera>}
            </PanelImagen>
          )}
          {tieneArte && zoom !== 'foto' && (
            <PanelImagen titulo={cambio ? 'Vista sin guardar' : `Diseño · v${numero}`} ampliado={!!zoom} alAmpliar={() => setZoom(zoom ? null : 'arte')}>
              {error ? <p role="alert" className={aviso}>{error}</p>
                : !nombre.trim() ? <p className={aviso}>Indica el nombre.</p>
                : canvas ? <Miniatura {...{ canvas, nombre }} />
                : <Espera>Preparando diseño…</Espera>}
            </PanelImagen>
          )}
        </div>
        <div className="space-y-3 min-w-0">
          <p className="text-xs font-bold text-ink2">{ESTILOS[tipo][estilo]} · {ESTADOS[estado]}</p>
          {!retirando && <>
            <Textos {...{ nombre, setNombre, dedicatoria, setDedicatoria }} cristal={tipo === 'cristal'} bloqueado={!editable || ocupado} />
            {editable && cambio ? <>
              <p className="text-xs text-ink2">Se conservará la versión anterior. Esta corrección no consume IA.</p>
              <Button className="w-full" disabled={ocupado || !canvas || nombre.length > 80 || dedicatoria.length > 600}
                onClick={() => accion({ accion: 'corregir', nombre: nombre.trim(), dedicatoria: dedicatoria.trim() })}>
                Guardar corrección
              </Button>
              <Button variant="ghost" size="sm" disabled={ocupado} onClick={() => {
                setNombre(version.nombre); setDedicatoria(version.dedicatoria || '')
              }}>Deshacer cambios</Button>
            </> : editable && estado === 'BORRADOR' ? <>
              <p className="text-xs text-gray-600">Compara el rostro, el pelaje y la postura con la foto. Al seleccionar el diseño quedará pendiente de aprobación.</p>
              <Button className="w-full" disabled={ocupado || !canvas || !verificada} onClick={() => accion({ accion: 'seleccionar' })}>
                <Check size={15} /> Seleccionar versión
              </Button>
            </> : editable && estado === 'SELECCIONADO' ? <>
              <label className={campo}>
                <span>Aprobación del diseño</span>
                <Select value={autorizacion} disabled={ocupado} onChange={e => setAutorizacion(e.target.value)}>
                  <option value="">¿Quién lo aprobó?</option>
                  <option value="CLIENTE">La familia</option>
                  <option value="INTERNA">Autorización interna</option>
                </Select>
              </label>
              <label className={campo}>
                <span>Evidencia · 5 a 500 caracteres</span>
                <Textarea value={evidencia} disabled={ocupado} maxLength={500} onChange={e => setEvidencia(e.target.value)}
                  placeholder="Indica quién aprobó, cuándo y por qué medio." />
              </label>
              <label className="flex items-start gap-2 text-xs text-ink">
                <input type="checkbox" className="mt-0.5" checked={revisado} disabled={ocupado} onChange={e => setRevisado(e.target.checked)} />
                Revisé que los rasgos de la mascota y los textos coinciden con el pedido.
              </label>
              <Button className="w-full" disabled={ocupado || !canvas || !verificada || !autorizacion || !valido(evidencia) || !revisado}
                onClick={() => accion({ accion: 'aprobar', autorizacion, evidencia: evidencia.trim(), revisado: true })}>
                Registrar aprobación
              </Button>
            </> : null}
            {estado === 'APROBADO' && <>
              <p className="text-xs text-green-800 bg-green-50 rounded-lg p-3 break-words">
                {version.autorizacion === 'CLIENTE' ? 'Aprobación de la familia' : 'Autorización interna'} · {version.evidencia}
              </p>
              {vigente && <Button className="w-full" disabled={ocupado || !canvas || cambio}
                onClick={() => alDescargar(version, canvas)}>
                <Download size={15} /> Descargar PDF
              </Button>}
            </>}
          </>}
          {puedeRetirar && (retirando ? <>
            <label className={campo}>
              <span>Motivo del retiro · 5 a 500 caracteres</span>
              <Textarea value={motivo} disabled={ocupado} maxLength={500} onChange={e => setMotivo(e.target.value)} />
            </label>
            <p className="text-xs text-gray-600">La versión se conservará en el historial y dejará de estar disponible para impresión.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" disabled={ocupado || !valido(motivo)}
                onClick={() => accion({ accion: 'descartar', motivo: motivo.trim() })}>Confirmar retiro</Button>
              <Button variant="ghost" size="sm" disabled={ocupado} onClick={() => setRetirando(false)}>Cancelar</Button>
            </div>
          </> : <Button variant="ghost" size="sm" disabled={ocupado} onClick={() => setRetirando(true)}>Retirar versión</Button>)}
        </div>
      </div>
    </div>
  )
}

function Editor({ base, cerrar }) {
  const [datos, setDatos] = useState(null)
  const [versionId, setVersionId] = useState('')
  const [inicial, setInicial] = useState(null)
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const versiones = datos?.versiones || []
  const generando = versiones.find(v => ['GENERANDO','EN_COLA'].includes(v.estado))
  const aprobado = versiones.find(v => v.estado === 'APROBADO')
  const version = versiones.find(v => v.id === versionId)

  async function cargar(id) {
    const lista = await orbitApi(base)
    const preferida = ['GENERANDO', 'EN_COLA', 'APROBADO', 'SELECCIONADO']
      .map(e => lista.versiones.find(v => v.estado === e)).find(Boolean)
    setVersionId(id || preferida?.id || lista.versiones[0]?.id || '')
    setDatos(lista)
    return lista
  }
  useEffect(() => { cargar().catch(e => setError(e.message)) }, [base])
  useEffect(() => {
    if ((generando?.estado !== 'GENERANDO' && !generando?.urgente) || generando?.espera || ocupado || error) return
    let vivo = true
    const timer = setTimeout(async () => {
      try {
        const lista = await orbitApi(base)
        if (vivo) setDatos(lista)
      } catch (e) { if (vivo) setError(e.message) }
    }, 4000)
    return () => { vivo = false; clearTimeout(timer) }
  }, [base, generando, ocupado, error])

  async function ejecutar(fn) {
    if (ocupado) return
    setOcupado(true)
    setError('')
    try { await fn() }
    catch (e) { setError(e.message) }
    finally { setOcupado(false) }
  }
  function enviar(ruta, body) {
    ejecutar(async () => {
      if (ruta === '/generar' || body.accion === 'corregir') {
        const { validarTextosArte } = await import('@/lib/arteImpresion')
        await validarTextosArte({ tipo: datos.tipo, nombre: body.nombre, dedicatoria: body.dedicatoria })
      }
      const { id } = await orbitApi(base + ruta, { method: 'POST', body })
      await cargar(ruta === '/programar' || ruta === '/cancelar' ? null : id)
    })
  }
  function descargar(v, canvas) {
    ejecutar(async () => {
      const lista = await cargar(v.id)
      const actual = lista.versiones.find(f => f.id === v.id)
      if (!actual?.vigente || actual.estado !== 'APROBADO') throw new Error('La aprobación ya no está vigente.')
      const { descargarArte } = await import('@/lib/arteImpresion')
      await descargarArte(canvas, { tipo: lista.tipo, nombre: actual.nombre })
    })
  }

  return (
    <Modal open onClose={() => { if (!ocupado) cerrar() }} maxWidth="max-w-5xl"
      title={datos ? `${formato(datos.tipo)} · ${datos.nombre}` : 'Diseño personalizado'}>
      <div className="space-y-4">
        {!datos && !error && <Espera>Consultando recordatorio…</Espera>}
        {(generando?.estado === 'EN_COLA' || datos?.programa?.estado === 'PENDIENTE' || (datos?.permiso_familia && !versiones.length)) && (
          <Button size="sm" variant="ghost" disabled={ocupado}
            onClick={() => ejecutar(() => cargar())}>Actualizar estado</Button>
        )}
        {datos && <>
          {datos.permiso_familia === true && (
            <p className="text-xs text-ink2 bg-blue-50 p-3 rounded-lg">
              La familia autorizó un borrador con esta foto en el portal.
              {!versiones.length && ' Actualiza el estado antes de solicitar otra versión. Si no aparece la solicitud, revisa el turno nocturno.'}
            </p>
          )}
          {versiones.length > 0 && <div className="flex flex-wrap items-end gap-3">
            <label className={`${campo} flex-1 basis-56 min-w-0`}>
              <span>Versiones del recordatorio</span>
              <Select value={versionId} disabled={ocupado} onChange={e => { setVersionId(e.target.value); setError('') }}>
                {!versionId && <option value="">Nueva variante</option>}
                {versiones.map(v => <option value={v.id} key={v.id}>
                  v{v.numero} · {ESTILOS[datos.tipo][v.estilo]} · {v.espera ? 'Pendiente' : v.urgente ? 'En cola prioritaria' : ESTADOS[v.estado]}{!v.vigente ? ' · No vigente' : ''}
                </option>)}
              </Select>
            </label>
            {version && datos.editable && datos.permiso_familia !== false && !aprobado && !generando && (
              <Button variant="secondary" disabled={ocupado} onClick={() => {
                setInicial(version.vigente ? version : null); setVersionId(''); setError('')
              }}><Plus size={15} /> Nueva variante</Button>
            )}
          </div>}
          {!datos.editable && <p className={aviso}>Este recordatorio está disponible en modo de consulta.</p>}
          {datos.programa?.estado === 'OMITIDO' && <p className={aviso}>
            {datos.programa.error || 'No se generó el borrador programado. Revisa las fotos y los textos.'}
          </p>}
          {datos.editable && aprobado && <p className="text-xs text-ink2 bg-blue-50 p-3 rounded-lg">
            La versión {aprobado.numero} está aprobada. Para hacer un nuevo diseño, retira primero esa versión.
          </p>}
          {version
            ? <Revision key={version.id + (version.estado === 'DESCARTADO' ? '-retirada' : '')} {...{ datos, base, version, enviar, ocupado }}
                bloquear={!!generando || !!aprobado} alDescargar={descargar} />
            : datos.editable && <Generacion key={datos.revision} {...{ datos, base, inicial, enviar, ocupado }} />}
        </>}
        {ocupado && <Espera>Procesando…</Espera>}
        {error && <div role="alert" className={aviso}>
          <p>{error}</p>
          <Button className="mt-2" variant="secondary" size="sm" disabled={ocupado}
            onClick={() => ejecutar(() => cargar())}>Volver a consultar</Button>
        </div>}
      </div>
    </Modal>
  )
}

export default function ArtePersonalizado({ item }) {
  const [abierto, setAbierto] = useState(false)
  const base = `/produccion/arte/${item.__compra ? 'compra' : 'servicio'}/${item.id}`
  return (
    <>
      <Button className="w-full" variant="secondary" onClick={() => setAbierto(true)}>
        <Sparkles size={15} /> Diseño personalizado con IA
      </Button>
      {abierto && <Editor key={base} base={base} cerrar={() => setAbierto(false)} />}
    </>
  )
}
