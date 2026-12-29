import { destinoFoto } from './archivos.js'
import { tipoArte } from './catalogo.js'

// v1: enviar esta foto completa a OpenAI para crear con IA un borrador de
// esta pieza. La familia confirma el permiso de las personas que aparecen
// en la foto. Sin marcar la casilla, el equipo prepara el diseño sin IA.
const VERSION = 'v1'

export function servicioNuevo(creado, config) {
  const desde = config.ARTE_IA_FAMILIA_DESDE
  if (!creado || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(desde)) return false
  const alta = new Date(creado).getTime()
  return alta >= Date.parse(desde) && alta <= Date.now() + 60_000
}

function apto(i) {
  const r = i.recordatorio
  return tipoArte(r?.nombre) && r.requiere_imagen && !r.solo_nombre && r.max_fotos === 1 &&
    ['PENDIENTE', 'EN_PROCESO'].includes(i.estado) &&
    !i.imagenes_cliente_urls?.length && !i.imagen_cliente_url
}

export async function ofrecerArte(db, items, servicio, config) {
  if (!servicio.mascota?.trim() || !servicioNuevo(servicio.created_at, config)) return
  const ids = items.filter(apto).map(i => i.sr_id)
  if (!ids.length) return
  // Un pedido reabierto, una programación cancelada o un arte anterior
  // no deben presentarse como una invitación a generar otro borrador.
  const { rows } = await db.query(`SELECT i.id FROM public.servicio_recordatorios i
    WHERE i.servicio_id=$1 AND i.id=ANY($2::uuid[])
      AND NOT EXISTS (SELECT 1 FROM public.arte_permisos p WHERE p.servicio_item_id=i.id)
      AND NOT EXISTS (SELECT 1 FROM public.arte_versiones v WHERE v.servicio_item_id=i.id)
      AND coalesce((SELECT a.estado FROM public.arte_programas a WHERE a.servicio_item_id=i.id
        ORDER BY a.creado_en DESC LIMIT 1), 'PENDIENTE')='PENDIENTE'`, [servicio.id,ids])
  for (const i of items) if (rows.some(r => r.id === i.sr_id)) i.arte_ia = VERSION
}

// Antes de que la entrega escriba en cada línea, comprobar de nuevo bajo
// bloqueo que seguimos recibiendo su primera foto. Un reemplazo nunca dispara.
export async function primerasFotos(db, servicioId, items, recordatorios, declinados) {
  const ids = items.filter(i => apto(i) && !declinados.has(i.sr_id) &&
    recordatorios.filter(r => String(r.sr_id) === i.sr_id).length === 1).map(i => i.sr_id)
  if (!ids.length) return []
  const { rows } = await db.query(`SELECT id,recordatorio_id FROM public.servicio_recordatorios
    WHERE servicio_id=$1 AND id=ANY($2::uuid[]) AND estado IN ('PENDIENTE','EN_PROCESO')
      AND origen IS DISTINCT FROM 'REMOVIDO' AND coalesce(cardinality(imagenes_cliente_urls),0)=0
      AND imagen_cliente_url IS NULL ORDER BY id FOR UPDATE`, [servicioId, ids])
  return items.filter(i => rows.some(r => r.id === i.sr_id && r.recordatorio_id === i.recordatorio.id))
}

// Guardar tanto la aceptación como la negativa en la transacción de la
// entrega. Nunca recuperar autorizaciones antiguas para iniciar un cobro.
export async function registrarPermisos(db, servicio, clienteId, items, entradas, config) {
  const permisos = new Map()
  for (const i of items) {
    const { urls, arte_ia: a } = entradas.get(i.sr_id) || {}
    if (!Array.isArray(urls) || urls.length !== 1 || typeof urls[0] !== 'string' ||
        a?.version !== VERSION || typeof a.autorizo !== 'boolean' || a.url !== urls[0] ||
        !a.url.includes(`/${servicio.id}/${i.sr_id}/`)) continue
    try { destinoFoto({ pedido_id: servicio.id }, a.url, config) } catch { continue }
    const { rows: [p] } = await db.query(`INSERT INTO public.arte_permisos
      (servicio_item_id,servicio_id,cliente_id,foto,revision,version,autorizado)
      SELECT i.id,s.id,$3,$4,public.arte_revision(i.recordatorio_id,s.mascota_id,m.nombre,i.datos_cliente),$5,$6
      FROM public.servicio_recordatorios i JOIN public.servicios s ON s.id=i.servicio_id
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      WHERE i.id=$1 AND s.id=$2 AND i.imagenes_cliente_urls=ARRAY[$4]::text[]
        AND i.imagen_cliente_url=$4 AND i.recordatorio_id=$7 AND i.estado='EN_PROCESO'
      ON CONFLICT (servicio_item_id) DO NOTHING RETURNING id`,
    [i.sr_id,servicio.id,clienteId,a.url,VERSION,a.autorizo,i.recordatorio.id])
    if (p && a.autorizo && servicioNuevo(servicio.created_at, config)) permisos.set(i.sr_id,p.id)
  }
  return permisos
}

export async function permisoFamilia(db, item) {
  if (item.compra) return null
  const { rows: [p] } = await db.query(`SELECT id, servicio_id, autorizado, revision, foto
    FROM public.arte_permisos WHERE servicio_item_id=$1`, [item.id])
  return p || null
}

export function permisoVigente(item, p) {
  return p?.autorizado && item.pedido_id === p.servicio_id && item.revision === p.revision &&
    item.fotos.length === 1 && item.fotos[0].ruta === p.foto && item.imagen_cliente_url === p.foto
}

export async function sinRevocacion(db, permisoId) {
  const { rows: [p] } = await db.query(`SELECT 1 FROM public.arte_permisos p
    WHERE p.id=$1 AND p.autorizado AND NOT EXISTS (
      SELECT 1 FROM public.autorizaciones_datos a WHERE a.accion='REVOCA' AND a.created_at>=p.creado_en
        AND (a.servicio_id=p.servicio_id OR (a.servicio_id IS NULL AND a.cliente_id=p.cliente_id)))`, [permisoId])
  return !!p
}
