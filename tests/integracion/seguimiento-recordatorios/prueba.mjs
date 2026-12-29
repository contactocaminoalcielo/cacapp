// Línea de tiempo de los recordatorios (migr. 268), contra un Postgres en memoria y
// con WhatsApp de mentira: no toca producción ni le escribe a nadie.
//   npm i @electric-sql/pglite   (en una carpeta cualquiera, fuera del repo)
//   PGLITE=/ruta/node_modules/@electric-sql/pglite/dist/index.js node tests/integracion/seguimiento-recordatorios/prueba.mjs
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const RAIZ = new URL('../../../', import.meta.url)
const { PGlite } = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
const pg = new PGlite()
const q = async (sql, p) => { const r = await pg.query(sql, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length } }
const t = globalThis.__t = { envios: [], modo: 'ok', hora: 10 }
const HORA_SQL = `extract(hour FROM now() AT TIME ZONE 'America/Bogota')::int`
t.pool = { query: (s, p) => {
  if (t.caeAlAnotar && /SET estado = 'ENVIADO'/.test(s)) throw new Error('se cayó la base')
  return q(s.replace(HORA_SQL, String(t.hora)), p)
} }

const FALSOS = {
  '/src/db.js': `export const pool = globalThis.__t.pool; export const log = () => {}`,
  // sharp vive en orbit-backend: aquí basta con saber que se pidió la foto correcta.
  '/sharp-falso.js': `const s = b => ({ rotate: () => s(b), resize: () => s(b), webp: () => s(b), toBuffer: async () => b }); export default s`,
  '/src/linea-wa.js': `export const LINEA_WA_ID = 'linea'; export const LINEA_WA_NUMERO = '57300'`,
  '/src/whatsapp.js': `
    export async function enviarPlantillaGenerica(a) {
      const t = globalThis.__t; t.envios.push(a)
      if (t.modo === 'rechazo') throw new Error('Meta 502: (#131042) Business eligibility payment issue')
      if (t.modo === 'red') throw new Error('Meta 502: No se pudo contactar a WhatsApp: fetch failed')
      return { messageId: 'wamid.' + t.envios.length } }`,
}
registerHooks({ resolve: (n, ctx, next) => n === 'sharp' ? { url: new URL('sharp-falso.js', RAIZ).href, shortCircuit: true } : next(n, ctx), load(url, ctx, next) {
  for (const [k, source] of Object.entries(FALSOS)) if (url.endsWith(k)) return { format: 'module', source, shortCircuit: true }
  return next(url, ctx)
} })

await pg.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE orbit_backend;
CREATE TABLE config_operativa(modulo text, clave text, valor jsonb, descripcion text, PRIMARY KEY(modulo,clave));
CREATE TABLE personal(id uuid primary key default gen_random_uuid());
CREATE TABLE clientes(id_cliente uuid primary key default gen_random_uuid(), nombre text, apellido text, whatsapp text);
CREATE TABLE mascotas(id_mascota uuid primary key default gen_random_uuid(), nombre text, cliente_id uuid);
CREATE TABLE planes(id uuid primary key default gen_random_uuid(), codigo text, tipo_proceso varchar);
CREATE TABLE servicios(id uuid primary key default gen_random_uuid(), mascota_id uuid, plan_id uuid, estado varchar,
  recordatorios_anticipados boolean, fecha_imagenes_recibidas date, fecha_listo timestamptz, fecha_entrega_real date, entrega_parcial_en timestamptz,
  updated_at timestamptz default now() - interval '1 day');
CREATE TABLE recordatorios(id uuid primary key default gen_random_uuid(), nombre text, categoria varchar, recolecta_tecnico boolean, nombre_cliente text, requiere_imagen boolean);
CREATE TABLE servicio_recordatorios(id uuid primary key default gen_random_uuid(), servicio_id uuid, recordatorio_id uuid, origen varchar default 'PLAN', estado varchar default 'PENDIENTE',
  cantidad int default 1, entregado_anticipado boolean, imagen_cliente_url text, imagenes_cliente_urls text[]);
CREATE TABLE entregas(id uuid primary key default gen_random_uuid(), servicio_id uuid unique, estado varchar, tomada_en timestamptz,
  aceptada_en timestamptz, fecha_realizada date, hora_realizada time, foto_entrega_url text, es_parcial boolean default false, created_at timestamptz default now());
CREATE TABLE festivos(fecha date primary key, nombre text, ausencia_id uuid);
INSERT INTO festivos SELECT d, 'Receso', '00000000-0000-0000-0000-000000000001' FROM generate_series((now() AT TIME ZONE 'America/Bogota')::date + 3, (now() AT TIME ZONE 'America/Bogota')::date + 5, '1 day') d;
CREATE FUNCTION fn_hoy_bogota() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'America/Bogota')::date $$;
INSERT INTO planes(codigo,tipo_proceso) VALUES ('BASICO','CREMACION_GRUPAL'),('COMPETS','COMPOSTAJE_INDIVIDUAL');
INSERT INTO recordatorios(nombre,categoria,recolecta_tecnico,requiere_imagen) VALUES ('Retablo','fisico',false,true),('Memorial','digital',null,true),('Huella','fisico',true,false),('Planta compostaje','fisico',false,false);
`)
const MIGR = fs.readFileSync(new URL('migrations/268_seguimiento_recordatorios.sql', RAIZ), 'utf8')
await pg.exec(MIGR); await pg.exec(MIGR)   // se puede repetir sin romper nada

const { jobSeguimientoRecordatorios: job, iniciarSeguimiento, datosSeguimiento, relanzarAvisoSeguimiento, destinoSeguimiento, fotoSeguimiento, fotoEntregaSeguimiento } =
  await import(new URL('orbit-backend/src/seguimiento-recordatorios.js', RAIZ))
const { ETAPAS } = await import(new URL('orbit-backend/src/seguimiento-recordatorios-reglas.js', RAIZ))

const cfg = (k, v) => q(`UPDATE config_operativa SET valor=$2::jsonb WHERE modulo='SEGUIMIENTO_RECORDATORIOS' AND clave=$1`, [k, JSON.stringify(v)])
const PLANTILLAS = { etapas: Object.fromEntries(ETAPAS.map(e => [e.n, { nombre: e.plantilla }])) }
const nuevo = async ({ items = ['Retablo', 'Memorial'], wa = '3001112233', plan = 'BASICO', estado = 'EN_PRODUCCION', fotos = 0, mascota = 'LUNA' } = {}) => {
  const { rows: [c] } = await q(`INSERT INTO clientes(nombre,apellido,whatsapp) VALUES ('ANA','RUIZ',$1) RETURNING id_cliente`, [wa])
  const { rows: [m] } = await q(`INSERT INTO mascotas(nombre,cliente_id) VALUES ($1,$2) RETURNING id_mascota`, [mascota, c.id_cliente])
  const { rows: [s] } = await q(`INSERT INTO servicios(mascota_id,plan_id,estado,fecha_imagenes_recibidas)
    SELECT $1, id, $3, fn_hoy_bogota() - $4::int FROM planes WHERE codigo=$2 RETURNING id`, [m.id_mascota, plan, estado, fotos])
  for (const i of items) await q(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id) SELECT $1,id FROM recordatorios WHERE nombre=$2`, [s.id, i])
  return s.id
}
const item = (s, nombre, estado) => q(`UPDATE servicio_recordatorios sr SET estado=$3 FROM recordatorios r WHERE r.id=sr.recordatorio_id AND sr.servicio_id=$1 AND r.nombre=$2`, [s, nombre, estado])
const serv = (s, estado) => q(`UPDATE servicios SET estado=$2 WHERE id=$1`, [s, estado])
const espera = (s, x = '2 hours') => q(`UPDATE seguimiento_avisos SET fecha_envio=fecha_envio-$2::interval, updated_at=updated_at-$2::interval WHERE servicio_id=$1`, [s, x])
const avisos = async s => Object.fromEntries((await q(`SELECT etapa, estado FROM seguimiento_avisos WHERE servicio_id=$1 ORDER BY etapa`, [s])).rows.map(a => [a.etapa, a.estado]))
const codigo = async s => (await q(`SELECT codigo FROM seguimiento_recordatorios WHERE servicio_id=$1`, [s])).rows[0]?.codigo
const pagina = async s => (await datosSeguimiento({ codigo: await codigo(s) })).body
const salieron = () => t.envios.map(e => Number(e.plantillaNombre.match(/\d/)[0]))
const abrir = s => iniciarSeguimiento({ servicioId: s, plazo: '8 a 10' })

const prueba = async (nombre, f) => {
  Object.assign(t, { envios: [], modo: 'ok', hora: 10, caeAlAnotar: false })
  await pg.exec('TRUNCATE servicios, seguimiento_recordatorios, seguimiento_avisos, entregas, servicio_recordatorios')
  await f(); console.log('ok  ', nombre)
}

await prueba('permisos: orbit_backend escribe, anon nada, authenticated solo lee; RLS puesta', async () => {
  const { rows: [p] } = await q(`SELECT has_table_privilege('orbit_backend','seguimiento_avisos','INSERT') a,
    has_table_privilege('anon','seguimiento_recordatorios','SELECT') b, has_table_privilege('authenticated','seguimiento_recordatorios','SELECT') c,
    has_table_privilege('authenticated','seguimiento_avisos','UPDATE') d,
    (SELECT bool_and(relrowsecurity) FROM pg_class WHERE relname IN ('seguimiento_recordatorios','seguimiento_avisos')) e`)
  assert.deepEqual(p, { a: true, b: false, c: true, d: false, e: true })
})
await prueba('apagado: no toma el primer aviso (sale el de siempre) y el job no hace nada', async () => {
  const s = await nuevo(); assert.equal(await abrir(s), false)
  assert.deepEqual(await job(), { activo: false }); assert.equal(await codigo(s), undefined)
})
await cfg('activo', true)
await prueba('encendido sin plantillas: tampoco reemplaza al aviso de siempre', async () => {
  assert.equal(await abrir(await nuevo()), false)
})
await cfg('plantilla', PLANTILLAS)
await prueba('encendido sin fecha de arranque: el job no envía', async () => {
  assert.equal((await job()).motivo, 'sin_arranque_desde')
})
await cfg('arranque_desde', new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10))

await prueba('recorrido completo: siete avisos, uno por etapa, y ninguno repetido', async () => {
  const s = await nuevo(); assert.equal(await abrir(s), true)
  assert.equal(t.envios[0].bodyParams[0], 'Luna'); assert.match(t.envios[0].bodyParams[1], /8 a 10/)
  assert.deepEqual(t.envios[0].buttonParams, [await codigo(s)]); assert.equal(t.envios[0].personalId, null)
  const paso = async f => { await espera(s); await f(); await job(); await job() }
  await paso(() => item(s, 'Retablo', 'EN_PROCESO'))
  await paso(() => item(s, 'Retablo', 'LISTO'))
  await paso(async () => { await item(s, 'Memorial', 'LISTO'); await serv(s, 'LISTO') })
  await paso(() => q(`INSERT INTO entregas(servicio_id,estado,tomada_en) VALUES ($1,'ASIGNADA',now())`, [s]))
  await paso(() => q(`UPDATE entregas SET estado='EN_CAMINO', aceptada_en=now()`))
  await paso(async () => { await serv(s, 'ENTREGADO'); await q(`UPDATE entregas SET estado='ENTREGADA', fecha_realizada=fn_hoy_bogota()`); await q(`UPDATE servicios SET fecha_entrega_real=fn_hoy_bogota()`) })
  assert.deepEqual(salieron(), [1, 2, 3, 4, 5, 6, 7])
  const v = await pagina(s); assert.equal(v.actual, 7); assert.equal(v.etapas.length, 7)
  const horas = v.etapas.map(e => +new Date(e.fecha)); assert.deepEqual(horas, [...horas].sort((a, b) => a - b))
  assert.ok(!/3001112233|ANA|RUIZ|Ruiz|servicio/i.test(JSON.stringify(v)))
})
await prueba('el estado se devuelve y vuelve: no se repite el aviso y la página retrocede', async () => {
  const s = await nuevo(); await abrir(s); await espera(s)
  await item(s, 'Retablo', 'LISTO'); await job(); await espera(s)
  assert.deepEqual(await avisos(s), { 1: 'ENVIADO', 2: 'OMITIDO', 3: 'ENVIADO' })
  await item(s, 'Retablo', 'PENDIENTE'); await job(); assert.equal((await pagina(s)).actual, 1)
  await item(s, 'Retablo', 'LISTO'); await job(); assert.deepEqual(salieron(), [1, 3])
})
await prueba('el mensajero marca todo en la puerta: un solo mensaje, el de entregados', async () => {
  const s = await nuevo(); await abrir(s); await serv(s, 'ENTREGADO')
  await q(`UPDATE servicios SET fecha_entrega_real=fn_hoy_bogota()`)
  await q(`INSERT INTO entregas(servicio_id,estado,tomada_en,aceptada_en,fecha_realizada) VALUES ($1,'ENTREGADA',now(),now(),fn_hoy_bogota())`, [s])
  await job(); assert.deepEqual(salieron(), [1, 7])
})
await prueba('entregado sin mensajero: la página no inventa esas dos etapas', async () => {
  const s = await nuevo(); await abrir(s); await serv(s, 'ENTREGADO')
  assert.deepEqual((await pagina(s)).etapas.map(e => e.n), [1, 2, 3, 4, 7])
})
await prueba('entregado hace días y cerrado tarde: no se anuncia', async () => {
  const s = await nuevo(); await abrir(s); await serv(s, 'ENTREGADO')
  await q(`UPDATE servicios SET fecha_entrega_real=fn_hoy_bogota()-5`); await job(); assert.deepEqual(salieron(), [1])
})
await prueba('de noche no sale nada; en la mañana sí', async () => {
  t.hora = 21; const s = await nuevo(); assert.equal(await abrir(s), true); await job(); assert.equal(t.envios.length, 0)
  t.hora = 8; await job(); assert.deepEqual(salieron(), [1])
})
await prueba('no aplica: solo digitales, solo huella, sin WhatsApp, cancelado', async () => {
  for (const x of [{ items: ['Memorial'] }, { items: ['Huella'] }, { wa: null }, { estado: 'CANCELADO' }]) assert.equal(await abrir(await nuevo(x)), false)
  assert.equal(t.envios.length, 0)
})
await prueba('compostaje sin plazo: habla de la planta, no de días', async () => {
  const s = await nuevo({ plan: 'COMPETS' })
  assert.equal(await iniciarSeguimiento({ servicioId: s, plazo: null }), true); assert.match(t.envios[0].bodyParams[1], /planta/)
})
await prueba('cancelado a mitad: se detiene y la página lo dice sin etapas', async () => {
  const s = await nuevo(); await abrir(s); await espera(s); await item(s, 'Retablo', 'LISTO'); await serv(s, 'CANCELADO')
  await job(); assert.deepEqual(salieron(), [1]); assert.equal((await pagina(s)).activo, false)
})
await prueba('fotos cargadas por el equipo: entra sin confirmarle un envío que no hizo; las viejas no entran', async () => {
  const s = await nuevo({ fotos: 1 }); const viejo = await nuevo({ fotos: 20 })
  await item(s, 'Retablo', 'EN_PROCESO'); await job()
  assert.deepEqual(salieron(), [2]); assert.equal(await codigo(viejo), undefined)
})
await prueba('rechazo de Meta: reintenta con pausa y para a los 3', async () => {
  const s = await nuevo(); t.modo = 'rechazo'; await abrir(s); await job(); assert.equal(t.envios.length, 1)
  for (let i = 0; i < 4; i++) { await espera(s); await job() }
  assert.equal(t.envios.length, 3); assert.equal((await avisos(s))[1], 'ERROR')
})
await prueba('corte de red: no se repite solo; una persona sí puede', async () => {
  const s = await nuevo(); t.modo = 'red'; await abrir(s); t.modo = 'ok'; await espera(s); await job(); assert.equal(t.envios.length, 1)
  assert.equal((await relanzarAvisoSeguimiento({ servicioId: s, etapa: 1 })).enviado, true); assert.equal((await avisos(s))[1], 'ENVIADO')
})
await prueba('se cae la base después de enviar: no sale otra vez', async () => {
  const s = await nuevo(); t.caeAlAnotar = true; assert.equal(await abrir(s), true); t.caeAlAnotar = false
  await job(); assert.equal(t.envios.length, 1); await espera(s); await job()
  assert.equal(t.envios.length, 1); assert.equal((await avisos(s))[1], 'ERROR')
})
await prueba('relanzar una etapa ya superada no manda nada', async () => {
  const s = await nuevo(); await abrir(s); await serv(s, 'LISTO')
  assert.equal((await relanzarAvisoSeguimiento({ servicioId: s, etapa: 1 })).motivo, 'etapa_superada'); assert.equal((await avisos(s))[1], 'ENVIADO')
})
await prueba('ensayo (?dry=1): no escribe ni envía', async () => {
  const s = await nuevo({ fotos: 1 }); await item(s, 'Retablo', 'LISTO')
  const r = await job({ dryRun: true }); assert.equal(r.muestra[0].etapa, 3); assert.match(r.muestra[0].mensaje, /Luna/)
  assert.equal(t.envios.length, 0); assert.equal(await codigo(s), undefined)
})
await prueba('enlace: código raro → 404, y la redirección nunca copia basura', async () => {
  for (const c of ['', 'x', "' OR 1=1", '0'.repeat(32)]) assert.equal((await datosSeguimiento({ codigo: c })).status, 404)
  assert.match(destinoSeguimiento('//evil.com'), /\/#\/recordatorios\/$/)
})
await prueba('recordatorios y foto: solo los físicos, y solo fotos de nuestro almacenamiento', async () => {
  const s = await nuevo({ items: ['Retablo', 'Memorial', 'Huella'] }); await abrir(s); await item(s, 'Retablo', 'EN_PROCESO')
  const poner = u => q(`UPDATE servicio_recordatorios SET imagen_cliente_url=$2 WHERE servicio_id=$1`, [s, u])
  const pedidas = [], real = globalThis.fetch
  globalThis.fetch = async u => (pedidas.push(u), new Response('img'))
  try {
    let p = await pagina(s)
    assert.deepEqual(p.recordatorios, [{ nombre: 'Retablo', cantidad: 1, estado: 'en_elaboracion' }]); assert.equal(p.foto, false)
    for (const mala of ['http://127.0.0.1/x', 'https://evil.com/storage/v1/object/public/fotos-clientes/a.jpg',
      'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/../certificados/a.pdf']) {
      await poner(mala); assert.equal((await fotoSeguimiento({ codigo: await codigo(s) })).status, 404)
    }
    assert.equal(pedidas.length, 0)
    await poner('https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/a/b.jpg')
    p = await pagina(s); assert.equal(p.foto, true); assert.ok(!JSON.stringify(p).includes('https://'))
    assert.equal((await fotoSeguimiento({ codigo: await codigo(s) })).status, 200)
    await serv(s, 'CANCELADO'); assert.equal((await fotoSeguimiento({ codigo: await codigo(s) })).status, 404)
    assert.equal(pedidas.length, 1)
  } finally { globalThis.fetch = real }
})
await prueba('fecha estimada con el receso, y la foto de la entrega solo si está encendida', async () => {
  const s = await nuevo(); await abrir(s)
  const p = await pagina(s)
  assert.match(p.estimado.desde, /^\d{4}-\d\d-\d\d$/); assert.ok(p.estimado.desde < p.estimado.hasta); assert.ok(p.receso.desde < p.receso.hasta)
  await q(`INSERT INTO entregas(servicio_id,estado,fecha_realizada,hora_realizada,foto_entrega_url)
    VALUES ($1,'ENTREGADA',fn_hoy_bogota(),'10:15','https://db.orbitacac.com/storage/v1/object/public/evidencias/entregas/a/b.jpg')`, [s])
  await serv(s, 'ENTREGADO')
  const real = globalThis.fetch; globalThis.fetch = async () => new Response('img')
  try {
    assert.equal((await pagina(s)).fotoEntrega, false); assert.equal((await fotoEntregaSeguimiento({ codigo: await codigo(s) })).status, 404)
    await q(`INSERT INTO config_operativa(modulo,clave,valor) VALUES ('SEGUIMIENTO_RECORDATORIOS','foto_entrega','true')`)
    const f = await pagina(s); assert.equal(f.fotoEntrega, true); assert.equal(f.conHora, true)
    assert.equal((await fotoEntregaSeguimiento({ codigo: await codigo(s) })).status, 200)
  } finally { globalThis.fetch = real; await cfg('foto_entrega', false) }
})
await prueba('solo la planta: ni fotos ni diseño; avisa con su propio texto y solo con su plantilla', async () => {
  const s = await nuevo({ items: ['Planta compostaje'], plan: 'COMPETS', estado: 'EN_PROCESO', mascota: 'NEGRA' })
  assert.equal(await iniciarSeguimiento({ servicioId: s, plazo: null }), false)
  await job()
  assert.equal((await pagina(s)).planta, true); assert.deepEqual((await pagina(s)).etapas.map(e => e.n), [1, 4, 5, 6, 7])
  await q(`UPDATE servicio_recordatorios SET estado='EN_PROCESO' WHERE servicio_id=$1`, [s]); await job()
  assert.equal(t.envios.length, 0)
  await serv(s, 'LISTO'); await job()
  assert.equal(t.envios.length, 0)                                  // Meta no la ha aprobado: espera
  await cfg('plantilla', { ...PLANTILLAS, planta: { 4: { nombre: 'seguimiento_planta_4_lista' } } }); await job(); await job()
  assert.deepEqual(t.envios.map(e => e.plantillaNombre), ['seguimiento_planta_4_lista'])
  assert.match(t.envios[0].mensaje, /compostaje de Negra[^]*su planta ya está lista/)
  await cfg('plantilla', PLANTILLAS)
})
await prueba('la planta entra sin fecha de fotos; la que ya está lista no; si agrega fotos, vuelve a empezar', async () => {
  const planta = (mas = {}) => nuevo({ items: ['Planta compostaje'], plan: 'COMPETS', estado: 'EN_PROCESO', fotos: null, ...mas })
  const [a, lista, parada] = [await planta(), await planta({ estado: 'LISTO' }), await planta({ estado: 'CANCELADO' })]
  const conFotos = await nuevo({ items: ['Planta compostaje', 'Retablo'], plan: 'COMPETS', estado: 'EN_PROCESO', fotos: null })
  await job(); await job()
  assert.deepEqual(await avisos(a), { 1: 'OMITIDO' }); assert.equal((await pagina(a)).planta, true)
  for (const x of [lista, parada, conFotos]) assert.equal(await codigo(x), undefined)
  assert.equal(t.envios.length, 0)
  // Agrega un recordatorio con fotos: sale, y al llegar las fotos entra como todas.
  await q(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id) SELECT $1,id FROM recordatorios WHERE nombre='Retablo'`, [a])
  await job(); assert.equal(await codigo(a), undefined)
  assert.equal(await iniciarSeguimiento({ servicioId: a, plazo: null }), true)
  assert.deepEqual(salieron(), [1]); assert.equal((await pagina(a)).planta, false)
  // Lo mismo si las fotos llegan antes de que pase el job.
  const b = await planta(); await job()
  await q(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id) SELECT $1,id FROM recordatorios WHERE nombre='Retablo'`, [b])
  assert.equal(await iniciarSeguimiento({ servicioId: b, plazo: null }), true)
  assert.deepEqual(salieron(), [1, 1])
  // Si ya se le avisó de su planta, el enlace que tiene no se borra.
  const c = await planta(); await job()
  await q(`INSERT INTO seguimiento_avisos(servicio_id,etapa,estado) VALUES ($1,4,'ENVIADO')`, [c])
  await q(`INSERT INTO servicio_recordatorios(servicio_id,recordatorio_id) SELECT $1,id FROM recordatorios WHERE nombre='Retablo'`, [c])
  await job(); assert.ok(await codigo(c))
})
await prueba('la lista de /automatizaciones: consulta válida, sin las etapas saltadas', async () => {
  const s = await nuevo(); await abrir(s); await serv(s, 'LISTO'); await espera(s); await job()
  const src = fs.readFileSync(new URL('orbit-backend/src/automatizaciones-envios.js', RAIZ), 'utf8')
  const sql = src.match(/seguimiento_recordatorios: `([\s\S]*?)`,/)[1].replace('${PROPIETARIO}', `TRIM(c.nombre || ' ' || c.apellido)`)
  assert.deepEqual((await q(sql)).rows.map(r => r.detalle).sort(), ['Etapa 1 · Fotos recibidas', 'Etapa 4 · Listos'])
})
console.log('Todo bien'); process.exit(0)
