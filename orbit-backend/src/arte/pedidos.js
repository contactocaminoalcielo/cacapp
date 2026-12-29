import { tipoArte, dedicatoriaCliente } from './catalogo.js'
import { idFoto } from './archivos.js'
import { permisoFamilia, permisoVigente, servicioNuevo, sinRevocacion } from './familia.js'
import { adelantarArte } from '../noche/urgencias.js'

export const uuid = valor => typeof valor === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(valor)
export class ErrorArte extends Error {
  constructor(status, mensaje) { super(mensaje); this.status = status }
}
export function exigir(condicion, mensaje, status = 422) {
  if (!condicion) throw new ErrorArte(status, mensaje)
}

export async function transaccion(pool, fn) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query("SET LOCAL lock_timeout = '4s'")
    const resultado = await fn(db)
    await db.query('COMMIT')
    return resultado
  } catch (e) {
    await db.query('ROLLBACK').catch(() => {})
    throw e
  } finally { db.release() }
}

const servicio = `
  i.imagenes_cliente_urls AS urls, i.imagen_cliente_url, r.nombre AS producto, p.created_at AS alta,
  p.fecha_imagenes_recibidas IS NOT NULL AS recibido
  FROM public.servicio_recordatorios i
  JOIN public.servicios p ON p.id=i.servicio_id
  JOIN public.recordatorios r ON r.id=i.recordatorio_id
  JOIN public.mascotas m ON m.id_mascota=p.mascota_id
  WHERE i.id=$1 AND i.origen IS DISTINCT FROM 'REMOVIDO' AND i.estado <> 'NA' AND p.estado <> 'CANCELADO'`
const compra = `
  i.imagenes_urls AS urls, i.nombre AS producto, true AS recibido
  FROM public.compra_recordatorio_items i
  JOIN public.compras_recordatorios p ON p.id=i.compra_id
  JOIN public.recordatorios r ON r.id=i.recordatorio_id
  JOIN public.mascotas m ON m.id_mascota=p.mascota_id
  WHERE i.id=$1 AND p.anulada_en IS NULL`

export async function cargarItem(db, origen, id, bloquear = false) {
  exigir(['servicio','compra'].includes(origen) && uuid(id), 'Recordatorio inválido.', 400)
  const esCompra = origen === 'compra'
  const { rows: [fila] } = await db.query(`
    SELECT i.id, p.id AS pedido_id, i.estado, m.nombre, p.mascota_id, i.recordatorio_id,
           i.datos_cliente, r.max_fotos,
           public.arte_revision(i.recordatorio_id,p.mascota_id,m.nombre,i.datos_cliente) AS revision,
           ${esCompra ? compra : servicio}
       AND r.requiere_imagen AND NOT coalesce(r.solo_nombre,false)
       ${bloquear ? 'FOR UPDATE OF i' : ''}`, [id])
  const tipo = tipoArte(fila?.producto)
  exigir(tipo, 'No se encontró un cojín o cristal activo en este pedido.', 404)
  const rutas = fila.urls?.length ? fila.urls : [fila.imagen_cliente_url]
  return {
    ...fila, tipo, compra: esCompra, columna: esCompra ? 'compra_item_id' : 'servicio_item_id',
    editable: ['PENDIENTE','EN_PROCESO'].includes(fila.estado),
    fotos: rutas.filter(Boolean).map(ruta => ({ ruta, id: idFoto(ruta) })),
    dedicatoria: tipo === 'cristal' ? dedicatoriaCliente(fila.datos_cliente) : '',
  }
}

export const vigente = (item, v) => v.revision === item.revision && v.tipo === item.tipo &&
  item.fotos.some(f => f.ruta === v.foto)

export async function versionesItem(db, item) {
  // Al reiniciar el contenedor no se vuelve a cobrar una edición interrumpida.
  await db.query(`UPDATE public.arte_versiones
    SET estado='ERROR', error='El proceso se interrumpió. Verifica el consumo antes de generar otra versión.'
    WHERE ${item.columna}=$1 AND estado='GENERANDO' AND coalesce(intento_en,creado_en) < now() - interval '8 minutes'`, [item.id])
  const { rows } = await db.query(`SELECT * FROM public.arte_versiones WHERE ${item.columna}=$1 ORDER BY numero DESC`, [item.id])
  return rows
}

export async function historial(db, item, configurado, portal, config) {
  const versiones = await versionesItem(db, item)
  const permiso = await permisoFamilia(db, item)
  const revocado = permiso?.autorizado && !await sinRevocacion(db, permiso.id)
  const denegado = permiso?.autorizado === false || !!revocado
  const programa = item.compra ? null : (await db.query(`SELECT estado, estilo, error FROM public.arte_programas
    WHERE servicio_item_id=$1 ORDER BY creado_en DESC LIMIT 1`, [item.id])).rows[0]
  const pendiente = portal && !permiso && puedeProgramar(item, versiones)
  const reserva = versiones.find(v => v.estado==='EN_COLA')
  const turno = reserva && (await db.query(`SELECT estado, motivo, datos @> '{"urgente":true}' AS urgente
    FROM public.studio_noche_piezas WHERE servicio_id=$1 AND item_id=$2 AND tipo IN ('COJIN','CRISTAL')`,
    [item.pedido_id,reserva.id])).rows[0]
  return {
    tipo: item.tipo, nombre: item.nombre, dedicatoria: item.dedicatoria, revision: item.revision,
    editable: item.editable, configurado: configurado && !denegado, fotos: item.fotos.map(({ id }) => ({ id })),
    permiso_familia: denegado ? false : permisoVigente(item, permiso) ? true : null,
    familia_automatica: pendiente && !programa && servicioNuevo(item.alta, config),
    programa: programa || null,
    programable: pendiente && programa?.estado !== 'PENDIENTE',
    versiones: versiones.map(v => ({
      id: v.id, numero: v.numero, estado: v.estado, foto_id: idFoto(v.foto), estilo: v.estilo,
      nombre: v.nombre, dedicatoria: v.dedicatoria, error: v.error, vigente: vigente(item, v),
      autorizacion: v.autorizacion, evidencia: v.evidencia, creado_en: v.creado_en,
      ...(reserva===v && turno ? { urgente:turno.urgente, espera:turno.estado==='PENDIENTE' ? turno.motivo : null } : {}),
    })),
  }
}

export function puedeProgramar(item, versiones) {
  return !item.compra && item.editable && !item.recibido && !item.fotos.length &&
    item.max_fotos === 1 && !versiones.length && !!item.nombre?.trim()
}

export function validarEstilo(item, b) {
  const validos = item.tipo === 'cojin' ? ['dorado','floral'] : ['natural','estudio']
  exigir(validos.includes(b.estilo), 'El estilo no corresponde al producto.')
  exigir(b.permiso_ia === true, 'Confirma la autorización para el uso de IA.')
  exigir(b.revision === item.revision, 'Cambió el pedido. Vuelve a consultarlo.', 409)
}

export function explicacion(s) {
  exigir(typeof s === 'string' && s.trim().length >= 5 && s.trim().length <= 500 && !s.includes('\0'),
    'Documenta la autorización o motivo con entre 5 y 500 caracteres.')
  return s.trim()
}

export function textos(item, b) {
  exigir(typeof b.nombre === 'string' && b.nombre.trim() && b.nombre.length <= 80 && !/[\u0000-\u001f]/.test(b.nombre),
    'Indica el nombre de la mascota en una línea de hasta 80 caracteres.')
  const dedicatoria = item.tipo === 'cristal' ? b.dedicatoria ?? '' : ''
  exigir(typeof dedicatoria === 'string' && dedicatoria.length <= 600 && !dedicatoria.includes('\0'),
    'Revisa la dedicatoria. Admite hasta 600 caracteres.')
  return [b.nombre.trim(), dedicatoria.trim()]
}

export async function evento(db, id, accion, actor, motivo = null) {
  await db.query(`INSERT INTO public.arte_eventos (version_id,accion,actor,motivo) VALUES ($1,$2,$3,$4)`,
    [id, accion, actor, motivo])
}

export async function cambiarVersion(db, item, versiones, id, b, actor) {
  const v = versiones.find(v => v.id === id)
  exigir(v, 'Versión no encontrada.', 404)
  if (b.accion==='adelantar') {
    exigir(v.estado==='EN_COLA' && !v.intento_en && v.permiso_ia && item.editable && item.recibido && vigente(item,v),
      'Revisa la foto y la versión vigente antes de adelantar el diseño.',409)
    const permiso=await permisoFamilia(db,item)
    exigir(!permiso || (permisoVigente(item,permiso) && await sinRevocacion(db,permiso.id)),
      'La familia no autorizó IA para esta foto.',403)
    exigir(await adelantarArte(db,item,id,actor),
      'La pieza ya está en preparación o el turno no está disponible. Actualiza su estado.',409)
    return {id}
  }
  if (b.accion==='descartar' && v.estado==='EN_COLA' && item.editable) {
    const {rowCount}=await db.query(`UPDATE public.studio_noche_piezas
      SET estado='REVISION',motivo='Solicitud retirada antes de la edición.',agente='Producción',
      actualizado_en=now(),continuar=false,actor=$3
      WHERE servicio_id=$1 AND item_id=$2 AND estado IN ('COLA','PENDIENTE')`,[item.pedido_id,id,actor])
    exigir(rowCount,'Ya empezó la preparación. Actualiza el estado antes de continuar.',409)
    await evento(db,id,'DESCARTAR',actor,explicacion(b.motivo))
    await db.query("UPDATE public.arte_versiones SET estado='ERROR',error='Solicitud retirada antes de generar.' WHERE id=$1",[id])
    await db.query('DELETE FROM public.studio_noche_fuentes WHERE version_id=$1',[id])
    return {id}
  }
  exigir(item.editable && ['BORRADOR','SELECCIONADO','APROBADO'].includes(v.estado),
    'Esta versión ya no permite cambios.', 409)
  if (b.accion === 'descartar') {
    await evento(db, id, 'DESCARTAR', actor, explicacion(b.motivo))
    await db.query("UPDATE public.arte_versiones SET estado='DESCARTADO' WHERE id=$1", [id])
    return { id }
  }
  exigir(vigente(item,v), 'Cambió el pedido o la foto. Actualiza las versiones.', 409)
  exigir(!versiones.some(x => ['EN_COLA','GENERANDO','APROBADO'].includes(x.estado)),
    'Ya existe una versión aprobada o en proceso.', 409)
  switch (b.accion) {
    case 'corregir': {
      const [nombre, mensaje] = textos(item, b)
      exigir(nombre !== v.nombre || mensaje !== v.dedicatoria, 'Los textos siguen iguales.')
      const { rows: [nueva] } = await db.query(`INSERT INTO public.arte_versiones
        (servicio_item_id, compra_item_id, numero, base_id, anterior_id, tipo, estilo, modelo,
         foto, eleccion, motivo, permiso_ia, revision, nombre_pedido, nombre, dedicatoria, estado, creado_por)
        SELECT servicio_item_id, compra_item_id, $2, base_id, id, tipo, estilo, modelo, foto, eleccion,
               motivo, permiso_ia, revision, nombre_pedido, $3, $4, 'BORRADOR', $5
          FROM public.arte_versiones WHERE id=$1 RETURNING id`,
      [id, versiones[0].numero + 1, nombre, mensaje, actor])
      await evento(db, nueva.id, 'CORREGIR', actor)
      return nueva
    }
    case 'seleccionar':
      exigir(v.estado === 'BORRADOR', 'Vuelve a consultar el estado del diseño.', 409)
      for (const otra of versiones.filter(x => x.estado === 'SELECCIONADO')) {
        await db.query("UPDATE public.arte_versiones SET estado='BORRADOR' WHERE id=$1", [otra.id])
        await evento(db, otra.id, 'DESELECCIONAR', actor)
      }
      await db.query("UPDATE public.arte_versiones SET estado='SELECCIONADO' WHERE id=$1", [id])
      await evento(db, id, 'SELECCIONAR', actor)
      break
    case 'aprobar':
      exigir(v.estado === 'SELECCIONADO' && b.revisado === true &&
        ['CLIENTE','INTERNA'].includes(b.autorizacion), 'Selecciona, revisa y documenta la aprobación.')
      await db.query(`UPDATE public.arte_versiones SET estado='APROBADO', autorizacion=$2, evidencia=$3,
        aprobado_por=$4, aprobado_en=now() WHERE id=$1`, [id, b.autorizacion, explicacion(b.evidencia), actor])
      await evento(db, id, 'APROBAR', actor)
      await db.query(`UPDATE public.studio_noche_piezas SET estado='LISTO',agente='Producción',
        motivo='Diseño revisado y aprobado para impresión.',actor=$3,actualizado_en=now()
        WHERE servicio_id=$1 AND item_id=$2 AND estado IN ('LISTO','REVISION')`,[item.pedido_id,v.base_id,actor])
      break
    default: throw new ErrorArte(400, 'Acción desconocida.')
  }
  return { id }
}
