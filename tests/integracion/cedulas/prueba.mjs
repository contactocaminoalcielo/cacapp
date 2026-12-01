// Prueba de INTEGRACIÓN del formulario de cédulas (migr. 229): la migración tal
// cual está en el repo + el código REAL de orbit-backend/src/cedulas-portal.js,
// contra un Postgres embebido en memoria (PGlite). No toca ninguna base real.
//
// Reutiliza el arnés de la oferta posterior (dobles de db.js y WhatsApp, y su
// `schema.sql`, copia mínima de las tablas de producción). Lo que ese esquema
// no trae y este módulo sí usa (aliados, recordatorios.recolecta_tecnico) se
// agrega aquí abajo.
//
// Cómo correrla (desde la raíz del repo; PGlite no es dependencia del proyecto):
//   npm install --no-save @electric-sql/pglite
//   node --import ./tests/integracion/oferta-posterior/register.mjs tests/integracion/cedulas/prueba.mjs
// Si PGlite está instalado en otra carpeta: PGLITE=file:///ruta/a/pglite/dist/index.js
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

const { PGlite } = await import(process.env.PGLITE || '@electric-sql/pglite')
const RAIZ = new URL('../../../', import.meta.url)
const REPO = fileURLToPath(RAIZ).slice(0, -1)
const SRC = new URL('orbit-backend/src', RAIZ).href
const pg = new PGlite()
globalThis.__pg = pg
const q = async (t, p = []) => (await pg.query(t, p)).rows
let n = 0
const ok = nombre => { n++; console.log(`  ✓ ${nombre}`) }
const paso = t => console.log(`\n■ ${t}`)
const sql = f => fs.readFileSync(`${REPO}/${f}`, 'utf8')

// ── Esquema + migraciones ───────────────────────────────────────────────────
paso('Migraciones')
await pg.exec(sql('tests/integracion/oferta-posterior/schema.sql'))
await pg.exec(sql('migrations/209_condolencias.sql'))
await pg.exec(sql('migrations/210_oferta_posterior_ventas.sql'))
await pg.exec(`
  ALTER TABLE recordatorios ADD COLUMN recolecta_tecnico boolean DEFAULT false;
  -- Como en producción (Producción estampa el inicio al salir de PENDIENTE).
  ALTER TABLE compra_recordatorio_items ADD COLUMN fecha_inicio_prod date;
  CREATE TABLE aliados (id_aliado uuid PRIMARY KEY DEFAULT gen_random_uuid(), nombre text, ciudad text, localidad text,
    barrio text, direccion text, horario text, whatsapp text, telefono text, token_acceso text,
    estado text NOT NULL DEFAULT 'activo', activo boolean DEFAULT true);
  INSERT INTO especies (nombre) VALUES ('Canino'), ('Felino');
  INSERT INTO roles_personal (id, nombre) VALUES (1, 'COORDINADOR'), (2, 'TECNICO');
  INSERT INTO personal (nombre, rol_principal_id) VALUES ('Coordinadora', 1), ('Técnico', 2);
  -- La cédula que sembró la 168: $0 y con sus campos viejos.
  INSERT INTO recordatorios (nombre, categoria, requiere_imagen, solo_nombre, precio_base, max_fotos, campos_texto, activo)
  VALUES ('Cédula de mascota', 'fisico', true, false, 0, 1, '[{"label":"Color y señas particulares","cantidad":1}]', true),
         ('Memopet', 'fisico', true, false, 26000, 1, '[]', true);
  INSERT INTO aliados (nombre, ciudad, localidad, barrio, direccion, horario, whatsapp, token_acceso)
  VALUES ('Clínica Patitas', 'Bogotá', 'Chapinero', 'Galerías', 'Cra 10 # 20-30', 'L-S 8 a 6', '3009998877', 'patitas-a1b2c3d4'),
         ('Vet Inactiva', 'Bogotá', null, null, null, null, null, 'inactiva-00000000');
  UPDATE aliados SET activo = false WHERE nombre = 'Vet Inactiva';
`)
const [vieja] = await q(`SELECT id FROM recordatorios WHERE nombre = 'Cédula de mascota'`)
const m229 = sql('migrations/229_modulo_cedulas.sql')
await pg.exec(m229); ok('229 aplica')
await pg.exec(m229); ok('229 es idempotente (aplicarla dos veces no falla)')
const m230 = sql('migrations/230_cedula_fotos.sql')
await pg.exec(m230); await pg.exec(m230); ok('230 aplica y es idempotente')

const prods = await q(`SELECT id, cedula_tipo, nombre, precio_base::int AS precio, precio_publico, activo FROM recordatorios WHERE cedula_tipo IS NOT NULL ORDER BY precio_base`)
assert.deepEqual(prods.map(p => [p.cedula_tipo, p.precio]), [['MINI', 21000], ['GRANDE', 32000], ['COMBO', 43000]])
ok('tres productos: mini 21.000, grande 32.000, combo 43.000')
assert.equal(prods.find(p => p.cedula_tipo === 'GRANDE').id, vieja.id)
assert.equal(prods.find(p => p.cedula_tipo === 'GRANDE').nombre, 'Cédula grande')
ok('la «Cédula de mascota» de $0 pasó a ser la Cédula grande (misma fila, sin duplicar)')
assert.equal((await q(`SELECT count(*)::int n FROM recordatorios WHERE nombre ILIKE '%dula%'`))[0].n, 3)
ok('no quedó ninguna cédula repetida en el catálogo')
assert.equal((await q(`SELECT count(*)::int n FROM config_operativa WHERE modulo = 'CEDULAS'`))[0].n, 4)
ok('4 filas de configuración (activo, descuento 50 %, envío, datos de pago)')
await pg.exec(`UPDATE config_operativa SET valor = '5000' WHERE modulo = 'CEDULAS' AND clave = 'valor_envio'`)

const P = await import(`${SRC}/cedulas-portal.js`)
const { prefijoFotos } = await import(`${SRC}/catalogo-publico.js`)
const [MINI, GRANDE, COMBO] = prods.map(p => p.id)
const [{ id: CANINO }, { id: FELINO }] = await q(`SELECT id FROM especies ORDER BY id`)
const TOKEN = 'patitas-a1b2c3d4'
const AUT = { aceptada: true, politica_version: '1.1' }
const mascota = (nombre, extra = {}) => ({ nombre, especie_id: CANINO, sexo: 'Hembra', raza: 'criollo', color: 'negro',
  ciudad_nacimiento: 'bogotá', fecha_nacimiento: '2021-03-09', chip: '', ...extra })
const cuenta = async tabla => (await q(`SELECT count(*)::int n FROM ${tabla}`))[0].n
const borradorNuevo = async token => {
  const r = await P.abrirBorradorCedulas({ token, contexto: { ip: '10.0.0.1' } })
  assert.equal(r.status, 200); return r.body.borrador
}

// ── El formulario que ve cada quien ─────────────────────────────────────────
paso('Lo que muestra el formulario')
{
  const r = await P.verFormularioCedulas({ token: '' })
  assert.equal(r.status, 200); assert.equal(r.body.activo, true); assert.equal(r.body.aliado, null)
  assert.deepEqual(r.body.productos.map(p => p.precio), [21000, 32000, 43000])
  assert.equal(r.body.valor_envio, 5000)
  ok('familia: precios completos y envío')
  const v = await P.verFormularioCedulas({ token: TOKEN })
  assert.deepEqual(v.body.productos.map(p => p.precio), [10500, 16000, 21500])
  assert.deepEqual(v.body.productos.map(p => p.precio_publico), [21000, 32000, 43000])
  assert.equal(v.body.valor_envio, 0); assert.equal(v.body.aliado.nombre, 'Clínica Patitas')
  assert.equal(v.body.aliado.token_acceso, undefined)
  ok('veterinaria: 50 % en los tres, sin envío, y el token no se devuelve')
  assert.equal((await P.verFormularioCedulas({ token: 'no-existe' })).status, 404)
  assert.equal((await P.verFormularioCedulas({ token: 'inactiva-00000000' })).status, 404)
  ok('un enlace inventado o de una veterinaria inactiva no abre el formulario')
}

// ── Pedido de una familia: dos mascotas ─────────────────────────────────────
paso('Pedido de una familia')
const bFam = await borradorNuevo('')
const foto = (b, nombre) => `${prefijoFotos(b)}${nombre}.jpg`
const pedidoFamilia = {
  borrador: bFam, token: null, autorizacion: AUT, confirmo_datos: true,
  cedulas: [
    { recordatorio_id: GRANDE, cantidad: 1, foto_url: foto(bFam, 'luna'), mascota: mascota('luna', { chip: '900111' }) },
    { recordatorio_id: MINI, cantidad: 2, tamano_mini: 'Raza pequeña', foto_url: foto(bFam, 'tom'), mascota: mascota('tom', { especie_id: FELINO, sexo: 'Macho' }) },
  ],
  propietario: { nombre: 'ana', apellido: 'pérez', whatsapp: '300 123 4567', telefono: '6011234567', email: '' },
  entrega: { direccion: 'Calle 45 # 12-34', ciudad: 'Bogotá', barrio: 'Galerías', recibe: 'Ana Pérez', telefono: '3001234567' },
  pago: { modo: 'DESPUES' }, observaciones: 'Timbre dañado',
}
{
  assert.equal((await P.crearPedidoCedulas({ payload: { ...pedidoFamilia, confirmo_datos: false } })).status, 422)
  assert.equal((await P.crearPedidoCedulas({ payload: { ...pedidoFamilia, autorizacion: null } })).body.error, 'falta_autorizacion')
  assert.equal(await cuenta('compras_recordatorios'), 0)
  ok('sin confirmar los datos o sin autorización, no se crea nada')

  const r = await P.crearPedidoCedulas({ payload: pedidoFamilia, contexto: { ip: '10.0.0.1', userAgent: 'prueba' } })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.total, 32000 + 42000 + 5000)
  assert.deepEqual(r.body.pedidos.map(p => [p.mascota, p.total]), [['LUNA', 37000], ['TOM', 42000]])
  ok('total: grande 32.000 + 2 minis 42.000 + envío 5.000 cobrado UNA sola vez')

  const compras = await q(`SELECT c.*, m.nombre AS mascota, m.fallecida, m.fecha_nacimiento::text AS nac FROM compras_recordatorios c JOIN mascotas m ON m.id_mascota = c.mascota_id ORDER BY c.numero`)
  assert.equal(compras.length, 2)
  assert.equal(compras[0].id, bFam)
  assert.ok(compras.every(c => c.origen === 'CEDULA_WEB' && c.pedido_grupo === bFam && c.aliado_id === null))
  assert.equal(compras[0].cliente_id, compras[1].cliente_id)
  assert.deepEqual(compras.map(c => Number(c.valor_envio)), [5000, 0])
  assert.ok(compras.every(c => c.fallecida === false && c.nac === '2021-03-09'))
  assert.equal(compras[0].pago_cliente.modo, 'DESPUES')
  assert.equal(compras[0].entrega.direccion, 'Calle 45 # 12-34')
  ok('una compra por mascota, mismo dueño, atadas por pedido_grupo; mascotas vivas con su fecha')

  const [cli] = await q(`SELECT * FROM clientes WHERE id_cliente = $1`, [compras[0].cliente_id])
  assert.equal(cli.nombre, 'ANA'); assert.equal(cli.whatsapp, '3001234567')
  const items = await q(`SELECT i.*, c.numero FROM compra_recordatorio_items i JOIN compras_recordatorios c ON c.id = i.compra_id ORDER BY c.numero`)
  assert.deepEqual(items.map(i => [i.nombre, i.cantidad, Number(i.precio_unitario)]), [['Cédula grande', 1, 32000], ['Mini cédula', 2, 21000]])
  assert.deepEqual(items[0].datos_cliente, {
    'Fecha de nacimiento': ['2021-03-09'], 'Ciudad de nacimiento': ['BOGOTÁ'], 'Color': ['NEGRO'], 'Número de chip': ['900111'],
    'Adulto responsable': ['ANA PÉREZ'], 'Número de contacto': ['3001234567'], 'Número adicional': ['6011234567'],
  })
  assert.deepEqual(items[1].datos_cliente['Tamaño de la mini cédula'], ['Raza pequeña'])
  assert.deepEqual(items[0].imagenes_urls, [foto(bFam, 'luna')])
  ok('la línea guarda lo que imprime la cédula: datos en mayúscula, dueño, números, chip, tamaño y foto')

  const aut = await q(`SELECT * FROM autorizaciones_datos WHERE origen = 'FORMULARIO_CEDULAS'`)
  assert.equal(aut.length, 1); assert.equal(aut[0].cliente_id, cli.id_cliente); assert.equal(aut[0].aliado_id, null)
  ok('una sola constancia de autorización para el dueño')
  assert.ok((await q(`SELECT usado_en FROM compra_web_borradores WHERE id = $1`, [bFam]))[0].usado_en)
  const avisos = await q(`SELECT titulo, mensaje FROM notificaciones`)
  assert.equal(avisos.length, 1); assert.match(avisos[0].titulo, /PEDIDO DE CÉDULAS/); assert.match(avisos[0].mensaje, /paga después/)
  ok('el borrador queda usado y coordinación recibe el aviso (el técnico no)')
  const ev = await q(`SELECT detalle FROM compra_recordatorio_eventos WHERE tipo = 'CREADA'`)
  assert.equal(ev.length, 2); assert.equal(ev[0].detalle.confirmo_datos, true)
  ok('cada compra deja su evento con la confirmación de datos')

  const otra = await P.crearPedidoCedulas({ payload: pedidoFamilia })
  assert.equal(otra.status, 200); assert.equal(otra.body.repetida, true); assert.equal(otra.body.total, 79000)
  assert.equal(await cuenta('compras_recordatorios'), 2)
  ok('reintento tras un corte de red: devuelve el mismo pedido, no duplica')
}

// ── Pedido de una veterinaria: dos dueños distintos ─────────────────────────
paso('Pedido de una veterinaria')
const [ali] = await q(`SELECT id_aliado FROM aliados WHERE token_acceso = $1`, [TOKEN])
{
  const b = await borradorNuevo(TOKEN)
  const payload = {
    borrador: b, token: TOKEN, autorizacion: AUT, confirmo_datos: true,
    cedulas: [
      { recordatorio_id: COMBO, cantidad: 1, tamano_mini: 'Raza grande', foto_url: foto(b, 'kira'), mascota: mascota('kira'),
        responsable: { nombre: 'carlos ruiz', whatsapp: '311 555 6677', telefono2: '' } },
      { recordatorio_id: GRANDE, cantidad: 1, foto_url: foto(b, 'max'), mascota: mascota('max', { sexo: 'Macho' }),
        responsable: { nombre: 'marta díaz', whatsapp: '3201112233', telefono2: '3200000000' } },
    ],
    // Aunque el navegador mande esto, la veterinaria no escoge ni entrega ni pago:
    entrega: { direccion: 'Otra parte', ciudad: 'Cali', recibe: 'X', telefono: '3000000000' }, pago: { modo: 'DESPUES' },
  }
  assert.equal((await P.crearPedidoCedulas({ payload: { ...payload, token: 'no-existe' } })).status, 404)
  const sinDueno = { ...payload, cedulas: [{ ...payload.cedulas[0], responsable: { nombre: '', whatsapp: '' } }] }
  assert.match((await P.crearPedidoCedulas({ payload: sinDueno })).body.error, /adulto responsable de KIRA/)
  assert.equal(await cuenta('compras_recordatorios'), 2)
  ok('token inválido o cédula sin dueño: no se crea nada')

  const r = await P.crearPedidoCedulas({ payload })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.total, 21500 + 16000)
  ok('precio de aliado: combo 21.500 + grande 16.000, sin envío')

  const compras = await q(`SELECT * FROM compras_recordatorios WHERE pedido_grupo = $1 ORDER BY numero`, [b])
  assert.equal(compras.length, 2)
  assert.ok(compras.every(c => c.origen === 'CEDULA_ALIADO' && c.aliado_id === ali.id_aliado && Number(c.valor_envio) === 0))
  assert.notEqual(compras[0].cliente_id, compras[1].cliente_id)
  // La veterinaria escribe el nombre completo en un campo: se parte en nombre y apellido (NOT NULL).
  const [marta] = await q(`SELECT nombre, apellido FROM clientes WHERE id_cliente = $1`, [compras[1].cliente_id])
  assert.deepEqual([marta.nombre, marta.apellido], ['MARTA', 'DÍAZ'])
  assert.ok(compras.every(c => c.pago_cliente.modo === 'ALIADO'))
  assert.equal(compras[0].entrega.direccion, 'Cra 10 # 20-30'); assert.equal(compras[0].entrega.recibe, 'Clínica Patitas')
  assert.match(compras[0].entrega.indicaciones, /establecimiento/)
  ok('cada cédula con su dueño; se entrega en el establecimiento y se cobra a la veterinaria')

  const items = await q(`SELECT i.datos_cliente FROM compra_recordatorio_items i JOIN compras_recordatorios c ON c.id = i.compra_id WHERE c.pedido_grupo = $1 ORDER BY c.numero`, [b])
  assert.deepEqual(items[1].datos_cliente['Adulto responsable'], ['MARTA DÍAZ'])
  assert.deepEqual(items[1].datos_cliente['Número adicional'], ['3200000000'])
  const aut = await q(`SELECT * FROM autorizaciones_datos WHERE aliado_id = $1`, [ali.id_aliado])
  assert.equal(aut.length, 2); assert.match(aut[0].notas, /Clínica Patitas, que declara tener la autorización/)
  ok('una constancia por dueño, declarada por la veterinaria')

  const [conNombre] = await q(
    `SELECT (SELECT al.nombre FROM public.aliados al WHERE al.id_aliado = (to_jsonb(c)->>'aliado_id')::uuid) AS aliado_nombre
       FROM public.compras_recordatorios c WHERE c.id = $1`, [b])
  assert.equal(conNombre.aliado_nombre, 'Clínica Patitas')
  ok('la lista de compras puede mostrar de qué veterinaria vino')
}

// ── Lo que no debe pasar ────────────────────────────────────────────────────
paso('Bordes')
{
  const antes = { compras: await cuenta('compras_recordatorios'), clientes: await cuenta('clientes'), mascotas: await cuenta('mascotas') }
  const b = await borradorNuevo('')
  const base = { ...pedidoFamilia, borrador: b, cedulas: [{ recordatorio_id: GRANDE, cantidad: 1, foto_url: foto(b, 'luna'), mascota: mascota('luna') }] }

  const ajena = { ...base, cedulas: [{ ...base.cedulas[0], foto_url: foto(bFam, 'luna') }] }
  assert.match((await P.crearPedidoCedulas({ payload: ajena })).body.error, /no es válida/)
  const [memopet] = await q(`SELECT id FROM recordatorios WHERE nombre = 'Memopet'`)
  assert.match((await P.crearPedidoCedulas({ payload: { ...base, cedulas: [{ ...base.cedulas[0], recordatorio_id: memopet.id }] } })).body.error, /ya no está disponible/)
  assert.match((await P.crearPedidoCedulas({ payload: { ...base, entrega: { ciudad: 'Bogotá' } } })).body.error, /dirección de entrega/)
  assert.match((await P.crearPedidoCedulas({ payload: { ...base, pago: {} } })).body.error, /cómo vas a pagar/)
  assert.deepEqual({ compras: await cuenta('compras_recordatorios'), clientes: await cuenta('clientes'), mascotas: await cuenta('mascotas') }, antes)
  ok('foto de otra carpeta, producto que no es cédula, sin dirección o sin pago: se rechaza y no queda nada a medias')

  const r = await P.crearPedidoCedulas({ payload: base })
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(await cuenta('clientes'), antes.clientes)
  assert.equal(await cuenta('mascotas'), antes.mascotas)
  ok('la misma familia pide otra cédula de la misma mascota: no se duplican ni el cliente ni la mascota')

  // ── Recorte de la foto (la carita sin fondo) ──
  // El servicio `orbit-recorte` se reemplaza por un doble: aquí se prueba lo que
  // decide el backend (a quién atiende y qué hace cuando el servicio falla).
  const bRec = (await P.abrirBorradorCedulas({ token: '' })).body.borrador
  const jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(2000)])
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)])
  let llamadas = 0
  const servicio = (status, cuerpo, tipo = 'carita') => async () => { llamadas++; return new Response(cuerpo, { status, headers: { 'x-recorte': tipo } }) }
  let rec = await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: servicio(200, png) })
  assert.equal(rec.status, 200); assert.equal(rec.tipo, 'carita'); assert.ok(rec.png.equals(png))
  ok('recorte: con un borrador vivo y una foto, devuelve el PNG del servicio')

  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: servicio(422, '{}') })).body.error, 'sin_mascota')
  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: servicio(500, 'x') })).status, 503)
  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: servicio(200, 'no es un png') })).status, 503)
  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: async () => { throw new Error('ECONNREFUSED') } })).status, 503)
  ok('recorte: sin mascota, servicio caído o respuesta rara → error claro, nunca una excepción')

  llamadas = 0
  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: Buffer.alloc(3000), traer: servicio(200, png) })).status, 400)
  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: 'texto', traer: servicio(200, png) })).status, 400)
  assert.equal((await P.recortarFotoCedula({ borrador: 'x', imagen: jpg, traer: servicio(200, png) })).status, 400)
  assert.equal((await P.recortarFotoCedula({ borrador: '99999999-9999-4999-8999-999999999999', imagen: jpg, traer: servicio(200, png) })).status, 404)
  assert.equal(llamadas, 0)
  ok('recorte: lo que no es una imagen o no trae un borrador vivo ni siquiera llega al servicio')

  const conRec = c => ({ ...base, borrador: bRec, cedulas: [{ ...base.cedulas[0], foto_url: foto(bRec, 'luna'), ...c }] })
  assert.match((await P.crearPedidoCedulas({ payload: conRec({ foto_recorte_url: foto(b, 'ajeno') }) })).body.error, /no es válida/)
  const rRec = await P.crearPedidoCedulas({ payload: conRec({ foto_recorte_url: foto(bRec, 'luna-carita') }) })
  assert.equal(rRec.status, 201, JSON.stringify(rRec.body))
  const [itRec] = await q(`SELECT imagenes_urls FROM compra_recordatorio_items WHERE compra_id = $1`, [bRec])
  assert.deepEqual(itRec.imagenes_urls, [foto(bRec, 'luna'), foto(bRec, 'luna-carita')])
  ok('pedido con recorte: la línea guarda la foto original y, después, la carita; un recorte de otra carpeta se rechaza')

  assert.equal((await P.recortarFotoCedula({ borrador: bRec, imagen: jpg, traer: servicio(200, png) })).status, 404)
  ok('recorte: un borrador ya usado no recorta más')

  // ── La hoja de impresión (el PDF con el arte real) ──
  // Se prueba la consulta y el HTML; el PDF en sí lo imprime Chromium.
  const C = await import(`${SRC}/pdf-plantillas/cedula-mascota.js`)
  const [lin] = await q(`SELECT id FROM compra_recordatorio_items WHERE compra_id = $1`, [bRec])
  const fila = await C.cargarCedula(bRec, lin.id)
  assert.equal(fila.cedula_tipo, 'GRANDE'); assert.equal(fila.imagenes_urls.length, 2)
  const hoja = C.htmlCedulaMascota({ r: fila, foto: 'data:image/png;base64,AAAA', recortada: true, hoy: '2026-11-30' })
  assert.deepEqual(hoja.caras, ['grande-frente', 'grande-reverso'])
  assert.equal(hoja.valores.expedicion, '30/11/2026')
  assert.equal(hoja.valores.nombre, 'LUNA')
  assert.match(hoja.valores.id, /^\d{8}_[A-ZÁÉÍÓÚÑ]{1,2}$/)
  assert.deepEqual(hoja.hojas.map(h => [h.cara, h.cuantas, h.primero, h.media]),
    [['grande-frente', 1, 0, false], ['grande-reverso', 1, 1, false]])
  assert.ok(hoja.html.includes('>LUNA<'))
  // Una hoja lista sale LIMPIA, como el archivo de Illustrator: ni rótulos ni avisos.
  assert.ok(!hoja.html.includes('NO IMPRIMIR') && !hoja.html.includes('CR-'))
  // Y la tarjeta va en el mismo sitio de la A4 que en el archivo (puntos).
  assert.ok(hoja.html.includes('left:87.50pt;top:25.00pt;width:248.00pt;height:165.00pt'))
  ok('hoja de impresión: lee la línea con su producto y sus dos fotos; sale limpia y con la tarjeta en el sitio del archivo original')

  // Sin ajustes, el reverso cae en el puesto contrario al del frente (al voltear
  // la hoja se invierten, David 1-dic).
  const [, , pagReversoNormal] = hoja.html.split('<div class="pag">')
  assert.ok(pagReversoNormal.includes('left:86.00pt;top:199.00pt') && !pagReversoNormal.includes('top:26.50pt'))
  // Ordenar y girar (1-dic): el frente en el puesto de abajo y con media vuelta;
  // el reverso lo sigue: arriba y también con media vuelta. Los puestos son los del archivo, ni uno más.
  const orden = C.htmlCedulaMascota({ r: { ...fila, ajustes: { hoja: { 'grande-frente': { p: 1, g: 180 }, 'grande-reverso': { p: 1 } } } },
    foto: 'data:image/png;base64,AAAA', recortada: true, hoy: '2026-11-30' })
  const [pagFrente, pagReverso] = orden.html.split('<div class="pag">').slice(1)
  assert.ok(pagFrente.includes('left:86.50pt;top:198.50pt') && !pagFrente.includes('top:25.00pt'))
  assert.ok(pagFrente.includes('rotate(180deg)'))
  assert.ok(pagReverso.includes('left:85.50pt;top:26.50pt') && pagReverso.includes('rotate(180deg)'))
  // Con media vuelta la grande conserva su tamaño (no se acuesta).
  assert.ok(pagFrente.includes('width:251.50pt;height:162.50pt'))
  ok('hoja de impresión: el frente puede ir en el otro puesto y con media vuelta; el reverso lo sigue solo, sin cambiar de tamaño')

  const mini = { ...fila, cedula_tipo: 'COMBO', cantidad: 9, datos_cliente: { ...fila.datos_cliente, 'Tamaño de la mini cédula': ['Raza grande'], 'Número de chip': ['900111'] } }
  const hojaMini = C.htmlCedulaMascota({ r: mini, foto: 'data:image/jpeg;base64,AAAA', recortada: false })
  assert.deepEqual(hojaMini.caras, ['grande-frente', 'grande-reverso', 'mini-grande-frente', 'mini-grande-reverso'])
  assert.equal(hojaMini.copias, 4); assert.equal(hojaMini.valores.id, '900111')
  assert.ok(hojaMini.html.includes('NO IMPRIMIR TODAVÍA') && hojaMini.html.includes('FOTO SIN RECORTAR') && hojaMini.html.includes('SIN QR'))
  // Dos grandes o cuatro minis por hoja: 4 copias = 2 hojas por cara de la grande y 1 por cara de la mini.
  assert.deepEqual(hojaMini.hojas.map(h => [h.cara, h.cuantas]), [['grande-frente', 2], ['grande-frente', 2], ['grande-reverso', 2], ['grande-reverso', 2],
    ['mini-grande-frente', 4], ['mini-grande-reverso', 4]])
  assert.ok(hojaMini.html.includes('rotate(-90deg)') && hojaMini.html.includes('rotate(90deg)'))
  assert.deepEqual(Object.keys(C.HOJA).sort(), ['grande-frente', 'grande-reverso', 'mini-grande-frente', 'mini-grande-reverso', 'mini-pequena-frente', 'mini-pequena-reverso'])
  ok('hoja de impresión: combo con la mini del tamaño pedido, 2 grandes o 4 minis por hoja y giradas, chip como Nº_ID, y aviso de NO IMPRIMIR si falta el recorte o el QR')

  // ── Impresión por tanda (1-dic) ──
  const lista = (r, extra = {}) => ({ r, foto: 'data:image/png;base64,AAAA', recortada: true, qr: '<svg></svg>', imagenes: {}, ...extra })
  const toby = { ...fila, item_id: 'i-toby', mascota: 'Toby', cedula_tipo: 'MINI', cantidad: 1, datos_cliente: { ...fila.datos_cliente, 'Tamaño de la mini cédula': ['Raza pequeña'] } }
  const max = { ...fila, item_id: 'i-max', mascota: 'Max', cedula_tipo: 'COMBO', cantidad: 2, datos_cliente: { ...fila.datos_cliente, 'Tamaño de la mini cédula': ['Raza pequeña'] },
    ajustes: { hoja: { 'mini-pequena-frente': { p: 3, g: 180 } } } }
  const tanda = C.htmlTanda([lista(fila, { imagenes: { huella: { src: 'data:image/png;base64,PATALUNA' } } }), lista(toby),
    lista(max, { imagenes: { huella: { src: 'data:image/png;base64,PATAMAX' } } })], '2026-12-01')
  assert.deepEqual(tanda.problemas, [])
  // Grandes con grandes (Luna + 2 de Max = 2 hojas), las 3 minis pequeñas juntas en 1 hoja; cada frente seguido de su reverso.
  assert.deepEqual(tanda.hojas.map(h => [h.cara, h.mascotas.join('+')]), [
    ['grande-frente', 'LUNA+MAX'], ['grande-reverso', 'LUNA+MAX'], ['grande-frente', 'MAX'], ['grande-reverso', 'MAX'],
    ['mini-pequena-frente', 'TOBY+MAX+MAX'], ['mini-pequena-reverso', 'TOBY+MAX+MAX']])
  const pags = tanda.html.split('<div class="pag">').slice(1)
  assert.equal(pags.length, 6)
  // Hoja 1: Luna arriba y Max abajo; en su reverso, invertidos (Luna abajo, Max arriba).
  const puestos = pag => pag.split('class="puesto"').slice(1)
  const [fLuna, fMax] = puestos(pags[0]), [rLuna, rMax] = puestos(pags[1])
  assert.ok(fLuna.includes('top:25.00pt') && fLuna.includes('>LUNA<') && fMax.includes('top:198.50pt') && fMax.includes('>MAX<'))
  assert.ok(rLuna.includes('top:199.00pt') && rLuna.includes('PATALUNA') && rMax.includes('top:26.50pt') && rMax.includes('PATAMAX'))
  // Las minis: 3 de 4 puestos; el puesto escogido para Max sola no manda en la tanda, su media vuelta sí.
  const minis = pags[4].split('class="puesto"').slice(1)
  assert.equal(minis.length, 3)
  assert.ok(minis[0].includes('rotate(-90deg)') && minis[1].includes('rotate(90deg)') && minis[2].includes('rotate(90deg)'))
  assert.ok(minis[0].includes('left:87.20pt;top:50.70pt') && minis[2].includes('left:87.20pt;top:224.20pt'))
  // En el reverso de las minis, la primera (Toby, arriba a la izquierda) cae abajo a la derecha.
  assert.ok(pags[5].split('class="puesto"')[1].includes('left:241.00pt;top:224.50pt'))
  assert.ok(!tanda.html.includes('NO IMPRIMIR') && !tanda.html.includes('CR-'))
  ok('tanda: junta grandes con grandes y minis con minis (2 y 4 por hoja), cada reverso detrás de su frente y con la media vuelta de cada una')

  const mala = C.htmlTanda([lista(fila), lista(toby, { recortada: false }), lista({ ...max, anulada_en: new Date() })], '2026-12-01')
  assert.equal(mala.html, null)
  assert.deepEqual(mala.problemas.map(p => [p.mascota, p.avisos.length]), [['TOBY', 1], ['MAX', 1]])
  assert.match(mala.problemas[0].avisos[0], /SIN RECORTAR/); assert.match(mala.problemas[1].avisos[0], /ANULADA/)
  ok('tanda: si a una le falta algo (foto sin recortar, compra anulada), no sale nada y se dice cuál')

  assert.equal(await C.qrDelPropietario('6015551234'), null)
  ok('hoja de impresión: un fijo no genera QR')

  const vieja = { ...fila, cedula_tipo: null, cantidad: 1, datos_cliente: null, fecha_nacimiento: null, imagenes_urls: [], whatsapp: '3001112233', telefono: '6015551234' }
  const hojaVieja = C.htmlCedulaMascota({ r: vieja })
  assert.deepEqual(hojaVieja.caras, ['grande-frente', 'grande-reverso'])
  assert.equal(hojaVieja.valores.id, ''); assert.equal(hojaVieja.valores.ciudad, ''); assert.equal(hojaVieja.valores.contacto, '3001112233')
  assert.ok(hojaVieja.html.includes('SIN FOTO') && !hojaVieja.html.includes('undefined') && !hojaVieja.html.includes('null'))
  ok('hoja de impresión: una compra vieja sin datos del formulario sale como cédula grande, con lo que falta en blanco')

  // ── Cédulas dentro de Orbit: tablero, cartera y ajustes a mano ──
  const O = await import(`${SRC}/cedulas-orbit.js`)
  const resp = () => { const r = { codigo: 200, cuerpo: null, status(c) { r.codigo = c; return r }, json(x) { r.cuerpo = x; return r } }; return r }
  const listar = async query => { const r = resp(); await O.listarCedulas({ query }, r); assert.equal(r.codigo, 200, JSON.stringify(r.cuerpo)); return r.cuerpo }
  const [coord] = await q(`SELECT id FROM personal WHERE nombre = 'Coordinadora'`)

  const todo = await listar({})
  assert.equal(todo.cedulas.length, 6)
  assert.ok(todo.cedulas.every(c => c.item_id && c.compra_id && c.estado_item === 'PENDIENTE' && c.ajustada === false))
  assert.equal(todo.resumen.por_hacer, 6); assert.equal(todo.resumen.listas, 0)
  assert.equal(Number(todo.resumen.por_cobrar_aliados), 21500 + 16000)
  const [{ s: debenFamilias }] = await q(`SELECT sum(total - valor_pagado)::int s FROM compras_recordatorios WHERE aliado_id IS NULL`)
  assert.equal(Number(todo.resumen.por_cobrar_familias), debenFamilias)
  assert.deepEqual(todo.cartera.map(v => [v.nombre, v.pedidos, Number(v.saldo)]), [['Clínica Patitas', 2, 37500]])
  ok('tablero de cédulas: una fila por cédula, lo que falta por hacer y la cartera separada (familias / cada veterinaria)')

  const kira = (await listar({ q: 'kira' })).cedulas
  assert.equal(kira.length, 1)
  assert.deepEqual([kira[0].cedula_tipo, kira[0].tamano, kira[0].aliado_nombre, kira[0].fotos], ['COMBO', 'Raza grande', 'Clínica Patitas', 1])
  assert.equal((await listar({ quien: 'ALIADO' })).cedulas.length, 2)
  assert.equal((await listar({ quien: 'FAMILIA' })).cedulas.length, 4)
  assert.equal((await listar({ aliado: ali.id_aliado })).cedulas.length, 2)
  assert.equal((await listar({ pago: 'COMPLETO' })).cedulas.length, 0)
  // La veterinaria paga una de las dos (el pago real lo registra Compras; aquí solo se lee).
  await pg.query(`UPDATE compras_recordatorios SET valor_pagado = total WHERE id = $1`, [kira[0].compra_id])
  const trasPago = await listar({})
  assert.deepEqual(trasPago.cartera.map(v => [v.pedidos, Number(v.saldo)]), [[1, 16000]])
  assert.equal((await listar({ pago: 'COMPLETO' })).cedulas.length, 1)
  assert.equal((await listar({ aliado: ali.id_aliado, pago: 'PENDIENTE' })).cedulas[0].mascota_nombre, 'MAX')
  ok('tablero de cédulas: filtros por quién la pidió, veterinaria y pago; la cartera baja cuando se registra el pago')

  const pedir = (ajustes, ids = {}) => ({ params: { compraId: bRec, itemId: lin.id, ...ids }, body: { ajustes }, personal: { id: coord.id } })
  let rr = resp(); await O.datosCedula(pedir(), rr)
  assert.equal(rr.codigo, 200, JSON.stringify(rr.cuerpo))
  assert.equal(rr.cuerpo.valores.nombre, 'LUNA'); assert.equal(rr.cuerpo.ajustes, null)
  assert.deepEqual(rr.cuerpo.caras, ['grande-frente', 'grande-reverso']); assert.equal(rr.cuerpo.fotos.cara.original, foto(bRec, 'luna'))
  assert.equal(rr.cuerpo.fotos.cara.recorte, foto(bRec, 'luna-carita')); assert.equal(rr.cuerpo.hojas, 2)
  ok('editor: abre la cédula con lo que lleva escrito, sus caras y su foto')

  rr = resp(); await O.guardarAjustes(pedir({
    textos: { nombre: ' Luna  B. ', inventado: 'x' },
    mover: { 'grande-frente': { nombre: { dx: 2, dy: -1, s: 1.1 }, raza: { dx: 0, dy: 0, s: 1 } } },
  }), rr)
  assert.equal(rr.codigo, 200, JSON.stringify(rr.cuerpo))
  const guardado = { textos: { nombre: 'Luna B.' }, mover: { 'grande-frente': { nombre: { dx: 2, dy: -1, s: 1.1 } } } }
  assert.deepEqual(rr.cuerpo.ajustes, guardado)
  assert.equal(rr.cuerpo.valores.nombre, 'LUNA')
  assert.deepEqual((await q(`SELECT cedula_ajustes FROM compra_recordatorio_items WHERE id = $1`, [lin.id]))[0].cedula_ajustes, guardado)
  const [evAj] = await q(`SELECT detalle, por FROM compra_recordatorio_eventos WHERE compra_id = $1 AND tipo = 'DATOS_ITEM'`, [bRec])
  assert.deepEqual(evAj.detalle.textos, ['nombre']); assert.deepEqual(evAj.detalle.movidos, ['grande-frente:nombre']); assert.equal(evAj.por, coord.id)
  assert.equal((await q(`SELECT nombre FROM mascotas m JOIN compras_recordatorios c ON c.mascota_id = m.id_mascota WHERE c.id = $1`, [bRec]))[0].nombre, 'LUNA')
  ok('editor: guarda solo lo que se entiende, deja constancia en la bitácora y NO cambia los datos de la mascota')

  const hojaAj = C.htmlCedulaMascota({ r: await C.cargarCedula(bRec, lin.id), foto: 'data:image/png;base64,AAAA', recortada: true, hoy: '2026-11-30' })
  assert.ok(hojaAj.html.includes('>Luna B.<') && !hojaAj.html.includes('>LUNA<'))
  assert.ok(hojaAj.html.includes('top:30.5%;left:9.5%') && hoja.html.includes('top:31.5%;left:7.5%') && !hojaAj.html.includes('top:31.5%;left:7.5%'))
  assert.ok(hojaAj.html.includes('left:87.50pt;top:25.00pt;width:248.00pt;height:165.00pt'))
  assert.equal((await listar({ q: String(fila.numero) })).cedulas[0].ajustada, true)
  ok('editor: la hoja de impresión sale con el texto cambiado y el dato movido; la tarjeta sigue en su sitio de la hoja')

  rr = resp(); await O.guardarAjustes(pedir({ mover: { 'grande-frente': { nombre: { dx: 0, dy: 0, s: 1 } } } }), rr)
  assert.equal(rr.cuerpo.ajustes, null)
  assert.equal((await q(`SELECT cedula_ajustes FROM compra_recordatorio_items WHERE id = $1`, [lin.id]))[0].cedula_ajustes, null)
  assert.ok(C.htmlCedulaMascota({ r: await C.cargarCedula(bRec, lin.id), foto: 'data:image/png;base64,AAAA', recortada: true }).html.includes('>LUNA<'))
  ok('editor: quitar los ajustes devuelve la cédula a como la arma Orbit')

  rr = resp(); await O.guardarAjustes(pedir(guardado, { itemId: 'x' }), rr); assert.equal(rr.codigo, 400)
  rr = resp(); await O.guardarAjustes(pedir(guardado, { itemId: '99999999-9999-4999-8999-999999999999' }), rr); assert.equal(rr.codigo, 404)
  await pg.query(`UPDATE compras_recordatorios SET anulada_en = now() WHERE id = $1`, [bRec])
  rr = resp(); await O.guardarAjustes(pedir(guardado), rr); assert.equal(rr.codigo, 400)
  rr = resp(); await O.datosCedula(pedir(), rr); assert.equal(rr.cuerpo.anulada, true)
  assert.equal((await listar({})).resumen.por_hacer, 5)
  await pg.query(`UPDATE compras_recordatorios SET anulada_en = NULL WHERE id = $1`, [bRec])
  ok('editor: una línea que no existe o una compra anulada no se ajusta; la anulada sale de las cifras')

  // Tanda impresa: las Pendiente pasan a En proceso; una Lista o de compra anulada no se toca.
  const [l2, l3] = (await listar({})).cedulas.filter(c => c.item_id !== lin.id)
  await pg.query(`UPDATE compra_recordatorio_items SET estado = 'LISTO' WHERE id = $1`, [l2.item_id])
  await pg.query(`UPDATE compras_recordatorios SET anulada_en = now() WHERE id = $1`, [l3.compra_id])
  assert.equal(await O.marcarEnProceso([lin.id, l2.item_id, l3.item_id], coord.id), 1)
  const estados = Object.fromEntries((await q(`SELECT id, estado, fecha_inicio_prod FROM compra_recordatorio_items WHERE id = ANY($1::uuid[])`, [[lin.id, l2.item_id, l3.item_id]])).map(r => [r.id, r]))
  assert.equal(estados[lin.id].estado, 'EN_PROCESO'); assert.ok(estados[lin.id].fecha_inicio_prod)
  assert.equal(estados[l2.item_id].estado, 'LISTO'); assert.equal(estados[l3.item_id].estado, 'PENDIENTE')
  const [evT] = await q(`SELECT detalle, por FROM compra_recordatorio_eventos WHERE item_id = $1 AND tipo = 'ESTADO_ITEM'`, [lin.id])
  assert.deepEqual([evT.detalle.de, evT.detalle.a, evT.detalle.motivo, evT.por], ['PENDIENTE', 'EN_PROCESO', 'impresa en tanda', coord.id])
  assert.equal(await O.marcarEnProceso([lin.id], coord.id), 0)
  let rt = resp(); await O.imprimirTanda({ body: { items: [] }, personal: { id: coord.id } }, rt); assert.equal(rt.codigo, 400)
  rt = resp(); await O.imprimirTanda({ body: { items: Array.from({ length: 21 }, () => ({ compra_id: crypto.randomUUID(), item_id: crypto.randomUUID() })) }, personal: { id: coord.id } }, rt)
  assert.equal(rt.codigo, 400); assert.match(rt.cuerpo.error, /Máximo 20/)
  await pg.query(`UPDATE compra_recordatorio_items SET estado = 'PENDIENTE', fecha_inicio_prod = NULL WHERE id = ANY($1::uuid[])`, [[lin.id, l2.item_id]])
  await pg.query(`UPDATE compras_recordatorios SET anulada_en = NULL WHERE id = $1`, [l3.compra_id])
  ok('tanda: al imprimir, las Pendiente pasan a En proceso con su fecha y su bitácora; las Listas y las anuladas no se tocan; máximo 20')

  // ── Las demás fotos: huella, QR y otra foto para la mini (migr. 230) ──
  const [linKira] = await q(`SELECT i.id, i.compra_id, i.cedula_fotos FROM compra_recordatorio_items i JOIN compras_recordatorios c ON c.id = i.compra_id JOIN mascotas m ON m.id_mascota = c.mascota_id WHERE m.nombre = 'KIRA'`)
  assert.deepEqual(Object.keys(linKira.cedula_fotos), ['cara'])
  ok('fotos: un pedido sin huella ni QR guarda solo la foto de la mascota')

  const bF = (await P.abrirBorradorCedulas({ token: '' })).body.borrador
  const conFotos = extra => ({ ...base, borrador: bF, cedulas: [{ recordatorio_id: COMBO, cantidad: 1, tamano_mini: 'Raza grande',
    foto_url: foto(bF, 'nala'), foto_recorte_url: foto(bF, 'nala-c'), mascota: mascota('nala'), ...extra }] })
  assert.match((await P.crearPedidoCedulas({ payload: conFotos({ foto_huella_url: foto(b, 'ajena') }) })).body.error, /huella de NALA no es válida/)
  assert.match((await P.crearPedidoCedulas({ payload: conFotos({ foto_qr_url: 'https://otro.sitio/qr.png' }) })).body.error, /QR de NALA no es válida/)
  const rF = await P.crearPedidoCedulas({ payload: conFotos({
    foto_huella_url: foto(bF, 'pata'), foto_huella_recorte_url: foto(bF, 'pata-c'), foto_qr_url: foto(bF, 'qr'),
    foto_mini_url: foto(bF, 'nala2'), foto_mini_recorte_url: foto(bF, 'nala2-c') }) })
  assert.equal(rF.status, 201, JSON.stringify(rF.body))
  const [linF] = await q(`SELECT id, cedula_fotos, imagenes_urls FROM compra_recordatorio_items WHERE compra_id = $1`, [bF])
  assert.deepEqual(linF.cedula_fotos, {
    cara: { original: foto(bF, 'nala'), recorte: foto(bF, 'nala-c') }, mini: { original: foto(bF, 'nala2'), recorte: foto(bF, 'nala2-c') },
    huella: { original: foto(bF, 'pata'), recorte: foto(bF, 'pata-c') }, qr: { original: foto(bF, 'qr') } })
  assert.deepEqual(linF.imagenes_urls, [foto(bF, 'nala'), foto(bF, 'nala-c')])
  ok('fotos: el combo guarda cara, otra para la mini, huella y QR; una foto de otra carpeta se rechaza')

  const filaF = await C.cargarCedula(bF, linF.id)
  const im = s => ({ src: `data:image/png;base64,${s}`, recortada: true })
  const hojaF = C.htmlCedulaMascota({ r: filaF, foto: 'data:image/png;base64,CARA', recortada: true,
    imagenes: { mini: im('MINI'), huella: im('PATA'), qr: im('QRFOTO') } })
  const pag = n => hojaF.html.split('<div class="pag">')[n]
  assert.ok(pag(1).includes('base64,CARA"') && !pag(1).includes('base64,MINI"'))
  assert.ok(pag(2).includes('class="huella"') && pag(2).includes('base64,PATA"'))
  assert.ok(pag(3).includes('base64,MINI"') && !pag(3).includes('base64,CARA"'))
  assert.ok(pag(4).includes('base64,QRFOTO"') && !hojaF.html.includes('SIN QR'))
  const sinExtras = C.htmlCedulaMascota({ r: filaF, foto: 'data:image/png;base64,CARA', recortada: true, qr: '<svg id="generado"></svg>' })
  assert.ok(sinExtras.html.split('<div class="pag">')[3].includes('base64,CARA"'))
  assert.ok(sinExtras.html.includes('class="huella"') && sinExtras.html.includes('id="generado"'))
  ok('fotos en la hoja: la mini usa su propia foto, el reverso lleva la huella de la mascota y el QR de la foto; sin ellas, la cara, la huella del diseño y el QR de Orbit')

  const pedirF = (cuerpo, ids = {}) => ({ params: { compraId: bF, itemId: linF.id, ...ids }, body: cuerpo, personal: { id: coord.id } })
  const propia = `compras-recordatorios/${bF}/fotos/`
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'huella', original: `${propia}pata-nueva.jpg` }), rr)
  assert.equal(rr.codigo, 200, JSON.stringify(rr.cuerpo))
  assert.deepEqual(rr.cuerpo.fotos.huella, { original: `${propia}pata-nueva.jpg` })
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'huella', recorte: `${propia}pata-nueva.png` }), rr)
  assert.deepEqual(rr.cuerpo.fotos.huella, { original: `${propia}pata-nueva.jpg`, recorte: `${propia}pata-nueva.png` })
  ok('ajustar fotos: subir otra borra el recorte viejo; «recortar de nuevo» conserva la original')
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'mini', quitar: true }), rr)
  assert.equal(rr.cuerpo.fotos.mini, undefined); assert.ok(rr.cuerpo.fotos.cara.original)
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'cara', quitar: true }), rr); assert.equal(rr.codigo, 400)
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'qr', original: 'https://otro.sitio/x.png' }), rr); assert.equal(rr.codigo, 400)
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'qr', original: `compras-recordatorios/${bRec}/fotos/x.png` }), rr); assert.equal(rr.codigo, 400)
  rr = resp(); await O.guardarFotos(pedirF({ ranura: 'firma', original: `${propia}x.png` }), rr); assert.equal(rr.codigo, 400)
  ok('ajustar fotos: quitar la de la mini la devuelve a la de la cara; la de la cara no se quita; una foto de otra compra o de otro sitio no entra')

  // Una cédula de ANTES de la 230 (solo imagenes_urls): cambiarle la huella no le pierde la cara.
  rr = resp(); await O.guardarFotos({ params: { compraId: bRec, itemId: lin.id }, body: { ranura: 'huella', original: `compras-recordatorios/${bRec}/fotos/p.jpg` }, personal: { id: coord.id } }, rr)
  assert.equal(rr.cuerpo.fotos.cara.original, foto(bRec, 'luna'))
  ok('ajustar fotos: una cédula anterior conserva su foto al agregarle la huella')

  // ── Enlace único de veterinarias: se escoge la veterinaria de una lista ──
  const fv = await P.verFormularioCedulas({ token: '', vet: true })
  assert.equal(fv.body.de_veterinarias, true)
  assert.deepEqual(fv.body.veterinarias.map(v => v.nombre), ['Clínica Patitas'])
  assert.equal(fv.body.veterinarias[0].token_acceso, undefined)
  assert.deepEqual(fv.body.productos.map(p => p.precio), [10500, 16000, 21500]); assert.equal(fv.body.valor_envio, 0)
  assert.equal((await P.verFormularioCedulas({ token: '' })).body.veterinarias, undefined)
  ok('enlace de veterinarias: lista solo las activas, con precio de aliado, y el enlace de familias no la trae')
  const bV = (await P.abrirBorradorCedulas({ token: '' })).body.borrador
  const deLista = aliado_id => ({ borrador: bV, token: null, aliado_id, autorizacion: AUT, confirmo_datos: true,
    cedulas: [{ recordatorio_id: GRANDE, cantidad: 1, foto_url: foto(bV, 'rex'), mascota: mascota('rex'),
      responsable: { nombre: 'pedro', whatsapp: '3154443322' } }] }) // un solo nombre: apellido vacío, no null
  const [inactiva] = await q(`SELECT id_aliado FROM aliados WHERE nombre = 'Vet Inactiva'`)
  assert.equal((await P.crearPedidoCedulas({ payload: deLista(inactiva.id_aliado) })).status, 404)
  assert.equal((await P.crearPedidoCedulas({ payload: deLista('no-es-un-id') })).status, 404)
  const rV = await P.crearPedidoCedulas({ payload: deLista(ali.id_aliado) })
  assert.equal(rV.status, 201, JSON.stringify(rV.body)); assert.equal(rV.body.total, 16000)
  const [cV] = await q(`SELECT origen, aliado_id, pago_cliente FROM compras_recordatorios WHERE id = $1`, [bV])
  assert.deepEqual([cV.origen, cV.aliado_id, cV.pago_cliente.modo], ['CEDULA_ALIADO', ali.id_aliado, 'ALIADO'])
  assert.equal((await q(`SELECT detalle FROM compra_recordatorio_eventos WHERE compra_id = $1 AND tipo = 'CREADA'`, [bV]))[0].detalle.via_lista, true)
  ok('enlace de veterinarias: el pedido queda a nombre de la escogida, a mitad de precio y marcado «por lista»; una inactiva o inventada no pasa')

  await pg.exec(`UPDATE compra_web_borradores SET expira_en = now() - interval '1 minute' WHERE usado_en IS NULL`)
  const viejo = (await q(`INSERT INTO compra_web_borradores (expira_en) VALUES (now() - interval '1 minute') RETURNING id`))[0].id
  assert.equal((await P.crearPedidoCedulas({ payload: { ...base, borrador: viejo, cedulas: [{ ...base.cedulas[0], foto_url: foto(viejo, 'luna') }] } })).status, 410)
  ok('un borrador vencido no sirve')

  await pg.exec(`UPDATE config_operativa SET valor = 'false' WHERE modulo = 'CEDULAS' AND clave = 'activo'`)
  assert.equal((await P.verFormularioCedulas({ token: '' })).body.activo, false)
  assert.equal((await P.abrirBorradorCedulas({ token: '' })).status, 503)
  ok('apagado desde la configuración, el formulario no recibe pedidos')
}

// ── Certificado de entrega de la compra: el nombre, no el código (1-dic) ──
{
  const CE = await import(`${SRC}/pdf-plantillas/certificado-entrega.js`)
  const d = (items, extra = {}) => ({ numero: 4, mascota: { nombre: 'LILU' }, items, ...extra })
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Cédula grande', cantidad: 1 }])), 'Cédula de Lilu')
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Combo cédula grande + mini', cantidad: 1 }])), 'Cédula de Lilu')
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Mini cédula', cantidad: 2 }])), 'Cédulas de Lilu')
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Memopet', cantidad: 1 }])), 'Recordatorios de Lilu')
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Memopet', cantidad: 1 }], { origen: 'OFERTA_POSTERIOR' })), 'Recordatorio adicional de Lilu')
  assert.equal(CE.queSeEntrega(d([{ nombre: 'Cédula grande', cantidad: 1 }], { mascota: { nombre: 'don PERRO' } })), 'Cédula de Don Perro')
  const html = CE.htmlCertificadoEntrega({
    svc: { planes: { nombre: CE.queSeEntrega(d([{ nombre: 'Cédula grande', cantidad: 1 }])) }, mascotas: { nombre: 'LILU' } },
    entrega: {}, items: [], cobro: { lineas: [] }, numero: 'CAC-CR-4',
  }).html
  assert.match(html, /Cédula de Lilu/)
  assert.doesNotMatch(html, /Compra de recordatorios CR-/)
  ok('certificado de entrega de la compra: dice «Cédula de Lilu», no el código de la compra')
}

console.log(`\n${n} comprobaciones — todo bien.\n`)
await pg.close()
