import { test } from 'node:test'
import assert from 'node:assert/strict'
import { publicadosSQL } from '../orbit-shorts/rules.mjs'
import { shortRows, selectShorts, youtubeLink } from '../src/pages/shortsGestion.mjs'

const jobs = [
  { service: 'A', id: 'draft1', name: 'Luna', state: 'revisar', digest: 'one' },
  { service: 'B', id: 'draft2', name: 'Luna', state: 'cola' },
  { service: 'C', id: 'draft3', name: 'Sol', state: 'error' },
]
const history = [
  { service: 'C', name: 'Sol', url: 'https://www.youtube.com/shorts/ZAABnpSvmZE', sent: false },
  { service: 'D', name: 'Bruno', url: 'https://www.youtube.com/watch?v=abcdefghijk', sent: true },
]
const orders = [
  { servicio_id: 'B', propietario: 'Familia Ríos' },
  { servicio_id: 'A', propietario: 'Familia Díaz' },
]

test('Separa homónimos, consolida el registro publicado y conserva entregados fuera de la lista de trabajo', () => {
  const rows = shortRows(jobs, history, orders)
  assert.deepEqual(rows.map(r => r.id), ['draft1', 'draft2', 'published-C', 'published-D'])
  assert.equal(rows[0].order, orders[1])
  assert.equal(rows[1].order, orders[0])
  assert.equal(rows[2].link, history[0].url)
  assert.equal(rows[2].sent, false)
  assert.equal(rows[3].sent, true)
  assert.equal(rows[3].order, undefined)
  assert.deepEqual(selectShorts(rows, '', 'all').counts, { all: 4, pending: 1, review: 1, published: 2 })
  assert.deepEqual(selectShorts(rows, '  RIOS ', 'pending').matches, [rows[1]])
  assert.deepEqual(selectShorts(rows, 'luna', 'review').matches, [rows[0]])
  assert.deepEqual(selectShorts(rows, 'bruno', 'published').matches, [rows[3]])
})

test('Las acciones de YouTube solo admiten enlaces de video HTTPS y eliminan parámetros adicionales', () => {
  for (const raw of ['https://youtu.be/abcdefghijk?t=10','https://m.youtube.com/watch?v=abcdefghijk&list=foo',
    'https://www.youtube.com/embed/abcdefghijk']) assert.equal(youtubeLink(raw), history[1].url)
  for (const raw of [null, '', 'javascript:alert(1)', 'https://www.youtube.com.ejemplo.local/shorts/abcdefghi',
    'https://www.youtube.com/redirect?q=otro', 'https://foo@youtube.com/watch?v=abcdefghijk', 'https://youtu.be/a',
    'https://youtube.com/watch', 'http://youtube.com/watch?v=abcdefghijk']) assert.equal(youtubeLink(raw), null)
})

test('Historial SQL solo devuelve Shorts publicados con enlace, incluidos entregados, con envío exitoso por separado',
  { skip: !process.env.PGLITE_PATH }, async () => {
    const { PGlite } = await import(process.env.PGLITE_PATH)
    const db = new PGlite()
    try {
      await db.exec(`
        CREATE TABLE servicios(id int, mascota_id int, fecha_imagenes_recibidas date, estado text);
        CREATE TABLE mascotas(id_mascota int, nombre text);
        CREATE TABLE piezas_digitales(id int, servicio_id int, tipo text, estado text, mascota_nombre text, url_publica text, publicado_en timestamptz);
        CREATE TABLE digitales_envios(servicio_id int, estado text);
        INSERT INTO mascotas VALUES (1,'Original');
        INSERT INTO servicios VALUES (1,1,'2026-11-01','ENTREGADO'),(2,1,'2026-12-05','CANCELADO'),(3,1,'2026-12-01','ACTIVO');
        INSERT INTO piezas_digitales VALUES
          (1,1,'SHORT','PUBLICADO','Guardado','https://youtu.be/abcdefghijk','2026-11-08'),
          (2,1,'VIDEO','PUBLICADO',null,'otro','2026-11-02'),
          (3,2,'SHORT','PUBLICADO',null,'cancelado','2026-12-06'),
          (4,3,'SHORT','PENDIENTE',null,'pendiente',null),
          (5,3,'SHORT','PUBLICADO',null,'   ',null),
          (6,3,'SHORT','PUBLICADO',null,'https://youtu.be/abcdefghijk','2026-12-02');
        INSERT INTO digitales_envios VALUES (1,'ENVIADO'),(1,'ENVIADO'),(3,'ERROR');
      `)
      const { rows } = await db.query(publicadosSQL)
      assert.deepEqual(rows.map(r => [r.service,r.name,r.sent,r.received]), [
        [3,'Original',false,'2026-12-01'], [1,'Guardado',true,'2026-11-01'],
      ])
      assert.deepEqual(Object.keys(rows[0]).sort(), ['name','published','received','sent','service','url'])
    } finally {
      await db.close()
    }
  })
