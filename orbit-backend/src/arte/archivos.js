import { access, constants, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { ErrorProveedor, MAX_BYTES_FOTO } from './proveedor.js'

// El navegador sólo intercambia identificadores opacos y no elige una URL.
export const idFoto = ruta => createHash('sha256').update(ruta).digest('hex')

export function destinoFoto(item, ruta, config, authorization) {
  const base = (config.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/?$/, '/')
  const publica = base + 'object/public/fotos-clientes/'
  const carpeta = item.compra ? 'compra-web/' + item.pedido_id : item.pedido_id
  const privada = `compras-recordatorios/${item.pedido_id}/fotos/`
  // Las fotos reutilizadas por la migración 220 pertenecen al mismo servicio,
  // aunque el archivo se subiera inicialmente para otra línea.
  if (ruta.startsWith(publica + carpeta + '/') &&
      /^(?:[a-z0-9_-]+\/)?[a-z0-9_-]+\.[a-z0-9]+$/i.test(ruta.slice((publica + carpeta + '/').length))) {
    return { url: ruta, headers: {} }
  }
  if (item.compra && authorization && ruta.startsWith(privada) &&
      /^[a-z0-9_-]+\.[a-z0-9]+$/i.test(ruta.slice(privada.length))) {
    // Aplican los mismos permisos de Storage de quien abrió la compra.
    const headers = { Authorization: authorization }
    if (config.STORAGE_ANON_KEY) headers.apikey = config.STORAGE_ANON_KEY
    return { url: base + 'object/authenticated/evidencias/' + ruta, headers }
  }
  throw new ErrorProveedor('La foto no pertenece al almacenamiento de este pedido. Revisa la foto del recordatorio.')
}

export async function leerFoto(item, ruta, config, authorization, fetchImpl = fetch) {
  const { url, headers } = destinoFoto(item, ruta, config, authorization)
  try {
    const respuesta = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    if (!respuesta.ok || Number(respuesta.headers.get('content-length')) > MAX_BYTES_FOTO) {
      await respuesta.body?.cancel()
      throw new Error()
    }
    const partes = []
    let total = 0
    for await (const parte of respuesta.body) {
      total += parte.length
      if (total > MAX_BYTES_FOTO) throw new Error()
      partes.push(parte)
    }
    return Buffer.concat(partes)
  } catch {
    throw new ErrorProveedor('No se pudo descargar la foto. Verifica los permisos y el límite de 25 MB.')
  }
}

// Directorio fuera de la raíz web. Los nombres son UUID generados en servidor.
export function almacenamiento(config) {
  const dir = config.ARTE_DATA_DIR || '/data/arte'
  return {
    async preparar() {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await access(dir, constants.W_OK)
    },
    async guardar(id, jpeg) { await writeFile(join(dir, id + '.jpg'), jpeg, { flag: 'wx', mode: 0o600 }) },
    leer(id) { return readFile(join(dir, id + '.jpg')) },
  }
}
