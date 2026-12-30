// Envío automático del primer contacto de imágenes (migr. 263), contra un Postgres
// en memoria y con WhatsApp de mentira: no toca producción ni le escribe a nadie.
//   npm i @electric-sql/pglite   (en una carpeta cualquiera, fuera del repo)
//   PGLITE=/ruta/node_modules/@electric-sql/pglite/dist/index.js node tests/integracion/contacto1-imagenes/prueba.mjs
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const RAIZ = new URL('../../../', import.meta.url)
const { PGlite } = await import(process.env.PGLITE ? pathToFileURL(process.env.PGLITE).href : '@electric-sql/pglite')
const pg = new PGlite()
const q = async (sql, p) => { const r = await pg.query(sql, p); return { rows: r.rows, rowCount: r.affectedRows || r.rows.length } }
const t = globalThis.__t = { envios: [], modo: 'ok', hora: 10 }
// El job lee la hora de Postgres: aquí se le fija para poder probar cualquier momento.
const HORA_SQL = `extract(hour FROM now() AT TIME ZONE 'America/Bogota')::int`
t.pool = { query: (s, p) => q(s.replace(HORA_SQL, String(t.hora)), p), connect: async () => ({ query: q, release() {} }) }

const FALSOS = {
  '/src/db.js': `export const pool = globalThis.__t.pool; export const log = () => {}`,
  '/src/whatsapp.js': `
    export async function enviarPlantillaGenerica(a) {
      const t = globalThis.__t; t.envios.push(a)
      if (t.modo === 'rechazo') throw new Error('Meta 502: (#131042) Business eligibility payment issue')
      if (t.modo === 'red') throw new Error('Meta 502: No se pudo contactar a WhatsApp: fetch failed')
      return { messageId: 'wamid.' + t.envios.length, contactId: null, proveedor: 'META' } }
    export async function consultarEstadoMensajeOperativo() { return { status: 'sent' } }`,
}
// Módulos del portal que el envío no usa.
const AJENOS = ['ofertas', 'aviso-tiempos-reglas', 'ausencia', 'entrega', 'plantas', 'autorizaciones', 'seguimiento-recordatorios']
const NOMBRES = ['ofertasParaServicio', 'ofertaCompleta', 'aplicarOfertaAceptada', 'registrarRechazoOferta',
  'registrarVistasOfertas', 'notaMemopet', 'avisoAusenciaPublico', 'sanitizarEntrega', 'entregaNucleoOk',
  'plantaParaPortalFotos', 'reservarPlantaPortalFotos', 'autorizacionDelPayload', 'registrarAutorizacion',
  'titularDeServicio', 'FALTA_AUTORIZACION', 'iniciarSeguimiento']
registerHooks({
  load(url, ctx, next) {
    for (const [k, source] of Object.entries(FALSOS)) if (url.endsWith(k)) return { format: 'module', source, shortCircuit: true }
    if (AJENOS.some(v => url.endsWith(`/src/${v}.js`))) {
      return { format: 'module', source: NOMBRES.map(x => `export const ${x} = null`).join('\n'), shortCircuit: true }
    }
    return next(url, ctx)
  },
})

await pg.exec(`
CREATE TABLE config_operativa(modulo text, clave text, valor jsonb, descripcion text, PRIMARY KEY(modulo,clave));
CREATE TABLE clientes(id_cliente int primary key, nombre text, apellido text, whatsapp text);
CREATE TABLE mascotas(id_mascota int primary key, nombre text, cliente_id int);
CREATE TABLE planes(id int primary key, codigo text);
CREATE TABLE servicios(id uuid primary key default gen_random_uuid(), mascota_id int, plan_id int, estado varchar,
  codigo_fotos text, fecha_codigo_enviado date, fecha_imagenes_recibidas date);
CREATE TABLE solicitudes_imagenes(id uuid primary key default gen_random_uuid(), servicio_id uuid,
  estado varchar default 'POR_VALIDAR', fecha_solicitud date, created_at timestamptz default now(), codigo text,
  enlace text, whatsapp_destino text, linea_wa text, fecha_envio timestamptz, message_id text, contact_id text,
  intentos int default 0, ultimo_error text, autorizado_por uuid, seguimiento_pausado boolean default false);
CREATE TABLE solicitud_imagenes_contactos(id uuid primary key default gen_random_uuid(), solicitud_id uuid,
  servicio_id uuid, numero int, estado text default 'ENVIANDO', automatico boolean default true, plantilla text,
  idioma text, whatsapp_destino text, mensaje text, message_id text, contact_id text, estado_meta text,
  ultimo_error text, programado_para date, enviado_en timestamptz, autorizado_por uuid,
  created_at timestamptz default now(), updated_at timestamptz default now(), UNIQUE(solicitud_id, numero));
CREATE TABLE solicitud_imagenes_cadena(solicitud_id uuid);
CREATE TABLE personal(id uuid primary key default gen_random_uuid(), rol_principal_id int, activo boolean);
CREATE TABLE roles_personal(id int, nombre text);
CREATE TABLE notificaciones(para_personal_id uuid, tipo text, titulo text, mensaje text, datos jsonb);
CREATE TABLE _hoy(d date); INSERT INTO _hoy VALUES ('2026-12-22');
CREATE FUNCTION fn_hoy_bogota() RETURNS date LANGUAGE sql AS $$ SELECT d FROM _hoy $$;
CREATE TABLE festivos(fecha date primary key, nombre text, ausencia_id uuid);
INSERT INTO festivos VALUES ('2026-12-24','Cierre cargado a mano',NULL);
INSERT INTO festivos SELECT d::date, 'Ausencia: Vacaciones', gen_random_uuid()
  FROM generate_series('2026-12-30'::date,'2027-01-11','1 day') d;
CREATE FUNCTION fn_gen_codigo_fotos() RETURNS text LANGUAGE sql AS $$ SELECT 'abc123' $$;
INSERT INTO roles_personal VALUES (1,'ADMIN'); INSERT INTO personal(rol_principal_id,activo) VALUES (1,true);
INSERT INTO planes VALUES (1,'BASICO');
INSERT INTO clientes VALUES (1,'Ana','Ruiz','3001112233'),(2,'Sin','Numero',NULL);
INSERT INTO mascotas VALUES (1,'Luna',1),(2,'Toby',2);
INSERT INTO config_operativa VALUES ('SOLICITUDES_IMAGENES','usar_plantilla','true'),
  ('SOLICITUDES_IMAGENES','arranque_desde','"2026-07-16"');
`)
await pg.exec(fs.readFileSync(new URL('migrations/263_contacto1_imagenes_automatico.sql', RAIZ), 'utf8'))

const { jobContacto1Imagenes: job } = await import(new URL('orbit-backend/src/jobs/contacto1-imagenes.js', RAIZ))
const { enviarSolicitud } = await import(new URL('orbit-backend/src/imagenes.js', RAIZ))

const { festivosColombia } = await import(new URL('orbit-backend/src/festivos-colombia.js', RAIZ))
const hoy = d => q('UPDATE _hoy SET d=$1', [d])
const cfg = (k, v) => q(`UPDATE config_operativa SET valor=$2::jsonb WHERE modulo='IMAGENES_CONTACTO_1' AND clave=$1`, [k, JSON.stringify(v)])
const envejecer = tiempo => q(`UPDATE solicitud_imagenes_contactos SET updated_at = now() - $1::interval`, [tiempo])
const nueva = async ({ fecha = '2026-12-22', estado = 'EN_CUARTO_FRIO', fotos = null, mascota = 1, sol = 'POR_VALIDAR' } = {}) => {
  const { rows: [s] } = await q(`INSERT INTO servicios(mascota_id,plan_id,estado,fecha_imagenes_recibidas) VALUES ($1,1,$2,$3) RETURNING id`, [mascota, estado, fotos])
  const { rows: [x] } = await q(`INSERT INTO solicitudes_imagenes(servicio_id,fecha_solicitud,estado) VALUES ($1,$2,$3) RETURNING id`, [s.id, fecha, sol])
  return x.id
}
const ver = async id => (await q(`SELECT sol.estado, sol.ultimo_error, sol.intentos, c.estado AS c1, c.automatico
  FROM solicitudes_imagenes sol LEFT JOIN solicitud_imagenes_contactos c ON c.solicitud_id=sol.id AND c.numero=1 WHERE sol.id=$1`, [id])).rows[0]
const prueba = async (nombre, f) => {
  t.envios = []; t.modo = 'ok'; t.hora = 10; await hoy('2026-12-22')
  await pg.exec('TRUNCATE solicitudes_imagenes, solicitud_imagenes_contactos, servicios, notificaciones, solicitud_imagenes_cadena')
  await f(); console.log('ok  ', nombre)
}

await prueba('apagado no envía', async () => {
  await nueva(); assert.deepEqual(await job(), { apagado: true }); assert.equal(t.envios.length, 0)
})
await cfg('activo', true)
await prueba('encendido sin fecha de arranque no envía', async () => {
  await nueva(); assert.equal((await job()).motivo, 'sin_arranque_desde'); assert.equal(t.envios.length, 0)
})
await cfg('arranque_desde', '2026-12-22')
await prueba('envía una vez y no repite', async () => {
  const id = await nueva()
  assert.equal((await job()).enviados, 1); await job(); assert.equal(t.envios.length, 1)
  assert.deepEqual(await ver(id), { estado: 'ENVIADO', ultimo_error: null, intentos: 1, c1: 'ENVIADO', automatico: true })
  assert.equal(t.envios[0].bodyParams[0], 'Luna')
})
await prueba('no toca viejas, canceladas, con fotos ni entregadas', async () => {
  await nueva({ fecha: '2026-06-19' }); await nueva({ sol: 'CANCELADO' })
  await nueva({ fotos: '2026-12-22' }); await nueva({ estado: 'ENTREGADO' })
  assert.equal((await job()).candidatos, 0); assert.equal(t.envios.length, 0)
})
await prueba('fuera de horario y en festivo no envía', async () => {
  await nueva()
  for (const h of [8, 18]) { t.hora = h; assert.equal((await job()).motivo, 'fuera_de_horario') }
  t.hora = 10
  // A mano, domingo, Navidad; y Año Nuevo y Reyes, que solo figuran como ausencia.
  for (const d of ['2026-12-24', '2026-12-27', '2026-12-25', '2027-01-01', '2027-01-11']) {
    await hoy(d); assert.equal((await job()).motivo, 'no_es_dia_habil', d)
  }
  assert.equal(t.envios.length, 0)
})
await prueba('en vacaciones sí envía, de lunes a viernes', async () => {
  for (const d of ['2026-12-30', '2026-12-31', '2027-01-04', '2027-01-08']) {
    await nueva(); await hoy(d); assert.equal((await job()).enviados, 1, d)
  }
  await nueva(); await hoy('2027-01-02'); assert.equal((await job()).motivo, 'no_es_dia_habil')
  assert.equal(t.envios.length, 4)
})
await prueba('los festivos calculados coinciden con los de la migr. 006', async () => {
  const sql = fs.readFileSync(new URL('migrations/006_fase5_reportes_grupales.sql', RAIZ), 'utf8')
  const oficiales = [...sql.matchAll(/^ \('(2026-\d\d-\d\d)'/gm)].map(m => m[1])
  assert.equal(oficiales.length, 18)
  assert.deepEqual([...festivosColombia(2026)].sort(), oficiales.sort())
})
await prueba('rechazo de Meta: ERROR a la vista, avisa, y para a los 3 intentos', async () => {
  const id = await nueva(); t.modo = 'rechazo'
  await job(); await job(); assert.equal(t.envios.length, 1)
  const v = await ver(id); assert.equal(v.estado, 'ERROR'); assert.match(v.ultimo_error, /131042/)
  assert.equal((await q('SELECT count(*)::int AS n FROM notificaciones')).rows[0].n, 1)
  for (let i = 0; i < 4; i++) { await envejecer('2 hours'); await job() }
  assert.equal(t.envios.length, 3)
})
await prueba('corte de red: ERROR, no se repite solo, una persona sí puede', async () => {
  const id = await nueva(); t.modo = 'red'; await job(); t.modo = 'ok'
  await envejecer('2 hours'); await job()
  assert.equal(t.envios.length, 1); assert.equal((await ver(id)).estado, 'ERROR')
  assert.equal((await enviarSolicitud({ solicitudId: id, personalId: null, body: { reintentar: true } })).body.ok, true)
  const v = await ver(id); assert.equal(v.estado, 'ENVIADO'); assert.equal(v.automatico, false)
})
await prueba('cliente sin WhatsApp: ERROR, nada sale', async () => {
  const id = await nueva({ mascota: 2 }); await job()
  const v = await ver(id); assert.equal(v.estado, 'ERROR'); assert.equal(v.c1, 'ERROR')
  assert.match(v.ultimo_error, /WhatsApp/); assert.equal(t.envios.length, 0)
})
await prueba('se cae después de enviar: no sale otra vez y queda «interrumpido»', async () => {
  const id = await nueva(); const conectar = t.pool.connect
  t.pool.connect = async () => ({ release() {}, query: async (s, p) => {
    if (/UPDATE public.solicitudes_imagenes\s+SET estado = 'ENVIADO'/.test(s)) throw new Error('se cayó la base')
    return q(s, p)
  } })
  await job(); t.pool.connect = conectar
  const v = await ver(id); assert.equal(v.estado, 'POR_VALIDAR'); assert.equal(v.c1, 'ENVIANDO')
  await job(); assert.equal(t.envios.length, 1)
  await envejecer('31 minutes'); assert.equal((await job()).interrumpidos, 1)
  assert.equal((await ver(id)).estado, 'ERROR'); assert.match((await ver(id)).ultimo_error, /interrumpido/)
  await envejecer('2 hours'); await job(); assert.equal(t.envios.length, 1)
})
await prueba('lo que ya mandó una persona no se repite', async () => {
  const id = await nueva(); await enviarSolicitud({ solicitudId: id, personalId: null })
  await job(); assert.equal(t.envios.length, 1); assert.equal((await ver(id)).automatico, false)
})
await prueba('el ensayo cuenta y no escribe', async () => {
  const id = await nueva(); assert.equal((await job({ dryRun: true })).candidatos, 1)
  assert.equal(t.envios.length, 0); assert.equal((await ver(id)).c1, null)
})
await prueba('el arranque del 2º y 3er contacto sigue intacto', async () => {
  const { rows } = await q(`SELECT valor FROM config_operativa WHERE modulo='SOLICITUDES_IMAGENES' AND clave='arranque_desde'`)
  assert.equal(rows[0].valor, '2026-07-16')
})
console.log('TODO BIEN')
