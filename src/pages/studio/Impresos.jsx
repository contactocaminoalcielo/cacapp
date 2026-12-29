import { useEffect, useId, useRef, useState } from 'react'
import { CheckCircle2, Download, Printer, RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { AGENTES } from '@/lib/studio'
import { tituloPrueba } from './estadoPrueba.js'
import { Modal } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { afiche, postales } from '../../../orbit-backend/pdf/impresos/plantillas.json'
import { PIN } from '../../../orbit-backend/src/impresos/pin.js'

const base = '/studio/impresos/'
export const esImpreso = clave => clave==='postales' || clave==='afiche' || clave==='pin'
const posiciones = {
  pin:['Retrato'],
  afiche:['Centro','Arriba izquierda','Arriba derecha','Lado izquierdo','Lado derecho','Corazón'],
  postales:['Postal izquierda','Postal derecha'],
}
const instrucciones = {
  pin:'A4 vertical, al 100 %, sin ajustar a la página.',
  afiche:'Papel de 29,7 × 43 cm, una cara. Imprime al 100 %.',
  postales:'A3 a doble cara, al 100 %. Voltea por el borde largo.',
}
const posicionesNombre = {auto:'Automática', abajo:'Abajo', arriba:'Arriba', izquierda:'Izquierda', derecha:'Derecha'}
const archivo = (p,tipo) => base+p.id+'/'+tipo+'?version='+p.version
const titulo = p => ({pin:'Pin Esperanza',postales:'Postales',afiche:'Afiche'})[p.pieza]
const cantidad = n => n===1 ? '1 pareja' : n+' parejas'
function nombreFoto(indice,sustitucion) {
  if (!sustitucion) return 'Foto '+(indice+1)
  const origen = sustitucion.pieza==='postales' ? 'de las postales' :
    sustitucion.pieza==='afiche' ? 'del afiche' : 'de otro recordatorio'
  return 'Foto '+(sustitucion.indice+1)+' '+origen
}
function motivoReemplazo({motivo}) {
  const texto = motivo?.trim() || 'El rostro está cortado en la foto original'
  return texto[0].toUpperCase()+texto.slice(1)+(/[.!?]$/.test(texto) ? '' : '.')
}

function Descargar({ pieza, items, actualizar, disabled }) {
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const peticion = useRef(null)
  useEffect(()=>()=>peticion.current?.abort(),[])
  async function descargar() {
    const ctrl = new AbortController()
    peticion.current=ctrl
    setError('')
    setOcupado(true)
    try {
      const blob = items
        ? await orbitApiBlob(base+'lote',{method:'POST',body:{items},signal:ctrl.signal})
        : await orbitApiBlob(archivo(pieza,'pdf'),{signal:ctrl.signal})
      if (ctrl.signal.aborted) return
      if (blob.type!=='application/pdf') throw Error('No llegó un PDF válido.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = items ? 'Postales-lote.pdf' : titulo(pieza)+'-'+pieza.id+'.pdf'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),30000)
    } catch (e) {
      if (ctrl.signal.aborted) return
      setError(e.message)
      if (e.status===409) actualizar()
    } finally { setOcupado(false) }
  }
  return <div className="space-y-2">
    {pieza && <p className="text-sm leading-5 text-slate-700">{instrucciones[pieza.pieza]}</p>}
    <Button type="button" className="min-h-11 whitespace-normal" disabled={disabled || ocupado} onClick={descargar}>
      <Download size={16}/>{ocupado ? 'Preparando PDF…' : items ? 'Descargar PDF del lote' : 'Descargar PDF de impresión'}
    </Button>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>
}

function AccesoPrueba({id,dato,puedeRevisar}) {
  if (!puedeRevisar || dato?.id!==id || !esImpreso(dato?.pieza) ||
      ['SIN_FOTO','APROBADO'].includes(dato.estado)) return null
  const destino=new URLSearchParams({v:'cola',pieza:dato.pieza,pedido:id,revisar:'1'})
  return <a href={'/#/studio?'+destino} target="_blank" rel="noopener noreferrer"
    className="inline-flex min-h-11 items-center rounded-lg bg-blue-800 px-3 text-xs font-semibold text-white hover:bg-blue-900">
    Abrir prueba en Studio<span className="sr-only"> en otra pestaña</span>
  </a>
}

export function ImpresoProduccion({ id, fotos, puedeRevisar }) {
  const [dato,setDato] = useState(null)
  const [intento,setIntento] = useState(0)
  const actualizar = () => setIntento(i=>i+1)
  useEffect(()=>{
    let vigente=true
    setDato(null)
    orbitApi(base+id).then(p=>{ if (vigente) setDato(p) })
      .catch(e=>{ if (vigente) setDato({motivo:e.message}) })
    return ()=>{ vigente=false }
  },[id,fotos,intento])
  return <div className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
    {dato?.estado==='APROBADO' && dato.id===id
      ? <Descargar key={dato.version} pieza={dato} actualizar={actualizar}/>
      : <div className="flex flex-wrap items-center justify-between gap-2">
        <span role="status">{dato?.motivo || (dato ? 'Orbit Studio · '+tituloPrueba(dato.pieza, dato.estado) : 'Consultando el PDF…')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <AccesoPrueba id={id} dato={dato} puedeRevisar={puedeRevisar}/>
          <Button type="button" variant="secondary" className="min-h-11" onClick={actualizar}>Actualizar</Button>
        </div>
      </div>}
  </div>
}

export function LotePostales({pedidos,actualizar}) {
  const [items,elegir] = useState(null)
  const seleccion = items?.map(i=>pedidos.find(p=>p.id===i.id && p.version===i.version)) || []
  const cambio = seleccion.some(p=>!p)
  const total = seleccion.reduce((n,p)=>n+(p?.cantidad || 0),0)
  return <section className="studio-card flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
    <div>
      <h3 className="font-serif text-xl text-[#0B1D4F]">Postales para imprimir</h3>
      <p className="mt-1 text-sm text-slate-700">Cuatro parejas por hoja A3 con sus reversos. Selecciona de dos a cuatro pedidos aprobados para reunirlos.</p>
    </div>
    <Button type="button" className="min-h-11" variant="secondary" disabled={pedidos.length<2} onClick={()=>elegir([])}>
      <Printer size={16}/>Armar lote · {pedidos.length} disponibles
    </Button>
    {items && <Modal open title="Armar lote de postales" onClose={()=>elegir(null)}>
      <div className="space-y-4 text-sm text-slate-700">
        <p>Elige en el orden en que quieres imprimir. Se mantienen el fondo aprobado y todas las parejas de cada pedido.</p>
        <div className="max-h-[40vh] space-y-2 overflow-y-auto">
          {pedidos.map(p=>{
            const orden=seleccion.indexOf(p)
            return <label key={p.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-slate-200 p-3 has-checked:border-blue-600 has-checked:bg-blue-50">
              <input type="checkbox" checked={orden>=0} disabled={cambio || (orden<0 && (items.length===4 || p.cantidad+total>40))}
                onChange={()=>elegir(orden<0 ? [...items,{id:p.id,version:p.version}] : items.filter(i=>i.id!==p.id))}
                className="size-5 shrink-0 accent-blue-700"/>
              <span className="min-w-0 flex-1 break-words"><strong>{orden>=0 && (orden+1)+'. '}{p.nombre}</strong>
                <span className="block text-xs">#{p.id.slice(0,8)} · {p.fondo==='marmol' ? 'Mármol' : 'Dorado'}</span></span>
              {cantidad(p.cantidad)}
            </label>
          })}
        </div>
        {cambio ? <p role="alert">Cambió una prueba. Vuelve a elegir los pedidos.</p> :
          <p role="status">{cantidad(total)} · {Math.ceil(total/4)} {total<=4 ? 'hoja' : 'hojas'} · {instrucciones.postales}</p>}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="ghost" className="min-h-11" disabled={!items.length} onClick={()=>elegir([])}>Limpiar</Button>
          <Descargar items={items} actualizar={actualizar} disabled={cambio || items.length<2}/>
        </div>
      </div>
    </Modal>}
  </section>
}

function Deslizador({etiqueta,valor,cambiar,min=0,max=100,unidad=''}) {
  return <label className="grid min-h-11 grid-cols-[5.5rem_1fr_3rem] items-center gap-2 text-[13px]">
    <span>{etiqueta}</span>
    <input type="range" className="min-h-9 w-full min-w-0 cursor-pointer accent-blue-700" min={min} max={max}
      value={valor} onChange={e=>cambiar(Number(e.target.value))}/>
    <span className="text-right font-semibold tabular-nums">{valor}{unidad}</span>
  </label>
}

const inicial = indice => ({indice,modo:'auto',x:50,y:50,zoom:1,auto:true,brillo:0,color:0,nitidez:0})
const select = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm'
function Encuadre({marco,foto,ajuste}) {
  const id = useId()
  const {modo,x,y,zoom,brillo,color} = ajuste
  const posicion = x+'% '+y+'%'
  const filtro = {filter:'brightness('+(1+brillo*.003)+') saturate('+(1+color/100)+')'}
  const [fallo,setFallo] = useState(false)
  if (fallo || !foto) return <p className="p-5">No se pudo mostrar la foto. Comprueba la prueba generada.</p>
  if (modo!=='manual') return <img src={foto} referrerPolicy="no-referrer" alt="Foto de la familia" onError={()=>setFallo(true)}
    style={filtro} className="mx-auto max-h-72 rounded-lg object-contain"/>
  return <svg className="mx-auto max-h-80 w-full" viewBox={[marco.x,marco.y,marco.w,marco.h].join(' ')}
    aria-label="Encuadre manual en el marco de impresión" role="img">
    <defs><clipPath id={id}>
      {marco.clip ? <path d={marco.clip}/> : <rect x={marco.x} y={marco.y} width={marco.w} height={marco.h} rx={marco.radio}/>}
    </clipPath></defs>
    <foreignObject x={marco.x} y={marco.y} width={marco.w} height={marco.h} clipPath={'url(#'+id+')'}>
      <img src={foto} referrerPolicy="no-referrer" alt="" onError={()=>setFallo(true)} className="size-full object-cover"
        style={{...filtro,objectPosition:posicion,transformOrigin:posicion,transform:'scale('+zoom+')'}}/>
    </foreignObject>
  </svg>
}

// La lista del portal conserva la toma recortada. La imagen usada en su lugar
// se consulta con sesión y se libera al salir de ese índice o del editor.
function Reemplazo({pieza,marco,ajuste,actualizar}) {
  const [foto,setFoto] = useState('')
  const [error,setError] = useState('')
  const [intento,setIntento] = useState(0)
  const ruta = archivo(pieza,'foto')+'&indice='+ajuste.indice
  useEffect(()=>{
    const ctrl = new AbortController()
    let url
    setError('')
    orbitApiBlob(ruta,{signal:ctrl.signal}).then(blob=>{
      if (ctrl.signal.aborted) return
      if (blob.type!=='image/jpeg') throw Error()
      url=URL.createObjectURL(blob)
      setFoto(url)
    }).catch(e=>{
      if (!ctrl.signal.aborted) setError(e.status===409 ? 'cambio' : 'fallo')
    })
    return ()=>{ ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  },[ruta,intento])
  if (error) return <div className="space-y-2">
    <p role="alert">{error==='cambio' ? 'Cambió la foto elegida. Actualiza el pedido antes de continuar.' :
      'No se pudo cargar la foto de reemplazo.'}</p>
    <Button type="button" className="min-h-11" variant="secondary" onClick={()=>{
      if (error==='cambio') actualizar()
      setIntento(n=>n+1)
    }}>
      {error==='cambio' ? 'Actualizar pedido' : 'Volver a cargar'}
    </Button>
  </div>
  return foto ? <Encuadre foto={foto} marco={marco} ajuste={ajuste}/> :
    <p role="status">Cargando la foto de reemplazo…</p>
}

function elegirOrigen(fotos,originales) {
  return fotos.map(({original,...f})=>originales.has(f.indice) ? {...f,original:true} : f)
}

function Editor({pieza,urls,guardar,cancelar,ocupado,actualizar}) {
  const [pos,elegir] = useState(0)
  const [fondo,setFondo] = useState(pieza.fondo)
  const [fotos,setFotos] = useState(()=>pieza.encuadres.map((e,i)=>({
    ...inicial(e.indice), x:Math.round(e.x), y:Math.round(e.y), zoom:e.zoom, ...pieza.ajustes?.fotos[i],
  })))
  // La elección sigue a la foto incluso al intercambiar o repetir posiciones.
  const [originales,setOriginales] = useState(()=>new Set(fotos.filter(f=>f.original).map(f=>f.indice)))
  const reemplazos = new Map(pieza.encuadres.filter(e=>e.sustitucion).map(e=>[e.indice,e.sustitucion]))
  const etiqueta = indice => nombreFoto(indice,!originales.has(indice) && reemplazos.get(indice))
  const actual = fotos[pos]
  const sustitucion = reemplazos.get(actual.indice)
  const usarOriginal = originales.has(actual.indice)
  function elegirOriginal() {
    const siguiente = new Set(originales)
    if (usarOriginal) siguiente.delete(actual.indice)
    else siguiente.add(actual.indice)
    setOriginales(siguiente)
  }
  const cambiar = cambios => setFotos(fs=>fs.map((f,i)=>i===pos ? {...f,...cambios} : f))
  const nombres = posiciones[pieza.pieza]
  const usadas = new Set(fotos.map(f=>f.indice))
  // Una toma adicional del mismo pedido ya figura como reemplazo. Se vuelve
  // a ofrecer por separado si la persona restaura la foto recortada.
  const adicionales = new Set()
  for (const [indice,s] of reemplazos) {
    if (s.mismoPedido && !originales.has(indice)) adicionales.add(s.indice)
  }
  const libres = urls.map((_,i)=>i).filter(i=>!usadas.has(i) && !adicionales.has(i))
  const intercambiables = fotos.map((f,i)=>i).filter(i=>fotos[i].indice!==actual.indice)
  function elegirFoto(valor) {
    const [accion,numero] = valor.split('-')
    const destino = Number(numero)
    if (accion==='intercambiar') {
      // Cada foto conserva sus ajustes al pasar al otro marco.
      setFotos(fs=>fs.map((f,i)=>i===pos ? fs[destino] : i===destino ? fs[pos] : f))
    } else if (destino!==actual.indice) {
      cambiar(inicial(destino))
    }
  }
  const pin = pieza.pieza==='pin'
  const marco = pin ? PIN.marco : fondo ? postales.plantillas[fondo==='marmol' ? 1 : 0] : afiche.fotos[pos]
  return <fieldset disabled={ocupado} className="grid min-w-0 gap-4 md:grid-cols-[1.2fr_1fr]">
    <div className="min-w-0 space-y-3">
      {pin ? <p className="font-bold text-[#0B1D4F]">Foto elegida por la familia</p> :
      <div className="flex flex-wrap gap-2" role="group" aria-label="Posición en la plantilla">
        {nombres.map((nombre,i)=><button key={nombre} type="button" aria-pressed={pos===i}
          className="min-h-11 cursor-pointer rounded-xl bg-slate-100 px-3 text-xs font-bold text-slate-700 aria-pressed:bg-[#0B1D4F] aria-pressed:text-white"
          onClick={()=>elegir(i)}>{nombre} · {etiqueta(fotos[i].indice)}</button>)}
      </div>}
      <figure className="rounded-xl bg-slate-100 p-4">
        {sustitucion && !usarOriginal
          ? <Reemplazo key={actual.indice} pieza={pieza} marco={marco} ajuste={actual} actualizar={actualizar}/>
          : <Encuadre key={actual.indice} marco={marco} ajuste={actual} foto={urls[actual.indice]}/>}
        <figcaption className="mt-3 text-center text-xs leading-5 text-slate-700">
          {actual.modo==='manual' ? 'Encuadre manual' : etiqueta(actual.indice)} · La nueva prueba mostrará el retoque y el recorte finales.
        </figcaption>
      </figure>
      {sustitucion && <div className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-950">
        <p>{motivoReemplazo(sustitucion)} Los agentes eligieron la {nombreFoto(actual.indice,sustitucion).toLowerCase()} de la misma mascota.</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
          <input type="checkbox" checked={usarOriginal} onChange={elegirOriginal} className="size-5 shrink-0 accent-blue-700"/>
          Usar la foto original {actual.indice+1}{fotos.filter(f=>f.indice===actual.indice).length>1 && ' en todas sus posiciones'}
        </label>
      </div>}
      {!pin && <div className={fondo ? 'grid gap-2 sm:grid-cols-2' : 'grid gap-2'}>
        <label>Imagen de origen
          <select className={select} value={'foto-'+actual.indice} onChange={e=>elegirFoto(e.target.value)}>
            <option value={'foto-'+actual.indice}>{etiqueta(actual.indice)}</option>
            {intercambiables.length>0 && <optgroup label="Intercambiar con">
              {intercambiables.map(i=><option key={i} value={'intercambiar-'+i}>{etiqueta(fotos[i].indice)} · {nombres[i]}</option>)}
            </optgroup>}
            {libres.length>0 && <optgroup label="Fotos sin usar">
              {libres.map(i=><option key={i} value={'foto-'+i}>{etiqueta(i)}</option>)}
            </optgroup>}
            {intercambiables.length>0 && <optgroup label="Repetir en este espacio">
              {urls.map((_,i)=>usadas.has(i) && i!==actual.indice && <option key={i} value={'foto-'+i}>Repetir {etiqueta(i).toLowerCase()}</option>)}
            </optgroup>}
          </select>
        </label>
        {fondo && <label>Fondo del par
          <select className={select} value={fondo} onChange={e=>setFondo(e.target.value)}>
            <option value="dorado">Dorado</option><option value="marmol">Mármol</option>
          </select>
        </label>}
      </div>}
    </div>
    <div className="min-w-0 space-y-2">
      {pin && <label className="block font-bold text-[#0B1D4F]">Posición del nombre
        <select className={select+' mt-1 font-normal'} value={actual.posicion || 'auto'} onChange={e=>cambiar({posicion:e.target.value})}>
          {Object.entries(posicionesNombre).map(([k,nombre])=><option key={k} value={k}>{nombre}</option>)}
        </select>
      </label>}
      <label className="block font-bold text-[#0B1D4F]">Encuadre
        <select className={select+' mt-1 font-normal'} value={actual.modo} onChange={e=>cambiar({modo:e.target.value})}>
          <option value="auto">Automático</option><option value="completa">Foto completa</option><option value="manual">Manual</option>
        </select>
      </label>
      {actual.modo==='manual' && <div>
        <Deslizador etiqueta="Ampliación" valor={Math.round(actual.zoom*100)} cambiar={v=>cambiar({zoom:v/100})} min={100} max={250} unidad="%"/>
        <Deslizador etiqueta="Horizontal" valor={actual.x} cambiar={x=>cambiar({x})} unidad="%"/>
        <Deslizador etiqueta="Vertical" valor={actual.y} cambiar={y=>cambiar({y})} unidad="%"/>
      </div>}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 border-t border-slate-200 font-bold text-[#0B1D4F]">
        <input type="checkbox" checked={actual.auto} className="size-5 accent-blue-700" onChange={e=>cambiar({auto:e.target.checked})}/>
        Retoque automático
      </label>
      <div>
        <Deslizador etiqueta="Luz" valor={actual.brillo} cambiar={brillo=>cambiar({brillo})} min={-100}/>
        <Deslizador etiqueta="Color" valor={actual.color} cambiar={color=>cambiar({color})} min={-100}/>
        <Deslizador etiqueta="Nitidez" valor={actual.nitidez} cambiar={nitidez=>cambiar({nitidez})}/>
        <p className="text-xs leading-5 text-slate-600">{actual.auto ? 'Con nitidez en cero, el agente elige la intensidad. La luz y el color se suman al ajuste automático.' :
          'Deja los tres controles en cero para conservar el color y la nitidez originales.'}</p>
      </div>
      <Button type="button" variant="ghost" className="min-h-11 text-slate-700" onClick={()=>cambiar(inicial(actual.indice))}>
        <RotateCcw size={14}/>Restablecer ajustes de esta foto
      </Button>
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
        <Button type="button" className="min-h-11" variant="secondary" onClick={cancelar}>Cancelar</Button>
        <Button type="button" className="min-h-11" onClick={()=>guardar({fotos:elegirOrigen(fotos,originales),fondo})}>Generar nueva prueba</Button>
      </div>
    </div>
  </fieldset>
}

const estadosVision = {
  correcto:'La IA verificó el pin',
  corregido:'La IA corrigió el pin',
  revisar:'La IA detectó detalles por revisar',
  error:'Falló la revisión visual con IA',
  omitido:'Se omitió la revisión visual con IA',
}

function RevisionPin({vision}) {
  if (!vision || !Object.hasOwn(estadosVision,vision.estado)) return null
  const {estado,modelo,consultas,opciones,cambios,problemas} = vision
  const verificado = estado==='correcto' || estado==='corregido'
  const detalles = [
    modelo,
    consultas>0 && (consultas===1 ? '1 consulta' : consultas+' consultas'),
    opciones>1 && opciones+' opciones',
  ].filter(Boolean)
  return <div role="status" className={'space-y-1 break-words rounded-lg p-3 '+
    (verificado ? 'bg-teal-50 text-teal-950' : 'bg-amber-50 text-amber-950')}>
    <strong>{estadosVision[estado]}</strong>
    {cambios?.map(c=><p key={c}>{c}</p>)}
    {problemas?.map(p=><p key={p}>{p}</p>)}
    {detalles.length>0 && <p className="text-xs">{detalles.join(' · ')}</p>}
  </div>
}

function Informe({pieza}) {
  const avisos = pieza.informe.filter(a=>a.revisar).length
  return <details className="border-t border-slate-200" open={avisos>0}>
    <summary className="cursor-pointer py-3 font-bold text-[#0B1D4F]">Informe de los agentes · {avisos ? avisos+' por revisar' : 'Sin avisos'}</summary>
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {pieza.informe.map(a=><li key={a.clave} className={'rounded-lg p-3 text-[13px] leading-5 '+(a.revisar ? 'bg-amber-50 text-amber-950' : 'bg-slate-50')}>
        <strong>{AGENTES.find(g=>g.clave===a.clave)?.nombre}{!a.activo ? ' · apagado' : a.revisar ? ' · revisar' : ''}</strong>
        <p>{a.texto}</p>
        {a.indicacion && <p className="mt-1 break-words font-semibold">{a.indicacion}</p>}
      </li>)}
    </ul>
  </details>
}

export function RevisarImpreso({pieza,fila,actualizar,cerrar,soloLectura=false,puedeImprimir=!soloLectura}) {
  const {id,version,estado,nombre} = pieza
  const pin = pieza.pieza==='pin'
  const ajustar = pin ? 'Ajustar foto' : 'Ajustar fotos'
  const [error,setError] = useState('')
  const [ocupado,setOcupado] = useState(false)
  const [edicionActiva,setEditar] = useState(false)
  const editar = !soloLectura && edicionActiva
  const [imagen,setImagen] = useState('')
  const [fallo,setFallo] = useState('')
  const [intento,setIntento] = useState(0)
  const [ampliar,setAmpliar] = useState(false)
  const lista = ['APROBADO','REVISION'].includes(estado)
  const {opciones,revisionEncuadre=0} = pieza.informe?.find(a=>a.clave==='curador') || {}
  const puedeReencuadrar = estado==='REVISION' && !pieza.ajustes
  const conReemplazos = pieza.encuadres?.some(e=>e.sustitucion)
  const listaFotos = fila?.imagenes_cliente_urls?.filter(Boolean) || []
  const urls = pin ? [...new Set(listaFotos)] : listaFotos
  if (!urls.length && fila?.imagen_cliente_url) urls.push(fila.imagen_cliente_url)
  useEffect(()=>{
    if (!lista) return
    let url
    const ctrl=new AbortController()
    setFallo('')
    setImagen('')
    orbitApiBlob(archivo({id,version},'prueba'),{signal:ctrl.signal}).then(blob=>{
      if (ctrl.signal.aborted) return
      if (blob.type!=='image/jpeg') throw Error('No llegó una prueba válida.')
      url=URL.createObjectURL(blob)
      setImagen(url)
    }).catch(e=>{ if (!ctrl.signal.aborted) setFallo(e.message) })
    return ()=>{ ctrl.abort(); if (url) URL.revokeObjectURL(url) }
  },[lista,id,version,intento])
  async function accion(tipo,ajustes) {
    if (soloLectura) return
    setOcupado(true)
    setError('')
    try {
      await orbitApi(base+id+'/'+tipo,{method:'POST',body:{version,ajustes}})
      await actualizar()
    } catch (e) {
      setError(e.message)
      if (e.status===409) await actualizar()
    } finally { setOcupado(false) }
  }
  return <Modal open maxWidth="max-w-5xl" onClose={cerrar}
    title={<span className="break-words">{titulo(pieza)} de {nombre || 'la mascota'} · {editar ? ajustar : tituloPrueba(pieza.pieza, estado, soloLectura)}</span>}>
    <div className="space-y-4 text-sm text-slate-700">
      {pieza.motivo && <p role="alert" className="text-amber-900">{pieza.motivo}</p>}
      {['EN_COLA','PENDIENTE'].includes(estado) &&
        <p role="status">El diseño queda en cola para el turno de 10 p. m. a 6 a. m. de Bogotá.</p>}
      {estado === 'GENERANDO' &&
        <p role="status">Orbit está preparando las fotos y el PDF. Puedes cerrar esta ventana y volver a la cola.</p>}
      {!soloLectura && ['ERROR','BLOQUEADO','PAUSADO'].includes(estado) && <Button type="button" className="min-h-11" disabled={ocupado} onClick={()=>accion('generar')}>
        <RefreshCw size={16}/>{pin && estado==='BLOQUEADO' && pieza.ajustes ? 'Restablecer y volver a generar' : version ? 'Volver a generar' : 'Generar PDF'}
      </Button>}
      {lista && (editar ? <Editor pieza={pieza} urls={urls} guardar={a=>accion('generar',a)} cancelar={()=>setEditar(false)} ocupado={ocupado} actualizar={actualizar}/> :
        <div className="grid items-start gap-5 md:grid-cols-[1.35fr_1fr]">
          <div className="min-w-0 rounded-xl bg-slate-100 p-3">
            {fallo ? <div className="space-y-3 p-2">
              <p role="alert">{fallo}</p><Button type="button" variant="secondary" onClick={()=>setIntento(i=>i+1)}>Cargar prueba</Button>
            </div> : imagen ? <button type="button" aria-pressed={ampliar} onClick={()=>setAmpliar(!ampliar)}
              className={'block w-full '+(ampliar ? 'cursor-zoom-out' : 'cursor-zoom-in')}>
              <span className="block max-h-[65vh] overflow-auto">
                <img src={imagen} alt={'Prueba de impresión de '+nombre}
                  onError={()=>{setFallo('No se pudo mostrar la prueba.');setImagen('')}}
                  className={ampliar ? 'max-w-none' : 'mx-auto max-h-[58vh] max-w-full shadow-sm'}/>
              </span>
              <span className="mt-2 block text-xs font-semibold text-blue-800">{ampliar ? 'Ver completa' : 'Ampliar prueba'}</span>
            </button> : <p role="status">Cargando prueba…</p>}
          </div>
          <div className="min-w-0 space-y-3">
            <h3 className="text-base font-bold text-[#0B1D4F]">{pin
              ? pieza.cantidad+(pieza.cantidad===1 ? ' pin' : ' pines')+' · Foto elegida por la familia'
              : pieza.fondo
              ? cantidad(pieza.cantidad)+' · '+(pieza.fondo==='marmol' ? 'Mármol' : 'Dorado')+' · Frente y reverso'
              : pieza.cantidad+(pieza.cantidad===1 ? ' afiche' : ' afiches')+' · 29,7 × 43 cm'}</h3>
            {pin && <p>Posición del nombre · <strong>{posicionesNombre[pieza.encuadres[0].posicion]}</strong></p>}
            {pin && <RevisionPin vision={pieza.informe.find(a=>a.clave==='revisor')?.vision}/>}
            {opciones>1 && <p className="text-sm text-slate-700">
              El equipo comparó {opciones} distribuciones para elegir la posición de cada foto.
            </p>}
            {conReemplazos && estado==='REVISION' && <p role="status" className="rounded-lg bg-amber-50 p-3 text-amber-950">
              <strong>Revisa los reemplazos automáticos.</strong> Los agentes buscaron fotos de la misma mascota para evitar cortes en el rostro.
              {!soloLectura && 'Puedes recuperar cada foto original en «Ajustar fotos».'}
            </p>}
            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200">
              {pieza.encuadres.map((e,i)=><details key={i} className="min-w-0 break-words px-3">
                <summary className="cursor-pointer py-3 text-[13px] font-semibold">
                  {posiciones[pieza.pieza][i]} · {nombreFoto(e.indice,e.sustitucion)} · {e.ppp} ppp
                  {(e.revisar || e.avisos.length>0 || (e.sustitucion && estado==='REVISION')) && <span className="ml-2 text-xs text-amber-800">Revisar</span>}
                  {e.sustitucion && <span className="mt-1 block text-xs text-teal-800">
                    Reemplazo automático de la foto {e.indice+1}
                  </span>}
                  {(e.luzRostro?.corregida || e.sombras || e.margenExtra) && <span className="mt-1 block text-xs text-teal-800">
                    Ajuste automático · {e.luzRostro?.corregida || e.sombras ? (e.margenExtra ? 'Sombras y fondo' : 'Sombras') : 'Fondo'}
                  </span>}
                </summary>
                <div className="space-y-1 pb-3 text-xs leading-5">
                  {e.sustitucion && <p>{motivoReemplazo(e.sustitucion)}</p>}
                  <p>{e.texto}</p>
                  {e.luzRostro && <p>Luminosidad del rostro (0–255) · Antes {e.luzRostro.antes} · Después {e.luzRostro.despues}</p>}
                  {e.luzRostro?.corregida && <p>Orbit recuperó automáticamente el detalle en las sombras del rostro.</p>}
                  {e.sombras && <p>Orbit aclaró las zonas oscuras de la foto.</p>}
                  {e.margenExtra && <p>Orbit amplió el fondo para evitar recortar el rostro.</p>}
                  <p>Luz {e.brillo} % · Color {e.color} % · Nitidez {e.nitidez}</p>
                  {e.avisos.map(a=><p key={a} className="font-semibold text-amber-900">{a}</p>)}
                </div>
              </details>)}
            </div>
            {puedeImprimir && estado==='APROBADO' && <Descargar pieza={pieza} actualizar={actualizar}/>}
            {!soloLectura && estado==='REVISION' && <>
              <p>{pin ? 'Comprueba el nombre y que el rostro y las orejas queden dentro del marco.' : 'Comprueba el nombre, el rostro y las orejas en cada foto antes de aprobar.'}</p>
              {puedeReencuadrar && <Button type="button" className="h-auto min-h-11 w-full whitespace-normal"
                disabled={ocupado} variant="secondary" onClick={()=>accion('generar')}>
                <RefreshCw size={16}/>{revisionEncuadre<4 ? 'Reencuadrar con los agentes' : 'Generar otra prueba con los agentes'}
              </Button>}
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={ocupado || !imagen || urls.length!==pieza.recibidas} onClick={()=>setEditar(true)}
                  variant="secondary" className="min-h-11 grow"><SlidersHorizontal size={16}/>{ajustar}</Button>
                <Button type="button" disabled={ocupado || !imagen} onClick={()=>accion('aprobar')} className="min-h-11 grow">
                  <CheckCircle2 size={16}/>Aprobar para imprimir
                </Button>
              </div>
            </>}
          </div>
        </div>)}
      {ocupado && <p role="status">Guardando…</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {lista && !editar && <Informe pieza={pieza}/>}
    </div>
  </Modal>
}
