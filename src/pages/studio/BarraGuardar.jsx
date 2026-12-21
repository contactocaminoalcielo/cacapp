// Barra flotante de guardado: aparece solo cuando hay cambios sin guardar.
// La comparten Agentes y Diseños para que guardar se sienta igual en los dos.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function BarraGuardar({ sucio, onGuardar, onDescartar }) {
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const [hecho, setHecho] = useState('')

  async function guardar() {
    setOcupado(true); setError('')
    try {
      const r = await onGuardar()
      setHecho(r?.origen === 'equipo' ? 'Guardado en este equipo' : 'Guardado')
      setTimeout(() => setHecho(''), 2600)
    } catch (e) {
      setError(e.message || 'No se pudo guardar')
    } finally { setOcupado(false) }
  }

  const visible = sucio || !!hecho || !!error
  return (
    // Va por portal al <body>: la página vive dentro de un contenedor animado
    // (transform) y con overflow propio, y ahí dentro ni `fixed` ni `sticky`
    // se miden contra la ventana. Desde el body, `fixed` sí es la ventana.
    createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-40 lg:pl-[240px]">
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="flex justify-center px-4">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl px-4 py-2.5 text-white shadow-2xl"
            style={{ background: '#0B1D4F', pointerEvents: 'auto', border: '1px solid rgba(255,255,255,.12)' }}>
            <span role="status" className="flex items-center gap-2 text-[13px] font-semibold">
              {error ? <span role="alert" className="text-red-300">{error}</span>
                : sucio ? <><span className="h-2 w-2 rounded-full bg-[#F5C842]" /> Cambios sin guardar</>
                : <><Check size={15} className="text-emerald-400" /> {hecho}</>}
            </span>
            {sucio && <>
              <button type="button" onClick={onDescartar} disabled={ocupado}
                className="min-h-9 cursor-pointer rounded-lg px-3 text-[12.5px] font-bold text-white/75 hover:bg-white/10 hover:text-white disabled:opacity-50">Descartar</button>
              <Button variant="gold" size="sm" className="h-9 px-4 text-[12.5px]" onClick={guardar} disabled={ocupado}>
                {ocupado && <Loader2 size={14} className="animate-spin" />} Guardar
              </Button>
            </>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
    </div>,
    document.body)
  )
}
