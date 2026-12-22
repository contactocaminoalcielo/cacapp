import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import express from 'express'
import { PDFDocument, PageSizes, PDFName, decodePDFRawStream } from 'pdf-lib'
import { requireRol } from '../src/auth.js'
import { fuenteAltar, reglasAltar } from '../src/altar-agentes.js'
import { rutasAltares } from '../src/studio-altares.js'

function pedido(nombre, cambios = {}) {
  const fila = {
    id:randomUUID(), version:randomUUID(), servicio:randomUUID(), mascota:randomUUID(),
    estado:'APROBADO', nombre, fecha:'2024-02-29', fecha_completa:false, cantidad:1,
    fotos:['foto.jpg'], informe:[{texto:'Uso interno'}], ...cambios,
  }
  fila.fuente = fuenteAltar(fila, reglasAltar())
  return fila
}

async function pdf(nombre) {
  const doc = await PDFDocument.create()
  doc.addPage(PageSizes.A4).drawText(nombre, {x:100, y:750})
  doc.addPage(PageSizes.A4).drawText('Reverso')
  return Buffer.from(await doc.save())
}

const item = ({id, version}) => ({id, version})
const opciones = p => p.id+'/companeros?version='+p.version

test('Impresión de dos altares aprobados en Producción', async t => {
  const luna = pedido('Luna', {fecha_completa:true, binario:await pdf('Luna')})
  const coco = pedido('Coco', {cantidad:2, binario:await pdf('Coco')})
  const repetida = pedido('Luna', {mascota:luna.mascota, binario:luna.binario})
  // Incluso si la prueba ya tiene PDF, su estado y su fuente deben seguir vigentes.
  const revision = pedido('Toby', {estado:'REVISION', binario:luna.binario})
  const obsoleto = pedido('Sol', {binario:coco.binario})
  obsoleto.fotos = ['nueva.jpg']
  // El orden del resultado SQL puede ser diferente al orden de impresión.
  const filas = [coco, luna, repetida, revision, obsoleto]
  const consultas = []
  const db = {async query(sql, [ids]) {
    consultas.push(sql)
    const filasSolicitadas = filas.filter(f => !ids || ids.includes(f.id))
    return {rows:filasSolicitadas.map(({binario, ...f}) =>
      /a\.pdf AS binario/i.test(sql) ? {...f, binario} : f)}
  }}
  const app = express()
  app.use(express.json())
  rutasAltares(app, (req,res,next) => {req.personal = {rol:req.get('rol')}; next()}, requireRol, db)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const api = (ruta, rol='PRODUCTOR', body) =>
    fetch('http://127.0.0.1:'+server.address().port+'/studio/altares/'+ruta, {
      method:body ? 'POST' : 'GET', headers:{rol,'Content-Type':'application/json'},
      body:JSON.stringify(body),
    })
  const pareja = [item(luna), item(coco)]
  const lote = (items, rol) => api('lote', rol, {items})

  await t.test('exige un rol de producción antes de consultar las piezas', async () => {
    assert.equal((await api(opciones(luna), 'TECNICO')).status, 403)
    assert.equal((await lote(pareja, 'TECNICO')).status, 403)
    assert.equal(consultas.length, 0)
  })

  await t.test('solo ofrece otras mascotas aprobadas y vigentes con datos mínimos', async () => {
    const detalle = await (await api(luna.id)).json()
    assert.equal(detalle.nombre, luna.nombre)
    assert.equal(detalle.mesAnio, 'febrero de 2024')
    assert.equal(detalle.version, luna.version)
    const lista = await api(opciones(luna))
    assert.equal(lista.status, 200)
    assert.match(lista.headers.get('cache-control'), /no-store/)
    assert.deepEqual(await lista.json(), [{...item(coco), nombre:'Coco', mesAnio:'febrero de 2024', cantidad:2}])
    assert.ok(consultas.every(sql => !/a\.pdf AS binario/i.test(sql)))
    for (const origen of [revision, obsoleto, {...luna, version:randomUUID()}]) {
      assert.equal((await api(opciones(origen), 'COORDINADOR')).status, 409)
    }
  })

  await t.test('requiere exactamente dos identificadores y versiones válidos', async () => {
    const previas = consultas.length
    assert.equal((await api(luna.id+'/companeros')).status, 400)
    for (const items of [null, [], [item(luna)], [...pareja, item(repetida)], [item(luna), item(luna)],
      [item(luna), {...item(luna), id:luna.id.toUpperCase()}], [item(luna), null],
      [item(luna), {id:coco.id}], [item(luna), {...item(coco), id:'abc'}]]) {
      assert.equal((await lote(items)).status, 400)
    }
    assert.equal(consultas.length, previas)
  })

  await t.test('revalida las dos aprobaciones, versiones, mascotas y PDF al descargar', async () => {
    for (const otro of [repetida, revision, obsoleto, {...coco, version:randomUUID()}, pedido('Fuera')]) {
      assert.equal((await lote([item(luna), item(otro)])).status, 409)
    }
    assert.equal((await lote([{...item(luna), version:randomUUID()}, item(coco)])).status, 409)
    filas.push(pedido('Sin PDF'))
    assert.equal((await lote([item(luna), item(filas.at(-1))])).status, 409)
  })

  await t.test('descarga frente y reverso en el orden seleccionado sin alterar el PDF individual', async () => {
    const previas = consultas.length
    const respuesta = await lote(pareja)
    assert.equal(consultas.length, previas+1, 'Leer ambas aprobaciones en una misma consulta')
    assert.equal(respuesta.status, 200)
    assert.equal(respuesta.headers.get('content-type'), 'application/pdf')
    assert.match(respuesta.headers.get('cache-control'), /no-store/)
    assert.match(respuesta.headers.get('content-disposition'), /attachment.*\.pdf/)
    const doc = await PDFDocument.load(await respuesta.arrayBuffer())
    assert.equal(doc.getPageCount(), 2)
    const frentes = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject')).entries()
    assert.equal(frentes.length, 2)
    for (const [i, nombre] of ['Luna','Coco'].entries()) {
      const stream = doc.context.lookup(frentes[i][1])
      const contenido = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')
      assert.ok(contenido.includes(Buffer.from(nombre).toString('hex').toUpperCase()))
    }
    const original = await api(luna.id+'/pdf?version='+luna.version, 'ADMIN')
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), luna.binario)
  })
  assert.ok(consultas.every(sql => /^\s*SELECT\b/i.test(sql)), 'La impresión solo debe leer datos')
})
