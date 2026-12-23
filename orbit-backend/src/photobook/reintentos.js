// El coste de volver a descargar una foto no se multiplica por los tres diseños.
import { setTimeout as esperar } from 'node:timers/promises'
import { descargar, preparar } from './fotos.js'

const pausas = [2000, 6000]
const red = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND',
  'EPIPE', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH', 'FOTO_VACIA', 'EAGAIN'])

function clasificar(e, leyendo) {
  if (e.status) return [408, 425, 429, 500, 502, 503, 504].includes(e.status) ? 'HTTP_' + e.status : null
  const code = e.cause?.code || e.code
  if (red.has(code)) return code
  if (e.name === 'TimeoutError') return 'TIMEOUT'
  if (leyendo && e.name === 'TypeError' && ['fetch failed', 'terminated'].includes(e.message)) return 'RED'
  // Un JPEG truncado o un cuerpo HTML devuelto con HTTP 200 puede recuperarse
  // al pedir de nuevo los bytes. Los errores de validación no pasan por aquí.
  if (!leyendo && /premature|truncat|unexpected end|corrupt|unsupported image format|read error|bad seek|short read/i.test(e.message))
    return 'LECTURA'
  return null
}

export async function leerConReintentos(url, avisar, pausa = esperar) {
  for (let i = 0; ; i++) {
    let leyendo = true
    try {
      const bytes = await descargar(url)
      leyendo = false
      return await preparar(bytes)
    } catch (e) {
      const motivo = clasificar(e, leyendo)
      if (!motivo || i === pausas.length) {
        throw Object.assign(new Error('Foto no disponible', { cause: e }), {
          temporal: !!motivo && motivo !== 'LECTURA',
          motivo: motivo || (e.status ? 'HTTP_' + e.status : 'FOTO_INVALIDA'),
        })
      }
      await avisar(i + 2, motivo)
      await pausa(pausas[i])
    }
  }
}
