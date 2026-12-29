import { useState, useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { db } from '@/lib/supabase'
import { compressImage, sniffMime, extDeMime, MIMES_IMAGEN_OK } from '@/lib/imageUtils'
import { portalDatos, portalRecibir, portalPermiso, requiereImagen } from '@/lib/imagenes'
import { LOCALIDADES_BOGOTA } from '@/components/ui/localidad-select'
import { Ilustracion, PAPEL, PAPEL2, TINTA, APAGADO, HONDO, VERDE, BORDE } from '@/components/portal/Botanica'
import AvisoAusencia from '@/components/portal/AvisoAusencia'
import { Camera, Check, ChevronLeft, Loader2, Send, X, Plus, Gift, Package, Smartphone, Heart } from 'lucide-react'
import PermisoFotos from '@/components/portal/PermisoFotos'
import { alcanceFotos, permisoFotos } from '@/lib/permisoFotos.mjs'
import { VERSION as POLITICA_VERSION } from '@/lib/privacidad'
import { limpiarYRecargar } from '@/lib/versionApp'

// Los nombres se conservan (los usan ~150 sitios de este archivo); lo que cambia
// es a qué apuntan. El portal pasa del azul de Orbit al papel cálido y el verde
// de invernadero que comparte con el portal de la planta — quien abre esto
// acaba de perder a su mascota, y no debería sentir que entró al sistema
// interno de una empresa.
const G      = VERDE
const G_LITE = '#EDF2E9'
const G_MID  = '#B2CBB6'
const BG     = `radial-gradient(120% 80% at 50% 0%, ${PAPEL} 0%, ${PAPEL2} 100%)`
const BORD   = BORDE
// Rojo del "no, gracias": rechazar es una decisión y debe SENTIRSE tomada. Con
// el gris de antes el cliente no distinguía "dije que no" de "no he respondido".
const R      = '#DC2626'
const R_LITE = '#FEF2F2'
const R_MID  = '#FCA5A5'

const MIMES_OK = MIMES_IMAGEN_OK

const pesos = v => `$${Number(v || 0).toLocaleString('es-CO')}`

// Límite de palabras por tipo de campo de texto (evita leyendas larguísimas).
// Devuelve 0 si el campo no tiene límite.
const maxPalabrasCampo = label => {
  const l = (label || '').toLowerCase()
  if (l.includes('dedicatoria')) return 25
  if (l.includes('frase'))       return 30
  return 0
}
const contarPalabras  = s => (s || '').trim() ? s.trim().split(/\s+/).length : 0
const limitarPalabras = (s, max) => {
  const palabras = (s || '').split(/\s+/).filter(Boolean)
  return palabras.length <= max ? s : palabras.slice(0, max).join(' ')
}

const slide = {
  enter:  d => ({ x: d > 0 ? '60%' : '-60%', opacity: 0 }),
  center: { x: 0, opacity: 1, transition: { type: 'spring', stiffness: 300, damping: 34 } },
  exit:   d => ({ x: d > 0 ? '-60%' : '60%', opacity: 0, transition: { duration: 0.2 } }),
}

/**
 * Cuántas fotos le pedimos AL CLIENTE por este recordatorio.
 *
 * 🩸 Una sola regla, y es la del catálogo (`requiereImagen`, la misma que usa
 * el resto de la app). Antes convivían dos en este archivo: `recListo` sí
 * miraba `solo_nombre`, pero lo que PINTABA los recuadros de subida usaba
 * `requiere_imagen !== false` y se lo saltaba. Resultado: **Huella 3D**
 * (`solo_nombre: true`, `max_fotos: 4`) le mostraba al cliente cuatro espacios
 * para subir fotos. Esa huella la fotografía Tenjo, no la familia, y lo que el
 * cliente subiera ahí pisaba lo que pusiera la planta.
 */
function maxFotosCliente(rec) {
  return requiereImagen(rec) ? rec.max_fotos : 0
}

/** ¿Un recordatorio tiene ya todo lo que pide (fotos + textos)? */
function recListo(rec, files, textosVals) {
  const maxF = maxFotosCliente(rec)
  if (maxF > 0 && (files || []).filter(Boolean).length < maxF) return false
  for (const c of (rec?.campos_texto || [])) {
    const arr = textosVals?.[c.label] || []
    if (arr.filter(v => v && String(v).trim()).length < (c.cantidad || 1)) return false
  }
  return true
}

function itemListo(item, fotos, textos) {
  return recListo(item.recordatorios, fotos[item.id], textos[item.id])
}

// El servidor ofrece este permiso por línea. Una versión desconocida no se
// interpreta con el texto de la v1. La elección queda ligada al File concreto.
function fotoParaArte(item, files) {
  return item.arte_ia === 'v1' && maxFotosCliente(item.recordatorios) === 1 && files?.length === 1
    ? files[0] : null
}

function ResumenArte({ item, fotos, permisosArte }) {
  const foto = fotoParaArte(item, fotos[item.id])
  if (!foto) return null
  return (
    <span className="block mt-1 text-[13px] leading-5" style={{ color: HONDO }}>
      {permisosArte[item.id] === foto ? 'Borrador con IA autorizado' : 'Diseño sin IA'}
    </span>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
export default function FotosCliente({ codigo: codigoProp }) {
  const [fase,        setFase]       = useState(codigoProp ? 'cargando' : 'entrada')
  const [plazo,       setPlazo]      = useState(null)   // "8 a 10": días hábiles que le prometemos (lo calcula el backend)
  const [cInput,      setCInput]     = useState(codigoProp || '')
  const [codigo,      setCodigo]     = useState((codigoProp || '').toUpperCase())
  const [servicio,    setServicio]   = useState(null)
  const [ausencia,    setAusencia]   = useState(null)   // vacaciones/cierre (migr. 254)
  const [items,       setItems]      = useState([])
  const [fotos,       setFotos]      = useState({})
  const [permisosArte, setPermisosArte] = useState({})
  const [textos,      setTextos]     = useState({})
  const [comentarios, setComentarios]= useState('')
  const [entrega,     setEntrega]    = useState({ direccion: '', barrio: '', localidad: '', recibe: '', telefono: '', telefono_adicional: '', horarios: '' })
  const [eleccion, setEleccion] = useState(null)
  const [modal, setModal] = useState(null)
  const [anticipados, setAnticipados]= useState(null)
  const [interes,     setInteres]    = useState({ quiere: false, recordatorio_id: '', texto: '' })
  const [catalogo,    setCatalogo]   = useState([])
  const [limites,     setLimites]    = useState({ max_mb: 8, mimes: MIMES_OK })
  const [guardando,   setGuardando]  = useState(false)
  const [paso,        setPaso]       = useState(0)
  const [dir,         setDir]        = useState(1)
  const [declinados,  setDeclinados] = useState(() => new Set()) // ids de recordatorios "no deseo"
  // Portada "lo que incluye tu plan": lo primero que ve la familia (reporte 19-nov)
  const [incluye,     setIncluye]    = useState([])
  const [vioPortada,  setVioPortada] = useState(false)
  // ── Ofertas del portal (las que manda el backend; hoy hasta 2) ──
  // Todo va indexado por id de oferta: el cliente responde cada anuncio por
  // separado y puede aceptar uno, los dos, o ninguno.
  const [ofertas,       setOfertas]      = useState([])
  const [ofertaResp,    setOfertaResp]   = useState({})     // { [id]: true|false } · sin clave = sin responder
  const [ofertaFotos,   setOfertaFotos]  = useState({})     // { [id]: [File|null] }
  const [ofertaTextos,  setOfertaTextos] = useState({})     // { [id]: { label: [...] } }
  const [confirmando,   setConfirmando]  = useState(false)  // secuencia de confirmaciones finales
  // ── Planta del compostaje (Compets, migración 176) ──
  // `plantaInfo` lo manda el backend solo si a este servicio le aplica:
  // { opciones:[{id,nombre,…}], elegida:{nombre}|null, adicionales:[{id,nombre,precio,…}], comprados:[] }
  // Los restos cálcicos ya NO se preguntan aquí (migración 205): pasaron al
  // portal de visita. En su lugar se ofrece una segunda planta (adicional).
  const [plantaInfo,    setPlantaInfo]   = useState(null)
  const [plantaSel,     setPlantaSel]    = useState('')
  const [extrasPlanta,  setExtrasPlanta] = useState({})     // { [planta_id]: cantidad } — segunda planta

  useEffect(() => { if (codigoProp) cargar(codigoProp) }, [codigoProp])

  // Solo pedimos datos de entrega si hay algo físico que entregar (no en eco-grupal).
  // Aceptar una oferta física convierte en entregable un servicio que no lo era:
  // el backend aplica la misma regla al recibir.
  // Basta con que UNA de las aceptadas sea física.
  const pedirEntrega = servicio?.tiene_entrega_fisica !== false ||
                       ofertas.some(of => ofertaResp[of.id] === true && of.es_fisico)
  // Cada anuncio es un paso propio del wizard, entre los recordatorios y la
  // revisión final: así el cliente los ve con calma y no como un banner al paso.
  // Van uno tras otro a partir de `items.length`.
  //
  // 🩸 La entrega también es un paso propio, justo antes de la revisión final.
  // Antes vivía al fondo de la revisión, debajo del resumen, las ofertas y la
  // pregunta del compostaje: en el celular nadie bajaba hasta ahí, el botón de
  // enviar se quedaba gris y las familias escribían que "no las dejaba enviar"
  // (David 2026-10-07). Como paso, no se puede pasar de largo.
  //
  // La planta (Compets) va después de las ofertas y antes de la entrega: la
  // especie se decide aquí, desde el primer contacto, para que coordinación
  // sepa qué comprar; y se ofrece una segunda planta como adicional (205).
  const hayPasoPlanta = !!plantaInfo
  const pasoPlanta   = hayPasoPlanta ? items.length + ofertas.length : -1
  const pasoEntrega  = pedirEntrega ? items.length + ofertas.length + (hayPasoPlanta ? 1 : 0) : -1
  const totalPasos   = items.length + ofertas.length + (hayPasoPlanta ? 1 : 0) + (pedirEntrega ? 1 : 0) + 1
  const esFinal      = paso === totalPasos - 1
  const enEntrega    = paso === pasoEntrega
  const enPlanta     = paso === pasoPlanta
  const pideEspecie  = !!plantaInfo?.opciones?.length
  const plantaLista  = !hayPasoPlanta || !pideEspecie || !!plantaSel
  const ofertaIdx    = paso - items.length
  const ofertaActual = (ofertaIdx >= 0 && ofertaIdx < ofertas.length) ? ofertas[ofertaIdx] : null
  const enOferta     = !!ofertaActual
  const itemActual   = paso < items.length ? items[paso] : null
  const pasoDeOferta = of => items.length + ofertas.findIndex(o => o.id === of.id)
  // La pregunta de "recordatorios anticipados" SOLO aplica a compostaje INDIVIDUAL.
  // En eco-grupal (COMPOSTAJE_GRUPAL) el proceso es por lote y no se pregunta.
  const esCompostajeIndividual = (servicio?.tipo_proceso || '') === 'COMPOSTAJE_INDIVIDUAL'
  // Compets sin recordatorios no tiene nada que recibir: "¿cuándo desea recibir
  // los recordatorios?" solo se pregunta si hay alguno (del plan, adicional
  // físico ya comprado, u oferta aceptada aquí).
  const preguntarAnticipados = esCompostajeIndividual &&
    (items.length > 0 || pedirEntrega || ofertas.some(of => ofertaResp[of.id] === true))
  // Cuando aplica, los datos esenciales son obligatorios para enviar.
  const CAMPOS_ENTREGA_REQ = ['direccion', 'recibe', 'telefono']
  const entregaReqOk = !pedirEntrega || CAMPOS_ENTREGA_REQ.every(k => String(entrega[k] || '').trim())
  const mascota      = servicio?.mascota || 'tu mascota'
  // Un recordatorio declinado ("no deseo") cuenta como resuelto: no exige fotos.
  const todoListo    = items.every(it => declinados.has(it.id) || itemListo(it, fotos, textos))
  const alcance = alcanceFotos(codigo, servicio?.id, items, declinados)
  const digitales = items.filter(it => (it.digital_fotos || it.memorial_ig || it.youtube_tipo) && !declinados.has(it.id))
  const autorizacion = permisoFotos(alcance, eleccion, POLITICA_VERSION)
  const autorizo = !!autorizacion
  // Ninguna foto se puede elegir (del plan ni de una oferta) sin haber aceptado.
  const permiso = {
    listo: autorizo,
    abrir: el => { if (autorizo) el?.click(); else setModal({el,clave:alcance.clave}) },
  }
  // Una oferta está resuelta si dijo que no, o si dijo que sí y ya subió lo suyo.
  function ofertaResuelta(of) {
    const r = ofertaResp[of.id]
    if (r === false) return true
    if (r === true)  return recListo(of.recordatorio, ofertaFotos[of.id] || [], ofertaTextos[of.id] || {})
    return false
  }
  const ofertasListas   = ofertas.every(ofertaResuelta)
  const faltaResponder  = ofertas.some(of => ofertaResp[of.id] == null)
  const ofertaActualListo = !ofertaActual || ofertaResuelta(ofertaActual)
  const respActual      = ofertaActual ? ofertaResp[ofertaActual.id] : undefined
  // El recordatorio actual queda "resuelto" si subió la(s) foto(s)/datos o si lo declinó.
  const itemActualListo = !itemActual || declinados.has(itemActual.id) || itemListo(itemActual, fotos, textos)
  const puedeEnviar  = todoListo && ofertasListas && plantaLista && entregaReqOk && autorizo
  // ¿Se puede pasar del paso actual? (recordatorio, oferta o entrega)
  const pasoActualListo = enOferta ? (respActual != null && ofertaActualListo)
                        : enPlanta ? plantaLista
                        : enEntrega ? entregaReqOk
                        : itemActualListo

  // ¿El anuncio vende algo que el cliente YA lleva en su plan? Se le ofrece
  // igual (es "un recuerdo más"), pero conviene decírselo para que no crea que
  // le estamos pidiendo dos veces la misma foto.
  const ofertaRepetida = of =>
    items.some(it => String(it.recordatorios?.id) === String(of.recordatorio?.id))

  // Responder un anuncio. Al aceptar se inicializa su captura de fotos.
  function responderOferta(of, v) {
    setOfertaResp(p => ({ ...p, [of.id]: v }))
    if (v) setOfertaFotos(p => (p[of.id]?.length ? p : { ...p, [of.id]: iniFotos(of.recordatorio) }))
  }

  // "Sí lo quiero" tras haber dicho que no: se acepta y se lleva al cliente
  // directo a subir lo que ese recordatorio necesita. Volver a pedirle que
  // pulse "Sí, lo quiero" otra vez en el anuncio sería un paso de más justo
  // cuando ya decidió comprar.
  function quiereOferta(of) {
    responderOferta(of, true)
    ir(pasoDeOferta(of))
  }

  function toggleDeclinado(id, v) {
    if (v) setPermisosArte(p => ({ ...p, [id]: null }))
    setDeclinados(prev => { const n = new Set(prev); v ? n.add(id) : n.delete(id); return n })
  }

  function ir(n) { setDir(n > paso ? 1 : -1); setPaso(n) }
  // El botón de enviar nunca se queda "muerto": si falta algo, lleva hasta ahí.
  function irALoQueFalta() {
    const iItem = items.findIndex(it => !declinados.has(it.id) && !itemListo(it, fotos, textos))
    if (iItem >= 0) return ir(iItem)
    const of = ofertas.find(o => !ofertaResuelta(o))
    if (of) return ir(pasoDeOferta(of))
    if (!plantaLista) return ir(pasoPlanta)
    if (!entregaReqOk && pasoEntrega >= 0) return ir(pasoEntrega)
    if (!autorizo) setModal({clave:alcance.clave})
  }
  function siguiente() { if (paso < totalPasos - 1) ir(paso + 1) }
  function anterior()  { if (paso > 0) ir(paso - 1) }

  // ── Carga (curada por el backend; el cliente solo ve lo que le corresponde) ──
  async function buscar() {
    const cod = cInput.trim().toUpperCase()
    if (!cod) return
    setCodigo(cod); setFase('cargando'); await cargar(cod)
  }

  async function cargar(cod) {
    try {
      const codU = (cod || '').trim().toUpperCase()
      setCodigo(codU)
      const r = await portalDatos(codU)
      if (r.status === 404 || !r.ok) { setFase('no_encontrado'); return }
      // tiene_entrega_fisica: si el backend no lo manda (versión vieja), asumimos true.
      setServicio({ ...r.servicio, tiene_entrega_fisica: r.tiene_entrega_fisica !== false })
      setAusencia(r.aviso_ausencia || null)
      if (r.ya_recibido) { setFase('ya_procesado'); return }
      if (r.fuera_de_ventana) { setFase('fuera_ventana'); return }
      setLimites({ max_mb: r.limites?.max_mb || 8, mimes: r.limites?.mimes || MIMES_OK })

      // El backend devuelve cada ítem como { sr_id, recordatorio }; el portal usa
      // { id, recordatorios }. Normalizamos para que coincidan (si no, no aparece
      // la UI de carga y el envío iría con sr_id indefinido).
      // El nombre que se muestra es el que la familia conoce (nombre_cliente del catálogo).
      const it = (r.items || []).map(x => ({ ...x, id: x.sr_id,
        recordatorios: { ...x.recordatorio, nombre: x.recordatorio?.nombre_cliente || x.recordatorio?.nombre } }))
      setItems(it)
      setPermisosArte({})
      setEleccion(null)
      setModal(null)
      setIncluye(Array.isArray(r.incluye) ? r.incluye : [])
      setVioPortada(false)
      setDeclinados(new Set())

      // Ofertas (pueden no venir: backend viejo, o ninguna aplica a este plan).
      // `oferta` singular es la forma vieja del backend — se acepta por si el
      // portal se despliega antes que el contenedor.
      const ofs = Array.isArray(r.ofertas) ? r.ofertas : (r.oferta ? [r.oferta] : [])
      setOfertas(ofs)
      setOfertaResp({})
      setOfertaFotos({})
      setOfertaTextos(Object.fromEntries(ofs.map(of => [of.id, iniTextos(of.recordatorio)])))
      setPlantaInfo(r.planta || null)
      setPlantaSel('')
      setExtrasPlanta({})

      const fi = {}
      it.forEach(item => {
        const rec = item.recordatorios
        const maxF = maxFotosCliente(rec)
        if (maxF > 0) fi[item.id] = Array(maxF).fill(null)
      })
      setFotos(fi)

      const ti = {}
      it.forEach(item => {
        const campos = item.recordatorios?.campos_texto || []
        if (campos.length > 0) {
          ti[item.id] = {}
          campos.forEach(c => { ti[item.id][c.label] = Array(c.cantidad || 1).fill('') })
        }
      })
      setTextos(ti)

      // Catálogo para "quiero info de un adicional" (recordatorios es catálogo público)
      const { data: recs } = await db.from('recordatorios')
        .select('id,nombre,precio_base').eq('activo', true).order('nombre')
      setCatalogo(recs || [])
      setFase('form'); setPaso(0)
    } catch (e) {
      console.error(e); setFase('no_encontrado')
    }
  }

  // ── Subida segura de una imagen ─────────────────────────────────────────────
  // `carpeta` es el 2º segmento de la ruta (sr_id, o `oferta-<id>` cuando el
  // recordatorio todavía no existe porque lo crea el backend al recibir).
  async function subirArchivo(carpeta, file, archivo) {
    if (!autorizacion || (digitales.some(it => it.id === carpeta) && !archivo)) throw new Error('Revisa la autorización de las fotos.')
    const mime = await sniffMime(file)
    if (!MIMES_OK.includes(mime))
      throw new Error('Ese archivo no es una foto válida. Usa una imagen (JPG, PNG, WEBP o HEIC).')
    const blob = await compressImage(file)          // re-encoda a JPEG cuando puede (sanitiza)
    const maxBytes = (limites.max_mb || 8) * 1024 * 1024
    if (blob.size > maxBytes)
      throw new Error(`La imagen supera ${limites.max_mb} MB. Intenta con otra foto.`)
    const ext  = extDeMime(blob.type === 'image/jpeg' ? 'image/jpeg' : mime)
    const path = `${servicio.id}/${carpeta}/${archivo || crypto.randomUUID()}.${ext}`   // único → no sobrescribe
    const { error } = await db.storage.from('fotos-clientes')
      .upload(path, blob, { upsert: false, contentType: blob.type || mime })
    if (error) {
      // El mensaje al cliente es genérico, pero dejamos el error real en consola:
      // sin esto, un rechazo de RLS (p.ej. estado del servicio fuera de la ventana
      // permitida en la política del bucket) es indistinguible de un fallo de red.
      console.error('[FotosCliente] upload falló:', error?.message || error, { path, estado: servicio?.estado })
      throw new Error('No se pudo subir una imagen. Revisa tu conexión e intenta de nuevo.')
    }
    const { data: { publicUrl } } = db.storage.from('fotos-clientes').getPublicUrl(path)
    return publicUrl
  }

  // ── Guardar (transaccional en el backend; el navegador no cambia estados) ───
  async function guardar() {
    if (!puedeEnviar || guardando) return
    setConfirmando(false)
    setGuardando(true)
    try {
      let pase, archivos
      if (digitales.length) {
        const r = await portalPermiso(codigo, {autorizacion, declinados:[...declinados]})
        if (r.ya_recibido) { setFase('ya_procesado'); return }
        if (!r.ok || !r.pase) {
          if (r.error === 'falta_autorizacion') { setEleccion(null); setPermisosArte({}); setModal({clave:alcance.clave}) }
          throw new Error(r.mensaje || 'No se pudo comprobar la autorización. Tus fotos siguen en tu dispositivo.')
        }
        pase = r.pase
        archivos = r.archivos
      }
      const recordatorios = []
      for (const item of items) {
        if (declinados.has(item.id)) continue   // declinado: no se suben fotos
        const files = (fotos[item.id] || []).filter(Boolean)
        const urls  = []
        for (const f of files) urls.push(await subirArchivo(item.id, f, archivos?.[item.id]?.[urls.length]))
        const entrada = { sr_id: item.id, urls, textos: textos[item.id] || {} }
        const foto = fotoParaArte(item, fotos[item.id])
        // También se envía la negativa para que prevalezca sobre cualquier programación previa.
        if (foto && urls.length === 1) {
          entrada.arte_ia = { version: 'v1', autorizo: permisosArte[item.id] === foto, url: urls[0] }
        }
        recordatorios.push(entrada)
      }

      // Ofertas: el navegador solo dice SÍ o NO en cada una. El precio y el ítem
      // los resuelve el backend contra la tabla `ofertas` — aquí nunca viaja un
      // monto.
      const ofertasPayload = []
      for (const of of ofertas) {
        const resp = ofertaResp[of.id]
        if (resp == null) continue
        const urlsOferta = []
        if (resp === true) {
          for (const f of (ofertaFotos[of.id] || []).filter(Boolean))
            urlsOferta.push(await subirArchivo(`oferta-${of.id}`, f))
        }
        ofertasPayload.push({
          oferta_id: of.id,
          acepta:    resp === true,
          urls:      urlsOferta,
          textos:    resp === true ? (ofertaTextos[of.id] || {}) : {},
        })
      }

      const entregaLlena = Object.values(entrega).some(v => String(v).trim())
      const payload = {
        recordatorios,
        declinados: [...declinados],
        comentarios: comentarios.trim() || null,
        anticipados: preguntarAnticipados ? anticipados : undefined,
        adicional_interes: interes.quiere ? { recordatorio_id: interes.recordatorio_id || null, texto: interes.texto.trim() || null } : null,
        entrega: entregaLlena ? entrega : undefined,
        autorizacion, pase,
        ofertas: ofertasPayload.length ? ofertasPayload : undefined,
        // Solo ids y cantidades: el precio de la segunda planta lo pone el backend.
        planta: hayPasoPlanta ? {
          planta_id: plantaSel || null,
          adicionales: Object.entries(extrasPlanta).map(([planta_id, cantidad]) => ({ planta_id, cantidad })),
        } : undefined,
        // Compat: un backend viejo solo entiende `oferta` (singular). El nuevo
        // ignora esta clave cuando `ofertas` viene como array, así que mandar
        // ambas hace que el orden de despliegue no importe.
        oferta: ofertasPayload[0],
      }
      const r = await portalRecibir(codigo, payload)
      if (r.ok || r.ya_recibido) { setPlazo(r.plazo || null); setFase('enviado'); return }
      if (r.error === 'permiso_vencido') { setEleccion(null); setPermisosArte({}); setModal({clave:alcance.clave}); return }
      if (r.error === 'incompleto')
        throw new Error('Faltan imágenes o datos: ' + (r.faltantes || []).join(', '))
      if (r.error === 'entrega_incompleta')
        throw new Error('Por favor completa los datos de entrega: dirección, quién recibe y teléfono.')
      if (r.error === 'planta_requerida')
        throw new Error(`Por favor elige la planta de ${mascota}.`)
      if (r.error === 'ya_procesado') { setFase('ya_procesado'); return }
      if (r.error === 'fuera_de_ventana') { setFase('fuera_ventana'); return }
      // Esta pantalla se quedó con el código viejo y el backend ya exige la
      // autorización de datos que ese build ni siquiera pide. Reintentar no la
      // saca: el navegador volvería a mandar lo mismo. Pasó el 19-sep-2026 —
      // una familia lo intentó NUEVE veces en 18 minutos y se rindió, porque lo
      // único que veía era "Ocurrió un error". Se le da la salida real:
      // refrescar contra la red. Lo que subió no se pierde por esto — el
      // backend hizo ROLLBACK, así que no había nada guardado que perder.
      if (r.error === 'falta_autorizacion') { setFase('version_vieja'); return }
      // `ref` lo genera el backend y queda en su log junto al error real: es lo
      // único que permite diagnosticar un fallo del portal sin adivinar.
      console.error('[FotosCliente] guardar falló:', r)
      // `mensaje` lo escribe el backend PARA la familia; `error` es el código
      // interno. Mostrar el código dejaba a quien lo leía sin nada que hacer.
      throw new Error((r.mensaje || r.error || 'No se pudo guardar') + (r.ref ? ` (ref ${r.ref})` : ''))
    } catch (e) {
      alert('Ocurrió un error. Intenta de nuevo.\n\n' + e.message +
            '\n\nSi vuelve a fallar, escríbenos por WhatsApp con este mensaje.')
    } finally { setGuardando(false) }
  }

  // ── Pantallas estáticas ───────────────────────────────────────────────────
  if (fase === 'entrada') return <EntradaScreen cInput={cInput} setCInput={setCInput} onBuscar={buscar} />
  if (fase === 'cargando') return (
    <Centrado>
      <Loader2 size={44} className="animate-spin" style={{ color: G }} />
      <p className="text-[16px] text-gray-500 mt-5 font-medium">Buscando tu servicio…</p>
    </Centrado>
  )
  if (fase === 'no_encontrado') return (
    <PantallaInfo titulo="Código no encontrado"
      texto="Por favor verifica el código que te enviamos por WhatsApp e intenta de nuevo."
      cta={{ label: 'Volver a intentar', fn: () => { setFase('entrada'); setCInput('') } }} />
  )
  if (fase === 'ya_procesado') return (
    <PantallaInfo ok titulo="¡Ya recibimos todo!"
      texto={`Las fotos de ${mascota} ya están registradas. Nuestro equipo está trabajando con mucho cariño.`} />
  )
  if (fase === 'fuera_ventana') return (
    <PantallaInfo titulo="Escríbenos para tus fotos"
      texto={`El servicio de ${mascota} ya avanzó de etapa. Para ayudarte con las fotos de sus recordatorios, por favor escríbenos por WhatsApp y con gusto lo resolvemos.`}
      cta={{ label: 'Escribir por WhatsApp', fn: () => { window.location.href = 'https://wa.me/573159891247' } }} />
  )
  // Esta pantalla quedó vieja (service worker con el build anterior). No es un
  // error de la familia ni algo que se arregle reintentando: hay que traer el
  // código nuevo de la red. `limpiarYRecargar` borra SW y cachés y recarga.
  if (fase === 'version_vieja') return (
    <PantallaInfo titulo="Actualiza esta página"
      texto={`Esta pantalla quedó con una versión anterior y por eso no pudimos recibir las fotos de ${mascota}. Toca el botón para actualizarla y vuelve a seleccionarlas: solo toma un momento.`}
      cta={{ label: 'Actualizar y volver a intentar', fn: () => { limpiarYRecargar() } }} />
  )
  if (fase === 'enviado') return <PantallaEnviado mascota={mascota} plazo={plazo} ausencia={ausencia} />

  if (incluye.length > 0 && !vioPortada) return (
    <PortadaPlan mascota={mascota} plan={servicio?.plan} incluye={incluye} ausencia={ausencia}
      onEmpezar={() => { setVioPortada(true); window.scrollTo(0, 0) }} />
  )

  // ── WIZARD ────────────────────────────────────────────────────────────────
  const pasosVisibles = totalPasos - 1
  return (
    <div className="min-h-screen flex flex-col" style={{ background: BG }}>
      <header className="sticky top-0 z-20 border-b" style={{ borderColor: BORDE, background: PAPEL }}>
        <div className="max-w-lg mx-auto px-5 py-4">
          <div className="flex items-center gap-3 mb-3">
            <div className="flex-shrink-0"><Ilustracion nombre="helecho" vivo tam={30} /></div>
            <div>
              <p className="font-serif text-[17px] leading-none" style={{ color: HONDO }}>{mascota}</p>
              <p className="text-[12px] mt-1" style={{ color: APAGADO }}>{servicio?.plan}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex-1 h-3 rounded-full overflow-hidden" style={{ background: G_LITE }}>
              <motion.div className="h-full rounded-full" style={{ background: G }}
                animate={{ width: `${totalPasos > 1 ? Math.round((paso / (totalPasos - 1)) * 100) : 100}%` }}
                transition={{ type: 'spring', stiffness: 200, damping: 28 }} />
            </div>
            <span className="text-[13px] font-bold whitespace-nowrap flex-shrink-0" style={{ color: G }}>
              {esFinal ? 'Revisión final' : `Paso ${paso + 1} de ${pasosVisibles}`}
            </span>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-hidden relative">
        <AnimatePresence initial={false} custom={dir} mode="popLayout">
          <motion.div key={paso} custom={dir}
            variants={slide} initial="enter" animate="center" exit="exit"
            className="absolute inset-0 overflow-y-auto">
            <div className="max-w-lg mx-auto px-5 pt-7 pb-40">
              {paso === 0 && <AvisoAusencia aviso={ausencia} className="mb-6" />}
              {itemActual && (
                <PasoItem permiso={permiso}
                  item={itemActual}
                  mascota={mascota}
                  files={fotos[itemActual.id] || []}
                  textosVals={textos[itemActual.id] || {}}
                  permisoArte={permisosArte[itemActual.id]}
                  onPermisoArte={foto => setPermisosArte(p => ({ ...p, [itemActual.id]: foto }))}
                  onFilesChange={f => {
                    setPermisosArte(p => ({ ...p, [itemActual.id]: null }))
                    setFotos(p => ({ ...p, [itemActual.id]: f }))
                  }}
                  onTextosChange={v => setTextos(p => ({ ...p, [itemActual.id]: v }))}
                  declined={declinados.has(itemActual.id)}
                  onToggleDeclined={v => toggleDeclinado(itemActual.id, v)}
                />
              )}
              {ofertaActual && (
                <PasoOferta permiso={permiso}
                  key={ofertaActual.id}
                  oferta={ofertaActual}
                  mascota={mascota}
                  acepta={respActual ?? null}
                  orden={ofertas.length > 1 ? { i: ofertaIdx + 1, total: ofertas.length } : null}
                  yaLoTiene={ofertaRepetida(ofertaActual)}
                  onResponder={v => responderOferta(ofertaActual, v)}
                  files={ofertaFotos[ofertaActual.id] || []}
                  textosVals={ofertaTextos[ofertaActual.id] || {}}
                  onFilesChange={f => setOfertaFotos(p => ({ ...p, [ofertaActual.id]: f }))}
                  onTextosChange={v => setOfertaTextos(p => ({ ...p, [ofertaActual.id]: v }))}
                />
              )}
              {enPlanta && (
                <PasoPlanta mascota={mascota} info={plantaInfo}
                  elegida={plantaSel} onElegir={setPlantaSel}
                  extras={extrasPlanta} onExtras={setExtrasPlanta} />
              )}
              {enEntrega && (
                <PasoEntrega mascota={mascota} entrega={entrega} setEntrega={setEntrega} />
              )}
              {esFinal && (
                <PasoFinal
                  mascota={mascota}
                  items={items} fotos={fotos} textos={textos} declinados={declinados}
                  permisosArte={permisosArte}
                  catalogo={catalogo} interes={interes} setInteres={setInteres}
                  esCompostaje={preguntarAnticipados}
                  anticipados={anticipados} setAnticipados={setAnticipados}
                  comentarios={comentarios} setComentarios={setComentarios}
                  entrega={entrega} pedirEntrega={pedirEntrega}
                  onIrEntrega={() => ir(pasoEntrega)}
                  ofertas={ofertas} ofertaResp={ofertaResp}
                  onIrOferta={of => ir(pasoDeOferta(of))}
                  onQuiereOferta={of => quiereOferta(of)}
                  plantaInfo={plantaInfo} plantaSel={plantaSel} extrasPlanta={extrasPlanta}
                  onIrPlanta={() => ir(pasoPlanta)}
                  onGoTo={ir}
                />
              )}
              {esFinal && (
                <section className="mt-5 rounded-2xl border border-[#E3DDCE] bg-white p-4 text-sm leading-6 text-[#243F32]">
                  <h3 className="font-bold">{autorizo ? 'Autorización aceptada' : 'Falta aceptar la autorización'}</h3>
                  {autorizo && <><p>Autorizaste la elaboración de los recuerdos de {mascota}.</p>
                    {alcance.ig && <p>Memorial · Instagram público</p>}
                    {!!alcance.piezas.length && <p>{alcance.piezas.map(t => t === 'VIDEO' ? 'Película' : 'Short').join(' y ')} · {alcance.publico ? 'YouTube público' : 'YouTube oculto'}</p>}
                  </>}
                  <button type="button" className="cac-foco min-h-11 font-semibold underline" disabled={guardando}
                    onClick={() => setModal({clave:alcance.clave})}>{autorizo ? 'Ver autorización' : 'Revisar y aceptar'}</button>
                </section>
              )}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="sticky bottom-0 z-20 bg-white border-t shadow-lg px-5 py-4" style={{ borderColor: BORD }}>
        <div className="max-w-lg mx-auto space-y-3">
          {esFinal ? (
            <>
              {!puedeEnviar && (
                <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                  {!todoListo
                    ? 'Completa todas las fotos y datos requeridos para poder enviar.'
                    : !ofertasListas
                      ? (faltaResponder
                          ? `Responde si deseas ${ofertas.length > 1 ? 'las ofertas' : 'la oferta'} para poder enviar.`
                          : 'Falta subir la foto del recordatorio que aceptaste.')
                      : !plantaLista
                      ? `Falta elegir la planta de ${mascota}. Toca el botón y te llevamos.`
                    : !entregaReqOk
                        ? 'Faltan los datos de entrega. Toca el botón y te llevamos.'
                        : 'Falta aceptar la autorización. Toca el botón para revisarla.'}
                </p>
              )}
              <motion.button onClick={puedeEnviar ? () => setConfirmando(true) : irALoQueFalta}
                disabled={guardando} whileTap={{ scale: 0.98 }}
                className="w-full flex items-center justify-center gap-3 py-5 rounded-2xl font-bold text-white text-[17px] transition-opacity disabled:opacity-50"
                style={{ background: G, opacity: puedeEnviar || guardando ? 1 : 0.55 }}>
                {guardando
                  ? <><Loader2 size={20} className="animate-spin" /> Enviando las fotos…</>
                  : <><Send size={18} /> Enviar fotos a Camino al Cielo</>}
              </motion.button>
            </>
          ) : (
            <>
              {enOferta ? (
                respActual == null ? (
                  <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                    Elige si deseas esta oferta para continuar.
                  </p>
                ) : !ofertaActualListo && (
                  <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                    Sube la foto de tu nuevo recordatorio para continuar.
                  </p>
                )
              ) : enPlanta ? (!plantaLista && (
                <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                  Elige la planta para continuar.
                </p>
              )) : enEntrega ? (!entregaReqOk && (
                <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                  Completa la dirección, quién recibe y el teléfono para continuar.
                </p>
              )) : !itemActualListo && (
                <p className="text-center text-[13px] font-medium" style={{ color: '#B45309' }}>
                  Sube la foto o marca "No deseo este recordatorio" para continuar.
                </p>
              )}
              <motion.button onClick={siguiente}
                disabled={!pasoActualListo}
                whileTap={{ scale: 0.98 }}
                className="w-full flex items-center justify-center gap-3 py-5 rounded-2xl font-bold text-white text-[17px] transition-opacity disabled:opacity-50"
                style={{ background: G }}>
                {paso === pasosVisibles - 1
                  ? 'Revisar y enviar →'
                  : (paso + 1 >= items.length ? 'Siguiente →' : 'Siguiente recordatorio →')}
              </motion.button>
            </>
          )}
          {paso > 0 && (
            <button onClick={anterior}
              className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl font-semibold text-[15px] border-2 transition-all"
              style={{ borderColor: BORD, color: '#6B7280', background: 'white' }}>
              <ChevronLeft size={18} /> Volver al anterior
            </button>
          )}
        </div>
      </div>

      {modal && modal.clave === alcance.clave && <PermisoFotos key={modal.clave} mascota={mascota}
        alcance={alcance} aceptado={autorizo} elegir={!!modal.el} cancelar={() => setModal(null)}
        confirmar={v => {if (!v) setPermisosArte({}); setEleccion(v); setModal(null); if (modal.el?.isConnected) modal.el.click()}} />}
      {confirmando && autorizo && (
        <ConfirmacionesEnvio
          mascota={mascota}
          items={items} fotos={fotos} declinados={declinados}
          permisosArte={permisosArte}
          entrega={entrega} pedirEntrega={pedirEntrega}
          ofertas={ofertas} ofertaResp={ofertaResp}
          onCancelar={() => setConfirmando(false)}
          onCorregirEntrega={() => { setConfirmando(false); ir(pasoEntrega) }}
          onQuieroOferta={of => { setConfirmando(false); quiereOferta(of) }}
          onConfirmado={guardar}
        />
      )}
    </div>
  )
}

// Estructuras iniciales de captura para un recordatorio del catálogo
function iniFotos(rec) {
  return Array(maxFotosCliente(rec)).fill(null)
}
function iniTextos(rec) {
  const out = {}
  for (const c of (rec?.campos_texto || [])) out[c.label] = Array(c.cantidad || 1).fill('')
  return out
}

// ── Captura reutilizable: fotos + campos de texto de UN recordatorio ─────────
// La usan el paso de recordatorio del plan y el paso de oferta aceptada, para
// que el cliente vea exactamente la misma mecánica en ambos.
function CapturaRecordatorio({ permiso, rec, mascota, files, textosVals, onFilesChange, onTextosChange, vistaCompleta }) {
  const maxFotos = maxFotosCliente(rec)
  const campos   = rec?.campos_texto || []
  const arreglo  = Array.from({ length: maxFotos }, (_, i) => files?.[i] ?? null)
  const filled   = arreglo.filter(Boolean).length
  const allDone  = maxFotos > 0 && filled === maxFotos
  const singleRef = useRef(null)
  const multiRef  = useRef(null)

  function setFile(idx, file) { if (file && !permiso.listo) return; const n = [...arreglo]; n[idx] = file; onFilesChange(n) }
  function onMulti(e) {
    if (!permiso.listo) { e.target.value = ''; return }
    const sel  = Array.from(e.target.files || []).slice(0, maxFotos)
    const next = [...arreglo]; let slot = 0
    for (const f of sel) { while (slot < maxFotos && next[slot] !== null) slot++; if (slot < maxFotos) { next[slot] = f; slot++ } }
    onFilesChange(next); e.target.value = ''
  }
  function setTexto(label, idx, val) {
    const c   = campos.find(c => c.label === label)
    const arr = [...(textosVals[label] || Array(c?.cantidad || 1).fill(''))]
    arr[idx]  = val
    onTextosChange({ ...textosVals, [label]: arr })
  }

  return (
    <>
      {maxFotos > 0 && (
        <div className="flex items-center gap-2">
          <div className="flex gap-1.5">
            {Array.from({ length: maxFotos }).map((_, i) => (
              <div key={i} className="w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all"
                style={{ background: arreglo[i] ? G : 'white', borderColor: arreglo[i] ? G : BORD }}>
                {arreglo[i] && <Check size={9} color="#fff" strokeWidth={3} />}
              </div>
            ))}
          </div>
          <span className="text-[13px] font-semibold" style={{ color: allDone ? G : '#9CA3AF' }}>
            {allDone ? '✓ Fotos listas' : `${filled} de ${maxFotos} foto${maxFotos > 1 ? 's' : ''}`}
          </span>
        </div>
      )}

      {maxFotos > 0 && (
        <div className="space-y-3">
          {maxFotos === 1 && (
            <>
              <div className="relative rounded-3xl overflow-hidden border-2"
                style={{ aspectRatio: '4/3', borderColor: allDone ? G : BORD }}
                onClick={() => !arreglo[0] && permiso.abrir(singleRef.current)}>
                <AnimatePresence mode="popLayout">
                  {arreglo[0] ? (
                    <motion.div key="con-foto" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0">
                      <img src={URL.createObjectURL(arreglo[0])} alt="Foto cargada" className={`w-full h-full ${vistaCompleta ? 'object-contain' : 'object-cover'}`} />
                      <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 400, damping: 18, delay: 0.05 }}
                        className="absolute top-3 right-3 w-12 h-12 rounded-full flex items-center justify-center shadow-lg" style={{ background: G }}>
                        <Check size={24} color="#fff" strokeWidth={3} />
                      </motion.div>
                    </motion.div>
                  ) : (
                    <motion.div key="sin-foto" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-5 cursor-pointer" style={{ background: G_LITE }}>
                      <div className="w-20 h-20 rounded-2xl flex items-center justify-center" style={{ background: 'white', boxShadow: `0 4px 16px ${G}22` }}>
                        <Camera size={38} style={{ color: G }} />
                      </div>
                      <div className="text-center px-8">
                        <p className="text-[18px] font-bold text-gray-800">Agregar foto de {mascota}</p>
                        <p className="text-[14px] text-gray-500 mt-1">Toca aquí para abrir la cámara o galería</p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              {arreglo[0] ? (
                <div className="flex gap-2">
                  <button onClick={() => permiso.abrir(singleRef.current)}
                    className="flex-1 flex items-center justify-center gap-2 py-4 rounded-2xl font-semibold text-[14px] border-2 transition-all"
                    style={{ borderColor: G_MID, color: G, background: G_LITE }}>
                    <Camera size={18} /> Cambiar foto
                  </button>
                  <button onClick={() => setFile(0, null)}
                    className="flex items-center justify-center gap-2 px-5 py-4 rounded-2xl font-semibold text-[14px] border-2 transition-all"
                    style={{ borderColor: '#FECACA', color: '#EF4444', background: '#FFF5F5' }}>
                    <X size={16} /> Eliminar
                  </button>
                </div>
              ) : (
                <button onClick={() => permiso.abrir(singleRef.current)}
                  className="w-full flex items-center justify-center gap-3 py-5 rounded-2xl font-bold text-[16px] border-2 transition-all"
                  style={{ borderColor: G, color: G, background: 'white' }}>
                  <Camera size={22} /> Abrir cámara o galería
                </button>
              )}
              {/* Sin `capture`: en móvil el sistema ofrece cámara Y galería (con
                  capture="environment" forzaba solo la cámara). */}
              <input ref={singleRef} type="file" accept="image/*" className="hidden"
                onChange={e => { setFile(0, e.target.files?.[0] || null); e.target.value = '' }} />
            </>
          )}

          {maxFotos > 1 && (
            <>
              <button onClick={() => permiso.abrir(multiRef.current)}
                className="w-full flex items-center justify-center gap-3 py-5 rounded-2xl font-bold text-[16px] border-2 transition-all"
                style={{ borderColor: allDone ? G : G_MID, color: G, background: allDone ? G_LITE : 'white' }}>
                <Camera size={22} />
                {filled === 0 ? `Agregar hasta ${maxFotos} fotos` : allDone ? `✓ ${maxFotos} fotos cargadas` : `Agregar más fotos (${filled} de ${maxFotos})`}
              </button>
              <input ref={multiRef} type="file" accept="image/*" multiple className="hidden" onChange={onMulti} />
              {filled > 0 && (
                <div className="grid grid-cols-2 gap-3">
                  {arreglo.map((f, idx) => (
                    <div key={idx} className="relative rounded-2xl overflow-hidden border-2" style={{ aspectRatio: '1/1', borderColor: f ? G : BORD }}>
                      {f ? (
                        <>
                          <img src={URL.createObjectURL(f)} alt="" className="w-full h-full object-cover" />
                          <div className="absolute top-2 right-2 w-8 h-8 rounded-full flex items-center justify-center" style={{ background: G }}>
                            <Check size={16} color="#fff" strokeWidth={3} />
                          </div>
                          <button onClick={() => setFile(idx, null)}
                            className="absolute bottom-2 right-2 px-2.5 py-1.5 rounded-xl text-[11px] font-bold"
                            style={{ background: 'rgba(0,0,0,0.55)', color: '#fff' }}>Eliminar</button>
                        </>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 cursor-pointer" style={{ background: G_LITE }}
                          onClick={() => permiso.abrir(multiRef.current)}>
                          <Camera size={28} style={{ color: G }} />
                          <span className="text-[13px] font-semibold" style={{ color: G }}>Foto {idx + 1}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {campos.length > 0 && (
        <div className="bg-white rounded-2xl border p-5 space-y-5" style={{ borderColor: BORD }}>
          {campos.map(campo => {
            const maxPalabras = maxPalabrasCampo(campo.label)
            return (
            <div key={campo.label}>
              <label className="text-[14px] font-bold text-gray-700 block mb-3">
                {campo.label}
                {campo.cantidad > 1 && <span className="text-[12px] text-gray-400 font-normal ml-1.5">({campo.cantidad} en total)</span>}
                {maxPalabras > 0 && <span className="text-[12px] text-gray-400 font-normal ml-1.5">(máx. {maxPalabras} palabras)</span>}
              </label>
              <div className="space-y-3">
                {Array.from({ length: campo.cantidad || 1 }).map((_, i) => {
                  const valor = textosVals[campo.label]?.[i] || ''
                  return (
                  <div key={i}>
                    <input type="text" value={valor}
                      onChange={e => setTexto(campo.label, i, maxPalabras > 0 ? limitarPalabras(e.target.value, maxPalabras) : e.target.value)}
                      placeholder={campo.cantidad > 1 ? `${campo.label} ${i + 1}` : `Escribe aquí…`}
                      className="w-full text-[16px] border-2 rounded-xl px-4 py-3.5 outline-none transition-colors"
                      style={{ borderColor: valor.trim() ? G : BORD, background: PAPEL }}
                      onFocus={e => e.target.style.borderColor = G}
                      onBlur={e  => e.target.style.borderColor = valor.trim() ? G : BORD} />
                    {maxPalabras > 0 && (
                      <p className="text-[12px] mt-1.5 text-right"
                        style={{ color: contarPalabras(valor) >= maxPalabras ? '#DC2626' : '#9CA3AF' }}>
                        {contarPalabras(valor) >= maxPalabras
                          ? `Llegaste al límite de ${maxPalabras} palabras`
                          : `${contarPalabras(valor)} / ${maxPalabras} palabras`}
                      </p>
                    )}
                  </div>
                  )
                })}
              </div>
            </div>
            )
          })}
        </div>
      )}
    </>
  )
}

// ── PasoItem ─────────────────────────────────────────────────────────────────
// ── PortadaPlan ──────────────────────────────────────────────────────────────
// Lo primero que ve la familia: TODO lo que incluye su plan, cómo luce y qué
// necesitamos de ella. Antes el portal iba directo al primer formulario y solo
// mostraba lo que pide fotos (≈ la mitad del plan); las dudas eran constantes.
const GRUPOS_PORTADA = [
  { cat: 'fisico',    titulo: 'Recordatorios físicos',   sub: 'Te los entregamos en tu hogar.',  Icono: Package },
  { cat: 'digital',   titulo: 'Recordatorios digitales', sub: 'Los recibirás de forma digital.', Icono: Smartphone },
  { cat: 'ceremonia', titulo: 'Acompañamiento',          sub: null, Icono: Heart },
  { cat: 'otro',      titulo: 'Otros',                   sub: null, Icono: Gift },
]

function quePedimos(x) {
  const partes = []
  if (x.fotos > 0) partes.push(x.fotos === 1 ? '1 foto' : `${x.fotos} fotos`)
  for (const t of x.textos || []) partes.push(String(t).toLowerCase())
  return partes.join(' · ')
}

function PortadaPlan({ mascota, plan, incluye, onEmpezar, ausencia }) {
  const conFotos = incluye.filter(x => x.accion === 'SUBIR').length
  const grupoDe = x => (GRUPOS_PORTADA.some(o => o.cat === x.categoria) ? x.categoria : 'otro')
  const grupos = GRUPOS_PORTADA.map(g => ({
    ...g,
    lista: incluye
      .filter(x => grupoDe(x) === g.cat)
      .sort((a, b) => (a.accion === 'SUBIR' ? 0 : 1) - (b.accion === 'SUBIR' ? 0 : 1)
        || String(a.nombre).localeCompare(String(b.nombre), 'es')),
  })).filter(g => g.lista.length)

  return (
    <div className="min-h-screen" style={{ background: BG }}>
      <div className="max-w-lg mx-auto px-5 pt-8 pb-40">
        <AvisoAusencia aviso={ausencia} className="mb-6" />
        <div className="mb-3"><Ilustracion nombre="helecho" vivo tam={40} /></div>
        <p className="text-[13px] font-bold uppercase tracking-widest mb-2" style={{ color: APAGADO }}>
          Para los recuerdos de {mascota}
        </p>
        <h1 className="font-serif italic text-[30px] leading-tight" style={{ color: HONDO }}>
          Esto es lo que incluye tu plan{plan ? ` ${plan}` : ''}
        </h1>
        <p className="text-[15px] text-gray-600 leading-relaxed mt-3">
          {conFotos > 0
            ? `Antes de empezar, mira cada recordatorio y qué necesitamos de ti. ${conFotos === 1 ? 'Solo uno necesita' : `Solo ${conFotos} necesitan`} tus fotos; del resto nos encargamos nosotros.`
            : `Mira cada recordatorio que preparamos para ${mascota}. No necesitas subir fotos: nos encargamos nosotros.`}
        </p>

        <div className="space-y-7 mt-7">
          {grupos.map(g => (
            <section key={g.cat}>
              <h2 className="text-[16px] font-bold" style={{ color: HONDO }}>
                {g.titulo} <span className="font-normal" style={{ color: APAGADO }}>· {g.lista.length}</span>
              </h2>
              {g.sub && <p className="text-[13px]" style={{ color: APAGADO }}>{g.sub}</p>}
              <div className="space-y-2.5 mt-3">
                {g.lista.map(x => (
                  <div key={x.id} className="bg-white rounded-2xl border p-3 flex gap-3 items-start" style={{ borderColor: BORD }}>
                    {x.foto_url
                      ? <img src={x.foto_url} alt={x.nombre} loading="lazy" className="w-[72px] h-[72px] rounded-xl object-cover flex-shrink-0" />
                      : <div className="w-[72px] h-[72px] rounded-xl flex-shrink-0 flex items-center justify-center" style={{ background: G_LITE }}>
                          <g.Icono size={26} style={{ color: G }} />
                        </div>}
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-bold text-gray-800 leading-snug">
                        {x.nombre}
                        {x.adicional && (
                          <span className="ml-1.5 text-[11px] font-semibold align-middle px-1.5 py-0.5 rounded-full" style={{ background: G_LITE, color: G }}>
                            Adicional
                          </span>
                        )}
                      </p>
                      {x.descripcion && <p className="text-[13px] text-gray-500 leading-snug mt-0.5 line-clamp-2">{x.descripcion}</p>}
                      {x.accion === 'SUBIR'
                        ? <p className="text-[12.5px] font-semibold mt-1.5" style={{ color: G }}>📷 Te pediremos: {quePedimos(x) || 'algunos datos'}</p>
                        : <p className="text-[12.5px] mt-1.5" style={{ color: APAGADO }}>✓ No tienes que subir nada</p>}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <p className="text-[12px] text-center mt-6" style={{ color: APAGADO }}>
          Las imágenes son de referencia: cada recordatorio se personaliza para {mascota}.
        </p>
      </div>

      <div className="fixed bottom-0 inset-x-0 z-20 border-t" style={{ borderColor: BORDE, background: PAPEL }}>
        <div className="max-w-lg mx-auto px-5 py-4">
          <button onClick={onEmpezar}
            className="w-full py-4 rounded-2xl font-bold text-[16px] text-white transition-all active:scale-[0.98]"
            style={{ background: G }}>
            {conFotos > 0 ? 'Empezar a subir las fotos →' : 'Continuar →'}
          </button>
        </div>
      </div>
    </div>
  )
}

function PasoItem({ permiso, item, mascota, files, textosVals, onFilesChange, onTextosChange, declined, onToggleDeclined, permisoArte, onPermisoArte }) {
  const rec    = item.recordatorios
  const nombre = rec?.nombre || 'Recordatorio'
  const foto = fotoParaArte(item, files)
  const [confirmar, setConfirmar] = useState(false) // confirmación de "no deseo"

  // Recordatorio declinado: ocultamos la carga y ofrecemos reactivarlo.
  if (declined) {
    return (
      <div className="space-y-7">
        <div>
          <p className="text-[13px] font-bold uppercase tracking-widest mb-2" style={{ color: APAGADO }}>
            Para los recuerdos de {mascota}
          </p>
          <h2 className="font-serif italic text-[28px] leading-tight" style={{ color: HONDO }}>{nombre}</h2>
        </div>
        <div className="bg-white rounded-3xl border-2 p-7 text-center space-y-4" style={{ borderColor: BORD }}>
          <div className="mx-auto w-14 h-14 rounded-full flex items-center justify-center"
               style={{ background: R_LITE, border: `2px solid ${R_MID}` }}>
            <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
              <path d="M4 4l14 14M18 4L4 18" stroke={R} strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </div>
          <p className="text-[17px] font-bold text-gray-800">No deseas este recordatorio</p>
          <p className="text-[14px] text-gray-500 leading-relaxed">
            No te pediremos fotos para este. Si cambias de opinión, puedes volver a activarlo.
          </p>
          <button onClick={() => onToggleDeclined(false)}
            className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl font-bold text-[15px] border-2 transition-all"
            style={{ borderColor: G, color: G, background: G_LITE }}>
            Sí lo quiero
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-7">
      <div>
        <p className="text-[13px] font-bold uppercase tracking-widest mb-2" style={{ color: APAGADO }}>
          Para los recuerdos de {mascota}
        </p>
        <h2 className="font-serif italic text-[28px] leading-tight" style={{ color: HONDO }}>{nombre}</h2>
        {(rec?.foto_url || rec?.descripcion) && (
          <div className="mt-3 flex gap-3 items-start">
            {rec.foto_url && (
              <img src={rec.foto_url} alt={`Ejemplo de ${nombre}`} loading="lazy"
                className="w-20 h-20 rounded-2xl object-cover flex-shrink-0 border" style={{ borderColor: BORD }} />
            )}
            <div className="min-w-0">
              {rec.descripcion && <p className="text-[14px] text-gray-600 leading-snug">{rec.descripcion}</p>}
              {rec.foto_url && <p className="text-[11.5px] mt-1" style={{ color: APAGADO }}>Imagen de referencia</p>}
            </div>
          </div>
        )}
        <div className="mt-3">
          <CapturaRecordatorio permiso={permiso}
            rec={rec} mascota={mascota} files={files} textosVals={textosVals} vistaCompleta={!!foto}
            onFilesChange={onFilesChange} onTextosChange={onTextosChange} />
          {foto && (
            <div className="mt-4 rounded-2xl border p-4 text-sm leading-5" style={{ background: PAPEL, borderColor: BORD, color: HONDO }}>
              <p className="font-bold">Diseño con IA · Opcional</p>
              <label className="flex cursor-pointer items-start gap-3 py-3">
                <input type="checkbox" className="cac-foco mt-0.5 h-5 w-5 shrink-0" style={{ accentColor: G }}
                  checked={permisoArte === foto} onChange={e => onPermisoArte(e.target.checked ? foto : null)} />
                <span>Autorizo a Camino al Cielo a enviar esta foto completa a OpenAI para crear con inteligencia artificial un borrador de este recordatorio. Si aparecen personas, cuento con su permiso para este uso.</span>
              </label>
              <p>Si dejas la casilla vacía, el equipo preparará el diseño sin IA.</p>
            </div>
          )}
        </div>
      </div>

      {confirmar ? (
        <div className="rounded-2xl border-2 p-5 space-y-3" style={{ borderColor: '#FCA5A5', background: '#FEF2F2' }}>
          <p className="text-[15px] font-bold text-center" style={{ color: '#B91C1C' }}>
            ¿Seguro que no deseas este recordatorio?
          </p>
          <p className="text-[13px] text-center text-gray-500">No te pediremos sus fotos. Podrás reactivarlo después.</p>
          <div className="flex gap-2">
            <button onClick={() => setConfirmar(false)}
              className="flex-1 py-3.5 rounded-2xl font-bold text-[15px] border-2 transition-all"
              style={{ borderColor: BORD, color: '#6B7280', background: 'white' }}>
              Cancelar
            </button>
            <button onClick={() => { setConfirmar(false); onToggleDeclined(true) }}
              className="flex-1 py-3.5 rounded-2xl font-bold text-[15px] text-white transition-all"
              style={{ background: '#DC2626' }}>
              Sí, no lo deseo
            </button>
          </div>
        </div>
      ) : (
        <button onClick={() => setConfirmar(true)}
          className="w-full flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-[14px] border-2 transition-all"
          style={{ borderColor: '#FCA5A5', color: '#DC2626', background: '#FEF2F2' }}>
          <X size={16} /> No deseo este recordatorio
        </button>
      )}
    </div>
  )
}

// ── PasoOferta ───────────────────────────────────────────────────────────────
// El anuncio. Sin presión: se explica, se muestra el precio y el cliente decide.
// Si acepta, se abre debajo la misma captura de fotos/textos que los demás.
function PasoOferta({ permiso, oferta, mascota, acepta, orden, yaLoTiene, onResponder, files, textosVals, onFilesChange, onTextosChange }) {
  const rec   = oferta.recordatorio
  const lista = oferta.precio_lista
  const hayDescuento = lista != null && Number(lista) > Number(oferta.precio_oferta)

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[13px] font-bold uppercase tracking-widest mb-2 flex items-center gap-1.5" style={{ color: APAGADO }}>
          <Gift size={14} /> {orden ? `Propuesta ${orden.i} de ${orden.total}` : 'Una propuesta para ti'}
        </p>
        <h2 className="font-serif italic text-[28px] leading-tight" style={{ color: HONDO }}>{oferta.titulo}</h2>
      </div>

      <div className="bg-white rounded-3xl border-2 overflow-hidden"
        style={{ borderColor: acepta === true ? G : acepta === false ? R_MID : BORD }}>
        {oferta.imagen_url && (
          <img src={oferta.imagen_url} alt={oferta.titulo} className="w-full object-cover" style={{ aspectRatio: '16/10' }} />
        )}
        <div className="p-6 space-y-4">
          {oferta.descripcion && (
            <p className="text-[15px] text-gray-600 leading-relaxed whitespace-pre-line">{oferta.descripcion}</p>
          )}
          <div className="flex items-baseline gap-3">
            <span className="text-[26px] font-bold" style={{ color: G }}>{pesos(oferta.precio_oferta)}</span>
            {hayDescuento && <span className="text-[16px] text-gray-400 line-through">{pesos(lista)}</span>}
          </div>
          {yaLoTiene && (
            <div className="rounded-xl px-4 py-3" style={{ background: G_LITE }}>
              <p className="text-[13px] leading-relaxed" style={{ color: G }}>
                <strong>Sería un {rec.nombre} adicional</strong>, además del que ya viene en tu
                plan — con la foto que tú elijas. Ideal si quieres uno para otro ser querido.
              </p>
            </div>
          )}
          <p className="text-[13px] text-gray-500 leading-relaxed">
            Si lo aceptas, se agrega a los recuerdos de {mascota} y se cobra junto con tu servicio
            al momento de la entrega. Si prefieres que no, no pasa nada.
          </p>

          {/* La opción elegida se ve elegida: rojo si dijo que no, verde si dijo
              que sí. La otra queda en outline, siempre a un toque de distancia
              por si cambia de opinión. */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <motion.button onClick={() => onResponder(false)} whileTap={{ scale: 0.97 }}
              className="py-4 rounded-2xl font-bold text-[15px] border-2 transition-all flex items-center justify-center gap-1.5"
              style={acepta === false
                ? { borderColor: R, color: R, background: R_LITE }
                : { borderColor: BORD, color: '#6B7280', background: 'white' }}>
              {acepta === false && <X size={16} strokeWidth={3} />}
              No, gracias
            </motion.button>
            <motion.button onClick={() => onResponder(true)} whileTap={{ scale: 0.97 }}
              className="py-4 rounded-2xl font-bold text-[15px] border-2 transition-all flex items-center justify-center gap-1.5"
              style={acepta === true
                ? { borderColor: G, background: G, color: '#fff' }
                : acepta === false
                  ? { borderColor: G, background: 'white', color: G }
                  : { borderColor: G, background: G, color: '#fff', opacity: 0.92 }}>
              {acepta === true && <Check size={16} strokeWidth={3} />}
              {acepta === false ? 'Mejor sí lo quiero' : acepta === true ? 'Lo quiero' : 'Sí, lo quiero'}
            </motion.button>
          </div>
        </div>
      </div>

      {acepta === true && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          <div className="rounded-2xl border-2 px-5 py-4" style={{ borderColor: G_MID, background: G_LITE }}>
            <p className="text-[15px] font-bold" style={{ color: G }}>¡Qué alegría! Ahora {rec.nombre}</p>
            <p className="text-[13px] text-gray-600 mt-1 leading-relaxed">
              Necesitamos lo mismo que para los demás recuerdos de {mascota}.
            </p>
          </div>
          <CapturaRecordatorio permiso={permiso}
            rec={rec} mascota={mascota} files={files} textosVals={textosVals}
            onFilesChange={onFilesChange} onTextosChange={onTextosChange} />
        </motion.div>
      )}

      {acepta === false && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl border-2 px-5 py-4 flex items-start gap-3"
          style={{ borderColor: R_MID, background: R_LITE }}>
          <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5" style={{ background: R }}>
            <X size={15} color="#fff" strokeWidth={3} />
          </div>
          <div>
            <p className="text-[15px] font-bold" style={{ color: R }}>No deseas este {rec.nombre}</p>
            <p className="text-[13px] text-gray-600 mt-0.5 leading-relaxed">
              Sin problema. Continuemos con los recuerdos de {mascota} — puedes cambiar de
              opinión aquí mismo o antes de enviar.
            </p>
          </div>
        </motion.div>
      )}
    </div>
  )
}

// ── PasoPlanta ────────────────────────────────────────────────────────────────
// Compets (migraciones 176 y 205): la especie en la que seguirá la mascota y,
// si la familia quiere, una SEGUNDA PLANTA como producto adicional con su
// precio a la vista. La especie va incluida en el plan. Los restos cálcicos ya
// no van aquí: se preguntan en el portal de visita, más cerca de la planta.
function PasoPlanta({ mascota, info, elegida, onElegir, extras, onExtras }) {
  const opciones = info?.opciones || []
  const adicionales = info?.adicionales || []
  const comprados = info?.comprados || []
  const alternar = id => onExtras(p => {
    const n = { ...p }
    if (n[id]) delete n[id]; else n[id] = 1
    return n
  })
  return (
    <div className="space-y-6">
      <div>
        <p className="text-[13px] font-bold uppercase tracking-widest mb-2" style={{ color: APAGADO }}>
          La planta de {mascota}
        </p>
        <h2 className="font-serif italic text-[28px] leading-tight" style={{ color: HONDO }}>
          {opciones.length ? `¿En cuál planta quieres que siga ${mascota}?` : `${mascota} y su planta`}
        </h2>
        {opciones.length > 0 && (
          <p className="text-[14px] text-gray-500 mt-2 leading-relaxed">
            Al terminar el compostaje, {mascota} seguirá su ciclo en la planta que elijas.
            Va incluida en tu plan.
          </p>
        )}
      </div>

      {info?.elegida && (
        <div className="rounded-2xl border-2 px-5 py-4 flex items-center gap-3" style={{ borderColor: G_MID, background: G_LITE }}>
          <Ilustracion nombre={info.elegida.nombre} vivo tam={40} />
          <p className="text-[15px]" style={{ color: G }}>Ya elegiste <strong>{info.elegida.nombre}</strong>.</p>
        </div>
      )}

      {opciones.length > 0 && (
        <div className="space-y-3" role="radiogroup" aria-label={`Planta de ${mascota}`}>
          {opciones.map(p => {
            const sel = elegida === p.id
            return (
              <motion.button key={p.id} type="button" role="radio" aria-checked={sel}
                onClick={() => onElegir(p.id)} whileTap={{ scale: 0.98 }}
                className="w-full rounded-3xl border-2 p-4 flex items-center gap-4 text-left transition-all"
                style={{ borderColor: sel ? G : BORD, background: sel ? G_LITE : 'white' }}>
                {p.imagen_url
                  ? <img src={p.imagen_url} alt={`Fotografía de ${p.nombre}`} loading="lazy"
                         className="w-[64px] h-[80px] rounded-2xl object-cover flex-shrink-0" />
                  : <div className="flex-shrink-0"><Ilustracion nombre={p.nombre} vivo={sel} tam={64} /></div>}
                <div className="flex-1 min-w-0">
                  <p className="font-serif text-[20px] leading-tight" style={{ color: sel ? HONDO : TINTA }}>{p.nombre}</p>
                  {p.descripcion && <p className="text-[13px] text-gray-500 mt-1 leading-snug">{p.descripcion}</p>}
                  <p className="text-[13px] font-semibold mt-1.5" style={{ color: sel ? G : APAGADO }}>
                    {sel ? 'Elegida' : 'Tocar para elegir'}
                  </p>
                </div>
                <div className="w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0"
                  style={{ background: sel ? G : 'white', borderColor: sel ? G : BORD }}>
                  {sel && <Check size={13} color="#fff" strokeWidth={3} />}
                </div>
              </motion.button>
            )
          })}
        </div>
      )}

      {comprados.length > 0 && (
        <div className="rounded-2xl border-2 px-5 py-4" style={{ borderColor: G_MID, background: G_LITE }}>
          <p className="text-[15px]" style={{ color: G }}>
            Ya agregaste {comprados.map(c => `${c.cantidad > 1 ? c.cantidad + ' × ' : ''}${c.nombre}`).join(', ')} como planta adicional.
          </p>
        </div>
      )}

      {adicionales.length > 0 && (
        <div className="bg-white rounded-3xl border-2 overflow-hidden" style={{ borderColor: Object.keys(extras).length ? G : BORD }}>
          <div className="p-6 space-y-4">
            <div>
              <p className="text-[16px] font-bold text-gray-800">
                ¿Deseas adquirir una segunda plantica para {mascota}?
              </p>
              <p className="text-[14px] text-gray-500 mt-1.5 leading-relaxed">
                Es un producto adicional, opcional: una planta más para tener cerca a {mascota} en otro
                lugar de tu casa o para compartir con alguien especial. Te la entregamos con la suya.
              </p>
            </div>
            <div className="space-y-3">
              {adicionales.map(p => {
                const sel = !!extras[p.id]
                return (
                  <motion.button key={p.id} type="button" onClick={() => alternar(p.id)} whileTap={{ scale: 0.98 }}
                    aria-pressed={sel}
                    className="w-full rounded-2xl border-2 p-3.5 flex items-center gap-3.5 text-left transition-all"
                    style={{ borderColor: sel ? G : BORD, background: sel ? G_LITE : 'white' }}>
                    {p.imagen_url
                      ? <img src={p.imagen_url} alt={`Fotografía de ${p.nombre}`} loading="lazy"
                             className="w-[52px] h-[64px] rounded-xl object-cover flex-shrink-0" />
                      : <div className="flex-shrink-0"><Ilustracion nombre={p.nombre} vivo={sel} tam={52} /></div>}
                    <div className="flex-1 min-w-0">
                      <p className="font-serif text-[18px] leading-tight" style={{ color: sel ? HONDO : TINTA }}>{p.nombre}</p>
                      <div className="flex items-baseline gap-2 flex-wrap mt-1">
                        <span className="text-[17px] font-bold" style={{ color: G }}>{pesos(p.precio)}</span>
                        {p.precio_antes > 0 && <span className="text-[13px] text-gray-400">antes <s>{pesos(p.precio_antes)}</s></span>}
                        <span className="text-[12px] text-gray-500">adicional, se paga en la entrega</span>
                      </div>
                    </div>
                    <div className="w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0"
                      style={{ background: sel ? G : 'white', borderColor: sel ? G : BORD }}>
                      {sel && <Check size={13} color="#fff" strokeWidth={3} />}
                    </div>
                  </motion.button>
                )
              })}
            </div>
            <p className="text-[12px] text-gray-500">
              {Object.keys(extras).length ? 'Toca de nuevo para quitarla.' : 'Si no deseas una segunda planta, simplemente continúa.'}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

// Lo que decidió en el paso de la planta, en la revisión final.
function ResumenPlanta({ mascota, info, elegida, extras = {}, onEditar }) {
  const especie = info?.elegida?.nombre || (info?.opciones || []).find(o => o.id === elegida)?.nombre
  const falta   = !!info?.opciones?.length && !elegida
  const segunda = (info?.adicionales || []).filter(p => extras[p.id])
  return (
    <div className="bg-white rounded-2xl border overflow-hidden" style={{ borderColor: falta ? '#F59E0B' : BORD }}>
      <div className="px-5 py-3 border-b flex items-center justify-between gap-3" style={{ borderColor: BORD }}>
        <p className="text-[13px] font-bold uppercase tracking-widest" style={{ color: APAGADO }}>La planta de {mascota}</p>
        <button onClick={onEditar} className="text-[13px] font-bold px-4 py-2 rounded-xl flex-shrink-0" style={{ background: G_LITE, color: G }}>
          {falta ? 'Completar' : 'Editar'}
        </button>
      </div>
      <div className="px-5 py-4 space-y-1.5 text-[15px] text-gray-800">
        <p>🌱 {especie || <span className="text-amber-600 font-semibold">Sin elegir</span>}</p>
        {segunda.map(p => (
          <p key={p.id}>
            Segunda planta: <strong style={{ color: G }}>{p.nombre} · {pesos(p.precio)} adicional</strong>
          </p>
        ))}
      </div>
    </div>
  )
}

// ── PasoEntrega ───────────────────────────────────────────────────────────────
// Paso propio del wizard (ver `pasoEntrega`): no se puede pasar sin dirección,
// quién recibe y teléfono.
function PasoEntrega({ mascota, entrega, setEntrega }) {
  const setE = (k, v) => setEntrega(p => ({ ...p, [k]: v }))
  return (
    <div className="space-y-6">
      <div>
        <p className="text-[13px] font-bold uppercase tracking-widest mb-2" style={{ color: APAGADO }}>
          Para entregar los recuerdos de {mascota}
        </p>
        <h2 className="font-serif italic text-[28px] leading-tight" style={{ color: HONDO }}>¿Dónde los entregamos?</h2>
        <p className="text-[14px] text-gray-500 mt-2 leading-relaxed">
          Cuando estén listos, así sabremos dónde y con quién dejarlos.
          Los campos con <span className="text-red-500 font-bold">*</span> son obligatorios.
        </p>
      </div>
      <div className="bg-white rounded-2xl border p-5" style={{ borderColor: BORD }}>
        <div className="space-y-3">
          <CampoEntrega label="Dirección de entrega" required value={entrega.direccion} onChange={v => setE('direccion', v)} placeholder="Calle, carrera, conjunto, apto…" />
          <div className="grid grid-cols-2 gap-3">
            <CampoEntrega label="Barrio" value={entrega.barrio} onChange={v => setE('barrio', v)} placeholder="Barrio / sector" />
            <CampoLocalidad value={entrega.localidad} onChange={v => setE('localidad', v)} />
          </div>
          <CampoEntrega label="¿Quién recibe?" required value={entrega.recibe} onChange={v => setE('recibe', v)} placeholder="Nombre de quien recibe" />
          <div className="grid grid-cols-2 gap-3">
            <CampoEntrega label="Teléfono" required value={entrega.telefono} onChange={v => setE('telefono', v)} placeholder="Celular" inputMode="tel" />
            <CampoEntrega label="Teléfono adicional" value={entrega.telefono_adicional} onChange={v => setE('telefono_adicional', v)} placeholder="Otro contacto" inputMode="tel" />
          </div>
          <div>
            <label className="text-[13px] font-bold text-gray-600 block mb-2">Horarios a tener en cuenta</label>
            <textarea value={entrega.horarios} onChange={e => setE('horarios', e.target.value)} rows={2}
              placeholder="Ej: entre semana después de las 2 pm, fines de semana en la mañana…"
              className="w-full text-[15px] border-2 rounded-xl px-4 py-3 outline-none resize-none"
              style={{ borderColor: entrega.horarios.trim() ? G : BORD, background: PAPEL }} />
            <p className="text-[12px] text-gray-400 mt-2 leading-relaxed">
              Nos ayuda a coordinar mejor. Ten en cuenta que <strong>no confirmamos una hora exacta</strong> de entrega; te avisaremos cuando el mensajero vaya en camino.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── PasoFinal ─────────────────────────────────────────────────────────────────
function PasoFinal({ mascota, items, fotos, textos, declinados, permisosArte, catalogo, interes, setInteres, esCompostaje, anticipados, setAnticipados, comentarios, setComentarios, entrega, pedirEntrega, onIrEntrega, ofertas, ofertaResp, onIrOferta, onQuiereOferta, plantaInfo, plantaSel, extrasPlanta, onIrPlanta, onGoTo }) {
  const [abierto, setAbierto] = useState(false)

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border p-6 text-center" style={{ borderColor: BORD }}>
        <div className="flex justify-center mb-3"><Ilustracion nombre="helecho" vivo tam={56} /></div>
        <h2 className="font-serif italic text-[24px] mb-1" style={{ color: HONDO }}>Revisión final para {mascota}</h2>
        <p className="text-[14px] text-gray-500 leading-relaxed">Revisa que todo esté correcto antes de enviar.</p>
      </div>

      {items.length > 0 && (
        <div className="bg-white rounded-2xl border overflow-hidden" style={{ borderColor: BORD }}>
          <div className="px-5 py-3 border-b" style={{ borderColor: BORD }}>
            <p className="text-[13px] font-bold uppercase tracking-widest" style={{ color: APAGADO }}>Recordatorios</p>
          </div>
          {items.map((it, idx) => {
            const rec      = it.recordatorios
            const maxF     = rec?.max_fotos || 0
            const nF       = (fotos[it.id] || []).filter(Boolean).length
            const declined = declinados.has(it.id)
            const listo    = declined || itemListo(it, fotos, textos)
            return (
              <div key={it.id} className="flex items-center gap-4 px-5 py-4 border-t hover:bg-gray-50 transition-colors" style={{ borderColor: BORD }}>
                <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: declined ? '#E5E7EB' : (listo ? G : '#FEF3C7') }}>
                  {declined ? <X size={15} color="#6B7280" strokeWidth={3} /> : listo ? <Check size={16} color="#fff" strokeWidth={3} /> : <span className="text-[11px] font-bold text-amber-600">!</span>}
                </div>
                <span className={`flex-1 text-[15px] leading-tight ${declined ? 'text-gray-400' : (listo ? 'text-gray-800 font-medium' : 'text-gray-600')}`}>
                  {rec?.nombre}
                  {declined ? (
                    <span className="ml-2 text-[12px] font-semibold text-gray-400">No deseado</span>
                  ) : maxF > 0 && (
                    <span className="ml-2 text-[12px] font-semibold" style={{ color: nF === maxF ? G : '#F59E0B' }}>{nF}/{maxF} foto{maxF > 1 ? 's' : ''}</span>
                  )}
                  {!declined && <ResumenArte item={it} fotos={fotos} permisosArte={permisosArte} />}
                </span>
                <button onClick={() => onGoTo(idx)} className="text-[13px] font-bold px-4 py-2 rounded-xl transition-all flex-shrink-0" style={{ background: G_LITE, color: G }}>Editar</button>
              </div>
            )
          })}
        </div>
      )}

      {/* Resumen de las ofertas: qué respondió en cada una y cuánto suma */}
      {ofertas.length > 0 && (
        <div className="bg-white rounded-2xl border overflow-hidden"
          style={{ borderColor: ofertas.some(of => ofertaResp[of.id] === true) ? G : BORD }}>
          {/* Encabezado con peso: es lo último que ve antes de enviar y la
              última ocasión de recuperar una oferta que rechazó. */}
          <div className="px-5 py-4 border-b" style={{ borderColor: BORD, background: G_LITE }}>
            <p className="text-[15px] font-bold flex items-center gap-2" style={{ color: G }}>
              <Gift size={17} />
              {ofertas.length > 1 ? 'Ofertas especiales para ti' : 'Oferta especial para ti'}
            </p>
            <p className="text-[12.5px] text-gray-500 mt-1 leading-relaxed">
              Puedes agregarlas a los recuerdos de {mascota} hasta antes de enviar.
            </p>
          </div>
          {ofertas.map((of, i) => {
            const acepta = ofertaResp[of.id]
            return (
              <div key={of.id} className={`flex items-center gap-4 px-5 py-4 ${i > 0 ? 'border-t' : ''}`}
                style={{ borderColor: BORD, background: acepta === false ? R_LITE : 'transparent' }}>
                <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
                  style={{ background: acepta === true ? G : acepta === false ? R : '#E5E7EB' }}>
                  {acepta === true
                    ? <Check size={16} color="#fff" strokeWidth={3} />
                    : <X size={15} color={acepta === false ? '#fff' : '#6B7280'} strokeWidth={3} />}
                </div>
                <span className="flex-1 text-[15px] leading-tight text-gray-800">
                  {of.recordatorio?.nombre || of.titulo}
                  <span className="block text-[12px] font-semibold mt-0.5"
                    style={{ color: acepta === true ? G : acepta === false ? R : '#9CA3AF' }}>
                    {acepta === true
                      ? `Aceptada · ${pesos(of.precio_oferta)} se suman a tu servicio`
                      : acepta === false ? `No lo deseas · ${pesos(of.precio_oferta)}` : 'Sin responder'}
                  </span>
                </span>
                {/* Rechazada: el botón no es "ver", es la puerta de vuelta. Deja la
                    oferta aceptada y lleva directo a subir lo que necesita. */}
                <button onClick={() => acepta === false ? onQuiereOferta(of) : onIrOferta(of)}
                  className="text-[13px] font-bold px-4 py-2 rounded-xl transition-all flex-shrink-0 border-2"
                  style={acepta === false
                    ? { background: G, color: '#fff', borderColor: G }
                    : { background: G_LITE, color: G, borderColor: 'transparent' }}>
                  {acepta === true ? 'Editar' : acepta === false ? 'Sí lo quiero' : 'Ver'}
                </button>
              </div>
            )
          })}
        </div>
      )}

      {plantaInfo && (
        <ResumenPlanta mascota={mascota} info={plantaInfo} elegida={plantaSel} extras={extrasPlanta} onEditar={onIrPlanta} />
      )}

      {/* Interés en un adicional → SOLO crea una solicitud para coordinación */}
      <div className="bg-white rounded-2xl border overflow-hidden" style={{ borderColor: interes.quiere ? G : BORD }}>
        <button className="w-full flex items-center justify-between px-5 py-4 text-left transition-colors hover:bg-gray-50"
          onClick={() => { const q = !abierto; setAbierto(q); setInteres(p => ({ ...p, quiere: q })) }}>
          <div>
            <p className="text-[15px] font-bold text-gray-800">Quiero información para comprar un recordatorio adicional</p>
            <p className="text-[13px] text-gray-400 mt-0.5">Opcional · te contactaremos, no genera ningún cobro</p>
          </div>
          <motion.div animate={{ rotate: abierto ? 45 : 0 }} className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: G_LITE }}>
            <Plus size={18} style={{ color: G }} />
          </motion.div>
        </button>
        <AnimatePresence>
          {abierto && (
            <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
              <div className="border-t p-5 space-y-4" style={{ borderColor: BORD }}>
                <div>
                  <label className="text-[13px] font-bold text-gray-600 block mb-2">¿Cuál te interesa? (opcional)</label>
                  <select value={interes.recordatorio_id} onChange={e => setInteres(p => ({ ...p, recordatorio_id: e.target.value }))}
                    className="w-full text-[15px] border-2 rounded-xl px-4 py-3 outline-none bg-white" style={{ borderColor: BORD }}>
                    <option value="">Selecciona un recordatorio…</option>
                    {catalogo.map(r => <option key={r.id} value={r.id}>{r.nombre}{r.precio_base > 0 ? ` — ${pesos(r.precio_base)}` : ''}</option>)}
                  </select>
                </div>
                <textarea value={interes.texto} onChange={e => setInteres(p => ({ ...p, texto: e.target.value }))} rows={3}
                  placeholder="Cuéntanos qué te gustaría (opcional)…"
                  className="w-full text-[15px] border-2 rounded-xl px-4 py-3 outline-none resize-none" style={{ borderColor: BORD, background: PAPEL }} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {esCompostaje && (
        <div className="bg-white rounded-2xl border p-5 space-y-4" style={{ borderColor: anticipados !== null ? G : BORD }}>
          <div>
            <p className="text-[16px] font-bold text-gray-800">🌱 Proceso de compostaje</p>
            <p className="text-[14px] text-gray-500 mt-1.5 leading-relaxed">El proceso dura aproximadamente <strong>2 meses</strong>.<br />¿Cuándo desea recibir los recordatorios?</p>
          </div>
          {[
            { val: true,  label: 'Quiero los recordatorios cuanto antes', sub: 'Los elaboramos mientras avanza el proceso.' },
            { val: false, label: 'Prefiero recibirlos todos al final', sub: 'Recibirás todo al término del compostaje.' },
          ].map(opt => (
            <button key={String(opt.val)} onClick={() => setAnticipados(opt.val)}
              className="w-full flex items-start gap-4 p-4 rounded-2xl border-2 text-left transition-all"
              style={{ borderColor: anticipados === opt.val ? G : BORD, background: anticipados === opt.val ? G_LITE : 'white' }}>
              <div className="w-6 h-6 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5"
                style={{ background: anticipados === opt.val ? G : 'white', borderColor: anticipados === opt.val ? G : BORD }}>
                {anticipados === opt.val && <div className="w-2.5 h-2.5 rounded-full bg-white" />}
              </div>
              <div>
                <p className="text-[15px] font-bold text-gray-800">{opt.label}</p>
                <p className="text-[13px] text-gray-500 mt-0.5">{opt.sub}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      <div className="bg-white rounded-2xl border p-5" style={{ borderColor: BORD }}>
        <label className="text-[16px] font-bold text-gray-800 block mb-1">
          💬 Indicaciones de diseño<span className="text-[13px] text-gray-400 font-normal ml-1.5">· opcional</span>
        </label>
        <p className="text-[13px] text-gray-500 mb-4 leading-relaxed">Cuéntanos indicaciones para tener en cuenta. Nuestro equipo las evaluará y aplicará lo que sea posible.</p>
        <textarea value={comentarios} onChange={e => setComentarios(e.target.value)} rows={4} placeholder="Escribe aquí tus indicaciones…"
          className="w-full text-[15px] border-2 rounded-xl px-4 py-3.5 outline-none resize-none transition-colors"
          style={{ borderColor: comentarios.trim() ? G : BORD, background: PAPEL }}
          onFocus={e => e.target.style.borderColor = G}
          onBlur={e  => e.target.style.borderColor = comentarios.trim() ? G : BORD} />
      </div>

      {/* Entrega: ya la llenó en su propio paso; aquí solo se confirma */}
      {pedirEntrega && (
        <div className="bg-white rounded-2xl border-2 p-5" style={{ borderColor: G_MID }}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[15px] font-bold" style={{ color: G }}>📦 Entrega</p>
              <p className="text-[14px] text-gray-700 mt-1.5 leading-snug break-words">
                {[entrega.direccion, entrega.barrio, entrega.localidad].filter(v => String(v || '').trim()).join(' · ')}
              </p>
              <p className="text-[13px] text-gray-500 mt-1 break-words">
                Recibe {entrega.recibe} · {entrega.telefono}
              </p>
            </div>
            <button onClick={onIrEntrega}
              className="flex-shrink-0 px-4 py-2.5 rounded-xl text-[14px] font-bold border-2"
              style={{ borderColor: G, color: G, background: 'white' }}>
              Cambiar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Confirmaciones antes de enviar ───────────────────────────────────────────
// Tres preguntas, una a la vez, en el orden que pidió David:
//   1. ¿Subiste todas las fotos?
//   2. ¿Los datos de entrega están correctos?  (solo si hay entrega física)
//   3. ¿Confirmas que NO quieres la oferta?    (una por cada oferta rechazada)
// Cada una permite devolverse a corregir en vez de seguir de largo.
function ConfirmacionesEnvio({ mascota, items, fotos, declinados, permisosArte, entrega, pedirEntrega, ofertas, ofertaResp, onCancelar, onCorregirEntrega, onQuieroOferta, onConfirmado }) {
  const aceptadas  = ofertas.filter(of => ofertaResp[of.id] === true)
  const rechazadas = ofertas.filter(of => ofertaResp[of.id] === false)
  const pasos = [{ tipo: 'fotos' }]
  if (pedirEntrega) pasos.push({ tipo: 'entrega' })
  // Última oportunidad, una por cada anuncio que declinó.
  for (const of of rechazadas) pasos.push({ tipo: 'oferta', oferta: of })

  const [idx, setIdx] = useState(0)
  const actual = pasos[idx] || pasos[0]
  const esUltimo = idx === pasos.length - 1

  function avanzar() {
    if (esUltimo) onConfirmado()
    else setIdx(i => i + 1)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5"
      style={{ background: 'rgba(15,23,42,0.45)' }}>
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 30 }}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl max-h-[88vh] overflow-y-auto">

        <div className="px-6 pt-6 pb-2 flex items-center gap-2">
          {pasos.map((p, i) => (
            <div key={`${p.tipo}-${p.oferta?.id || ''}`} className="h-1.5 flex-1 rounded-full transition-colors"
              style={{ background: i <= idx ? G : '#E5E7EB' }} />
          ))}
        </div>

        <div className="p-6 pt-4 space-y-5">
          {actual.tipo === 'fotos' && (
            <>
              <div className="text-center">
                <div className="flex justify-center mb-2"><Camera size={26} color={G} /></div>
                <h3 className="text-[20px] font-bold text-gray-900">¿Ya subiste todas las fotos?</h3>
                <p className="text-[14px] text-gray-500 mt-1.5 leading-relaxed">
                  Después de enviar no podrás agregar más desde aquí.
                </p>
              </div>
              <div className="rounded-2xl border divide-y" style={{ borderColor: BORD }}>
                {items.map(it => {
                  const declined = declinados.has(it.id)
                  const maxF = it.recordatorios?.max_fotos || 0
                  const nF   = (fotos[it.id] || []).filter(Boolean).length
                  return (
                    <div key={it.id} className="flex items-center justify-between px-4 py-3" style={{ borderColor: BORD }}>
                      <span className={`text-[14px] ${declined ? 'text-gray-400' : 'text-gray-700'}`}>
                        {it.recordatorios?.nombre}
                        {!declined && <ResumenArte item={it} fotos={fotos} permisosArte={permisosArte} />}
                      </span>
                      <span className="text-[13px] font-bold" style={{ color: declined ? '#9CA3AF' : G }}>
                        {declined ? 'No deseado' : maxF > 0 ? `${nF}/${maxF}` : 'Listo'}
                      </span>
                    </div>
                  )
                })}
                {aceptadas.map(of => (
                  <div key={of.id} className="flex items-center justify-between px-4 py-3" style={{ borderColor: BORD }}>
                    <span className="text-[14px] text-gray-700">{of.recordatorio.nombre}</span>
                    <span className="text-[13px] font-bold" style={{ color: G }}>Listo</span>
                  </div>
                ))}
                {items.length === 0 && ofertas.length === 0 && (
                  <div className="px-4 py-3 text-[13px] text-gray-400 text-center">Este servicio no requiere fotos.</div>
                )}
              </div>
            </>
          )}

          {actual.tipo === 'entrega' && (
            <>
              <div className="text-center">
                <div className="flex justify-center mb-2"><Package size={26} color={G} /></div>
                <h3 className="text-[20px] font-bold text-gray-900">¿Estos datos de entrega están bien?</h3>
                <p className="text-[14px] text-gray-500 mt-1.5 leading-relaxed">
                  Con ellos llevaremos los recuerdos de {mascota}.
                </p>
              </div>
              <div className="rounded-2xl border p-4 space-y-2" style={{ borderColor: BORD, background: PAPEL }}>
                <FilaDato label="Dirección" valor={entrega.direccion} />
                {(entrega.barrio || entrega.localidad) &&
                  <FilaDato label="Barrio / localidad" valor={[entrega.barrio, entrega.localidad].filter(Boolean).join(' · ')} />}
                <FilaDato label="Recibe" valor={entrega.recibe} />
                <FilaDato label="Teléfono" valor={[entrega.telefono, entrega.telefono_adicional].filter(Boolean).join(' · ')} />
                {entrega.horarios && <FilaDato label="Horarios" valor={entrega.horarios} />}
              </div>
              <button onClick={onCorregirEntrega}
                className="w-full py-3.5 rounded-2xl font-bold text-[14px] border-2 transition-all"
                style={{ borderColor: BORD, color: '#6B7280', background: 'white' }}>
                Corregir los datos
              </button>
            </>
          )}

          {actual.tipo === 'oferta' && (
            <>
              <div className="text-center">
                <div className="flex justify-center mb-2"><Gift size={26} color={G} /></div>
                <h3 className="text-[20px] font-bold text-gray-900">
                  ¿Seguro que no deseas agregar {actual.oferta.recordatorio?.nombre || 'este recordatorio'}?
                </h3>
                <p className="text-[14px] text-gray-500 mt-1.5 leading-relaxed">
                  Es la última oportunidad de sumarlo a los recuerdos de {mascota}. Después de
                  enviar ya no podrás agregarlo desde aquí.
                </p>
              </div>
              <div className="rounded-2xl border-2 overflow-hidden" style={{ borderColor: BORD }}>
                {actual.oferta.imagen_url && (
                  <img src={actual.oferta.imagen_url} alt="" className="w-full object-cover" style={{ aspectRatio: '16/9' }} />
                )}
                <div className="p-4">
                  <p className="text-[15px] font-bold text-gray-900">{actual.oferta.titulo}</p>
                  <p className="text-[17px] font-bold mt-1" style={{ color: G }}>{pesos(actual.oferta.precio_oferta)}</p>
                </div>
              </div>
              {/* Cambiar de opinión es la acción destacada; seguir sin él es el
                  botón secundario de abajo ("No, gracias" / "Sí, enviar ahora"). */}
              <motion.button onClick={() => onQuieroOferta(actual.oferta)} whileTap={{ scale: 0.98 }}
                className="w-full py-4 rounded-2xl font-bold text-[16px] text-white transition-all flex items-center justify-center gap-2"
                style={{ background: G }}>
                <Check size={18} strokeWidth={3} /> Sí lo quiero
              </motion.button>
            </>
          )}

          <div className="space-y-2 pt-1">
            {/* En el paso de una oferta rechazada el protagonismo lo tiene
                "Sí lo quiero": seguir sin ella es la opción discreta. */}
            <button onClick={avanzar}
              className="w-full py-4 rounded-2xl font-bold text-[16px] transition-all border-2"
              style={actual.tipo === 'oferta'
                ? { borderColor: BORD, color: '#6B7280', background: 'white' }
                : { borderColor: G, background: G, color: '#fff' }}>
              {actual.tipo === 'oferta'
                ? (esUltimo ? 'No, gracias · enviar ahora' : 'No, gracias · continuar')
                : esUltimo ? 'Sí, enviar ahora' : 'Sí, confirmo'}
            </button>
            <button onClick={onCancelar}
              className="w-full py-3 rounded-2xl font-semibold text-[14px] text-gray-500">
              Volver a revisar
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  )
}

function FilaDato({ label, valor }) {
  return (
    <div className="flex gap-3">
      <span className="text-[12px] font-bold text-gray-400 uppercase tracking-wide w-28 flex-shrink-0 pt-0.5">{label}</span>
      <span className="text-[14px] text-gray-800 flex-1 break-words">{valor || '—'}</span>
    </div>
  )
}

// ── Pantalla de entrada ───────────────────────────────────────────────────────
function EntradaScreen({ cInput, setCInput, onBuscar }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-5 py-12" style={{ background: BG }}>
      <div className="w-full max-w-sm">
        <div className="text-center mb-10">
          <div className="flex justify-center mb-4"><Ilustracion nombre="helecho" vivo tam={84} /></div>
          <h1 className="font-serif italic text-[30px] leading-tight" style={{ color: HONDO }}>Camino al Cielo</h1>
          <p className="text-[15px] mt-2" style={{ color: APAGADO }}>Portal para compartir fotos</p>
        </div>
        <div className="bg-white rounded-3xl p-7 shadow-sm border" style={{ borderColor: BORD }}>
          <p className="text-[15px] text-gray-600 mb-6 text-center leading-relaxed">Ingresa el código que te enviamos por WhatsApp para comenzar.</p>
          <label className="text-[13px] font-bold text-gray-500 block mb-2">Código de servicio</label>
          <input type="text" value={cInput} onChange={e => setCInput(e.target.value.toUpperCase())}
            onKeyDown={e => e.key === 'Enter' && onBuscar()} placeholder="Ej: ABC12345"
            className="w-full border-2 rounded-2xl px-4 py-4 text-[24px] font-bold text-center tracking-[0.12em] outline-none mb-5 transition-colors"
            style={{ borderColor: cInput.trim() ? G : BORD, background: '#FFFFFF', color: TINTA }}
            onFocus={e => e.target.style.borderColor = G}
            onBlur={e  => e.target.style.borderColor = cInput.trim() ? G : BORD}
            autoFocus autoCapitalize="characters" />
          <button onClick={onBuscar} disabled={!cInput.trim()}
            className="w-full py-5 rounded-2xl font-bold text-white text-[17px] transition-opacity disabled:opacity-35" style={{ background: G }}>
            Continuar →
          </button>
        </div>
        <p className="text-center text-[13px] text-gray-400 mt-6 leading-relaxed">
          ¿No tienes el código? <a href="https://wa.me/573159891247" className="font-bold underline underline-offset-2" style={{ color: G }}>Escríbenos por WhatsApp</a>
        </p>
      </div>
    </div>
  )
}

function PantallaEnviado({ mascota, plazo, ausencia }) {
  return (
    <Centrado>
      <motion.div initial={{ scale: 0.88, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1], delay: 0.1 }} className="mb-6">
        <Ilustracion nombre="helecho" vivo tam={112} />
      </motion.div>
      <h1 className="font-serif italic text-[28px] mb-3" style={{ color: HONDO }}>Gracias</h1>
      <p className="text-[15px] leading-relaxed max-w-xs text-center" style={{ color: APAGADO }}>
        Recibimos las fotos de <strong style={{ color: TINTA }}>{mascota}</strong>.<br /><br />Nuestro equipo comenzará a trabajar con mucho cariño.
      </p>
      {plazo && (
        <p className="text-[14px] leading-relaxed max-w-xs text-center mt-5 px-4 py-3 rounded-2xl"
          style={{ color: TINTA, background: '#F4F8F2' }}>
          El tiempo aproximado de elaboración y entrega de los recordatorios es de <strong>{plazo} días hábiles</strong> (lunes a viernes, sin festivos), desde hoy que recibimos todo.
        </p>
      )}
      <AvisoAusencia aviso={ausencia} className="max-w-xs mt-4" />
      <p className="text-[13px] text-gray-400 mt-6">Puede cerrar esta ventana.</p>
    </Centrado>
  )
}

function PantallaInfo({ ok = false, titulo, texto, cta }) {
  return (
    <Centrado>
      <div className="mb-5"><Ilustracion nombre="rama" vivo={ok} tam={76} /></div>
      <h1 className="font-serif italic text-[24px] mb-3" style={{ color: HONDO }}>{titulo}</h1>
      <p className="text-[15px] text-gray-500 max-w-xs text-center leading-relaxed">{texto}</p>
      {cta && <button onClick={cta.fn} className="mt-6 px-8 py-4 rounded-2xl font-bold text-white text-[16px]" style={{ background: G }}>{cta.label}</button>}
    </Centrado>
  )
}

// Localidad como lista, no como texto libre: escrita a mano llegaba mal (con
// faltas, con el barrio en su lugar, o inventada) y la entrega se planifica con
// ese dato. Se usa un <select> NATIVO a propósito, no el combobox del admin: en
// el portal el que responde es el cliente desde el celular, y el selector del
// sistema operativo es más grande, más rápido y no pelea con el scroll del
// formulario. La lista viene del módulo compartido — una sola fuente.
//
// FUERA_BOGOTA es la válvula de escape: las localidades son de Bogotá, y sin
// una salida explícita alguien de Soacha o Chía elegiría cualquiera con tal de
// llenar el campo, que es peor que dejarlo vacío.
const FUERA_BOGOTA = 'Fuera de Bogotá'

function CampoLocalidad({ value, onChange }) {
  const lleno = !!String(value || '').trim()
  return (
    <div>
      <label className="text-[13px] font-bold text-gray-600 block mb-2">Localidad</label>
      {/* Se deja la flecha NATIVA del navegador: es la señal de que esto se
          despliega. Sin ella el campo se ve igual que "Barrio" y el cliente
          intenta escribir encima. */}
      <select value={value || ''} onChange={e => onChange(e.target.value)}
        className="w-full text-[15px] border-2 rounded-xl px-4 py-3 outline-none transition-colors"
        style={{
          borderColor: lleno ? G : BORD, background: PAPEL,
          color: lleno ? '#111827' : '#9CA3AF',
        }}
        onFocus={e => e.target.style.borderColor = G}
        onBlur={e  => e.target.style.borderColor = lleno ? G : BORD}>
        <option value="">Selecciona tu localidad…</option>
        {LOCALIDADES_BOGOTA.map(l => <option key={l} value={l}>{l}</option>)}
        <option value={FUERA_BOGOTA}>{FUERA_BOGOTA}</option>
      </select>
    </div>
  )
}

function CampoEntrega({ label, value, onChange, placeholder, inputMode, required }) {
  return (
    <div>
      <label className="text-[13px] font-bold text-gray-600 block mb-2">
        {label}{required && <span className="text-red-500 ml-0.5">*</span>}
      </label>
      <input type="text" inputMode={inputMode} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full text-[15px] border-2 rounded-xl px-4 py-3 outline-none transition-colors"
        style={{ borderColor: value.trim() ? G : BORD, background: PAPEL }}
        onFocus={e => e.target.style.borderColor = G}
        onBlur={e  => e.target.style.borderColor = value.trim() ? G : BORD} />
    </div>
  )
}

function Centrado({ children }) {
  return <div className="min-h-screen flex flex-col items-center justify-center px-6 text-center gap-2" style={{ background: BG }}>{children}</div>
}
