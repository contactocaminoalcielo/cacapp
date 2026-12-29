import { randomUUID } from 'node:crypto'
import { autorizaIG, permisosYT } from './ig-permisos.js'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const prefijo = 'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/'

// Los productos y la visibilidad salen del servidor, nunca de las URLs que entrega el portal.
export function validarDecision(payload, items, declinados) {
  const a = payload.autorizacion
  if (!['1.4','1.5'].includes(a?.politica_version) || a.aceptada !== true || a.uso_fotos !== true) return null
  const activos = items.filter(i => i.digital_fotos && !declinados.has(String(i.sr_id)))
  const ig = activos.some(i => i.memorial_ig)
  const tipos = ['VIDEO','SHORT'].filter(t => activos.some(i => i.youtube_tipo === t))
  const publico = activos.filter(i => tipos.includes(i.youtube_tipo)).every(i => i.youtube_publico === true)
  const yt = tipos.length > 0
  if (!activos.length || a.modalidad_memorial !== (ig ? 'INSTAGRAM' : null) ||
      a.modalidad_youtube !== (yt ? (publico ? 'PUBLICO' : 'OCULTO') : null) ||
      a.memorial_instagram !== ig || ig !== autorizaIG(payload, items, declinados) ||
      a.youtube_publico !== (yt && publico) || a.youtube_oculto !== (yt && !publico) ||
      JSON.stringify(a.piezas_youtube) !== JSON.stringify(tipos) ||
      permisosYT(payload,items,declinados).length !== tipos.length) return null
  const productos = activos.map(i => [String(i.sr_id), i.recordatorio.solo_nombre || i.recordatorio.requiere_imagen===false ? 0 : Number(i.recordatorio.max_fotos || 0)]).sort()
  if (productos.some(([id,n]) => !uuid.test(id) || !Number.isInteger(n) || n<0 || n>40)) return null
  return {productos,ig:a.modalidad_memorial,yt:a.modalidad_youtube,tipos,version:a.politica_version}
}

// Un permiso temporal por servicio. No es una autorización de publicación ni marca recibido el pedido.
export async function prepararCarga(db, servicio, cliente, decision) {
  const archivos = Object.fromEntries(decision.productos.map(([id,n]) => [id,Array.from({length:n},()=>randomUUID())]))
  const pase = randomUUID()
  await db.query(`INSERT INTO public.permiso_carga_digital(servicio_id,cliente_id,pase,decision,archivos)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT(servicio_id) DO UPDATE SET creado=now(),
    cliente_id=excluded.cliente_id,pase=excluded.pase,decision=excluded.decision,archivos=excluded.archivos`,
    [servicio,cliente,pase,decision,archivos])
  return {ok:true,pase,archivos}
}

export async function comprobarCarga(db, servicio, cliente, decision, pase, entradas) {
  if (typeof pase !== 'string' || !uuid.test(pase)) return false
  const {rows:[registro]} = await db.query(`SELECT archivos FROM public.permiso_carga_digital c
    WHERE servicio_id=$1 AND pase=$2 AND decision=$3::jsonb AND cliente_id IS NOT DISTINCT FROM $4
      AND creado > now()-interval '2 hours' AND NOT EXISTS (
        SELECT 1 FROM public.autorizaciones_datos a WHERE a.accion='REVOCA' AND a.created_at>=c.creado
          AND (a.servicio_id=c.servicio_id OR (a.servicio_id IS NULL AND a.cliente_id=c.cliente_id)))
    FOR UPDATE OF c`,[servicio,pase,decision,cliente])
  if (!registro) return false
  return decision.productos.every(([id,n]) => {
    const urls = entradas.get(id)?.urls ?? []
    return Array.isArray(urls) && urls.length === n && urls.every((u,i) => {
      const archivo = registro.archivos[id]?.[i]
      const raiz = prefijo+servicio+'/'+id+'/'+archivo+'.'
      return !!archivo && typeof u === 'string' && u.startsWith(raiz) && ['jpg','png','webp','heic'].includes(u.slice(raiz.length))
    })
  })
}
