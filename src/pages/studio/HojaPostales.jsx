import { useEffect, useRef, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

const base = '/studio/impresos/postales/'
const filas = 4
const normalizar = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const totalFilas = seleccion => seleccion.reduce((n,p)=>n+p.cantidad,0)

function disponibles(pedidos,puedeRevisar) {
  return pedidos.filter(p=>p.pieza==='postales' && p.version && p.mascota && p.cantidad>0 &&
    (p.estado==='APROBADO' || (puedeRevisar && p.estado==='REVISION')))
}

function elegir(seleccion,pedido,cantidad) {
  if (!cantidad) return seleccion.filter(p=>p.id!==pedido.id)
  const previa=seleccion.find(p=>p.id===pedido.id)
  if (!Number.isInteger(cantidad) || cantidad<1 || cantidad>pedido.cantidad ||
      totalFilas(seleccion)-(previa?.cantidad || 0)+cantidad>filas ||
      seleccion.some(p=>p.mascota===pedido.mascota && p.id!==pedido.id)) return seleccion
  return previa ? seleccion.map(p=>p===previa ? {...p,cantidad} : p) : [...seleccion,{...pedido,cantidad}]
}

function Frente({seleccion}) {
  const orden=seleccion.flatMap(p=>Array(p.cantidad).fill(p))
  return <div className="rounded-xl bg-slate-100 p-3">
    <div className="flex flex-wrap justify-between gap-1 font-semibold text-[#0B1D4F]">
      <span>Orden de la hoja A3</span>
      <span role="status" className="tabular-nums">{orden.length} de 4 filas · {orden.length*2} postales</span>
    </div>
    <table className="mt-2 w-full table-fixed border-separate border-spacing-1 text-center text-xs">
      <thead className="text-slate-600"><tr>
        <th className="w-5"><span className="sr-only">Fila</span></th>
        <th>Izquierda</th><th>Derecha</th>
      </tr></thead>
      <tbody>{Array.from({length:filas},(_,i)=>{
        const p=orden[i]
        return <tr key={i}>
          <th scope="row" className="text-slate-600">{i+1}</th>
          {[0,1].map(col=><td key={col} className={'h-12 break-words rounded-md border p-1 '+(!p
            ? 'border-dashed border-slate-300 text-slate-500'
            : p.fondo==='marmol' ? 'border-slate-200 bg-white font-semibold' : 'border-amber-200 bg-amber-50 font-semibold text-amber-950')}>
            {p?.nombre || 'Libre'}
          </td>)}
        </tr>
      })}</tbody>
    </table>
    <p className="mt-2 text-xs leading-5 text-slate-600">El PDF incluye los reversos. Imprime al 100 % a doble cara y voltea por el borde largo.</p>
  </div>
}

function Selector({puedeRevisar,cerrar}) {
  const [pedidos,setPedidos]=useState([])
  const [seleccion,setSeleccion]=useState([])
  const [busqueda,setBusqueda]=useState('')
  const [intento,setIntento]=useState(0)
  const [cargando,setCargando]=useState(true)
  const [error,setError]=useState('')
  const [cambio,setCambio]=useState(false)
  const [generando,setGenerando]=useState('')
  const archivo=useRef(null)
  useEffect(()=>{
    let vigente=true
    setCargando(true)
    setError('')
    setSeleccion([])
    setBusqueda('')
    orbitApi(base+'disponibles').then(datos=>{
      if (vigente) setPedidos(disponibles(datos,puedeRevisar))
    }).catch(e=>{
      if (vigente) { setPedidos([]); setError(e.message) }
    }).finally(()=>{ if (vigente) setCargando(false) })
    return ()=>{ vigente=false; archivo.current?.abort() }
  },[intento,puedeRevisar])

  const termino=normalizar(busqueda.trim())
  const visibles=pedidos.filter(p=>normalizar(p.nombre+' '+p.id.slice(0,8)).includes(termino))
  const libres=filas-totalFilas(seleccion)
  const enRevision=seleccion.some(p=>p.estado!=='APROBADO')
  const deshabilitado=!seleccion.length || !!generando || cargando
  function actualizar(p,cantidad) {
    setCambio(false)
    setError('')
    setSeleccion(prev=>elegir(prev,p,cantidad))
  }
  async function descargar(prueba) {
    if (deshabilitado || (prueba ? !puedeRevisar : enRevision)) return
    const ctrl=new AbortController()
    archivo.current=ctrl
    setGenerando(prueba ? 'prueba' : 'impresion')
    setError('')
    try {
      const items=seleccion.map(({id,version,cantidad})=>({id,version,cantidad}))
      const pdf=await orbitApiBlob(base+'hoja',{method:'POST',body:{items,prueba},signal:ctrl.signal})
      if (ctrl.signal.aborted) return
      if (pdf.type!=='application/pdf') throw Error('No llegó un PDF válido.')
      const enlace=document.createElement('a')
      enlace.href=URL.createObjectURL(pdf)
      enlace.download=prueba ? 'Postales-A3-prueba.pdf' : 'Postales-A3.pdf'
      enlace.click()
      setTimeout(()=>URL.revokeObjectURL(enlace.href),30000)
    } catch (e) {
      if (ctrl.signal.aborted) return
      if (e.status===409) {
        setCambio(true)
        setIntento(n=>n+1)
      } else setError(e.message)
    } finally { if (!ctrl.signal.aborted) setGenerando('') }
  }

  return <Modal open title="Elegir mascotas para la hoja de postales" maxWidth="max-w-4xl" onClose={cerrar}>
    <div className="space-y-4 text-sm text-slate-700">
      {cambio && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
        Cambió un pedido. Actualizamos la lista para que vuelvas a elegir las mascotas.
      </p>}
      {cargando ? <p role="status">Consultando postales…</p> : !pedidos.length ? <div className="space-y-3">
        {!error && <p>{puedeRevisar ? 'Aún no hay pruebas de postales en revisión ni aprobadas.' :
          'Aún no hay postales aprobadas para imprimir.'}</p>}
        <Button type="button" variant="secondary" onClick={()=>setIntento(n=>n+1)}>Actualizar lista</Button>
      </div> : <>
        <p>Elige hasta cuatro mascotas en el orden que prefieras. Cada fila conserva las dos postales de su pedido.</p>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <input type="search" aria-label="Buscar por mascota o pedido" placeholder="Buscar mascota o pedido"
              value={busqueda} onChange={e=>setBusqueda(e.target.value)}
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-base focus:outline-blue-700"/>
            <div className="max-h-[32vh] space-y-2 overflow-y-auto md:max-h-72">
              {!visibles.length && <p role="status">No hay coincidencias.</p>}
              {visibles.map(p=>{
                const actual=seleccion.find(s=>s.id===p.id)
                const repetida=!actual && seleccion.some(s=>s.mascota===p.mascota)
                const limite=Math.min(p.cantidad,libres+(actual?.cantidad || 0))
                return <div key={p.id} className={'flex flex-wrap items-center gap-2 rounded-xl border p-2 '+(actual
                  ? 'border-blue-500 bg-blue-50' : 'border-slate-200')}>
                  <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 has-disabled:cursor-default">
                    <input type="checkbox" checked={!!actual} disabled={!!generando || repetida || !limite}
                      onChange={()=>actualizar(p,actual ? 0 : 1)} className="size-5 shrink-0 accent-blue-700"/>
                    <span className="min-w-0 break-words">
                      <strong className="text-[#0B1D4F]">{p.nombre}</strong>
                      <span className="block text-xs">#{p.id.slice(0,8)} · {p.fondo==='marmol' ? 'Mármol' : 'Dorado'}</span>
                      <span className={'block text-xs font-semibold '+(p.estado==='APROBADO' ? 'text-emerald-800' : 'text-amber-800')}>
                        {repetida ? 'Mascota ya elegida' : p.estado==='APROBADO' ? 'Aprobado' : 'En revisión'}
                      </span>
                    </span>
                  </label>
                  {actual && p.cantidad>1 && <select aria-label={'Filas para '+p.nombre} value={actual.cantidad}
                    className="min-h-11 rounded-lg border border-slate-300 bg-white px-2" disabled={!!generando}
                    onChange={e=>actualizar(p,Number(e.target.value))}>
                    {Array.from({length:limite},(_,i)=><option key={i} value={i+1}>{i+1} {i ? 'filas' : 'fila'}</option>)}
                  </select>}
                </div>
              })}
            </div>
          </div>
          <Frente seleccion={seleccion}/>
        </div>
        {enRevision && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">
          La prueba lleva una marca en ambas caras. Para imprimir, todas las parejas elegidas deben estar aprobadas.
        </p>}
        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          <Button type="button" variant="ghost" className="min-h-11 sm:mr-auto" disabled={deshabilitado}
            onClick={()=>{setSeleccion([]);setBusqueda('');setError('')}}>Limpiar</Button>
          {puedeRevisar && <Button type="button" variant="secondary" className="min-h-11 whitespace-normal"
            disabled={deshabilitado} onClick={()=>descargar(true)}>
            <Download size={16}/>{generando==='prueba' ? 'Preparando prueba…' : 'Descargar prueba'}
          </Button>}
          <Button type="button" className="min-h-11 whitespace-normal" disabled={deshabilitado || enRevision}
            onClick={()=>descargar(false)}>
            <Printer size={16}/>{generando==='impresion' ? 'Preparando PDF…' : 'Descargar PDF para imprimir'}
          </Button>
        </div>
      </>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </div>
  </Modal>
}

export function HojaPostales({puedeRevisar=false,compacta=false,abrir=false}) {
  const [abierta,setAbierta]=useState(abrir)
  const boton=<Button type="button" className="min-h-11 whitespace-normal" onClick={()=>setAbierta(true)}>
    <Printer size={16}/>{compacta ? 'Hoja de postales' : 'Elegir mascotas'}
  </Button>
  return <>
    {compacta ? boton : <section className="studio-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
      <div>
        <h3 className="font-serif text-xl text-[#0B1D4F]">Hoja de postales</h3>
        <p className="mt-1 text-sm text-slate-700">Hasta 4 mascotas × 2 postales en una hoja A3 a doble cara.</p>
      </div>
      {boton}
    </section>}
    {abierta && <Selector puedeRevisar={puedeRevisar} cerrar={()=>setAbierta(false)}/>}
  </>
}
