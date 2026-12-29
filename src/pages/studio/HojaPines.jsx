import { useEffect, useRef, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { orbitApiBlob } from '@/lib/orbitApi'
import { PIN } from '../../../orbit-backend/src/impresos/pin.js'
import { SelectorHojas } from './HojaMemopets'

// La miniatura ya incluye el nombre y el diseño tal como salen en el PDF.
const formato = {
  nombre:'Pines Esperanza', hoja:PIN.hoja, radio:PIN.radio,
  miniatura:({id,version}) => '/studio/impresos/'+id+'/prueba?version='+encodeURIComponent(version),
}

function Selector({pedidos,actualizar,cerrar}) {
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const peticion = useRef(null)
  useEffect(()=>()=>peticion.current?.abort(),[])

  async function descargar(items) {
    const ctrl = new AbortController()
    peticion.current = ctrl
    setOcupado(true)
    setError('')
    try {
      const pdf = await orbitApiBlob('/studio/impresos/pines/hoja',{
        method:'POST', body:{items}, signal:ctrl.signal,
      })
      if (ctrl.signal.aborted) return
      if (pdf.type!=='application/pdf') throw Error('No llegó un PDF válido.')
      const enlace = document.createElement('a')
      enlace.href = URL.createObjectURL(pdf)
      enlace.download = 'Pines-Esperanza.pdf'
      enlace.click()
      setTimeout(()=>URL.revokeObjectURL(enlace.href),30000)
    } catch (e) {
      if (ctrl.signal.aborted) return
      setError(e.message)
      if (e.status===409) actualizar()
    } finally {
      if (!ctrl.signal.aborted) setOcupado(false)
    }
  }
  return <SelectorHojas {...{formato,pedidos,actualizar,cerrar,descargar,ocupado,error}} limpiarError={()=>setError('')}/>
}

export function HojaPines({pedidos=[],actualizar}) {
  const [abierta,setAbierta] = useState(false)
  const disponibles = pedidos.filter(p=>p.version && p.estado==='APROBADO')
  return <section className="studio-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
    <div>
      <h3 className="font-serif text-xl text-[#0B1D4F]">Pines Esperanza para imprimir</h3>
      <p className="mt-1 text-sm text-slate-700">Hasta {PIN.hoja.porHoja} pines por hoja A4. Imprime al 100 %, sin ajustar a la página.</p>
    </div>
    <Button type="button" className="min-h-11 whitespace-normal" disabled={!disponibles.length} onClick={()=>setAbierta(true)}>
      <Printer size={16}/>{disponibles.length ? 'Elegir mascotas ('+disponibles.length+')' : 'Sin pedidos aprobados'}
    </Button>
    {abierta && <Selector pedidos={disponibles} actualizar={actualizar} cerrar={()=>setAbierta(false)}/>}
  </section>
}
