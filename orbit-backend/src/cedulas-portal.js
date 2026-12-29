// Formulario de cédulas (migr. 229) — reemplaza los dos Google Forms «Diseña tu
// cédula» (familias y veterinarias). Público, sin sesión.
//
//   GET  /portal/cedulas?c=TOKEN   → los tres productos con su precio, especies,
//                                    envío y datos de pago; con TOKEN de aliado,
//                                    el precio ya trae su descuento
//   POST /portal/cedulas/borrador  → abre la carpeta temporal de las fotos (la
//                                    misma del catálogo: compra-web/<borrador>/)
//   POST /portal/cedulas/recorte   → la foto sin fondo, solo la carita (PNG);
//                                    lo hace `orbit-recorte` en el propio servidor
//   POST /portal/cedulas/pedido    → crea las compras
//
// Cada mascota es UNA compra del módulo Compras de recordatorios (cliente +
// mascota + línea de cédula): así Producción, Finanzas, la entrega con
// mensajero y el PDF de la cédula funcionan sin tocarlos. Lo que se envió junto
// queda atado por `pedido_grupo` (= el borrador).
//
// Dos caminos:
//   · Familia (sin token): un solo dueño para todas las mascotas, dirección de
//     entrega y pago (comprobante o «pago después»), como en el catálogo.
//   · Veterinaria (token de su enlace de aliado): cada cédula trae a su dueño;
//     precio con el descuento de aliado; se entrega en el establecimiento; no
//     hay paso de pago en el formulario — coordinación lo registra.
//
// El precio sale SIEMPRE de la base. El aliado sale SIEMPRE del token.
import crypto from 'crypto'
import { pool, log } from './db.js'
import { autorizacionDelPayload, registrarAutorizacion, FALTA_AUTORIZACION } from './autorizaciones.js'
import { HttpError, t, METODOS_PAGO, precioPublico } from './compras-recordatorios-reglas.js'
import { prefijoFotos, leerEntrega, leerPagoCliente, resolverClientePublico } from './catalogo-publico.js'
import { normalizarCedulas, datosDelResponsable, precioAliado, TAMANOS_MINI, MAX_CANTIDAD, MAX_CEDULAS_POR_PEDIDO } from './cedulas-reglas.js'
import { avisarEquipo } from './ventas-posteriores.js'

const MOD = '[cedulas-portal]'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const esUuid = v => typeof v === 'string' && UUID.test(v)
const CERRADO = { status: 503, body: { ok: false, error: 'El formulario de cédulas no está recibiendo pedidos por ahora.' } }
const TOKEN_INVALIDO = { status: 404, body: { ok: false, error: 'token_invalido' } }

async function leerConfig(client) {
  const { rows } = await client.query(
    `SELECT modulo, clave, valor FROM public.config_operativa
      WHERE modulo = 'CEDULAS' OR (modulo = 'CATALOGO_PUBLICO' AND clave = 'datos_pago')`)
  const c = {}
  let pagoCatalogo = ''
  for (const r of rows) {
    if (r.modulo === 'CEDULAS') c[r.clave] = r.valor
    else if (typeof r.valor === 'string') pagoCatalogo = r.valor
  }
  const pct = Number(c.descuento_aliado_pct)
  return {
    activo:       c.activo !== false,
    descuentoPct: Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 50,
    valorEnvio:   Math.max(0, Math.round(Number(c.valor_envio) || 0)),
    datosPago:    (typeof c.datos_pago === 'string' && c.datos_pago.trim()) ? c.datos_pago : pagoCatalogo,
  }
}

const COLS_ALIADO = `id_aliado, nombre, ciudad, localidad, barrio, direccion, horario, whatsapp, telefono`

/**
 * La veterinaria del pedido. `undefined` = es una familia; `null` = no sirve.
 * Llega de dos maneras:
 *   · por el TOKEN de su enlace de aliado (`?c=`), como desde el 27-nov;
 *   · escogida de la lista del enlace ÚNICO de veterinarias (`?vet=1`) — David,
 *     30-nov-2026: «uno solo para todas las veterinarias, lista desplegable; si
 *     no sale, le da la opción de registrarse».
 * 🪤 Con el enlace único cualquiera que lo tenga puede pedir a nombre de una
 * veterinaria y con su precio. David lo sabe y lo escogió así; por eso el pedido
 * queda con `via_lista: true` en su evento y coordinación lo ve antes de producir.
 */
async function aliadoDelPedido(client, { token, aliadoId } = {}) {
  const tk = t(token, 60)
  if (tk) {
    const { rows: [a] } = await client.query(
      `SELECT ${COLS_ALIADO} FROM public.aliados
        WHERE token_acceso = $1 AND estado = 'activo' AND activo = true`, [tk])
    return a || null
  }
  if (aliadoId === undefined || aliadoId === null || aliadoId === '') return undefined
  if (!esUuid(aliadoId)) return null
  const { rows: [a] } = await client.query(
    `SELECT ${COLS_ALIADO} FROM public.aliados
      WHERE id_aliado = $1 AND estado = 'activo' AND activo = true`, [aliadoId])
  return a ? { ...a, via_lista: true } : null
}
const aliadoDelToken = (client, token) => aliadoDelPedido(client, { token })

const SQL_PRODUCTOS = `
  SELECT id, nombre, descripcion, foto_url, cedula_tipo, activo, precio_base, precio_publico,
         tiempo_produccion_dias
    FROM public.recordatorios
   WHERE cedula_tipo IS NOT NULL AND activo
   ORDER BY precio_base`

// ── GET /portal/cedulas ─────────────────────────────────────────────────────
export async function verFormularioCedulas({ token, vet = false }) {
  const cfg = await leerConfig(pool)
  const aliado = await aliadoDelToken(pool, token)
  if (aliado === null) return TOKEN_INVALIDO
  // Enlace único de veterinarias: precios de aliado y la lista para escoger.
  const deVets = !aliado && !!vet
  const [{ rows: recs }, { rows: especies }, { rows: veterinarias }] = await Promise.all([
    pool.query(SQL_PRODUCTOS),
    pool.query(`SELECT id, nombre FROM public.especies ORDER BY nombre`),
    deVets
      ? pool.query(
          `SELECT id_aliado AS id, nombre, ciudad, localidad, barrio, direccion, horario
             FROM public.aliados WHERE estado = 'activo' AND activo = true
            ORDER BY nombre LIMIT 2000`)
      : Promise.resolve({ rows: [] }),
  ])
  const pct = aliado || deVets ? cfg.descuentoPct : 0
  const productos = recs.map(r => ({
    id: r.id, tipo: r.cedula_tipo, nombre: r.nombre, descripcion: r.descripcion || '',
    foto_url: r.foto_url || null, tiempo_dias: r.tiempo_produccion_dias ?? null,
    precio: precioAliado(precioPublico(r), pct),
    precio_publico: precioPublico(r),
    lleva_mini: r.cedula_tipo !== 'GRANDE',
  }))
  return {
    status: 200,
    body: {
      ok: true, activo: cfg.activo && productos.length > 0, productos, especies,
      tamanos_mini: TAMANOS_MINI, max_cantidad: MAX_CANTIDAD, max_cedulas: MAX_CEDULAS_POR_PEDIDO,
      // La veterinaria no paga envío (se entrega en su sede) ni paga en el formulario.
      valor_envio: aliado || deVets ? 0 : cfg.valorEnvio,
      datos_pago: aliado || deVets ? '' : cfg.datosPago,
      metodos_pago: METODOS_PAGO.filter(m => m !== 'EFECTIVO'),
      // Solo con el enlace único: la veterinaria se escoge de aquí (va como `aliado_id`).
      de_veterinarias: deVets,
      veterinarias: deVets ? veterinarias : undefined,
      descuento_pct: deVets ? cfg.descuentoPct : undefined,
      aliado: aliado ? {
        nombre: aliado.nombre, direccion: aliado.direccion, barrio: aliado.barrio,
        localidad: aliado.localidad, ciudad: aliado.ciudad, horario: aliado.horario,
        descuento_pct: cfg.descuentoPct,
      } : null,
    },
  }
}

// ── POST /portal/cedulas/borrador ───────────────────────────────────────────
export async function abrirBorradorCedulas({ token, contexto = {} }) {
  const cfg = await leerConfig(pool)
  if (!cfg.activo) return CERRADO
  if ((await aliadoDelToken(pool, token)) === null) return TOKEN_INVALIDO
  const { rows: [b] } = await pool.query(
    `INSERT INTO public.compra_web_borradores (ip) VALUES ($1) RETURNING id, expira_en`,
    [contexto.ip || null])
  return { status: 200, body: { ok: true, borrador: b.id, expira_en: b.expira_en } }
}

// ── Recorte de la foto (la carita sin fondo) ────────────────────────────────
// En el diseño la mascota va recortada; antes se hacía a mano en Illustrator.
// Lo hace `orbit-recorte` (contenedor aparte, como orbit-whisper): la foto no
// sale del servidor. Este endpoint es público y el recorte cuesta CPU, así que:
//   · solo con un borrador vivo (el mismo que protege la carpeta de fotos);
//   · tope por borrador y tope de recortes a la vez;
//   · si algo falla, el formulario sigue con la foto original — NUNCA bloquea.
const RECORTE_URL = process.env.RECORTE_URL || 'http://orbit-recorte:8789'
const RECORTES_POR_BORRADOR = 40          // 20 cédulas por pedido + cambios de foto
const RECORTES_A_LA_VEZ = 3
const RECORTE_MAX_BYTES = 6 * 1024 * 1024
const recortesHechos = new Map()          // borrador → cuántos lleva (en memoria: un reinicio lo pone en 0)
let recortando = 0

/** JPEG, PNG o WEBP por sus primeros bytes (el Content-Type lo pone quien sube). */
function esImagen(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 1024) return false
  const h = buf.subarray(0, 12).toString('hex')
  return h.startsWith('ffd8ff') || h.startsWith('89504e47') || (h.startsWith('52494646') && h.slice(16) === '57454250')
}

/**
 * Devuelve `{ status: 200, png, tipo }` o `{ status, body }` con el motivo.
 * `traer` es `fetch` (se inyecta en las pruebas).
 */
const no = (status, error) => ({ status, body: { ok: false, error } })

/**
 * `modo`: 'completo' = solo quitar el fondo (la huella; o «recortar de nuevo»
 * con el cuerpo entero). Cualquier otra cosa = la carita.
 */
export async function recortarFotoCedula({ borrador, imagen, modo = '', traer = fetch }) {
  if (!esUuid(borrador)) return no(400, 'borrador')
  if (!esImagen(imagen) || imagen.length > RECORTE_MAX_BYTES) return no(400, 'imagen')
  const { rows: [vivo] } = await pool.query(
    `SELECT 1 FROM public.compra_web_borradores WHERE id = $1 AND expira_en > now() AND usado_en IS NULL`, [borrador])
  if (!vivo) return no(404, 'borrador')
  const lleva = recortesHechos.get(borrador) || 0
  if (lleva >= RECORTES_POR_BORRADOR) return no(429, 'tope')
  if (recortesHechos.size > 5000) recortesHechos.clear()
  recortesHechos.set(borrador, lleva + 1)
  return pedirRecorte({ imagen, modo, traer })
}

/**
 * El mismo recorte para coordinación (Ajustar › «Recortar de nuevo»): la ruta
 * ya exige sesión y rol, así que no hay borrador ni tope por pedido.
 */
export async function recortarInterno({ imagen, modo = '', marco = false, traer = fetch }) {
  if (!esImagen(imagen) || imagen.length > RECORTE_MAX_BYTES) return no(400, 'imagen')
  return pedirRecorte({ imagen, modo, marco, traer })
}

/** `marco`: el PNG vuelve del tamaño de la foto (lo pide el editor de recorte). */
async function pedirRecorte({ imagen, modo, marco = false, traer }) {
  if (recortando >= RECORTES_A_LA_VEZ) return no(503, 'ocupado')
  recortando++
  try {
    const q = [modo === 'completo' && 'modo=completo', marco && 'marco=1'].filter(Boolean).join('&')
    const r = await traer(`${RECORTE_URL}/recortar${q ? `?${q}` : ''}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: imagen,
      signal: AbortSignal.timeout(60000),
    })
    if (r.status === 422) return no(422, 'sin_mascota')
    if (!r.ok) { log(MOD, 'recorte respondió', r.status); return no(503, 'recorte') }
    const png = Buffer.from(await r.arrayBuffer())
    if (png.subarray(0, 4).toString('hex') !== '89504e47') return no(503, 'recorte')
    return { status: 200, png, tipo: r.headers.get('x-recorte') || 'completo' }
  } catch (e) {
    log(MOD, 'recorte no disponible:', e.message)
    return no(503, 'recorte')
  } finally {
    recortando--
  }
}

/**
 * La mascota de la cédula está VIVA. Si esa familia ya tiene una mascota viva
 * con ese nombre y especie (pidió otra cédula antes), es la misma: no se duplica.
 */
async function resolverMascota(client, m, clienteId) {
  const { rows: [ya] } = await client.query(
    `SELECT id_mascota, nombre FROM public.mascotas
      WHERE cliente_id = $1 AND fallecida = false AND especie_id = $3
        AND upper(btrim(nombre)) = $2
      ORDER BY id_mascota LIMIT 1`, [clienteId, m.nombre, m.especie_id])
  if (ya) {
    await client.query(
      `UPDATE public.mascotas
          SET fecha_nacimiento = COALESCE(fecha_nacimiento, $2::date),
              raza = COALESCE(NULLIF(btrim(raza), ''), $3)
        WHERE id_mascota = $1`, [ya.id_mascota, m.fecha_nacimiento, m.raza])
    return ya
  }
  const { rows: [r] } = await client.query(
    `INSERT INTO public.mascotas (nombre, especie_id, raza, sexo, tamano, peso_kg, cliente_id, fallecida, fecha_nacimiento, notas)
     VALUES ($1, $2, $3, $4, 'Mediano', 0, $5, false, $6::date, 'Registrada desde el formulario de cédulas.')
     RETURNING id_mascota, nombre`,
    [m.nombre, m.especie_id, m.raza, m.sexo, clienteId, m.fecha_nacimiento])
  return r
}

function entregaEnEstablecimiento(a) {
  const tel = String(a.whatsapp || a.telefono || '').replace(/\D/g, '').slice(0, 25) || null
  return {
    direccion: a.direccion || 'Establecimiento del aliado',
    ciudad: a.ciudad || 'Bogotá',
    barrio: [a.barrio, a.localidad].filter(Boolean).join(', ') || null,
    recibe: a.nombre,
    telefono: tel,
    indicaciones: `Se entrega en el establecimiento.${a.horario ? ` Horario: ${a.horario}` : ''}`,
  }
}

// ── POST /portal/cedulas/pedido ─────────────────────────────────────────────
export async function crearPedidoCedulas({ payload = {}, contexto = {} }) {
  const borrador = payload.borrador
  if (!esUuid(borrador)) return { status: 400, body: { ok: false, error: 'Pedido inválido. Recarga la página.' } }
  const version = autorizacionDelPayload(payload)
  if (!version) return FALTA_AUTORIZACION
  // Lo que más fallaba con Google Forms: confirmaban sin saber qué enviaron.
  // Aquí el formulario muestra la cédula armada y exige esta confirmación.
  if (payload.confirmo_datos !== true) {
    return { status: 422, body: { ok: false, error: 'Revisa cómo quedará cada cédula y confirma que los datos están bien.' } }
  }

  const client = await pool.connect()
  let aviso = null, respuesta = null
  try {
    await client.query('BEGIN')
    const cfg = await leerConfig(client)
    if (!cfg.activo) { await client.query('ROLLBACK'); return CERRADO }
    const aliado = await aliadoDelPedido(client, { token: payload.token, aliadoId: payload.aliado_id })
    if (aliado === null) { await client.query('ROLLBACK'); return TOKEN_INVALIDO }

    // Reintento tras un corte de red: el pedido ya quedó con ese grupo.
    const { rows: yaHechas } = await client.query(
      `SELECT c.numero, c.total, m.nombre AS mascota
         FROM public.compras_recordatorios c JOIN public.mascotas m ON m.id_mascota = c.mascota_id
        WHERE c.pedido_grupo = $1 ORDER BY c.numero`, [borrador])
    if (yaHechas.length) {
      await client.query('ROLLBACK')
      return { status: 200, body: {
        ok: true, repetida: true,
        pedidos: yaHechas.map(x => ({ numero: x.numero, mascota: x.mascota, total: Number(x.total) })),
        total: yaHechas.reduce((a, x) => a + Number(x.total), 0),
      } }
    }

    const { rows: [b] } = await client.query(
      `SELECT id FROM public.compra_web_borradores
        WHERE id = $1 AND usado_en IS NULL AND expira_en > now() FOR UPDATE`, [borrador])
    if (!b) throw new HttpError(410, 'El pedido venció (pasaron más de 3 horas). Recarga la página y vuelve a armarlo.')

    const { rows: recs } = await client.query(SQL_PRODUCTOS)
    const catalogo = Object.fromEntries(recs.map(r => [r.id, r]))
    const descuentoPct = aliado ? cfg.descuentoPct : 0
    const { cedulas, subtotal } = normalizarCedulas(payload.cedulas, catalogo, prefijoFotos(borrador),
      { descuentoPct, conResponsable: !!aliado })

    const origen = aliado ? 'CEDULA_ALIADO' : 'CEDULA_WEB'
    const valorEnvio = aliado ? 0 : cfg.valorEnvio
    const entrega = aliado ? entregaEnEstablecimiento(aliado) : leerEntrega(payload.entrega, true)
    const pagoCliente = aliado
      ? { modo: 'ALIADO', declarado_en: new Date().toISOString() }
      : leerPagoCliente(payload.pago, borrador)
    const total = subtotal + valorEnvio

    // Familia: un dueño para todo el pedido. Veterinaria: el de cada cédula.
    const notaCliente = aliado ? `Cliente de ${aliado.nombre} (formulario de cédulas).` : 'Cliente del formulario de cédulas.'
    const duenoFamilia = aliado ? null : await resolverClientePublico(client, payload.propietario, notaCliente)
    const yaAutorizados = new Set()
    const pedidos = []

    for (let i = 0; i < cedulas.length; i++) {
      const c = cedulas[i]
      // La veterinaria escribe el nombre completo del responsable en un solo campo:
      // primera palabra = nombre, el resto = apellido (clientes.apellido es NOT NULL).
      const [nom, ...ape] = String(c.responsable?.nombre || '').trim().split(/\s+/)
      const cliente = duenoFamilia || await resolverClientePublico(client,
        { nombre: nom, apellido: ape.join(' '), whatsapp: c.responsable.whatsapp, telefono: c.responsable.telefono2 }, notaCliente)
      const mascota = await resolverMascota(client, c.mascota, cliente.id_cliente)
      // El envío se cobra una vez por pedido: va en la primera compra.
      const envioCompra = i === 0 ? valorEnvio : 0
      const totalCompra = c.cantidad * c.precio_unitario + envioCompra
      const datos = datosDelResponsable(c.datos_cliente, {
        nombre: [cliente.nombre, cliente.apellido].filter(Boolean).join(' '),
        whatsapp: aliado ? c.responsable.whatsapp : cliente.whatsapp,
        telefono2: aliado ? c.responsable.telefono2 : (cliente.telefono || null),
      })
      // La primera compra lleva el id del borrador: es la llave del reintento.
      const id = i === 0 ? borrador : crypto.randomUUID()
      const notas = [
        t(payload.observaciones, 1500),
        cedulas.length > 1 ? `Pedido de ${cedulas.length} cédulas (${i + 1} de ${cedulas.length}).` : null,
        cedulas.length > 1 && !aliado && i > 0 ? 'El comprobante y el envío van en la primera compra del pedido.' : null,
      ].filter(Boolean).join(' ') || null

      const { rows: [compra] } = await client.query(
        `INSERT INTO public.compras_recordatorios
           (id, cliente_id, mascota_id, total, notas, registrado_por, origen, valor_envio, entrega,
            pago_cliente, aliado_id, pedido_grupo)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11)
         RETURNING id, numero`,
        [id, cliente.id_cliente, mascota.id_mascota, totalCompra, notas, origen, envioCompra,
         JSON.stringify(entrega), JSON.stringify(pagoCliente), aliado?.id_aliado || null, borrador])

      await client.query(
        `INSERT INTO public.compra_recordatorio_items
           (compra_id, recordatorio_id, nombre, cantidad, precio_unitario, datos_cliente, imagenes_urls, cedula_fotos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        // `imagenes_urls` sigue llevando la foto de la mascota (lo lee Compras de
        // recordatorios); `cedula_fotos` (migr. 230) lleva TODAS, por ranura.
        [compra.id, c.recordatorio_id, c.nombre, c.cantidad, c.precio_unitario, JSON.stringify(datos),
         [c.foto_url, c.foto_recorte_url].filter(Boolean), JSON.stringify(c.fotos)])

      await client.query(
        `INSERT INTO public.compra_recordatorio_eventos (compra_id, tipo, detalle, por)
         VALUES ($1, 'CREADA', $2, NULL)`,
        [compra.id, JSON.stringify({
          origen, total: totalCompra, subtotal: c.cantidad * c.precio_unitario, envio: envioCompra, items: 1,
          pago: pagoCliente.modo, descuento_pct: descuentoPct || undefined, aliado: aliado?.nombre,
          pedido_de: cedulas.length, confirmo_datos: true,
          // Escogió la veterinaria de la lista del enlace único (no trae su token).
          via_lista: aliado?.via_lista || undefined,
        })])

      // Una constancia por titular: en el pedido de la veterinaria es ELLA quien
      // declara tener la autorización de cada dueño (Ley 1581 de 2012, art. 9).
      if (!yaAutorizados.has(cliente.id_cliente)) {
        yaAutorizados.add(cliente.id_cliente)
        await registrarAutorizacion(client, {
          origen: 'FORMULARIO_CEDULAS', medio: 'PORTAL_WEB', politicaVersion: version,
          titular: { nombre: cliente.nombre, apellido: cliente.apellido, documento: cliente.cedula_nit,
                     telefono: cliente.whatsapp, email: cliente.email },
          clienteId: cliente.id_cliente, aliadoId: aliado?.id_aliado || null, contexto,
          notas: aliado
            ? `Cédula CR-${compra.numero}: datos entregados por ${aliado.nombre}, que declara tener la autorización del dueño`
            : `Pedido de cédula CR-${compra.numero}`,
        })
      }
      pedidos.push({ numero: compra.numero, mascota: mascota.nombre, total: totalCompra, producto: c.nombre, cantidad: c.cantidad })
    }

    await client.query(`UPDATE public.compra_web_borradores SET usado_en = now() WHERE id = $1`, [borrador])
    await client.query('COMMIT')
    log(MOD, `pedido ${origen}`, { cedulas: pedidos.length, total, aliado: aliado?.nombre })

    const numeros = pedidos.map(p => `CR-${p.numero}`).join(', ')
    aviso = {
      categoria: 'CEDULAS', servicioId: null,
      titulo: `🪪 PEDIDO DE CÉDULA${pedidos.length > 1 ? 'S' : ''} · ${numeros}`.slice(0, 200),
      mensaje: `${pedidos.map(p => `${p.producto}${p.cantidad > 1 ? ` ×${p.cantidad}` : ''} para ${p.mascota}`).join(' · ')} · `
        + (aliado ? `veterinaria ${aliado.nombre} (se entrega en el establecimiento)`
           : pagoCliente.modo === 'COMPROBANTE' ? 'adjuntó comprobante (por verificar)' : 'paga después'),
    }
    respuesta = { status: 201, body: { ok: true, pedidos, total } }
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    if (e instanceof HttpError) return { status: e.status, body: { ok: false, error: e.message } }
    throw e
  } finally {
    client.release()
  }
  await avisarEquipo(aviso)
  return respuesta
}
