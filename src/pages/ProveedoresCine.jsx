import {useState,useEffect} from 'react'
import {orbitApi} from '@/lib/orbitApi'
import {Button} from '@/components/ui/button'

const path='/digitales/cine/proveedores'
const labels={openai:'OpenAI',claude:'Claude'}
const links={openai:'https://platform.openai.com/api-keys',claude:'https://platform.claude.com/settings/keys'}
const roles={identity:'Identidad',editor:'Montaje',photography:'Fotografía',sound:'Sonido',quality:'Control de calidad'}
const style='min-h-11 w-full min-w-0 rounded-lg border border-gray-300 px-3 bg-white text-sm focus-visible:ring-2 focus-visible:ring-teal-700'

export default function ProveedoresCine(){
  const [data,setData]=useState(null),[draft,setDraft]=useState({})
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('')
  const dirty=data&&JSON.stringify(draft)!==JSON.stringify(data.assignments)
  async function run(action,provider,key){
    if(action==='remove'&&!window.confirm('¿Eliminar la clave de video y sus preferencias de modelo? La clave seguirá existiendo en el proveedor.'))return
    setBusy(true);setError('');setMessage('')
    try{
      const result=await orbitApi(path,action?{method:'POST',body:{action,provider,key,version:data.version,assignments:action==='assign'?draft:undefined}}:{})
      if(!result.accounts)throw Error('No se pudo consultar el estado de la conexión.')
      setData(result);setDraft(result.assignments)
      if(action)setMessage(action==='assign'?'Preferencias guardadas. La producción sigue siendo local.':action==='remove'?'Conexión eliminada.':'Acceso al catálogo verificado. Revisa las preferencias de modelo.')
    }catch(e){setError(e.message||'Error de conexión.')}
    finally{setBusy(false)}
  }
  useEffect(()=>{run()},[])
  return <section className="border-t pt-5 space-y-4">
    <h2 className="font-semibold">Conexiones de API para video</h2>
    <p className="text-sm text-gray-600">Verificar consulta los modelos de la cuenta. No genera contenido ni confirma saldo. Para OpenAI usa una clave de proyecto, independiente de tu sesión de ChatGPT.</p>
    {data?.pilot&&<p className="text-sm bg-teal-50 rounded-lg p-3 text-teal-900">Piloto de revisión técnica · Claude Haiku 4.5 · {data.pilot.attempts}/10 intentos · USD {data.pilot.usd.toFixed(4)} estimados en respuestas confirmadas. Límite total de USD 10. Solo se envían métricas, sin fotos ni textos familiares.</p>}
    {data&&<div className="grid gap-3 md:grid-cols-2">{Object.entries(labels).map(([id,label])=>{
      const account=data.accounts[id]
      return <div key={id} className="rounded-xl p-4 border bg-white space-y-3">
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{label}</h3>
        <span className={'text-xs '+(account?'text-teal-800':'text-gray-600')}>{account?'Catálogo verificado':'Sin conectar'}</span></div>
        {account&&<p className="text-xs text-gray-600">{account.models.length} modelos · {new Date(account.at).toLocaleString('es-CO')}</p>}
        {account?<div className="flex gap-2 flex-wrap">
          <Button disabled={busy||dirty} variant="secondary" onClick={()=>run('refresh',id)}>Volver a verificar</Button>
          <Button disabled={busy||dirty} variant="secondary" onClick={()=>run('remove',id)}>Desconectar</Button>
        </div>:<form className="space-y-2" autoComplete="off" onSubmit={e=>{
          e.preventDefault()
          const input=e.currentTarget.elements.secret
          const secret=input.value.trim()
          input.value=''
          run('connect',id,secret)
        }}>
          <label className="text-sm block" htmlFor={'key-'+id}>Clave de API de {label}</label>
          <input id={'key-'+id} type="password" name="secret" required maxLength={503} autoComplete="new-password" className={style} disabled={busy||dirty}/>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <a href={links[id]} target="_blank" rel="noreferrer" className="underline text-sm text-teal-800">Obtener clave</a>
            <Button type="submit" disabled={busy||dirty}>Verificar y guardar</Button>
          </div>
        </form>}
      </div>
    })}</div>}
    {data&&Object.keys(data.accounts).length>0&&<>
      <h3 className="font-semibold text-sm">Modelos preferidos para futuras revisiones</h3>
      <p className="text-sm text-gray-600">Estas preferencias no cambian el piloto técnico. El catálogo puede incluir modelos sin soporte para imágenes.</p>
      {Object.entries(roles).map(([id,label])=><label key={id} className="grid gap-2 sm:grid-cols-[180px_1fr] items-center text-sm">
        {label}<select className={style} disabled={busy} value={draft[id]?JSON.stringify(draft[id]):''} onChange={e=>{
          const copy={...draft}
          if(e.target.value)copy[id]=JSON.parse(e.target.value)
          else delete copy[id]
          setDraft(copy);setMessage('')
        }}>
          <option value="">Solo local</option>
          {Object.entries(data.accounts).map(([provider,a])=><optgroup key={provider} label={labels[provider]}>
            {a.models.map(model=><option key={model} value={JSON.stringify({provider,model})}>{labels[provider]} · {model}</option>)}
          </optgroup>)}
        </select>
      </label>)}
      <div className="flex gap-2 flex-wrap">
        <Button disabled={busy||!dirty} onClick={()=>run('assign')}>Guardar preferencias</Button>
        <Button disabled={busy||!dirty} variant="secondary" onClick={()=>setDraft(data.assignments)}>Descartar</Button>
      </div>
    </>}
    <p role="status" className="text-sm text-teal-800">{busy?'Consultando…':message}</p>
    {error&&<p role="alert" className="text-sm text-red-800">{error} <button className="underline min-h-11" onClick={()=>run()}>Recargar</button></p>}
  </section>
}
