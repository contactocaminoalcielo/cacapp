// Orbit Studio — el taller donde los agentes de IA diseñan los recordatorios
// con foto para que producción solo imprima y arme.
//
// Aquí vive lo que NO es pantalla: quiénes son los agentes, qué se puede
// ajustar de cada diseño, y de dónde se lee/guarda. Las vistas están en
// src/pages/studio/.
//
// Las piezas automáticas leen los ajustes de Studio guardados en el servidor.
import {
  Images, Palette, LayoutTemplate, Feather, ShieldCheck, Printer,
} from 'lucide-react'
import { db } from '@/lib/supabase'
import { orbitApi, orbitApiBlob } from '@/lib/orbitApi'
import { FECHA_CORTE } from '@/lib/constants'
import { PATRON_PIN } from '../../orbit-backend/src/impresos/tipo-pin.js'

// ─── El equipo ───────────────────────────────────────────────────────────────
// El orden ES la línea de producción: cada agente recibe lo que dejó el anterior.
// `dial` es el único ajuste "fino" de cada uno; se nombra distinto por agente
// porque "creatividad" no significa nada para quien revisa sangrados.
export const AGENTES = [
  {
    clave: 'curador', nombre: 'Curador', rol: 'Analiza las fotos', icono: Images,
    color: '#0EA5E9', suave: '#E0F2FE',
    descripcion: 'Identifica el rostro, la zona que debe conservarse y la nitidez de cada foto. El álbum conserva las 29 seleccionadas.',
    dial: { etiqueta: 'Exigencia', bajo: 'Usa casi todas', alto: 'Solo las mejores', inicial: 60 },
  },
  {
    clave: 'director', nombre: 'Director de arte', rol: 'Define el estilo', icono: Palette,
    color: '#8B5CF6', suave: '#EDE9FE',
    descripcion: 'Aplica la plantilla de cada pieza. En las postales combina el fondo elegido con el reverso de Camino al Cielo.',
    dial: { etiqueta: 'Libertad creativa', bajo: 'Fiel a la plantilla', alto: 'Propone variantes', inicial: 40 },
  },
  {
    clave: 'maquetador', nombre: 'Maquetador', rol: 'Arma las páginas', icono: LayoutTemplate,
    color: '#1A5CD8', suave: '#DBEAFE',
    descripcion: 'Encuadra cada foto según su marco. Protege el rostro y las orejas, incluso en las curvas de la huella y del corazón.',
    dial: { etiqueta: 'Variedad', bajo: 'Páginas parejas', alto: 'Cada página distinta', inicial: 50 },
  },
  {
    clave: 'redactor', nombre: 'Redactor', rol: 'Escribe los textos', icono: Feather,
    color: '#D97706', suave: '#FEF3C7',
    descripcion: 'Usa el nombre de la ficha y los textos de cada diseño. Las postales y los afiches llevan frases fijas.',
    dial: { etiqueta: 'Extensión', bajo: 'Pocas palabras', alto: 'Textos largos', inicial: 30 },
  },
  {
    clave: 'revisor', nombre: 'Control de calidad', rol: 'Revisa todo', icono: ShieldCheck,
    color: '#059669', suave: '#D1FAE5',
    descripcion: 'Comprueba la resolución de cada foto y señala problemas de luz o nitidez para que puedas revisarlos.',
    dial: { etiqueta: 'Rigor', bajo: 'Deja pasar detalles', alto: 'Devuelve todo', inicial: 70 },
  },
  {
    clave: 'preprensa', nombre: 'Preprensa', rol: 'Deja el archivo listo', icono: Printer,
    color: '#475569', suave: '#E2E8F0',
    descripcion: 'Prepara el PDF de impresión con las medidas de cada plantilla y organiza las copias en el papel.',
    dial: null,
  },
]

export const NIVELES = [
  { clave: 'rapido',      nombre: 'Rápido',      nota: 'Menor costo' },
  { clave: 'equilibrado', nombre: 'Equilibrado', nota: 'Recomendado' },
  { clave: 'maximo',      nombre: 'Máximo',      nota: 'Mejor criterio' },
]

// ─── Las piezas ──────────────────────────────────────────────────────────────
// Se cruzan con el catálogo real (`recordatorios`) por nombre: de ahí salen
// cuántas fotos pide cada una y cuántas hay por hacer. `patron` cubre el nombre
// interno Y el que ve la familia (migr. 212: Portarretrato → «Cristal con…»).
export const PIEZAS = [
  { clave: 'photobook',     nombre: 'Photobook',     lema: 'Tres diseños oficiales',           patron: /photo\s*book|fotolibro|foto aventura|álbum|album/i, etapa: 'disponible' },
  { clave: 'altar',         nombre: 'Altar de vida', lema: 'Retrato para imprimir',     patron: /\baltar\b/i,             etapa: 'disponible' },
  { clave: 'memopet',       nombre: 'Memopet',       lema: 'Corazón con guía de corte', patron: /\bmemo\s*pets?\b/i,       etapa: 'disponible' },
  { clave: 'pin',           nombre: 'Pin Esperanza', lema: 'Foto elegida y nombre',     patron: PATRON_PIN,              etapa: 'disponible' },
  { clave: 'postales',      nombre: 'Postales',      lema: 'Pareja con reverso común',  patron: /(?:^|[^\p{L}\p{N}_])postal(?:es)?(?![\p{L}\p{N}_])/iu, etapa: 'disponible' },
  { clave: 'afiche',        nombre: 'Afiche',        lema: 'Huella y corazón',          patron: /(?:^|[^\p{L}\p{N}_])afiches?(?![\p{L}\p{N}_])/iu, etapa: 'disponible' },
  { clave: 'portarretrato', nombre: 'Cristal',       lema: 'Retrato y dedicatoria', patron: /^\s*(?:porta ?rr?etratos?|cristal)\b/i, etapa: 'arte' },
  { clave: 'cojin',         nombre: 'Cojín',         lema: 'Retrato y nombre', patron: /^\s*coj[ií]n(?:es)?\b/i, etapa: 'arte' },
]

// Lo digital (memorial, video, short) ya tiene su casa en Digitales: aquí no.
const ES_DIGITAL = /memorial|short|video|youtube/i

// ─── Diseño del photobook ────────────────────────────────────────────────────
// Ajustes para el simulador. Las plantillas de impresión tienen medidas fijas.
export const FORMATOS = [
  { clave: 'cuadrado_20',   nombre: 'Cuadrado 20 × 20',   ancho: 200, alto: 200 },
  { clave: 'cuadrado_15',   nombre: 'Cuadrado 15 × 15',   ancho: 150, alto: 150 },
  { clave: 'horizontal_a4', nombre: 'Horizontal 29,7 × 21', ancho: 297, alto: 210 },
  { clave: 'vertical_a5',   nombre: 'Vertical 14,8 × 21', ancho: 148, alto: 210 },
]

export const ESTILOS = [
  { clave: 'aventura', nombre: 'Aventura', nota: 'Fotos sueltas, cintas y movimiento' },
  { clave: 'sereno',   nombre: 'Sereno',   nota: 'Limpio, mucho aire, fotos grandes' },
  { clave: 'album',    nombre: 'Álbum',    nota: 'Clásico, con esquineros y marcos' },
  { clave: 'jardin',   nombre: 'Jardín',   nota: 'Arcos y hojas, tonos naturales' },
]

export const PALETAS = [
  { clave: 'cielo',     nombre: 'Cielo',     papel: '#F6F9FF', tinta: '#0B1D4F', acento: '#1A5CD8', detalle: '#F5C842', foto: ['#BFD4F7', '#7FA6EA'] },
  { clave: 'atardecer', nombre: 'Atardecer', papel: '#FFF7F0', tinta: '#5B2A1A', acento: '#E2703A', detalle: '#F2B872', foto: ['#F9D2B8', '#EE9F78'] },
  { clave: 'bosque',    nombre: 'Bosque',    papel: '#F5F8F1', tinta: '#22371F', acento: '#4C7A46', detalle: '#C9A76B', foto: ['#CFE0C4', '#8DB383'] },
  { clave: 'lavanda',   nombre: 'Lavanda',   papel: '#F8F5FF', tinta: '#35215F', acento: '#7C4DDB', detalle: '#F0A6CA', foto: ['#DACDF8', '#AB8EEB'] },
  { clave: 'arena',     nombre: 'Arena',     papel: '#FBF8F2', tinta: '#3A322A', acento: '#9A7B56', detalle: '#D9C3A0', foto: ['#E8DCC8', '#C9B595'] },
]

export const TIPOGRAFIAS = [
  { clave: 'clasica',   nombre: 'Clásica',   titulo: "'Playfair Display', serif", cursiva: false, peso: 600, muestra: 'Aa' },
  { clave: 'editorial', nombre: 'Editorial', titulo: "'Playfair Display', serif", cursiva: true,  peso: 400, muestra: 'Aa' },
  { clave: 'moderna',   nombre: 'Moderna',   titulo: "'Nunito', sans-serif",       cursiva: false, peso: 800, muestra: 'Aa' },
]

export const DISENO_INICIAL = {
  altar: { estilo: 'azahar' },
  photobook: {
    formato: 'cuadrado_20',
    paginas: 24,
    estilo: 'aventura',
    paleta: 'cielo',
    tipografia: 'clasica',
    subtitulo: 'Mi foto aventura',
    con_fechas: true,
    con_dedicatoria: true,
    con_huellas: true,
    sangrado_mm: 3,
    margen_mm: 10,
    dpi: 300,
  },
}

export const GENERAL_INICIAL = {
  // Mientras esto esté en prueba, nada se imprime sin que alguien lo apruebe.
  aprobacion_humana: true,
  // Encolar los diseños elegibles cuando la familia termina de subir las fotos.
  autopiloto: true,
}

export function agentesIniciales() {
  // Los impresos utilizan los seis controles y el photobook comparte el Curador.
  return Object.fromEntries(AGENTES.map(a => [a.clave, {
    activo: true,
    nivel: 'equilibrado',
    dial: a.dial?.inicial ?? null,
    instrucciones: '',
  }]))
}

export function configInicial() {
  return {
    agentes: { general: { ...GENERAL_INICIAL }, equipo: agentesIniciales() },
    disenos: structuredClone(DISENO_INICIAL),
  }
}

// Lo guardado manda, pero lo que no exista todavía (un agente o un ajuste que
// se agregó después) entra con su valor por defecto: así un campo nuevo no
// necesita migración ni deja la pantalla con `undefined`.
function fusionar(base, guardado) {
  const inicial = configInicial()
  const g = guardado || {}
  const equipo = { ...inicial.agentes.equipo }
  for (const k of Object.keys(equipo)) equipo[k] = { ...equipo[k], ...(g.agentes?.equipo?.[k] || {}) }
  return {
    agentes: {
      general: { ...inicial.agentes.general, ...(g.agentes?.general || {}) },
      equipo,
    },
    disenos: {
      ...base.disenos,
      altar: { ...inicial.disenos.altar, ...(g.disenos?.altar || {}) },
      photobook: { ...inicial.disenos.photobook, ...(g.disenos?.photobook || {}) },
    },
  }
}

// ─── Leer y guardar ──────────────────────────────────────────────────────────
const LOCAL = 'orbit-studio:'
const CLAVES = ['agentes', 'disenos']

// PGRST205 = PostgREST no conoce la tabla; 42P01 = Postgres tampoco. Es el
// único caso en que se cae al navegador: la migr. 256 aún no se ha aplicado.
const faltaTabla = e => e?.code === 'PGRST205' || e?.code === '42P01' || /studio_(config|trabajos)/.test(e?.message || '') && /find|exist/i.test(e?.message || '')

function leerLocal() {
  const out = {}
  for (const k of CLAVES) {
    try { const v = JSON.parse(localStorage.getItem(LOCAL + k) || 'null'); if (v) out[k] = v } catch { /* borrador dañado: se ignora */ }
  }
  return out
}

/**
 * @returns {{config, origen: 'servidor'|'equipo', actualizado: string|null}}
 *   `origen: 'equipo'` = se está guardando en este navegador porque la tabla
 *   no existe todavía. La pantalla lo avisa: no es lo mismo que guardado.
 */
export async function leerConfig() {
  const { data, error } = await db.from('studio_config').select('clave, valor, updated_at')
  if (error) {
    if (!faltaTabla(error)) throw error
    return { config: fusionar(configInicial(), leerLocal()), origen: 'equipo', actualizado: null }
  }
  const guardado = Object.fromEntries((data || []).map(f => [f.clave, f.valor]))
  const actualizado = (data || []).map(f => f.updated_at).sort().pop() || null
  return { config: fusionar(configInicial(), guardado), origen: 'servidor', actualizado,
    pruebaId: guardado.photobook_prueba?.sr_id || null }
}

export async function guardarConfig(clave, valor, personalId = null) {
  if (!CLAVES.includes(clave)) throw new Error('Clave de configuración desconocida')
  const { error } = await db.from('studio_config').upsert(
    { clave, valor, updated_at: new Date().toISOString(), updated_by: personalId },
    { onConflict: 'clave' },
  )
  if (!error) return { origen: 'servidor' }
  if (!faltaTabla(error)) throw error
  localStorage.setItem(LOCAL + clave, JSON.stringify(valor))
  return { origen: 'equipo' }
}

// ─── Catálogo y cola (datos reales, solo lectura) ────────────────────────────
export async function cargarCatalogo() {
  const { data, error } = await db.from('recordatorios').select('*').eq('activo', true).order('nombre')
  if (error) throw error
  return data || []
}

/** Lo que está por diseñar: recordatorios con foto, pendientes o en proceso. */
export async function cargarCola({ soloConsulta = false } = {}) {
  // Mismas piezas, fechas y contadores. Solo quien edita necesita los enlaces
  // originales para seleccionar fotos. Los demás abren la prueba por la API.
  const fotos = soloConsulta ? 'cantidad_fotos:studio_cantidad_fotos' : 'imagen_cliente_url, imagenes_cliente_urls'
  const { data, error } = await db
    .from('servicio_recordatorios')
    .select(`
      id, estado, created_at, ${fotos},
      recordatorios!inner ( id, nombre, nombre_cliente, categoria, requiere_imagen, solo_nombre, max_fotos ),
      servicios!inner ( id, fecha_ingreso, fecha_imagenes_recibidas, fecha_limite_entrega, estado,
                        mascotas ( nombre, especies ( nombre ) ) )
    `)
    .neq('origen', 'REMOVIDO')
    .in('estado', ['PENDIENTE', 'EN_PROCESO'])
    .eq('recordatorios.requiere_imagen', true)
    .gte('servicios.fecha_ingreso', FECHA_CORTE)
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data || []).filter(f =>
    !['CANCELADO', 'ENTREGADO'].includes(f.servicios?.estado) &&
    f.recordatorios?.solo_nombre !== true &&
    !ES_DIGITAL.test(f.recordatorios?.nombre || ''))
}

const esDeEstudio = r =>
  r.requiere_imagen === true && r.solo_nombre !== true && (r.max_fotos || 0) > 0 && !ES_DIGITAL.test(r.nombre || '')

/**
 * Las piezas del estudio con sus números reales.
 * Las piezas base siempre salen (aunque el catálogo no cargue); cualquier otro
 * recordatorio con foto del catálogo se suma al final como pieza futura.
 */
export function armarPiezas(catalogo = [], cola = []) {
  const usados = new Set()
  const enCola = recs => {
    const ids = new Set(recs.map(r => r.id))
    const filas = cola.filter(f => ids.has(f.recordatorios?.id))
    return {
      pendientes: filas.length,
      conFotos: filas.filter(tieneFotos).length,
    }
  }
  const base = PIEZAS.map(p => {
    // Un Memopet descrito como portarretrato debe contar en una sola pieza.
    const recs = catalogo.filter(r => esDeEstudio(r) && !usados.has(r.id) &&
      (p.patron.test(r.nombre || '') || p.patron.test(r.nombre_cliente || '')))
    recs.forEach(r => usados.add(r.id))
    return {
      ...p,
      enCatalogo: recs.length > 0,
      fotos: recs.length ? Math.max(...recs.map(r => r.max_fotos || 0)) : null,
      ...enCola(recs),
    }
  })
  const otras = catalogo.filter(r => esDeEstudio(r) && !usados.has(r.id)).map(r => ({
    clave: 'rec-' + r.id, nombre: r.nombre, lema: r.nombre_cliente || '', etapa: 'proxima',
    enCatalogo: true, fotos: r.max_fotos || null, ...enCola([r]),
  }))
  return [...base, ...otras]
}

export const piezaDeFila = fila => {
  const r = fila.recordatorios
  return PIEZAS.find(p => p.patron.test(r?.nombre || '') || p.patron.test(r?.nombre_cliente || ''))?.clave || 'otra'
}

export const tieneFotos = f => f.cantidad_fotos > 0 || !!(f.imagen_cliente_url || f.imagenes_cliente_urls?.some(Boolean))

// ─── Photobook automático (migraciones 257 y 259 · orbit-backend/src/photobook) ──────
// El backend baja las fotos del cliente, las mejora, las acomoda y entrega tres
// versiones del libro. Aquí solo se pide, se mira cómo va y se escoge.
export const FOTOS_PHOTOBOOK = 29
export const TRABAJO_VIVO = ['EN_COLA', 'GENERANDO']

// Coordinación puede fijar una pieza terminada para probar la generación.
// Se lee por separado y nunca suma un pendiente ni modifica Producción.
export async function cargarPhotobookPrueba(id) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return null
  const { data, error } = await db.from('servicio_recordatorios')
    .select(`id, imagenes_cliente_urls,
      recordatorios!inner ( nombre, nombre_cliente, requiere_imagen, solo_nombre ),
      servicios!inner ( estado, fecha_imagenes_recibidas, mascotas ( nombre ) )`)
    .eq('id', id)
    .eq('estado', 'LISTO')
    .neq('origen', 'REMOVIDO')
    .maybeSingle()
  if (error) throw error
  if (!data || data.servicios?.estado === 'CANCELADO' || !data.servicios?.fecha_imagenes_recibidas ||
      !data.servicios.mascotas?.nombre?.trim() || !data.recordatorios?.requiere_imagen ||
      data.recordatorios.solo_nombre || piezaDeFila(data) !== 'photobook' ||
      data.imagenes_cliente_urls?.length !== FOTOS_PHOTOBOOK || !data.imagenes_cliente_urls.every(Boolean)) return null
  return data
}

/**
 * El último trabajo de cada recordatorio.
 * @returns {{ disponible: boolean, porItem: Record<string, object> }}
 *   `disponible: false` = la tabla no existe todavía (falta la migración 257):
 *   la pantalla lo dice y no ofrece generar.
 */
export async function cargarTrabajos() {
  const { data, error } = await db
    .from('studio_trabajos')
    .select('id, servicio_recordatorio_id, estado, progreso, error, resultado, elegida, created_at')
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) {
    if (faltaTabla(error)) return { disponible: false, porItem: {} }
    throw error
  }
  const porItem = {}
  for (const t of data || []) if (!porItem[t.servicio_recordatorio_id]) porItem[t.servicio_recordatorio_id] = t
  return { disponible: true, porItem }
}

export const generarPhotobook = (srId, indices, urgente = false, trabajoId) =>
  orbitApi('/studio/photobook/generar', { method: 'POST', body: {
    sr_id: srId, ...(trabajoId ? { trabajo_id: trabajoId } : { indices }), ...(urgente ? { urgente:true } : {}),
  } })

export const elegirVersion = (trabajoId, variante) =>
  orbitApi(`/studio/photobook/${trabajoId}/elegir`, { method: 'POST', body: { variante } })

/** Archivos por diseño. El pliego se solicita después de elegir. */
export const archivoPhotobook = (trabajoId, nombre, signal) => {
  // Express acepta la barra final. La CDN trata así la vista privada como
  // una ruta dinámica y evita reutilizar errores almacenados para el JPG.
  const sufijo = nombre.endsWith('-lamina.jpg') ? '/' : ''
  return orbitApiBlob(`/studio/photobook/${trabajoId}/archivo/${nombre}${sufijo}`, { signal })
}
