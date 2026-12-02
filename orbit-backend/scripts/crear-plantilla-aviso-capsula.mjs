// Plantilla del AVISO DE LA CÁPSULA DE LOS RECUERDOS (migración 245).
//
// Corre DENTRO del contenedor del backend: usa sus credenciales y su base.
// NO la corre nadie más que una persona: crear llama a Meta.
//   docker cp capsula.jpg orbit-backend:/tmp/capsula.jpg
//   docker exec -w /app orbit-backend node scripts/crear-plantilla-aviso-capsula.mjs crear /tmp/capsula.jpg
//   docker exec -w /app orbit-backend node scripts/crear-plantilla-aviso-capsula.mjs estado
//
// `crear <foto.jpg>`: sube la foto informativa a Meta (la pide como ejemplo de
// la cabecera de IMAGEN), la GUARDA en el catálogo de materiales y la deja
// asignada como cabecera de la plantilla — así cada envío lleva esa misma foto
// sin necesidad de `AVISO_CAPSULA.imagen_url`. Meta no reutiliza la imagen de
// la aprobación: hay que mandarla en cada envío, de ahí la asignación.
//
// `estado`: si Meta ya la aprobó, la deja configurada en AVISO_CAPSULA.plantilla
// con la categoría QUE META LE DIO. NO enciende el flujo: eso se hace en
// /automatizaciones, a propósito, por una persona — y al encender,
// `arranque_desde` pasa a ser ese día.
//
// Se crea en la WABA del agente que tiene la línea de FAMILIAS (la del público
// CLIENTE): es por donde sale el envío, y cada cuenta tiene sus plantillas.
import fs from 'node:fs'
import path from 'node:path'
import { pool } from '../src/db.js'
import { lineaDePublico } from '../src/linea-wa.js'
import { crearPlantilla, listarPlantillas, subirCabecera, asignarCabecera } from '../src/whatsapp-plantillas.js'
import { CUERPO_PLANTILLA, EJEMPLO, NOMBRE_PLANTILLA as NOMBRE, IDIOMA_PLANTILLA as IDIOMA } from '../src/aviso-capsula-reglas.js'

const [accion = 'estado', rutaImagen] = process.argv.slice(2)

async function agenteDeFamilias() {
  const linea = await lineaDePublico(pool, 'CLIENTE')
  const { rows } = await pool.query(
    `SELECT id, nombre FROM public.agente_wa WHERE $1 = ANY(phone_number_ids) ORDER BY id`, [linea]
  )
  if (rows.length !== 1) throw new Error(`Se esperaba un agente con la línea ${linea} y hay ${rows.length}`)
  return { ...rows[0], linea }
}

async function crearSinFoto() {
  // David (2-dic-2026): no es necesaria la foto — plantilla solo de texto.
  const agente = await agenteDeFamilias()
  console.log(`Agente: ${agente.nombre} (#${agente.id}) · línea ${agente.linea}`)
  const r = await crearPlantilla({
    nombre: NOMBRE, idioma: IDIOMA, categoria: 'UTILITY', formato: 'POSITIONAL', agenteId: agente.id,
    componentes: [{ type: 'BODY', text: CUERPO_PLANTILLA, example: { body_text: [EJEMPLO] } }],
  })
  console.log(JSON.stringify(r.body, null, 2))
  if (r.body.ok) await estado()
}

async function crear() {
  if (!rutaImagen) return crearSinFoto()
  const imagen = fs.readFileSync(rutaImagen)
  const mime = /\.png$/i.test(rutaImagen) ? 'image/png' : 'image/jpeg'
  const agente = await agenteDeFamilias()
  console.log(`Agente: ${agente.nombre} (#${agente.id}) · línea ${agente.linea}`)

  // guardar:true — a diferencia de las evidencias (cada envío trae su marco),
  // aquí la foto ES la misma para todas las familias: queda como material.
  const sub = await subirCabecera({
    base64: imagen.toString('base64'), mime, nombre: path.basename(rutaImagen),
    agenteId: agente.id, plantilla: NOMBRE, guardar: true,
  })
  if (!sub.body.ok) throw new Error('Subida de la imagen: ' + sub.body.error)
  if (sub.body.aviso) console.log('⚠️', sub.body.aviso)

  const r = await crearPlantilla({
    nombre: NOMBRE, idioma: IDIOMA, categoria: 'UTILITY', formato: 'POSITIONAL', agenteId: agente.id,
    componentes: [
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: [sub.body.handle] } },
      { type: 'BODY', text: CUERPO_PLANTILLA, example: { body_text: [EJEMPLO] } },
    ],
  })
  console.log(JSON.stringify(r.body, null, 2))
  if (!r.body.ok) return

  if (sub.body.material_id) {
    const a = await asignarCabecera({ plantilla: NOMBRE, idioma: IDIOMA, materialId: sub.body.material_id, agenteId: agente.id })
    console.log(a.body.ok
      ? `✅ Foto asignada como cabecera (material #${sub.body.material_id}).`
      : `⚠️ No se pudo asignar la foto (${a.body.error}): asígnala en Plantillas → Datos o pon AVISO_CAPSULA.imagen_url.`)
  }
  await estado()
}

async function estado() {
  const agente = await agenteDeFamilias()
  const r = await listarPlantillas({ agenteId: agente.id })
  if (!r.body.ok) throw new Error(r.body.error)
  const p = r.body.plantillas.find(x => x.name === NOMBRE && x.language === IDIOMA)
  if (!p) { console.log(`No existe todavía ${NOMBRE} en la cuenta ${r.body.waba}. Corre con "crear <foto>".`); return }
  console.log(`${NOMBRE}: ${p.status} · categoría ${p.category}`)
  if (p.status !== 'APPROVED') {
    console.log('Aún no está aprobada: Orbit no se toca. Vuelve a correr con "estado" más tarde.')
    return
  }
  if (p.category && p.category !== 'UTILITY') {
    console.log(`⚠️ Meta la dejó como ${p.category} (no UTILITY): cuesta más por envío. Revísalo antes de encender.`)
  }
  await pool.query(
    `INSERT INTO public.config_operativa (modulo, clave, valor)
     VALUES ('AVISO_CAPSULA', 'plantilla', $1::jsonb)
     ON CONFLICT (modulo, clave) DO UPDATE SET valor = EXCLUDED.valor`,
    [JSON.stringify({ nombre: NOMBRE, idioma: IDIOMA, categoria: p.category || 'UTILITY' })]
  )
  const { rows: cfg } = await pool.query(
    `SELECT clave, valor FROM public.config_operativa WHERE modulo = 'AVISO_CAPSULA' ORDER BY clave`)
  cfg.forEach(c => console.log(`  ${c.clave} = ${JSON.stringify(c.valor)}`))
  console.log('✅ Configurada. Revisa con POST /jobs/aviso-capsula?dry=1 y enciéndela en /automatizaciones.')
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
