import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { ROLE_CONFIG } from '../src/lib/roles.js'

test('Studio aplica en PostgreSQL la misma lectura que en el menú y reserva la escritura a gestión',
  { skip: !process.env.PGLITE_PATH }, async t => {
    const { PGlite } = await import(process.env.PGLITE_PATH)
    const db = new PGlite()
    t.after(() => db.close())
    await db.exec(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE FUNCTION mi_rol() RETURNS text LANGUAGE sql STABLE AS
        $$ SELECT current_setting('prueba.rol') $$;
      CREATE TABLE studio_config (clave text PRIMARY KEY, valor text);
      INSERT INTO studio_config VALUES ('agentes','a'),('disenos','b'),('photobook_prueba','c');
      CREATE TABLE studio_trabajos (id integer);
      INSERT INTO studio_trabajos VALUES (1);
      CREATE TABLE servicio_recordatorios (id integer, imagen_cliente_url text, imagenes_cliente_urls text[]);
      INSERT INTO servicio_recordatorios VALUES
        (1,NULL,NULL),(2,'a',NULL),(3,'a',ARRAY['a','b',NULL,'']),(4,NULL,ARRAY[NULL,'']);
      ALTER TABLE studio_config ENABLE ROW LEVEL SECURITY;
      ALTER TABLE studio_trabajos ENABLE ROW LEVEL SECURITY;
      CREATE POLICY studio_coordinacion ON studio_config FOR ALL TO authenticated
        USING (mi_rol() IN ('ADMIN','COORDINADOR'));
      CREATE POLICY auth_lee ON studio_trabajos FOR SELECT TO authenticated USING (true);
      GRANT SELECT ON studio_config,studio_trabajos,servicio_recordatorios TO authenticated;
      GRANT UPDATE ON studio_config TO authenticated;
    `)
    const sql = await readFile(new URL('../migrations/269_studio_lectura.sql', import.meta.url), 'utf8')
    await db.exec(sql)
    await db.exec(sql)
    const produccion = await readFile(new URL('../migrations/272_studio_productores.sql', import.meta.url), 'utf8')
    await db.exec(produccion)
    await db.exec(produccion)
    await db.exec('SET ROLE authenticated')
    const filas = async sql => (await db.query(sql)).rows
    for (const rol of [...Object.keys(ROLE_CONFIG), 'EXTERNO', '']) {
      await db.query("SELECT set_config('prueba.rol', $1, false)", [rol])
      const ver = ROLE_CONFIG[rol]?.routes.has('/studio')
      const gestiona = ROLE_CONFIG[rol]?.gestionaStudio
      const claves = await filas('SELECT clave FROM studio_config ORDER BY clave')
      assert.deepEqual(claves.map(x => x.clave), gestiona ? ['agentes','disenos','photobook_prueba']
        : ver ? ['agentes','disenos'] : [], rol)
      assert.equal((await filas('SELECT id FROM studio_trabajos')).length, ver ? 1 : 0, rol)
      assert.equal((await filas("UPDATE studio_config SET valor='x' RETURNING clave")).length, gestiona ? 3 : 0, rol)
      if (ver) {
        const fotos = await filas('SELECT studio_cantidad_fotos(f) AS cantidad FROM servicio_recordatorios f ORDER BY id')
        assert.deepEqual(fotos.map(x => x.cantidad), [0,1,2,0])
      }
    }
  })
