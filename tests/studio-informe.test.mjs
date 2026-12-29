import test from 'node:test'
import assert from 'node:assert/strict'
import { demoraCierre, duracionInforme, prepararInforme } from '../src/pages/studio/informeNocturno.mjs'
import { esPin } from '../orbit-backend/src/impresos/tipo-pin.js'

const fechas = {desde:'2026-12-23T03:00:00Z', hasta:'2026-12-23T11:00:00Z'}
function pieza(clave, revision=0, aprobados=0, errores=0, bloqueados=0) {
  return {clave, revision, aprobados, errores, bloqueados, generados:revision+aprobados}
}
const leer = (...piezas) => prepararInforme({...fechas,piezas})

test('Clara distingue los productos, los diseños y las incidencias al cierre',()=>{
  const informe = leer(pieza('memopet',2,3),pieza('altar',1),pieza('photobook',0,0,1))
  assert.match(informe.texto,/un altar de vida y 5 Memopets/)
  assert.match(informe.texto,/3 para revisión/)
  assert.match(informe.texto,/no pudimos completar un photobook/)
  assert.equal(informe.piezas.length,6)
  assert.equal(informe.piezas[3].datos,null)
  assert.equal(informe.piezas[4].datos,null)
  assert.equal(informe.piezas[5].datos,null)
  assert.equal(informe.totales.promedioMs,null)
  assert.equal(informe.totales.copias,null)
  assert.equal(informe.detalle,null)
  assert.match(informe.resumen,/No hay tiempos/)
})

test('La falta de información no equivale a un turno sin actividad',()=>{
  assert.equal(leer(),null)
  assert.equal(leer({...pieza('altar'),generados:4}),null)
  const parcial = leer(pieza('memopet',0,0,0,1))
  assert.match(parcial.texto,/parte del turno/)
  assert.match(parcial.texto,/bloqueado un Memopet/)
  assert.equal(parcial.piezas[0].datos,null)
  const vacio = leer(pieza('memopet'),pieza('altar'),pieza('photobook'))
  assert.match(vacio.texto,/No registramos actividad/)
  assert.equal(prepararInforme({desde:fechas.hasta,hasta:fechas.desde,piezas:vacio.piezas}),null)
})

test('La narración cuenta pedidos únicos, ejemplares físicos y tiempos ponderados por mediciones reales',()=>{
  const informe = leer(
    {...pieza('altar',0,1), copias:2, medidos:1, tiempoMs:8000, conAvisos:0, recuperados:1},
    {...pieza('memopet',2,1), copias:3, medidos:3, tiempoMs:4000, conAvisos:2, recuperados:0},
    pieza('photobook'),
    {...pieza('postales',0,2), copias:6, medidos:0, tiempoMs:0, conAvisos:0, recuperados:0},
    {...pieza('afiche',0,1), copias:1, medidos:2, tiempoMs:500, conAvisos:0, recuperados:0},
    pieza('pin'),
  )
  assert.equal(informe.totales.promedioMs,3000)
  assert.equal(informe.piezas[4].datos.promedioMs,null)
  assert.equal(informe.totales.copias,12)
  assert.match(informe.resumen,/Generamos 7 recordatorios, con 12 ejemplares/)
  assert.match(informe.resumen,/3 s por pedido en promedio/)
  assert.match(informe.texto,/un altar de vida, 3 Memopets, 2 pedidos de postales y un afiche/)
  assert.match(informe.texto,/6 postales para imprimir/)
  assert.match(informe.texto,/3 segundos por pedido en promedio. Medimos 4 de 7 pedidos/)
  assert.match(informe.texto,/avisos en 2 pedidos/)
  assert.match(informe.texto,/Recuperamos un pedido/)
  assert.doesNotMatch(informe.texto,/parte del turno/)
})

test('Reconoce el pin Esperanza por cualquiera de los dos nombres completos del catálogo',()=>{
  for (const nombre of ['Pin esperanza','PINES DE LA ESPERANZA','Pin-Esperanza','Adicional (Pin de Esperanza)']) {
    assert.equal(esPin(nombre,null),true)
    assert.equal(esPin('Recuerdo',nombre),true)
  }
  for (const nombre of ['Pin','Esperanza','Pin Esperanzador','Spin Esperanza','Pin de otro diseño']) {
    assert.equal(esPin(nombre,null),false)
  }
  assert.equal(esPin('Pin','Esperanza'),false)
})

test('Clara separa los pines de los afiches, suma sus copias y señala la cola pendiente',()=>{
  const informe = prepararInforme({...fechas,
    piezas:[{...pieza('pin',1,1,1),copias:5}],
    pendientes:[
      {id:'a',clave:'pin',estado:'REVISION',situacion:'PENDIENTE',nombre:'Luna'},
      {id:'b',clave:'pin',estado:'ERROR',situacion:'PENDIENTE',nombre:'Mayo'},
    ],
  })
  assert.equal(informe.totales.generados,2)
  assert.equal(informe.totales.copias,5)
  assert.equal(informe.detalle.completo,true)
  assert.match(informe.texto,/Preparamos 2 pedidos de pines Esperanza/)
  assert.match(informe.texto,/no pudimos completar un pedido de pines Esperanza/)
  assert.match(informe.texto,/Empieza por un error en la cola de pines Esperanza/)
  assert.doesNotMatch(informe.texto,/afiche|Luna|Mayo/)
})

test('Ordena los asuntos pendientes y distingue las versiones del turno sin leer datos privados',()=>{
  const piezas = [pieza('memopet',2,0,1),pieza('photobook',0,0,0,1),pieza('altar',2,0,1)]
  const pedido = (id,clave,estado,situacion='PENDIENTE',avisos=[]) =>
    ({id,clave,estado,situacion,avisos,nombre:'Luna'})
  const pendientes = [
    pedido('caso1','altar','ERROR','RESUELTO'),
    pedido('caso2','altar','REVISION','FUERA_DE_COLA'),
    pedido('caso3','altar','REVISION','NUEVA_VERSION'),
    pedido('caso4','memopet','REVISION'),
    pedido('caso5','memopet','REVISION','PENDIENTE',['Falta nitidez','Falta nitidez']),
    pedido('caso6','photobook','BLOQUEADO'),
    pedido('caso7','memopet','ERROR'),
  ]
  const informe = prepararInforme({...fechas,piezas,pendientes})
  assert.equal(informe.detalle.completo,true)
  assert.deepEqual(informe.detalle.pedidos.map(p=>p.id),['caso7','caso6','caso5','caso4','caso3','caso1','caso2'])
  assert.deepEqual(informe.detalle.activos[2].avisos,['Falta nitidez'])
  assert.match(informe.texto,/4 pedidos siguen pendientes/)
  assert.match(informe.texto,/Empieza por un error en la cola de Memopet/)
  assert.doesNotMatch(informe.texto+informe.resumen,/Luna|Falta nitidez|caso/)
  const parcial = prepararInforme({...fechas,piezas,pendientes:pendientes.slice(1)})
  assert.equal(parcial.detalle.completo,false)
  assert.doesNotMatch(parcial.texto,/siguen pendientes|Empieza por/)
  const resuelto = prepararInforme({...fechas,piezas,pendientes:pendientes.map(p=>({...p,situacion:'RESUELTO'}))})
  assert.equal(resuelto.detalle.activos.length,0)
  assert.match(resuelto.texto,/4 para revisión/)
  assert.doesNotMatch(resuelto.texto,/siguen pendientes|Empieza por/)
})

test('La duración distingue ausencia de mediciones, fracciones y unidades de voz',()=>{
  assert.equal(duracionInforme(0),null)
  assert.equal(duracionInforme(-1),null)
  assert.equal(duracionInforme(120),'120 ms')
  assert.equal(duracionInforme(2400,true),'2,4 segundos')
  assert.equal(duracionInforme(61000),'1 min 1 s')
  assert.equal(duracionInforme(60000,true),'un minuto')
})

test('El próximo cierre ocurre a las 06:00 de Bogotá, incluso en el cambio de año',()=>{
  assert.equal(demoraCierre(Date.parse('2026-12-31T05:59:59-05:00')),1000)
  assert.equal(demoraCierre(Date.parse('2026-12-31T06:00:00-05:00')),86400000)
  assert.equal(demoraCierre(Date.parse('2026-12-31T23:00:00-05:00')),7*3600000)
})
