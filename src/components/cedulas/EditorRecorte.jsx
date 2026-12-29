// Acomodar a mano el recorte de la foto de una cédula (David, 29-dic-2026: «que
// no quite ojos, que no recorte cara… debería dejar acomodar o editar el recorte»).
//
// Se trabaja SIEMPRE sobre la foto original: lo que el recorte quitó se ve en
// tenue y se puede devolver con el pincel. La silueta va en un lienzo aparte
// (solo su transparencia), así que borrar nunca daña la foto.
//
// Sale un PNG ajustado a la mascota y su `encuadre` (en qué parte de la foto
// iba, 0-1): con eso, al volver a abrirlo sigue desde donde quedó.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useConfirm } from '@/contexts/ConfirmContext'
import { Brush, Circle, Eraser, Hand, ImageIcon, Loader2, Maximize, Minus, PawPrint, Plus, Save, Undo2 } from 'lucide-react'

const LADO_TRABAJO = 1400      // lado mayor con el que se edita
const LADO_SALIDA = 1000       // el mismo de orbit-recorte: impreso sobra
const PASOS = 15               // cuántas veces se puede deshacer
const ZOOM_MAX = 8
const entre = (n, a, b) => Math.min(b, Math.max(a, n))

function lienzo(w, h) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h))
  return c
}
function copia(c) {
  const n = lienzo(c.width, c.height)
  n.getContext('2d').drawImage(c, 0, 0)
  return n
}

/** Recuadro de lo que se ve de la silueta, o null si no queda nada. */
function caja(silueta) {
  const { width: w, height: h } = silueta
  const px = silueta.getContext('2d').getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** La foto con la silueta puesta, ajustada a lo que se ve. */
function armar(foto, silueta) {
  const c = caja(silueta)
  if (!c) return null
  const k = Math.min(1, LADO_SALIDA / Math.max(c.w, c.h))
  const out = lienzo(c.w * k, c.h * k), g = out.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(foto, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height)
  g.globalCompositeOperation = 'destination-in'
  g.drawImage(silueta, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height)
  const { width: W, height: H } = silueta
  return { lienzo: out, encuadre: { x: c.x / W, y: c.y / H, w: c.w / W, h: c.h / H } }
}

function Herramienta({ icon: Icon, activo, children, ...p }) {
  return (
    <button type="button" aria-pressed={activo} {...p}
      className={`px-2.5 h-9 rounded-lg text-[12px] font-semibold border flex items-center gap-1.5 disabled:opacity-40 ${
        activo ? 'bg-[#1A5CD8] text-white border-[#1A5CD8]' : 'bg-white text-gray-700 border-gray-200 hover:border-[#1A5CD8]'}`}>
      <Icon size={14} />{children}
    </button>
  )
}

const AYUDA = {
  devolver: 'Pasa el pincel por lo que falta (un ojo, una oreja): vuelve tal como está en la foto.',
  borrar: 'Pasa el pincel por lo que sobra.',
  ovalo: 'Arrastra de una esquina a la otra alrededor de la cara: queda solo lo de adentro.',
  mover: 'Arrastra para moverte por la foto. Con la rueda del mouse acercas y alejas.',
}

/**
 * `foto`: Blob de la original. `recorte` + `encuadre`: lo que se había editado
 * antes (opcional). `automatico(modo)`: pide la silueta al servidor y devuelve un
 * PNG del tamaño de la foto. `vista(url)`: cómo se ve en la cédula.
 * `onGuardar(blob, encuadre)`: lanza si no se pudo.
 */
export default function EditorRecorte({ foto: blobFoto, recorte = null, encuadre = null, automatico, vista, onGuardar, onClose }) {
  const { confirm } = useConfirm()
  const pantalla = useRef(null)
  const [area, setArea] = useState(null)          // estado y no ref: el modal monta su contenido después
  const foto = useRef(null), silueta = useRef(null)
  const ver = useRef({ z: 1, x: 0, y: 0 })        // zoom y corrimiento, en píxeles de pantalla
  const gesto = useRef(null), puntero = useRef(null), cuadro = useRef(0)
  const [pasos, setPasos] = useState([])
  const [herr, setHerr] = useState('devolver')
  const [grosor, setGrosor] = useState(60)
  const [ocupado, setOcupado] = useState('Abriendo la foto…')
  const [error, setError] = useState('')
  const [previa, setPrevia] = useState(null)
  const cambiado = useRef(false)

  // ── Pintar la pantalla ──
  const escala = useCallback(() => {
    const c = pantalla.current, f = foto.current
    return c && f ? Math.min(c.width / f.width, c.height / f.height) * ver.current.z : 1
  }, [])
  const origen = useCallback(() => {
    const c = pantalla.current, f = foto.current, k = escala()
    return [(c.width - f.width * k) / 2 + ver.current.x, (c.height - f.height * k) / 2 + ver.current.y]
  }, [escala])

  const pintar = useCallback(() => {
    cancelAnimationFrame(cuadro.current)
    cuadro.current = requestAnimationFrame(() => {
      const c = pantalla.current, f = foto.current, s = silueta.current
      if (!c || !f || !s) return
      const g = c.getContext('2d'), k = escala(), [ox, oy] = origen()
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = '#E9E4D6'
      g.fillRect(0, 0, c.width, c.height)
      g.setTransform(k, 0, 0, k, ox, oy)
      g.globalAlpha = 0.28                       // lo que está quitado, en tenue
      g.drawImage(f, 0, 0)
      g.globalAlpha = 1
      const capa = pintar.capa?.width === f.width && pintar.capa.height === f.height ? pintar.capa : (pintar.capa = lienzo(f.width, f.height))
      const q = capa.getContext('2d')
      q.globalCompositeOperation = 'copy'; q.drawImage(s, 0, 0)
      q.globalCompositeOperation = 'source-in'; q.drawImage(f, 0, 0)
      g.drawImage(capa, 0, 0)
      const a = gesto.current
      g.lineWidth = 2 / k; g.strokeStyle = '#1A5CD8'
      if (a?.tipo === 'ovalo') {
        g.beginPath()
        g.ellipse((a.x0 + a.x) / 2, (a.y0 + a.y) / 2, Math.abs(a.x - a.x0) / 2, Math.abs(a.y - a.y0) / 2, 0, 0, Math.PI * 2)
        g.stroke()
      } else if (puntero.current && puntero.current.radio) {
        g.beginPath(); g.arc(puntero.current.x, puntero.current.y, puntero.current.radio / k, 0, Math.PI * 2); g.stroke()
      }
    })
  }, [escala, origen])

  // ── La vista en la cédula: se rehace al soltar, no en cada movimiento ──
  const refrescar = useCallback(() => {
    pintar()
    const r = foto.current && silueta.current ? armar(foto.current, silueta.current) : null
    setPrevia(r ? r.lienzo.toDataURL('image/png') : null)
  }, [pintar])

  /** Acerca la vista a lo recortado, con aire alrededor para ver qué falta. */
  const enfocar = useCallback(() => {
    const c = pantalla.current, f = foto.current, b = silueta.current && caja(silueta.current)
    if (!c || !f || !b) return
    const k = Math.min(c.width / f.width, c.height / f.height)
    const z = entre(Math.min(c.width / (b.w * k), c.height / (b.h * k)) * 0.62, 1, ZOOM_MAX)
    ver.current = z === 1 ? { z, x: 0, y: 0 }
      : { z, x: (f.width / 2 - b.x - b.w / 2) * k * z, y: (f.height / 2 - b.y - b.h / 2) * k * z }
  }, [])

  const recordar = () => {
    const antes = copia(silueta.current)
    setPasos(p => [...p.slice(1 - PASOS), antes])
    cambiado.current = true
  }
  function deshacer() {
    if (!pasos.length || ocupado) return
    silueta.current = pasos[pasos.length - 1]
    setPasos(p => p.slice(0, -1))
    refrescar()
  }

  // ── Punto de partida: lo editado antes, o la silueta automática ──
  const pedir = useCallback(async modo => {
    const im = await createImageBitmap(await automatico(modo))
    const s = lienzo(foto.current.width, foto.current.height)
    s.getContext('2d').drawImage(im, 0, 0, s.width, s.height)
    return s
  }, [automatico])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      try {
        const im = await createImageBitmap(blobFoto, { imageOrientation: 'from-image' })
        if (!vivo) return
        const k = Math.min(1, LADO_TRABAJO / Math.max(im.width, im.height))
        const f = lienzo(im.width * k, im.height * k)
        f.getContext('2d').drawImage(im, 0, 0, f.width, f.height)
        foto.current = f
        silueta.current = lienzo(f.width, f.height)
        pintar()
        if (recorte && encuadre) {
          const r = await createImageBitmap(recorte)
          silueta.current.getContext('2d').drawImage(r, encuadre.x * f.width, encuadre.y * f.height, encuadre.w * f.width, encuadre.h * f.height)
        } else {
          setOcupado('Buscando a la mascota…')
          const s = await pedir('')
          if (!vivo) return
          silueta.current = s
        }
      } catch (e) {
        if (!vivo) return
        if (!foto.current) setError('No se pudo abrir la foto original.')
        else { setError(`${e.message} Puedes hacerlo a mano: encierra la cara con el óvalo.`); setHerr('ovalo') }
      }
      if (vivo) { setOcupado(''); enfocar(); refrescar() }
    })()
    return () => { vivo = false; cancelAnimationFrame(cuadro.current) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function reemplazar(modo) {
    setError(''); setOcupado('Buscando a la mascota…')
    try {
      const s = await pedir(modo)
      recordar()
      silueta.current = s
      refrescar()
    } catch (e) { setError(e.message) } finally { setOcupado('') }
  }
  function fotoEntera() {
    recordar()
    const g = silueta.current.getContext('2d')
    g.fillRect(0, 0, silueta.current.width, silueta.current.height)
    refrescar()
  }

  // ── El lienzo sigue el tamaño de su espacio ──
  useEffect(() => {
    const el = area
    if (!el) return
    const medir = () => {
      const r = el.getBoundingClientRect(), d = window.devicePixelRatio || 1
      pantalla.current.width = Math.max(1, Math.round(r.width * d))
      pantalla.current.height = Math.max(1, Math.round(r.height * d))
      pintar()
    }
    const ob = new ResizeObserver(medir)
    ob.observe(el); medir()
    // React pone `wheel` como pasivo: así sí se puede frenar el scroll del modal.
    const rueda = e => { e.preventDefault(); acercar(e.deltaY < 0 ? 1.15 : 1 / 1.15, e) }
    el.addEventListener('wheel', rueda, { passive: false })
    return () => { ob.disconnect(); el.removeEventListener('wheel', rueda) }
  }, [area]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Posición del puntero en píxeles de pantalla y de la foto. */
  function donde(e) {
    const c = pantalla.current, r = c.getBoundingClientRect()
    const px = (e.clientX - r.left) * (c.width / r.width), py = (e.clientY - r.top) * (c.height / r.height)
    const k = escala(), [ox, oy] = origen()
    return { px, py, x: (px - ox) / k, y: (py - oy) / k }
  }
  function acercar(factor, e = null) {
    if (!foto.current) return
    const c = pantalla.current, v = ver.current
    const p = e ? donde(e) : { px: c.width / 2, py: c.height / 2 }
    const z = entre(v.z * factor, 1, ZOOM_MAX), f = z / v.z
    const dx = p.px - c.width / 2, dy = p.py - c.height / 2
    // El punto bajo el puntero se queda quieto.
    ver.current = z === 1 ? { z, x: 0, y: 0 } : { z, x: dx - (dx - v.x) * f, y: dy - (dy - v.y) * f }
    pintar()
  }

  /** Un trazo con borde blando entre dos puntos (radio en píxeles de la foto). */
  function trazo(a, b, radio) {
    const g = silueta.current.getContext('2d')
    g.save()
    g.globalCompositeOperation = herr === 'borrar' ? 'destination-out' : 'source-over'
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, radio * 0.25)))
    for (let i = 1; i <= n; i++) {
      const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n
      const d = g.createRadialGradient(x, y, radio * 0.55, x, y, radio)
      d.addColorStop(0, 'rgba(0,0,0,1)'); d.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = d
      g.fillRect(x - radio, y - radio, radio * 2, radio * 2)
    }
    g.restore()
  }

  const conPincel = herr === 'devolver' || herr === 'borrar'
  const radioPantalla = () => (grosor / 2) * (window.devicePixelRatio || 1)

  function bajar(e) {
    if (ocupado || !foto.current || (e.pointerType === 'mouse' && e.button !== 0) || gesto.current) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const p = donde(e)
    if (herr === 'mover') { gesto.current = { tipo: 'mover', id: e.pointerId, ...p }; return }
    if (herr === 'ovalo') { gesto.current = { tipo: 'ovalo', id: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y }; return }
    recordar()
    gesto.current = { tipo: 'pincel', id: e.pointerId, x: p.x, y: p.y }
    trazo(p, p, radioPantalla() / escala())
    puntero.current = { ...p, radio: radioPantalla() }
    pintar()
  }
  function arrastrar(e) {
    if (!foto.current) return
    const p = donde(e), a = gesto.current
    puntero.current = conPincel ? { ...p, radio: radioPantalla() } : null
    if (a && a.id === e.pointerId) {
      if (a.tipo === 'mover') {
        ver.current = { ...ver.current, x: ver.current.x + p.px - a.px, y: ver.current.y + p.py - a.py }
        a.px = p.px; a.py = p.py
      } else {
        if (a.tipo === 'pincel') trazo(a, p, radioPantalla() / escala())
        a.x = p.x; a.y = p.y
      }
    }
    pintar()
  }
  function soltar(e) {
    const a = gesto.current
    if (!a || a.id !== e.pointerId) return
    gesto.current = null
    if (a.tipo === 'ovalo') {
      const rx = Math.abs(a.x - a.x0) / 2, ry = Math.abs(a.y - a.y0) / 2
      if (e.type === 'pointercancel' || rx < 12 || ry < 12) return pintar()
      const vacia = !caja(silueta.current)
      recordar()
      // Óvalo de borde blando, del mismo tamaño de la foto.
      const o = lienzo(silueta.current.width, silueta.current.height), g = o.getContext('2d')
      g.translate((a.x + a.x0) / 2, (a.y + a.y0) / 2); g.scale(rx, ry)
      const d = g.createRadialGradient(0, 0, 0.88, 0, 0, 1)
      d.addColorStop(0, 'rgba(0,0,0,1)'); d.addColorStop(1, 'rgba(0,0,0,0)')
      g.fillStyle = d; g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill()
      if (vacia) silueta.current = o
      else {
        const s = silueta.current.getContext('2d')
        s.save(); s.globalCompositeOperation = 'destination-in'; s.drawImage(o, 0, 0); s.restore()
      }
    }
    if (a.tipo !== 'mover') refrescar()
  }

  function teclas(e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); deshacer() }
  }

  async function guardar() {
    const r = armar(foto.current, silueta.current)
    if (!r) return setError('No queda nada en el recorte. Devuelve la cara con el pincel o encierra con el óvalo.')
    setError(''); setOcupado('Guardando…')
    try {
      const blob = await new Promise(ok => r.lienzo.toBlob(ok, 'image/png'))
      if (!blob) throw new Error('No se pudo armar la imagen.')
      await onGuardar(blob, r.encuadre)
    } catch (e) { setError(e.message); setOcupado('') }
  }
  async function cerrar() {
    if (ocupado === 'Guardando…') return
    if (cambiado.current && !(await confirm('Se pierde lo que cambiaste en el recorte.',
      { title: '¿Cerrar sin guardar?', variant: 'danger', confirmLabel: 'Cerrar sin guardar' }))) return
    onClose()
  }

  const quieto = !!ocupado || !foto.current
  return (
    <Modal open onClose={cerrar} maxWidth="max-w-5xl" title="Editar el recorte"
      footer={<>
        <Button variant="ghost" onClick={deshacer} disabled={quieto || !pasos.length}><Undo2 size={14} /> Deshacer</Button>
        <Button onClick={guardar} disabled={quieto || !previa}><Save size={14} /> Guardar recorte</Button>
      </>}>
      <div onKeyDown={teclas} className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_280px] gap-5">
        <div>
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <Herramienta icon={Brush} activo={herr === 'devolver'} disabled={quieto} onClick={() => setHerr('devolver')}>Devolver</Herramienta>
            <Herramienta icon={Eraser} activo={herr === 'borrar'} disabled={quieto} onClick={() => setHerr('borrar')}>Borrar</Herramienta>
            <Herramienta icon={Circle} activo={herr === 'ovalo'} disabled={quieto} onClick={() => setHerr('ovalo')}>Óvalo</Herramienta>
            <Herramienta icon={Hand} activo={herr === 'mover'} disabled={quieto} onClick={() => setHerr('mover')}>Mover</Herramienta>
            <span className="flex-1" />
            <Herramienta icon={Minus} aria-label="Alejar" title="Alejar" disabled={quieto} onClick={() => acercar(1 / 1.4)} />
            <Herramienta icon={Plus} aria-label="Acercar" title="Acercar" disabled={quieto} onClick={() => acercar(1.4)} />
            <Herramienta icon={Maximize} aria-label="Ver toda la foto" title="Ver toda la foto" disabled={quieto}
              onClick={() => { ver.current = { z: 1, x: 0, y: 0 }; pintar() }} />
          </div>
          <div ref={setArea} className="relative rounded-xl overflow-hidden border border-gray-200" style={{ height: 'min(56vh, 560px)' }}>
            <canvas ref={pantalla} aria-label="Foto original con el recorte encima"
              onPointerDown={bajar} onPointerMove={arrastrar} onPointerUp={soltar} onPointerCancel={soltar}
              onPointerLeave={() => { if (!gesto.current) { puntero.current = null; pintar() } }}
              className="absolute inset-0 w-full h-full"
              style={{ touchAction: 'none', cursor: conPincel ? 'none' : herr === 'mover' ? 'grab' : 'crosshair' }} />
            {ocupado && (
              <div className="absolute inset-0 bg-white/60 flex items-center justify-center text-[13px] font-semibold text-[#1A5CD8]">
                <Loader2 size={16} className="animate-spin mr-2" />{ocupado}
              </div>
            )}
          </div>
          <p className="text-[12px] text-gray-600 mt-2">{AYUDA[herr]}</p>
          {error && <p role="alert" className="text-[12px] font-semibold text-red-700 mt-1">{error}</p>}
        </div>
        <div className="space-y-4">
          {conPincel && (
            <label className="block text-[12px] font-semibold text-gray-600">
              Tamaño del pincel
              <input type="range" min={10} max={200} value={grosor} onChange={e => setGrosor(Number(e.target.value))} className="w-full accent-[#1A5CD8]" />
            </label>
          )}
          <div>
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Empezar de nuevo con</div>
            <div className="flex flex-wrap gap-1.5">
              <Herramienta icon={PawPrint} disabled={quieto} onClick={() => reemplazar('')}>Solo la carita</Herramienta>
              <Herramienta icon={PawPrint} disabled={quieto} onClick={() => reemplazar('completo')}>Cuerpo completo</Herramienta>
              <Herramienta icon={ImageIcon} disabled={quieto} onClick={fotoEntera}>La foto entera</Herramienta>
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-1">Así queda</div>
            {previa ? vista(previa) : <p className="text-[12px] text-gray-400">Todavía no hay nada recortado.</p>}
          </div>
        </div>
      </div>
    </Modal>
  )
}
