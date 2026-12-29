import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import CasillaDatos from '@/components/CasillaDatos'
import { aceptarAlcance } from '@/lib/permisoFotos.mjs'

export default function PermisoFotos({ mascota, alcance, aceptado, cancelar, confirmar, elegir }) {
  const dialogo = useRef(null)
  const [acepta, setAcepta] = useState(!!aceptado)
  const medios = alcance.piezas.map(t => t === 'VIDEO' ? 'la película' : 'el Short').join(' y ')
  useEffect(() => {
    const el = dialogo.current
    el.showModal()
    const scroll = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { el.close(); document.body.style.overflow = scroll }
  }, [])
  return <dialog ref={dialogo} aria-labelledby="titulo-permiso-fotos" onCancel={e => {e.preventDefault(); cancelar()}}
    className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-3xl bg-[#FFFCF6] p-0 text-[#243F32] shadow-xl backdrop:bg-black/45">
    <div className="flex max-h-[94dvh] flex-col">
      <div className="flex items-center justify-between gap-2 px-5 pt-3">
        <h2 id="titulo-permiso-fotos" className="font-serif text-[23px] leading-tight">Las fotos de {mascota}</h2>
        <button type="button" onClick={cancelar} aria-label="Cerrar sin guardar" className="cac-foco flex h-11 w-11 shrink-0 items-center justify-center"><X size={20}/></button>
      </div>
      <div className="overflow-y-auto overscroll-contain space-y-2.5 px-4 py-2">
        <p className="text-sm font-bold leading-5">Antes de subir fotos, necesitamos tu autorización para:</p>
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-5">
          <li>Usar las fotos para elaborar los recuerdos de {mascota}.</li>
          {alcance.ig && <li>Publicar su memorial en Instagram. Será público en @memorialcaminoalcielo, sin personas ni datos familiares.</li>}
          {medios && <li>{alcance.publico ? 'Publicar' : 'Subir como video oculto'} {medios} en el canal de YouTube de Camino al Cielo. {alcance.publico ? 'Cualquiera podrá encontrar y compartir' : 'Quien tenga el enlace podrá ver y compartir'} las fotos, el nombre de tu mascota y las dedicatorias.</li>}
        </ul>
        <p className="text-sm leading-5">Si en las fotos aparecen personas, {medios ? 'podrán verse en los videos de YouTube y ' : ''}confirmas que tienes su permiso para estos usos.</p>
        <CasillaDatos tono="portal" checked={acepta} onChange={setAcepta}
          textoTitular={`Acepto todo lo anterior y autorizo a Camino al Cielo a tratar mis datos y usar${alcance.ig || medios ? ' y publicar' : ''} estas imágenes, conforme a la`} />
      </div>
      <div className="border-t border-[#E3DDCE] px-5 py-3">
        <button type="button" className="cac-foco w-full rounded-2xl bg-[#315F49] py-3.5 text-[15px] font-bold text-white disabled:opacity-50"
          disabled={!acepta && !aceptado} onClick={() => { dialogo.current.close(); confirmar(acepta ? aceptarAlcance(alcance) : null) }}>
          {aceptado && !acepta ? 'Retirar mi autorización' : elegir ? 'Aceptar y elegir fotos' : 'Aceptar'}
        </button>
      </div>
    </div>
  </dialog>
}
