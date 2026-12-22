// Se ejecuta dentro de supabase-storage. No entrega la clave de servicio al taller.
// Solo se admiten rutas propias del archivo privado y fotos individuales del portal.
import { createInterface } from 'node:readline'
import { randomUUID, createHash } from 'node:crypto'
import { once } from 'node:events'

const bucket = 'orbit-photobooks-privado'
const base = 'http://127.0.0.1:5000/'
const modo = process.argv[1]
const token = process.env.SERVICE_KEY
const writable = modo === 'ejecutar'
const uuid = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
const file = new RegExp('^v1/' + uuid + '/(?:B|C|H3)-[0-9a-f]{64}\\.pdf(?:\\.parte-[0-9]{3})?$')
const photo = new RegExp('^' + uuid + '/(?:oferta-)?' + uuid + '/[a-zA-Z0-9_-]+\\.(?:jpe?g|webp|png|heic|heif)$','i')
function guard(ok, code) { if (!ok) throw Error(code) }

async function api(url, method = 'GET', data, anon = false) {
  const bin = Buffer.isBuffer(data)
  const headers = anon ? {} : { Authorization: 'Bearer ' + token, apikey: token }
  if (data) headers['Content-Type'] = bin ? 'application/pdf' : 'application/json'
  return fetch(base + url, {
    headers, method, redirect: 'error', signal: AbortSignal.timeout(90000),
    body: bin ? data : data && JSON.stringify(data),
  })
}
async function privado(crear = false) {
  guard(token && process.env.STORAGE_BACKEND === 's3', 'configuracion')
  let r = await api('bucket/' + bucket)
  if (!r.ok && crear) {
    const made = await api('bucket', 'POST', {id:bucket,name:bucket,public:false})
    guard(made.ok, 'crear_' + made.status)
    r = await api('bucket/' + bucket)
  }
  guard(r.ok, 'bucket_' + r.status)
  const b = await r.json()
  guard(b.id === bucket && b.public === false, 'requiere_privado')
}
async function obtener(b, k, cabecera = false) {
  const r = await api('object/authenticated/' + b + '/' + k, cabecera ? 'HEAD' : 'GET')
  if (r.ok) return cabecera ? true : Buffer.from(await r.arrayBuffer())
  if (r.status === 404) return null
  if (r.status === 400) {
    if (cabecera) return (await obtener(b,k)) ? true : null
    const e = await r.json().catch(()=>({}))
    if (e.code === 'NoSuchKey' || String(e.statusCode) === '404' && /not found/i.test(e.message)) return null
  }
  throw Error('lectura_' + r.status)
}
async function subir(k, buf) {
  const r = await api('object/' + bucket + '/' + k, 'POST', buf)
  guard(r.ok || r.status === 409, 'subida_' + r.status)
}
async function borrar(b, k) {
  const r = await api('object/' + b, 'DELETE', {prefixes:[k]})
  guard(r.ok, 'borrado_' + r.status)
  guard(await obtener(b, k, true) === null, 'persiste')
}
async function resolver({op, key, data}) {
  if (op === 'comprobar') { await privado(); return true }
  if (op === 'foto') {
    guard(writable && photo.test(key), 'foto_fuera_de_alcance')
    if (await obtener('fotos-clientes', key, true)) await borrar('fotos-clientes', key)
    return true
  }
  guard(file.test(key), 'ruta_fuera_de_alcance')
  if (op === 'leer') {
    const b = await obtener(bucket, key)
    return b === null ? null : b.toString('base64')
  }
  guard(writable, 'solo_lectura')
  if (op === 'guardar') {
    const b = Buffer.from(data,'base64')
    guard(b.length > 0 && b.length <= 48*1024*1024, 'tamano')
    await subir(key,b)
  } else if (op === 'vencer') await borrar(bucket,key)
  else throw Error('operacion')
  return true
}
async function main() {
  if (modo === 'inicializar' || modo === 'prueba') {
    await privado(modo === 'inicializar')
    const key = 'verificacion/' + randomUUID() + '.pdf'
    const buf = Buffer.from('%PDF-1.4\n% prueba privada sin fotos\n%%EOF\n')
    await subir(key,buf)
    try {
      const b = await obtener(bucket,key)
      guard(b && createHash('sha256').update(b).digest('hex') === createHash('sha256').update(buf).digest('hex'), 'verificacion')
      const r = await api('object/public/' + bucket + '/' + key, 'GET', undefined, true)
      guard([400,401,403,404].includes(r.status), 'acceso_publico')
    } finally { await borrar(bucket,key) }
    console.log('Archivo S3 privado verificado. Lectura pública denegada y prueba eliminada.')
    return
  }
  for await (const line of createInterface({input: process.stdin, crlfDelay: Infinity})) {
    let out
    if (!line.startsWith('{"op":')) continue
    try { out = {ok:true, value:await resolver(JSON.parse(line))} }
    catch (e) { out = {ok:false, code:/^[a-z_0-9]{1,40}$/.test(e.message) ? e.message : e.cause?.code || e.name || 'almacen'} }
    if (!process.stdout.write(JSON.stringify(out)+'\n')) await once(process.stdout,'drain')
  }
}
main().catch(e => {
  console.error('Error de almacenamiento', /^[a-z_0-9]{1,40}$/.test(e.message) ? e.message : 'conexion')
  process.exitCode=1
})
