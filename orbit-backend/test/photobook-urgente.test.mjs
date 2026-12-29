import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pool } from '../src/db.js'

const actor = randomUUID()
const pedir = async (generar, body) => {
  const res = { statusCode: 200, status(n) { this.statusCode = n; return this }, json(data) { this.data = data } }
  await generar({ personal: { id: actor, rol: 'PRODUCTOR' }, body }, res)
  return res
}

const tmp = await mkdtemp(join(tmpdir(), 'orbit-libro-urgente-'))
process.env.STUDIO_DATA_DIR = tmp
test.after(() => rm(tmp, {recursive:true, force:true}))
const { generarPhotobook, procesarLibroNocturno, photobooksNocturnos } = await import('../src/photobook/index.js')
const dia = Date.parse('2026-12-31T14:00:00-05:00')

test('Una solicitud de urgencia no sustituye una selección ya programada', async t => {
  const sr_id = randomUUID(), trabajo_id = randomUUID()
  t.mock.method(pool, 'query', () => assert.fail('No consultar una petición inválida'))
  for (const body of [
    { sr_id, urgente: 'true' }, { sr_id, trabajo_id }, { sr_id, urgente: true, trabajo_id: 'mal' },
    { sr_id, urgente: true, trabajo_id, indices: [0,1] },
  ]) assert.equal((await pedir(generarPhotobook, body)).statusCode, 400)
})

test('El permiso de día exige la marca de urgencia en el trabajo exacto', async t => {
  const id = randomUUID()
  t.mock.method(Date, 'now', () => dia)
  const q = t.mock.method(pool, 'query', async () => ({ rows: [] }))
  assert.equal(await procesarLibroNocturno(id), false)
  assert.equal(await procesarLibroNocturno(id, undefined, 'true'), false)
  assert.equal(q.mock.callCount(), 0)
  assert.equal(await procesarLibroNocturno(id, undefined, true), false)
  const [sql, args] = q.mock.calls[0].arguments
  assert.match(sql, /WHERE id = \$1 AND pieza = 'photobook' AND estado = 'EN_COLA'/)
  assert.match(sql, /resultado @> '\{"urgente":true\}'::jsonb/)
  assert.deepEqual(args, [id])
})

// La transacción, los disparadores de recepción y la reserva se ejecutan en
// una base local. Las imágenes son sintéticas y el Curador está apagado.
test('Producción adelanta un libro de día sin duplicar el trabajo ni mover otros pedidos',
  { skip: !process.env.PGLITE_PATH, timeout: 180000 }, async t => {
    const { PGlite } = await import(process.env.PGLITE_PATH)
    const pg = new PGlite()
    const previa = process.env.STUDIO_NOCHE_UNICA
    process.env.STUDIO_NOCHE_UNICA = 'true'
    t.after(async () => {
      if (previa === undefined) delete process.env.STUDIO_NOCHE_UNICA
      else process.env.STUDIO_NOCHE_UNICA = previa
      await pg.close()
    })
    const consulta = async (sql, args) => {
      const r = await pg.query(sql, args)
      return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }
    }
    t.mock.method(pool, 'query', consulta)
    t.mock.method(pool, 'connect', async () => ({ query: consulta, release() {} }))
    await pg.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE orbit_backend;
      CREATE TABLE personal(id uuid PRIMARY KEY);
      INSERT INTO personal VALUES ('${actor}');
      CREATE TABLE studio_config(clave text, valor jsonb);
      INSERT INTO studio_config VALUES ('agentes','{"equipo":{"curador":{"activo":false}}}');
      CREATE TABLE servicios(id uuid PRIMARY KEY, mascota_id uuid, estado text DEFAULT 'ACTIVO', fecha_imagenes_recibidas date);
      CREATE TABLE mascotas(id_mascota uuid PRIMARY KEY, especie_id uuid, cliente_id uuid, nombre text);
      CREATE TABLE especies(id uuid, nombre text);
      CREATE TABLE autorizaciones_datos(servicio_id uuid, cliente_id uuid, accion text, origen text DEFAULT 'PORTAL_FOTOS',
        finalidades text[] DEFAULT ARRAY['SERVICIO'], created_at timestamptz DEFAULT now());
      CREATE TABLE oferta_respuestas(servicio_recordatorio_id uuid, servicio_id uuid, oferta_id uuid);
      CREATE TABLE recordatorios(id int PRIMARY KEY, nombre text, nombre_cliente text, requiere_imagen bool DEFAULT true,
        solo_nombre bool DEFAULT false, max_fotos int DEFAULT 29);
      INSERT INTO recordatorios(id,nombre) VALUES(1,'Photobook');
      CREATE TABLE servicio_recordatorios(id uuid PRIMARY KEY, servicio_id uuid, recordatorio_id int DEFAULT 1,
        imagenes_cliente_urls text[], estado text DEFAULT 'PENDIENTE', origen text);
      CREATE TABLE arte_versiones(id uuid PRIMARY KEY,servicio_item_id uuid,compra_item_id uuid,
        estado text CHECK(estado IN ('EN_COLA','GENERANDO')));
    `)
    for (const nombre of ['257_studio_trabajos', '259_studio_photobooks_oficiales', '274_studio_noche_unica']) {
      await pg.exec(await readFile(new URL('../../migrations/' + nombre + '.sql', import.meta.url), 'utf8'))
    }
    await pg.exec("UPDATE studio_noche SET desde=now()-interval '1 day', sincronizado_en=now(), pulso_taller=now()")
    const storage = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '')
    const crear = async (cantidad, autorizada = true) => {
      const sr = randomUUID(), s = randomUUID()
      const base = storage + '/object/public/fotos-clientes/' + s + '/' + sr + '/'
      await pg.exec(`
        INSERT INTO servicios(id,mascota_id) VALUES('${s}','${s}');
        INSERT INTO mascotas(id_mascota,cliente_id,nombre) VALUES('${s}','${s}','Luna');
        INSERT INTO servicio_recordatorios(id,servicio_id,imagenes_cliente_urls)
          SELECT '${sr}','${s}',array_agg('${base}' || i || '.jpg' ORDER BY i) FROM generate_series(1,${cantidad}) i;
      `)
      if (autorizada) await pg.query("INSERT INTO autorizaciones_datos(servicio_id, cliente_id, accion) VALUES($1,$1,'AUTORIZA')",[s])
      return { sr, s, base }
    }
    const trabajos = async sr => (await pg.query('SELECT * FROM studio_trabajos WHERE servicio_recordatorio_id=$1',[sr])).rows
    const manual = await crear(30), auto = await crear(29), otro = await crear(29), privado = await crear(29,false)
    const indices = Array.from({length:29}, (_,i) => i+1)
    const nuevo = body => pedir(generarPhotobook, body)
    await pg.query('UPDATE servicios SET fecha_imagenes_recibidas=current_date WHERE id=$1',[auto.s])
    const [automatico] = await trabajos(auto.sr)
    const programado = await nuevo({ sr_id: manual.sr, indices })
    const id = programado.data.id
    assert.ok(id)
    const urgente = {sr_id: manual.sr, trabajo_id: id, urgente: true}
    assert.equal((await nuevo({ ...urgente, sr_id: auto.sr })).statusCode, 409)
    assert.equal((await nuevo({ sr_id: privado.sr, urgente:true })).statusCode, 403)
    assert.equal((await trabajos(privado.sr)).length, 0)
    await pg.exec('UPDATE studio_noche SET pausa=true')
    assert.equal((await nuevo(urgente)).statusCode, 409)
    assert.equal((await trabajos(manual.sr))[0].resultado.urgente, undefined)
    assert.equal((await nuevo({sr_id:otro.sr, urgente:true})).statusCode, 409)
    assert.equal((await trabajos(otro.sr)).length, 0)
    await pg.exec('UPDATE studio_noche SET pausa=false')
    assert.deepEqual((await nuevo(urgente)).data, {ok:true,id})
    assert.equal((await nuevo(urgente)).statusCode, 409)
    const [elevado] = await trabajos(manual.sr)
    assert.equal(elevado.resultado.urgente, true)
    assert.deepEqual(elevado.resultado.indices, indices)
    assert.equal(JSON.stringify(elevado.resultado).includes('https://'), false)
    const tareas = (await pg.query("SELECT * FROM studio_noche_piezas WHERE tipo='PHOTOBOOK'")).rows
    assert.equal(tareas.length, 1)
    assert.equal(tareas[0].item_id, id)
    assert.equal(tareas[0].datos.version, id)
    assert.equal(tareas[0].datos.urgente, true)
    assert.equal(tareas[0].actor, actor)
    const { default: sharp } = await import('sharp')
    const foto = await sharp({ create: { width:180, height:120, channels:3, background:'#65704e' } }).jpeg().toBuffer()
    const peticiones = t.mock.method(globalThis, 'fetch', async () => new Response(foto, { headers:{'content-type':'image/jpeg'} }))
    t.mock.method(Date, 'now', () => dia)
    assert.equal(await procesarLibroNocturno(automatico.id, undefined, true), false)
    const { avanzar } = await import('../src/noche/turno.js')
    await avanzar(pool, {fisico:true, ahora:dia})
    const { rows:[tarea] } = await pg.query('SELECT estado,datos FROM studio_noche_piezas WHERE item_id=$1', [id])
    assert.equal(tarea.estado, 'REVISION')
    assert.equal(tarea.datos.version, id)
    assert.equal(await procesarLibroNocturno(id, undefined, true), false)
    assert.equal((await nuevo(urgente)).statusCode, 409)
    const [listo] = await trabajos(manual.sr)
    assert.equal(listo.estado, 'LISTO')
    assert.equal(listo.resultado.urgente, true)
    assert.deepEqual(Object.keys(listo.resultado.versiones).sort(), ['B','C','H3'])
    assert.deepEqual(peticiones.mock.calls.map(c=>c.arguments[0]), indices.map(i=>manual.base+(i+1)+'.jpg'))
    assert.equal((await trabajos(auto.sr))[0].estado, 'EN_COLA')
    assert.equal((await nuevo({sr_id:auto.sr, trabajo_id:automatico.id, urgente:true})).data.id, automatico.id)
    assert.deepEqual((await trabajos(auto.sr))[0].resultado, {automatico:true, urgente:true})
    assert.equal((await nuevo({sr_id:otro.sr, urgente:true})).data.ok, true)
    assert.equal((await nuevo({sr_id:otro.sr, urgente:true})).statusCode, 409)
    assert.equal((await trabajos(otro.sr)).length, 1)
    process.env.STUDIO_NOCHE_UNICA = 'false'
    const legado = await crear(29)
    const enEspera = await nuevo({sr_id:legado.sr})
    assert.deepEqual((await photobooksNocturnos()).map(p => p.id), [enEspera.data.id])
    assert.equal((await nuevo({ sr_id:legado.sr, trabajo_id:enEspera.data.id, urgente:true })).data.id, enEspera.data.id)
    assert.deepEqual(await photobooksNocturnos(), [])
  })
