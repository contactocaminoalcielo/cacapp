// Exclusivamente en un clúster PostgreSQL vacío y desechable de localhost.
// ORBIT_STUDIO_TEST_PORT=55832 node --test orbit-backend/pruebas/informe-studio.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { informeNoche } from '../src/studio-informe.js'

const port = Number(process.env.ORBIT_STUDIO_TEST_PORT)
const fecha = texto => new Date(texto+'-05:00')
const inicio = fecha('2026-12-31T22:00:00')
const cierre = fecha('2027-01-01T06:00:00')
const dia = fecha('2027-01-01T09:00:00')
const medianoche = fecha('2027-01-01T00:00:00')
const antes = d => new Date(+d-1)

async function prepararBase(t) {
  assert.ok(port>1024 && port!==5432)
  const local = {host:'127.0.0.1',user:'postgres',port,database:'postgres'}
  const admin = new pg.Client(local)
  await admin.connect()
  t.after(()=>admin.end())
  assert.equal((await admin.query("SELECT to_regclass('public.servicios') AS tabla")).rows[0].tabla,null)
  const database = 'informe_studio_test_'+randomUUID().replaceAll('-','')
  await admin.query('CREATE DATABASE '+database)
  const db = new pg.Client({...local,database})
  await db.connect()
  t.after(()=>db.end())
  for (const rol of ['anon','authenticated','orbit_backend']) {
    const existe = await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1',[rol])
    if (!existe.rowCount) await db.query('CREATE ROLE '+rol)
  }
  // La hora de la base no debe cambiar el turno de Bogotá.
  await db.query(`
    SET TIME ZONE 'Asia/Tokyo';
    CREATE FUNCTION public.es_coordinacion() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE personal (id uuid PRIMARY KEY);
    CREATE TABLE servicio_recordatorios (id uuid PRIMARY KEY);
    CREATE TABLE oferta_respuestas (id uuid PRIMARY KEY);
  `)
  for (const nombre of ['256_orbit_studio','257_studio_trabajos','258_studio_altares',
    '260_studio_altar_edicion','266_studio_memopets']) {
    await db.query(readFileSync(new URL('../../migrations/'+nombre+'.sql',import.meta.url),'utf8'))
  }
  return db
}

test('Informe de Studio al cierre de la noche de Bogotá', {skip:!port,timeout:120000}, async t => {
  const db = await prepararBase(t)
  const cifras = (clave,generados=0,revision=0,aprobados=0,errores=0,bloqueados=0) =>
    ({clave,generados,revision,aprobados,errores,bloqueados})
  const vacio = {
    desde:fecha('2026-12-30T22:00:00'), hasta:fecha('2026-12-31T06:00:00'),
    piezas:[cifras('altar'),cifras('memopet'),cifras('photobook')],
  }
  assert.deepEqual(await informeNoche(db,medianoche),vacio)

  const ids = Array.from({length:23},()=>randomUUID())
  await db.query('INSERT INTO servicio_recordatorios SELECT unnest($1::uuid[])',[ids])
  const binario = estado => ['REVISION','APROBADO'].includes(estado) ? Buffer.from('prueba') : null
  const memo = (id,numero,estado,fin,aprobado=null) => db.query(`
    INSERT INTO studio_memopets
      (item,numero,version,fuente,foto_clave,estado,actualizado,aprobado_en,pdf,original,duracion_ms)
    VALUES ($1,$2,gen_random_uuid(),'foto','clave',$3,$4,$5,$6,$6,$7)`,
    [ids[id],numero,estado,fin,aprobado,binario(estado),['EN_COLA','GENERANDO'].includes(estado)?null:500])
  const altar = (id,estado,fin,aprobado=null) => db.query(`
    INSERT INTO studio_altares
      (item,numero,version,fuente,estado,generado_en,actualizado,aprobado_en,pdf,prueba,duracion_ms)
    VALUES ($1,1,gen_random_uuid(),'foto',$2,$3,$4,$5,$6,$6,500)`,
    [ids[id],estado,fin,aprobado || fin,aprobado,binario(estado)])
  const libro = (id,estado,fin,elegida=null,pieza='photobook') => {
    const comienzo = new Date(+fin-30000)
    const resultado = elegida ? {metricas:{inicio_utc:comienzo.toISOString(),duracion_ms:30000}} : {}
    return db.query(`
      INSERT INTO studio_trabajos
        (servicio_recordatorio_id,pieza,estado,created_at,updated_at,resultado,elegida,elegida_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [ids[id],pieza,estado,comienzo,elegida || fin,resultado,elegida?'B':null,elegida])
  }

  // Un reintento resuelve el error. El intento sin terminar y el de la
  // mañana siguiente no sustituyen el último resultado del turno.
  await memo(0,1,'ERROR',inicio)
  await memo(0,2,'REVISION',medianoche)
  await memo(0,3,'GENERANDO',antes(cierre))
  await memo(0,4,'BLOQUEADO',dia)
  await memo(1,1,'APROBADO',inicio,medianoche)
  await memo(2,1,'APROBADO',antes(cierre),cierre)
  await memo(3,1,'ERROR',medianoche)
  await memo(4,1,'BLOQUEADO',medianoche)
  await memo(5,1,'REVISION',antes(inicio))
  await memo(6,1,'EN_COLA',medianoche)
  await memo(7,1,'APROBADO',cierre,dia)

  // Elegir otra hora para aprobar un altar modifica actualizado, pero la
  // generación sigue perteneciendo al turno original.
  await altar(8,'APROBADO',medianoche,dia)
  await altar(9,'BLOQUEADO',medianoche)
  await altar(10,'ERROR',medianoche)
  await altar(11,'APROBADO',antes(inicio),medianoche)
  await altar(12,'APROBADO',inicio,antes(cierre))
  await altar(13,'BLOQUEADO',antes(cierre))

  await libro(14,'ERROR',inicio)
  await libro(14,'LISTO',medianoche)
  await libro(15,'LISTO',medianoche,antes(cierre))
  await libro(16,'LISTO',antes(cierre),dia)
  await libro(17,'ERROR',medianoche)
  await libro(18,'GENERANDO',medianoche)
  await libro(19,'LISTO',medianoche,null,'otra')
  // Tanto al abrir como al cerrar cuenta el final, aunque el trabajo
  // comenzara 30 segundos antes y la elección se haga después.
  await libro(20,'LISTO',cierre,dia)
  await libro(21,'LISTO',antes(inicio),medianoche)
  await libro(22,'LISTO',inicio,medianoche)

  assert.deepEqual(await informeNoche(db,medianoche),vacio)
  assert.deepEqual(await informeNoche(db,antes(cierre)),vacio)
  const esperado = {
    desde:inicio, hasta:cierre, piezas:[
      cifras('altar',2,1,1,1,2),
      cifras('memopet',3,2,1,1,1),
      cifras('photobook',4,2,2,1,0),
    ],
  }
  assert.deepEqual(await informeNoche(db,cierre),esperado)
  assert.deepEqual(await informeNoche(db,dia),esperado)
})
