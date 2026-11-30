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
import VistaCedula, { NOMBRE_CARA } from '@/components/cedulas/VistaCedula'
import { ARTE, clavesDe, limpiarAjustes, TOPE_MOVER, ESCALA_MIN, ESCALA_MAX, TEXTO_MAX } from '@/lib/cedulaArte'
import { datosCedula, guardarAjustesCedula, NOMBRE_CAMPO } from '@/lib/cedulasOrbit'
import { descargarCedula, urlFirmada } from '@/lib/comprasRecordatorios'
import {
  ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Minus, Plus, RotateCcw, Save, FileDown, Loader2, AlertTriangle,
} from 'lucide-react'

const LABEL = 'text-[11px] font-bold text-gray-500 uppercase tracking-wider block mb-1'
const PASO_MM = 0.25           // lo que mueve un clic o una flecha
const PASO_TAMANO = 0.02       // 2 % por clic
const entre = (n, a, b) => Math.min(b, Math.max(a, n))
const borrador = aj => ({ textos: { ...(aj?.textos || {}) }, mover: JSON.parse(JSON.stringify(aj?.mover || {})) })
const mmTxt = n => `${Math.abs(n).toFixed(1).replace('.', ',')} mm`

function BotonPaso({ icon: Icon, onClick, title, disabled }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} disabled={disabled}
      className="w-11 h-11 rounded-lg border border-gray-200 bg-white flex items-center justify-center text-gray-700 hover:border-[#1A5CD8] hover:text-[#1A5CD8] active:scale-95 transition-all disabled:opacity-40">
      <Icon size={16} />
    </button>
  )
}

export default function EditorCedula({ compraId, itemId, titulo = '', onClose, onGuardado }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [d, setD]       = useState(null)
  const [aj, setAj]     = useState({ textos: {}, mover: {} })
  const [cara, setCara] = useState(null)
  const [sel, setSel]   = useState(null)
  const [fotos, setFotos] = useState({ foto: null, recorte: null })
  const [ocupado, setOcupado] = useState(false)

  function recibir(r) {
    setD(r); setAj(borrador(r.ajustes))
    setCara(c => (c && r.caras.includes(c) ? c : r.caras[0]))
  }

  useEffect(() => {
    let vivo = true
    datosCedula(compraId, itemId).then(async r => {
      if (!vivo) return
      recibir(r)
      const [foto, recorte] = await Promise.all([urlFirmada(r.fotos?.original), urlFirmada(r.fotos?.recorte)])
      if (vivo) setFotos({ foto, recorte })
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
        dx: entre(act.dx + ddx, -TOPE_MOVER, TOPE_MOVER),
        dy: entre(act.dy + ddy, -TOPE_MOVER, TOPE_MOVER),
        s:  entre(act.s + ds, ESCALA_MIN, ESCALA_MAX),
      }
      return { ...p, mover: { ...p.mover, [cara]: { ...(p.mover?.[cara] || {}), [clave]: nuevo } } }
    })
  }
  const pasoX = base ? (PASO_MM / base.mm[0]) * 100 : 0
  const pasoY = base ? (PASO_MM / base.mm[1]) * 100 : 0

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
    try { await descargarCedula(compraId, itemId, d.fotos?.original || null) }
    catch (e) { await showAlert(e.message, { title: 'No se pudo generar la cédula' }) }
    finally { setOcupado(false) }
  }

  async function quitarTodo() {
    const ok = await confirm('La cédula vuelve a como la arma Orbit: se pierden los textos cambiados y lo que se movió. Queda aplicado cuando guardes.',
      { title: '¿Quitar todos los ajustes?', confirmLabel: 'Quitar ajustes' })
    if (ok) { setAj({ textos: {}, mover: {} }); setSel(null) }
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
            {sucio ? 'Guardar y descargar PDF' : 'Descargar PDF'}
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
                  {NOMBRE_CARA[c]}{aj.mover?.[c] && Object.keys(aj.mover[c]).length > 0 ? ' •' : ''}
                </button>
              ))}
            </div>
            <div tabIndex={0} onKeyDown={teclas}
              className="rounded-2xl bg-gray-100 p-4 sm:p-6 outline-none focus-visible:ring-2 focus-visible:ring-[#1A5CD8]/40"
              aria-label="Vista de la cédula. Escoge un dato y muévelo con las flechas del teclado.">
              <div className="mx-auto" style={{ maxWidth: 560 }}>
                <VistaCedula cara={cara} valores={d.valores} ajustes={aj} qr={d.qr}
                  datos={{ foto: fotos.foto, recorte: fotos.recorte }}
                  editor={bloqueada ? null : { seleccion: sel, onElegir: setSel, onMover: mover }} />
              </div>
            </div>
            <p className="text-[11px] text-gray-500 mt-2">
              Toca un dato, la foto o el QR para escogerlo y arrástralo. Con el teclado: flechas (con Mayús, más rápido).
              El fondo y los rótulos son el diseño: no se mueven.
            </p>
            {bloqueada && (
              <p className="mt-2 text-[12px] font-semibold text-red-700 flex items-center gap-1">
                <AlertTriangle size={13} /> La compra está anulada: la cédula solo se puede mirar.
              </p>
            )}
            {!d.fotos?.recorte && (
              <p className="mt-2 text-[12px] text-amber-700 flex items-start gap-1">
                <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
                {d.fotos?.original ? 'La foto está sin recortar: el PDF saldrá con el aviso «NO IMPRIMIR TODAVÍA».' : 'Esta cédula no tiene foto.'}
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
    </Modal>
  )
}
