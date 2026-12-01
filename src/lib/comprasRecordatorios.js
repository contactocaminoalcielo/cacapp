// Compras de recordatorios sin servicio — cliente del frontend.
//
// REPARTO (mismo criterio que lib/inventarioApi.js):
//   · Catálogos (recordatorios, especies, personal) y la búsqueda de clientes
//     y mascotas → PostgREST directo: son tablas viejas y es lectura.
//   · TODO lo que escribe la compra → orbit-backend, en transacción y con rol:
//     crearla, abonar, mover una línea, anular. Ver migración 168 y
//     orbit-backend/src/compras-recordatorios.js.
//
// Los archivos (comprobante del pago, foto de la mascota para la cédula) se
// suben al bucket `evidencias` bajo `compras-recordatorios/<compraId>/…` y en
// la base se guarda la RUTA, nunca una URL: las URL públicas viejas apuntaban al
// Supabase Cloud muerto (ver memoria feedback_comprobantes_dos_fuentes).
import { db } from '@/lib/supabase'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'

export const METODOS_PAGO = ['EFECTIVO', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'OTRO']

export const ESTADOS_ITEM = [
  { valor: 'PENDIENTE',  label: 'Pendiente',  bg: '#F3F4F6', text: '#4B5563', border: '#E5E7EB' },
  { valor: 'EN_PROCESO', label: 'En proceso', bg: '#EDE9FE', text: '#5B21B6', border: '#DDD6FE' },
  { valor: 'LISTO',      label: 'Listo',      bg: '#D1FAE5', text: '#065F46', border: '#A7F3D0' },
  { valor: 'ENTREGADO',  label: 'Entregado',  bg: '#DBEAFE', text: '#1E40AF', border: '#BFDBFE' },
]
export const ESTADO_ITEM_META = Object.fromEntries(ESTADOS_ITEM.map(e => [e.valor, e]))

export const ESTADO_COMPRA = {
  PENDIENTE:     { label: 'Pendiente',     variant: 'gray'   },
  EN_PRODUCCION: { label: 'En producción', variant: 'purple' },
  LISTA:         { label: 'Lista',         variant: 'green'  },
  ENTREGADA:     { label: 'Entregada',     variant: 'blue'   },
  ANULADA:       { label: 'Anulada',       variant: 'red'    },
}

export const ESTADO_PAGO = {
  PENDIENTE: { label: 'Sin pagar', variant: 'red'   },
  PARCIAL:   { label: 'Abonado',   variant: 'amber' },
  COMPLETO:  { label: 'Pagado',    variant: 'green' },
}

// ── Backend ─────────────────────────────────────────────────────────────────

export function listarCompras({ q, estado, estadoPago, desde, hasta } = {}) {
  const p = new URLSearchParams()
  if (q)          p.set('q', q)
  if (estado)     p.set('estado', estado)
  if (estadoPago) p.set('estado_pago', estadoPago)
  if (desde)      p.set('desde', desde)
  if (hasta)      p.set('hasta', hasta)
  const qs = p.toString()
  return orbitApi(`/compras-recordatorios${qs ? `?${qs}` : ''}`)
}

export const detalleCompra = id => orbitApi(`/compras-recordatorios/${id}`)

/** El `id` lo genera el navegador (uuid) para que el reintento no duplique. */
export const crearCompra = body =>
  orbitApi('/compras-recordatorios', { method: 'POST', body })

export const registrarPago = (id, pago) =>
  orbitApi(`/compras-recordatorios/${id}/pagos`, { method: 'POST', body: pago })

export const actualizarItem = (id, itemId, patch) =>
  orbitApi(`/compras-recordatorios/${id}/items/${itemId}`, { method: 'POST', body: patch })

export const anularCompra = (id, motivo) =>
  orbitApi(`/compras-recordatorios/${id}/anular`, { method: 'POST', body: { motivo } })

/**
 * Entrega con mensajero (migr. 204). `destino`: 'POOL' (la toma el primer
 * mensajero), 'MENSAJERO' (asignada a `mensajero_id`) o 'RETIRAR' (sale de la ruta).
 */
export const programarEntrega = (id, body) =>
  orbitApi(`/compras-recordatorios/${id}/entrega`, { method: 'POST', body })

/** El mensajero cierra la entrega: foto, firma/nombre y el cobro, en una transacción. */
export const completarEntregaCompra = (entregaId, body) =>
  orbitApi(`/compras-recordatorios/entregas/${entregaId}/completar`, { method: 'POST', body })

export const ESTADO_ENTREGA = {
  PENDIENTE:    { label: 'Sin programar',          variant: 'gray'   },
  DISPONIBLE:   { label: 'Publicada a mensajeros', variant: 'amber'  },
  ASIGNADA:     { label: 'Asignada',               variant: 'purple' },
  EN_CAMINO:    { label: 'En camino',              variant: 'blue'   },
  ENTREGADA:    { label: 'Entregada',              variant: 'green'  },
  FALLIDA:      { label: 'Cancelada',              variant: 'red'    },
  REPROGRAMADA: { label: 'Reprogramada',           variant: 'amber'  },
}

/** ¿Esta línea es la cédula de mascota? Se decide por el nombre del catálogo. */
export const esCedula = nombre => /c[eé]dula/i.test(String(nombre || ''))

/**
 * ¿La compra la armó el propio cliente en un portal? Hay dos: el catálogo
 * público (migr. 200, clientes SIN servicio funerario) y la oferta posterior al
 * servicio (migr. 210, familias que YA tomaron un servicio). Las dos traen lo
 * mismo que una compra interna no trae: los datos de entrega y lo que el
 * cliente DECLARÓ del pago (`pago_cliente`), que hay que verificar.
 *
 * 🪤 Preguntar solo por 'CATALOGO_WEB' deja a las de la oferta sin dirección de
 * entrega ni comprobante a la vista: usar siempre esta función.
 */
export const esPedidoDelCliente = origen =>
  origen === 'CATALOGO_WEB' || origen === 'OFERTA_POSTERIOR' || esPedidoDeCedulas(origen)

/**
 * ¿Vino del formulario de cédulas (migr. 229)? 'CEDULA_WEB' lo llenó la familia;
 * 'CEDULA_ALIADO' lo llenó una veterinaria con su enlace (precio de aliado, se
 * entrega en el establecimiento y NO trae pago declarado: se le cobra a ella).
 */
export function esPedidoDeCedulas(origen) { return origen === 'CEDULA_WEB' || origen === 'CEDULA_ALIADO' }

/** Lo que quedó dicho del pago al hacer el pedido, en pocas palabras. */
export function textoPagoDeclarado(modo) {
  if (modo === 'COMPROBANTE') return 'comprobante por revisar'
  if (modo === 'ALIADO') return 'se cobra a la veterinaria'
  return 'paga después'
}

/** Cómo se rotula una compra según de dónde vino. `conCedula` = alguna línea es una cédula. */
export function rotuloOrigen(origen, conCedula = false) {
  if (origen === 'OFERTA_POSTERIOR') {
    const que = conCedula ? 'CÉDULA' : 'RECORDATORIO'
    return {
      corto: '🎁 Oferta posterior',
      largo: `🎁 COMPRA ADICIONAL – ${que} · oferta posterior al servicio`,
      quien: 'La hizo la familia desde la oferta posterior',
      evento: 'Compra adicional (oferta posterior)',
      ayuda: 'La hizo la familia desde el portal de la oferta posterior al servicio',
      produccion: `COMPRA ADICIONAL – ${que}`,
    }
  }
  if (origen === 'CEDULA_WEB') {
    return {
      corto: '🪪 Formulario de cédulas',
      largo: '🪪 PEDIDO DE CÉDULA · formulario de cédulas',
      quien: 'La pidió la familia en el formulario de cédulas',
      evento: 'Pedido del formulario de cédulas',
      ayuda: 'La familia llenó el formulario de cédulas y confirmó cómo quedaban los datos',
      produccion: 'CÉDULA · pedido del formulario',
    }
  }
  if (origen === 'CEDULA_ALIADO') {
    return {
      corto: '🪪 Cédula de veterinaria',
      largo: '🪪 PEDIDO DE CÉDULA · veterinaria aliada',
      quien: 'La pidió la veterinaria en el formulario de cédulas',
      evento: 'Pedido de cédula de una veterinaria',
      ayuda: 'La veterinaria llenó el formulario de cédulas con su enlace de aliado',
      produccion: 'CÉDULA · pedido de veterinaria (se entrega en el establecimiento)',
    }
  }
  if (origen === 'CATALOGO_WEB') {
    return {
      corto: '🛒 Catálogo web',
      largo: '🛒 Compra de recordatorio – Cliente sin servicio funerario · catálogo web',
      quien: 'La hizo el cliente desde el catálogo web',
      evento: 'Pedido del catálogo web',
      ayuda: 'La hizo el cliente desde el catálogo público',
      produccion: 'cliente sin servicio funerario · pedido del catálogo web',
    }
  }
  return null
}

/**
 * Descarga el PDF de la cédula (orbit-backend, plantilla cedula-mascota.js).
 * El backend no puede leer el bucket privado: se le manda la URL FIRMADA de la
 * foto, que él baja e incrusta. Sin foto, la cédula sale con el recuadro vacío.
 */
export async function descargarCedula(compraId, itemId, fotoPath) {
  const foto = fotoPath ? await urlFirmada(fotoPath, 300) : null
  const firmadas = await firmarFotosCedula(compraId, itemId)
  const blob = await orbitApiBlob('/pdf/cedula-mascota', { method: 'POST', body: { compra_id: compraId, item_id: itemId, foto, firmadas } })
  bajarBlob(blob, `Cedula_${compraId.slice(0, 6)}.pdf`)
}

/**
 * Las fotos que coordinación cargó desde Ajustar (migr. 230) viven en el bucket
 * privado: se firman TODAS aquí y viajan como { ruta: URL firmada }. Si esa
 * consulta falla (backend viejo), el PDF sale como antes.
 */
async function firmarFotosCedula(compraId, itemId, firmadas = {}) {
  try {
    const d = await orbitApi(`/cedulas/${compraId}/items/${itemId}`)
    const rutas = Object.values(d.fotos || {}).flatMap(f => [f?.original, f?.recorte]).filter(p => p && !/^https?:\/\//i.test(p))
    await Promise.all(rutas.map(async p => { const u = await urlFirmada(p, 600); if (u) firmadas[p] = u }))
  } catch { /* sin fotos privadas */ }
  return firmadas
}

function bajarBlob(blob, nombre) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = nombre
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

/**
 * Varias cédulas en un solo PDF, con las hojas llenas (2 grandes o 4 minis por
 * hoja). El backend pasa a En proceso las que estaban Pendiente. `items`:
 * [{ compra_id, item_id }] en el orden en que se quieren en la hoja.
 * Si a alguna le falta algo, lanza con el mensaje que dice cuál.
 */
export async function descargarTandaCedulas(items) {
  const firmadas = {}
  for (let i = 0; i < items.length; i += 4) {
    await Promise.all(items.slice(i, i + 4).map(it => firmarFotosCedula(it.compra_id, it.item_id, firmadas)))
  }
  const blob = await orbitApiBlob('/cedulas/tanda', { method: 'POST', body: { items, firmadas } })
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
  bajarBlob(blob, `Cedulas_tanda_${hoy}_${items.length}.pdf`)
}

/** Certificado de entrega de la compra (CR-n), con el mismo diseño del servicio. */
export async function descargarCertificadoCompra(compraId, numero) {
  const blob = await orbitApiBlob(`/compras-recordatorios/${compraId}/certificado-entrega`)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = `Certificado_Entrega_CR-${numero || compraId.slice(0, 6)}.pdf`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// ── Catálogos y búsqueda (PostgREST) ────────────────────────────────────────

export async function cargarCatalogos() {
  const [{ data: recordatorios, error: e1 }, { data: especies }, { data: personal }] = await Promise.all([
    db.from('recordatorios')
      .select('id, nombre, categoria, precio_base, precio_publico, requiere_imagen, solo_nombre, max_fotos, campos_texto, activo')
      .eq('activo', true).order('nombre'),
    db.from('especies').select('id, nombre').order('nombre'),
    db.from('personal').select('id, nombre, apellido').eq('activo', true).order('nombre'),
  ])
  if (e1) throw e1
  return { recordatorios: recordatorios || [], especies: especies || [], personal: personal || [] }
}

export async function buscarClientes(q) {
  const { data, error } = await db.from('clientes')
    .select('id_cliente, nombre, apellido, cedula_nit, whatsapp, telefono, email, ciudad, mascotas(id_mascota)')
    .or(`nombre.ilike.%${q}%,apellido.ilike.%${q}%,cedula_nit.ilike.%${q}%,whatsapp.ilike.%${q}%`)
    .limit(10)
  if (error) throw error
  return data || []
}

export async function mascotasDeCliente(idCliente) {
  const { data, error } = await db.from('mascotas')
    .select('id_mascota, nombre, raza, sexo, tamano, peso_kg, fallecida, especie_id, especies(nombre)')
    .eq('cliente_id', idCliente)
    .order('nombre')
  if (error) throw error
  return data || []
}

// ── Archivos ────────────────────────────────────────────────────────────────

const MAX_MB = 8

/**
 * Sube un archivo al bucket `evidencias` y devuelve su RUTA.
 * `carpeta`: 'comprobantes' (pagos) o 'fotos' (imágenes de la mascota para el ítem).
 */
export async function subirArchivoCompra(compraId, file, carpeta = 'comprobantes') {
  const tipo = (file.type || '').toLowerCase()
  const esImagen = tipo.startsWith('image/')
  if (carpeta === 'fotos' && !esImagen) throw new Error('La foto debe ser una imagen.')
  if (!(esImagen || tipo === 'application/pdf')) throw new Error('El archivo debe ser una imagen o un PDF.')
  if (file.size > MAX_MB * 1024 * 1024) throw new Error(`El archivo supera ${MAX_MB} MB.`)
  const ext  = tipo === 'application/pdf' ? 'pdf' : (tipo.split('/')[1] || 'jpg')
  const path = `compras-recordatorios/${compraId}/${carpeta}/${crypto.randomUUID()}.${ext}`
  const { error } = await db.storage.from('evidencias')
    .upload(path, file, { upsert: false, contentType: file.type || undefined })
  if (error) throw new Error('No se pudo subir el archivo: ' + error.message)
  return path
}

export async function urlFirmada(path, segundos = 600) {
  if (!path) return null
  // Las compras del catálogo web (migr. 200) guardan la URL pública completa de
  // fotos-clientes: esa ya se abre sola, no es una ruta de `evidencias`.
  if (/^https?:\/\//i.test(path)) return path
  const { data } = await db.storage.from('evidencias').createSignedUrl(path, segundos)
  return data?.signedUrl || null
}
