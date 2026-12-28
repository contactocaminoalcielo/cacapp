// Las SIETE plantillas de la línea de tiempo de los recordatorios (migr. 268), y las
// CUATRO de quien solo recibe la planta de su compostaje.
//
// Corre DENTRO del contenedor del backend: usa sus credenciales y su base.
//   docker exec -w /app orbit-backend node scripts/crear-plantillas-seguimiento.mjs ver
//   docker exec -w /app orbit-backend node scripts/crear-plantillas-seguimiento.mjs crear
//   docker exec -w /app orbit-backend node scripts/crear-plantillas-seguimiento.mjs estado
//
// `ver`    imprime los textos; no habla con Meta ni con la base.
// `crear`  las manda a revisión (las que ya existan se saltan).
// `estado` guarda en SEGUIMIENTO_RECORDATORIOS.plantilla las siete cuando Meta las apruebe todas,
//          con la categoría QUE META LES DIO. NO enciende el flujo: eso se hace en
//          /automatizaciones, a propósito, por una persona. Las cuatro de la planta van en
//          su propio bloque (`planta`): mientras falte una, las siete siguen iguales.
import { ETAPAS, ETAPAS_PLANTA, TEXTO_BOTON, mensajeDe, variablesDe } from '../src/seguimiento-recordatorios-reglas.js'

const IDIOMA = 'es_MX'
const EJEMPLO = { mascota: 'Luna', plazo: '8 a 10' }
const PLANTA = ETAPAS_PLANTA.filter(e => e.plantilla)
const [accion = 'estado'] = process.argv.slice(2)

if (accion === 'ver') {
  for (const e of [...ETAPAS, ...PLANTA]) {
    console.log(`── ${e.n}. ${e.plantilla}\n${mensajeDe(e.n, { ...EJEMPLO, planta: PLANTA.includes(e) })}\n[botón: ${TEXTO_BOTON}]\n`)
  }
} else {
  const { pool } = await import('../src/db.js')
  try {
    await conMeta(pool)
  } catch (e) {
    console.error('ERROR:', e.message)
    process.exitCode = 1
  } finally {
    await pool.end().catch(() => {})
  }
}

async function conMeta(pool) {
  const { LINEA_WA_ID } = await import('../src/linea-wa.js')
  const { crearPlantilla, listarPlantillas } = await import('../src/whatsapp-plantillas.js')
  const { rows } = await pool.query(
    `SELECT id, nombre FROM public.agente_wa WHERE $1 = ANY(phone_number_ids) ORDER BY id`, [LINEA_WA_ID])
  if (rows.length !== 1) throw new Error(`Se esperaba un agente con la línea ${LINEA_WA_ID} y hay ${rows.length}`)
  const agenteId = rows[0].id

  const existentes = async () => {
    const r = await listarPlantillas({ agenteId })
    if (!r.body.ok) throw new Error(r.body.error)
    return new Map(r.body.plantillas.filter(p => p.language === IDIOMA).map(p => [p.name, p]))
  }

  if (accion === 'crear') {
    const ya = await existentes()
    const url = `${(process.env.APP_URL || 'https://orbit.orbitacac.com').replace(/\/+$/, '')}/api/portal/seguimiento-ir/{{1}}`
    for (const e of [...ETAPAS, ...PLANTA]) {
      if (ya.has(e.plantilla)) { console.log(`${e.plantilla}: ya existe (${ya.get(e.plantilla).status})`); continue }
      const r = await crearPlantilla({
        nombre: e.plantilla, idioma: IDIOMA, categoria: 'UTILITY', formato: 'POSITIONAL', agenteId,
        componentes: [
          { type: 'BODY', text: e.cuerpo, example: { body_text: [variablesDe(e.n, EJEMPLO)] } },
          { type: 'BUTTONS', buttons: [{ type: 'URL', text: TEXTO_BOTON, url, example: [url.replace('{{1}}', '0'.repeat(32))] }] },
        ],
      })
      console.log(`${e.plantilla}: ${r.body.ok ? 'enviada a revisión' : `RECHAZADA — ${r.body.error}`}`)
      if (!r.body.ok) process.exitCode = 1
    }
  }

  const mapa = await existentes()
  const aprobadas = lista => {
    const r = {}
    for (const e of lista) {
      const p = mapa.get(e.plantilla)
      console.log(`  ${e.n}. ${e.plantilla}: ${p ? `${p.status} · ${p.category}` : 'no existe'}`)
      if (p?.status === 'APPROVED') r[e.n] = { nombre: p.name, idioma: IDIOMA, categoria: p.category || 'UTILITY' }
    }
    return r
  }
  const etapas = aprobadas(ETAPAS)
  const planta = aprobadas(PLANTA)
  const conPlanta = Object.keys(planta).length === PLANTA.length
  const n = Object.keys(etapas).length
  // Todas o ninguna: con las siete ya configuradas, cambiar un texto no puede dejar
  // etapas sin plantilla mientras Meta revisa la nueva.
  if (n < ETAPAS.length) { console.log(`Aprobadas ${n} de ${ETAPAS.length}: Orbit no se toca. Vuelve a correr con "estado" más tarde.`); return }
  // `||` conserva el bloque de la planta que ya estuviera guardado.
  // `nombre` es lo que muestra la tarjeta de /automatizaciones.
  const { rowCount } = await pool.query(
    `UPDATE public.config_operativa
        SET valor = CASE WHEN jsonb_typeof(valor) = 'object' THEN valor ELSE '{}'::jsonb END || $1::jsonb
      WHERE modulo = 'SEGUIMIENTO_RECORDATORIOS' AND clave = 'plantilla'`,
    [JSON.stringify({ nombre: 'seguimiento_1 a 7', etapas, ...(conPlanta && { planta }) })])
  if (!rowCount) throw new Error('Falta aplicar la migración 268')
  console.log(conPlanta ? '✅ Las cuatro de la planta configuradas.'
    : `De la planta van ${Object.keys(planta).length} de ${PLANTA.length}: esas familias no reciben avisos todavía.`)
  console.log('✅ Las siete configuradas. Para que empiecen a salir, enciende el flujo en /automatizaciones.')
}
