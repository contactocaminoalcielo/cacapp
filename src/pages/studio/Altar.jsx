import { useEffect, useState } from 'react'
import { CheckCircle2, Download, RefreshCw } from 'lucide-react'
import { AGENTES } from '@/lib/studio'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import azahar from '@/assets/altar/azahar.jpg'
import herbario from '@/assets/altar/herbario.jpg'
import jardin from '@/assets/altar/jardin.jpg'
import horizonte from '@/assets/altar/horizonte.jpg'
import reverso from '@/assets/altar/Reverso.jpg'

const estilos = [
  ['azahar', 'Jardín de azahar', 'Acuarela verde, flores blancas y una huella dorada sobre el nombre.', azahar],
  ['herbario', 'Herbario', 'Retrato amplio, tipografía clásica y una rama dorada. Recomendado para fotos verticales.', herbario],
  ['jardin', 'Jardín de luz', 'Un arco enmarca el retrato sobre la acuarela del reverso. Para fotos con espacio sobre las orejas.', jardin],
  ['horizonte', 'Horizonte', 'Foto panorámica y nombre en cursiva sobre marfil. Ideal para imágenes horizontales.', horizonte],
]

export function DisenoAltar({ estilo, cambiar, abrirCola, sucio }) {
  const [dorso, setDorso] = useState(false)
  const actual = estilos.find(e => e[0] === estilo) || estilos[0]
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
      <section className="studio-card space-y-4 p-5">
        <div>
          <h2 className="font-serif text-[24px] text-[#0B1D4F]">Altar de vida</h2>
          <p className="mt-1 text-[13px] text-gray-600">La foto de la familia, el nombre y la fecha de fallecimiento de la ficha son los únicos datos que cambian.</p>
        </div>
        <div className="space-y-2">
          {estilos.map(([k,t,nota,img]) => (
            <button type="button" key={k} aria-pressed={actual[0] === k} onClick={() => { cambiar(k); setDorso(false) }}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border-2 p-3 text-left hover:border-blue-300 ${actual[0]===k ? 'border-blue-700 bg-blue-50' : 'border-gray-100'}`}>
              <img src={img} alt="" className="w-[29%] rounded shadow-sm" />
              <span className="min-w-0">
                <strong className="block text-sm text-[#0B1D4F]">{t}</strong>
                <span className="block text-xs leading-5 text-gray-600">{nota}</span>
              </span>
            </button>
          ))}
        </div>
        <p className="text-xs leading-5 text-gray-600">Al guardar, el nuevo frente se aplica a todos los altares pendientes y en proceso. Las aprobaciones anteriores dejan de ser válidas.</p>
        <Button variant="secondary" disabled={sucio} onClick={abrirCola}>Ver altares en cola</Button>
      </section>
      <section className="studio-card order-first overflow-hidden lg:order-last">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h3 className="font-serif text-xl text-[#0B1D4F]">{actual[1]}</h3>
          <div className="toggle-tabs">
            {['Frente','Reverso'].map((t,i) => <button key={t} type="button" aria-pressed={dorso===!!i}
              onClick={() => setDorso(!!i)} className={`toggle-tab min-h-11 ${dorso===!!i ? 'active' : ''}`}>{t}</button>)}
          </div>
        </div>
        <div className="bg-[#edf0e9] p-5 sm:p-10">
          <img className="mx-auto w-full max-w-[620px] shadow-xl" src={dorso ? reverso : actual[3]}
            alt={dorso ? 'Reverso original con el logo de Camino al Cielo' : `Frente de muestra de Luna con el diseño ${actual[1]}`} />
        </div>
        <p className="p-4 text-xs leading-5 text-gray-600">Muestra ficticia · A4 al 100 % · Hasta dos copias de aprox. 88 × 57 mm por hoja. El reverso conserva los puestos invertidos de cédulas.</p>
      </section>
    </div>
  )
}

export const TITULOS = {
  SIN_FOTO:'Esperando foto', PENDIENTE:'En cola', EN_COLA:'En cola', PAUSADO:'Generar', GENERANDO:'Generando…',
  REVISION:'Revisar prueba', APROBADO:'PDF aprobado', ERROR:'Reintentar', BLOQUEADO:'Revisar datos',
}

const base = '/studio/altares/'

function Descargar({ id, version }) {
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  async function descargar() {
    setError(''); setOcupado(true)
    try {
      const blob = await orbitApiBlob(base+id+'/pdf?version='+version)
      if (blob.type !== 'application/pdf') throw Error('No llegó un PDF válido.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = 'Altar-'+id+'.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  return <div>
    <Button onClick={descargar} disabled={ocupado}><Download size={15}/> Descargar PDF del altar</Button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>
}

export function AltarProduccion({ id, foto }) {
  const [dato,setDato] = useState(null)
  const [error,setError] = useState('')
  const [contador,setContador] = useState(0)
  useEffect(() => {
    let activo = true
    setError(''); setDato(null)
    orbitApi(base+id).then(r => { if (activo) setDato(r) }).catch(e => { if (activo) setError(e.message) })
    return () => { activo = false }
  },[id,foto,contador])
  return <div className="space-y-2 rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
    {dato?.estado === 'APROBADO' ? <Descargar {...dato}/> :
      <div className="flex items-center justify-between gap-2">
        <span>{error || dato?.motivo || (dato ? 'Orbit Studio · ' + TITULOS[dato.estado] : 'Consultando el altar…')}</span>
        <button type="button" onClick={() => setContador(c => c+1)} className="min-h-11 cursor-pointer font-bold">Actualizar</button>
      </div>}
  </div>
}

export function RevisarAltar({ altar, nombre, cerrar, actualizar }) {
  const [prueba,setPrueba] = useState(null)
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const { id, version, estado, informe, motivo } = altar
  const hayPrueba = ['APROBADO','REVISION'].includes(estado)
  useEffect(() => {
    setPrueba(null); setError('')
    if (!hayPrueba) return
    let url
    const ctrl = new AbortController()
    orbitApiBlob(base+id+'/prueba?version='+version,{signal:ctrl.signal}).then(blob => {
      if (ctrl.signal.aborted) return
      if (blob.type !== 'image/jpeg') throw Error('No llegó la prueba del altar.')
      url = URL.createObjectURL(blob)
      setPrueba({url,version})
    }).catch(e => { if (!ctrl.signal.aborted) setError(e.message) })
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  },[id,version,hayPrueba])

  async function accion(tipo) {
    setError(''); setOcupado(true)
    try {
      await orbitApi(base+id+'/'+tipo,{method:'POST',body:{version}})
      await actualizar()
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }
  const visible = prueba && prueba.version === version
  return <Modal open title={`Altar de ${nombre} · ${TITULOS[estado]}`} onClose={cerrar} maxWidth="max-w-4xl">
    <div className="space-y-4">
      {motivo && <p className="text-sm font-semibold text-amber-900">{motivo}</p>}
      {['PENDIENTE','EN_COLA'].includes(estado) && <p role="status">Orbit generará la prueba en cuanto llegue su turno.</p>}
      {estado==='GENERANDO' && <p role="status">Preparando la prueba y el PDF…</p>}
      {hayPrueba && <div className="grid items-start gap-5 md:grid-cols-[1.3fr_1fr]">
        <div className="space-y-3">
          {visible ? <img className="w-full shadow-md" src={prueba.url} alt={`Prueba de impresión de ${nombre}`}/>
            : <p role="status">Cargando prueba…</p>}
          <p className="text-xs leading-5 text-gray-600">Comprueba la mascota, las orejas, el nombre y la fecha. Si la foto necesita un cambio, reemplázala en Producción. Imprime al 100 % con la configuración de cédulas.</p>
        </div>
        <ul className="space-y-2">
          {informe.map(a => <li key={a.clave} className={`rounded-lg p-2 text-xs ${a.revisar ? 'bg-amber-50 text-amber-950' : 'bg-gray-50 text-gray-700'}`}>
            <strong>{AGENTES.find(g => g.clave===a.clave)?.nombre}{!a.activo ? ' · apagado' : a.revisar ? ' · revisar' : ''}</strong>
            <p>{a.texto}</p>
            {a.indicacion && <p className="mt-1 break-words font-bold">{a.indicacion}</p>}
          </li>)}
        </ul>
      </div>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {estado==='REVISION' && <Button disabled={!visible || ocupado} onClick={() => accion('aprobar')}><CheckCircle2 size={16}/> Aprobar para imprimir</Button>}
        {estado==='APROBADO' && <Descargar id={id} version={version}/>}
        {!['SIN_FOTO','APROBADO','GENERANDO','EN_COLA','PENDIENTE'].includes(estado) &&
          <Button variant="secondary" disabled={ocupado} onClick={() => accion('generar')}><RefreshCw size={14}/>{version ? 'Volver a generar' : 'Generar PDF'}</Button>}
      </div>
    </div>
  </Modal>
}
