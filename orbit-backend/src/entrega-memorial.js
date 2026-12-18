import { createHmac, timingSafeEqual } from 'node:crypto'

const SIETE_DIAS = 7 * 24 * 3600
export function corteFamilia(p) {
  if (p?.tipo !== 'MEMORIAL' || !['APROBADO','PUBLICANDO','PUBLICADO'].includes(p.estado) ||
      !p.aprobado_por || !p.archivo_path || !p.generado_en || !p.aprobado_en || !p.id || !p.servicio_id) return null
  const fecha = new Date(p.aprobado_en).getTime()
  return fecha >= new Date(p.generado_en).getTime() ? String(fecha) : null
}

function firma(secret, p, exp) {
  return createHmac('sha256', secret)
    .update(['familia-v1', p.servicio_id, p.id, corteFamilia(p), p.archivo_path, exp].join('|'))
    .digest('base64url')
}

const prefijo = (base,p) => `${base}/digitales/${p.id}/archivo?familia=`

export function enlaceFamilia(secret, base, p, now = Date.now()) {
  if (!corteFamilia(p)) return null
  const exp = Math.floor(now / 1000) + SIETE_DIAS
  return prefijo(base,p) + exp + '.' + firma(secret,p,exp)
}

export function accesoFamilia(secret, p, token, now = Date.now()) {
  if (!corteFamilia(p) || typeof token !== 'string' || !/^\d{10}\.[a-zA-Z0-9_-]{43}$/.test(token)) return false
  const [exp, recibida] = token.split('.')
  return Number(exp)*1000 > now && timingSafeEqual(Buffer.from(recibida), Buffer.from(firma(secret,p,exp)))
}

export function validarEnlace(secret, base, p, url) {
  return typeof url === 'string' && url.startsWith(prefijo(base,p)) &&
    accesoFamilia(secret,p,url.slice(prefijo(base,p).length))
}
