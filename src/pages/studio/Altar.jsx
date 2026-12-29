import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Download, Printer, RefreshCw } from 'lucide-react'
import { AGENTES } from '@/lib/studio'
import { solicitudPrueba, tituloPrueba } from './estadoPrueba.js'
import { AccesoPrueba, SolicitudPrueba } from './SolicitudPrueba'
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

export function DisenoAltar({ estilo, cambiar, abrirCola, sucio, soloLectura = false }) {
  const [dorso, setDorso] = useState(false)
  const actual = estilos.find(e => e[0] === estilo) || estilos[0]
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
      <section className="studio-card space-y-4 p-5">
        <div>
          <h2 className="font-serif text-[24px] text-[#0B1D4F]">Altar de vida</h2>
          <p className="mt-1 text-[13px] text-gray-600">Los altares nuevos muestran la foto, el nombre y solo el mes y el año de fallecimiento. Los pedidos anteriores conservan su fecha original.</p>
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
        {!soloLectura && <p className="text-xs leading-5 text-gray-600">Al guardar, el nuevo frente se aplica a todos los altares pendientes y en proceso. Las aprobaciones anteriores dejan de ser válidas.</p>}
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
            alt={dorso ? 'Reverso original con el logo de Camino al Cielo' : `Frente de muestra con el diseño ${actual[1]}`} />
        </div>
        <p className="p-4 text-xs leading-5 text-gray-600">Muestra ficticia · A4 al 100 % · Cada altar mide aprox. 88 × 57 mm. Puedes imprimir dos copias del mismo altar o dos mascotas distintas en una hoja.</p>
      </section>
    </div>
  )
}

const base = '/studio/altares/'

function etiquetaAltar({ nombre, mesAnio, id }) {
  return [nombre, mesAnio, '#' + String(id).slice(0,8)].filter(Boolean).join(' · ')
}

function Descargar({ id, version, nombre, mesAnio, cantidad }) {
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const [lote,setLote] = useState(false)
  const [opciones,setOpciones] = useState(null)
  const [seleccion,setSeleccion] = useState('')
  const [intento,setIntento] = useState(0)
  const descarga = useRef(null)
  const segunda = opciones?.find(o => String(o.id) === seleccion)

  useEffect(() => () => descarga.current?.abort(), [])
  useEffect(() => {
    if (!lote) return
    let activo = true
    orbitApi(base+id+'/companeros?version='+encodeURIComponent(version)).then(lista => {
      if (activo) setOpciones(lista.filter(o => o.id !== id))
    }).catch(e => {
      if (activo) { setError(e.message); setOpciones([]) }
    })
    return () => { activo = false }
  }, [id,version,lote,intento])

  function reiniciar() {
    setSeleccion(''); setOpciones(null); setError('')
    setIntento(i => i+1)
  }

  async function descargar(otra) {
    const ctrl = new AbortController()
    descarga.current = ctrl
    setError(''); setOcupado(true)
    try {
      const blob = otra
        ? await orbitApiBlob(base+'lote', {
            method:'POST', signal:ctrl.signal,
            body:{ items:[{id,version}, {id:otra.id,version:otra.version}] },
          })
        : await orbitApiBlob(base+id+'/pdf?version='+encodeURIComponent(version), {signal:ctrl.signal})
      if (ctrl.signal.aborted) return
      if (blob.type !== 'application/pdf') throw Error('No llegó un PDF válido.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = otra ? 'Altares-'+id+'-'+otra.id+'.pdf' : 'Altar-'+id+'.pdf'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch (e) {
      if (ctrl.signal.aborted) return
      if (otra && e.status === 409) reiniciar()
      setError(e.message)
    } finally { setOcupado(false) }
  }
  return <div className="w-full min-w-0 space-y-2 sm:max-w-md">
    <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={() => descargar()} disabled={ocupado} className="min-h-11 grow">
        <Download size={15}/> Descargar PDF del altar
      </Button>
      <Button type="button" variant="secondary" aria-expanded={lote} disabled={ocupado} className="min-h-11 grow"
        onClick={() => { reiniciar(); setLote(!lote) }}>
        <Printer size={15}/> Imprimir dos mascotas
      </Button>
    </div>
    {lote && <section aria-label="Impresión de dos mascotas" className="space-y-3 rounded-xl border border-blue-100 bg-white p-3 text-sm text-blue-950">
      <p className="break-words"><strong className="block">Primera mascota</strong>{etiquetaAltar({nombre,mesAnio,id})}</p>
      {!opciones ? <p role="status">Buscando otros altares aprobados…</p> :
        opciones.length ? <>
          <label className="block font-bold">Segunda mascota
            <select value={seleccion} disabled={ocupado} onChange={e => { setSeleccion(e.target.value); setError('') }}
              className="mt-1 block min-h-11 w-full rounded-lg border border-blue-200 bg-white px-2 text-base font-normal focus:ring-2 focus:ring-blue-600">
              <option value="">Elige otro altar aprobado</option>
              {opciones.map(o => <option key={o.id} value={o.id}>{etiquetaAltar(o)}</option>)}
            </select>
          </label>
          <p>Una copia por mascota en una hoja A4 al 100 %. Para el reverso usa la configuración de cédulas con los puestos invertidos.</p>
          {(cantidad > 1 || segunda?.cantidad > 1) && <p className="font-medium text-amber-900">El pedido incluye más copias. Imprime las restantes por separado.</p>}
          <Button type="button" disabled={!segunda || ocupado} className="min-h-11 w-full" onClick={() => descargar(segunda)}>
            <Download size={15}/> Descargar PDF del lote
          </Button>
        </> : <>
          {!error && <p role="status">Todavía no hay otro altar aprobado para esta hoja.</p>}
          <Button type="button" variant="secondary" className="min-h-11" disabled={ocupado} onClick={reiniciar}>
            <RefreshCw size={15}/> Actualizar lista
          </Button>
        </>}
    </section>}
    {ocupado && <p role="status" className="text-sm">Preparando el PDF…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>
}

export function AltarProduccion({ id, foto, puedeRevisar }) {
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
    {dato?.estado === 'APROBADO' ? <Descargar key={dato.id+'-'+dato.version} {...dato}/> :
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status">{error || dato?.motivo || (dato ? 'Orbit Studio · ' + tituloPrueba('altar', dato.estado, true, dato.urgente) : 'Consultando el altar…')}</span>
        <AccesoPrueba id={id} dato={dato} pieza="altar" puedeRevisar={puedeRevisar}/>
        <button type="button" onClick={() => setContador(c => c+1)} className="min-h-11 cursor-pointer font-bold">Actualizar</button>
      </div>}
  </div>
}

const marcos = {
  azahar:[374,474,true], jardin:[382,480,true], herbario:[420,516,false], horizonte:[880,410,false],
}

function EditorFoto({ altar, original, ocupado, cancelar, guardar }) {
  const [ancho,alto,arco] = marcos[altar.estilo] || marcos.azahar
  const prev = altar.ajustes || altar.encuadre
  const [a,setA] = useState({
    modo:altar.ajustes?.modo || 'manual', mejorar:altar.ajustes?.mejorar ?? true,
    zoom:prev?.zoom || 1, x:Math.round(prev?.x ?? 50), y:Math.round(prev?.y ?? 35),
  })
  const posicion = a.x+'% '+a.y+'%'
  const manual = a.modo==='manual'
  const drag = useRef(null)
  function mover(e) {
    const p = drag.current
    if (!p || !manual || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const {width:w,height:h} = e.currentTarget.getBoundingClientRect()
    const escala = Math.max(w/p.w,h/p.h)*a.zoom
    const offset = (v,delta,espacio) => espacio<1 ? v : Math.max(0,Math.min(100,Math.round(v-delta*100/espacio)))
    setA({...a,x:offset(p.x,e.clientX-p.inicioX,p.w*escala-w), y:offset(p.y,e.clientY-p.inicioY,p.h*escala-h)})
  }
  return <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(290px,1fr)]">
    <div className="flex min-h-60 flex-col items-center justify-center gap-4 rounded-2xl bg-[#edf1e9] px-5 py-6">
      <div className="overflow-hidden bg-[#faf8ed] shadow-md outline outline-2 outline-offset-4 outline-[#ba995b]"
        style={{width:'100%',maxWidth:Math.min(460,ancho/alto*365),aspectRatio:ancho+'/'+alto,
          borderRadius:manual && arco ? '50% 50% 3% 3% / 40% 40% 2% 2%' : 0,
          touchAction:manual?'none':'auto',cursor:manual?'grab':'default'}}
        onPointerDown={e=>{
          const img=e.currentTarget.querySelector('img')
          if (!manual || !img.naturalWidth) return
          drag.current={inicioX:e.clientX,inicioY:e.clientY,x:a.x,y:a.y,w:img.naturalWidth,h:img.naturalHeight}
          e.currentTarget.setPointerCapture(e.pointerId)
        }} onPointerMove={mover} onLostPointerCapture={()=>{drag.current=null}}>
        <img src={original} alt="Vista del encuadre" draggable={false} className="block size-full select-none"
          style={{objectFit:manual?'cover':'contain', objectPosition:manual?posicion:'center',
            transformOrigin:posicion, transform:manual?'scale('+a.zoom+')':'none'}}/>
      </div>
      <p className="text-center text-xs text-[#365844]">{manual?'Arrastra la foto para moverla dentro del marco.':a.modo==='auto'?'El nuevo encuadre se calculará al generar la prueba.':'Se conservarán los cuatro bordes de la imagen.'}</p>
    </div>
    <div className="space-y-4">
      <h3 className="text-lg font-bold text-[#0B1D4F]">Ajustar foto</h3>
      <div role="group" aria-label="Tipo de encuadre" className="flex flex-wrap gap-1.5">
        {[['auto','Automático'],['manual','Manual'],['completa','Foto completa']].map(([k,t])=>
          <button type="button" key={k} aria-pressed={a.modo===k} className={`min-h-11 cursor-pointer rounded-xl border px-3 text-sm font-semibold ${a.modo===k?'border-blue-800 bg-blue-50 text-blue-900':'border-gray-200 text-gray-700 hover:bg-gray-50'}`}
          onClick={()=>setA({...a,modo:k})}>{t}</button>)}
      </div>
      {manual && <div>
        {[['zoom','Ampliación',1,2.5,.01],['x','Posición horizontal',0,100,1],['y','Posición vertical',0,100,1]].map(([k,t,min,max,step])=>
          <label key={k} className="block text-sm font-medium text-slate-700">
            <span className="flex justify-between">{t}<span className="tabular-nums">{Math.round(k==='zoom'?100*a[k]:a[k])}%</span></span>
            <input type="range" min={min} max={max} step={step} value={a[k]} aria-label={t} className="h-9 w-full cursor-pointer accent-[#174daa]"
              onChange={e=>setA({...a,[k]:Number(e.target.value)})}/>
          </label>)}
        <p className="text-xs text-slate-600">Amplía la foto si necesitas más espacio para moverla.</p>
      </div>}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold text-[#0B1D4F]">
        <input type="checkbox" checked={a.mejorar} className="size-4 accent-[#174daa]" onChange={e=>setA({...a,mejorar:e.target.checked})}/>
        Ajustar luz y nitidez al generar
      </label>
      <p className="text-sm leading-5 text-slate-600">La nueva prueba reemplazará la vista actual. La foto que envió la familia se conserva.</p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={ocupado} onClick={()=>guardar(a)}>{ocupado?'Guardando…':'Generar nueva prueba'}</Button>
        <Button variant="secondary" disabled={ocupado} onClick={cancelar}>Cancelar</Button>
      </div>
    </div>
  </div>
}

function useFotoAltar(id,version,tipo,activa) {
  const [foto,setFoto] = useState(null)
  useEffect(()=>{
    if (!activa) { setFoto(null); return }
    const ctrl = new AbortController()
    let url
    orbitApiBlob(base+id+'/'+tipo+'?version='+version,{signal:ctrl.signal}).then(blob=>{
      if (ctrl.signal.aborted) return
      if (blob.type!=='image/jpeg') throw Error('Imagen no válida.')
      url = URL.createObjectURL(blob)
      setFoto({url,version})
    }).catch(e=>{if (!ctrl.signal.aborted) setFoto({error:e.message,version})})
    return ()=>{ctrl.abort(); if(url) URL.revokeObjectURL(url)}
  },[id,version,tipo,activa])
  return activa && foto?.version===version ? foto : null
}

export function RevisarAltar({ altar, nombre, cerrar, actualizar, soloLectura = false, puedeImprimir = !soloLectura }) {
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const [editar,setEditar] = useState(false)
  const { id, version, estado, informe, motivo } = altar
  const hayPrueba = ['APROBADO','REVISION'].includes(estado)
  const original = useFotoAltar(id,version,'original',hayPrueba && altar.referencia)
  const prueba = useFotoAltar(id,version,'prueba',hayPrueba)
  const alertas = informe.filter(i=>i.revisar).length
  async function accion(tipo, ajustes) {
    if (soloLectura || ocupado) return
    setError(''); setOcupado(true)
    try {
      await orbitApi(base+id+'/'+tipo,{method:'POST',body:solicitudPrueba(tipo,version,ajustes)})
      setEditar(false)
      await actualizar()
    } catch (e) {
      setError(e.message)
      if (e.status === 409) await actualizar()
    } finally { setOcupado(false) }
  }
  return <Modal open title={`Altar de ${nombre} · ${tituloPrueba('altar', estado, soloLectura, altar.urgente)}`} onClose={cerrar} maxWidth="max-w-5xl">
    <div className="space-y-4">
      {motivo && <p className="text-sm font-semibold text-amber-900">{motivo}</p>}
      <SolicitudPrueba dato={altar} {...{soloLectura, ocupado, accion}}/>
      {estado==='GENERANDO' && <p role="status">Preparando la prueba y el PDF…</p>}
      {!soloLectura && editar && original?.url ? <EditorFoto altar={altar} original={original.url} ocupado={ocupado}
        cancelar={()=>setEditar(false)} guardar={a=>accion('generar',a)}/> :
      hayPrueba && <>
        <div className="grid items-start gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          {[[original,'Foto de la familia'],[prueba,estilos.find(e=>e[0]===altar.estilo)?.[1] || 'Prueba de impresión']].map(([f,t],i)=>
            <figure key={i}>
              <figcaption className="mb-2 text-sm font-bold text-[#17365c]">{t}</figcaption>
              <div className={`flex items-center justify-center overflow-hidden rounded-xl bg-[#eff3ef] ${i?'aspect-[880/576]':'aspect-[1.45] sm:aspect-square'}`}>
                {f?.url ? <img className="size-full object-contain" src={f.url} alt={i?'Prueba de impresión de '+nombre:'Foto original de '+nombre}/> :
                  <p role="status" className="p-3 text-sm">{f?.error || (!i && !altar.referencia ? 'Sin referencia para esta versión.' : 'Cargando imagen…')}</p>}
              </div>
            </figure>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-sm text-slate-600">Comprueba el nombre, el mes, el año, el rostro y las orejas.{puedeImprimir && ' Imprime en A4 al 100 % con los ajustes de cédulas.'}</p>
          {!soloLectura && estado==='REVISION' && <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={ocupado || !original?.url} onClick={()=>setEditar(true)}>Ajustar foto</Button>
            <Button disabled={!prueba?.url || ocupado} onClick={() => accion('aprobar')}><CheckCircle2 size={16}/> Aprobar para imprimir</Button>
          </div>}
          {puedeImprimir && estado==='APROBADO' && <Descargar key={id+'-'+version} {...altar}/>}
        </div>
        <h3 className="text-sm font-bold text-[#0B1D4F]">Control de calidad · {alertas ? alertas===1?'1 aviso':alertas+' avisos':'Sin avisos'}</h3>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {informe.map(a => <li key={a.clave} className={`rounded-xl p-3 text-[13px] leading-5 ${a.revisar ? 'bg-amber-50 text-amber-950' : 'bg-slate-50 text-slate-700'}`}>
            <strong>{AGENTES.find(g => g.clave===a.clave)?.nombre}{!a.activo ? ' · apagado' : a.revisar ? ' · revisar' : ''}</strong>
            <p>{a.texto}</p>
            {a.indicacion && <p className="mt-1 break-words font-bold">{a.indicacion}</p>}
          </li>)}
        </ul>
      </>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!soloLectura && (['ERROR','BLOQUEADO'].includes(estado) || (estado==='REVISION' && !editar && (!altar.referencia || prueba?.error || original?.error))) &&
        <Button variant="secondary" disabled={ocupado} onClick={()=>accion('generar')}><RefreshCw size={14}/>{version ? 'Volver a generar' : 'Generar PDF'}</Button>}
    </div>
  </Modal>
}
