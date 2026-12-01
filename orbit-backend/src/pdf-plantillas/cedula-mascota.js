// Cédula de mascota: la hoja de IMPRESIÓN, con el arte real de Camino al Cielo.
//
// Historia: nació el 2026-09-22 con un diseño provisional de Orbit (tarjeta
// verde, 85,6 × 54 mm). El 2026-11-30 se cambió por el arte de Illustrator de
// David: «no perder para nada los diseños propios nuestros ni calidad… lo único
// que cambia es datos y fotos». Antes esto se armaba a mano en Illustrator.
//
// Qué sale: las hojas A4 IGUALES a los archivos de Illustrator — cada tarjeta
// en el mismo sitio, del mismo tamaño y con el mismo giro, sin marcas ni
// rótulos («así los recibe la impresora», David 30-nov-2026). Una hoja por
// cara (frente y reverso aparte, grande y mini aparte): dos grandes o cuatro
// minis por hoja. Varias cédulas juntas: `htmlTanda`, al final.
//
// De dónde sale cada cosa:
// - El fondo: `orbit-backend/pdf/cedulas/*.webp`, el diseño sin datos a 600 dpi
//   (lo genera `scripts/cedulas/extraer-arte.py`).
// - Dónde va cada dato: `../cedula-arte.js`, copia EXACTA de
//   `src/lib/cedulaArte.js` (el Docker del backend no ve `src/`; una prueba
//   revisa que sigan iguales). Así la hoja impresa y la vista previa del
//   formulario no se pueden desalinear.
// - Los datos: TODO de la base, por el id de la compra y de la línea.
// - La foto: de `imagenes_urls` de la línea — [0] la original, [1] la carita ya
//   recortada (formulario de cédulas, migr. 229). Una compra vieja no trae
//   ninguna: ahí vale la URL firmada que manda el navegador.
//
// Reglas:
// - Lo que no se sabe se deja VACÍO, nunca inventado ni con «—»: es un impreso.
// - Si falta algo (foto sin recortar, sin foto, sin QR) la hoja lo dice abajo
//   en rojo con «NO IMPRIMIR TODAVÍA». Una hoja lista sale limpia.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { pool, log } from '../db.js'
import { renderPdf } from '../pdf.js'
import { FUENTES_CSS, esc } from '../pdf-recursos.js'
import { enlaceQrPropietario } from '../oferta-posterior-reglas.js'
import {
  ARTE, carasDe, numeroId, fechaCorta, encoger, enlaceWhatsApp,
  limpiarAjustes, arteAjustado, valoresAjustados, limpiarFotos, fotoDe, filtroDe, corteDe,
  HOJA, hojaDe, tarjetaDe, puestoReverso,
} from '../cedula-arte.js'
export { HOJA }

const STORAGE_BASE = process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_COPIAS = 4

const aqui = path.dirname(fileURLToPath(import.meta.url))
const PDF_DIR = path.join(aqui, '..', '..', 'pdf')
const dataUri = (ruta, mime) => {
  try { return `data:${mime};base64,${fs.readFileSync(ruta).toString('base64')}` } catch { return null }
}
// Se leen una vez al arrancar (1,5 MB entre las seis).
const FONDOS = Object.fromEntries(Object.keys(ARTE).map(c => [c, dataUri(path.join(PDF_DIR, 'cedulas', `${c}.webp`), 'image/webp')]))
// La letra del diseño es Myriad Pro (de Adobe, con licencia); esta es su
// pariente libre. Si algún día hay licencia, se cambia el archivo y ya.
const LETRA = dataUri(path.join(PDF_DIR, 'fonts', 'SourceSans3-Regular.woff2'), 'font/woff2')
// La huella del diseño: la que sale si la familia no mandó la de su mascota.
const HUELLA = dataUri(path.join(PDF_DIR, 'cedulas', 'huella.png'), 'image/png')

/**
 * La foto se baja aquí (la pestaña que imprime no tiene red). Solo de nuestro
 * storage. `firmadas`: { ruta: URL firmada } que manda el navegador para lo que
 * vive en el bucket privado `evidencias` (el backend no puede firmar solo).
 */
async function resolverFoto(url, firmadas = null) {
  let s = String(url || '').trim()
  if (!s) return null
  if (firmadas && typeof firmadas === 'object' && typeof firmadas[s] === 'string') s = firmadas[s].trim()
  if (s.startsWith('data:image/')) return s.length < 4_000_000 ? s : null
  if (!s.startsWith(STORAGE_BASE)) return null
  try {
    const r = await fetch(s, { signal: AbortSignal.timeout(8000) })
    if (!r.ok) return null
    const mime = r.headers.get('content-type') || 'image/jpeg'
    if (!mime.startsWith('image/')) return null
    const buf = Buffer.from(await r.arrayBuffer())
    return buf.length < 4_000_000 ? `data:${mime};base64,${buf.toString('base64')}` : null
  } catch (e) {
    log('[pdf/cedula] sin foto:', e.message)
    return null
  }
}

/** Compra + línea + producto + mascota + cliente, en una consulta. */
export async function cargarCedula(compraId, itemId) {
  const { rows: [r] } = await pool.query(
    `SELECT c.id AS compra_id, c.numero, c.created_at, c.anulada_en,
            i.id AS item_id, i.nombre AS item_nombre, i.cantidad, i.datos_cliente, i.imagenes_urls,
            i.estado AS item_estado,
            -- Lo que se movió o se cambió a mano (migr. 229 §5). to_jsonb: igual que abajo.
            to_jsonb(i)->'cedula_ajustes' AS ajustes,
            -- Las fotos por ranura: cara, mini, huella y qr (migr. 230).
            to_jsonb(i)->'cedula_fotos' AS fotos,
            -- to_jsonb: no se cae si el backend sube antes que la migración 229.
            (SELECT to_jsonb(rec)->>'cedula_tipo' FROM public.recordatorios rec WHERE rec.id = i.recordatorio_id) AS cedula_tipo,
            m.id_mascota, m.nombre AS mascota, m.raza, m.sexo,
            m.fecha_nacimiento::text AS fecha_nacimiento,
            e.nombre AS especie,
            cl.nombre AS cli_nombre, cl.apellido AS cli_apellido, cl.whatsapp, cl.telefono
       FROM public.compras_recordatorios c
       JOIN public.compra_recordatorio_items i ON i.compra_id = c.id AND i.id = $2
       JOIN public.mascotas m  ON m.id_mascota = c.mascota_id
       JOIN public.clientes cl ON cl.id_cliente = c.cliente_id
       LEFT JOIN public.especies e ON e.id = m.especie_id
      WHERE c.id = $1`,
    [compraId, itemId]
  )
  return r || null
}

// Primer texto de un campo de `datos_cliente` cuyo label contenga la palabra.
function dato(datos, palabra) {
  if (!datos || typeof datos !== 'object') return null
  const k = Object.keys(datos).find(x => x.toLowerCase().includes(palabra))
  const v = k ? datos[k] : null
  const s = Array.isArray(v) ? v[0] : v
  return s ? String(s).trim() : null
}

const MAY = v => String(v || '').trim().toLocaleUpperCase('es')
const digitos = v => String(v || '').replace(/\D/g, '')
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Hoy en Bogotá, 'AAAA-MM-DD' (la fecha de expedición es el día en que se hace). */
export function hoyBogota(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora)
}

export function numeroCedula(r) {
  return `CM-${r.numero}-${String(r.id_mascota || '').slice(0, 6).toUpperCase()}`
}

/**
 * Lo que va escrito en la cédula, ya como se imprime. Los datos del formulario
 * (migr. 229) viven en `datos_cliente`; una compra vieja (catálogo, oferta
 * posterior) no los trae y se completa con la mascota y el cliente.
 */
export function valoresCedula(r, hoy = hoyBogota()) {
  const d = r.datos_cliente
  const fechaForm = dato(d, 'fecha de nac')
  const nacimiento = ISO.test(fechaForm || '') ? fechaForm : (ISO.test(r.fecha_nacimiento || '') ? r.fecha_nacimiento : '')
  const responsable = dato(d, 'adulto responsable') || [r.cli_nombre, r.cli_apellido].filter(Boolean).join(' ')
  const contacto = digitos(dato(d, 'número de contacto') || r.whatsapp || r.telefono)
  let adicional = digitos(dato(d, 'número adicional'))
  if (!adicional && !dato(d, 'número de contacto')) {
    const otro = digitos(r.telefono)
    if (otro && otro !== contacto) adicional = otro
  }
  const chip = dato(d, 'chip')
  return {
    nombre: MAY(r.mascota), raza: MAY(r.raza), especie: MAY(r.especie), sexo: MAY(r.sexo),
    responsable: MAY(responsable),
    id: numeroId({ chip, nacimiento, responsable }),
    nacimiento: fechaCorta(nacimiento), expedicion: fechaCorta(hoy),
    ciudad: MAY(dato(d, 'ciudad de nac')), color: MAY(dato(d, 'color')),
    contacto, adicional,
    tamano: dato(d, 'tamaño de la mini') || '',
  }
}

/**
 * El QR de la mini: abre un WhatsApp hacia el número de contacto, para quien
 * encuentre a la mascota perdida. Devuelve el SVG, o null si no hay un celular
 * válido o la librería no está: una cédula SIN QR es mejor que una que no se
 * puede imprimir.
 *
 * 🪤 El enlace va CORTO (`wa.me/57…`, sin mensaje escrito): el QR mide 12 mm en
 * la mini pequeña y con el mensaje salía tan denso (cuadritos de 0,3 mm) que no
 * se podía imprimir ni leer. Así queda como los que hacían a mano.
 */
export async function qrDelPropietario(telefono) {
  // `enlaceQrPropietario` solo se usa para validar que sea un celular colombiano.
  if (!enlaceQrPropietario(telefono, '')) return null
  const enlace = enlaceWhatsApp(String(telefono).replace(/\D/g, '').slice(-10))
  if (!enlace) return null
  try {
    const { default: QRCode } = await import('qrcode')
    return await QRCode.toString(enlace, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
  } catch (e) {
    log('[pdf] cédula sin QR:', e.message)
    return null
  }
}

const mm = n => `${Number(n).toFixed(3)}mm`

// ── La hoja, IGUAL a los archivos de Illustrator ────────────────────────────
// David (30-nov-2026): «tiene que ser igual que los archivos que te envié
// porque es que así los recibe la impresora». Por eso la hoja NO se rediseña:
// cada tarjeta va en el mismo sitio de la A4, del mismo tamaño y con el mismo
// giro que en su archivo, y la hoja no lleva nada más (ni marcas ni rótulos).
// Los puestos (`HOJA`) viven en `cedula-arte.js`, para que el editor de Orbit
// muestre la misma hoja. Lo único que se escoge por cédula (1-dic-2026) es en
// qué puesto va el frente y si va con media vuelta; el reverso lo sigue solo
// (`hojaDe`). Grandes: 2 por hoja; minis: 4.
const pt = n => `${Number(n).toFixed(2)}pt`
const PT_A_MM = 25.4 / 72

/** Una cara dentro de su puesto de la hoja. */
function tarjeta(cara, puesto, giro, v, { foto, recortada, qr, ajustes = null, imagenes = {} }) {
  // La mini puede llevar su propia foto (combo); si no, la de la cara.
  if (cara.startsWith('mini-') && imagenes.mini?.src) ({ src: foto, recortada } = imagenes.mini)
  // Brillo y corte de cada imagen, tal como se dejaron en Ajustar.
  const retoque = c => { const e = [filtroDe(c) && `filter:${filtroDe(c)}`, corteDe(c) && `clip-path:${corteDe(c)}`].filter(Boolean).join(';'); return e ? ` style="${e}"` : '' }
  // Lo que se movió a mano en esta cédula va encima de las medidas del diseño.
  const a = arteAjustado(cara, ajustes)
  const [x0, y0, x1, y1] = puesto
  // Tamaño de la tarjeta ya derecha: si va de lado, su ancho es el alto del puesto
  // (la media vuelta, 180°, no cambia el tamaño).
  const [w, h] = giro % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0]
  const wmm = w * PT_A_MM
  const textos = Object.entries(a.textos).map(([k, p]) => {
    const texto = v[k]
    if (!texto) return ''
    const lado = p.al === 'd' ? `right:${p.x}%;text-align:right`
      : p.al === 'c' ? `left:${p.x}%;text-align:center;transform:translate(-50%,${p.cy ? '-50%' : '0'})`
      : `left:${p.x}%`
    // `t` viene en % del ancho de la tarjeta (cqw): aquí se pasa a milímetros.
    return `<div class="tx" style="top:${p.y}%;${lado};font-size:${mm(p.t * encoger(texto, p.cabe, p.min) * wmm / 100)}">${esc(texto)}</div>`
  }).join('')
  const caja = a.foto && foto
    ? `<div class="foto${recortada ? '' : ' cruda'}" style="left:${a.foto.x}%;top:${a.foto.y}%;width:${a.foto.w}%;height:${a.foto.h}%"><img src="${foto}" alt=""${retoque(a.foto)}></div>`
    : ''
  // La foto del QR que mandó la familia manda sobre el que genera Orbit.
  const qrFoto = imagenes.qr?.src
  const codigo = a.qr && (qrFoto || qr)
    ? `<div class="qr" style="left:${a.qr.x}%;top:${a.qr.y}%;width:${mm(a.qr.w * wmm / 100)};height:${mm(a.qr.w * wmm / 100)}">${qrFoto ? `<img src="${qrFoto}" alt=""${retoque(a.qr)}>` : qr}</div>`
    : ''
  // La huella: la de la mascota si la mandaron; si no, la del diseño.
  const pata = a.huella && (imagenes.huella?.src || HUELLA)
    ? `<div class="huella" style="left:${a.huella.x}%;top:${a.huella.y}%;width:${a.huella.w}%;height:${a.huella.h}%"><img src="${imagenes.huella?.src || HUELLA}" alt=""${retoque(a.huella)}></div>`
    : ''
  return `<div class="puesto" style="left:${pt(x0)};top:${pt(y0)};width:${pt(x1 - x0)};height:${pt(y1 - y0)}">` +
    `<div class="t" style="width:${pt(w)};height:${pt(h)};transform:translate(-50%,-50%) rotate(${giro}deg)">` +
    // El fondo va UNA vez en el estilo (`documento`), no en cada tarjeta: una
    // tanda de 20 llevaba el mismo diseño de 600 dpi repetido decenas de veces.
    `<div class="fondo f-${cara}"></div>${pata}${caja}${codigo}${textos}</div></div>`
}

/**
 * El HTML de las hojas. `foto` y `qr` ya resueltos (data URI y SVG).
 * Una hoja por cara, como los archivos: frente y reverso van aparte, y la
 * grande y la mini también. En cada hoja caben dos; con más copias, más hojas.
 * Devuelve también `caras` y `hojas` (qué se imprimió) para las pruebas.
 */
/* `imagenes` (opcional): las demás fotos ya resueltas — { mini: { src, recortada },
 * huella: { src }, qr: { src } }. `foto`/`recortada` son la de la cara. */
export function htmlCedulaMascota({ r, foto = null, recortada = false, qr = null, imagenes = {}, hoy = hoyBogota() }) {
  // Se vuelven a limpiar al imprimir: lo guardado pudo quedar de otra versión.
  const ajustes = limpiarAjustes(r.ajustes)
  const v = valoresAjustados(valoresCedula(r, hoy), ajustes)
  const tipo = ['GRANDE', 'MINI', 'COMBO'].includes(r.cedula_tipo) ? r.cedula_tipo : 'GRANDE'
  const caras = carasDe(tipo, v.tamano)
  const copias = Math.min(MAX_COPIAS, Math.max(1, Number(r.cantidad) || 1))

  // Solo se escribe algo fuera de las tarjetas cuando la hoja NO está lista
  // para imprimir; una hoja buena sale limpia, como el archivo de Illustrator.
  const avisos = avisosDe({ caras, foto, recortada, qr, imagenes })
  const aviso = avisos.length
    ? `<div class="ojo">⚠ NO IMPRIMIR TODAVÍA · CR-${esc(r.numero)} · ${esc(v.nombre)} · ${avisos.map(esc).join(' · ')}</div>` : ''

  // Cada cara en su hoja, en el puesto y con el giro que se escogió en Ajustar.
  const hojas = []
  for (const cara of caras) {
    const { puestos, primero, media } = hojaDe(cara, ajustes)
    for (let i = 0; i < copias; i += puestos.length) {
      hojas.push({ cara, cuantas: Math.min(puestos.length, copias - i), primero, media })
    }
  }
  const paginas = hojas.map(({ cara, cuantas }) => {
    const { puestos, giro } = hojaDe(cara, ajustes)
    return `<div class="pag">${aviso}${puestos.slice(0, cuantas).map(p => tarjeta(cara, p, giro, v, { foto, recortada, qr, ajustes, imagenes })).join('')}</div>`
  }).join('\n')

  return { numero: numeroCedula(r), html: documento(`Cédula ${v.nombre}`, paginas), caras, copias, hojas, valores: v }
}

/** Lo que le falta a una cédula para poder imprimirse. Vacío = lista. */
export function avisosDe({ caras, foto, recortada, qr, imagenes = {} }) {
  return [
    foto && !recortada ? 'FOTO SIN RECORTAR: falta dejar solo la carita' : '',
    imagenes.mini?.src && !imagenes.mini.recortada && caras.some(c => c.startsWith('mini-')) ? 'FOTO DE LA MINI SIN RECORTAR' : '',
    !foto ? 'SIN FOTO' : '',
    caras.some(c => ARTE[c].qr) && !qr && !imagenes.qr?.src ? 'SIN QR: el número de contacto no es un celular válido' : '',
  ].filter(Boolean)
}

/** El documento completo: las páginas A4 con su letra y sus estilos. */
function documento(titulo, paginas) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
${FUENTES_CSS}
${LETRA ? `@font-face{font-family:'Cedula';font-style:normal;font-weight:400;src:url(${LETRA}) format('woff2')}` : ''}
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
.pag { position: relative; width: 210mm; height: 296.5mm; overflow: hidden; page-break-after: always; }
.pag:last-child { page-break-after: auto; }
.ojo { position: absolute; left: 12mm; bottom: 10mm; font: 800 9px/1.4 'Nunito', Arial, sans-serif; color: #B42318; }
.puesto { position: absolute; }
.t { position: absolute; left: 50%; top: 50%; font-family: 'Cedula', 'Source Sans 3', 'Liberation Sans', Arial, sans-serif; color: #000; }
.fondo { position: absolute; inset: 0; width: 100%; height: 100%; display: block; background: center / 100% 100% no-repeat; }
${Object.entries(FONDOS).filter(([c, src]) => src && paginas.includes(`f-${c}"`)).map(([c, src]) => `.f-${c} { background-image: url(${src}); }`).join('\n')}
.tx { position: absolute; white-space: nowrap; line-height: 1.2; }
.foto { position: absolute; }
.foto img { width: 100%; height: 100%; display: block; object-fit: contain; object-position: 50% 100%; }
.foto.cruda img { object-fit: cover; object-position: 50% 50%;
  -webkit-mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 78%, transparent 100%);
  mask-image: radial-gradient(ellipse 50% 50% at 50% 50%, #000 78%, transparent 100%); }
.huella { position: absolute; }
.huella img { width: 100%; height: 100%; display: block; object-fit: contain; object-position: 50% 50%; }
.qr img { width: 100%; height: 100%; display: block; object-fit: contain; }
.qr { position: absolute; background: #fff; }
.qr svg { width: 100%; height: 100%; display: block; shape-rendering: crispEdges; }
</style></head><body>
${paginas}
</body></html>`
}

/**
 * Las fotos de la línea: la carita recortada (si la hay) y la original.
 * El recorte siempre es un PNG (trae transparencia); las fotos que sube la
 * gente se guardan como JPG. Así una compra vieja con dos fotos no se confunde.
 */
export function fotosDeLaLinea(r) {
  // Desde la migr. 230 las fotos van por ranura (`cedula_fotos`): cara, mini,
  // huella y qr. Una cédula anterior solo trae `imagenes_urls`: de ahí sale la cara.
  const fotos = limpiarFotos(r?.fotos) || {}
  if (!fotos.cara) {
    const [original, segunda] = Array.isArray(r?.imagenes_urls) ? r.imagenes_urls : []
    const recorte = /\.png(\?|$)/i.test(String(segunda || '')) ? segunda : null
    if (original) fotos.cara = { original, ...(recorte ? { recorte } : {}) }
  }
  return fotos
}

/** El número al que apunta el QR: el de contacto, o el que se corrigió a mano. */
export function contactoDelQr(r) {
  return valoresAjustados(valoresCedula(r), limpiarAjustes(r.ajustes)).contacto
}

/**
 * Punto de entrada de la ruta. Devuelve { pdf, archivo } o lanza con `status`
 * si la compra o la línea no existen.
 */
export async function cedulaMascotaPdf({ compraId, itemId, foto, firmadas = null }) {
  if (!UUID.test(String(compraId || '')) || !UUID.test(String(itemId || ''))) {
    const e = new Error('Falta la compra o la línea'); e.status = 400; throw e
  }
  const r = await cargarCedula(compraId, itemId)
  if (!r) { const e = new Error('No existe esa línea en esa compra'); e.status = 404; throw e }
  const { html, numero } = htmlCedulaMascota(await prepararCedula(r, firmadas, foto))
  const pdf = await renderPdf({ html, formato: 'A4' })
  const archivo = `Cedula_${String(r.mascota || 'mascota').replace(/[^\w.-]+/g, '_')}_${numero}.pdf`
  return { pdf, archivo }
}

/**
 * Una cédula lista para la hoja: sus fotos ya bajadas y su QR.
 * Primero la carita ya recortada; si no hay (o no se pudo bajar), la original.
 * `fotoSuelta`: la URL firmada que mandaban las compras viejas (una sola foto).
 */
async function prepararCedula(r, firmadas = null, fotoSuelta = null) {
  const fotos = fotosDeLaLinea(r)
  // Una ranura ya bajada: { src, recortada } o null. Si el recorte no baja, la original.
  const bajar = async f => {
    if (!f) return null
    const rec = await resolverFoto(f.recorte, firmadas)
    if (rec) return { src: rec, recortada: true }
    const ori = await resolverFoto(f.original, firmadas)
    return ori ? { src: ori, recortada: false } : null
  }
  const [cara, mini, huella, qrFoto] = await Promise.all([bajar(fotos.cara), bajar(fotos.mini), bajar(fotos.huella), bajar(fotos.qr)])
  const foto = cara?.src || (await resolverFoto(fotoSuelta))
  return {
    r, foto, recortada: !!cara?.recortada, qr: await qrDelPropietario(contactoDelQr(r)),
    imagenes: { mini, huella, qr: qrFoto },
  }
}

// ── Impresión por tanda ─────────────────────────────────────────────────────
// David (1-dic-2026): imprimir varias cédulas juntas, con las hojas llenas de
// mascotas distintas. La plantilla de la impresora lleva 2 grandes o 4 minis.
// Reglas:
// - Cada copia de cada tarjeta ocupa un puesto. Las grandes van con las grandes
//   y cada tamaño de mini con el suyo (un combo reparte su grande y su mini).
// - Los puestos se llenan en el orden de la tanda; el puesto escogido en Ajustar
//   para una cédula sola no aplica aquí (la hoja es de todas). La media vuelta
//   de cada cédula sí se respeta.
// - Cada hoja de frente va seguida de su reverso, con cada mascota en el puesto
//   que le cae al voltear la hoja (`puestoReverso`).
// - Solo entra lo que está LISTO para imprimir: si a una le falta algo, no sale
//   nada y se dice cuál y por qué (una hoja de PVC mal impresa se pierde).
export const MAX_TANDA = 20
const ORDEN_TARJETAS = ['grande', 'mini-grande', 'mini-pequena']

/**
 * El HTML de la tanda. `cedulas`: [{ r, foto, recortada, qr, imagenes }] (lo que
 * devuelve `prepararCedula`), en el orden en que se imprimen.
 * Devuelve { html, hojas, problemas }; con problemas no hay html.
 */
export function htmlTanda(cedulas, hoy = hoyBogota()) {
  const grupos = Object.fromEntries(ORDEN_TARJETAS.map(t => [t, []]))
  const problemas = []
  for (const c of cedulas) {
    const ajustes = limpiarAjustes(c.r.ajustes)
    const v = valoresAjustados(valoresCedula(c.r, hoy), ajustes)
    const tipo = ['GRANDE', 'MINI', 'COMBO'].includes(c.r.cedula_tipo) ? c.r.cedula_tipo : 'GRANDE'
    const caras = carasDe(tipo, v.tamano)
    const avisos = c.r.anulada_en ? ['LA COMPRA ESTÁ ANULADA'] : avisosDe({ caras, foto: c.foto, recortada: c.recortada, qr: c.qr, imagenes: c.imagenes })
    if (avisos.length) { problemas.push({ numero: c.r.numero, mascota: v.nombre, item_id: c.r.item_id, avisos }); continue }
    const copias = Math.min(MAX_COPIAS, Math.max(1, Number(c.r.cantidad) || 1))
    for (const t of new Set(caras.map(tarjetaDe))) {
      for (let k = 0; k < copias; k++) grupos[t].push({ c, v, ajustes })
    }
  }
  if (problemas.length) return { html: null, hojas: [], problemas }

  const paginas = [], hojas = []
  for (const t of ORDEN_TARJETAS) {
    const unidades = grupos[t]
    const n = HOJA[`${t}-frente`].puestos.length
    for (let i = 0; i < unidades.length; i += n) {
      const juntas = unidades.slice(i, i + n)
      for (const lado of ['frente', 'reverso']) {
        const cara = `${t}-${lado}`
        const tarjetas = juntas.map((u, k) => {
          const puesto = HOJA[cara].puestos[lado === 'reverso' ? puestoReverso(n, k) : k]
          const { giro } = hojaDe(cara, u.ajustes)
          return tarjeta(cara, puesto, giro, u.v, { foto: u.c.foto, recortada: u.c.recortada, qr: u.c.qr, ajustes: u.ajustes, imagenes: u.c.imagenes || {} })
        }).join('')
        paginas.push(`<div class="pag">${tarjetas}</div>`)
        hojas.push({ cara, mascotas: juntas.map(u => u.v.nombre) })
      }
    }
  }
  return { html: documento(`Cédulas · tanda de ${cedulas.length}`, paginas.join('\n')), hojas, problemas }
}

/**
 * Arma el PDF de una tanda. `items`: [{ compra_id, item_id }] en orden.
 * Devuelve { pdf, archivo, hojas } o { problemas } si alguna no está lista.
 */
export async function tandaPdf({ items, firmadas = null }) {
  const filas = []
  for (const it of items) {
    const r = UUID.test(String(it?.compra_id || '')) && UUID.test(String(it?.item_id || ''))
      ? await cargarCedula(it.compra_id, it.item_id) : null
    if (!r) { const e = new Error('Una de las cédulas ya no existe. Recarga la lista.'); e.status = 404; throw e }
    filas.push(r)
  }
  // Las fotos se bajan de a cuatro cédulas, para no ahogar el storage.
  const cedulas = []
  for (let i = 0; i < filas.length; i += 4) {
    cedulas.push(...await Promise.all(filas.slice(i, i + 4).map(r => prepararCedula(r, firmadas))))
  }
  const t = htmlTanda(cedulas)
  if (t.problemas.length) return { problemas: t.problemas }
  const pdf = await renderPdf({ html: t.html, formato: 'A4' })
  return { pdf, archivo: `Cedulas_tanda_${hoyBogota()}_${cedulas.length}.pdf`, hojas: t.hojas }
}
