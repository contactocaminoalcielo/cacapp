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

const memopets = {
  nombre:'Memopets', contacto:true,
  miniatura:({id,version}) => '/studio/memopets/'+id+'/miniatura?version='+encodeURIComponent(version),
  hoja:{
    ancho:ANCHO_A4, alto:ALTO_A4, porHoja:POR_HOJA,
    puesto(n) {
      const {x,y,ancho} = puestoEnHoja(n)
      return {x:x+(ancho-FOTO_ANCHO)/2, y:y+TOPE_FOTO, ancho:FOTO_ANCHO, alto:FOTO_ALTO}
    },
  },
  Rotulo({pedido,x,y}) {
    const texto = pedido.nombre.trim()+' '+pedido.contacto
    return <text x={x+FOTO_ANCHO/2} y={y-TOPE_FOTO+BASE_ROTULO} textAnchor="middle" fill="black" fontFamily="Arial,sans-serif"
      fontSize={Math.min(12*25.4/72, (FOTO_ANCHO-1)/(.56*texto.length))}>{texto}</text>
  },
  Guia({x,y}) {
    return <g transform={'translate('+(x+(FOTO_ANCHO-ANCHO)/2)+' '+(y+(FOTO_ALTO-ALTO)/2)+')'} fill="none">
      <path d={CORAZON} stroke="white" strokeWidth=".48"/>
      <path d={CORAZON} stroke="black" strokeWidth=".2"/>
    </g>
  },
}

function Espacio({radio,x,y,ancho,alto,...props}) {
  return radio
    ? <circle cx={x+ancho/2} cy={y+alto/2} r={radio} {...props}/>
    : <rect x={x} y={y} width={ancho} height={alto} {...props}/>
}

// Una imagen por versión visible, aunque ocupe varios puestos de esta hoja.
// Nunca se carga el original del cliente ni se compone el PDF al seleccionar.
function Fotos({ pedido, puestos, formato }) {
  const [imagen, setImagen] = useState(null)
  const {hoja,Rotulo,Guia} = formato
  const ruta = formato.miniatura(pedido)
  useEffect(() => {
    let url
    const ctrl = new AbortController()
    orbitApiBlob(ruta,{signal:ctrl.signal})
      .then(blob => {
        if (ctrl.signal.aborted) return
        if (blob.type !== 'image/jpeg') throw Error()
        url = URL.createObjectURL(blob)
        setImagen(url)
      })
      .catch(() => { if (!ctrl.signal.aborted) setImagen(false) })
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  }, [ruta])
  return puestos.map(n => {
    const {x,y,ancho,alto} = hoja.puesto(n)
    return <g key={n}>
      {Rotulo && <Rotulo pedido={pedido} x={x} y={y}/>}
      {imagen ? <>
        <image x={x} y={y} width={ancho} height={alto} preserveAspectRatio="none" href={imagen}/>
        {Guia && <Guia x={x} y={y}/>}
      </> : <>
        <Espacio radio={formato.radio} x={x} y={y} ancho={ancho} alto={alto} fill="#eff6ff"/>
        <text x={x+ancho/2} y={y+alto/2} textAnchor="middle" fontSize={ancho/12} fill="#1e3a8a">
          {imagen===false ? 'Vista no disponible' : 'Cargando…'}
        </text>
      </>}
    </g>
  })
}

function VistaA4({ piezas, pagina, formato }) {
  const {ancho,alto,porHoja,puesto} = formato.hoja
  const grupo = new Map()
  piezas.forEach((m,i) => {
    if (!grupo.has(m)) grupo.set(m,[])
    grupo.get(m).push(i)
  })
  return <svg role="img" aria-label={'Vista previa de la hoja '+(pagina+1)+', '+piezas.length+' de '+porHoja+' espacios ocupados'}
    className="mx-auto block w-full max-w-[345px] bg-white shadow-md ring-1 ring-slate-200"
    viewBox={'0 0 '+ancho+' '+alto}>
    {Array.from(grupo,([m,puestos]) => <Fotos key={m.id+m.version} pedido={m} puestos={puestos} formato={formato}/>)}
    {Array.from({length:porHoja-piezas.length},(_,i) => {
      const n = piezas.length+i
      const {x,y,ancho,alto} = puesto(n)
      return <g key={n}>
        <Espacio radio={formato.radio} x={x} y={y} ancho={ancho} alto={alto} fill="#f8fafc" stroke="#cbd5e1"
          strokeWidth={ancho/150} strokeDasharray={ancho/35}/>
        <text x={x+ancho/2} y={y+alto/2} dominantBaseline="middle" textAnchor="middle" fontSize={alto/9} fill="#64748b">{n+1}</text>
      </g>
    })}
  </svg>
}

export default function HojaMemopets({ aprobados, descarga, ...props }) {
  return <SelectorHojas {...props} {...descarga} pedidos={aprobados} formato={memopets}
    descargar={items=>descarga.descargar(null,items)}/>
}

function agregarPedidos(items,pedidos) {
  let libres = MAX_COPIAS-sumar(items)
  const nuevos = [...items]
  for (const {id,version,cantidad} of pedidos) {
    if (nuevos.some(i=>i.id===id)) continue
    if (!libres || (pedidos.length>1 && cantidad>libres)) break
    const copias = Math.min(cantidad,libres)
    nuevos.push({id,version,copias})
    libres-=copias
  }
  return nuevos
}

function distribuir(pedidos,items,indice,porHoja) {
  const vigentes = new Map(pedidos.map(m=>[m.id,m]))
  const cambio = items.some(i => i.version!==vigentes.get(i.id)?.version || i.copias>vigentes.get(i.id)?.cantidad)
  const total = sumar(items)
  const hojas = Math.max(1,Math.ceil(total/porHoja))
  const pagina = Math.min(indice,hojas-1)
  const piezas = cambio ? [] : items.flatMap(i => Array(i.copias).fill(vigentes.get(i.id)))
  const actuales = piezas.slice(pagina*porHoja,(pagina+1)*porHoja)
  return {cambio,total,hojas,pagina,actuales}
}

export function SelectorHojas({ pedidos=[], formato, cerrar, actualizar, cargando, fallo, descargar, ocupado, error, limpiarError }) {
  const [items,setItems] = useState([])
  const [busqueda,setBusqueda] = useState('')
  const [indice,setIndice] = useState(0)
  const {nombre,contacto,hoja:{porHoja}} = formato
  const grupo = nombre+' aprobados'
  const campo = contacto ? 'mascota o contacto' : 'mascota o pedido'
  const {cambio,total,hojas,pagina,actuales} = distribuir(pedidos,items,indice,porHoja)
  const filtro = buscar(busqueda.trim())
  const visibles = pedidos.filter(m => buscar([m.nombre, contacto ? m.contacto : '', m.id.slice(0,8)].join(' ')).includes(filtro))
  function elegir(nuevos, ultimo=false) {
    limpiarError()
    setItems(nuevos)
    const fin = Math.max(0,Math.ceil(sumar(nuevos)/porHoja)-1)
    setIndice(ultimo ? fin : Math.min(pagina,fin))
  }
  const faltan = visibles.filter(m => !items.some(i=>i.id===m.id))
  const caben = total+faltan.reduce((n,m)=>n+m.cantidad,0)<=MAX_COPIAS
  return <Modal open title={'Armar hojas de '+nombre} maxWidth="max-w-[930px]" onClose={cerrar}>
    {cargando ? <p role="status">Consultando los pedidos aprobados…</p>
      : fallo || !pedidos.length ? <div className="space-y-3">
        {fallo ? <p role="alert" className="text-red-700">{fallo}</p> : <p>Aún no hay {grupo}.</p>}
        <Button type="button" variant="secondary" onClick={actualizar}>Actualizar pedidos</Button>
      </div> :
      <div className="grid gap-4 text-sm text-slate-700 md:grid-cols-[minmax(0,1fr)_minmax(295px,43%)] md:grid-rows-[1fr_auto]">
        <section className="flex min-w-0 flex-col gap-3">
          <div>
            <h3 className="font-semibold text-[#0B1D4F]">Elige los pedidos aprobados</h3>
            <p className="mt-1 text-[13px] leading-5">Marca las fotos en el orden en que deben salir. Caben {porHoja} por hoja, hasta {MAX_COPIAS} copias por PDF.</p>
          </div>
          <label className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-blue-500">
            <Search size={16} className="shrink-0 text-slate-500"/>
            <input type="search" aria-label={'Buscar por '+campo} placeholder={contacto ? 'Mascota o contacto' : 'Mascota o pedido'}
              className="min-w-0 flex-1 bg-transparent text-base outline-none" value={busqueda} onChange={e=>setBusqueda(e.target.value)}/>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[13px] font-semibold text-blue-700">
            <button type="button" className="min-h-11 cursor-pointer hover:underline disabled:cursor-default disabled:text-slate-400" disabled={ocupado || cambio || !faltan.length || !caben}
              onClick={()=>elegir(agregarPedidos(items,visibles),true)}>{filtro?'Elegir visibles':'Elegir todos'} ({visibles.length})</button>
            <button type="button" className="min-h-11 cursor-pointer hover:underline disabled:cursor-default disabled:text-slate-400" disabled={ocupado || !items.length} onClick={()=>elegir([])}>Limpiar selección</button>
          </div>
          <div role="group" aria-label={grupo} className="max-h-[35vh] space-y-1.5 overflow-y-auto pr-1 md:max-h-[335px]">
            {!visibles.length && <p role="status">No hay coincidencias.</p>}
            {visibles.map(m => {
              const orden = items.findIndex(i=>i.id===m.id)
              const item = items[orden]
              const limite = MAX_COPIAS-total
              return <div key={m.id} className={'flex items-center gap-1 rounded-xl border px-2 '+(item?'border-blue-500 bg-blue-50':'border-slate-200')}>
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2.5 has-disabled:cursor-default has-disabled:opacity-60">
                  <input type="checkbox" className="size-5 shrink-0 accent-blue-700" checked={!!item} disabled={ocupado || cambio || (!item && !limite)}
                    onChange={()=>item ? elegir(items.filter(i=>i.id!==m.id)) : elegir(agregarPedidos(items,[m]),true)}/>
                  <span className="min-w-0 break-words">
                    <strong className="block text-[#0B1D4F]">{item && (orden+1)+'. '}{m.nombre}</strong>
                    <span className="block text-xs tabular-nums">{contacto && m.contacto+' · '}#{m.id.slice(0,8)}</span>
                  </span>
                </label>
                {item && m.cantidad>1 ? <select disabled={ocupado||cambio} aria-label={'Copias de '+m.nombre}
                  className="min-h-11 cursor-pointer rounded-lg border border-blue-200 bg-white px-1 text-xs"
                  value={item.copias} onChange={e=>elegir(items.map(i=>i===item?{...item,copias:Number(e.target.value)}:i))}>
                  {Array.from({length:m.cantidad},(_,j)=><option key={j} value={j+1} disabled={j+1>limite+item.copias}>{j+1} de {m.cantidad}</option>)}
                </select> : <span className="text-xs font-semibold">{contar(m.cantidad,'copia','copias')}</span>}
              </div>
            })}
          </div>
          {!caben && !cambio && <p className="text-xs text-amber-900">El límite es de {MAX_COPIAS} copias por PDF. Selecciona una parte de los pedidos o reduce las copias.</p>}
        </section>
        <div className="order-last flex min-w-0 flex-col gap-3 md:order-none md:col-start-1 md:row-start-2">
          {cambio ? <p role="alert" className="text-amber-900">Cambió una prueba. Limpia la selección y vuelve a elegir los pedidos.</p>
            : <strong role="status" className="mt-auto text-[#0B1D4F]">{contar(items.length,'pedido','pedidos')} · {contar(total,'copia','copias')} · {contar(total?hojas:0,'hoja','hojas')}</strong>}
          <p className="text-xs leading-5">Imprime en A4 vertical al 100 %. Los espacios libres quedan en blanco.</p>
          <Button type="button" className="min-h-11 w-full" disabled={ocupado || !items.length || cambio}
            onClick={()=>descargar(items)}>
            <Download size={16}/>{ocupado ? 'Preparando PDF…' : 'Generar y descargar PDF'}
          </Button>
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </div>
        <section className="min-w-0 rounded-xl bg-slate-100 px-3 pb-4 pt-1 sm:px-5 md:col-start-2 md:row-span-2 md:row-start-1">
          <div className="flex items-center justify-between gap-1">
            <button type="button" aria-label="Hoja anterior" className="grid size-11 place-items-center text-blue-700 disabled:text-slate-300"
              disabled={!pagina} onClick={()=>setIndice(pagina-1)}><ChevronLeft size={20}/></button>
            <strong className="text-xs text-slate-800" aria-live="polite">{total&&!cambio?'Hoja '+(pagina+1)+' de '+hojas+' · '+actuales.length+'/'+porHoja:'Vista previa · A4'}</strong>
            <button type="button" aria-label="Hoja siguiente" className="grid size-11 place-items-center text-blue-700 disabled:text-slate-300"
              disabled={pagina>=hojas-1} onClick={()=>setIndice(pagina+1)}><ChevronRight size={20}/></button>
          </div>
          <VistaA4 piezas={actuales} pagina={pagina} formato={formato}/>
          <p className="mt-3 text-center text-xs text-slate-600">{!actuales.length ? 'Elige un pedido para ver su foto aquí.' :
            actuales.length===porHoja ? 'Hoja completa' : contar(porHoja-actuales.length,'espacio libre','espacios libres')}</p>
        </section>
      </div>}
  </Modal>
}
