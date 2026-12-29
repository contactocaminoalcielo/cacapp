import MiniaturaDigital from '@/components/imagenes/MiniaturaDigital'
import { useLecturaSerial } from '@/lib/useLecturaSerial'
import { sondearVisible } from '@/lib/sondeos'
import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react'
import { useSearchParams } from 'react-router-dom'
import CineOrbit from './CineOrbit'
import ShortsOrbit from './ShortsOrbit'
import SupervisorDigital from './SupervisorDigital.jsx'
import ControlDigitales from './ControlDigitales'
import { MARCO, normalizarAjuste, recorte } from '../../orbit-backend/memorial/encuadre.mjs'
import Topbar from '@/components/layout/Topbar'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/dialog'
import { TableWrap, Table, Th, Td } from '@/components/ui/table'
import { orbitApi } from '@/lib/orbitApi'
import { useConfirm } from '@/contexts/ConfirmContext'
import {
  Film, Sparkles, CheckCircle2, RefreshCw, Download, Instagram, Youtube,
  Loader2, AlertTriangle, X, Crop, Link2, Send, Copy, MessageCircle, History, Search,
  Eye, PawPrint, Phone, Ban,
} from 'lucide-react'
import { esAliadoVip, VipStar } from '@/components/servicio/VipAliado'

const API_BASE = import.meta.env.VITE_ORBIT_API_URL || 'https://orbit.orbitacac.com/api'

const ESTADO = {
  PENDIENTE:  { label: 'Pendiente',    variant: 'gray' },
  GENERANDO:  { label: 'Generando…',   variant: 'gray' },
  GENERADO:   { label: 'Generado',     variant: 'blue' },
  APROBADO:   { label: 'Aprobado',     variant: 'purple' },
  PUBLICANDO: { label: 'Publicando…',  variant: 'amber' },
  PUBLICADO:  { label: 'Publicado',    variant: 'green' },
  ERROR:      { label: 'Error',        variant: 'red' },
  DESCARTADO: { label: 'Descartado',   variant: 'gray' },
}

const TIPO_LABEL = { MEMORIAL: 'Memorial', VIDEO: 'Video conmemorativo', SHORT: 'Short' }
const TIPO_CORTO = { MEMORIAL: 'Memorial', VIDEO: 'Video', SHORT: 'Short' }
const HistorialNocturno = lazy(() => import('./HistorialNocturno.jsx'))
const TIPOS = ['MEMORIAL', 'VIDEO', 'SHORT']

// Pieza activa de un tipo (ignora descartadas)
const piezaDe = (s, tipo) => s.piezas.find(p => p.tipo === tipo && p.estado !== 'DESCARTADO')

// Tipos que este servicio maneja: los del plan + cualquier pieza ya creada
const tiposDe = (s) => TIPOS.filter(t => s.esperadas.includes(t) || piezaDe(s, t))

// Digitales que el cliente declinó en el portal de imágenes ("no deseo este
// recordatorio"). No se generan ni se envían — solo se informan, para que no
// parezca que el pipeline los olvidó. Si por lo que sea ya existe la pieza, manda
// la pieza (aparece en tiposDe) y no se duplica el aviso.
const declinadasDe = (s) => (s.declinadas || []).filter(t => !piezaDe(s, t))

const publicadas = (s) => s.piezas.filter(p => p.estado === 'PUBLICADO' && p.url_publica)
const enlaceDe = p => p?.url_entrega || (p?.estado === 'PUBLICADO' ? p.url_publica : null)
const entregables = s => s.piezas.filter(p => enlaceDe(p))
const gestionManual = s => !!piezaDe(s, 'MEMORIAL')?.url_entrega
const claveMensaje = s => {
  const p = piezaDe(s,'MEMORIAL')
  const base=gestionManual(s) ? [s.servicio_id,p.aprobado_en,p.url_entrega.split('?')[0]] : [s.servicio_id]
  return [...base,enlaceDe(piezaDe(s,'VIDEO')),enlaceDe(piezaDe(s,'SHORT'))].join('|')
}

// Una pieza "en proceso" (GENERANDO / PUBLICANDO) que lleva demasiado tiempo así
// está atascada, no trabajando: el render y el poll de Instagram viven en la
// memoria del backend, y si ese proceso se reinició (un deploy) nadie los va a
// terminar. El backend ahora las rescata al arrancar, pero la pantalla no puede
// volver a quedarse en un spinner eterno sin un solo botón — pasó con 7
// memoriales.
const MINUTOS_ATASCO = 30
const atascada = (p) => !!p && ['GENERANDO', 'PUBLICANDO'].includes(p.estado) &&
  Date.now() - new Date(p.updated_at || 0).getTime() > MINUTOS_ATASCO * 60000

const listoParaEnviar = (s) => {
  const tipos = tiposDe(s)
  return tipos.length > 0 && tipos.every(t => {
    const p = piezaDe(s, t)
    return !!enlaceDe(p)
  })
}

function normalizarTel(tel) {
  const d = String(tel || '').replace(/\D/g, '')
  if (!d) return null
  if (d.length === 10 && d.startsWith('3')) return `57${d}`
  return d.length >= 10 ? d : null
}

// ¿Ya hubo un envío automático exitoso? Los intentos fallidos (estado ERROR)
// no cuentan como enviado — el servicio sigue en "Para enviar".
const fueEnviado = (s) => s.envios.some(e => (e.estado || 'ENVIADO') === 'ENVIADO')
const envioExitoso = (s) => s.envios.find(e => (e.estado || 'ENVIADO') === 'ENVIADO')
const ultimoError = (s) => (s.envios[0]?.estado === 'ERROR' ? s.envios[0] : null)

// Lo que el PLAN lleva: piezas vivas + las que el cliente declinó. La declinada
// no se produce, pero el plan no cambió — y la plantilla la nombra igual, con un
// texto en vez del enlace.
const tiposDelPlan = (s) => TIPOS.filter(t => tiposDe(s).includes(t) || (s.declinadas || []).includes(t))

// Plantilla de WhatsApp aplicable según lo que lleva el plan:
// 3 digitales → plantilla completa · solo memorial → plantilla de memorial ·
// cualquier otra combinación → sin plantilla (envío manual).
function plantillaAplicable(s, zolutium) {
  if (!zolutium?.activo) return null
  if (!tiposDe(s).length) return null   // todo declinado: no hay nada que enviar
  const tipos = tiposDelPlan(s)
  if (tipos.length === 3) return zolutium.plantilla_completos
  if (tipos.length === 1 && tipos[0] === 'MEMORIAL') return zolutium.plantilla_memorial
  return null
}

// ¿Alguna pieza del servicio quedó en error (render o Instagram)? Las atascadas
// entran aquí: para quien mira la lista, un render que nadie va a terminar es un
// error, y así el filtro "Con error" también las encuentra.
const conError = (s) => s.piezas.some(p => p.estado === 'ERROR' || atascada(p) || (p.error && p.estado !== 'DESCARTADO'))

// Todo lo que llevaba el plan lo declinó el cliente: no hay nada que producir ni
// que enviar. No son un pendiente — contaban como tal y se quedaban ahí para
// siempre (13 servicios).
const todoDeclinado = (s) => !tiposDe(s).length && declinadasDe(s).length > 0

// Tipos que aún no tienen enlace publicado
const piezasFaltantes = (s) => tiposDe(s).filter(t => {
  const p = piezaDe(s, t)
  return !enlaceDe(p)
})

const matchTexto = (q, ...campos) => {
  const n = q.trim().toLowerCase()
  if (!n) return true
  // Si la búsqueda trae dígitos, comparar también solo-dígitos: así "3123456789"
  // encuentra teléfonos guardados como "+57 312 345 6789" o "312-3456789".
  const dq = n.replace(/\D/g, '')
  return campos.some(c => {
    const s = String(c || '').toLowerCase()
    if (s.includes(n)) return true
    return dq.length >= 3 && s.replace(/\D/g, '').includes(dq)
  })
}

function buildMensaje(plantilla, s) {
  const links = entregables(s).map(p => {
    const link = enlaceDe(p)
    const nota = link.includes('?familia=') ? '\nDescarga el memorial en los próximos 7 días. Cualquier persona con este enlace podrá verlo.' : ''
    return `• ${TIPO_LABEL[p.tipo] || p.tipo}: ${link}${nota}`
  }).join('\n')
  const base = plantilla || 'Hola 💛 Te compartimos los recuerdos digitales de {mascota}:\n\n{enlaces}\n\nCamino al Cielo 🕊️'
  return base.replaceAll('{mascota}', s.mascota || '').replaceAll('{enlaces}', links)
}

function estadoServicio(s) {
  if (s.piezas.some(atascada)) return { label: 'Se quedó a medias', variant: 'red' }
  if (conError(s)) return { label: 'Con error', variant: 'red' }
  if (fueEnviado(s)) return { label: 'Enviado', variant: 'green' }
  // Todo lo que llevaba lo declinó el cliente: no hay nada que producir.
  if (todoDeclinado(s)) return { label: 'No lo desea el cliente', variant: 'gray' }
  if (listoParaEnviar(s)) return { label: 'Listo para enviar', variant: 'green' }
  if (s.piezas.some(p => ['GENERANDO', 'PUBLICANDO'].includes(p.estado))) {
    return { label: 'En proceso', variant: 'amber' }
  }
  return { label: 'Con pendientes', variant: 'gray' }
}

// ── Filtros del pipeline ──
// Un solo predicado por chip: lo usan IGUAL el contador y la tabla, así que el
// número del chip es, por definición, lo que se ve al pulsarlo.
const PASA_ESTADO = {
  TODOS:      () => true,
  PENDIENTES: (s) => !fueEnviado(s) && !listoParaEnviar(s) && !todoDeclinado(s),
  LISTOS:     (s) => !fueEnviado(s) && listoParaEnviar(s),
  ENVIADOS:   (s) => fueEnviado(s),
  ERROR:      (s) => conError(s),
  DECLINADOS: (s) => todoDeclinado(s),
}
const pasaPieza = (k) => (s) => k === 'TODAS' || piezasFaltantes(s).includes(k)

function progresoServicio(s) {
  const tipos = tiposDe(s)
  const hechas = tipos.filter(t => {
    const p = piezaDe(s, t)
    return !!enlaceDe(p)
  }).length
  return { hechas, total: tipos.length }
}

export default function Digitales() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('shorts') === '1' ? 'shorts' : params.get('videos') === '1' ? 'cine'
    : ['control', 'historial', 'enviar', 'enviados', 'candidatos'].includes(params.get('tab')) ? params.get('tab') : 'pipeline'
  const [vistaControl,setVistaControl] = useState(null)
  const [revisionCanales,setRevisionCanales] = useState(0)
  const setTab = (next,opciones=null) => {
    const query = new URLSearchParams(params)
    for (const key of ['videos', 'shorts', 'tab', 'canal']) query.delete(key)
    if(next!=='control')setVistaControl(null)
    if(next==='enviar'&&tab!=='historial')cargar()
    if(opciones?.canal)query.set('canal','1')
    if (next === 'cine') query.set('videos', '1')
    else if (next === 'shorts') query.set('shorts', '1')
    else if (next !== 'pipeline') query.set('tab', next)
    setParams(query, { replace: true })
  }
  const mostrarSupervisor=(filtro,fin)=>{
    if(filtro==='canal'){
      setTab('cine',{canal:true})
      return
    }
    if(filtro==='enviar'){setQ('');setTab('enviar');return}
    setVistaControl({filtro,fin})
    setTab('control')
  }
  const [formato, setFormato] = useState('1080x1350')
  const [candidatos, setCandidatos] = useState([])
  const [data, setData] = useState({ servicios: [], ig_configurado: false, plantillas: {}, zolutium: {} })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState({})            // clave → true mientras hace una acción
  const [msg, setMsg] = useState(null)            // {tipo:'ok'|'err', texto}
  const [enlaces, setEnlaces] = useState({})      // Borrador ligado al enlace vigente del pedido
  const [manual, setManual] = useState({})        // piezaId → url manual en edición
  const [mensajes, setMensajes] = useState({})    // Borrador ligado a las piezas vigentes
  const [tels, setTels] = useState({})            // servicioId → teléfono editado
  const [encuadre, setEncuadre] = useState(null)  // {servicioId, fotoUrl, mascota, ajuste}
  const [detalleId, setDetalleId] = useState(null) // servicio abierto desde la tabla
  const [q, setQ] = useState('')                  // buscador (todas las pestañas)
  const [fEstado, setFEstado] = useState('TODOS') // filtro Pipeline: estado del servicio
  const [fPieza, setFPieza] = useState('TODAS')   // filtro Pipeline: pieza faltante
  const { confirm } = useConfirm()

  const flash = (tipo, texto) => { setMsg({ tipo, texto }); setTimeout(() => setMsg(null), 4500) }
  const setBusyKey = (k, v) => setBusy(b => ({ ...b, [k]: v }))

  const cargar = useLecturaSerial(async () => {
    try {
      const [cand, dig] = await Promise.all([
        orbitApi('/digitales/candidatos'),
        orbitApi('/digitales/servicios'),
      ])
      setCandidatos(cand || [])
      setData(dig || { servicios: [], ig_configurado: false, plantillas: {}, zolutium: {} })
    } catch (e) {
      flash('err', e.message || 'No se pudo cargar')
    } finally { setLoading(false) }
  })

  // Al entrar directamente al historial no se necesitan los pedidos completos.
  const enHistorial = tab === 'historial'
  useEffect(() => { if (!enHistorial) cargar() }, [cargar, enHistorial])

  // Poll mientras haya renders o publicaciones de Instagram en curso
  useEffect(() => {
    // Solo lo que de verdad está en curso: una pieza atascada mantenía este
    // poll disparando dos peticiones cada 5 s para siempre.
    const enCurso = data.servicios.some(s => s.piezas.some(p => ['GENERANDO', 'PUBLICANDO'].includes(p.estado) && !atascada(p)))
    // 🩸 2026-09-07 — esto sondeaba cada 5 s, y cada vuelta son DOS peticiones,
    // una de ~236 KB (`/digitales/servicios` devuelve todos los servicios con
    // sus piezas). Con un lote de memoriales regenerándose eran ~2,8 MB/min por
    // cada pestaña abierta, y el backend —Node, un solo hilo— tenía que armar
    // ese JSON una y otra vez mientras servía al resto de la operación. En una
    // hora: 87 MB solo de este módulo. Un render tarda minutos, así que mirar
    // cada 5 s no aportaba nada.
    // Y no se sondea con la pestaña de fondo: la gente deja Digitales abierto
    // todo el día y seguía pidiendo aunque nadie estuviera mirando.
    if (enCurso && !enHistorial) {
      return sondearVisible(20000, cargar, { inmediato: false })
    }
  }, [data, cargar, enHistorial])

  const accion = async (key, fn, okTexto) => {
    setBusyKey(key, true)
    try {
      const resultado = await fn()
      if (resultado?.estado === 'COLA') flash('ok', 'Publicación en cola nocturna. Consulta el resultado en Orbit Studio.')
      else if (okTexto) flash('ok', okTexto)
      await cargar()
    } catch (e) { flash('err', e.message) }
    finally { setBusyKey(key, false) }
  }

  const generar = (servicioId, ajuste) => accion(servicioId, async () => {
    await orbitApi('/digitales/generar', { method: 'POST', body: { servicio_id: servicioId, formato, ajuste } })
    setEncuadre(null)
    setTab('pipeline')
  }, 'Memorial en cola. Se procesa desde las 10 p. m. de Bogotá.')

  const aprobar = (mem) => accion(mem.id, () => orbitApi(`/digitales/${mem.id}/aprobar`, {
    method: 'POST', body: { generado_en: mem.generado_en },
  }))
  const descartar = (id) => accion(id, () => orbitApi(`/digitales/${id}/descartar`, { method: 'POST' }))

  const publicarIG = async (mem) => {
    const ok = await confirm(
      `Confirmo que revisé el memorial de ${mem.mascota_nombre}. Solo aparece la mascota, sin personas ni datos de la familia. El Reel será público en @memorialcaminoalcielo.`,
      { title: 'Publicar en Instagram', confirmLabel: 'Confirmar y publicar' })
    if (ok) accion(mem.id, () => orbitApi(`/digitales/${mem.id}/publicar-instagram`, {
      method: 'POST', body: { aprobado_en: mem.aprobado_en, solo_mascota: true },
    }), 'Preparando el Reel para Instagram.')
  }

  const revocarIG = async (mem) => {
    const ok = await confirm(
      `Confirma que la familia de ${mem.mascota_nombre} retiró el permiso. Se bloqueará la publicación en Orbit. Si el Reel ya está en Instagram, retíralo también allí.`,
      { title: 'Retirar permiso de Instagram', confirmLabel: 'Registrar retiro' })
    if (ok) accion(mem.id, () => orbitApi(`/digitales/${mem.id}/revocar-instagram`, {method:'POST'}),
      'Se registró el retiro del permiso de Instagram.')
  }

  const publicarManual = (id) => {
    const url = (manual[id] || '').trim()
    if (!/^https?:\/\//i.test(url)) return flash('err', 'Pega un enlace válido (https://…)')
    accion(id, () => orbitApi(`/digitales/${id}/publicar`, { method: 'POST', body: { url } }), 'Enlace registrado.')
  }

  const guardarEnlace = (servicioId, tipo, actual) => {
    const url = (enlaces[`${servicioId}:${tipo}:${actual || ''}`] || '').trim()
    if (!url) return flash('err', 'Pega el enlace de YouTube primero.')
    accion(`${servicioId}:${tipo}`, () =>
      orbitApi('/digitales/enlace', { method: 'POST', body: { servicio_id: servicioId, tipo, url } }),
      `${TIPO_LABEL[tipo]} registrado.`)
  }

  // Envío automático: el backend manda la plantilla aprobada por el transporte
  // configurado (GHL durante la transición o Meta directo después del corte) y
  // registra la evidencia (message_id) + marca ENTREGADO, todo en una operación.
  const enviarAuto = async (s) => {
    const tel = tels[s.servicio_id] ?? (s.telefono || '')
    if (!normalizarTel(tel)) return flash('err', 'No hay un teléfono válido para WhatsApp.')
    const plantilla = plantillaAplicable(s, data.zolutium)
    let vista
    try {
      vista=await orbitApi(`/digitales/${s.servicio_id}/preview-envio?telefono=${encodeURIComponent(tel)}`)
      if(!vista.ok || !vista.firma) return flash('err',vista.motivo || 'Revisa la vista previa.')
      if(vista.caracteres>vista.limite) return flash('err','El mensaje supera el límite de WhatsApp. Usa la entrega manual.')
      if(entregables(s).some(p=>!vista.parametros.some(x=>x.tipo===p.tipo &&
        (x.valor===enlaceDe(p) || (x.valor?.includes('/api/m/') && enlaceDe(p).includes('?familia=') &&
        vista.corte_memorial===p.aprobado_en)))))
        return flash('err','Cambiaron los enlaces. Actualiza la bandeja.')
    } catch(e){return flash('err',e.message)}
    const noPedidas = (s.declinadas || []).filter(t => !tiposDe(s).includes(t))
    const ok = await confirm(
      `Se enviará la plantilla «${plantilla}» por WhatsApp al ${tel} con los enlaces de ${s.mascota}.` +
      (noPedidas.length
        ? ` ${noPedidas.map(t => TIPO_CORTO[t]).join(' y ')} no lo pidió el cliente: en su lugar irá una nota, no un enlace.`
        : ''),
      { title: 'Confirmar WhatsApp al cliente', variant: 'success', confirmLabel: 'Aprobar y enviar' }
    )
    if (!ok) return
    accion(`envio:${s.servicio_id}`, () =>
      orbitApi(`/digitales/${s.servicio_id}/enviar-whatsapp`, { method: 'POST', body: { telefono: tel,vista:vista.vista,firma:vista.firma } }),
      'Enviado por WhatsApp — los digitales quedaron como entregados.')
  }

  const datosEntrega = s => {
    const mensaje = mensajes[claveMensaje(s)] ?? buildMensaje(data.plantillas.mensaje_cliente, s)
    const link = piezaDe(s,'MEMORIAL')?.url_entrega
    const enlace_memorial = link?.includes('?familia=')
      ? mensaje.match(/https:\/\/[^\s]+\/archivo\?familia=\d{10}\.[\w-]{43}/)?.[0] : link
    return { mensaje, enlace_memorial }
  }
  const registrarEnvio = async (s, abrirWhatsApp) => {
    const body = datosEntrega(s)
    const texto = body.mensaje
    const tel = tels[s.servicio_id] ?? (s.telefono || '')
    const num = normalizarTel(tel)
    if (abrirWhatsApp) {
      if (!num) return flash('err', 'No hay un teléfono válido para WhatsApp.')
      if (gestionManual(s)) {
        try { await orbitApi(`/digitales/${s.servicio_id}/validar-entrega`, {method:'POST', body}) }
        catch (e) { return flash('err', e.message) }
      }
      window.open(`https://wa.me/${num}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener')
      return flash('ok','Después de enviar el mensaje en WhatsApp, pulsa Marcar enviado.')
    }
    accion(`envio:${s.servicio_id}`, () =>
      orbitApi(`/digitales/${s.servicio_id}/envio`, { method: 'POST', body: { telefono: tel, ...body } }),
      'Envío registrado — los digitales quedaron como entregados.')
  }

  const copiarMensaje = async (s) => {
    const body = datosEntrega(s)
    const texto = body.mensaje
    if (gestionManual(s)) {
      try { await orbitApi(`/digitales/${s.servicio_id}/validar-entrega`, {method:'POST', body}) }
      catch (e) { return flash('err', e.message) }
    }
    try { await navigator.clipboard.writeText(texto); flash('ok', 'Mensaje copiado al portapapeles.') }
    catch { flash('err', 'No se pudo copiar.') }
  }

  const copiarEnlaces = async () => {
    const filas = data.servicios.flatMap(s => publicadas(s).map(p => `${s.mascota} — ${TIPO_LABEL[p.tipo]}: ${p.url_publica}`))
    if (!filas.length) return flash('err', 'No hay piezas publicadas con enlace.')
    try {
      await navigator.clipboard.writeText(filas.join('\n'))
      flash('ok', `${filas.length} enlace${filas.length > 1 ? 's' : ''} copiado${filas.length > 1 ? 's' : ''}.`)
    } catch { flash('err', 'No se pudo copiar al portapapeles.') }
  }

  const videoUrl = (p) => p?.archivo_url ? `${API_BASE}${p.archivo_url}` : null

  const buscados = useMemo(() =>
    data.servicios.filter(s => matchTexto(q, s.mascota, s.propietario, s.plan_nombre, s.plan_codigo, s.telefono)), [data, q])

  // Cada grupo de chips cuenta con el OTRO filtro ya aplicado, y la tabla aplica
  // los dos. Antes los contadores de estado se calculaban sobre TODO el universo
  // e ignoraban el filtro de pieza: al pulsar "Falta memorial" los chips seguían
  // diciendo los totales y la tabla mostraba otra cosa.
  const estadoFn = PASA_ESTADO[fEstado] || PASA_ESTADO.TODOS
  const baseEstado = useMemo(() => buscados.filter(pasaPieza(fPieza)), [buscados, fPieza])
  const basePieza  = useMemo(() => buscados.filter(estadoFn), [buscados, estadoFn])
  const pipeline   = useMemo(() => baseEstado.filter(estadoFn), [baseEstado, estadoFn])

  const nEstado = useMemo(() => Object.fromEntries(
    Object.entries(PASA_ESTADO).map(([k, f]) => [k, baseEstado.filter(f).length])), [baseEstado])
  const nPieza = useMemo(() => Object.fromEntries(
    ['TODAS', ...TIPOS].map(k => [k, basePieza.filter(pasaPieza(k)).length])), [basePieza])

  const disponibles = useMemo(()=>data.servicios.filter(s=>listoParaEnviar(s)&&!fueEnviado(s)),[data.servicios])
  const listos = useMemo(() => buscados.filter(s => listoParaEnviar(s) && !fueEnviado(s)), [buscados])
  // UN SERVICIO = UNA LÍNEA, y por tanto esta pestaña y el chip "Enviados" del
  // pipeline cuentan exactamente lo mismo: servicios con un envío bueno.
  // Antes esto listaba filas de `digitales_envios` (467 = 437 buenos + 30
  // intentos que fallaron y luego se reenviaron con éxito), así que la pestaña
  // decía 467 y el chip 437 sin que nada explicara la diferencia. Los intentos
  // fallidos no se pierden: van contados junto al envío que sí salió.
  // Un servicio cuyo ÚNICO envío falló no está enviado — ese sigue en "Para
  // enviar", que ya muestra el motivo del fallo (`ultimoError`).
  const enviados = useMemo(() =>
    buscados
      .map(s => {
        const bueno = envioExitoso(s)
        if (!bueno) return null
        return {
          ...bueno,
          mascota: s.mascota,
          propietario: s.propietario,
          telefono: bueno.telefono || s.telefono,
          fallidos: s.envios.filter(e => e.estado === 'ERROR').length,
        }
      })
      .filter(Boolean)
      .sort((a, b) => new Date(b.enviado_en) - new Date(a.enviado_en)), [buscados])
  const nFallidos = useMemo(() => enviados.reduce((n, e) => n + e.fallidos, 0), [enviados])
  const candidatosFiltrados = useMemo(() =>
    candidatos.filter(c => matchTexto(q, c.mascota, c.propietario, c.plan_nombre, c.plan_codigo, c.telefono)), [candidatos, q])
  // Los que el cliente declinó siguen a la vista, pero aparte: no se generan.
  const porGenerar = useMemo(() => candidatosFiltrados.filter(c => !c.memorial_declinado), [candidatosFiltrados])
  const declinados = useMemo(() => candidatosFiltrados.filter(c => c.memorial_declinado), [candidatosFiltrados])
  const servicioDetalle = useMemo(() =>
    data.servicios.find(s => s.servicio_id === detalleId) || null, [data.servicios, detalleId])

  // El número de la pestaña es el total de la pestaña, no el del filtro que haya
  // puesto: antes "Pipeline (N)" cambiaba al tocar un chip y parecía que se
  // habían perdido servicios. Lo filtrado lo dicen los chips.
  const tabs = [
    ['control', 'Control'],
    ['historial', 'Historial nocturno'],
    ['cine', 'Videos'],
    ['shorts', 'Shorts'],
    ['pipeline', `Pipeline (${buscados.length})`],
    ['enviar', `Para enviar (${listos.length})`],
    ['enviados', `Enviados (${enviados.length})`],
    ['candidatos', `Por generar (${porGenerar.length})`],
  ]

  return (
    <>
      <Topbar />

      <div className="p-4 sm:p-6 max-w-6xl mx-auto w-full">
        {msg && (
          <div className={`mb-4 flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium ${
            msg.tipo === 'ok' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
            {msg.tipo === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            {msg.texto}
          </div>
        )}

        <SupervisorDigital show={mostrarSupervisor} ready={enHistorial?'Ver':loading?null:disponibles.length}
          revision={revisionCanales} renovado={params.get('canal')==='renovado'}/>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="flex gap-1 bg-gray-100 p-1 rounded-xl w-fit flex-wrap">
            {tabs.map(([k, label]) => (
              <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}
                className={`min-h-11 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition ${
                  tab === k ? 'bg-white text-[#263218] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                {label}
              </button>
            ))}
          </div>
          {['pipeline', 'candidatos'].includes(tab) && (
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-gray-400 font-medium">Formato al generar:</span>
                <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
                  {[['1080x1350', 'Feed 4:5'], ['1080x1920', 'Reels 9:16']].map(([k, label]) => (
                    <button key={k} onClick={() => setFormato(k)}
                      className={`px-3 py-1.5 rounded-lg text-[13px] font-semibold transition ${
                        formato === k ? 'bg-white text-[#263218] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                {tab === 'pipeline' && (
                  <Button variant="secondary" size="sm" onClick={copiarEnlaces}>
                    <Link2 size={14} /> Copiar enlaces
                  </Button>
                )}
            </div>
          )}
        </div>

        {enHistorial ? <Suspense fallback={<p className="text-sm" role="status">Abriendo historial…</p>}><HistorialNocturno /></Suspense>
          : tab === 'control' ? <ControlDigitales services={data.servicios} openOrder={setDetalleId} vista={vistaControl}
            disponibles={disponibles} enviar={enviarAuto} busy={busy} refresh={cargar} />
          : tab === 'shorts' ? <ShortsOrbit services={data.servicios} reload={cargar} openOrder={setDetalleId} />
          : tab === 'cine' ? <CineOrbit disponibles={disponibles} enviar={enviarAuto} sending={busy} refreshSupervisor={()=>setRevisionCanales(n=>n+1)} services={data.servicios} reload={cargar} openOrder={setDetalleId} loading={loading} /> : <>
        {/* Buscador + filtros */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <Input
              value={q} onChange={e => setQ(e.target.value)}
              placeholder="Buscar mascota, propietario, plan o teléfono…"
              className="pl-9 text-[13px]"
            />
            {q && (
              <button onClick={() => setQ('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-300 hover:text-gray-500">
                <X size={14} />
              </button>
            )}
          </div>

          {tab === 'pipeline' && (
            <>
              <div className="flex gap-1 bg-gray-100 p-1 rounded-xl flex-wrap">
                {[['TODOS', 'Todos'], ['PENDIENTES', 'Con pendientes'], ['LISTOS', 'Listos p/ enviar'],
                  ['ENVIADOS', 'Enviados'], ['ERROR', 'Con error'], ['DECLINADOS', 'No los desea']].map(([k, label]) => (
                  <button key={k} onClick={() => setFEstado(k)}
                    className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold transition ${
                      fEstado === k ? 'bg-white text-[#263218] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                    {label} <span className={fEstado === k ? 'text-gray-400' : 'text-gray-300'}>{nEstado[k]}</span>
                  </button>
                ))}
              </div>
              <div className="flex gap-1 bg-gray-100 p-1 rounded-xl flex-wrap">
                {[['TODAS', 'Todas las piezas'], ['MEMORIAL', 'Falta memorial'],
                  ['VIDEO', 'Falta video'], ['SHORT', 'Falta short']].map(([k, label]) => (
                  <button key={k} onClick={() => setFPieza(k)}
                    className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold transition ${
                      fPieza === k ? 'bg-white text-[#263218] shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
                    {label} <span className={fPieza === k ? 'text-gray-400' : 'text-gray-300'}>{nPieza[k]}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {data.ig_configurado && tab === 'pipeline' && !loading && (
          <div className="mb-4 flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] bg-teal-50 text-teal-800">
            <Instagram size={15} className="shrink-0" />
            Calidad revisa los pedidos nuevos y publica con la autorización y visibilidad que eligió la familia para cada canal. Tú confirmas el WhatsApp.
          </div>
        )}
        {!data.ig_configurado && tab === 'pipeline' && !loading && (
          <div className="mb-4 flex items-center gap-2 rounded-xl px-4 py-2.5 text-[13px] bg-amber-50 text-amber-700">
            <Instagram size={15} className="shrink-0" />
              {data.ig_credencial
                ? 'Instagram · Credencial instalada para @memorialcaminoalcielo. Publicación en pausa.'
                : 'Instagram · Publicación en pausa. Puedes registrar un enlace existente.'}
          </div>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-gray-400 py-16 justify-center">
            <Loader2 className="animate-spin" size={18} /> Cargando…
          </div>
        ) : tab === 'candidatos' ? (
          <CandidatosList candidatos={porGenerar} declinados={declinados} busy={busy} onGenerar={generar}
            onEncuadrar={(c) => setEncuadre({ servicioId: c.servicio_id, fotoUrl: c.foto_memorial, mascota: c.mascota, ajuste: c.ajuste_foto })} />
        ) : tab === 'enviados' ? (
          <EnviadosList enviados={enviados} q={q} fallidos={nFallidos} />
        ) : tab === 'enviar' ? (
          listos.length === 0
            ? <Empty icon={Send} texto={q ? 'Nada coincide con la búsqueda.' : 'No hay servicios listos para entregar.'} />
            : <div className="grid gap-4">{listos.map(s => (
                <EnvioCard key={s.servicio_id} s={s} busy={busy} tels={tels} setTels={setTels}
                  mensajes={mensajes} setMensajes={setMensajes}
                  plantilla={data.plantillas.mensaje_cliente}
                  zolutium={data.zolutium}
                  onEnviarAuto={() => enviarAuto(s)}
                  onEnviar={() => registrarEnvio(s, true)}
                  onMarcar={() => registrarEnvio(s, false)}
                  onCopiar={() => copiarMensaje(s)} />
              ))}</div>
        ) : (
          pipeline.length === 0
            ? <Empty icon={Film} texto={data.servicios.length === 0
                ? 'Aún no hay servicios con piezas digitales.'
                : 'Nada coincide con la búsqueda o los filtros.'} />
            : <PipelineTable servicios={pipeline} onOpen={setDetalleId} />
        )}
        </>}
      </div>

      {servicioDetalle && (
        <Modal
          open={!!servicioDetalle}
          onClose={() => setDetalleId(null)}
          title={`Digitales — ${servicioDetalle.mascota || 'servicio'}`}
          maxWidth="max-w-5xl"
        >
          <ServicioCard
            s={servicioDetalle}
            busy={busy}
            videoUrl={videoUrl}
            igConfigurado={data.ig_configurado && servicioDetalle.ig_pendiente && servicioDetalle.estado_servicio !== 'ENTREGADO' &&
              Date.parse(servicioDetalle.ig_ingreso) >= Date.parse(data.ig_desde)}
            onRevocarIG={revocarIG}
            enlaces={enlaces}
            setEnlaces={setEnlaces}
            manual={manual}
            setManual={setManual}
            onGenerar={() => generar(servicioDetalle.servicio_id)}
            onEncuadrar={(pieza) => setEncuadre({
              servicioId: servicioDetalle.servicio_id,
              fotoUrl: servicioDetalle.foto_memorial,
              mascota: servicioDetalle.mascota,
              ajuste: pieza?.ajuste_foto || null,
            })}
            onAprobar={aprobar}
            onDescartar={descartar}
            onPublicarIG={publicarIG}
            onPublicarManual={publicarManual}
            onGuardarEnlace={guardarEnlace}
            onIrAEnviar={() => { setDetalleId(null); setTab('enviar') }}
          />
        </Modal>
      )}

      {encuadre && <EncuadreModal
        data={encuadre}
        error={msg?.tipo==='err'?msg.texto:null}
        busy={encuadre ? busy[encuadre.servicioId] : false}
        onClose={() => setEncuadre(null)}
        onGenerar={(ajuste) => generar(encuadre.servicioId, ajuste)}
      />}
    </>
  )
}

// Tabla principal del pipeline
function PipelineTable({ servicios, onOpen }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white shadow-sm overflow-hidden">
      <TableWrap>
        <Table className="min-w-[920px]">
          <thead>
            <tr>
              <Th>Mascota</Th>
              <Th>Plan</Th>
              <Th>Imágenes</Th>
              <Th>Piezas</Th>
              <Th>Progreso</Th>
              <Th>Estado</Th>
              <Th className="text-right">Acción</Th>
            </tr>
          </thead>
          <tbody>
            {servicios.map(s => {
              const estado = estadoServicio(s)
              const progreso = progresoServicio(s)
              const pct = progreso.total ? Math.round((progreso.hechas / progreso.total) * 100) : 0
              return (
                <tr
                  key={s.servicio_id}
                  tabIndex={0}
                  role="button"
                  onClick={() => onOpen(s.servicio_id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onOpen(s.servicio_id)
                    }
                  }}
                  className="group cursor-pointer transition-colors hover:bg-[#F8FAF5] focus:outline-none focus-visible:bg-[#F8FAF5] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3D5A27]/25"
                >
                  <Td>
                    <div className="flex items-center gap-3 min-w-0">
                      <MiniaturaDigital foto={s.foto_url} nombre={s.mascota} />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#263218] truncate">{s.mascota || 'Sin nombre'}</div>
                        <div className="text-[12px] text-gray-400 truncate">{s.propietario || 'Sin propietario'}</div>
                        {s.telefono && (
                          <div className="text-[11px] text-gray-400 truncate flex items-center gap-1">
                            <Phone size={10} className="shrink-0" /> {s.telefono}
                          </div>
                        )}
                      </div>
                    </div>
                  </Td>
                  <Td className="max-w-[180px]">
                    <div className="font-medium text-gray-700 truncate">{s.plan_nombre || s.plan_codigo || 'Sin plan'}</div>
                    {s.plan_nombre && s.plan_codigo && (
                      <div className="text-[11px] text-gray-400 truncate">{s.plan_codigo}</div>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-gray-500">{s.fecha_imagenes || '-'}</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1.5">
                      {tiposDe(s).map(t => {
                        const p = piezaDe(s, t)
                        const est = ESTADO[p?.estado || 'PENDIENTE'] || ESTADO.PENDIENTE
                        return (
                          <Badge key={t} variant={est.variant} className="whitespace-nowrap">
                            {TIPO_CORTO[t]}: {est.label}
                          </Badge>
                        )
                      })}
                      {declinadasDe(s).map(t => (
                        <Badge key={t} variant="gray" className="whitespace-nowrap opacity-70">
                          <Ban size={11} className="mr-1" /> {TIPO_CORTO[t]}: no lo desea
                        </Badge>
                      ))}
                    </div>
                  </Td>
                  <Td>
                    {progreso.total === 0 ? (
                      <span className="text-[12px] text-gray-400">—</span>
                    ) : (
                      <div className="w-28">
                        <div className="flex items-center justify-between text-[12px] font-medium text-gray-500 mb-1">
                          <span>{progreso.hechas}/{progreso.total}</span>
                          <span>{pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                          <div
                            className={'h-full rounded-full ' + (pct === 100 ? 'bg-green-500' : 'bg-[#3D5A27]')}
                            style={{ width: pct + '%' }}
                          />
                        </div>
                      </div>
                    )}
                  </Td>
                  <Td><Badge variant={estado.variant}>{estado.label}</Badge></Td>
                  <Td className="text-right">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={e => { e.stopPropagation(); onOpen(s.servicio_id) }}
                    >
                      <Eye size={14} /> Ver
                    </Button>
                  </Td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      </TableWrap>
    </div>
  )
}

// Tarjeta de un servicio con sus piezas
function ServicioCard({
  s, busy, videoUrl, igConfigurado, onRevocarIG, enlaces, setEnlaces, manual, setManual,
  onGenerar, onEncuadrar, onAprobar, onDescartar, onPublicarIG, onPublicarManual,
  onGuardarEnlace, onIrAEnviar,
}) {
  const tipos = tiposDe(s)
  const declinadas = declinadasDe(s)
  const mem = piezaDe(s, 'MEMORIAL')
  const url = videoUrl(mem)
  const nPub = entregables(s).length
  const enviado = fueEnviado(s)

  return (
    <Card>
      <CardContent className="py-4 space-y-4">
        {/* Cabecera del servicio */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {s.foto_url
              ? <img src={s.foto_url} alt={s.mascota ? 'Foto de ' + s.mascota : 'Foto de mascota'} className="w-11 h-11 rounded-xl object-cover shrink-0" />
              : <div className="w-11 h-11 rounded-xl bg-gray-100 text-gray-400 flex items-center justify-center shrink-0"><PawPrint size={18} /></div>}
            <div className="min-w-0">
              <div className="font-semibold text-[#263218] truncate flex items-center gap-1">{s.mascota}{esAliadoVip(s) && <VipStar size={12} />}</div>
              <div className="text-[12px] text-gray-400 truncate">
                {s.propietario || 'Sin propietario'}{s.telefono ? ` · ${s.telefono}` : ''} · {s.plan_nombre || s.plan_codigo || 'Sin plan'} · imágenes {s.fecha_imagenes}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {tipos.map(t => {
              const p = piezaDe(s, t)
              const est = ESTADO[p?.estado || 'PENDIENTE'] || ESTADO.PENDIENTE
              return <Badge key={t} variant={est.variant}>{TIPO_LABEL[t]}: {est.label}</Badge>
            })}
            {declinadas.map(t => (
              <Badge key={t} variant="gray" className="opacity-70"><Ban size={10} className="mr-1" /> {TIPO_LABEL[t]}: no lo desea</Badge>
            ))}
            {enviado && <Badge variant="green"><Send size={10} className="mr-1" /> Enviado</Badge>}
          </div>
        </div>

        {!!s.controles?.length && <section className="rounded-xl border border-teal-100 bg-teal-50/60 p-3 space-y-2">
          <h4 className="font-semibold text-sm text-teal-900">Agente de calidad</h4>
          {s.controles.map(c=>{
            const p=piezaDe(s,c.tipo)
            const publicado=p?.estado==='PUBLICADO'
            return <div key={c.tipo} className="text-xs leading-5 text-slate-700">
              <strong>{TIPO_LABEL[c.tipo]} · </strong>
              {publicado ? (p.ig_permalink || p.url_publica ? 'Publicado y registrado' : 'Publicado. Verifica el enlace en Instagram.') :
                p?.estado==='PUBLICANDO' ? 'Publicando en Instagram…' :
                c.estado==='APROBADO' && !s.ig_autorizado ? 'Permiso retirado. Entrega privada.' :
                p?.error || c.detalle}
            </div>
          })}
          <p className="text-xs text-teal-800">{enviado?'Entrega registrada.':'El mensaje a la familia requiere confirmación.'}</p>
        </section>}

        {/* Lo que el cliente rechazó en su formulario de carga de imágenes */}
        {declinadas.length > 0 && (
          <div className="flex items-start gap-2 rounded-xl bg-gray-50 text-gray-500 text-[13px] px-3 py-2.5">
            <Ban size={15} className="shrink-0 mt-0.5" />
            <span>
              El cliente indicó en el portal de imágenes que <b className="font-semibold">no desea {declinadas.map(t => TIPO_LABEL[t]).join(', ')}</b>.
              No se genera ni se envía.
            </span>
          </div>
        )}

        {/* MEMORIAL — pipeline propio (render Remotion) */}
        {tipos.includes('MEMORIAL') && (
          <div className="rounded-xl border border-gray-100 p-3 space-y-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-gray-600">
              <Film size={15} /> Memorial {mem?.formato ? <span className="text-gray-300 font-normal">· {mem.formato === '1080x1920' ? '9:16' : '4:5'}</span> : null}
            </div>

            {mem?.mejora_foto && (
              <p className="text-xs leading-5 text-teal-900">
                <strong>Foto del memorial · </strong>
                {mem.mejora_foto.aplicado ? [
                  mem.mejora_foto.sombras > 0 && 'Sombras aclaradas',
                  mem.mejora_foto.luces > 0 && 'Luces suavizadas',
                  mem.mejora_foto.nitidez > 0 && 'Nitidez ajustada',
                ].filter(Boolean).join(' · ') : 'Sin ajustes de luz ni nitidez'}
              </p>
            )}
            {!mem ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => onEncuadrar(null)} disabled={busy[s.servicio_id] || !s.foto_memorial}>
                  <Crop size={15} /> Encuadrar
                </Button>
                <Button size="sm" onClick={onGenerar} disabled={busy[s.servicio_id]}>
                  {busy[s.servicio_id] ? <Loader2 className="animate-spin" size={15} /> : <Sparkles size={15} />} Generar
                </Button>
              </div>
            ) : mem.estado === 'PENDIENTE' ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-[13px] text-gray-600">En cola nocturna · desde las 10 p. m. de Bogotá.</p>
                {!enviado && <Button variant="secondary" size="sm" onClick={()=>onEncuadrar(mem)} disabled={busy[s.servicio_id] || !s.foto_memorial}>
                  <Crop size={15}/> Revisar encuadre
                </Button>}
              </div>
            ) : mem.estado === 'GENERANDO' ? (
              atascada(mem) ? (
                // Sin esto la pieza se queda en un spinner sin botones y el
                // servicio tampoco vuelve a "Por generar": era un callejón sin
                // salida dentro de Orbit.
                <div className="space-y-2">
                  <div className="flex items-start gap-2 text-red-500 text-[13px]">
                    <AlertTriangle size={15} className="shrink-0 mt-0.5" />
                    El render se quedó a medias (el servidor se reinició mientras generaba). No va a terminar solo.
                  </div>
                  <Button variant="secondary" size="sm" onClick={onGenerar} disabled={busy[s.servicio_id]}>
                    <RefreshCw size={15} /> Regenerar
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-gray-400 text-sm py-2">
                  <Loader2 className="animate-spin" size={16} /> Generando el video… (~2,5 min, y van de a uno)
                </div>
              )
            ) : mem.estado === 'ERROR' ? (
              <div className="space-y-2">
                {!enviado && <Button variant="secondary" size="sm" onClick={()=>onEncuadrar(mem)} disabled={busy[s.servicio_id] || !s.foto_memorial}>
                  <Crop size={15}/> Encuadrar
                </Button>}
                <div className="flex items-center gap-2 text-red-500 text-[13px]"><AlertTriangle size={15} /> {mem.error || 'Error al generar'}</div>
                {/* Descartar también aquí: si regenerar no puede funcionar (foto
                    perdida, como la de Lupe en el Supabase viejo), era la única
                    salida y no existía desde Orbit. */}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={onGenerar} disabled={busy[s.servicio_id]}>
                    <RefreshCw size={15} /> Regenerar
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onDescartar(mem.id)} disabled={busy[mem.id]}>
                    <X size={15} /> Descartar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-3">
                {url && (
                  <video key={mem.generado_en} src={url} controls playsInline preload="none"
                    className={`rounded-lg bg-[#0B1D2A] h-52 ${mem.formato === '1080x1920' ? 'aspect-[9/16]' : 'aspect-[4/5]'}`} />
                )}
                <div className="flex-1 space-y-2.5 min-w-0">
                  {mem.error && (
                    <div className="flex items-start gap-2 text-amber-600 text-[12px] bg-amber-50 rounded-lg px-3 py-2">
                      <AlertTriangle size={14} className="shrink-0 mt-0.5" /> {mem.error}
                    </div>
                  )}
                  {mem.url_entrega?.includes('?familia=') && (
                    <a href={mem.url_entrega} target="_blank" rel="noreferrer" className="text-sm text-teal-800 underline">
                      Ver enlace familiar · válido 7 días
                    </a>
                  )}
                  {(mem.ig_permalink || mem.url_publica) && (
                    <a href={mem.ig_permalink || mem.url_publica} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-[13px] text-pink-600 font-medium hover:underline">
                      <Instagram size={14} /> Ver publicación
                    </a>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {url && (
                      <a href={`${url}&dl=1`} download>
                        <Button variant="secondary" size="sm"><Download size={15} /> Descargar</Button>
                      </a>
                    )}
                    {mem.estado === 'GENERADO' && (
                      <Button size="sm" onClick={() => onAprobar(mem)} disabled={busy[mem.id]}>
                        <CheckCircle2 size={15} /> Aprobar
                      </Button>
                    )}
                    {mem.estado === 'APROBADO' && (!mem.aprobado_agente || mem.error) && igConfigurado && s.ig_autorizado && !enviado && (
                      <Button size="sm" onClick={() => onPublicarIG(mem)} disabled={busy[mem.id]}
                        title="Solo se publica la mascota: si en la pieza aparece una persona, no va a redes.">
                        {busy[mem.id] ? <Loader2 className="animate-spin" size={15} /> : <Instagram size={15} />} Publicar en Instagram
                      </Button>
                    )}
                    {mem.estado === 'PUBLICANDO' && (atascada(mem) ? (
                      <span className="text-xs text-amber-700">Verifica el Reel en Instagram antes de registrar el enlace. Evita duplicarlo.</span>
                    ) : (
                      <span className="inline-flex items-center gap-2 text-[13px] text-amber-600 font-medium px-2">
                        <Loader2 className="animate-spin" size={15} /> Publicando en Instagram…
                      </span>
                    ))}
                    {!enviado && !['PUBLICANDO','PUBLICADO'].includes(mem.estado) && <>
                    <Button variant="secondary" size="sm" onClick={() => onEncuadrar(mem)} disabled={busy[s.servicio_id] || !s.foto_memorial}>
                      <Crop size={15} /> Encuadrar
                    </Button>
                    <Button variant="secondary" size="sm" onClick={onGenerar} disabled={busy[s.servicio_id]}>
                      <RefreshCw size={15} /> Regenerar
                    </Button>
                      <Button variant="ghost" size="sm" onClick={() => onDescartar(mem.id)} disabled={busy[mem.id]}>
                        <X size={15} /> Descartar
                      </Button>
                    </>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs leading-5 text-slate-600">
                    {s.ig_autorizado ? <>
                      <span>Instagram autorizado por la familia · Solo mascota</span>
                      <button type="button" disabled={busy[mem.id]} className="underline" onClick={() => onRevocarIG(mem)}>Registrar retiro</button>
                    </> : mem.ig_permalink || mem.url_publica
                      ? <span>Sin permiso vigente en Orbit. Si la familia retiró el permiso, retira también el Reel en Instagram.</span>
                      : <span>Solo entrega privada. Al aprobar el memorial podrás compartir el enlace familiar.</span>}
                  </div>
                  {(mem.url_publica || (igConfigurado && s.ig_autorizado && !enviado &&
                    (mem.estado === 'PUBLICADO' || (mem.estado === 'PUBLICANDO' && atascada(mem))))) && (
                    <div className="flex gap-2">
                      <Input
                        placeholder="Enlace de la publicación de Instagram (manual)"
                        value={manual[mem.id] ?? (mem.ig_permalink || mem.url_publica || '')}
                        onChange={e => setManual(v => ({ ...v, [mem.id]: e.target.value }))}
                        className="text-[13px]"
                      />
                      <Button size="sm" variant="secondary" onClick={() => onPublicarManual(mem.id)} disabled={busy[mem.id]}>
                        {mem.estado === 'PUBLICADO' ? 'Actualizar' : 'Registrar'}
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* VIDEO y SHORT en YouTube */}
        {['VIDEO', 'SHORT'].filter(t => tipos.includes(t)).map(t => {
          const p = piezaDe(s, t)
          const k = `${s.servicio_id}:${t}`
          const edicion = `${k}:${p?.url_publica || ''}`
          return (
            <div key={t} className="rounded-xl border border-gray-100 p-3 space-y-2">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-gray-600">
                <Youtube size={15} className="text-red-500" /> {TIPO_LABEL[t]}
                {p?.url_publica && (
                  <a href={p.url_publica} target="_blank" rel="noreferrer"
                    className="text-red-600 font-medium hover:underline ml-1 inline-flex items-center gap-1">
                    <Link2 size={13} /> Ver en YouTube
                  </a>
                )}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder={`Pega el enlace de YouTube del ${TIPO_LABEL[t].toLowerCase()}`}
                  value={enlaces[edicion] ?? (p?.url_publica || '')}
                  onChange={e => setEnlaces(v => ({ ...v, [edicion]: e.target.value }))}
                  className="text-[13px]"
                />
                <Button size="sm" variant={p?.url_publica ? 'secondary' : 'default'}
                  onClick={() => onGuardarEnlace(s.servicio_id, t, p?.url_publica)} disabled={busy[k]}>
                  {busy[k] ? <Loader2 className="animate-spin" size={15} /> : (p?.url_publica ? 'Actualizar' : 'Guardar')}
                </Button>
              </div>
            </div>
          )
        })}

        {/* Estado de envío */}
        {nPub > 0 && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="text-[12px] text-gray-400">
              {enviado
                ? <>Enviado al cliente el {new Date(envioExitoso(s).enviado_en).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</>
                : listoParaEnviar(s)
                  ? 'Todas las piezas están listas para entregar.'
                  : `${nPub} de ${tipos.length} piezas listas.`}
            </div>
            {listoParaEnviar(s) && !enviado && (
              <Button size="sm" onClick={onIrAEnviar}><Send size={14} /> Ir a enviar</Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

// ── Vista previa: el cuerpo exacto de la plantilla que va a salir ───────────
// Lo calcula el backend con la MISMA preparación del envío (`preview-envio`), así
// que lo que se lee aquí es literalmente lo que recibe el cliente. Si Orbit no
// tiene espejado el cuerpo aprobado en Meta (`texto` en config_operativa), lo
// dice en vez de hacer pasar el resumen de enlaces por la plantilla.
function PreviewPlantilla({ servicioId }) {
  const [prev, setPrev] = useState(null)
  const [abierto, setAbierto] = useState(true)

  useEffect(() => {
    let vivo = true
    setPrev(null)
    orbitApi(`/digitales/${servicioId}/preview-envio`)
      .then(r => { if (vivo) setPrev(r) })
      .catch(e => { if (vivo) setPrev({ ok: false, motivo: e.message || 'No se pudo cargar la plantilla.' }) })
    return () => { vivo = false }
  }, [servicioId])

  if (!prev) {
    return (
      <div className="flex items-center gap-2 text-[12px] text-gray-400 px-1">
        <Loader2 className="animate-spin" size={13} /> Cargando la plantilla que se va a enviar…
      </div>
    )
  }
  if (!prev.ok) {
    return (
      <div className="flex items-start gap-2 text-amber-700 text-[12px] bg-amber-50 rounded-lg px-3 py-2">
        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
        No se puede previsualizar el envío automático: {prev.motivo}
      </div>
    )
  }

  const { plantilla, texto, caracteres, limite, parametros } = prev
  // Margen del rechazo asíncrono #132005: Meta cuenta el cuerpo ya resuelto.
  const apretado = caracteres > limite - 60

  return (
    <div className="rounded-xl border border-gray-200 overflow-hidden">
      <button type="button" onClick={() => setAbierto(v => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors text-left">
        <span className="text-[12px] text-gray-600 font-medium flex items-center gap-1.5 min-w-0">
          <MessageCircle size={13} className="text-gray-400 shrink-0" />
          <span className="truncate">Esto recibe el cliente · plantilla «{plantilla.nombre}» ({plantilla.idioma})</span>
        </span>
        <span className="text-[11px] text-gray-400 shrink-0">{abierto ? 'Ocultar' : 'Ver'}</span>
      </button>

      {abierto && (
        <div className="px-3 py-2.5 space-y-2 bg-white">
          {!plantilla.cuerpo_cargado && (
            <div className="flex items-start gap-2 text-amber-700 text-[11px] bg-amber-50 rounded-lg px-2.5 py-2">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" />
              El cuerpo aprobado de esta plantilla no está cargado en Orbit, así que abajo
              solo se ve el resumen de enlaces — no el texto real que le llega al cliente
              (ni el que queda como evidencia del envío). Falta espejarlo en
              config_operativa · DIGITALES.
            </div>
          )}
          <div className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-gray-700 max-h-72 overflow-y-auto">
            {texto}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400 border-t border-gray-100 pt-2">
            {parametros.map(p => (
              <span key={p.n}>
                {`{{${p.n}}}`} = {TIPO_CORTO[p.tipo] || p.tipo}{p.declinado ? ' (no lo pidió)' : ''}
              </span>
            ))}
            <span className={apretado ? 'text-amber-600 font-medium' : ''}>
              {caracteres}/{limite} caracteres{apretado ? ' — al límite de Meta' : ''}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Tarjeta de envío al cliente ─────────────────────────────────────────────
function EnvioCard({ s, busy, tels, setTels, mensajes, setMensajes, plantilla, zolutium, onEnviarAuto, onEnviar, onMarcar, onCopiar }) {
  const texto = mensajes[claveMensaje(s)] ?? buildMensaje(plantilla, s)
  const noPedidas = (s.declinadas || []).filter(t => !tiposDe(s).includes(t))
  const tel = tels[s.servicio_id] ?? (s.telefono || '')
  const k = `envio:${s.servicio_id}`
  const plantillaZol = plantillaAplicable(s, zolutium)
  const errorPrevio = ultimoError(s)
  return (
    <Card>
      <CardContent className="py-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-semibold text-[#263218] truncate flex items-center gap-1.5"><PawPrint size={14} className="text-gray-400 shrink-0" /> {s.mascota}{esAliadoVip(s) && <VipStar size={12} />}</div>
            <div className="text-[12px] text-gray-400 truncate">{s.propietario || 'Sin propietario'} · {s.plan_nombre || s.plan_codigo || ''}</div>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {entregables(s).map(p => <Badge key={p.tipo} variant="green">{TIPO_LABEL[p.tipo]}</Badge>)}
          </div>
        </div>

        {errorPrevio && (
          <div className="flex items-start gap-2 text-red-600 text-[12px] bg-red-50 rounded-lg px-3 py-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            El último envío automático falló: {errorPrevio.error || 'error desconocido'}. Puedes reintentar o enviar manual.
          </div>
        )}

        <div className="flex items-center gap-2">
          <span className="text-[12px] text-gray-400 font-medium shrink-0">WhatsApp:</span>
          <Input value={tel} placeholder="Teléfono del cliente"
            onChange={e => setTels(v => ({ ...v, [s.servicio_id]: e.target.value }))}
            className="text-[13px] max-w-[220px]" />
        </div>

        {plantillaZol ? (
          <div className="space-y-2">
            {/* Lo que de verdad le llega al cliente. Antes solo se veía el resumen
                de 3 enlaces de abajo (que es el mensaje del envío MANUAL), así que
                nadie sabía qué texto salía por la plantilla aprobada. */}
            <PreviewPlantilla servicioId={s.servicio_id} />
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={onEnviarAuto} disabled={busy[k]}>
                {busy[k] ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />} Revisar y enviar WhatsApp
              </Button>
              <span className="text-[12px] text-gray-400">
                Requiere tu confirmación · plantilla «{plantillaZol}»
              </span>
            </div>
            {noPedidas.length > 0 && (
              <p className="text-[11px] text-gray-400">
                {noPedidas.map(t => TIPO_CORTO[t]).join(' y ')} no lo pidió el cliente: la plantilla
                va igual, con una nota en lugar de ese enlace.
              </p>
            )}
          </div>
        ) : gestionManual(s) ? (
          <p className="text-sm text-teal-800">Entrega manual. Revisa el mensaje, envíalo en WhatsApp y luego pulsa Marcar enviado.</p>
        ) : zolutium?.activo ? (
          <div className="flex items-start gap-2 text-amber-700 text-[12px] bg-amber-50 rounded-lg px-3 py-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            Las piezas de este servicio ({tiposDelPlan(s).map(t => TIPO_CORTO[t]).join(' + ')}) no coinciden
            con ninguna plantilla aprobada — envíalo manual con el mensaje de abajo.
          </div>
        ) : null}

        <div className="space-y-1">
          {plantillaZol && (
            <p className="text-[11px] text-gray-400 font-medium">
              Mensaje del envío MANUAL (wa.me) — no es la plantilla de arriba:
            </p>
          )}
          <textarea
            value={texto}
            onChange={e => setMensajes(v => ({ ...v, [claveMensaje(s)]: e.target.value }))}
            rows={Math.min(10, texto.split('\n').length + 1)}
            className="w-full rounded-xl border border-gray-200 px-3 py-2 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#3D5A27]/30"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button variant={plantillaZol ? 'secondary' : 'default'} onClick={onEnviar} disabled={busy[k]}>
            {busy[k] ? <Loader2 className="animate-spin" size={16} /> : <MessageCircle size={16} />}
            {gestionManual(s) ? 'Abrir WhatsApp' : plantillaZol ? 'Enviar manual (wa.me)' : 'Enviar por WhatsApp'}
          </Button>
          <Button variant="secondary" onClick={onCopiar}><Copy size={15} /> Copiar mensaje</Button>
          <Button variant="ghost" onClick={onMarcar} disabled={busy[k]}>
            <CheckCircle2 size={15} /> Marcar enviado (sin abrir WhatsApp)
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ── Historial de envíos ─────────────────────────────────────────────────────
function EnviadosList({ enviados, q, fallidos = 0 }) {
  if (!enviados.length) return <Empty icon={History} texto={q ? 'Nada coincide con la búsqueda.' : 'Aún no se ha registrado ningún envío.'} />
  return (
    <div className="grid gap-2">
      {/* Una línea por servicio: este número es el mismo que el del chip
          "Enviados" del pipeline. Los reintentos se cuentan aparte para que
          nadie tenga que adivinar de dónde sale una diferencia. */}
      <div className="text-[12px] text-gray-400 px-1">
        {enviados.length} servicio{enviados.length === 1 ? '' : 's'} enviado{enviados.length === 1 ? '' : 's'}
        {fallidos > 0 && <> · {fallidos} intento{fallidos === 1 ? '' : 's'} que falló antes de salir bien</>}
      </div>
      {enviados.map(e => (
        <Card key={e.id}>
          <CardContent className="py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-semibold text-[#263218] text-sm truncate flex items-center gap-1.5"><PawPrint size={14} className="text-gray-400 shrink-0" /> {e.mascota} <span className="text-gray-400 font-normal">· {e.propietario || ''}</span></div>
              {e.telefono && (
                <div className="text-[11px] text-gray-400 flex items-center gap-1">
                  <Phone size={10} className="shrink-0" /> {e.telefono}
                </div>
              )}
              <div className="text-[12px] text-gray-400 flex flex-wrap gap-x-2">
                {(e.enlaces || []).map(l => (
                  <a key={l.tipo} href={l.url} target="_blank" rel="noreferrer" className="hover:underline text-gray-500">
                    {TIPO_LABEL[l.tipo] || l.tipo}
                  </a>
                ))}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[12px] text-gray-500 font-medium flex items-center justify-end gap-1.5">
                {e.fallidos > 0 && <Badge variant="amber">{e.fallidos} intento{e.fallidos === 1 ? '' : 's'} fallido{e.fallidos === 1 ? '' : 's'}</Badge>}
                {new Date(e.enviado_en).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </div>
              <div className="text-[11px] text-gray-400">
                {e.enviado_por_nombre || ''} · {['ZOLUTIUM', 'WHATSAPP_META'].includes(e.canal) ? `Automático${e.canal === 'WHATSAPP_META' ? ' · Meta' : ' · GHL'}${e.plantilla ? ` («${e.plantilla}»)` : ''}` : 'WhatsApp'}
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

// La ventana útil de ambas máscaras es de 582 × 554 con 4 px de transición.
function EncuadreModal({ data, busy, onClose, onGenerar, error }) {
  const [ajuste, setAjuste] = useState(() => normalizarAjuste(data.ajuste || {}))
  const [dim, setDim] = useState(null)
  const [fallo, setFallo] = useState(false)
  const arrastre = useRef(null)
  const completa = ajuste.modo === 'completa'
  const { ancho, alto, borde, radio, seguroX, seguroY } = MARCO
  const w = ancho - 2*borde, h = alto - 2*borde
  const crop = dim && recorte(dim.w,dim.h,ajuste)
  const habilitado = !!dim && !fallo && !busy
  const cambio = (campo,valor) => setAjuste(a=>normalizarAjuste({...a,[campo]:valor}))
  const iniciar = e => {
    if (!habilitado || completa || e.button!==0) return
    const rect=e.currentTarget.getBoundingClientRect()
    arrastre.current={id:e.pointerId, x:e.clientX, y:e.clientY, posX:ajuste.posX, posY:ajuste.posY,
      dx:(dim.w-crop.w)*rect.width/crop.w, dy:(dim.h-crop.h)*rect.height/crop.h}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const mover = e => {
    const a=arrastre.current
    if (!a || a.id!==e.pointerId || !habilitado || completa) return
    setAjuste(prev=>normalizarAjuste({...prev,
      posX:a.dx ? Math.round(a.posX-100*(e.clientX-a.x)/a.dx) : a.posX,
      posY:a.dy ? Math.round(a.posY-100*(e.clientY-a.y)/a.dy) : a.posY}))
  }
  const foto = completa ? {
    width:100*seguroX/ancho+'%',height:100*seguroY/alto+'%',objectFit:'contain',
    left:'50%',top:'50%',transform:'translate(-50%,-50%)'
  } : crop ? {
    width:100*dim.w/crop.w+'%',height:100*dim.h/crop.h+'%',
    left:-100*crop.x/crop.w+'%',top:-100*crop.y/crop.h+'%'
  } : {visibility:'hidden'}

  return (
    <Modal open onClose={onClose} title={'Encuadrar foto · '+data.mascota} maxWidth="max-w-md"
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button onClick={()=>onGenerar({...ajuste,fotoVista:data.fotoUrl})} disabled={!habilitado}>
          {busy ? <Loader2 className="animate-spin" size={16}/> : <Crop size={16}/>}
          Guardar encuadre
        </Button>
      </>}>
      <div className="space-y-3">
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
          {[['cubrir','Llenar el marco'],['completa','Foto completa']].map(([modo,label])=>
            <button key={modo} type="button" aria-pressed={(ajuste.modo||'cubrir')===modo}
              onClick={()=>setAjuste(a=>({...a,modo}))}
              className="flex-1 rounded-md px-2 py-2 text-sm font-medium text-gray-600 aria-pressed:bg-white aria-pressed:text-teal-900 aria-pressed:shadow-sm">{label}</button>)}
        </div>
        <div className="mx-auto relative overflow-hidden bg-[#0c3034] ring-2 ring-[#c7a36b]"
          style={{width:'min(100%, 300px, 38vh)',aspectRatio:w+'/'+h,borderRadius:100*radio/w+'% / '+100*radio/h+'%'}}>
          <div className="absolute select-none" style={{inset:(-100*borde/h)+'% '+(-100*borde/w)+'%',
              touchAction:completa?'auto':'none',cursor:completa?'default':'grab'}}
            onPointerDown={iniciar} onPointerMove={mover} onLostPointerCapture={()=>{arrastre.current=null}}>
            {completa && <img src={data.fotoUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover scale-110 blur-[9px] brightness-90"/>}
            <img src={data.fotoUrl} alt={'Vista previa del memorial de '+data.mascota}
              draggable={false} onLoad={e=>setDim({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})}
              onError={()=>setFallo(true)} className="pointer-events-none absolute max-w-none" style={foto}/>
            {!dim && <p role="status" className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-white">
              {fallo?'No se pudo abrir la foto del memorial.':'Cargando la foto…'}</p>}
          </div>
        </div>
        <p className="text-xs text-center text-gray-600">{completa
          ? 'Se conserva toda la imagen con fondo difuminado.'
          : 'Arrastra la foto para centrar a tu mascota. Amplía para moverla en ambos sentidos.'}</p>
        {!completa && [
          ['zoom','Acercar',1,3,0.05,false],
          ['posX','Horizontal',0,100,1,dim && crop.w===dim.w],
          ['posY','Vertical',0,100,1,dim && crop.h===dim.h],
        ].map(([k,label,min,max,step,bloqueado])=>(
          <label key={k} className="block text-xs font-medium text-gray-700">
            <span className="flex justify-between">{label}<span className="text-gray-500">
              {k==='zoom'?ajuste.zoom.toFixed(2)+'×':bloqueado?'Sin margen':Math.round(ajuste[k])+'%'}</span></span>
            <input type="range" min={min} max={max} step={step} value={ajuste[k]} disabled={!habilitado||!!bloqueado}
              onChange={e=>cambio(k,Number(e.target.value))} className="w-full accent-teal-800 disabled:opacity-40"/>
          </label>
        ))}
        <button type="button" className="text-xs text-teal-800 underline" onClick={()=>setAjuste(normalizarAjuste({}))}>Restablecer encuadre</button>
        <p className="text-xs text-gray-600">El video se generará con este encuadre en el turno nocturno de las 10 p. m. de Bogotá.</p>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </Modal>
  )
}

function CandidatosList({ candidatos, declinados = [], busy, onGenerar, onEncuadrar }) {
  if (!candidatos.length && !declinados.length) {
    return <Empty icon={Sparkles} texto="No hay servicios pendientes de memorial." />
  }
  return (
    <div className="space-y-5">
      {candidatos.length === 0 ? (
        <Empty icon={Sparkles} texto="No hay servicios pendientes de memorial." />
      ) : (
        <div className="grid gap-3">
          {candidatos.map(c => (
            <Card key={c.servicio_id}>
              <CardContent className="flex items-center justify-between gap-4 py-3">
                <CandidatoDatos c={c} />
                <div className="flex gap-2 shrink-0">
                  <Button variant="secondary" onClick={() => onEncuadrar(c)} disabled={busy[c.servicio_id] || !c.foto_memorial}>
                    <Crop size={16} /> Encuadrar
                  </Button>
                  <Button onClick={() => onGenerar(c.servicio_id)} disabled={busy[c.servicio_id]}>
                    {busy[c.servicio_id] ? <Loader2 className="animate-spin" size={16} /> : <Sparkles size={16} />}
                    Generar
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* El cliente marcó "no deseo este recordatorio" en el portal de imágenes:
          quedan a la vista para que no parezca que se olvidaron, pero sin generar. */}
      {declinados.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-2 text-[12px] font-semibold uppercase tracking-wide text-gray-400">
            <Ban size={13} className="shrink-0" />
            El cliente no desea el memorial ({declinados.length})
          </div>
          <div className="grid gap-3">
            {declinados.map(c => (
              <Card key={c.servicio_id} className="bg-gray-50/70 border-dashed">
                <CardContent className="flex items-center justify-between gap-4 py-3">
                  <CandidatoDatos c={c} apagado />
                  <Badge variant="gray" className="shrink-0 whitespace-nowrap">
                    <Ban size={12} className="mr-1" /> No lo desea
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function CandidatoDatos({ c, apagado = false }) {
  return (
    <div className="min-w-0">
      <div className={`font-semibold truncate ${apagado ? 'text-gray-500' : 'text-[#263218]'}`}>
        <span className="inline-flex items-center gap-1.5"><PawPrint size={14} className="text-gray-400 shrink-0" /> {c.mascota}{esAliadoVip(c) && <VipStar size={12} />}</span>
      </div>
      <div className={`text-[13px] truncate ${apagado ? 'text-gray-400' : 'text-gray-500'}`}>
        {c.propietario || 'Sin propietario'} · {c.plan_nombre || c.plan_codigo} · imágenes {c.fecha_imagenes}
        {c.telefono ? ` · ${c.telefono}` : ''}
      </div>
    </div>
  )
}

function Empty({ icon: Icon, texto }) {
  return (
    <div className="flex flex-col items-center gap-3 text-gray-400 py-20">
      <Icon size={34} strokeWidth={1.5} />
      <span className="text-sm">{texto}</span>
    </div>
  )
}
