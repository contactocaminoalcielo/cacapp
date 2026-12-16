import { useEffect, useState } from 'react'
import { ScanFace, Film, Aperture, AudioLines, ShieldCheck, Lock } from 'lucide-react'
import { orbitApi } from '@/lib/orbitApi'
import ProveedoresCine from './ProveedoresCine'
import { Button } from '@/components/ui/button'

const path='/digitales/cine/equipo'
const fields=[
  ['refs',ScanFace,'Identidad','Se contrastan los ojos, el hocico y el pelaje. Si faltan referencias fiables, el corte se mantiene en privado.',[[2,'Mínimo 2 fotos'],[3,'Mínimo 3 fotos'],[4,'Mínimo 4 fotos']]],
  ['pace',Film,'Montaje','Ritmo de las dedicatorias en pedidos automáticos. El ajuste manual de cada corte tiene prioridad.',[['auto','Aprender de aprobaciones'],['normal','Ritmo habitual'],['lectura','Lectura pausada']]],
  ['photos',Aperture,'Fotografía','El álbum conserva las fotos completas en ambos modos. Se revisan de nuevo después del montaje.',[['auto','Encuadre automático'],['full','Siempre foto completa']]],
  ['audio',AudioLines,'Sonido','La mezcla estéreo mantiene el control de picos.',[['normal','Volumen habitual'],['soft','Suave (−3 dB)']]],
  ['review',ShieldCheck,'Control de calidad','Siempre verifica imagen, sonido y privacidad. El modo estricto restringe todos los cortes nuevos a aprobación privada.',[['normal','Según alertas de privacidad'],['strict','Solo revisión privada']]]
]

export default function EquipoCine(){
  const [saved,setSaved]=useState(null),[values,setValues]=useState(null)
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  async function request(save){
    setBusy(true);setNotice('');setError('')
    try{
      const data=await orbitApi(path,save?{method:'POST',body:{version:saved.version,values}}:{})
      if(!data?.values)throw Error('No se pudo leer la configuración.')
      setSaved({...data,variants:data.variants??saved?.variants});setValues(data.values)
      if(save)setNotice('Configuración guardada para los próximos cortes.')
    }catch(e){setError(e.message||'Error al consultar el motor.')}
    finally{setBusy(false)}
  }
  useEffect(()=>{request(false)},[])
  const dirty=saved&&fields.some(([k])=>values[k]!==saved.values[k])
  return <section className="space-y-4">
    <header className="flex flex-wrap gap-3 justify-between items-start">
      <div><h1 className="text-lg font-semibold text-gray-900">Producción audiovisual</h1>
      <p className="text-sm text-gray-600">Plantilla oficial · Álbum con cierre nocturno de Mono</p></div>
      <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-medium text-teal-900">Procesamiento local · Sin consumo de API externa</span>
    </header>
    <div className="rounded-xl border p-4 bg-white text-sm">
      <strong>Biblioteca de rasgos · {saved?.variants??0} variantes aprobadas</strong>
      <p>Se reutilizan proporciones y marcas por raza. No se guardan imágenes ni identificadores en la biblioteca.</p>
      <p>Ortografía y nitidez se revisan en cada corte. Las sugerencias se muestran en el gestor sin alterar las dedicatorias.</p>
    </div>
    {values&&<div className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
      {fields.map(([key,Icon,label,help,options])=><div key={key} className="grid gap-3 p-4 sm:grid-cols-[1fr_240px] sm:items-center">
        <div className="flex gap-3"><Icon size={20} aria-hidden className="mt-1 shrink-0 text-teal-700"/>
          <div><label htmlFor={'cine-'+key} className="font-semibold text-sm text-gray-900">{label}</label>
          <p id={key+'-help'} className="text-sm text-gray-600">{help}</p></div></div>
        <select id={'cine-'+key} aria-describedby={key+'-help'} disabled={busy} value={values[key]}
          className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm focus-visible:ring-2 focus-visible:ring-teal-700"
          onChange={e=>{setNotice('');setValues({...values,[key]:key==='refs'?Number(e.target.value):e.target.value})}}>
          {options.map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
      </div>)}
    </div>}
    <p className="text-sm text-gray-600 flex gap-2"><Lock size={16} className="shrink-0 mt-0.5"/>La aprobación humana es obligatoria. Estos ajustes solo afectan cortes nuevos y no activan envíos.</p>
    {error&&<div role="alert" className="text-sm text-red-800">{error} <button className="underline min-h-11" disabled={busy} onClick={()=>request(false)}>Recargar ajustes guardados</button></div>}
    {saved&&<div className="flex flex-wrap gap-3 items-center justify-between">
      <p role="status" className="text-sm text-teal-900">{notice|| (dirty?'Cambios sin guardar':'Configuración '+saved.version+(saved.at?' · '+new Date(saved.at).toLocaleString('es-CO'):''))}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!dirty||busy} onClick={()=>{setValues(saved.values);setError('')}}>Descartar</Button>
        <Button disabled={!dirty||busy} onClick={()=>request(true)}>Guardar cambios</Button>
      </div></div>}
    {busy&&<p role="status">Consultando el motor…</p>}
    <ProveedoresCine/>
  </section>
}
