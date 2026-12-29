// Clúster PostgreSQL local y desechable. La prueba crea su propia base y usa fotos de ejemplo.
// ORBIT_IMPRESOS_TEST_PORT=55791 node --test orbit-backend/pruebas/impresos.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import express from 'express'
import sharp from 'sharp'
import pg from 'pg'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { requireRol } from '../src/auth.js'
import { procesarImpresos, rutasImpresos } from '../src/studio-impresos.js'
import { elaborarImpreso } from '../src/impresos/motor.js'
import { PIN } from '../src/impresos/pin.js'

const port = Number(process.env.ORBIT_IMPRESOS_TEST_PORT)
const leer = ruta => readFileSync(new URL(ruta, import.meta.url))
const storage = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '')
const foto = (s, i, n) => `${storage}/object/public/fotos-clientes/${s}/${i}/foto-${n}.jpg`

async function baseLocal(t) {
  assert.ok(Number.isInteger(port) && port > 1024 && port !== 5432)
  const local = { host: '127.0.0.1', user: 'postgres', port, database: 'postgres' }
  const admin = new pg.Client(local)
  await admin.connect()
  t.after(() => admin.end())
  assert.equal((await admin.query("SELECT to_regclass('public.servicios') AS tabla")).rows[0].tabla, null)
  const database = 'impresos_test_' + randomUUID().replaceAll('-', '')
  await admin.query('CREATE DATABASE ' + database)
  const db = new pg.Client({ ...local, database })
  await db.connect()
  t.after(() => db.end())
  for (const rol of ['anon', 'authenticated', 'orbit_backend']) {
    const existe = await db.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [rol])
    if (!existe.rowCount) await db.query('CREATE ROLE ' + rol)
  }
  await db.query(`
    CREATE FUNCTION public.es_coordinacion() RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE clientes (id_cliente uuid PRIMARY KEY, whatsapp text, telefono text);
    CREATE TABLE mascotas (id_mascota uuid PRIMARY KEY, cliente_id uuid, nombre text, fecha_fallecimiento date);
    CREATE TABLE servicios (id uuid PRIMARY KEY, mascota_id uuid, estado text, fecha_ingreso date, fecha_limite_entrega date);
    CREATE TABLE recordatorios (id uuid PRIMARY KEY, nombre text, nombre_cliente text, requiere_imagen boolean, solo_nombre boolean, max_fotos int);
    CREATE TABLE servicio_recordatorios (id uuid PRIMARY KEY, servicio_id uuid, recordatorio_id uuid, estado text,
      origen text, cantidad int, imagen_cliente_url text, imagenes_cliente_urls text[]);
    CREATE TABLE oferta_respuestas (oferta_id uuid, servicio_id uuid, servicio_recordatorio_id uuid);
    CREATE TABLE produccion_imagen_log (servicio_recordatorio_id uuid, servicio_id uuid, cambiado_por uuid, url_nueva text);
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO orbit_backend;
  `)
  for (const archivo of ['256_orbit_studio.sql', '258_studio_altares.sql', '267_studio_impresos.sql', '267_studio_impresos.sql']) {
    await db.query(leer('../../migrations/' + archivo).toString())
  }
  for (const rol of ['anon', 'authenticated']) {
    await db.query('SET ROLE ' + rol)
    await assert.rejects(db.query('SELECT * FROM studio_impresos'), { code: '42501' })
    await db.query('RESET ROLE')
  }
  async function conectarMotor() {
    const cliente = new pg.Client({ ...local, database })
    await cliente.connect()
    t.after(() => cliente.end())
    await cliente.query('SET ROLE orbit_backend')
    return cliente
  }
  return { db, motor: await conectarMotor(), segundo: await conectarMotor() }
}

async function abrirApi(t, db, deps) {
  const app = express(), persona = randomUUID()
  app.use(express.json())
  rutasImpresos(app, (req, _res, next) => {
    req.personal = { id: persona, rol: req.get('rol') }
    next()
  }, requireRol, db, deps)
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port + '/studio/impresos'
  return (path = '', rol = 'ADMIN', body) => fetch(base + path, {
    method: body ? 'POST' : 'GET', headers: { rol, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function comprobarPdf(res, paginas, a3 = false) {
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.equal(res.headers.get('content-type'), 'application/pdf')
  const pdf = await PDFDocument.load(await res.arrayBuffer())
  assert.equal(pdf.getPageCount(), paginas)
  assert.equal(pdf.catalog.getOrCreateViewerPreferences().getPrintScaling(), PrintScaling.None)
  for (const p of pdf.getPages()) {
    const [a, b] = [p.getWidth(), p.getHeight()].map(pt => pt * 25.4 / 72)
    assert.ok(Math.abs(a - 297) < 1 && Math.abs(b - (a3 ? 420 : 430)) < 1, `Pliego de ${a} × ${b} mm`)
  }
}

test('Studio genera postales y afiches privados desde las fotos del pedido y valida cada versión', {
  skip: !port, timeout: 240000,
}, async t => {
  const { db, motor, segundo } = await baseLocal(t)
  const api = await abrirApi(t, motor)
  const postal = randomUUID(), afiche = randomUUID()
  await db.query(`INSERT INTO recordatorios VALUES
    ($1,'Postales personalizadas',NULL,true,false,2), ($2,'Recuerdo','Afiche de Mono',true,false,6)`, [postal, afiche])

  async function pedido(nombre, tipo, oferta = null) {
    const [cliente, mascota, servicio, id] = Array.from({ length: 4 }, () => randomUUID())
    await db.query("INSERT INTO clientes VALUES($1,'+57 300 000 0001',NULL)", [cliente])
    await db.query("INSERT INTO mascotas VALUES($1,$2,$3,'2026-11-02')", [mascota, cliente, nombre])
    await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-11-03',NULL)", [servicio, mascota])
    await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO',$4,1,NULL,NULL)",
      [id, servicio, tipo, oferta ? 'ADICIONAL' : 'PLAN'])
    if (oferta) await db.query('INSERT INTO oferta_respuestas VALUES($1,$2,$3)', [oferta, servicio, id])
    const urls = Array.from({ length: tipo === postal ? 2 : 6 }, (_, i) => foto(servicio, oferta ? 'oferta-' + oferta : id, i))
    return {
      id, urls,
      recibir: (fotos = urls) => db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1, imagenes_cliente_urls=$2 WHERE id=$3',
        [fotos[0], fotos, id]),
    }
  }

  const muestra = leer('../memorial/public/img/pet.jpg')
  const descargar = t.mock.fn(async () => muestra)
  const procesar = (cliente = motor) => procesarImpresos(cliente, (r, reglas) => elaborarImpreso(r, reglas, {
    descargar, detectar: async () => null,
  }))
  const detalle = async id => {
    const respuesta = await api('/' + id)
    assert.equal(respuesta.status, 200)
    return respuesta.json()
  }
  const generar = ({ id, version }, ajustes, rol = 'ADMIN') => api('/' + id + '/generar', rol, { version, ajustes })
  const aprobar = ({ id, version }, rol = 'COORDINADOR') => api('/' + id + '/aprobar', rol, { version })
  const prueba = ({ id, version }, rol = 'ADMIN') => api('/' + id + '/prueba?version=' + version, rol)
  const pdf = ({ id, version }, rol = 'PRODUCTOR') => api('/' + id + '/pdf?version=' + version, rol)
  const lote = (items, rol = 'PRODUCTOR') => api('/lote', rol, { items: items.map(({ id, version }) => ({ id, version })) })

  // Una carga parcial nunca debe reservar una versión, ni siquiera al pedirla manualmente.
  const luna = await pedido('Luna', postal)
  await db.query('UPDATE servicio_recordatorios SET cantidad=2 WHERE id=$1',[luna.id])
  assert.equal((await detalle(luna.id)).cantidad,1,'Las dos postales del plan forman una sola pareja')
  assert.equal((await detalle(luna.id)).estado, 'SIN_FOTO')
  assert.equal((await api('', 'PRODUCTOR')).status, 200)
  assert.equal((await api('', 'TECNICO')).status, 403)
  assert.equal((await api('/' + luna.id, 'TECNICO')).status, 403)
  await luna.recibir(luna.urls.slice(0, 1))
  assert.equal((await detalle(luna.id)).estado, 'SIN_FOTO')
  assert.equal((await generar(luna)).status, 409)
  assert.equal(await procesar(), 0)
  assert.equal(descargar.mock.callCount(), 0)

  await db.query("INSERT INTO studio_config(clave, valor) VALUES('agentes',$1)", [{ general: { autopiloto: false } }])
  await luna.recibir()
  assert.equal(await procesar(), 0)
  assert.equal((await detalle(luna.id)).estado, 'PAUSADO')
  assert.equal((await generar(luna)).status, 202)
  const cola = await detalle(luna.id)
  assert.equal(cola.estado, 'EN_COLA')
  assert.equal((await generar(cola)).status, 409)

  assert.equal((await Promise.all([procesar(), procesar(segundo)])).reduce((a, b) => a + b), 1)
  const primera = await detalle(luna.id)
  assert.equal(primera.estado, 'REVISION')
  assert.equal(primera.informe.length, 6)
  assert.equal((await pdf(primera)).status, 409)
  assert.equal((await prueba(primera, 'PRODUCTOR')).status, 200)
  assert.equal((await prueba(primera, 'TECNICO')).status, 403)
  assert.equal((await aprobar(primera, 'OPERARIO')).status, 403)
  const vista = await prueba(primera)
  assert.equal(vista.headers.get('content-type'), 'image/jpeg')
  assert.equal(vista.headers.get('cache-control'), 'private, no-store')
  assert.equal(Buffer.from(await vista.arrayBuffer()).readUInt16BE(), 0xffd8)

  const manual = { modo: 'manual', x: 50, y: 50, zoom: 1.3, auto: true, brillo: 0, nitidez: 0, color: 0 }
  const ajustes = { fondo: 'marmol', fotos: [
    { ...manual, indice: 1 }, { ...manual, indice: 0, auto: false, color: 5, nitidez: 30 },
  ] }
  for (const invalido of [
    { fotos: [manual] },
    { fotos: [manual, { ...manual, zoom: -1 }] },
    { fotos: [manual, { ...manual, nitidez: 101 }] },
    { fotos: [manual, { ...manual, color: -101 }] },
    { fotos: [{ ...manual, indice: 2 }, manual] },
    { ...ajustes, fondo: 'inexistente' },
  ]) assert.equal((await generar(primera, invalido)).status, 400)
  assert.equal((await generar(primera, ajustes, 'OPERARIO')).status, 403)
  assert.equal((await generar(primera, ajustes, 'COORDINADOR')).status, 202)
  assert.equal((await aprobar(primera)).status, 409)
  assert.equal((await prueba(primera)).status, 409)
  assert.equal(await procesar(), 1)
  const uno = await detalle(luna.id)
  assert.notEqual(uno.version, primera.version)
  assert.deepEqual(uno.ajustes, ajustes)
  assert.deepEqual(uno.encuadres.map(e => e.indice), [1, 0])
  assert.equal(uno.encuadres[0].zoom, manual.zoom)
  assert.equal(uno.encuadres[1].color, 105)
  assert.equal(uno.encuadres[1].nitidez, 30)
  assert.equal((await aprobar(uno)).status, 200)
  assert.equal((await aprobar(uno)).status, 409)
  assert.equal((await api('/' + uno.id + '/pdf')).status, 409)
  assert.equal((await pdf(uno, 'TECNICO')).status, 403)
  await comprobarPdf(await pdf(uno), 2, true)
  assert.equal(await procesar(), 0)

  // Una segunda postal de una oferta debe entrar en automático sin tocar la primera.
  await db.query("UPDATE studio_config SET valor='{}' WHERE clave='agentes'")
  const bruno = await pedido('Bruno', postal, randomUUID())
  await bruno.recibir()
  assert.equal(await procesar(), 1)
  const dos = await detalle(bruno.id)
  assert.equal(dos.estado, 'REVISION')
  assert.equal((await lote([uno, dos])).status, 409)
  assert.equal((await aprobar(dos)).status, 200)
  assert.equal((await pdf({ id: uno.id, version: dos.version })).status, 409)
  assert.equal((await lote([uno, dos], 'OPERARIO')).status, 403)
  assert.equal((await lote([uno])).status, 400)
  assert.equal((await lote([uno, { ...uno, id: uno.id.toUpperCase() }])).status, 400)
  assert.equal((await lote(Array.from({ length: 5 }, () => ({ id: randomUUID(), version: randomUUID() })))).status, 400)
  assert.equal((await lote([uno, { ...dos, version: randomUUID() }])).status, 409)
  await comprobarPdf(await lote([dos, uno]), 2, true)
  assert.equal((await db.query('SELECT estado FROM servicio_recordatorios WHERE id=$1', [uno.id])).rows[0].estado, 'EN_PROCESO')

  const mono = await pedido('Mono', afiche)
  await mono.recibir(mono.urls.slice(0, 5))
  assert.equal((await detalle(mono.id)).estado, 'SIN_FOTO')
  assert.equal(await procesar(), 0)
  await mono.recibir()
  assert.equal(await procesar(), 1)
  const poster = await detalle(mono.id)
  assert.equal(poster.estado, 'REVISION')
  assert.deepEqual(poster.encuadres.map(e => e.indice), [0, 1, 2, 3, 4, 5])
  assert.equal((await aprobar(poster)).status, 200)
  await comprobarPdf(await pdf(poster), 1)
  assert.ok([400, 409].includes((await lote([uno, poster])).status))
  assert.equal((await api('/postales/hoja','ADMIN',{prueba:true,items:[
    {id:poster.id,version:poster.version,cantidad:1},
  ]})).status,409)

  // El orden de las fotos es parte del diseño. No heredar ajustes ni aprobar
  // entregables de la versión anterior cuando cambia una posición.
  await luna.recibir([...luna.urls].reverse())
  const reordenada = await detalle(luna.id)
  assert.equal(reordenada.estado, 'PENDIENTE')
  assert.equal(reordenada.ajustes, null)
  assert.equal((await pdf(uno)).status, 409)
  assert.equal((await lote([uno, dos])).status, 409)
  assert.equal(await procesar(), 1)
  assert.equal((await detalle(luna.id)).estado, 'REVISION')

  // La foto de otra familia no se descarga ni llega al generador.
  descargar.mock.resetCalls()
  await luna.recibir([bruno.urls[0], luna.urls[1]])
  assert.equal(await procesar(), 1)
  assert.equal((await detalle(luna.id)).estado, 'BLOQUEADO')
  assert.ok(!descargar.mock.calls.some(c => c.arguments[0] === bruno.urls[0]))
  assert.equal(await procesar(), 0)
  await mono.recibir(mono.urls.map((url, i) => i === 4 ? url.replace('foto-4.jpg', 'reemplazo.jpg') : url))
  assert.equal((await detalle(mono.id)).estado, 'PENDIENTE')
  assert.equal((await pdf(poster)).status, 409)
  await db.query("UPDATE servicios SET estado='CANCELADO'")
  assert.equal((await api('/' + luna.id)).status, 404)
  assert.deepEqual(await (await api()).json(), [])
})

test('La hoja de cuatro mascotas separa la revisión de la impresión y respeta cada pedido vigente', {
  skip: !port, timeout: 90000,
}, async t => {
  const {db,motor}=await baseLocal(t)
  const api=await abrirApi(t,motor)
  const tipo=randomUUID()
  await db.query("INSERT INTO recordatorios VALUES($1,'Postales',NULL,true,false,2)",[tipo])
  const ids=[]
  const mascotas=Array.from({length:4},()=>randomUUID())
  // Dos mascotas comparten el nombre y un servicio tiene dos pedidos de la misma mascota.
  for (const [i,mascota] of mascotas.entries()) {
    const servicio=randomUUID()
    await db.query('INSERT INTO mascotas VALUES($1,NULL,$2,NULL)',[mascota,['Nina','Nina','Sol','Pipo'][i]])
    await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-12-01',NULL)",[servicio,mascota])
    for (let j=0;j<(i===3?2:1);j++) {
      const id=randomUUID(), urls=[foto(servicio,id,0),foto(servicio,id,1)]
      ids.push(id)
      await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO','PLAN',$4,$5,$6)",
        [id,servicio,tipo,i===0?6:2,urls[0],urls])
    }
  }
  const ejemplo=await PDFDocument.create()
  for (const texto of ['Frente','Reverso']) ejemplo.addPage([842.25,1190.25]).drawText(texto,{x:20,y:1100})
  const binario=Buffer.from(await ejemplo.save())
  const crear=async()=>({estado:'REVISION',pdf:binario,prueba:Buffer.from('prueba')})
  for (const id of ids) assert.equal(await procesarImpresos(motor,crear),1,id)
  const disponibles=async rol=>(await api('/postales/disponibles',rol)).json()
  assert.equal((await api('/postales/disponibles','TECNICO')).status,403)
  assert.equal((await api('/postales/disponibles','OPERARIO')).status,403)
  const lista=await disponibles('ADMIN')
  assert.equal(lista.length,5)
  assert.deepEqual(await disponibles('PRODUCTOR'),lista)
  const normales=await (await api()).json()
  const items=ids.map((id,i)=>{
    const p=lista.find(item=>item.id===id)
    assert.deepEqual(Object.keys(p).sort(),['cantidad','estado','fondo','id','mascota','nombre','pieza','version'])
    assert.equal(p.mascota,mascotas[Math.min(i,3)])
    assert.equal(p.mascota,normales.find(item=>item.id===id).mascota)
    assert.equal(p.cantidad,i===0?3:1)
    return {id,version:p.version,cantidad:1}
  })
  const [a,b,c,d,repetida]=items
  const hoja=(items,prueba,rol='ADMIN')=>api('/postales/hoja',rol,{items,prueba})
  const aprobar=({id,version})=>api('/'+id+'/aprobar','COORDINADOR',{version})
  const cuatro=[d,b,c,a]
  assert.equal((await hoja(cuatro,true,'OPERARIO')).status,403)
  assert.equal((await hoja(cuatro,false,'TECNICO')).status,403)
  assert.equal((await hoja(cuatro,false)).status,409)
  for (const mal of [[],items,[a,a],[d,repetida],[{...a,cantidad:3},b,c],[{...b,cantidad:2}],
    [{...b,cantidad:1.5}],[{...a,cantidad:0}],[{...a,cantidad:'1'}],[{...a,url:'externa'}]])
    assert.equal((await hoja(mal,true)).status,400)
  assert.equal((await hoja([a],undefined)).status,400)
  assert.equal((await hoja([a],'false')).status,400)
  assert.equal((await hoja([{...a,version:randomUUID()}],true)).status,409)
  assert.equal((await aprobar(a)).status,200)
  assert.deepEqual((await disponibles('PRODUCTOR')).filter(p=>p.estado==='APROBADO').map(p=>p.id),[a.id])
  assert.equal((await hoja(cuatro,false,'PRODUCTOR')).status,409)
  const prueba=await hoja(cuatro,true,'COORDINADOR')
  assert.match(prueba.headers.get('content-disposition'),/postales-prueba\.pdf/)
  await comprobarPdf(prueba,2,true)
  assert.equal((await disponibles('COORDINADOR')).filter(p=>p.estado==='REVISION').length,4)
  for (const i of [b,c,d]) assert.equal((await aprobar(i)).status,200)
  await comprobarPdf(await hoja(cuatro,false,'PRODUCTOR'),2,true)
  await comprobarPdf(await hoja([{...a,cantidad:3},c],false,'PRODUCTOR'),2,true)
  await comprobarPdf(await hoja([a],false),2,true)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM servicio_recordatorios WHERE estado='EN_PROCESO'")).rows[0].n,5)
  await db.query('UPDATE servicio_recordatorios SET cantidad=2 WHERE id=$1',[a.id])
  assert.equal((await hoja(cuatro,true)).status,409)
  assert.equal((await hoja(cuatro,false)).status,409)
  assert.ok(!(await disponibles('ADMIN')).some(p=>p.id===a.id))
})

test('El lote de pines Esperanza conserva la foto elegida, la aprobación, el orden y las copias de cada pedido', {
  skip: !port, timeout: 180000,
}, async t => {
  const {db,motor}=await baseLocal(t)
  const [pin,adicional,postal,otro,oferta]=Array.from({length:5},()=>randomUUID())
  await db.query("INSERT INTO recordatorios VALUES ($1,'Pin esperanza',NULL,true,false,1),"+
    "($2,'Recuerdo','PINES DE LA ESPERANZA',true,false,1),($3,'Postales',NULL,true,false,2),"+
    "($4,'Pin de otro diseño',NULL,true,false,1)",[pin,adicional,postal,otro])
  async function pedido(nombre,tipo,venta=null) {
    const mascota=randomUUID(), servicio=randomUUID(), id=randomUUID()
    const url=foto(servicio,venta ? 'oferta-'+venta : id,0)
    await db.query('INSERT INTO mascotas VALUES($1,NULL,$2,NULL)',[mascota,nombre])
    await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-12-01',$3)",
      [servicio,mascota,venta ? '2026-12-04' : '2026-12-03'])
    await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'EN_PROCESO',$4,20,NULL,NULL)",
      [id,servicio,tipo,venta ? 'ADICIONAL' : 'PLAN'])
    if (venta) await db.query('INSERT INTO oferta_respuestas VALUES($1,$2,$3)',[venta,servicio,id])
    return {id,mascota,servicio,url,recibir:(urls=[url])=>db.query(
      'UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=$2 WHERE id=$3',[urls[0],urls,id])}
  }
  const a=await pedido('Lulú',pin), b=await pedido('Sol',adicional,oferta)
  const omitido=await pedido('Nube',otro)
  await omitido.recibir()
  const tarjeta=randomUUID(), alternativa=foto(a.servicio,tarjeta,0)
  await db.query("INSERT INTO servicio_recordatorios VALUES($1,$2,$3,'LISTO','PLAN',2,$4,$5)",
    [tarjeta,a.servicio,postal,alternativa,[alternativa,foto(a.servicio,tarjeta,1)]])
  const color=background=>sharp({create:{width:900,height:900,channels:3,background}}).jpeg().toBuffer()
  const [roja,azul]=await Promise.all([color('#D04B38'),color('#275AC8')])
  const descargar=t.mock.fn(async url=>url===a.url ? roja : azul)
  // Aunque falte parte de la cara, el pin no debe buscar alternativas en las postales.
  const detectar=async()=>({x0:0,y0:0,x1:1,y1:1,detalle:180,cabeza:{
    x:.09,y:.33,fin:.56,tocaBorde:true,rasgos:[[.01,.33],[.17,.33],[.09,.46]]}})
  const consultarPin=t.mock.fn(async({formato})=>JSON.stringify({nombre:'bien',encuadre:'bien',
    ...(formato.properties.posicion ? {posicion:'abajo'} : {elegida:0})}))
  const procesar=()=>procesarImpresos(motor,(r,reglas)=>elaborarImpreso(r,reglas,{descargar,detectar,consultarPin}))
  const api=await abrirApi(t,motor,{descargar})
  const ver=async ({id})=>(await api('/'+id)).json()
  const aprobar=({id,version},rol='ADMIN')=>api('/'+id+'/aprobar',rol,{version})
  const hoja=(items,rol='PRODUCTOR')=>api('/pines/hoja',rol,{items})
  const item=({id,version},copias=1)=>({id,version,copias})
  assert.deepEqual((await (await api()).json()).map(p=>[p.id,p.pieza,p.estado]),
    [[a.id,'pin','SIN_FOTO'],[b.id,'pin','SIN_FOTO']])
  assert.equal(await procesar(),0)
  await a.recibir([a.url,a.url])
  assert.equal(await procesar(),1)
  const primera=await ver(a)
  assert.equal(primera.estado,'REVISION')
  assert.equal(primera.recibidas,1)
  assert.equal(primera.nombre,'Lulú')
  const revision=primera.informe.find(a=>a.clave==='revisor').vision
  assert.ok(revision.consultas>=1 && revision.consultas<=2)
  assert.equal(await procesar(),0)
  assert.equal(consultarPin.mock.callCount(),revision.consultas)
  assert.equal(primera.encuadres[0].sustitucion,undefined)
  assert.deepEqual(descargar.mock.calls.map(c=>c.arguments[0]),[a.url])
  assert.equal((await hoja([item(primera)])).status,409)
  assert.equal((await aprobar(primera,'OPERARIO')).status,403)
  const ajuste={modo:'manual',x:50,y:50,zoom:1,auto:false,brillo:0,color:0,nitidez:0,posicion:'arriba'}
  const editar=f=>api('/'+a.id+'/generar','COORDINADOR',{version:primera.version,ajustes:{fotos:[f]}})
  for (const cambio of [{posicion:'centro'},{indice:1},{url:alternativa}])
    assert.equal((await editar({...ajuste,...cambio})).status,400)
  assert.equal((await editar(ajuste)).status,202)
  assert.equal(await procesar(),1)
  const uno=await ver(a)
  assert.equal(uno.encuadres[0].posicion,'arriba')
  assert.equal((await aprobar(primera)).status,409)
  assert.equal((await aprobar(uno)).status,200)
  await b.recibir()
  assert.equal(await procesar(),1)
  const dos=await ver(b)
  assert.equal(descargar.mock.calls.at(-1).arguments[0],b.url)
  const seleccion=[item(dos,8),item(uno,2)]
  assert.equal((await hoja(seleccion,'ADMIN')).status,409)
  assert.equal((await aprobar(dos,'COORDINADOR')).status,200)
  for (const rol of ['OPERARIO','COMERCIAL','TECNICO']) assert.equal((await hoja(seleccion,rol)).status,403)
  for (const invalido of [[],[item(uno),item(uno)],[item(uno,21)],[item(uno,0)],[item(dos,1.5)],
    [item(uno,20),item(dos,20),{id:randomUUID(),version:randomUUID(),copias:1}]])
    assert.equal((await hoja(invalido)).status,400)
  assert.equal((await api('/pines/hoja','ADMIN',{items:seleccion,prueba:true})).status,400)
  assert.deepEqual(await (await api('/postales/disponibles')).json(),[])
  await db.query("UPDATE servicio_recordatorios SET estado='EN_PROCESO' WHERE id=$1",[tarjeta])
  assert.equal(await procesar(),1)
  const par=await ver({id:tarjeta})
  assert.equal((await aprobar(par)).status,200)
  assert.equal((await hoja([item(uno),item(par)])).status,409)
  const respuesta=await hoja(seleccion)
  assert.equal(respuesta.status,200)
  assert.equal(respuesta.headers.get('cache-control'),'private, no-store')
  assert.equal(respuesta.headers.get('content-type'),'application/pdf')
  const bytes=Buffer.from(await respuesta.arrayBuffer())
  const pdf=await PDFDocument.load(bytes)
  assert.equal(pdf.getPageCount(),2)
  assert.equal(pdf.catalog.getOrCreateViewerPreferences().getPrintScaling(),PrintScaling.None)
  assert.deepEqual([pdf.getPage(0).getWidth(),pdf.getPage(0).getHeight()].map(pt=>Math.round(pt*25.4/72)),[210,297])
  // Orden inverso al de la cola. Ocho azules y un rojo, luego el rojo restante.
  for (const [pagina,esperado] of [[1,'AAAAAAAAR'],[2,'R--------']]) {
    const png=execFileSync(process.env.STUDIO_PDFTOPPM || 'pdftoppm',
      ['-f',String(pagina),'-singlefile','-scale-to','1188','-png','-'],{input:bytes,windowsHide:true,timeout:30000})
    const {data,info}=await sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true})
    const colores=Array.from({length:9},(_,i)=>{
      const p=PIN.hoja.puesto(i)
      const x=Math.round((p.x+p.ancho/2)*info.width/PIN.hoja.ancho)
      const y=Math.round((p.y+p.alto/2)*info.height/PIN.hoja.alto)
      const k=3*(y*info.width+x)
      return data[k]-data[k+2]>50 ? 'R' : data[k+2]-data[k]>50 ? 'A' : '-'
    })
    assert.equal(colores.join(''),esperado)
  }
  assert.equal((await PDFDocument.load(await (await hoja([item(uno,20),item(dos,20)])).arrayBuffer())).getPageCount(),5)
  // Al cambiar el nombre también se invalida la postal de esta mascota.
  // Terminarla antes para que el UUID aleatorio no decida qué pieza va primero.
  await db.query("UPDATE servicio_recordatorios SET estado='LISTO' WHERE id=$1",[tarjeta])
  await db.query("UPDATE mascotas SET nombre='Luna' WHERE id_mascota=$1",[a.mascota])
  assert.equal((await hoja(seleccion)).status,409)
  assert.equal((await ver(a)).estado,'PENDIENTE')
  await a.recibir([foto(a.servicio,a.id,1)])
  assert.equal((await ver(a)).ajustes,null)
  assert.equal(await procesar(),1)
  assert.equal((await ver(a)).nombre,'Luna')
  descargar.mock.resetCalls()
  for (const urls of [[a.url,foto(a.servicio,a.id,1)],[b.url]]) {
    await a.recibir(urls)
    assert.equal(await procesar(),1)
    assert.equal((await ver(a)).estado,'BLOQUEADO')
  }
  assert.equal(descargar.mock.callCount(),0)
  await db.query("UPDATE servicio_recordatorios SET estado='NA' WHERE id=$1",[b.id])
  assert.equal((await hoja([item(dos)])).status,409)
})

test('Un corte puede resolverse con una carga posterior de la mascota. El editor conserva el origen y permite restaurarlo', {
  skip: !port, timeout: 180000,
}, async t => {
  const {db,motor}=await baseLocal(t)
  const [mascota,servicio,id,otro,postal,afiche]=Array.from({length:6},()=>randomUUID())
  await db.query("INSERT INTO mascotas VALUES($1,NULL,'Michi',NULL)",[mascota])
  await db.query("INSERT INTO servicios VALUES($1,$2,'EN_PRODUCCION','2026-12-01',NULL)",[servicio,mascota])
  await db.query("INSERT INTO recordatorios VALUES($1,'Postales',NULL,true,false,2),($2,'Afiche',NULL,true,false,6)",[postal,afiche])
  const urls=[foto(servicio,id,0),foto(servicio,id,1)]
  const alternativa=foto(servicio,otro,4)
  await db.query(`INSERT INTO servicio_recordatorios VALUES
    ($1,$2,$3,'EN_PROCESO','PLAN',1,$4,$5),($6,$2,$7,'LISTO','PLAN',1,NULL,NULL)`,
    [id,servicio,postal,urls[0],urls,otro,afiche])
  const imagen=background=>sharp({create:{width:1200,height:900,channels:3,background}}).jpeg().toBuffer()
  const originales=await Promise.all(['#996644','#448888','#555588'].map(imagen))
  const descargar=t.mock.fn(async url=>originales[[...urls,alternativa].indexOf(url)])
  const detectar=async bytes=>({x0:0,y0:0,x1:1,y1:1,detalle:180,cabeza:bytes===originales[0]
    ? {x:.09,y:.33,fin:.56,tocaBorde:true,rasgos:[[.01,.33],[.17,.33],[.09,.46]]}
    : {x:.5,y:.33,fin:.56,tocaBorde:false,rasgos:[[.42,.33],[.58,.33],[.5,.46]]}})
  const api=await abrirApi(t,motor,{descargar})
  const procesar=()=>procesarImpresos(motor,(r,reglas)=>elaborarImpreso(r,reglas,{descargar,detectar}))
  const ver=async()=> (await api('/'+id)).json()
  const editar=(p,fotos)=>api('/'+id+'/generar','ADMIN',{version:p.version,ajustes:{fotos}})
  const cargar=url=>db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=$2 WHERE id=$3',
    [url,url?[url]:[],otro])
  assert.equal(await procesar(),1)
  const pendiente=await ver()
  assert.equal(pendiente.estado,'REVISION')
  assert.match(pendiente.encuadres.find(e=>e.indice===0).avisos.join(' '),/otra toma/)
  assert.equal(await procesar(),0)
  await cargar(alternativa)
  assert.equal((await ver()).estado,'PENDIENTE')
  assert.equal(await procesar(),1)
  const prueba=await ver()
  assert.equal(prueba.estado,'REVISION')
  const nueva=prueba.encuadres.find(e=>e.indice===0).sustitucion
  assert.equal(nueva.pieza,'afiche')
  assert.equal(nueva.indice,0)
  assert.doesNotMatch(JSON.stringify(prueba),/huella"[ ]*:|\/object\/public|pendientes"/)
  const ruta='/'+id+'/foto?version='+prueba.version+'&indice='
  assert.equal((await api(ruta+'0','OPERARIO')).status,403)
  assert.equal((await api(ruta+'1')).status,409)
  assert.equal((await api(ruta+'-1')).status,400)
  const retrato=await api(ruta+'0')
  assert.equal(retrato.headers.get('content-type'),'image/jpeg')
  assert.equal(retrato.headers.get('cache-control'),'private, no-store')
  assert.equal(descargar.mock.calls.at(-1).arguments[0],alternativa)
  const fotos=[1,0].map(indice=>({indice,modo:'manual',x:50,y:50,zoom:1,auto:true,nitidez:0,brillo:0,color:0}))
  assert.equal((await editar(prueba,[fotos[1],{...fotos[1],original:true}])).status,400)
  assert.equal((await editar(prueba,fotos)).status,202)
  assert.equal((await api(ruta+'0')).status,409)
  assert.equal(await procesar(),1)
  const editada=await ver()
  assert.deepEqual(editada.encuadres[1].sustitucion,nueva)
  assert.equal(descargar.mock.calls.at(-1).arguments[0],alternativa)
  assert.equal((await editar(editada,[fotos[0],{...fotos[1],original:true}])).status,202)
  assert.equal(await procesar(),1)
  assert.equal((await ver()).encuadres[1].sustitucion,undefined)
  assert.equal(descargar.mock.calls.at(-1).arguments[0],urls[0])
  // Una nueva carga del pedido restablece el modo automático.
  await db.query('UPDATE servicio_recordatorios SET imagen_cliente_url=$1,imagenes_cliente_urls=$2 WHERE id=$3',
    [urls[1],[...urls].reverse(),id])
  assert.equal(await procesar(),1)
  const ultima=await ver()
  assert.ok(ultima.encuadres.some(e=>e.sustitucion))
  await cargar(null)
  assert.equal((await api('/'+id+'/aprobar','ADMIN',{version:ultima.version})).status,409)
  assert.equal((await ver()).estado,'PENDIENTE')
  assert.equal(await procesar(),1)
  assert.equal((await ver()).encuadres.some(e=>e.sustitucion),false)
})
