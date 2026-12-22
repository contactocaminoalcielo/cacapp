import { FECHA_CORTE } from './constants.js'
import { mapLimit } from './lecturas.js'

// Hasta 60 UUID por URL para dejar margen a las relaciones de la consulta.
// Cada grupo puede superar las 1.000 filas de PostgREST, incluso un solo lote.
const LOTES_POR_CONSULTA = 60

export async function leerJornadaTenjo(db, dbTodo) {
  const lotes = await dbTodo(() => db.from('lotes_tenjo')
    .select('*')
    .in('estado', ['CONFIRMADO', 'EN_EJECUCION'])
    .order('fecha_jornada').order('id'))

  const ids = [...new Set(lotes.map(l => l.id))]
  const items = Object.fromEntries(ids.map(id => [id, []]))
  const grupos = []
  for (let i = 0; i < ids.length; i += LOTES_POR_CONSULTA) {
    grupos.push(ids.slice(i, i + LOTES_POR_CONSULTA))
  }

  await mapLimit(grupos, async grupo => {
    const filas = await dbTodo(() => db.from('lotes_tenjo_items')
      .select('*, cubiculos(id, codigo, zona, talla, numero), servicios!inner(tipo_acompanamiento, notas, recogidas(notas, contacto_telefono), planes(nombre, codigo, tipo_proceso), mascotas(nombre, peso_kg, especies(nombre), clientes(nombre, apellido, whatsapp)))')
      .gte('servicios.fecha_ingreso', FECHA_CORTE)
      .in('lote_id', grupo)
      .order('created_at').order('id'))
    for (const item of filas) items[item.lote_id].push(item)
  }, 2)

  // El tablero solo recibe la nueva jornada cuando se ha leído completa.
  return { lotes, items }
}
