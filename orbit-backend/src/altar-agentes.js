import { createHash } from 'node:crypto'
import { prepararFoto } from './altar-foto.js'
import { ESTILO_INICIAL, imprimirAltar, mesAnioAltar } from './pdf-plantillas/altar.js'

const STORAGE = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '')
const RECORTE = process.env.RECORTE_URL || 'http://orbit-recorte:8789'
const ROLES = ['curador','director','maquetador','redactor','revisor','preprensa']
const MAX_BYTES = 25 * 1024 * 1024
const ESTILOS = {azahar:'Jardín de azahar', herbario:'Herbario', jardin:'Jardín de luz', horizonte:'Horizonte'}

// No se permite que instrucciones libres reescriban los datos de la familia.
// Se incorporan al dictamen como indicaciones que coordinación debe comprobar.
export function reglasAltar(config, diseno) {
  const equipo = {}
  for (const clave of ROLES) {
    const a = config?.equipo?.[clave] || {}
    const dial = clave === 'curador' ? 60 : clave === 'revisor' ? 70 : null
    equipo[clave] = {
      activo: a.activo !== false,
      dial: dial !== null && Number.isFinite(a.dial) ? Math.max(0,Math.min(100,a.dial)) : dial,
      instrucciones: String(a.instrucciones || '').trim().slice(0,1200),
    }
  }
  const estilo = typeof diseno?.estilo === 'string' && Object.hasOwn(ESTILOS,diseno.estilo) ? diseno.estilo : ESTILO_INICIAL
  return { equipo, estilo, humana: config?.general?.aprobacion_humana !== false,
    automatico: config?.general?.autopiloto !== false }
}

export function fuenteAltar(r, {equipo, humana, estilo}) {
  // Las rutas del portal y de los reemplazos son nuevas en cada subida.
  return createHash('sha256').update(JSON.stringify([
    'altar-v2',estilo,r.id,r.servicio,r.mascota,r.nombre,r.fecha,r.cantidad,r.fotos,r.oferta,equipo,humana,
  ])).digest('hex')
}

export function validarAltar(r, hoy = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota'}).format(new Date())) {
  if (!r.fotos?.length) return 'Falta la foto del altar.'
  if (r.fotos.length !== 1) return 'Hay varias fotos distintas. Deja una sola para este altar.'
  const base = STORAGE + '/object/public/fotos-clientes/' + r.servicio + '/'
  const carpetas = [r.id]
  if (r.oferta) carpetas.push('oferta-' + r.oferta)
  if (!carpetas.some(c => {
    const prefijo = base + c + '/'
    const url = r.fotos[0]
    return typeof url === 'string' && url.startsWith(prefijo) && /^[\w-]+\.(jpe?g|webp|png|heic|heif)$/i.test(url.slice(prefijo.length))
  })) return 'No se pudo verificar que la foto pertenece a este altar. Reemplázala desde Producción.'
  if (!r.nombre?.trim() || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre en la ficha de la mascota.'
  const fecha = new Date(r.fecha + 'T12:00:00Z')
  if (!/^\d{4}-\d\d-\d\d$/.test(r.fecha) || !Number.isFinite(+fecha) || fecha.toISOString().slice(0,10) !== r.fecha || r.fecha > hoy)
    return 'Completa o corrige la fecha de fallecimiento en la ficha de la mascota.'
  if (!Number.isInteger(r.cantidad) || r.cantidad < 1 || r.cantidad > 20) return 'Revisa la cantidad del altar (1 a 20 por archivo).'
  return null
}

async function descargar(url) {
  const res = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)})
  if (!res.ok) throw Error('DESCARGA')
  let bytes = 0
  const partes = []
  for await (const parte of res.body) {
    if ((bytes += parte.length) > MAX_BYTES) throw Error('IMAGEN')
    partes.push(parte)
  }
  return Buffer.concat(partes)
}

async function vision(ruta, imagen) {
  const res = await fetch(RECORTE + ruta, {
    method:'POST', body:imagen, headers:{'Content-Type':'application/octet-stream'},
    signal:AbortSignal.timeout(75000), redirect:'error',
  })
  if (!res.ok) throw Error('VISION')
  return res
}

async function detectar(imagen) {
  const res = await vision('/encuadre', imagen)
  const { sujeto:s } = await res.json()
  if (!s || ![s.x0,s.y0,s.x1,s.y1,s.detalle].every(Number.isFinite) ||
      s.x0<0 || s.y0<0 || s.x1>1 || s.y1>1 || s.x0>=s.x1 || s.y0>=s.y1) return null
  return s
}

function tipo(b) {
  const cabecera = b.subarray(0,12).toString('hex')
  if (cabecera.startsWith('ffd8ff')) return 'jpeg'
  if (cabecera.startsWith('89504e470d0a1a0a')) return 'png'
  if (cabecera.startsWith('52494646') && cabecera.endsWith('57454250')) return 'webp'
}

// La IA local mide el primer plano. Los controles de impresión son exactos
// y se ejecutan incluso cuando un agente está apagado.
export async function elaborarAltar(r, reglas, deps = {}) {
  const motivo = validarAltar(r)
  if (motivo) return {estado:'BLOQUEADO', motivo}
  const { equipo } = reglas
  let imagen = await (deps.descargar || descargar)(r.fotos[0])
  // Los iPhone a veces entregan el HEIC original en vez del JPEG del portal.
  if (/^ftyp(heic|heix|hevc|heif|mif1|msf1)$/.test(imagen.toString('latin1',4,12))) {
    const jpeg = await vision('/foto-heic', imagen)
    imagen = Buffer.from(await jpeg.arrayBuffer())
  }
  const mime = tipo(imagen)
  if (!mime) return {estado:'BLOQUEADO', motivo:'Reemplaza la imagen por un JPG, PNG o WebP válido en Producción.'}
  let sujeto = null
  if (equipo.curador.activo) {
    try { sujeto = await (deps.detectar || detectar)(imagen) } catch { /* prueba completa y revisión humana */ }
  }
  // Medir nitidez sobre la foto recibida antes del revelado. Nunca maquillar alertas.
  const ajustes = r.ajustes || null
  const preparada = await (deps.preparar || prepararFoto)(imagen, ajustes?.mejorar !== false)
  const foto = 'data:image/jpeg;base64,' + preparada.imagen.toString('base64')
  const completa = !sujeto || !equipo.maquetador.activo
  const {pdf, prueba, medidas:m} = await (deps.imprimir || imprimirAltar)(
    {nombre:r.nombre.trim(), fecha:r.fecha, fechaCompleta:r.fecha_completa, cantidad:r.cantidad, foto, estilo:reglas.estilo},
    {sujeto:completa ? null : sujeto, completa, ajustes})
  if (pdf?.subarray(0,5).toString() !== '%PDF-' || !prueba?.length || !m.ppp) throw Error('PDF')
  const informe = []
  function evaluar(clave, texto, alerta = false) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave, activo, texto, indicacion:activo ? instrucciones : '',
      revisar: !activo || !!instrucciones || alerta})
  }
  const borrosa = sujeto && sujeto.detalle < 10 + equipo.curador.dial * .5
  evaluar('curador', !sujeto ? 'Sin análisis de primer plano. Comprueba la foto original.'
    : borrosa ? 'Poco detalle en el primer plano. Comprueba la nitidez.'
    : `Primer plano localizado · ${m.ancho} × ${m.alto} px.`, !sujeto || borrosa)
  evaluar('director', ESTILOS[reglas.estilo] + ' · acuarela y reverso original de Camino al Cielo.')
  const manual = !!ajustes && ajustes.modo !== 'auto'
  const segura = !!sujeto?.cabeza?.bordes?.length && !sujeto.cabeza.tocaBorde
  const luz = preparada.brillo-100
  const revelado = preparada.mejorar
    ? ' Nitidez suave' + (luz ? ' y luz ' + (luz>0 ? '+' : '') + luz + '%' : '') + '.'
    : ' Sin retoque.'
  const encuadre = m.completa ? 'Foto completa para proteger los bordes.'
    : manual ? 'Encuadre manual. Comprueba el rostro y las orejas.'
    : segura ? 'Ojos y hocico localizados. Se protegió la silueta de la cabeza.'
    : 'Rostro o bordes inciertos. Comprueba las orejas.'
  evaluar('maquetador', encuadre + revelado, manual || !segura || m.completa)
  const fecha = r.fecha_completa ? r.fecha.split('-').reverse().join('/') : mesAnioAltar(r.fecha)
  evaluar('redactor', `${r.nombre.trim()} · ${fecha}. Datos de la ficha.`)
  const minimo = 150 + Math.round(equipo.revisor.dial * 1.5)
  evaluar('revisor', `${m.ppp} ppp efectivos · mínimo ${minimo} ppp.${m.tamano < 42 ? ' Revisa el tamaño del nombre.' : ''}`, m.ppp < minimo || m.tamano < 42)
  evaluar('preprensa', `A4 · ${r.cantidad} copia(s) · ${Math.ceil(r.cantidad/2)*2} páginas · puestos invertidos.`)
  const revision = reglas.humana || informe.some(a => a.revisar)
  return {estado:revision ? 'REVISION' : 'APROBADO', informe, pdf, prueba,
    original:preparada.original, encuadre:m.encuadre}
}
