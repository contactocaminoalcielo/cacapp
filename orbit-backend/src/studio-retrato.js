import { exclusivo } from '../memorial/noche.mjs'

// La agrupación de PDFs ya preparados se solicita desde Producción. No crea un
// diseño de IA, pero su uso de CPU sí tiene que respetar al render en curso.
export function componerHoja(fn) {
  return process.env.STUDIO_NOCHE_UNICA === 'true' ? exclusivo('/turnos',fn) : fn()
}

const STORAGE = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '')
const RECORTE = process.env.RECORTE_URL || 'http://orbit-recorte:8789'
const ROLES = ['curador','director','maquetador','redactor','revisor','preprensa']
const MAX_BYTES = 25 * 1024 * 1024

// No se permite que instrucciones libres reescriban los datos de la familia.
// Se incorporan al dictamen como indicaciones que coordinación debe comprobar.
export function reglasRetrato(config) {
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
  return {equipo, humana:config?.general?.aprobacion_humana !== false,
    automatico:config?.general?.autopiloto !== false}
}

export function fotoPropia(r, reutilizada = false) {
  const base = STORAGE + '/object/public/fotos-clientes/' + r.servicio + '/'
  const url = r.fotos[0]
  if (typeof url !== 'string' || !url.startsWith(base)) return false
  const [carpeta, archivo, ...resto] = url.slice(base.length).split('/')
  if (resto.length || !archivo || !/^[\w-]+\.(jpe?g|webp|png|heic|heif)$/i.test(archivo)) return false
  return carpeta === r.id || (r.oferta && carpeta === 'oferta-' + r.oferta) ||
    (reutilizada && /^(oferta-)?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(carpeta))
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

export async function detectar(imagen, modo) {
  const res = await vision(modo==='memopet' ? '/encuadre?modo=memopet' : '/encuadre', imagen)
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

export async function leerRetrato(r, deps) {
  let imagen = await (deps.descargar || descargar)(r.fotos[0])
  // Los iPhone a veces entregan el HEIC original en vez del JPEG del portal.
  if (/^ftyp(heic|heix|hevc|heif|mif1|msf1)$/.test(imagen.toString('latin1',4,12))) {
    const jpeg = await vision('/foto-heic', imagen)
    imagen = Buffer.from(await jpeg.arrayBuffer())
  }
  return tipo(imagen) ? imagen : null
}
