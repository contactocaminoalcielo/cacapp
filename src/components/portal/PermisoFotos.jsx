import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import CasillaDatos from '@/components/CasillaDatos'
import { VERSION } from '@/lib/privacidad'
import { permisoFotos } from '@/lib/permisoFotos.mjs'

function Canal({ titulo, descripcion, opcion, valor, cambiar }) {
  return <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${valor ? 'border-[#315F49] bg-[#ECF4ED]' : 'border-[#DDD6C9] bg-white'}`}>
    <input className="cac-foco mt-0.5 h-5 w-5 shrink-0 accent-[#315F49]" type="checkbox"
      checked={!!valor} onChange={e => cambiar(e.target.checked)} />
    <span><span className="block text-sm font-bold">{opcion} · {titulo}</span>
      <span className="mt-1 block text-[13px] leading-5 text-[#5C554C]">{descripcion}</span>
    </span>
  </label>
}

export default function PermisoFotos({ mascota, alcance, anterior, cancelar, confirmar, elegir }) {
  const dialogo = useRef(null)
  const [valor, setValor] = useState(() => anterior?.clave === alcance.clave ? anterior : {clave: alcance.clave})
  const permiso = permisoFotos(alcance,valor,VERSION)
  const medios = alcance.piezas.map(t => t === 'VIDEO' ? 'la película' : 'el Short').join(' y ')
  useEffect(() => {
    const el = dialogo.current
    el.showModal()
    const scroll = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { el.close(); document.body.style.overflow = scroll }
  }, [])
  const total = 1 + Number(alcance.ig) + Number(!!medios)
  const marcadas = Number(!!valor.uso) + Number(!!valor.ig) + Number(!!valor.yt)
  const cambiar = canal => v => setValor(p => ({...p,[canal]:v}))
  return <dialog ref={dialogo} aria-labelledby="titulo-permiso-fotos" onCancel={e => {e.preventDefault(); cancelar()}}
    className="m-auto w-[calc(100%-1.5rem)] max-w-md rounded-3xl bg-[#FFFCF6] p-0 text-[#243F32] shadow-xl backdrop:bg-black/45">
    <div className="flex max-h-[94dvh] flex-col">
      <div className="flex items-center justify-between gap-2 px-5 pt-3">
        <h2 id="titulo-permiso-fotos" className="font-serif text-[23px] leading-tight">Las fotos de {mascota}</h2>
        <button type="button" onClick={cancelar} aria-label="Cerrar sin guardar" className="cac-foco flex h-11 w-11 shrink-0 items-center justify-center"><X size={20}/></button>
      </div>
      <div className="overflow-y-auto overscroll-contain space-y-2.5 px-4 py-2">
        <p className="text-sm leading-5">{alcance.ig || medios ? 'Para elegir fotos, confirma cada permiso. Puedes cerrar y continuar con otros recuerdos.' : 'Esta autorización no permite publicar en redes.'}</p>
        {alcance.ig && <Canal titulo="Memorial en Instagram" valor={valor.ig} cambiar={cambiar('ig')} opcion="Autorizo publicar"
          descripcion="Será público en @memorialcaminoalcielo, sin personas ni datos familiares."/>}
        {medios && <Canal titulo={`YouTube · ${medios}`} valor={valor.yt} cambiar={cambiar('yt')}
          opcion={alcance.publico ? 'Autorizo publicar' : 'Autorizo subir como oculto'}
          descripcion={`${alcance.publico ? 'Cualquiera podrá encontrar y compartir' : 'Quien tenga el enlace podrá ver y compartir'} las fotos, el nombre de tu mascota y las dedicatorias en el canal de Camino al Cielo.`}/>}
        <CasillaDatos tono="portal" checked={valor.uso} onChange={uso => setValor(v => ({...v,uso}))}
          textoTitular={'Autorizo a Camino al Cielo a tratar mis datos y usar estas imágenes para elaborar mis recuerdos, conforme a la'} />
      </div>
      <div className="border-t border-[#E3DDCE] px-5 py-3">
        {!permiso && <p className="mb-2 text-[13px]" role="status">{marcadas} de {total} permisos · Desliza para revisar los detalles</p>}
        <button type="button" className="cac-foco w-full rounded-2xl bg-[#315F49] py-3.5 text-[15px] font-bold text-white disabled:opacity-50"
          disabled={!permiso} onClick={() => { if (permiso) { dialogo.current.close(); confirmar(valor) } }}>
          {elegir ? 'Confirmar y elegir fotos' : 'Guardar mi decisión'}
        </button>
      </div>
    </div>
  </dialog>
}
