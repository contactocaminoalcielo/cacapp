import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react'
import { orbitApiBlob } from '@/lib/orbitApi'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ANCHO, ALTO, CORAZON, FOTO_ANCHO, FOTO_ALTO } from '../../../orbit-backend/src/memopet-geometria.js'
import { ANCHO_A4, ALTO_A4, POR_HOJA, MAX_COPIAS, TOPE_FOTO, BASE_ROTULO, puestoEnHoja } from '../../../orbit-backend/src/memopet-hoja.js'

const contar = (n, uno, varios) => n+' '+(n===1 ? uno : varios)
const buscar = s => s.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu,'')
const sumar = items => items.reduce((n,i) => n+i.copias,0)

// Una imagen por versión visible, aunque ocupe varios puestos de esta hoja.
// Nunca se carga el original del cliente ni se compone el PDF al seleccionar.
function Fotos({ pedido, puestos }) {
  const [imagen, setImagen] = useState(null)
  const {id,version,nombre,contacto} = pedido
  useEffect(() => {
    let url
    const ctrl = new AbortController()
    orbitApiBlob('/studio/memopets/'+id+'/miniatura?version='+encodeURIComponent(version),{signal:ctrl.signal})
      .then(blob => {
        if (ctrl.signal.aborted) return
        if (blob.type !== 'image/jpeg') throw Error()
        url = URL.createObjectURL(blob)
        setImagen(url)
      })
      .catch(() => { if (!ctrl.signal.aborted) setImagen(false) })
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  }, [id,version])
  const rotulo = nombre.trim()+' '+contacto
  return puestos.map(n => {
    const {x,y,ancho} = puestoEnHoja(n)
    const izq = x+(ancho-FOTO_ANCHO)/2
    const arriba = y+TOPE_FOTO
    return <g key={n}>
      <text x={x+ancho/2} y={y+BASE_ROTULO} textAnchor="middle" fill="black" fontFamily="Arial,sans-serif"
        fontSize={Math.min(12*25.4/72, (FOTO_ANCHO-1)/(.56*rotulo.length))}>{rotulo}</text>
      {imagen ? <>
        <image x={izq} y={arriba} width={FOTO_ANCHO} height={FOTO_ALTO} preserveAspectRatio="none" href={imagen}/>
        <g transform={'translate('+(x+(ancho-ANCHO)/2)+' '+(arriba+(FOTO_ALTO-ALTO)/2)+')'} fill="none">
          <path d={CORAZON} stroke="white" strokeWidth=".48"/>
          <path d={CORAZON} stroke="black" strokeWidth=".2"/>
        </g>
      </> : <>
        <rect x={izq} y={arriba} width={FOTO_ANCHO} height={FOTO_ALTO} fill="#eff6ff"/>
        <text x={x+ancho/2} y={arriba+FOTO_ALTO/2} textAnchor="middle" fontSize="4" fill="#1e3a8a">
          {imagen===false ? 'Vista no disponible' : 'Cargando…'}
        </text>
      </>}
    </g>
  })
}

function VistaA4({ piezas, pagina }) {
  const grupo = new Map()
  piezas.forEach((m,i) => {
    if (!grupo.has(m)) grupo.set(m,[])
    grupo.get(m).push(i)
  })
  return <svg role="img" aria-label={'Vista previa de la hoja '+(pagina+1)+', '+piezas.length+' de 8 espacios ocupados'}
    className="mx-auto block w-full max-w-[345px] bg-white shadow-md ring-1 ring-slate-200"
    viewBox={'0 0 '+ANCHO_A4+' '+ALTO_A4}>
    {Array.from(grupo,([m,puestos]) => <Fotos key={m.id+m.version} pedido={m} puestos={puestos}/>)}
    {Array.from({length:POR_HOJA-piezas.length},(_,i) => {
      const n = piezas.length+i
      const {x,y,ancho} = puestoEnHoja(n)
      return <g key={n}>
        <rect x={x+(ancho-FOTO_ANCHO)/2} y={y+TOPE_FOTO} width={FOTO_ANCHO} height={FOTO_ALTO}
          fill="#f8fafc" stroke="#cbd5e1" strokeWidth=".5" strokeDasharray="2 2"/>
        <text x={x+ancho/2} y={y+TOPE_FOTO+FOTO_ALTO/2+2} textAnchor="middle" fontSize="7" fill="#64748b">{n+1}</text>
      </g>
    })}
  </svg>
}

export default function HojaMemopets({ aprobados=[], cerrar, actualizar, cargando, fallo, descarga }) {
  const [items,setItems] = useState([])
  const [busqueda,setBusqueda] = useState('')
  const [indice,setIndice] = useState(0)
  const { descargar, ocupado, error, limpiarError } = descarga
  const vigentes = new Map(aprobados.map(m=>[m.id,m]))
  const cambio = items.some(i => i.version!==vigentes.get(i.id)?.version || i.copias>vigentes.get(i.id)?.cantidad)
  const total = sumar(items)
  const hojas = Math.max(1,Math.ceil(total/POR_HOJA))
  const pagina = Math.min(indice,hojas-1)
  const piezas = cambio ? [] : items.flatMap(i => Array(i.copias).fill(vigentes.get(i.id)))
  const actuales = piezas.slice(pagina*POR_HOJA,(pagina+1)*POR_HOJA)
  const filtro = buscar(busqueda.trim())
  const visibles = aprobados.filter(m => buscar([m.nombre, m.contacto, m.id.slice(0,8)].join(' ')).includes(filtro))
  function elegir(nuevos, ultimo=false) {
    limpiarError()
    setItems(nuevos)
    const fin = Math.max(0,Math.ceil(sumar(nuevos)/POR_HOJA)-1)
    setIndice(ultimo ? fin : Math.min(pagina,fin))
  }
  function agregar(pedidos) {
    let libres = MAX_COPIAS-total
    const nuevos = [...items]
    for (const {id,version,cantidad} of pedidos) {
      if (nuevos.some(i=>i.id===id)) continue
      if (!libres || (pedidos.length>1 && cantidad>libres)) break
      const copias = Math.min(cantidad,libres)
      nuevos.push({id,version,copias})
      libres-=copias
    }
    elegir(nuevos,true)
  }
  const faltan = visibles.filter(m => !items.some(i=>i.id===m.id))
  const caben = total+faltan.reduce((n,m)=>n+m.cantidad,0)<=MAX_COPIAS
  return <Modal open title="Armar hojas de Memopets" maxWidth="max-w-[930px]" onClose={cerrar}>
    {cargando ? <p role="status">Consultando los pedidos aprobados…</p>
      : fallo || !aprobados.length ? <div className="space-y-3">
        {fallo ? <p role="alert" className="text-red-700">{fallo}</p> : <p>Aún no hay Memopets aprobados. Revisa las pruebas en Studio para poder imprimirlas.</p>}
        <Button type="button" variant="secondary" onClick={actualizar}>Actualizar pedidos</Button>
      </div> :
      <div className="grid gap-4 text-sm text-slate-700 md:grid-cols-[minmax(0,1fr)_minmax(295px,43%)] md:grid-rows-[1fr_auto]">
        <section className="flex min-w-0 flex-col gap-3">
          <div>
            <h3 className="font-semibold text-[#0B1D4F]">Elige los pedidos aprobados</h3>
            <p className="mt-1 text-[13px] leading-5">Marca las fotos en el orden en que deben salir. Caben 8 por hoja, hasta 40 copias por PDF.</p>
          </div>
          <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-blue-500">
            <Search size={16} className="shrink-0 text-slate-500"/>
            <input type="search" aria-label="Buscar por mascota o contacto" placeholder="Mascota o contacto"
              className="min-w-0 flex-1 bg-transparent text-base outline-none" value={busqueda} onChange={e=>setBusqueda(e.target.value)}/>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[13px] font-semibold text-blue-700">
            <button type="button" className="min-h-9 hover:underline disabled:text-slate-400" disabled={ocupado || cambio || !faltan.length || !caben}
              onClick={()=>agregar(visibles)}>{filtro?'Elegir visibles':'Elegir todos'} ({visibles.length})</button>
            <button type="button" className="min-h-9 hover:underline disabled:text-slate-400" disabled={ocupado || !items.length} onClick={()=>elegir([])}>Limpiar selección</button>
          </div>
          <div role="group" aria-label="Memopets aprobados" className="max-h-[35vh] space-y-1.5 overflow-y-auto pr-1 md:max-h-[335px]">
            {!visibles.length && <p role="status">No hay coincidencias.</p>}
            {visibles.map(m => {
              const orden = items.findIndex(i=>i.id===m.id)
              const item = items[orden]
              const limite = MAX_COPIAS-total
              return <div key={m.id} className={'flex items-center gap-1 rounded-xl border px-2 '+(item?'border-blue-500 bg-blue-50':'border-slate-200')}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2.5 has-disabled:cursor-default has-disabled:opacity-60">
                  <input type="checkbox" className="size-5 shrink-0 accent-blue-700" checked={!!item} disabled={ocupado || cambio || (!item && !limite)}
                    onChange={()=>item ? elegir(items.filter(i=>i.id!==m.id)) : agregar([m])}/>
                  <span className="min-w-0 break-words">
                    <strong className="block text-[#0B1D4F]">{item && (orden+1)+'. '}{m.nombre}</strong>
                    <span className="block text-xs tabular-nums">{m.contacto} · #{m.id.slice(0,8)}</span>
                  </span>
                </label>
                {item && m.cantidad>1 ? <select disabled={ocupado||cambio} aria-label={'Copias de '+m.nombre}
                  className="min-h-10 rounded-lg border border-blue-200 bg-white px-1 text-xs"
                  value={item.copias} onChange={e=>elegir(items.map(i=>i===item?{...item,copias:Number(e.target.value)}:i))}>
                  {Array.from({length:m.cantidad},(_,j)=><option key={j} value={j+1} disabled={j+1>limite+item.copias}>{j+1} de {m.cantidad}</option>)}
                </select> : <span className="text-xs font-semibold">{contar(m.cantidad,'copia','copias')}</span>}
              </div>
            })}
          </div>
          {!caben && !cambio && <p className="text-xs text-amber-900">El límite es de 40 copias por PDF. Selecciona una parte de los pedidos o reduce las copias.</p>}
        </section>
        <div className="order-last flex min-w-0 flex-col gap-3 md:order-none md:col-start-1 md:row-start-2">
          {cambio ? <p role="alert" className="text-amber-900">Cambió una prueba. Limpia la selección y vuelve a elegir los pedidos.</p>
            : <strong role="status" className="mt-auto text-[#0B1D4F]">{contar(items.length,'pedido','pedidos')} · {contar(total,'copia','copias')} · {contar(total?hojas:0,'hoja','hojas')}</strong>}
          <p className="text-xs leading-5">Imprime en A4 vertical al 100 %. Los espacios libres quedan en blanco.</p>
          <Button type="button" className="min-h-11 w-full" disabled={ocupado || !items.length || cambio}
            onClick={()=>descargar(null,items)}>
            <Download size={16}/>{ocupado ? 'Preparando PDF…' : 'Generar y descargar PDF'}
          </Button>
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </div>
        <section className="min-w-0 rounded-xl bg-slate-100 px-3 pb-4 pt-1 sm:px-5 md:col-start-2 md:row-span-2 md:row-start-1">
          <div className="flex items-center justify-between gap-1">
            <button type="button" aria-label="Hoja anterior" className="grid size-11 place-items-center text-blue-700 disabled:text-slate-300"
              disabled={!pagina} onClick={()=>setIndice(pagina-1)}><ChevronLeft size={20}/></button>
            <strong className="text-xs text-slate-800" aria-live="polite">{total&&!cambio?'Hoja '+(pagina+1)+' de '+hojas+' · '+actuales.length+'/8':'Vista previa · A4'}</strong>
            <button type="button" aria-label="Hoja siguiente" className="grid size-11 place-items-center text-blue-700 disabled:text-slate-300"
              disabled={pagina>=hojas-1} onClick={()=>setIndice(pagina+1)}><ChevronRight size={20}/></button>
          </div>
          <VistaA4 piezas={actuales} pagina={pagina}/>
          <p className="mt-3 text-center text-xs text-slate-600">{!actuales.length ? 'Elige un pedido para ver su foto aquí.' :
            actuales.length===POR_HOJA ? 'Hoja completa' : contar(POR_HOJA-actuales.length,'espacio libre','espacios libres')}</p>
        </section>
      </div>}
  </Modal>
}
