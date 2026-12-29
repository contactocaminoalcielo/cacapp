// ARTE_PG_BIN=/ruta/a/postgresql/bin node --test orbit-backend/pruebas/arte-flujo.test.mjs
// Inicia un clúster desechable en loopback. Nunca usa la conexión PG de Orbit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pausa } from 'node:timers/promises'
import pg from 'pg'
import express from 'express'
import sharp from 'sharp'
import { rutasArte } from '../src/arte/rutas.js'
import { alRecibirFotos } from '../src/arte/generacion.js'
import { destinoFoto, leerFoto } from '../src/arte/archivos.js'
import { dedicatoriaCliente, tipoArte } from '../src/arte/catalogo.js'

const base = 'https://almacen.invalid/storage/v1/'
const prefijo = base + 'object/public/fotos-clientes/'
const bin = process.env.ARTE_PG_BIN

test('catálogo y lectura limitada al almacenamiento del pedido', async () => {
  assert.equal(tipoArte('Portarretrato'), 'cristal')
  assert.equal(tipoArte('Cojín personalizado'), 'cojin')
  assert.equal(tipoArte('Postal personalizada'), null)
  assert.equal(dedicatoriaCliente({ Frase: 'Otra', Dedicatoria: ['Con amor', 'y gratitud'] }), 'Con amor\ny gratitud')
  assert.equal(dedicatoriaCliente({ Contacto: 'Excluir' }), '')
  const config = { STORAGE_PUBLIC_BASE: base }
  const i = { pedido_id: uuid() }
  const ruta = prefijo + i.pedido_id + '/otro-item/foto.jpg'
  for (const mala of ['https://otro.invalid/a.jpg', prefijo + uuid() + '/foto.png',
    ruta + '/../a.jpg', ruta + '?q=1', ruta + '%2fotra', 'file:///privado']) {
    assert.throws(() => destinoFoto(i, mala, config, 'sesion'))
  }
  assert.deepEqual(destinoFoto(i, ruta, config, 'sesion').headers, {})
  const privada = 'compras-recordatorios/' + i.pedido_id + '/fotos/una.jpg'
  assert.throws(() => destinoFoto(i, privada, config, 'sesion'))
  const compra = { ...i, compra: true }
  assert.throws(() => destinoFoto(compra, privada.replace('/fotos/', '/comprobantes/'), config, 'sesion'))
  const bytes = await leerFoto(compra, privada, config, 'sesion', async (url, opciones) => {
    assert.equal(url, base + 'object/authenticated/evidencias/' + privada)
    assert.equal(opciones.redirect, 'error')
    assert.equal(opciones.headers.Authorization, 'sesion')
    return new Response('ok')
  })
  assert.equal(bytes.toString(), 'ok')
})

async function cluster(t) {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-arte-'))
  const data = join(dir, 'pg')
  const password = uuid()
  const user = 'pruebas_arte'
  const port = 50000 + Math.floor(Math.random() * 14000)
  const correr = (cmd, ...args) => execFileSync(join(bin, cmd), args, {
    windowsHide: true, timeout: 120000, stdio: 'ignore',
  })
  await writeFile(join(dir, 'pw'), password + '\n', { mode: 0o600 })
  correr('initdb', '-D', data, '-U', user, '--locale=C', '-E', 'UTF8', '--no-sync',
    '--auth=scram-sha-256', '--pwfile=' + join(dir, 'pw'))
  correr('pg_ctl', '-D', data, '-l', join(dir, 'pg.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start')
  const conexion = { host: '127.0.0.1', user, password, database: 'postgres', port }
  const pool = new pg.Pool(conexion)
  const backend = new pg.Pool({ ...conexion, options: '-c role=orbit_backend' })
  t.after(async () => {
    await backend.end()
    await pool.end()
    correr('pg_ctl', '-D', data, '-w', 'stop')
    if (dirname(dir) === tmpdir() && basename(dir).startsWith('orbit-arte-')) {
      await rm(dir, { recursive: true })
    }
  })
  await pool.query(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE orbit_backend;
    CREATE TABLE roles_personal(id int primary key, nombre text);
    CREATE TABLE personal(id uuid primary key, activo boolean, rol_principal_id int);
    CREATE TABLE mascotas(id_mascota uuid primary key, nombre text, especie_id uuid, cliente_id uuid);
    CREATE TABLE recordatorios(id uuid primary key, nombre text, requiere_imagen boolean, solo_nombre boolean,
      max_fotos int, campos_texto jsonb, categoria text, foto_url text, descripcion text);
    CREATE TABLE servicios(id uuid primary key, mascota_id uuid, estado text, fecha_imagenes_recibidas date,
      codigo_fotos text UNIQUE, created_at timestamptz DEFAULT now(), plan_id uuid, comentarios_cliente text,
      recordatorios_anticipados boolean, datos_entrega_cliente jsonb, datos_entrega_recibidos_en timestamptz,
      fecha_limite_entrega date);
    CREATE TABLE servicio_recordatorios(id uuid primary key, servicio_id uuid, recordatorio_id uuid,
      estado text, origen text, imagen_cliente_url text, imagenes_cliente_urls text[], datos_cliente jsonb);
    CREATE TABLE compras_recordatorios(id uuid primary key, mascota_id uuid, anulada_en timestamptz);
    CREATE TABLE compra_recordatorio_items(id uuid primary key, compra_id uuid, recordatorio_id uuid,
      estado text, nombre text, imagenes_urls text[], datos_cliente jsonb);
    CREATE TABLE planes(id uuid, codigo text, tipo_proceso text, dias_entrega_prometidos int, nombre text);
    CREATE TABLE especies(id uuid, nombre text);
    CREATE TABLE clientes(id_cliente uuid, nombre text, apellido text, cedula_nit text, whatsapp text, telefono text, email text);
    CREATE TABLE config_operativa(modulo text, clave text, valor jsonb);
    CREATE TABLE solicitudes_imagenes(id uuid DEFAULT gen_random_uuid(), servicio_id uuid, estado text,
      solo_adicional boolean, created_at timestamptz DEFAULT now(), fecha_solicitud date, fecha_recepcion date, codigo text, enlace text);
    CREATE TABLE autorizaciones_datos(origen text, medio text, politica_version text, finalidades text[],
      titular_nombre text, titular_documento text, titular_telefono text, titular_email text, servicio_id uuid,
      cliente_id uuid, solicitud_id uuid, aliado_id uuid, declarada_por uuid, ip inet, user_agent text, notas text,
      accion text DEFAULT 'AUTORIZA', created_at timestamptz DEFAULT now());
    CREATE TABLE alertas_operativas(servicio_id uuid, lote_id uuid, modulo_origen text, tipo_alerta text,
      prioridad text, mensaje text, accion_recomendada text, clave_dedupe text, metadata jsonb);
    CREATE FUNCTION fn_hoy_bogota() RETURNS date LANGUAGE sql AS 'SELECT CURRENT_DATE';
    GRANT SELECT,UPDATE ON ALL TABLES IN SCHEMA public TO authenticated,orbit_backend;
    GRANT INSERT ON solicitudes_imagenes,autorizaciones_datos,alertas_operativas TO orbit_backend;`)
  const sql = await readFile(new URL('../../migrations/272_arte_personalizado.sql', import.meta.url), 'utf8')
  await pool.query(sql)
  await pool.query(sql) // también debe ser reejecutable
  await pool.query(await readFile(new URL('../../migrations/274_studio_noche_unica.sql',import.meta.url),'utf8'))
  await pool.query(await readFile(new URL('../../migrations/275_noche_calidad.sql',import.meta.url),'utf8'))
  return { pool, backend, dir }
}

test('La urgencia adelanta una sola prueba, respeta pausa, capacidad, reserva activa y orden nocturno', {skip:!bin}, async t=>{
  const {pool,backend}=await cluster(t)
  const {encolar,cabecera}=await import('../src/noche/cola.js')
  const {avanzar}=await import('../src/noche/turno.js')
  const {priorizar}=await import('../src/noche/urgencias.js')
  const {transaccion}=await import('../src/arte/pedidos.js')
  const linea=uuid(),servicio=uuid(),actual=uuid(),actor=uuid(),version=uuid()
  const dia=Date.parse('2026-12-30T18:00:00Z')
  const normal={tipo:'MEMOPET',servicio_id:servicio,item_id:linea,datos:{linea,version:null,manual:false}}
  const reserva={linea,tipo:'MEMOPET',actor,version,manual:true}
  await pool.query("INSERT INTO servicio_recordatorios(id,servicio_id,estado) VALUES($1,$2,'PENDIENTE')",[linea,servicio])
  await pool.query('UPDATE studio_noche SET desde=now(),servicio_actual=$1',[actual])
  await encolar(backend,[normal,{tipo:'ALTAR',servicio_id:actual,item_id:uuid()},
    {tipo:'VIDEO',servicio_id:actual,item_id:uuid(),datos:{urgente:true}}])
  const pasos=[]
  const adelantar=()=>transaccion(backend,db=>priorizar(db,reserva))
  const tick=(extra={})=>avanzar(backend,{fisico:true,ahora:dia,escribir:async()=>assert.fail('Sin pase digital'),
    ejecutar:async(db,p)=>{pasos.push(p.tipo);return {estado:'REVISION'}},...extra})
  await tick()
  await tick({fisico:false})
  assert.deepEqual(pasos,[])
  const filas=await Promise.all([adelantar(),adelantar()])
  assert.equal(filas[0].id,filas[1].id)
  assert.equal(filas[0].actor,actor)
  assert.equal((await encolar(backend,[{...normal,item_id:version,datos:{linea,version,manual:true}}])).length,0)
  assert.equal((await cabecera(backend)).id,filas[0].id)
  await tick({capacidad:false})
  await tick({fisico:false})
  await pool.query("UPDATE studio_noche_piezas SET estado='EN_CURSO' WHERE tipo='ALTAR'")
  await tick()
  await pool.query("UPDATE studio_noche_piezas SET estado='COLA' WHERE tipo='ALTAR'")
  await pool.query('UPDATE studio_noche SET pausa=true')
  await tick()
  assert.deepEqual(pasos,[])
  await pool.query('UPDATE studio_noche SET pausa=false')
  await tick()
  await tick()
  assert.deepEqual(pasos,['MEMOPET'])
  assert.equal((await pool.query('SELECT servicio_actual FROM studio_noche')).rows[0].servicio_actual,actual)
  assert.equal((await cabecera(backend)).tipo,'VIDEO')
  assert.equal((await pool.query("SELECT * FROM studio_noche_piezas WHERE tipo='MEMOPET'")).rowCount,1)
})

test('dos mascotas completas, control global de turno, orden, recuperación, incidencias y mañana', {skip:!bin}, async t=>{
  const {pool,backend}=await cluster(t)
  const {encolar,orden,cabecera}=await import('../src/noche/cola.js')
  const {avanzar}=await import('../src/noche/turno.js')
  const {informe}=await import('../src/noche/rutas.js')
  const servicios=[uuid(),uuid()]
  const noche=Date.parse('2026-12-30T03:05:00Z')
  const solicitudes=servicios.flatMap((s,i)=>orden.map(tipo=>({tipo,servicio_id:s,item_id:uuid(),
    fecha:new Date(noche-50000+i*10000),agente:'Selección'})))
  const entradas=await Promise.all(Array.from({length:6},()=>encolar(backend,solicitudes)))
  assert.equal(entradas.flat().length,orden.length*2)
  await pool.query('UPDATE studio_noche SET desde=now(),pulso_api=now(),pulso_taller=now(),sincronizado_en=clock_timestamp()')
  const pasos=[]
  let activo=0,max=0
  const ejecutar=async(db,p,{progreso})=>{
    await progreso({agente:'Prueba',motivo:'Validación de la pieza'})
    if(p.estado==='COLA'){
      activo++;max=Math.max(max,activo)
      pasos.push([p.servicio_id,p.tipo,p.fase])
      return {estado:'ESPERA',motivo:'Simulando trabajo asíncrono'}
    }
    activo--
    return p.fase==='PUBLICAR'?{estado:'PUBLICADO',enlace:'https://www.youtube.com/watch?v=aaaaaaaaaaa'}:{estado:'LISTO'}
  }
  const api=(opts={})=>avanzar(backend,{ejecutar,ahora:noche,escribir:async()=>{},...opts})
  await api({ahora:Date.parse('2026-12-29T22:00:00Z')})
  await api({ahora:Date.parse('2026-12-30T10:55:00Z')})
  await api({capacidad:false})
  await pool.query('UPDATE studio_noche SET pausa=true')
  await api()
  assert.equal(pasos.length,0)
  await pool.query('UPDATE studio_noche SET pausa=false')
  await api()
  const primero=await cabecera(backend)
  assert.equal(primero.estado,'ESPERA')
  await assert.rejects(pool.query("UPDATE studio_noche_piezas SET estado='EN_CURSO' WHERE id<>$1",[primero.id]),{code:'23505'})
  await api({fisico:true})
  assert.equal(pasos.length,1)
  for(let i=0;i<90 && await cabecera(backend);i++){
    await api()
    await api({fisico:true})
  }
  const esperado=servicios.flatMap(s=>orden.flatMap((tipo,i)=>i<3?[[s,tipo,'GENERAR'],[s,tipo,'PUBLICAR']]:[[s,tipo,'GENERAR']]))
  assert.deepEqual(pasos,esperado)
  assert.equal(max,1)
  assert.equal((await encolar(backend,solicitudes)).length,0)
  const manana=await informe(backend,true)
  assert.equal(manana.casos.length,2)
  assert.ok(manana.casos.every(c=>c.piezas.length===orden.length && c.piezas.every(p=>p.eventos.length>=3)))
  assert.ok(manana.casos[0].piezas[0].enlace)
  assert.equal((await informe(backend)).casos[0].piezas[0].enlace,null)
  const [extra]=await encolar(backend,[{tipo:'COJIN',item_id:uuid(),servicio_id:uuid()}])
  await pool.query("UPDATE studio_noche_piezas SET estado='EN_CURSO' WHERE id=$1",[extra.id])
  await api({ejecutar:async(_db,p)=>{assert.equal(p.estado,'EN_CURSO');throw new Error('interrupción simulada')}})
  assert.equal((await pool.query('select estado from studio_noche_piezas where id=$1',[extra.id])).rows[0].estado,'REVISION')
  assert.equal(await cabecera(backend),undefined)
})

test('migración, rutas, generación manual y programada', { skip: !bin && 'Define ARTE_PG_BIN' }, async t => {
  const { pool, backend, dir } = await cluster(t)
  assert.equal((await backend.query('SELECT current_user')).rows[0].current_user, 'orbit_backend')
  const actor = uuid(), mascota = uuid(), cojin = uuid(), cristal = uuid()
  const q = (sql, valores) => pool.query(sql, valores)
  await q("INSERT INTO roles_personal VALUES (4,'PRODUCTOR')")
  await q('INSERT INTO personal VALUES ($1,true,4)', [actor])
  await q("INSERT INTO mascotas VALUES ($1,'Ámbar')", [mascota])
  await q("INSERT INTO recordatorios VALUES ($1,'Cojín',true,false,1),($2,'Portarretrato',true,false,1)", [cojin, cristal])
  const config = { ARTE_IA_ACTIVA: 'true', ARTE_IA_PORTAL: 'true', ARTE_OPENAI_API_KEY: 'simulada',
    ARTE_DATA_DIR: join(dir, 'arte'), STORAGE_PUBLIC_BASE: base }
  const foto = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).jpeg().toBuffer()
  const llamadas = [], ediciones = []
  const deps = { pool: backend, config,
    descargar: async (_item, ruta) => { llamadas.push(ruta); return foto },
    editar: async b => {
      ediciones.push([b.tipo, b.estilo])
      assert.deepEqual(b.foto, foto)
      assert.equal(b.nombre, undefined)
      assert.equal(b.dedicatoria, undefined)
      await pausa(75)
      if (b.estilo === 'estudio') throw new Error('no filtrar detalle privado')
      return foto
    } }
  const app = express()
  app.use(express.json(), (req, _res, next) => {
    req.personal = { id: actor, rol: req.headers.rol || 'PRODUCTOR' }
    next()
  }, rutasArte(deps))
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await new Promise(resolve => server.once('listening', resolve))
  // Ni el portal ni un error de inyección pueden consultar otro servidor.
  const local = 'http://127.0.0.1:' + server.address().port
  const solicitudLocal = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, ...args) => {
    assert.equal(new URL(url).origin, local)
    return solicitudLocal(url, ...args)
  })
  const { pool: dbOrbit } = await import('../src/db.js')
  for (const metodo of ['connect', 'query']) {
    t.mock.method(dbOrbit, metodo, () => assert.fail('Se intentó usar una conexión ajena al clúster de pruebas'))
  }
  const api = async (ruta, b, status = 200, rol) => {
    const res = await fetch(local + ruta, {
      method: b ? 'POST' : 'GET', body: b ? JSON.stringify(b) : undefined,
      headers: { 'Content-Type': 'application/json', Authorization: 'prueba', ...(rol ? { rol } : {}) },
    })
    if (res.headers.get('content-type') === 'image/jpeg') {
      assert.equal(res.status, status)
      assert.match(res.headers.get('cache-control'), /no-store/)
      return Buffer.from(await res.arrayBuffer())
    }
    const data = await res.json()
    assert.equal(res.status, status, ruta + ' ' + JSON.stringify(data))
    return data
  }
  const esperar = async ruta => {
    for (let i = 0; i < 60; i++) {
      const v = (await api(ruta)).versiones[0]
      if (v && v.estado !== 'GENERANDO') return v
      await pausa(50)
    }
    assert.fail('La generación sigue pendiente')
  }
  const crear = async (rec, lista = false) => {
    const s = uuid(), id = uuid()
    const url = `${prefijo}${s}/${id}/foto.jpg`
    await q("INSERT INTO servicios VALUES ($1,$2,'EN_PRODUCCION',$3)", [s, mascota, lista ? '2026-01-01' : null])
    await q(`INSERT INTO servicio_recordatorios VALUES ($1,$2,$3,'PENDIENTE','PLAN',$4,$5,$6)`,
      [id,s,rec,lista ? url : null,lista ? [url, url.replace('foto.', 'otra.')] : [],{ Dedicatoria: ['Mi alegría.'] }])
    return { s, id, url, ruta: '/servicio/' + id }
  }
  const listo = id => q("UPDATE servicio_recordatorios SET estado='LISTO' WHERE id=$1", [id])
  const manual = await crear(cristal,true)
  const otro = await crear(cojin,true)
  let solicitud
  await t.test('permisos, privacidad, selección y exclusión de duplicados', async () => {
    const { ruta, url } = manual
    await api(ruta, null, 403, 'TECNICO')
    const lista = await api(ruta)
    assert.equal(lista.dedicatoria, 'Mi alegría.')
    assert.equal(lista.tipo, 'cristal')
    assert.equal(lista.nombre, 'Ámbar')
    assert.ok(!JSON.stringify(lista).includes(url))
    solicitud = { solicitud_id: uuid(), revision: lista.revision, permiso_ia: true, eleccion: 'CLIENTE',
      foto_id: lista.fotos[1].id, estilo: 'natural', nombre: lista.nombre, dedicatoria: lista.dedicatoria }
    const generar = (b, status) => api(ruta + '/generar', b, status)
    config.ARTE_IA_ACTIVA = 'false'
    await generar(solicitud, 503)
    config.ARTE_IA_ACTIVA = 'true'
    await generar({ ...solicitud, permiso_ia: false },422)
    await generar({ ...solicitud, foto_id: 'otra' },409)
    await generar({ ...solicitud, eleccion: 'INTERNA' },422)
    const [a,b] = await Promise.all([generar(solicitud), generar(solicitud)])
    assert.equal(a.id,b.id)
    await generar({ ...solicitud, solicitud_id: uuid() },409)
    assert.equal((await esperar(ruta)).estado, 'BORRADOR')
    assert.deepEqual(llamadas,[url.replace('foto.', 'otra.')])
    await api(otro.ruta + '/imagen/' + a.id, null,404)
    assert.deepEqual(await api(ruta + '/imagen/' + a.id),foto)
    assert.equal((await generar(solicitud)).id,a.id)
    await assert.rejects(listo(manual.id), { code: 'P0261' })
    await listo(otro.id)
    const permisos = await q("SELECT has_table_privilege('authenticated','arte_versiones','SELECT') AS lectura")
    assert.equal(permisos.rows[0].lectura,false)
  })

  await t.test('corregir no cobra, aprobación vigente y cierre independiente', async () => {
    const { ruta, id } = manual
    const v = (await api(ruta)).versiones[0]
    const cambio = await api(ruta + '/version/' + v.id, { accion:'corregir', nombre:'Ámbar María', dedicatoria:'Mi alegría.' })
    assert.equal(llamadas.length,1)
    assert.deepEqual(await api(ruta + '/imagen/' + cambio.id),foto)
    const accion = (b,status) => api(ruta + '/version/' + cambio.id,b,status)
    const aprobar = { accion:'aprobar', revisado:true, autorizacion:'CLIENTE', evidencia:'Confirmado en prueba' }
    await accion(aprobar,422)
    await accion({accion:'seleccionar'})
    await accion({...aprobar, evidencia:''},422)
    await accion({...aprobar, revisado:false},422)
    await accion(aprobar)
    assert.equal((await q('SELECT estado FROM servicio_recordatorios WHERE id=$1',[id])).rows[0].estado,'PENDIENTE')
    await q("UPDATE mascotas SET nombre='Otro nombre' WHERE id_mascota=$1",[mascota])
    await assert.rejects(listo(id),{code:'P0261'})
    await q("UPDATE mascotas SET nombre='Ámbar' WHERE id_mascota=$1",[mascota])
    const cliente = await pool.connect()
    try {
      await cliente.query('SET ROLE authenticated')
      await assert.rejects(cliente.query('SELECT * FROM arte_versiones'), { code: '42501' })
      await cliente.query("UPDATE servicio_recordatorios SET estado='LISTO' WHERE id=$1",[id])
    } finally {
      await cliente.query('RESET ROLE')
      cliente.release()
    }
    await q("UPDATE servicio_recordatorios SET estado='EN_PROCESO',imagenes_cliente_urls=ARRAY['nueva'] WHERE id=$1",[id])
    assert.equal((await api(ruta)).versiones[0].vigente,false)
    await assert.rejects(listo(id),{code:'P0261'})
    for (const x of [v.id,cambio.id]) await api(ruta + '/version/' + x,{accion:'descartar',motivo:'Flujo manual'})
    await listo(id)
  })

  await t.test('compra privada, fallo seguro y cupo por línea', async () => {
    const id = uuid(), compra = uuid(), ruta = '/compra/' + id
    await q('INSERT INTO compras_recordatorios VALUES ($1,$2,null)',[compra,mascota])
    await q(`INSERT INTO compra_recordatorio_items VALUES ($1,$2,$3,'PENDIENTE','Cristal',$4,null)`,
      [id,compra,cristal,[`compras-recordatorios/${compra}/fotos/foto.jpg`]])
    const datos = await api(ruta)
    const intento = { ...solicitud, solicitud_id:uuid(), estilo:'estudio', revision:datos.revision, foto_id:datos.fotos[0].id }
    await api(ruta+'/generar',intento)
    const v = await esperar(ruta)
    assert.equal(v.estado,'ERROR')
    assert.doesNotMatch(v.error,/privado/)
    config.ARTE_LIMITE_ITEM = '1'
    await api(ruta+'/generar',{...intento, ultima_version:v.id, solicitud_id:uuid()},429)
    config.ARTE_LIMITE_ITEM = '4'
    await q("UPDATE compra_recordatorio_items SET estado='LISTO' WHERE id=$1",[id])
    await q("UPDATE compra_recordatorio_items SET estado='EN_PROCESO' WHERE id=$1",[id])
    await api(ruta+'/generar',{...intento, ultima_version:v.id, solicitud_id:uuid(), estilo:'natural'})
    const variante = await esperar(ruta)
    assert.equal(variante.numero,2)
    assert.equal(variante.estado,'BORRADOR')
    await assert.rejects(q("UPDATE compra_recordatorio_items SET estado='ENTREGADO' WHERE id=$1",[id]), {code:'P0261'})
  })

  await t.test('primer borrador sólo por autorización de esa línea y esa recepción', async () => {
    for (const caso of ['normal','cancelado','reemplazada','varias','sin permiso','baja','deshabilitado']) {
      const { s,id,url,ruta } = await crear(cojin)
      const previas = llamadas.length
      const datos = await api(ruta)
      assert.equal(datos.programable,true)
      const b = { estilo:'floral', revision:datos.revision, evidencia:'Permiso de prueba', permiso_ia:true }
      await api(ruta+'/programar',{...b,evidencia:''},422)
      if (caso !== 'sin permiso') await api(ruta+'/programar',b)
      if (caso === 'cancelado') await api(ruta+'/cancelar',{})
      const urls = caso === 'varias' ? [url,url+'2'] : [url]
      await q("UPDATE servicios SET fecha_imagenes_recibidas=current_date WHERE id=$1",[s])
      await q("UPDATE servicio_recordatorios SET estado='EN_PROCESO',imagenes_cliente_urls=$2 WHERE id=$1",
        [id,caso === 'reemplazada' ? [url.replace('foto.','cambio.')] : urls])
      if (caso === 'baja') await q('UPDATE personal SET activo=false')
      if (caso === 'deshabilitado') config.ARTE_IA_PORTAL = 'false'
      const recibir = () => alRecibirFotos(deps,s,[{sr_id:id}],new Map([[id,{urls}]]),new Set())
      await Promise.all([recibir(),recibir()])
      await recibir()
      const resultado = await api(ruta)
      if (caso === 'normal') {
        assert.equal(resultado.programa.estado,'PROCESADO')
        assert.equal(resultado.versiones[0].estado,'BORRADOR')
        assert.equal(resultado.versiones[0].nombre,'Ámbar')
        assert.equal(llamadas.length,previas+1)
      } else {
        assert.equal(resultado.versiones.length,0,caso)
        assert.equal(llamadas.length,previas,caso)
      }
      await q('UPDATE personal SET activo=true')
      config.ARTE_IA_PORTAL = 'true'
    }
  })

  await t.test('portal de la familia con entrega y permisos por pieza', async t => {
    const { datosPortal, recibirImagenesPortal } = await import('../src/imagenes.js')
    const pendientes = [], avisos = []
    const portal = { ...deps,
      avisarRecibido: async id => { avisos.push(id) },
      alRecibirFotos: (...args) => {
        const trabajo = alRecibirFotos(...args)
        pendientes.push(trabajo)
        return trabajo
      },
    }
    const desde = new Date(Date.now() - 60_000).toISOString()
    config.ARTE_IA_FAMILIA_DESDE = desde
    const mensaje = ['Siempre aquí.', 'Tu alegría se queda.']
    await q("UPDATE recordatorios SET campos_texto=$1 WHERE id=$2", [JSON.stringify([{ label:'Dedicatoria' }]), cristal])
    const crearPedido = async (...productos) => {
      const { s, id, url } = await crear(productos[0])
      const codigo = s.toUpperCase()
      await q('UPDATE servicios SET codigo_fotos=$2 WHERE id=$1', [s, codigo])
      const recordatorios = []
      for (const [i, rec] of productos.entries()) {
        const sr_id = i ? uuid() : id
        if (i) await q(`INSERT INTO servicio_recordatorios VALUES ($1,$2,$3,'PENDIENTE','PLAN',null,'{}','{}')`, [sr_id,s,rec])
        const foto = url.replace(id, sr_id)
        recordatorios.push({ sr_id, urls: [foto], textos: rec === cristal ? { Dedicatoria: mensaje } : {},
          arte_ia: { version: 'v1', autorizo: true, url: foto } })
      }
      const payload = { recordatorios, autorizacion: { aceptada:true, politica_version:'1.5' },
        entrega: { direccion:'Ubicación de prueba', recibe:'Prueba', telefono:'0000000000' } }
      const consultar = async () => {
        const r = await datosPortal({ codigo }, portal)
        assert.equal(r.status, 200)
        return r.body
      }
      const enviar = async (status = 200) => {
        const r = await recibirImagenesPortal({ codigo, payload }, portal)
        assert.equal(r.status, status, JSON.stringify(r.body))
        return r.body
      }
      return { s, id, url, payload, consultar, enviar, ruta: '/servicio/' + id, entrada: recordatorios[0] }
    }
    const esperarEdiciones = () => Promise.all(pendientes.splice(0))
    const permisos = async id => (await q('SELECT * FROM arte_permisos WHERE servicio_item_id=$1',[id])).rows
    const resumen = async id => (await q('SELECT estado,imagenes_cliente_urls FROM servicio_recordatorios WHERE id=$1',[id])).rows[0]
    const programar = async ruta => api(ruta+'/programar', { estilo:'floral', revision:(await api(ruta)).revision,
      evidencia:'Permiso previo de prueba', permiso_ia:true })

    await t.test('el archivo dedicado del módulo se puede activar y retirar sin reiniciar ni reutilizar otra clave', async () => {
      const { ruta, consultar } = await crearPedido(cojin)
      const local = join(dir,'configuracion-ficticia')
      config.ARTE_OPENAI_API_KEY_FILE = local
      try {
        assert.equal((await api(ruta)).configurado,false)
        assert.ok(!(await consultar()).items[0].arte_ia)
        await writeFile(local,'configuración simulada\n',{ mode:0o600 })
        assert.equal((await api(ruta)).familia_automatica,true)
        assert.equal((await consultar()).items[0].arte_ia,'v1')
        await writeFile(local,'  \n')
        assert.equal((await api(ruta)).configurado,false)
        assert.ok(!(await consultar()).items[0].arte_ia)
      } finally { delete config.ARTE_OPENAI_API_KEY_FILE }
    })

    await t.test('cojín y cristal de una entrega concurrente sólo originan un borrador por foto elegida', async () => {
      const { s, payload, consultar, enviar } = await crearPedido(cojin, cristal)
      const antes = ediciones.length
      const portalAbierto = await consultar()
      assert.deepEqual(portalAbierto.items.map(i => i.arte_ia), ['v1','v1'])
      assert.ok(!JSON.stringify(portalAbierto).includes(config.ARTE_OPENAI_API_KEY))
      const respuestas = await Promise.all([enviar(),enviar()])
      assert.equal(respuestas.filter(r => r.recibido).length,1)
      assert.equal(respuestas.filter(r => r.ya_recibido).length,1)
      await esperarEdiciones()
      assert.equal((await enviar()).ya_recibido,true)
      assert.equal((await consultar()).items.length,0)
      assert.equal(avisos.filter(id => id === s).length,1)
      const [a,b] = payload.recordatorios
      for (const [entrada,tipo,estilo] of [[a,'cojin','dorado'],[b,'cristal','natural']]) {
        const id = entrada.sr_id, ruta = '/servicio/'+id
        assert.deepEqual(await resumen(id), { estado:'EN_PROCESO', imagenes_cliente_urls:entrada.urls })
        const p = await permisos(id)
        assert.equal(p.length,1)
        assert.equal(p[0].autorizado,true)
        assert.equal(p[0].foto,entrada.urls[0])
        const v = await esperar(ruta)
        assert.equal(v.estado,'BORRADOR')
        assert.equal(v.nombre,'Ámbar')
        assert.equal(v.estilo,estilo)
        assert.equal(v.dedicatoria, tipo === 'cristal' ? mensaje.join('\n') : '')
        assert.equal(v.autorizacion,null)
        assert.equal((await api(ruta,null,200,'COORDINADOR')).versiones.length,1)
        assert.deepEqual(await api(ruta+'/imagen/'+v.id,null,200,'ADMIN'),foto)
        await api(ruta+'/imagen/'+v.id,null,403,'TECNICO')
        await api(ruta+'/version/'+v.id,{ accion:'seleccionar' },403,'TECNICO')
        await assert.rejects(listo(id),{ code:'P0261' })
        const auditoria = await q(`SELECT v.creado_por, v.aprobado_por, e.actor, e.accion
          FROM arte_versiones v JOIN arte_eventos e ON e.version_id=v.id WHERE v.id=$1`,[v.id])
        assert.deepEqual(auditoria.rows,[{ creado_por:null, aprobado_por:null, actor:null, accion:'GENERAR_FAMILIA' }])
      }
      assert.deepEqual(ediciones.slice(antes).sort(), [['cojin','dorado'],['cristal','natural']])
      assert.deepEqual(llamadas.slice(antes).sort(), [a.urls[0],b.urls[0]].sort())
      const acceso = await q(`SELECT has_table_privilege('anon','arte_permisos','INSERT') AS alta,
        has_table_privilege('authenticated','arte_permisos','SELECT') AS lectura`)
      assert.deepEqual(acceso.rows,[{ alta:false, lectura:false }])
    })

    await t.test('la política general sigue siendo obligatoria, el permiso de IA sigue siendo opcional', async () => {
      const { id, enviar, payload, entrada, ruta } = await crearPedido(cojin)
      payload.autorizacion.aceptada = false
      assert.equal((await enviar(422)).error,'falta_autorizacion')
      payload.autorizacion.aceptada = true
      const entrega = payload.entrega
      delete payload.entrega
      assert.equal((await enviar(422)).error,'entrega_incompleta')
      assert.deepEqual(await permisos(id),[])
      assert.equal((await resumen(id)).estado,'PENDIENTE')
      payload.entrega = entrega
      delete entrada.arte_ia
      assert.equal((await enviar()).recibido,true)
      await esperarEdiciones()
      assert.deepEqual(await permisos(id),[])
      assert.deepEqual((await api(ruta)).versiones,[])
      await listo(id)
    })

    await t.test('la negativa de una pieza prevalece sobre la programación, la otra pieza conserva su autorización', async () => {
      const { id, ruta, enviar, entrada, payload } = await crearPedido(cojin, cristal)
      await programar(ruta)
      entrada.arte_ia.autorizo = false
      const antes = ediciones.length
      assert.equal((await enviar()).recibido,true)
      await esperarEdiciones()
      const otra = '/servicio/'+payload.recordatorios[1].sr_id
      assert.equal((await esperar(otra)).estado,'BORRADOR')
      assert.deepEqual(ediciones.slice(antes),[['cristal','natural']])
      assert.equal((await permisos(id))[0].autorizado,false)
      const d = await api(ruta)
      assert.deepEqual(d.versiones,[])
      await api(ruta+'/generar',{ ...solicitud, solicitud_id:uuid(), estilo:'dorado',
        revision:d.revision, foto_id:d.fotos[0].id },403)
      await listo(id)
    })

    await t.test('sin retroactividad, foto ambigua, sustitución, declinados ni permiso inválido', async () => {
      for (const caso of ['antiguo','sin fecha','apagado','sin clave','previa','declinado','otra pieza','otra URL','versión','varias','texto','cupo','duplicada','cancelado']) {
        const { id, s, entrada, enviar, payload, consultar } = await crearPedido(cojin)
        const antes = ediciones.length
        if (caso === 'antiguo') await q("UPDATE servicios SET created_at=now()-interval '2 days' WHERE id=$1",[s])
        if (caso === 'sin fecha') delete config.ARTE_IA_FAMILIA_DESDE
        if (caso === 'apagado') config.ARTE_IA_PORTAL = 'false'
        if (caso === 'sin clave') config.ARTE_OPENAI_API_KEY = ''
        if (caso === 'previa') await q('UPDATE servicio_recordatorios SET imagen_cliente_url=$2 WHERE id=$1',[id,entrada.urls[0].replace('foto.','previa.')])
        if (caso === 'declinado') payload.declinados = [id]
        if (caso === 'otra pieza') entrada.arte_ia.url = entrada.urls[0] = entrada.urls[0].replace(id,uuid())
        if (caso === 'otra URL') entrada.arte_ia.url += '.png'
        if (caso === 'versión') entrada.arte_ia.version = 'desconocida'
        if (caso === 'varias') entrada.urls.push(entrada.urls[0].replace('foto.','otra.'))
        if (caso === 'texto') entrada.arte_ia.autorizo = 'true'
        if (caso === 'cupo') config.ARTE_LIMITE_DIARIO = '0'
        if (caso === 'duplicada') payload.recordatorios.push({ ...entrada })
        if (caso === 'cancelado') {
          await programar('/servicio/'+id)
          await api('/servicio/'+id+'/cancelar',{})
        }
        if (['antiguo','sin fecha','apagado','sin clave','previa','cancelado'].includes(caso)) {
          assert.ok(!(await consultar()).items[0].arte_ia,caso)
        }
        assert.equal((await enviar()).recibido,true,caso)
        await esperarEdiciones()
        assert.equal((await resumen(id)).estado, caso === 'declinado' ? 'NA' : 'EN_PROCESO',caso)
        Object.assign(config,{ ARTE_IA_FAMILIA_DESDE:desde, ARTE_IA_PORTAL:'true', ARTE_OPENAI_API_KEY:'simulada', ARTE_LIMITE_DIARIO:'20' })
        assert.equal((await enviar()).ya_recibido,true)
        await esperarEdiciones()
        assert.equal((await q('SELECT id FROM arte_versiones WHERE servicio_item_id=$1',[id])).rowCount,0,caso)
        assert.equal(ediciones.length,antes,caso)
      }
    })

    await t.test('compatibilidad con la programación y un solo cobro aunque haya dos autorizaciones', async () => {
      for (const antiguo of [true,false]) {
        const { entrada, ruta, enviar } = await crearPedido(cojin)
        await programar(ruta)
        if (antiguo) delete entrada.arte_ia
        const antes = ediciones.length
        assert.equal((await enviar()).recibido,true)
        await esperarEdiciones()
        assert.equal((await esperar(ruta)).estilo,'floral')
        assert.equal((await api(ruta)).programa.estado,'PROCESADO')
        assert.deepEqual(ediciones.slice(antes),[['cojin','floral']])
      }
    })

    await t.test('una revocación o cambio de foto durante la descarga impide enviar a IA', async () => {
      const antes = ediciones.length
      for (const caso of ['revocación','reemplazo']) {
        const { s, id, url, ruta, enviar } = await crearPedido(cojin)
        portal.descargar = async () => {
          if (caso === 'revocación') {
            await q("INSERT INTO autorizaciones_datos(accion,servicio_id) VALUES ('REVOCA',$1)",[s])
          } else {
            const otra = url.replace('foto.','otra.')
            await q('UPDATE servicio_recordatorios SET imagen_cliente_url=$2,imagenes_cliente_urls=ARRAY[$2]::text[] WHERE id=$1',[id,otra])
          }
          return foto
        }
        try {
          assert.equal((await enviar()).recibido,true)
          await esperarEdiciones()
          const v = await esperar(ruta)
          assert.equal(v.estado,'ERROR')
          assert.match(v.error, caso === 'revocación' ? /autorización/ : /foto/)
          assert.equal(ediciones.length,antes)
          if (caso === 'revocación') {
            const d = await api(ruta)
            assert.equal(d.permiso_familia,false)
            await api(ruta+'/generar',{ ...solicitud, solicitud_id:uuid(), ultima_version:v.id, estilo:'dorado',
              revision:d.revision, foto_id:d.fotos[0].id },403)
          }
          await listo(id)
        } finally { portal.descargar = deps.descargar }
      }
    })

    await t.test('un fallo de IA después del envío no se reintenta, no borra la entrega ni bloquea la vía manual', async () => {
      const { id, url, enviar, ruta } = await crearPedido(cristal)
      let intentos = 0
      portal.editar = async () => { intentos++; throw new Error('detalle privado de prueba') }
      try {
        assert.equal((await enviar()).recibido,true)
        await esperarEdiciones()
        assert.equal((await enviar()).ya_recibido,true)
        await esperarEdiciones()
        const [v, ...otras] = (await api(ruta)).versiones
        assert.equal(v.estado,'ERROR')
        assert.doesNotMatch(v.error,/privado/)
        assert.equal(otras.length,0)
        assert.equal(intentos,1)
        assert.deepEqual(await resumen(id), { estado:'EN_PROCESO', imagenes_cliente_urls:[url] })
        await listo(id)
      } finally { portal.editar = deps.editar }
    })

    await t.test('la entrega nocturna encola una única vez, revisa permisos y no cobra en horario de recepción', async () => {
      const {ejecutarArte}=await import('../src/noche/arte.js')
      config.STUDIO_NOCHE_UNICA='true'
      await q('UPDATE studio_noche SET desde=now()')
      const {s,enviar,payload}=await crearPedido(cojin,cristal)
      const prev=ediciones.length
      const rr=await Promise.all([enviar(),enviar(),enviar()])
      assert.equal(rr.filter(x=>x.recibido).length,1)
      assert.equal(ediciones.length,prev)
      const {rows}=await q('SELECT * FROM studio_noche_piezas WHERE servicio_id=$1 ORDER BY tipo',[s])
      assert.deepEqual(rows.map(x=>x.tipo),['COJIN','CRISTAL'])
      for(const pieza of rows) {
        const ruta='/servicio/'+pieza.datos.linea
        const accion=ruta+'/version/'+pieza.datos.version
        await api(accion,{accion:'adelantar'},403,'TECNICO')
        await api(accion,{accion:'adelantar'},403,'OPERARIO')
        await api(accion,{accion:'adelantar'})
        const {versiones}=await api(ruta)
        assert.equal(versiones.length,1)
        assert.equal(versiones[0].urgente,true)
        assert.equal(versiones[0].id,pieza.datos.version)
        assert.equal(ediciones.length,prev)
      }
      assert.equal((await q('select count(*) from studio_noche_recepciones where servicio_id=$1',[s])).rows[0].count,'1')
      const hacer=tarea=>ejecutarArte(backend,tarea,{...deps,config,progreso:async()=>{}})
      assert.equal((await hacer(rows[0])).estado,'REVISION')
      assert.equal((await hacer(rows[0])).estado,'REVISION')
      assert.equal(ediciones.length,prev+1)
      await q('UPDATE servicio_recordatorios SET imagen_cliente_url=null WHERE id=$1',[payload.recordatorios[1].sr_id])
      assert.equal((await hacer(rows[1])).estado,'REVISION')
      assert.equal(ediciones.length,prev+1)
      delete config.STUDIO_NOCHE_UNICA
    })

    await t.test('si no se puede registrar el permiso se conserva la entrega y tampoco se ejecuta el programa', async () => {
      const { id, url, ruta, enviar, entrada } = await crearPedido(cojin)
      await programar(ruta)
      entrada.arte_ia.autorizo = false
      const antes = ediciones.length
      await q('REVOKE INSERT ON arte_permisos FROM orbit_backend')
      try {
        assert.equal((await enviar()).recibido,true)
        await esperarEdiciones()
        assert.equal(ediciones.length,antes)
        assert.deepEqual(await permisos(id),[])
        assert.deepEqual(await resumen(id),{ estado:'EN_PROCESO', imagenes_cliente_urls:[url] })
        assert.equal((await api(ruta)).programa.estado,'OMITIDO')
        await listo(id)
      } finally { await q('GRANT INSERT ON arte_permisos TO orbit_backend') }
    })
  })
})
