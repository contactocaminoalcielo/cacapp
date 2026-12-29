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
    CREATE TABLE mascotas (id_mascota uuid PRIMARY KEY, nombre text);
    CREATE TABLE servicios (id uuid PRIMARY KEY, mascota_id uuid REFERENCES mascotas, estado text);
    CREATE TABLE recordatorios (id uuid PRIMARY KEY, nombre text, nombre_cliente text);
    CREATE TABLE servicio_recordatorios (id uuid PRIMARY KEY, servicio_id uuid REFERENCES servicios,
      cantidad integer, estado text, origen text, recordatorio_id uuid REFERENCES recordatorios);
    CREATE TABLE oferta_respuestas (id uuid PRIMARY KEY);
  `)
  for (const nombre of ['256_orbit_studio','257_studio_trabajos','258_studio_altares',
    '260_studio_altar_edicion','266_studio_memopets','267_studio_impresos']) {
    await db.query(readFileSync(new URL('../../migrations/'+nombre+'.sql',import.meta.url),'utf8'))
  }
  return db
}

test('Informe de Studio al cierre de la noche de Bogotá', {skip:!port,timeout:120000}, async t => {
  const db = await prepararBase(t)
  const cifras = (clave,totales={}) => ({
    clave,generados:0,revision:0,aprobados:0,errores:0,bloqueados:0,copias:0,medidos:0,
    tiempoMs:0,promedioMs:null,conAvisos:0,recuperados:0,...totales,
  })
  const vacio = {
    desde:fecha('2026-12-30T22:00:00'), hasta:fecha('2026-12-31T06:00:00'),
    piezas:['altar','memopet','photobook','postales','afiche','pin'].map(clave=>cifras(clave)),
    pendientes:[],
  }
  assert.deepEqual(await informeNoche(db,medianoche),vacio)

  const impresos = ['Dos postales','Recuerdo','Postal','Postales de recuerdo','Afiche','Afiches',
    'Pin esperanza','Recuerdo','Pin-Esperanza']
  const ids = Array.from({length:23+impresos.length},()=>randomUUID())
  const cantidades = {0:3,1:null,2:4,3:8,8:2,12:3,15:2,23:1,24:2,25:3,26:4,27:3,29:3}
  const nombresCliente = {24:'Postales',30:'PINES DE LA ESPERANZA'}
  for (const [i,id] of ids.entries()) {
    const producto = i<8 ? 'Memopet' : i<14 ? 'Altar de vida' : i<23 ? 'Photobook' : impresos[i-23]
    await db.query(`
      WITH m AS (
        INSERT INTO mascotas VALUES(gen_random_uuid(),$2) RETURNING id_mascota
      ), s AS (
        INSERT INTO servicios SELECT gen_random_uuid(),id_mascota,'EN_PRODUCCION' FROM m RETURNING id
      ), r AS (
        INSERT INTO recordatorios VALUES(gen_random_uuid(),$4,$5) RETURNING id
      )
      INSERT INTO servicio_recordatorios SELECT $1,s.id,$3,'EN_PROCESO','PLAN',r.id FROM s CROSS JOIN r`,
      [id,'Mascota '+i, i in cantidades ? cantidades[i] : 1,producto,nombresCliente[i] ?? null])
  }
  const informe = id => JSON.stringify([
    {clave:'redactor',texto:'Dato privado sin aviso',revisar:false},
    ...(id===8 ? [{clave:'redactor',texto:'Dato privado de la ficha',revisar:true},
      {clave:'director',texto:'Datos internos',indicacion:'Instrucción privada',revisar:true}] : []),
    ...([0,8].includes(id) ? [{clave:'revisor',texto:'Poca resolución',revisar:true}] : []),
    ...(id===0 ? [{clave:'maquetador',texto:'Revisa el encuadre',revisar:true}] : []),
  ])
  const binario = estado => ['REVISION','APROBADO'].includes(estado) ? Buffer.from('prueba') : null
  const motivo = estado => estado==='ERROR' ? 'Error técnico en la foto 17 en https://prueba.invalid/original.jpg'
    : estado==='BLOQUEADO' ? 'Falta una foto' : null
  const memo = (id,numero,estado,fin,aprobado=null) => db.query(`
    INSERT INTO studio_memopets
      (item,numero,version,fuente,foto_clave,estado,actualizado,aprobado_en,pdf,original,duracion_ms,informe,motivo)
    VALUES ($1,$2,gen_random_uuid(),'foto','clave',$3,$4,$5,$6,$6,$7,$8,$9)`,
    [ids[id],numero,estado,fin,aprobado,binario(estado),
      ['EN_COLA','GENERANDO'].includes(estado)?null:([1501,2000,0][id] ?? 500),informe(id),motivo(estado)])
  const altar = (id,estado,fin,aprobado=null,numero=1) => db.query(`
    INSERT INTO studio_altares
      (item,numero,version,fuente,estado,generado_en,actualizado,aprobado_en,pdf,prueba,duracion_ms,informe,motivo)
    VALUES ($1,$7,gen_random_uuid(),'foto',$2,$3,$4,$5,$6,$6,$8,$9,$10)`,
    [ids[id],estado,fin,aprobado || fin,aprobado,binario(estado),numero,id===12?null:1200,informe(id),motivo(estado)])
  const impreso = (id,estado,aprobado=null) => db.query(`
    INSERT INTO studio_impresos
      (item,numero,version,fuente,foto_clave,estado,actualizado,aprobado_en,pdf,prueba,duracion_ms,informe,motivo)
    VALUES ($1,1,gen_random_uuid(),'foto','clave',$2,$3,$4,$5,$5,700,$6,$7)`,
    [ids[id],estado,medianoche,aprobado,binario(estado),informe(id),motivo(estado)])
  const libro = (id,estado,fin,elegida=null,pieza='photobook') => {
    const comienzo = new Date(+fin-30000)
    const resultado = elegida ? {metricas:{inicio_utc:comienzo.toISOString(),duracion_ms:30000}} : {}
    if (estado==='LISTO') resultado.avisos = [14,16].includes(id) ? ['Revisa la portada','Foto centrada'] : []
    return db.query(`
      INSERT INTO studio_trabajos
        (servicio_recordatorio_id,pieza,estado,created_at,updated_at,resultado,elegida,elegida_at,error)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [ids[id],pieza,estado,comienzo,elegida || fin,resultado,elegida?'B':null,elegida,motivo(estado)])
  }

  // Un reintento resuelve el error. El intento sin terminar y el de la
  // mañana siguiente no sustituyen el último resultado del turno.
  await memo(0,1,'ERROR',inicio)
  await memo(0,2,'REVISION',medianoche)
  await memo(0,3,'GENERANDO',antes(cierre))
  await memo(1,1,'ERROR',antes(inicio))
  await memo(1,2,'APROBADO',inicio,medianoche)
  await memo(2,1,'APROBADO',antes(cierre),cierre)
  await memo(3,1,'ERROR',medianoche)
  await memo(4,1,'BLOQUEADO',medianoche)
  await memo(5,1,'REVISION',antes(inicio))
  await memo(6,1,'EN_COLA',medianoche)
  await memo(7,1,'APROBADO',cierre,dia)

  // Elegir otra hora para aprobar un altar modifica actualizado, pero la
  // generación sigue perteneciendo al turno original.
  await altar(8,'BLOQUEADO',inicio)
  await altar(8,'APROBADO',medianoche,dia,2)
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

  // Un pedido de una o dos postales genera una pareja, y uno de tres o
  // cuatro genera dos. El afiche no se redondea por parejas.
  let totalPostales = 0
  for (const [id,copias] of [[23,2],[24,2],[25,4],[26,4]]) {
    await impreso(id,'APROBADO',id===24 ? dia : antes(cierre))
    totalPostales += copias
    const postales = (await informeNoche(db,cierre)).piezas.find(p=>p.clave==='postales')
    assert.equal(postales.copias,totalPostales)
  }
  await impreso(27,'REVISION')
  await impreso(28,'ERROR')
  // El pin usa la misma tabla, pero conserva su propia cola y cantidad exacta.
  await impreso(29,'APROBADO',antes(cierre))
  await impreso(30,'REVISION')
  await impreso(31,'BLOQUEADO')

  assert.deepEqual(await informeNoche(db,medianoche),vacio)
  assert.deepEqual(await informeNoche(db,antes(cierre)),vacio)
  const piezas = [
    cifras('altar',{generados:2,revision:1,aprobados:1,errores:1,bloqueados:2,
      copias:5,medidos:1,tiempoMs:1200,promedioMs:1200,conAvisos:1,recuperados:1}),
    cifras('memopet',{generados:3,revision:2,aprobados:1,errores:1,bloqueados:1,
      copias:8,medidos:2,tiempoMs:3501,promedioMs:1751,conAvisos:1,recuperados:1}),
    cifras('photobook',{generados:4,revision:2,aprobados:2,errores:1,
      copias:5,medidos:3,tiempoMs:90000,promedioMs:30000,conAvisos:2,recuperados:1}),
    cifras('postales',{generados:4,revision:1,aprobados:3,
      copias:12,medidos:4,tiempoMs:2800,promedioMs:700}),
    cifras('afiche',{generados:1,revision:1,errores:1,
      copias:3,medidos:1,tiempoMs:700,promedioMs:700}),
    cifras('pin',{generados:2,revision:1,aprobados:1,bloqueados:1,
      copias:4,medidos:2,tiempoMs:1400,promedioMs:700}),
  ]
  const alCerrar = await informeNoche(db,cierre)
  assert.deepEqual(alCerrar.desde,inicio)
  assert.deepEqual(alCerrar.hasta,cierre)
  assert.deepEqual(alCerrar.piezas,piezas)

  // Una acción diurna modifica la recomendación actual, sin volver a
  // contar el trabajo ni cambiar la hora, las copias o el estado al cierre.
  await memo(0,4,'BLOQUEADO',dia)
  await altar(10,'APROBADO',dia,dia,2)
  await db.query("UPDATE servicio_recordatorios SET origen='REMOVIDO' WHERE id=$1",[ids[3]])
  await db.query(`UPDATE servicios SET estado='ENTREGADO'
    WHERE id=(SELECT servicio_id FROM servicio_recordatorios WHERE id=$1)`,[ids[9]])
  await db.query("UPDATE servicio_recordatorios SET estado='NA' WHERE id=$1",[ids[13]])
  const actual = await informeNoche(db,dia)
  assert.deepEqual(actual.piezas,piezas)
  assert.equal(actual.pendientes.length,16)
  const comprobar = (i,clave,estado,situacion) => {
    const p = actual.pendientes.find(p => p.id===ids[i])
    assert.ok(p,'No aparece Mascota '+i)
    assert.equal(p.nombre,'Mascota '+i)
    assert.equal(p.clave,clave)
    assert.equal(p.estado,estado)
    assert.equal(p.situacion,situacion)
    assert.ok(Array.isArray(p.avisos) && p.avisos.every(a=>typeof a==='string'))
    return p.avisos.join(' ')
  }
  assert.match(comprobar(0,'memopet','REVISION','NUEVA_VERSION'),/Poca resolución/)
  comprobar(2,'memopet','REVISION','RESUELTO')
  comprobar(3,'memopet','ERROR','FUERA_DE_COLA')
  assert.match(comprobar(4,'memopet','BLOQUEADO','PENDIENTE'),/Falta una foto/)
  comprobar(8,'altar','REVISION','RESUELTO')
  comprobar(9,'altar','BLOQUEADO','FUERA_DE_COLA')
  comprobar(10,'altar','ERROR','RESUELTO')
  comprobar(13,'altar','BLOQUEADO','FUERA_DE_COLA')
  assert.match(comprobar(14,'photobook','REVISION','PENDIENTE'),/Revisa la portada/)
  comprobar(16,'photobook','REVISION','RESUELTO')
  assert.match(comprobar(17,'photobook','ERROR','PENDIENTE'),/foto 17/)
  comprobar(24,'postales','REVISION','RESUELTO')
  comprobar(27,'afiche','REVISION','PENDIENTE')
  comprobar(28,'afiche','ERROR','PENDIENTE')
  comprobar(30,'pin','REVISION','PENDIENTE')
  comprobar(31,'pin','BLOQUEADO','PENDIENTE')
  assert.doesNotMatch(JSON.stringify(actual),/Dato privado|Datos internos|Instrucción privada|Error técnico|https?:/i)
})
