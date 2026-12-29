// Editor de UNA cédula dentro de Orbit (David, 30-nov-2026): «que desde Orbit
// pueda hacer ajustes de ubicación o si requiero modificar un texto y ya;
// diseño no».
//
// Qué deja hacer, y nada más:
//   · escoger un dato, la foto o el QR y moverlo (arrastrando, con las flechas
//     del teclado o con los botones) y agrandarlo o achicarlo;
//   · cambiar lo que dice un texto — se imprime TAL CUAL se escriba;
//   · devolver una cosa, o todo, a como lo arma Orbit.
// El arte (fondo, rótulos, colores) no se toca: eso sigue siendo de Illustrator.
//
// Lo que se ve aquí es lo que se imprime: la vista usa las mismas medidas y
// los mismos ajustes que el PDF (`cedulaArte.js` y su copia del backend).
import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/contexts/ConfirmContext'
import EditorRecorte from '@/components/cedulas/EditorRecorte'
import VistaCedula, { NOMBRE_CARA } from '@/components/cedulas/VistaCedula'
import {
  ARTE, clavesDe, limpiarAjustes, TOPE_MOVER, ESCALA_MIN, ESCALA_MAX, TEXTO_MAX,
  IMAGENES, ranuraDe, BRILLO_MIN, BRILLO_MAX, CORTE_MAX,
  HOJA, HOJA_PT, hojaDe, nombresPuestos, esReverso, frenteDe,
} from '@/lib/cedulaArte'
import { datosCedula, guardarAjustesCedula, guardarFotoCedula, recortarEnOrbit, NOMBRE_CAMPO } from '@/lib/cedulasOrbit'
import { descargarCedula, urlFirmada, subirArchivoCompra } from '@/lib/comprasRecordatorios'
import { compressImage } from '@/lib/imageUtils'
import {
  ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Minus, Plus, RotateCcw, Save, FileDown, Loader2, AlertTriangle,
  Upload, Scissors, Trash2, RotateCw, Brush,
} from 'lucide-react'

// Lo que se le puede cortar a una imagen, lado por lado (% de su recuadro).
const LADOS = [['ct', 'Arriba'], ['cb', 'Abajo'], ['ci', 'Izquierda'], ['cd', 'Derecha']]
// Qué foto es cada ranura, en palabras, y qué sale si no tiene una propia.
const RANURA = {
  cara:   { nombre: 'Foto de la mascota', sin: 'Esta cédula no tiene foto.' },
  mini:   { nombre: 'Foto de la mini', sin: 'La mini usa la misma foto de la cédula grande.' },
  huella: { nombre: 'Huella o patica', sin: 'Sale la huella del diseño (no mandaron la de la mascota).' },
  qr:     { nombre: 'Foto del QR', sin: 'Sale el QR que arma Orbit con el número de contacto.' },
}

const LABEL = 'text-[11px] font-bold text-gray-500 uppercase tracking-wider block mb-1'
const PASO_MM = 0.25           // lo que mueve un clic o una flecha
const PASO_TAMANO = 0.02       // 2 % por clic
const entre = (n, a, b) => Math.min(b, Math.max(a, n))
const borrador = aj => ({ textos: { ...(aj?.textos || {}) }, mover: JSON.parse(JSON.stringify(aj?.mover || {})), hoja: { ...(aj?.hoja || {}) } })
const mmTxt = n => `${Math.abs(n).toFixed(1).replace('.', ',')} mm`

function BotonPaso({ icon: Icon, onClick, title, disabled }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} disabled={disabled}
      className="w-11 h-11 rounded-lg border border-gray-200 bg-white flex items-center justify-center text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] active:scale-95 transition-all disabled:opacity-40">
      <Icon size={16} />
    </button>
  )
}

/**
 * La hoja A4 de una cara, en chiquito, con los puestos de la plantilla de la
 * impresora (2 grandes o 4 minis). En el FRENTE deja escoger en cuál va la
 * tarjeta y darle media vuelta (David, 1-dic-2026: «sin dejarme salir de lo
 * establecido, solo ordenar y girar»). El REVERSO solo se muestra: va en el
 * puesto que le cae al voltear la hoja, con la misma media vuelta.
 * La tarjeta se dibuja como sale en el PDF: mismo puesto, mismo giro.
 */
function HojaCara({ cara, ajustes, copias, vista, disabled, onPuesto, onGirar }) {
  const ANCHO = 250, s = ANCHO / HOJA_PT[0]
  const { primero, media, giro, indices } = hojaDe(cara, ajustes)
  const nombres = nombresPuestos(cara)
  const n = HOJA[cara].puestos.length
  const reverso = esReverso(cara)
  const usados = Math.min(n, copias)                 // cada copia ocupa un puesto
  const enUso = i => indices.slice(0, usados).includes(i)
  const bloqueado = disabled || reverso
  return (
    <div className="rounded-xl border border-gray-200 p-3">
      <div className={LABEL}>En la hoja de impresión <span className="normal-case font-semibold tracking-normal text-gray-400">· mitad de arriba de la A4</span></div>
      <div className="flex gap-3 items-start">
        <div className="relative bg-white border border-gray-300 shadow-sm flex-shrink-0 overflow-hidden"
          style={{ width: ANCHO, height: HOJA_PT[1] * s * 0.5 }} aria-label="Hoja A4 (mitad de arriba)">
          {HOJA[cara].puestos.map((p, i) => {
            const [x0, y0, x1, y1] = p
            const ancho = giro % 180 ? (y1 - y0) * s : (x1 - x0) * s
            return (
              <button key={i} type="button" disabled={bloqueado} onClick={() => onPuesto(i)}
                title={reverso ? nombres[i] : `Poner la tarjeta en el puesto de ${nombres[i].toLowerCase()}`}
                className={`absolute rounded-[2px] transition-colors ${i === primero ? 'ring-2 ring-[#1A5CD8]' : `border border-dashed border-gray-300 ${bloqueado ? '' : 'hover:border-[#1A5CD8] hover:bg-blue-50/50'}`}`}
                style={{ left: x0 * s, top: y0 * s, width: (x1 - x0) * s, height: (y1 - y0) * s }}>
                {enUso(i) ? (
                  <span className="absolute left-1/2 top-1/2 pointer-events-none"
                    style={{ width: ancho, transform: `translate(-50%,-50%) rotate(${giro}deg)` }}>
                    {vista}
                  </span>
                ) : (
                  <span className="text-[8px] leading-tight font-semibold text-gray-400 px-0.5">{nombres[i]}</span>
                )}
              </button>
            )
          })}
        </div>
        <div className="space-y-2 min-w-0">
          {reverso ? (
            <p className="text-[12px] text-gray-600 leading-snug">
              <strong className="text-gray-800">El reverso va solo:</strong> al voltear la hoja los puestos se invierten,
              así que va {nombres[primero].toLowerCase()}{media ? ' y con media vuelta' : ''}, justo detrás de su frente.
              Para moverlo, cambia el puesto o la media vuelta en la pestaña del frente.
            </p>
          ) : (
            <>
              <div className={`rounded-lg border border-gray-200 overflow-hidden w-fit ${n === 4 ? 'grid grid-cols-2' : 'flex'}`}>
                {nombres.map((nom, i) => (
                  <button key={nom} type="button" disabled={disabled} onClick={() => onPuesto(i)} aria-pressed={i === primero}
                    className={`px-2.5 py-1.5 text-[12px] font-semibold ${i === primero ? 'bg-[#1A5CD8] text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                    {nom}
                  </button>
                ))}
              </div>
              <button type="button" disabled={disabled} onClick={onGirar} aria-pressed={media}
                className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border flex items-center gap-1 ${media ? 'bg-blue-50 text-[#1A5CD8] border-[#1A5CD8]' : 'bg-white text-gray-700 border-gray-200 hover:border-[#1A5CD8]'}`}>
                <RotateCw size={12} /> {media ? 'Con media vuelta' : 'Dar media vuelta'}
              </button>
            </>
          )}
          <p className="text-[11px] text-gray-500 leading-snug">
            {usados > 1
              ? `Son ${copias} copias: ocupan ${usados} de los ${n} puestos; la primera va ${nombres[primero].toLowerCase()}.`
              : `Va ${nombres[primero].toLowerCase()}${media ? ', al revés' : ''}.`}
            {' '}El puesto, el tamaño y el giro del archivo no cambian. Al imprimir varias juntas, el orden lo pone la tanda.
          </p>
        </div>
      </div>
    </div>
  )
}

export default function EditorCedula({ compraId, itemId, titulo = '', onClose, onGuardado }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [d, setD]       = useState(null)
  const [aj, setAj]     = useState({ textos: {}, mover: {} })
  const [cara, setCara] = useState(null)
  const [sel, setSel]   = useState(null)
  const [urls, setUrls] = useState({})          // ruta o URL guardada → URL que el navegador puede abrir
  const [ocupado, setOcupado] = useState(false)
  const [recortar, setRecortar] = useState(null) // foto abierta en el editor de recorte
  const [trabajo, setTrabajo] = useState('')     // qué se le está haciendo a una foto ('' = nada)

  function recibir(r) {
    setD(r); setAj(borrador(r.ajustes))
    setCara(c => (c && r.caras.includes(c) ? c : r.caras[0]))
  }

  /** Las fotos de `evidencias` son privadas: se firman para poder verlas. */
  async function firmar(fotos) {
    const rutas = [...new Set(Object.values(fotos || {}).flatMap(f => [f?.original, f?.recorte]).filter(Boolean))]
    const pares = await Promise.all(rutas.map(async p => [p, await urlFirmada(p)]))
    setUrls(u => ({ ...u, ...Object.fromEntries(pares.filter(([, v]) => v)) }))
  }

  useEffect(() => {
    let vivo = true
    datosCedula(compraId, itemId).then(async r => {
      if (!vivo) return
      recibir(r)
      await firmar(r.fotos)
    }).catch(async e => {
      if (!vivo) return
      await showAlert(e.message, { title: 'No se pudo abrir la cédula' })
      onClose()
    })
    return () => { vivo = false }
  }, [compraId, itemId]) // eslint-disable-line react-hooks/exhaustive-deps

  const limpio = limpiarAjustes(aj)
  const sucio = d ? JSON.stringify(limpio) !== JSON.stringify(d.ajustes || null) : false
  const bloqueada = !!d?.anulada
  const base = cara ? ARTE[cara] : null
  const claves = cara ? clavesDe(cara) : []
  const movido = (cara && sel && aj.mover?.[cara]?.[sel]) || { dx: 0, dy: 0, s: 1 }

  /** Mueve (en % de la tarjeta) o cambia el tamaño (suma a la escala) de una cosa de la cara abierta. */
  function mover(clave, ddx, ddy, ds = 0) {
    if (bloqueada || !cara) return
    setAj(p => {
      const act = p.mover?.[cara]?.[clave] || { dx: 0, dy: 0, s: 1 }
      const nuevo = {
        ...act,   // una imagen conserva su brillo y su corte al moverla
        dx: entre(act.dx + ddx, -TOPE_MOVER, TOPE_MOVER),
        dy: entre(act.dy + ddy, -TOPE_MOVER, TOPE_MOVER),
        s:  entre(act.s + ds, ESCALA_MIN, ESCALA_MAX),
      }
      return { ...p, mover: { ...p.mover, [cara]: { ...(p.mover?.[cara] || {}), [clave]: nuevo } } }
    })
  }
  const pasoX = base ? (PASO_MM / base.mm[0]) * 100 : 0
  const pasoY = base ? (PASO_MM / base.mm[1]) * 100 : 0

  /** Brillo (`b`) o corte (`ct`, `cb`, `ci`, `cd`) de una imagen de la cara abierta. */
  function retocar(clave, cambio) {
    if (bloqueada || !cara) return
    setAj(p => {
      const act = p.mover?.[cara]?.[clave] || { dx: 0, dy: 0, s: 1 }
      return { ...p, mover: { ...p.mover, [cara]: { ...(p.mover?.[cara] || {}), [clave]: { ...act, ...cambio } } } }
    })
  }

  // ── Las fotos ────────────────────────────────────────────────────────────
  // Cada ranura ya lista para pintar: { url, recortada } o nada.
  const imagen = r => {
    const f = d?.fotos?.[r]
    const ruta = f?.recorte || f?.original
    return ruta && urls[ruta] ? { url: urls[ruta], recortada: !!f.recorte } : null
  }
  const imagenes = d ? { cara: imagen('cara'), mini: imagen('mini'), huella: imagen('huella'), qr: imagen('qr') } : null
  const esImagen = IMAGENES.includes(sel)
  const ranura = esImagen && cara ? ranuraDe(cara, sel) : null
  const propia = ranura ? d?.fotos?.[ranura] : null
  // De dónde sale la original para «recortar de nuevo»: la propia o, en la mini, la de la cara.
  const originalDe = r => d?.fotos?.[r]?.original || (r === 'mini' ? d?.fotos?.cara?.original : null)

  /** Una foto cambió: se refresca SOLO lo de las fotos (los ajustes sin guardar se quedan). */
  async function trasFoto(r) {
    setD(p => ({ ...p, fotos: r.fotos, qr: r.qr }))
    await firmar(r.fotos)
    onGuardado?.()
  }
  async function conFoto(que, fn) {
    setTrabajo(que)
    try { await trasFoto(await fn()) }
    catch (e) { await showAlert(e.message, { title: 'No se pudo cambiar la foto' }) }
    finally { setTrabajo('') }
  }
  const subir = blob => subirArchivoCompra(compraId, blob, 'fotos')
  const comoPng = blob => new File([blob], 'recorte.png', { type: 'image/png' })

  /** Otra foto para esta ranura. La cara y la mini salen ya recortadas; la huella, sin fondo. */
  function subirOtra(file) {
    if (!file || !ranura) return
    conFoto('Subiendo la foto…', async () => {
      const foto = await compressImage(file, 1600, 0.9)
      const original = await subir(foto)
      if (ranura === 'qr') return guardarFotoCedula(compraId, itemId, { ranura, original })
      setTrabajo('Quitando el fondo…')
      let recorte = null
      // Si el recorte falla, la foto queda igual puesta: se recorta después o se sube una ya recortada.
      try { recorte = await subir(comoPng(await recortarEnOrbit(foto, ranura === 'huella' ? 'completo' : ''))) } catch { /* sin recorte */ }
      return guardarFotoCedula(compraId, itemId, { ranura, original, ...(recorte ? { recorte } : {}) })
    })
  }
  /** Una imagen que ya viene recortada (PNG sin fondo hecho a mano): va tal cual. */
  function subirRecortada(file) {
    if (!file || !ranura) return
    conFoto('Subiendo la foto…', async () => {
      const ruta = await subir(file)
      return guardarFotoCedula(compraId, itemId, { ranura, original: originalDe(ranura) || ruta, recorte: ruta })
    })
  }
  async function bajar(ruta) {
    const res = await fetch(urls[ruta] || await urlFirmada(ruta))
    if (!res.ok) throw new Error('No se pudo abrir la foto original.')
    return res.blob()
  }
  /** Abre la foto original para acomodar el recorte a mano. */
  async function editarRecorte() {
    const ruta = originalDe(ranura), f = d.fotos?.[ranura]
    if (!ruta) return
    setTrabajo('Abriendo la foto…')
    try {
      // Reducida como la que se le manda al recorte: así las dos miden igual.
      const foto = await compressImage(await bajar(ruta), 1600, 0.92)
      // Lo que ya se había editado; si no se puede abrir, se parte del automático.
      const antes = f?.recorte && f.encuadre ? await bajar(f.recorte).catch(() => null) : null
      setRecortar({ ranura, original: ruta, foto, recorte: antes, encuadre: antes ? f.encuadre : null })
    } catch (e) { await showAlert(e.message, { title: 'No se pudo abrir la foto' }) }
    finally { setTrabajo('') }
  }
  async function guardarRecorte(blob, encuadre) {
    const recorte = await subir(comoPng(blob))
    await trasFoto(await guardarFotoCedula(compraId, itemId, { ranura: recortar.ranura, original: recortar.original, recorte, encuadre }))
    setRecortar(null)
  }
  /** Vuelve a quitar el fondo desde la foto original. `modo`: '' la carita · 'completo' el cuerpo entero. */
  function recortarDeNuevo(modo) {
    const ruta = ranura && originalDe(ranura)
    if (!ruta) return
    conFoto('Quitando el fondo…', async () => {
      const recorte = await subir(comoPng(await recortarEnOrbit(await compressImage(await bajar(ruta), 1600, 0.92), modo)))
      // En la mini sin foto propia, esto le crea la suya a partir de la de la cara.
      return guardarFotoCedula(compraId, itemId, { ranura, original: ruta, recorte })
    })
  }
  async function quitarFoto() {
    const ok = await confirm(RANURA[ranura].sin, { title: `¿Quitar esta foto?`, confirmLabel: 'Quitar' })
    if (ok) conFoto('Quitando…', () => guardarFotoCedula(compraId, itemId, { ranura, quitar: true }))
  }

  /** Puesto y media vuelta de la tarjeta en su hoja de impresión (se guarda en su frente). */
  function cambiarHoja(cambio) {
    if (bloqueada || !cara || esReverso(cara)) return
    setAj(p => ({ ...p, hoja: { ...(p.hoja || {}), [cara]: { ...(p.hoja?.[cara] || {}), ...cambio } } }))
  }

  function volverASuSitio(clave) {
    setAj(p => {
      const deCara = { ...(p.mover?.[cara] || {}) }
      delete deCara[clave]
      return { ...p, mover: { ...p.mover, [cara]: deCara } }
    })
  }

  function cambiarTexto(k, v) {
    setAj(p => {
      const textos = { ...p.textos }
      // Igual al original = sin cambio: no se guarda nada para ese dato.
      if (v === (d.valores[k] || '')) delete textos[k]
      else textos[k] = v.slice(0, TEXTO_MAX)
      return { ...p, textos }
    })
  }

  function teclas(e) {
    if (!sel || bloqueada) return
    const k = e.shiftKey ? 5 : 1
    const paso = { ArrowLeft: [-pasoX * k, 0], ArrowRight: [pasoX * k, 0], ArrowUp: [0, -pasoY * k], ArrowDown: [0, pasoY * k] }[e.key]
    if (!paso) return
    e.preventDefault()
    mover(sel, paso[0], paso[1])
  }

  async function guardar() {
    setOcupado(true)
    try {
      const r = await guardarAjustesCedula(compraId, itemId, limpio)
      recibir(r); onGuardado?.()
      return true
    } catch (e) {
      await showAlert(e.message, { title: 'No se pudieron guardar los ajustes' })
      return false
    } finally { setOcupado(false) }
  }

  async function pdf() {
    // El PDF sale de lo GUARDADO: si hay cambios sin guardar, se guardan antes.
    if (sucio && !(await guardar())) return
    setOcupado(true)
    try { await descargarCedula(compraId, itemId, null) }
    catch (e) { await showAlert(e.message, { title: 'No se pudo generar la cédula' }) }
    finally { setOcupado(false) }
  }

  async function quitarTodo() {
    const ok = await confirm('La cédula vuelve a como la arma Orbit: se pierden los textos cambiados, lo que se movió y el puesto escogido en la hoja. Queda aplicado cuando guardes.',
      { title: '¿Quitar todos los ajustes?', confirmLabel: 'Quitar ajustes' })
    if (ok) { setAj({ textos: {}, mover: {}, hoja: {} }); setSel(null) }
  }

  async function cerrar() {
    if (sucio) {
      const ok = await confirm('Hay ajustes sin guardar. Si cierras, se pierden.',
        { title: '¿Cerrar sin guardar?', variant: 'danger', confirmLabel: 'Cerrar sin guardar' })
      if (!ok) return
    }
    onClose()
  }

  return (
    <Modal open onClose={cerrar} maxWidth="max-w-5xl"
      title={d ? `Ajustar cédula · CR-${d.numero}${titulo ? ` · ${titulo}` : ''}` : 'Ajustar cédula'}
      footer={d && (
        <>
          <Button variant="ghost" onClick={quitarTodo} disabled={ocupado || bloqueada || !limpio}>
            <RotateCcw size={14} /> Quitar todos los ajustes
          </Button>
          <Button variant="secondary" onClick={pdf} disabled={ocupado || (bloqueada && sucio)}>
            {ocupado ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
            {sucio ? 'Guardar y descargar PDF' : 'Descargar PDF'}{d.hojas ? ` (${d.hojas} hojas)` : ''}
          </Button>
          <Button onClick={guardar} disabled={ocupado || bloqueada || !sucio}>
            <Save size={14} /> {sucio ? 'Guardar ajustes' : 'Guardado'}
          </Button>
        </>
      )}>
      {!d || !cara ? (
        <div className="py-12 text-center text-gray-400"><Loader2 size={18} className="inline animate-spin mr-2" />Cargando…</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_330px] gap-5">

          {/* ── La cédula ── */}
          <div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {d.caras.map(c => (
                <button key={c} type="button" onClick={() => { setCara(c); setSel(null) }}
                  className={`px-3 py-1.5 rounded-full text-[12px] font-semibold border transition-all ${
                    c === cara ? 'bg-[#1A5CD8] text-white border-[#1A5CD8]' : 'bg-white text-gray-600 border-gray-200 hover:border-[#1A5CD8]/40'}`}>
                  {NOMBRE_CARA[c]}{(aj.mover?.[c] && Object.keys(aj.mover[c]).length > 0) || limpio?.hoja?.[frenteDe(c)] ? ' •' : ''}
                </button>
              ))}
            </div>
            <div tabIndex={0} onKeyDown={teclas}
              className="rounded-2xl bg-gray-100 p-4 sm:p-6 outline-none focus-visible:ring-2 focus-visible:ring-[#1A5CD8]/40"
              aria-label="Vista de la cédula. Escoge un dato y muévelo con las flechas del teclado.">
              <div className="mx-auto" style={{ maxWidth: 560 }}>
                <VistaCedula cara={cara} valores={d.valores} ajustes={aj} qr={d.qr} imagenes={imagenes}
                  editor={bloqueada ? null : { seleccion: sel, onElegir: setSel, onMover: mover }} />
              </div>
            </div>
            <p className="text-[11px] text-gray-500 mt-2">
              Toca un dato, la foto o el QR para escogerlo y arrástralo. Con el teclado: flechas (con Mayús, más rápido).
              El fondo y los rótulos son el diseño: no se mueven.
            </p>
            <p className="text-[11px] text-gray-500 mt-1">
              <strong className="text-gray-700">El PDF trae {d.hojas} hoja{d.hojas !== 1 ? 's' : ''}, una por cara</strong> y en este orden:{' '}
              {d.caras.map(c => NOMBRE_CARA[c]).join(' → ')}. Baja en el visor del PDF para ver las demás.
            </p>
            <div className="mt-3">
              <HojaCara cara={cara} ajustes={aj} copias={Math.max(1, Number(d.cantidad) || 1)} disabled={bloqueada}
                vista={<VistaCedula cara={cara} valores={d.valores} ajustes={aj} qr={d.qr} imagenes={imagenes} />}
                onPuesto={i => cambiarHoja({ p: i })}
                onGirar={() => cambiarHoja({ g: hojaDe(cara, aj).media ? 0 : 180 })} />
            </div>
            {bloqueada && (
              <p className="mt-2 text-[12px] font-semibold text-red-700 flex items-center gap-1">
                <AlertTriangle size={13} /> La compra está anulada: la cédula solo se puede mirar.
              </p>
            )}
            {!d.fotos?.cara?.recorte && (
              <p className="mt-2 text-[12px] text-amber-700 flex items-start gap-1">
                <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                {d.fotos?.cara?.original
                  ? 'La foto está sin recortar: el PDF saldrá con el aviso «NO IMPRIMIR TODAVÍA». Escoge la foto y usa «Editar el recorte a mano» o «Recortar: solo la carita».'
                  : 'Esta cédula no tiene foto: escoge «Foto» y súbela.'}
              </p>
            )}
          </div>

          {/* ── Los controles ── */}
          <div className="space-y-5">
            <div>
              <div className={LABEL}>Qué mover</div>
              <div className="flex flex-wrap gap-1.5">
                {claves.map(k => (
                  <button key={k} type="button" onClick={() => setSel(k)} disabled={bloqueada}
                    className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border transition-all ${
                      k === sel ? 'bg-blue-50 text-[#1A5CD8] border-[#1A5CD8]' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-300'}`}>
                    {NOMBRE_CAMPO[k] || k}{aj.mover?.[cara]?.[k] ? ' •' : ''}
                  </button>
                ))}
              </div>
            </div>

            {sel ? (
              <div className="rounded-xl border border-gray-200 p-3 space-y-3">
                <div className="text-[13px] font-bold text-gray-900">{NOMBRE_CAMPO[sel] || sel}</div>
                <div className="flex items-center gap-4">
                  <div className="grid grid-cols-3 gap-1 w-fit">
                    <span /><BotonPaso icon={ArrowUp} title="Subir" disabled={bloqueada} onClick={() => mover(sel, 0, -pasoY)} /><span />
                    <BotonPaso icon={ArrowLeft} title="A la izquierda" disabled={bloqueada} onClick={() => mover(sel, -pasoX, 0)} />
                    <BotonPaso icon={ArrowDown} title="Bajar" disabled={bloqueada} onClick={() => mover(sel, 0, pasoY)} />
                    <BotonPaso icon={ArrowRight} title="A la derecha" disabled={bloqueada} onClick={() => mover(sel, pasoX, 0)} />
                  </div>
                  <div>
                    <div className={LABEL}>Tamaño</div>
                    <div className="flex items-center gap-1">
                      <BotonPaso icon={Minus} title="Más pequeño" disabled={bloqueada} onClick={() => mover(sel, 0, 0, -PASO_TAMANO)} />
                      <span className="w-14 text-center text-[13px] font-bold text-gray-900 tabular-nums">{Math.round(movido.s * 100)} %</span>
                      <BotonPaso icon={Plus} title="Más grande" disabled={bloqueada} onClick={() => mover(sel, 0, 0, PASO_TAMANO)} />
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500">
                  <span className="tabular-nums">
                    {movido.dx || movido.dy
                      ? [movido.dx ? `${mmTxt(movido.dx * base.mm[0] / 100)} a la ${movido.dx > 0 ? 'derecha' : 'izquierda'}` : '',
                         movido.dy ? `${mmTxt(movido.dy * base.mm[1] / 100)} ${movido.dy > 0 ? 'abajo' : 'arriba'}` : ''].filter(Boolean).join(' · ')
                      : movido.s !== 1 ? 'En su sitio; solo cambió el tamaño' : 'En su sitio de siempre'}
                  </span>
                  {aj.mover?.[cara]?.[sel] && (
                    <button type="button" onClick={() => volverASuSitio(sel)} className="font-semibold text-[#1A5CD8] hover:underline flex items-center gap-1 whitespace-nowrap">
                      <RotateCcw size={11} /> Volver a su sitio
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[12px] text-gray-400 rounded-xl border border-dashed border-gray-200 p-3">
                Escoge qué quieres mover: aquí arriba o tocándolo en la cédula.
              </p>
            )}

            {/* ── Solo para imágenes: brillo, corte y la foto misma ── */}
            {sel && esImagen && (
              <div className="rounded-xl border border-gray-200 p-3 space-y-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="ed-brillo" className={LABEL}>Brillo</label>
                    <span className="text-[12px] font-bold text-gray-900 tabular-nums">{Math.round((movido.b || 1) * 100)} %</span>
                  </div>
                  <input id="ed-brillo" type="range" min={BRILLO_MIN * 100} max={BRILLO_MAX * 100} step={2} disabled={bloqueada}
                    value={Math.round((movido.b || 1) * 100)} onChange={e => retocar(sel, { b: Number(e.target.value) / 100 })}
                    className="w-full accent-[#1A5CD8]" />
                </div>
                <div>
                  <div className={LABEL}>Cortar</div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    {LADOS.map(([k, nombre]) => (
                      <label key={k} className="text-[11px] font-semibold text-gray-600">
                        <span className="flex justify-between"><span>{nombre}</span><span className="tabular-nums text-gray-400">{Math.round(movido[k] || 0)} %</span></span>
                        <input type="range" min={0} max={CORTE_MAX} step={1} disabled={bloqueada} aria-label={`Cortar ${nombre.toLowerCase()}`}
                          value={movido[k] || 0} onChange={e => retocar(sel, { [k]: Number(e.target.value) })}
                          className="w-full accent-[#1A5CD8]" />
                      </label>
                    ))}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1">Para acercar o alejar usa «Tamaño»; para encuadrar, muévela.</p>
                </div>

                <div className="border-t border-gray-100 pt-3 space-y-2">
                  <div className="text-[12px] font-bold text-gray-900">{RANURA[ranura].nombre}</div>
                  <p className="text-[11px] text-gray-500 -mt-1">
                    {propia
                      ? (ranura === 'qr' ? 'Sale la foto del QR que se cargó.' : propia.recorte ? 'Recortada (sin fondo).' : 'Sin recortar todavía.')
                      : RANURA[ranura].sin}
                  </p>
                  {trabajo ? (
                    <p className="text-[12px] font-semibold text-[#1A5CD8] flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> {trabajo}</p>
                  ) : !bloqueada && (
                    <div className="flex flex-wrap gap-1.5">
                      <label className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] cursor-pointer flex items-center gap-1 focus-within:ring-2 focus-within:ring-[#1A5CD8]/40">
                        <Upload size={12} /> {propia ? 'Subir otra foto' : 'Subir foto'}
                        <input type="file" accept="image/*" className="sr-only" onChange={e => { subirOtra(e.target.files?.[0]); e.target.value = '' }} />
                      </label>
                      {ranura !== 'qr' && (
                        <label title="Un PNG sin fondo que ya recortaste a mano. Se pone tal cual."
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] cursor-pointer flex items-center gap-1 focus-within:ring-2 focus-within:ring-[#1A5CD8]/40">
                          <Upload size={12} /> Subir una ya recortada
                          <input type="file" accept="image/png,image/webp" className="sr-only" onChange={e => { subirRecortada(e.target.files?.[0]); e.target.value = '' }} />
                        </label>
                      )}
                      {ranura !== 'qr' && originalDe(ranura) && (
                        <button type="button" onClick={editarRecorte}
                          className="w-full justify-center px-2.5 py-2 rounded-lg text-[12px] font-semibold border border-[#1A5CD8] bg-[#1A5CD8] text-white hover:bg-[#0B1D4F] flex items-center gap-1">
                          <Brush size={13} /> Editar el recorte a mano
                        </button>
                      )}
                      {ranura !== 'qr' && originalDe(ranura) && (ranura === 'huella' ? (
                        <button type="button" onClick={() => recortarDeNuevo('completo')}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] flex items-center gap-1">
                          <Scissors size={12} /> Quitar el fondo de nuevo
                        </button>
                      ) : (
                        <>
                          <button type="button" onClick={() => recortarDeNuevo('')}
                            className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] flex items-center gap-1">
                            <Scissors size={12} /> Recortar: solo la carita
                          </button>
                          <button type="button" onClick={() => recortarDeNuevo('completo')}
                            className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] flex items-center gap-1">
                            <Scissors size={12} /> Recortar: cuerpo completo
                          </button>
                        </>
                      ))}
                      {propia && ranura !== 'cara' && (
                        <button type="button" onClick={quitarFoto}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border border-gray-200 bg-white text-red-600 hover:border-red-300 flex items-center gap-1">
                          <Trash2 size={12} /> Quitar
                        </button>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-gray-500">Cambiar la foto queda guardado de una vez. El brillo, el corte y la posición, cuando guardes los ajustes.</p>
                </div>
              </div>
            )}

            {Object.keys(base.textos).length > 0 && (
              <div>
                <div className={LABEL}>Textos de esta cara</div>
                <div className="space-y-2">
                  {Object.keys(base.textos).map(k => {
                    const cambiado = k in aj.textos
                    return (
                      <div key={k}>
                        <div className="flex items-center justify-between">
                          <label htmlFor={`txt-${k}`} className="text-[11px] font-semibold text-gray-600">{NOMBRE_CAMPO[k] || k}</label>
                          {cambiado && (
                            <button type="button" onClick={() => cambiarTexto(k, d.valores[k] || '')}
                              className="text-[11px] font-semibold text-[#1A5CD8] hover:underline flex items-center gap-1"
                              title={`Decía: ${d.valores[k] || '(vacío)'}`}>
                              <RotateCcw size={11} /> Como estaba
                            </button>
                          )}
                        </div>
                        <Input id={`txt-${k}`} value={cambiado ? aj.textos[k] : (d.valores[k] || '')} maxLength={TEXTO_MAX}
                          disabled={bloqueada} onFocus={() => setSel(k)}
                          onChange={e => cambiarTexto(k, e.target.value)}
                          className={cambiado ? 'border-amber-300 bg-amber-50/50' : ''} />
                      </div>
                    )
                  })}
                </div>
                <p className="text-[11px] text-gray-500 mt-2">
                  Se imprime tal cual lo escribas (mayúsculas incluidas). Cambia solo esta cédula: los datos de la mascota y del cliente no se tocan.
                  {base.textos.contacto ? ' Si corriges el número de contacto, el QR se actualiza al guardar.' : ''}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
      {recortar && (
        <EditorRecorte foto={recortar.foto} recorte={recortar.recorte} encuadre={recortar.encuadre}
          automatico={modo => recortarEnOrbit(recortar.foto, recortar.ranura === 'huella' ? 'completo' : modo, true)}
          vista={url => (
            <VistaCedula cara={cara} valores={d.valores} ajustes={aj} qr={d.qr}
              imagenes={{ ...imagenes, [recortar.ranura]: { url, recortada: true } }} />
          )}
          onGuardar={guardarRecorte} onClose={() => setRecortar(null)} />
      )}
    </Modal>
  )
}
