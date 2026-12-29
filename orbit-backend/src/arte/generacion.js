import { randomUUID } from 'node:crypto'
import { encolar } from '../noche/cola.js'
import { adelantarArte } from '../noche/urgencias.js'
import { readFileSync } from 'node:fs'
import { ErrorProveedor, MODELO_ARTE, editarFoto } from './proveedor.js'
import { almacenamiento, leerFoto, destinoFoto } from './archivos.js'
import { permisoFamilia, permisoVigente, servicioNuevo, sinRevocacion } from './familia.js'
import {
  cargarItem, ErrorArte, exigir, evento, explicacion, puedeProgramar, textos, transaccion,
  uuid, validarEstilo, versionesItem, vigente,
} from './pedidos.js'

// La clave dedicada se monta sólo en la API, fuera de la imagen y del .env.
// Al retirarla se interrumpen las nuevas solicitudes sin reiniciar Orbit.
function claveArte(config) {
  if (!config.ARTE_OPENAI_API_KEY_FILE) return config.ARTE_OPENAI_API_KEY?.trim()
  try {
    return readFileSync(config.ARTE_OPENAI_API_KEY_FILE, 'utf8').trim()
  } catch {
    return ''
  }
}

export const activo = config => config.ARTE_IA_ACTIVA === 'true' && !!claveArte(config)
export const automatico = config => activo(config) && config.ARTE_IA_PORTAL === 'true'

function limite(valor, respaldo) {
  const n = Number(valor ?? respaldo)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

export async function comprobarCupo(db, item, config) {
  // El bloqueo dura sólo hasta confirmar la reserva, nunca durante la edición.
  await db.query("SELECT pg_advisory_xact_lock(hashtext('orbit.arte.cupo'))")
  const { rows: [uso] } = await db.query(`SELECT count(*) AS total,
     count(*) FILTER (WHERE ${item.columna}=$1) AS linea,
     count(*) FILTER (WHERE estado='GENERANDO' AND creado_en>now()-interval '8 minutes') AS activos
    FROM public.arte_versiones v WHERE solicitud_id IS NOT NULL AND estado<>'EN_COLA'
      AND (intento_en IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM public.studio_noche_piezas n WHERE n.item_id=v.id::text AND n.tipo IN ('COJIN','CRISTAL')))
      AND coalesce(intento_en,creado_en)>now()-interval '24 hours'`, [item.id])
  exigir(uso.total < limite(config.ARTE_LIMITE_DIARIO, 20) && uso.linea < limite(config.ARTE_LIMITE_ITEM, 4),
    'Se alcanzó el límite de generaciones en 24 horas. Revisa las versiones existentes.', 429)
  exigir(uso.activos < 3, 'Hay tres diseños en proceso. Espera a que terminen.', 429)
}

// Reserva idempotente con bloqueo de la línea. La clave de una programación es
// el UUID de la autorización. El navegador genera una nueva por acción manual.
export async function reservar(db, item, versiones, b, actor, config, auth, portal = false, permisoId = null) {
  exigir(uuid(b.solicitud_id), 'Falta identificar la solicitud.')
  const previa = versiones.find(x => x.solicitud_id === b.solicitud_id)
  if (previa) return { id: previa.id }
  exigir(activo(config), 'La edición con IA no está habilitada en el servidor.', 503)
  exigir(item.editable && item.recibido, 'El pedido no está abierto para diseño o faltan las fotos.', 409)
  const permiso = await permisoFamilia(db, item)
  exigir(permiso?.autorizado !== false && (!permiso || await sinRevocacion(db, permiso.id)),
    'La familia no autorizó IA. Prepara el diseño manualmente.', 403)
  if (portal && (permiso || permisoId)) {
    exigir(permisoVigente(item, permiso) && permiso.id === permisoId,
      'Cambió la foto o la autorización de la familia.', 409)
  }
  // Dos pestañas pueden tener distintas claves de solicitud. Incluso si la
  // primera terminó, no cobrar la segunda sin que haya visto la nueva versión.
  exigir((b.ultima_version ?? null) === (versiones[0]?.id ?? null),
    'Hay otra versión más reciente. Vuelve a consultar antes de generar.', 409)
  exigir(!versiones.some(v => ['EN_COLA','GENERANDO','APROBADO'].includes(v.estado)),
    'Ya hay una edición en curso o un arte aprobado.', 409)
  validarEstilo(item, b)
  const [nombre, dedicatoria] = textos(item, b)
  const foto = item.fotos.find(f => f.id === b.foto_id)?.ruta
  exigir(foto, 'La foto ya no pertenece al recordatorio. Actualiza el pedido.', 409)
  destinoFoto(item, foto, config, auth)
  exigir(['CLIENTE','INTERNA'].includes(b.eleccion), 'Confirma quién eligió la foto.')
  const motivo = b.eleccion === 'INTERNA' ? explicacion(b.motivo) : null
  const noche = config.STUDIO_NOCHE_UNICA === 'true'
  if (!noche) await comprobarCupo(db, item, config)
  const id = randomUUID()
  await db.query(`INSERT INTO public.arte_versiones
    (id, ${item.columna}, numero, solicitud_id, base_id, tipo, estilo, modelo, foto, eleccion, motivo,
     permiso_ia, revision, nombre_pedido, nombre, dedicatoria, estado, creado_por, permiso_id)
    VALUES ($1,$2,$3,$4,$1,$5,$6,$7,$8,$9,$10,true,$11,$12,$13,$14,$17,$15,$16)`,
  [id, item.id, (versiones[0]?.numero || 0) + 1, b.solicitud_id, item.tipo, b.estilo, MODELO_ARTE,
    foto, b.eleccion, motivo, item.revision, item.nombre, nombre, dedicatoria, actor, permisoId,noche?'EN_COLA':'GENERANDO'])
  await evento(db, id, !actor ? 'GENERAR_FAMILIA' : portal ? 'GENERAR_PORTAL' : 'GENERAR', actor)
  if (noche) {
    // La sesión sirve sólo para leer la evidencia privada ahora. Nunca se encola.
    const privada = item.compra && foto.startsWith('compras-recordatorios/')
    if (privada) await db.query('INSERT INTO public.studio_noche_fuentes(version_id,foto) VALUES($1,$2)',
      [id,await leerFoto(item,foto,config,auth)])
    await encolar(db,[{servicio_id:item.pedido_id,origen:item.compra?'compra':'servicio',
      tipo:item.tipo.toUpperCase(),item_id:id,agente:'Arte personalizado',
      datos:{linea:item.id,version:id,portal,privada,permiso:permiso?.id}}])
    if (!portal && actor && b.urgente===true) {
      exigir(await adelantarArte(db,item,id,actor),
        'El turno está pausado o no está disponible. Revisa el turno antes de generar.',409)
    }
    return {id}
  }
  return { id, trabajo: { id, item, foto, estilo: b.estilo, portal, permiso: permiso?.id } }
}

export async function ejecutarEdicion({ pool, config, archivos = almacenamiento(config),
  editar = editarFoto, descargar = leerFoto }, trabajo, auth) {
  const { id, foto, item, estilo } = trabajo
  try {
    await archivos.preparar()
    const bytes = await descargar(item, foto, config, auth)
    const actual = await cargarItem(pool, item.compra ? 'compra' : 'servicio', item.id)
    exigir(actual.editable && actual.recibido && vigente(actual, { ...item, foto }),
      'La foto o los datos cambiaron antes de la edición. Revisa el pedido.')
    if (trabajo.portal) exigir(automatico(config) && actual.fotos.length === 1 && actual.max_fotos === 1 &&
      actual.pedido_id === item.pedido_id && (!actual.imagen_cliente_url || actual.imagen_cliente_url === foto),
    'La elección de foto cambió o se desactivó la generación automática.')
    if (trabajo.permiso) exigir(await sinRevocacion(pool, trabajo.permiso),
      'La autorización de la familia ya no está vigente.')
    const jpeg = await editar({ tipo: item.tipo, estilo, foto: bytes, apiKey: claveArte(config) })
    await archivos.guardar(id, jpeg)
    await pool.query("UPDATE public.arte_versiones SET estado='BORRADOR' WHERE id=$1 AND estado='GENERANDO'", [id])
  } catch (e) {
    const error = e instanceof ErrorProveedor || e instanceof ErrorArte ? e.message :
      'No se pudo finalizar la edición. Verifica la configuración y el consumo antes de reintentar.'
    await pool.query("UPDATE public.arte_versiones SET estado='ERROR',error=$2 WHERE id=$1 AND estado='GENERANDO'", [id, error])
  }
}

export async function programar(db, item, versiones, b, actor, config) {
  exigir(automatico(config) && puedeProgramar(item, versiones) && !await permisoFamilia(db, item),
    'Solo se puede programar antes de recibir una única foto por el portal.', 409)
  validarEstilo(item, b)
  await db.query(`INSERT INTO public.arte_programas
    (servicio_item_id,servicio_id,mascota_id,nombre,recordatorio_id,estilo,evidencia,creado_por)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [item.id,item.pedido_id,item.mascota_id,item.nombre,
    item.recordatorio_id,b.estilo,explicacion(b.evidencia),actor])
}

export async function cancelar(db, item, actor) {
  exigir(!item.compra, 'Las compras se generan manualmente.')
  const { rowCount } = await db.query(`UPDATE public.arte_programas
    SET estado='CANCELADO',cerrado_en=now(),cerrado_por=$2
    WHERE servicio_item_id=$1 AND estado='PENDIENTE'`, [item.id, actor])
  exigir(rowCount, 'Esta programación ya no está pendiente.', 409)
}

async function reservarPortal(db, servicioId, id, programa, recibida, permisoId, config) {
  const item = await cargarItem(db, 'servicio', id, true)
  const { rows: [p] } = await db.query(`SELECT a.*, (per.activo AND rol.nombre IN ('PRODUCTOR','COORDINADOR','ADMIN')) AS autorizado
    FROM public.arte_programas a LEFT JOIN public.personal per ON per.id=a.creado_por
    LEFT JOIN public.roles_personal rol ON rol.id=per.rol_principal_id
    WHERE a.servicio_item_id=$1 ORDER BY a.creado_en DESC LIMIT 1 FOR UPDATE OF a`, [id])
  // Una cancelación o un responsable inactivo no habilitan un segundo
  // camino de cobro. Si ya se programó, conservar el estilo elegido.
  if (p || programa) {
    exigir(p && p.id === programa?.id && p.estado === 'PENDIENTE' && p.autorizado &&
      p.servicio_id === item.pedido_id && p.mascota_id === item.mascota_id && p.nombre === item.nombre &&
      p.recordatorio_id === item.recordatorio_id, 'La programación cambió. Revisa el pedido.')
  } else {
    exigir(permisoId && servicioNuevo(item.alta, config), 'Falta la autorización de la familia.')
  }
  const versiones = await versionesItem(db, item)
  exigir(automatico(config) && !versiones.length && item.max_fotos === 1 &&
    item.pedido_id === servicioId && item.fotos.length === 1 && recibida &&
    item.fotos[0].ruta === recibida && recibida.includes(`/${item.pedido_id}/${item.id}/`),
  'Cambió la autorización, el pedido o la elección de foto. Genera manualmente tras revisar.')
  const resultado = await reservar(db, item, versiones, {
    solicitud_id: p?.id ?? permisoId, estilo: p?.estilo ?? (item.tipo === 'cojin' ? 'dorado' : 'natural'),
    foto_id: item.fotos[0].id, nombre: item.nombre,
    dedicatoria: item.dedicatoria, eleccion: 'CLIENTE', permiso_ia: true, revision: item.revision,
  }, p?.creado_por ?? null, config, null, true, permisoId)
  if (p) await db.query("UPDATE public.arte_programas SET estado='PROCESADO',cerrado_en=now() WHERE id=$1", [p.id])
  return resultado.trabajo
}

// En modo nocturno se reserva en la misma transacción que la entrega.
// Sin esa opción se conserva el procesamiento posterior al COMMIT.
export async function alRecibirFotos(deps, servicioId, items, entradas, declinados, permisos = new Map()) {
  const { pool, config } = deps
  const { rows } = await pool.query(`SELECT id,servicio_item_id FROM public.arte_programas
    WHERE servicio_id=$1 AND estado='PENDIENTE'`, [servicioId])
  const programas = new Map(rows.map(p => [p.servicio_item_id, p]))
  const trabajos = []
  for (const id of new Set([...programas.keys(), ...permisos.keys()])) {
    const p = programas.get(id)
    const previo = items.find(i => i.sr_id === id)
    const entrada = entradas.get(id)
    const urls = entrada?.urls
    const nueva = previo && !previo.imagenes_cliente_urls?.length && !previo.imagen_cliente_url &&
      !declinados.has(id) && Array.isArray(urls) && urls.length === 1 && urls[0]
    try {
      // Sólo la PWA anterior omite el campo. Una negativa, versión desconocida,
      // URL distinta o constancia fallida siempre prevalecen sobre el programa.
      exigir(entrada?.arte_ia === undefined || permisos.has(id),
        'No consta el permiso de la familia para esta foto. Prepara el diseño manualmente.')
      const reservarUna = db => reservarPortal(db, servicioId, id, p, nueva, permisos.get(id), config)
      let trabajo
      if (deps.enEntrega) {
        await pool.query('SAVEPOINT reservar_arte')
        try { trabajo = await reservarUna(pool) }
        catch(e) { await pool.query('ROLLBACK TO SAVEPOINT reservar_arte'); throw e }
        finally { await pool.query('RELEASE SAVEPOINT reservar_arte') }
      } else trabajo = await transaccion(pool,reservarUna)
      if (trabajo) trabajos.push(trabajo)
    } catch (e) {
      if (!p) continue
      await pool.query(`UPDATE public.arte_programas SET estado='OMITIDO', cerrado_en=now(), error=$2
        WHERE id=$1 AND estado='PENDIENTE'`, [p.id, e instanceof ErrorArte ? e.message :
        'No se pudo preparar el borrador. Revisa el pedido antes de generar manualmente.'])
    }
  }
  await Promise.all(trabajos.map(trabajo => ejecutarEdicion(deps, trabajo)))
}
