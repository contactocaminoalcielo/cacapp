import { createHmac, timingSafeEqual } from 'node:crypto'

const SIETE_DIAS = 7 * 24 * 3600
export function corteFamilia(p) {
  if (p?.tipo !== 'MEMORIAL' || !['APROBADO','PUBLICANDO','PUBLICADO'].includes(p.estado) ||
      (!p.aprobado_por && p.control_auto?.aprobado!==true) ||
      !p.archivo_path || !p.generado_en || !p.aprobado_en || !p.id || !p.servicio_id) return null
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

// Para las plantillas de WhatsApp. Dos bytes localizan candidatos, la firma
// comprueba el UUID completo, el pedido, el corte, el archivo y el vencimiento.
export function codigoFamilia(secret,p,now=Date.now()){
  if(!corteFamilia(p))return null
  const exp=Math.floor(now/1000)+SIETE_DIAS
  const bytes=Buffer.alloc(18)
  bytes.writeUInt16BE(parseInt(p.id.slice(-4),16))
  bytes.writeUInt32BE(exp,2)
  Buffer.from(firma(secret,p,exp),'base64url').copy(bytes,6,0,12)
  return bytes.toString('base64url')
}

export function leerCodigo(codigo,now=Date.now()){
  if(typeof codigo!=='string'||!/^[\w-]{24}$/.test(codigo))return null
  const b=Buffer.from(codigo,'base64url')
  const exp=b.readUInt32BE(2)
  if(exp*1000<=now||exp*1000>now+SIETE_DIAS*1000)return null
  return {sufijo:b.subarray(0,2).toString('hex'),emitido:(exp-SIETE_DIAS)*1000}
}

export function verificaCodigo(secret,p,codigo,now=Date.now()){
  const meta=leerCodigo(codigo,now)
  if(!meta||!corteFamilia(p))return false
  return timingSafeEqual(Buffer.from(codigo),Buffer.from(codigoFamilia(secret,p,meta.emitido)))
}
