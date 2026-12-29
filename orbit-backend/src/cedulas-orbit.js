// Cédulas DENTRO de Orbit: el tablero propio y el editor de ajustes.
//
// Pedido de David (30-nov-2026): «desde Orbit pueda hacer ajustes de ubicación
// o si requiero modificar un texto y ya; diseño no; y que pueda llevar el
// seguimiento de pagos y todo bien organizado».
//
// Qué hay aquí:
//   · `listarCedulas`  — una fila por CÉDULA (línea de compra), con cómo va su
//     producción y su pago, y la cartera aparte: familias y cada veterinaria.
//   · `datosCedula`    — lo que la cédula lleva escrito, sus fotos, su QR y los
//     ajustes guardados: lo que necesita el editor para mostrarla.
//   · `guardarAjustes` — mover/agrandar un dato, la foto o el QR, o cambiar un
//     texto, de UNA cédula. El arte no se toca.
//   · `imprimirTanda`  — un solo PDF con varias cédulas (hojas llenas) y las
//     que estaban Pendiente pasan a En proceso (David, 1-dic-2026).
//
// Qué NO hay aquí, a propósito: cobrar. El pago sigue siendo el de Compras de
// recordatorios (`registrarPago`), con su trigger y su bitácora; este módulo
// solo lo LEE para ordenarlo. Así no hay dos maneras de registrar un pago.
import { pool, log } from './db.js'
import { HttpError, t } from './compras-recordatorios-reglas.js'
import {
  cargarCedula, valoresCedula, qrDelPropietario, fotosDeLaLinea, contactoDelQr, tandaPdf, MAX_TANDA,
} from './pdf-plantillas/cedula-mascota.js'
import { carasDe, limpiarAjustes, limpiarFotos, hojasDe } from './cedula-arte.js'

const STORAGE_BASE = process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/'
const RANURAS = ['cara', 'mini', 'huella', 'qr']

const MOD = '[cedulas]'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const esUuid = v => typeof v === 'string' && UUID.test(v)

// Una línea es una cédula si su producto lo dice (migr. 229) o, en compras
// viejas, si así se llamaba («Cédula de mascota», migr. 168).
const ES_CEDULA = `(r.cedula_tipo IS NOT NULL OR i.nombre ILIKE 'c_dula%')`

/**
 * GET /cedulas?q=&pago=&estado=&quien=&aliado=
 * `pago`: PENDIENTE | PARCIAL | COMPLETO · `estado`: el de la línea ·
 * `quien`: FAMILIA | ALIADO · `aliado`: id de la veterinaria.
 */
export async function listarCedulas(req, res) {
  try {
    const q      = t(req.query.q, 80)
    const pago   = t(req.query.pago, 20)
    const estado = t(req.query.estado, 20)
    const quien  = t(req.query.quien, 10)
    const aliado = esUuid(req.query.aliado) ? req.query.aliado : null

    const { rows: cedulas } = await pool.query(
      `SELECT c.id AS compra_id, c.numero, c.created_at, c.anulada_en, c.origen,
              c.total, c.valor_pagado, c.estado_pago, c.pago_cliente, c.pedido_grupo,
              c.aliado_id, al.nombre AS aliado_nombre,
              cl.nombre AS cliente_nombre, cl.apellido AS cliente_apellido, cl.whatsapp AS cliente_whatsapp,
              m.nombre AS mascota_nombre, e.nombre AS especie_nombre,
              i.id AS item_id, i.nombre AS producto, i.cantidad, i.estado AS estado_item,
              r.cedula_tipo,
              i.datos_cliente->'Tamaño de la mini cédula'->>0 AS tamano,
              -- La foto de la mascota: en cedula_fotos.cara (migr. 230) o, antes, en imagenes_urls.
              (CASE WHEN i.cedula_fotos->'cara' IS NOT NULL OR COALESCE(array_length(i.imagenes_urls, 1), 0) > 0 THEN 1 ELSE 0 END) AS fotos,
              (i.cedula_fotos->'cara'->>'recorte' IS NOT NULL OR COALESCE(i.imagenes_urls[2] ILIKE '%.png', false)) AS recortada,
              (i.cedula_ajustes IS NOT NULL) AS ajustada,
              -- ¿La compra trae más líneas? Entonces el total no es solo de la cédula.
              (SELECT count(*)::int FROM public.compra_recordatorio_items x WHERE x.compra_id = c.id) AS lineas
         FROM public.compra_recordatorio_items i
         JOIN public.compras_recordatorios c ON c.id = i.compra_id
         JOIN public.recordatorios r ON r.id = i.recordatorio_id
         JOIN public.clientes cl ON cl.id_cliente = c.cliente_id
         JOIN public.mascotas m  ON m.id_mascota  = c.mascota_id
         LEFT JOIN public.especies e ON e.id = m.especie_id
         LEFT JOIN public.aliados al ON al.id_aliado = c.aliado_id
        WHERE ${ES_CEDULA}
          AND ($1::text IS NULL
               OR c.numero::text = $1
               OR cl.nombre ILIKE '%' || $1 || '%'
               OR cl.apellido ILIKE '%' || $1 || '%'
               OR cl.whatsapp ILIKE '%' || $1 || '%'
               OR m.nombre ILIKE '%' || $1 || '%'
               OR al.nombre ILIKE '%' || $1 || '%')
          AND ($2::text IS NULL OR (c.estado_pago = $2 AND c.anulada_en IS NULL))
          AND ($3::text IS NULL OR (i.estado = $3 AND c.anulada_en IS NULL))
          AND ($4::text IS NULL OR ($4 = 'ALIADO') = (c.aliado_id IS NOT NULL))
          AND ($5::uuid IS NULL OR c.aliado_id = $5)
        ORDER BY c.created_at DESC, c.numero DESC, i.created_at
        LIMIT 500`,
      [q, pago, estado, quien, aliado]
    )

    // Cifras del módulo, sin los filtros de la lista y sin las anuladas. El
    // dinero se suma por COMPRA (una compra con dos cédulas no se cuenta dos veces).
    const { rows: [resumen] } = await pool.query(
      `WITH lin AS (
         SELECT i.compra_id, i.estado
           FROM public.compra_recordatorio_items i
           JOIN public.recordatorios r ON r.id = i.recordatorio_id
           JOIN public.compras_recordatorios c ON c.id = i.compra_id
          WHERE ${ES_CEDULA} AND c.anulada_en IS NULL
       ), com AS (
         SELECT c.id, c.total, c.valor_pagado, c.aliado_id, c.created_at
           FROM public.compras_recordatorios c
          WHERE c.id IN (SELECT compra_id FROM lin)
       )
       SELECT
         (SELECT count(*)::int FROM lin WHERE estado = 'PENDIENTE')  AS por_hacer,
         (SELECT count(*)::int FROM lin WHERE estado = 'EN_PROCESO') AS en_proceso,
         (SELECT count(*)::int FROM lin WHERE estado = 'LISTO')      AS listas,
         (SELECT count(*)::int FROM com
           WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'America/Bogota')) AS pedidos_mes,
         (SELECT COALESCE(sum(total), 0) FROM com
           WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'America/Bogota')) AS vendido_mes,
         (SELECT COALESCE(sum(total - valor_pagado), 0) FROM com WHERE aliado_id IS NULL)     AS por_cobrar_familias,
         (SELECT COALESCE(sum(total - valor_pagado), 0) FROM com WHERE aliado_id IS NOT NULL) AS por_cobrar_aliados`
    )

    // Cuánto debe cada veterinaria (solo las que deben algo).
    const { rows: cartera } = await pool.query(
      `SELECT al.id_aliado AS aliado_id, al.nombre,
              count(*)::int AS pedidos,
              sum(c.total) AS total, sum(c.valor_pagado) AS pagado,
              sum(c.total - c.valor_pagado) AS saldo,
              min(c.created_at) AS desde
         FROM public.compras_recordatorios c
         JOIN public.aliados al ON al.id_aliado = c.aliado_id
        WHERE c.anulada_en IS NULL AND c.total > c.valor_pagado
          AND EXISTS (SELECT 1 FROM public.compra_recordatorio_items i
                        JOIN public.recordatorios r ON r.id = i.recordatorio_id
                       WHERE i.compra_id = c.id AND ${ES_CEDULA})
        GROUP BY al.id_aliado, al.nombre
        ORDER BY sum(c.total - c.valor_pagado) DESC`
    )
    res.json({ cedulas, resumen, cartera })
  } catch (e) {
    log(MOD, 'listarCedulas', e.message)
    // El frontend sale por `git push` y la migración va a mano (ver migr. 229).
    if (e.code === '42703' || e.code === '42P01') {
      return res.status(503).json({ error: 'El módulo de cédulas todavía no existe en la base de datos. Falta aplicar la migración 229.' })
    }
    res.status(500).json({ error: 'No se pudieron leer las cédulas' })
  }
}

/** Lo que el editor necesita de una cédula. Lanza HttpError 404 si no existe. */
export async function leerCedula(compraId, itemId) {
  const r = await cargarCedula(compraId, itemId)
  if (!r) throw new HttpError(404, 'No existe esa cédula.')
  const valores = valoresCedula(r)
  const tipo = ['GRANDE', 'MINI', 'COMBO'].includes(r.cedula_tipo) ? r.cedula_tipo : 'GRANDE'
  return {
    compra_id: r.compra_id, item_id: r.item_id, numero: r.numero,
    anulada: !!r.anulada_en, estado: r.item_estado,
    producto: r.item_nombre, cantidad: r.cantidad, tipo,
    caras: carasDe(tipo, valores.tamano),
    // Los textos como los arma Orbit, SIN lo cambiado a mano: el editor muestra
    // los dos (qué dice y qué decía) y puede devolver cada uno a su original.
    valores,
    ajustes: limpiarAjustes(r.ajustes),
    // Por ranura: { cara, mini?, huella?, qr? }, cada una { original?, recorte? }.
    fotos: fotosDeLaLinea(r),
    hojas: hojasDe(carasDe(tipo, valores.tamano), Math.min(4, Math.max(1, Number(r.cantidad) || 1))),
    // El QR ya con el número corregido, si se corrigió. null = no es un celular válido.
    qr: await qrDelPropietario(contactoDelQr(r)),
  }
}

/**
 * POST /cedulas/:compraId/items/:itemId/fotos — { ranura, original?, recorte?, encuadre?, quitar? }
 * Cambia UNA ranura de fotos (`cara`, `mini`, `huella`, `qr`): coordinación sube
 * otra foto, vuelve a recortar o carga una ya recortada. `quitar: true` la vacía
 * (la mini vuelve a usar la foto de la cara; la huella, la del diseño; el QR, el
 * que genera Orbit). La de la `cara` no se puede quitar, solo cambiar.
 *
 * Lo que se guarda es una RUTA del bucket `evidencias` bajo la carpeta de esta
 * compra (lo sube el navegador con la sesión de quien ajusta) o una URL de
 * nuestro storage. Nada de otra parte.
 */
export async function guardarFotos(req, res) {
  const { compraId, itemId } = req.params
  if (!esUuid(compraId) || !esUuid(itemId)) return res.status(400).json({ error: 'Id inválido' })
  const b = req.body || {}
  const client = await pool.connect()
  try {
    if (!RANURAS.includes(b.ranura)) throw new HttpError(400, 'Esa foto no existe en la cédula.')
    const propia = `compras-recordatorios/${compraId}/`
    const valida = v => {
      if (v === undefined || v === null || v === '') return null
      const s = String(v).trim()
      if (s.length > 600 || !(s.startsWith(propia) || s.startsWith(STORAGE_BASE))) throw new HttpError(400, 'La foto no es válida. Vuelve a subirla.')
      return s
    }
    const original = valida(b.original), recorte = valida(b.recorte)
    if (b.quitar !== true && !original && !recorte) throw new HttpError(400, 'Falta la foto.')
    if (b.quitar === true && b.ranura === 'cara') throw new HttpError(400, 'La foto de la mascota no se puede quitar: súbele otra.')

    await client.query('BEGIN')
    const { rows: [c] } = await client.query(
      `SELECT anulada_en, numero FROM public.compras_recordatorios WHERE id = $1 FOR UPDATE`, [compraId])
    if (!c) throw new HttpError(404, 'Compra no encontrada')
    if (c.anulada_en) throw new HttpError(400, 'La compra está anulada.')
    const r = await cargarCedula(compraId, itemId)
    if (!r) throw new HttpError(404, 'No existe esa cédula.')

    // Se parte de lo que hay (incluida la foto de una cédula anterior a la 230).
    const fotos = fotosDeLaLinea(r)
    if (b.quitar === true) delete fotos[b.ranura]
    else {
      // Foto nueva sin recorte = el recorte viejo ya no corresponde: se va.
      fotos[b.ranura] = original
        ? { original, ...(recorte ? { recorte } : {}) }
        : { ...(fotos[b.ranura] || {}), recorte }
      // Solo el recorte hecho a mano trae encuadre; con cualquier otro, el viejo ya no aplica.
      delete fotos[b.ranura].encuadre
      if (recorte && b.encuadre) fotos[b.ranura].encuadre = b.encuadre   // lo valida `limpiarFotos`
    }
    const limpias = limpiarFotos(fotos)
    const { rows: [it] } = await client.query(
      `UPDATE public.compra_recordatorio_items SET cedula_fotos = $3
        WHERE id = $1 AND compra_id = $2 RETURNING nombre`,
      [itemId, compraId, limpias ? JSON.stringify(limpias) : null])
    await client.query(
      `INSERT INTO public.compra_recordatorio_eventos (compra_id, item_id, tipo, detalle, por)
       VALUES ($1, $2, 'DATOS_ITEM', $3, $4)`,
      [compraId, itemId, JSON.stringify({
        item: it.nombre,
        campos: [`foto de la cédula (${b.ranura}${b.quitar === true ? ', se quitó' : original ? ', se cambió' : ', se recortó de nuevo'})`],
      }), req.personal.id])
    await client.query('COMMIT')
    log(MOD, `foto ${b.ranura} en CR-${c.numero}`)
    res.json(await leerCedula(compraId, itemId))
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message })
    log(MOD, 'guardarFotos', e.message)
    if (e.code === '42703') return res.status(503).json({ error: 'Falta aplicar la migración 230 (fotos de la cédula).' })
    res.status(500).json({ error: 'No se pudo guardar la foto' })
  } finally {
    client.release()
  }
}

/** GET /cedulas/:compraId/items/:itemId */
export async function datosCedula(req, res) {
  const { compraId, itemId } = req.params
  if (!esUuid(compraId) || !esUuid(itemId)) return res.status(400).json({ error: 'Id inválido' })
  try {
    res.json(await leerCedula(compraId, itemId))
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message })
    log(MOD, 'datosCedula', e.message)
    res.status(500).json({ error: 'No se pudo abrir la cédula' })
  }
}

/**
 * POST /cedulas/:compraId/items/:itemId/ajustes — { ajustes }
 * `ajustes: null` (o vacío) devuelve la cédula a como la arma Orbit.
 * Deja su fila en la bitácora de la compra.
 */
export async function guardarAjustes(req, res) {
  const { compraId, itemId } = req.params
  if (!esUuid(compraId) || !esUuid(itemId)) return res.status(400).json({ error: 'Id inválido' })
  const ajustes = limpiarAjustes(req.body?.ajustes)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [c] } = await client.query(
      `SELECT anulada_en, numero FROM public.compras_recordatorios WHERE id = $1 FOR UPDATE`, [compraId])
    if (!c) throw new HttpError(404, 'Compra no encontrada')
    if (c.anulada_en) throw new HttpError(400, 'La compra está anulada.')
    const { rows: [it] } = await client.query(
      `UPDATE public.compra_recordatorio_items SET cedula_ajustes = $3
        WHERE id = $1 AND compra_id = $2 RETURNING nombre`,
      [itemId, compraId, ajustes ? JSON.stringify(ajustes) : null])
    if (!it) throw new HttpError(404, 'No existe esa cédula.')
    await client.query(
      `INSERT INTO public.compra_recordatorio_eventos (compra_id, item_id, tipo, detalle, por)
       VALUES ($1, $2, 'DATOS_ITEM', $3, $4)`,
      [compraId, itemId, JSON.stringify({
        item: it.nombre,
        campos: [ajustes ? 'ajustes de la cédula' : 'ajustes de la cédula (se quitaron)'],
        textos: ajustes?.textos ? Object.keys(ajustes.textos) : [],
        movidos: ajustes?.mover ? Object.entries(ajustes.mover).flatMap(([cara, o]) => Object.keys(o).map(k => `${cara}:${k}`)) : [],
        ...(ajustes?.hoja ? { hoja: ajustes.hoja } : {}),
      }), req.personal.id])
    await client.query('COMMIT')
    log(MOD, `ajustes en CR-${c.numero}`, ajustes ? 'guardados' : 'quitados')
    res.json(await leerCedula(compraId, itemId))
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message })
    log(MOD, 'guardarAjustes', e.message)
    if (e.code === '42703') return res.status(503).json({ error: 'Falta aplicar la migración 229 (ajustes de la cédula).' })
    res.status(500).json({ error: 'No se pudieron guardar los ajustes' })
  } finally {
    client.release()
  }
}

/**
 * POST /cedulas/tanda — { items: [{ compra_id, item_id }], firmadas? }
 * Un solo PDF con varias cédulas, las hojas llenas (2 grandes o 4 minis por
 * hoja). Si sale bien, las que estaban PENDIENTE pasan a EN_PROCESO, con su
 * fila en la bitácora de cada compra; las que ya iban más adelante no se tocan.
 * Si a alguna le falta algo para imprimirse, no sale nada (422) y se dice cuál.
 */
export async function imprimirTanda(req, res) {
  const vistos = new Set()
  const items = (Array.isArray(req.body?.items) ? req.body.items : [])
    .filter(it => esUuid(it?.compra_id) && esUuid(it?.item_id) && !vistos.has(it.item_id) && vistos.add(it.item_id))
  if (!items.length) return res.status(400).json({ error: 'Escoge al menos una cédula.' })
  if (items.length > MAX_TANDA) return res.status(400).json({ error: `Máximo ${MAX_TANDA} cédulas por tanda.` })
  try {
    const t = await tandaPdf({ items, firmadas: req.body?.firmadas })
    if (t.problemas) {
      const lista = t.problemas.map(p => `CR-${p.numero} ${p.mascota}: ${p.avisos.join(', ').toLowerCase()}`).join(' · ')
      return res.status(422).json({ error: `Estas cédulas todavía no se pueden imprimir. Quítalas de la tanda o arréglalas en Ajustar. ${lista}`, problemas: t.problemas })
    }
    const marcadas = await marcarEnProceso(items.map(it => it.item_id), req.personal.id)
    log(MOD, `tanda de ${items.length} cédulas (${t.hojas.length} hojas); ${marcadas} pasaron a EN_PROCESO`)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${t.archivo}"`)
    res.setHeader('X-Archivo', t.archivo)
    res.setHeader('X-Marcadas', String(marcadas))
    res.send(t.pdf)
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message })
    log(MOD, 'imprimirTanda', e.message)
    res.status(500).json({ error: 'No se pudo generar la tanda: ' + e.message })
  }
}

/** PENDIENTE → EN_PROCESO (con la fecha de inicio y su evento). Devuelve cuántas cambiaron. */
export async function marcarEnProceso(itemIds, porId) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `UPDATE public.compra_recordatorio_items i SET
         estado = 'EN_PROCESO',
         fecha_inicio_prod = COALESCE(i.fecha_inicio_prod, public.fn_hoy_bogota())
        FROM public.compras_recordatorios c
       WHERE c.id = i.compra_id AND c.anulada_en IS NULL
         AND i.id = ANY($1::uuid[]) AND i.estado = 'PENDIENTE'
       RETURNING i.id, i.compra_id, i.nombre`, [itemIds])
    for (const it of rows) {
      await client.query(
        `INSERT INTO public.compra_recordatorio_eventos (compra_id, item_id, tipo, detalle, por)
         VALUES ($1, $2, 'ESTADO_ITEM', $3, $4)`,
        [it.compra_id, it.id, JSON.stringify({ de: 'PENDIENTE', a: 'EN_PROCESO', item: it.nombre, motivo: 'impresa en tanda' }), porId])
    }
    await client.query('COMMIT')
    return rows.length
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}
