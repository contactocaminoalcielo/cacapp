// Crea en Meta la plantilla del aviso de ausencia (vacaciones / cierre
// programado, migración 254). Se envía como CAMPAÑA a la audiencia "Familias
// con servicio en curso", con las tres fechas como valores fijos.
//
// Corre DENTRO del contenedor del backend:
//   docker exec -w /app orbit-backend node scripts/crear-plantilla-ausencia.mjs crear
//   docker exec -w /app orbit-backend node scripts/crear-plantilla-ausencia.mjs estado
//
// Va en la WABA del agente que tiene la línea de familias (LINEA_WA_ID): es por
// donde sale el envío, y cada cuenta tiene sus propias plantillas.
import { pool } from '../src/db.js'
import { LINEA_WA_ID } from '../src/linea-wa.js'
import { crearPlantilla, listarPlantillas } from '../src/whatsapp-plantillas.js'

const NOMBRE = 'aviso_ausencia_programada'
const IDIOMA = 'es_MX'

// {{1}} primer día sin operar · {{2}} último día · {{3}} día de regreso
const CUERPO =
  'Hola 🤍 Queremos contarte con anticipación que del {{1}} al {{2}} nuestro equipo de diseño y '
  + 'producción estará en receso, y retomamos labores el {{3}}.\n\n'
  + 'Durante esos días no elaboramos ni entregamos recordatorios, y no cuentan dentro del plazo de entrega. '
  + 'Si aún tienes fotografías o información pendiente por enviarnos, puedes hacerlo con normalidad por tu enlace: '
  + 'todo queda guardado y lo trabajamos al regresar.\n\n'
  + 'Gracias por tu comprensión. — Camino al Cielo'

const [accion = 'estado'] = process.argv.slice(2)

async function agenteDeFamilias() {
  const { rows } = await pool.query(
    `SELECT id, nombre FROM public.agente_wa WHERE $1 = ANY(phone_number_ids) ORDER BY id`, [LINEA_WA_ID]
  )
  if (rows.length !== 1) throw new Error(`Se esperaba un agente con la línea ${LINEA_WA_ID} y hay ${rows.length}`)
  return rows[0]
}

async function crear() {
  const agente = await agenteDeFamilias()
  console.log(`Agente: ${agente.nombre} (#${agente.id})`)
  const r = await crearPlantilla({
    nombre: NOMBRE, idioma: IDIOMA, categoria: 'UTILITY', formato: 'POSITIONAL', agenteId: agente.id,
    componentes: [{
      type: 'BODY', text: CUERPO,
      example: { body_text: [['21 de diciembre', '3 de enero', 'lunes 4 de enero']] },
    }],
  })
  console.log(JSON.stringify(r.body, null, 2))
  if (r.body.ok) await estado()
}

async function estado() {
  const agente = await agenteDeFamilias()
  const r = await listarPlantillas({ agenteId: agente.id })
  if (!r.body.ok) throw new Error(r.body.error)
  const p = r.body.plantillas.find(x => x.name === NOMBRE && x.language === IDIOMA)
  if (!p) { console.log(`No existe todavía ${NOMBRE} en la cuenta ${r.body.waba}.`); return }
  console.log(`${NOMBRE}: ${p.status} · categoría ${p.category}`)
  console.log(p.status === 'APPROVED'
    ? '✅ Aprobada: ya se puede usar en WhatsApp → Campañas, audiencia "Familias con servicio en curso".'
    : 'Aún no está aprobada. Vuelve a correr con "estado" más tarde.')
}

try {
  if (accion === 'crear') await crear()
  else await estado()
} catch (e) {
  console.error('ERROR:', e.message)
  process.exitCode = 1
} finally {
  await pool.end().catch(() => {})
}
