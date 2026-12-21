// El portal y los reintentos manuales solo avisan. La cola está en PostgreSQL
// y sobrevive a una caída del proceso o a un aviso perdido.
import { pool, log } from './db.js'
import { cerrarPdf } from './pdf.js'
import { procesarAltares } from './studio-altares.js'

const PAUSA_MS = 15000
const SONDEO_MS = 60000
let parar = false
let aviso = false
let despertar
function esperar(ms) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    despertar = () => { clearTimeout(timer); resolve() }
  }).finally(() => { despertar = null })
}
function detener() { parar = true; despertar?.() }
process.once('SIGTERM', detener)
process.once('SIGINT', detener)

const db = await pool.connect()
db.on('error', e => {
  log('[studio/altar] conexión perdida', e.code || e.name)
  process.exitCode = 1
  detener()
})
db.on('notification', () => { aviso = true; despertar?.() })
try {
  // Un único generador incluso si se solapan dos despliegues.
  await db.query('SELECT pg_advisory_lock(258, 1)')
  await db.query('LISTEN orbit_altar')
  log('[studio/altar] escuchando')
  while (!parar) {
    aviso = false
    let hecho = false
    try {
      hecho = await procesarAltares(db)
    } catch (e) {
      log('[studio/altar] cola', e.code || e.name)
    }
    if (parar) break
    if (hecho) {
      // Las notificaciones no saltan la pausa entre trabajos.
      const hasta = Date.now() + PAUSA_MS
      while (!parar && Date.now() < hasta) await esperar(hasta-Date.now())
    } else if (!aviso) {
      await esperar(SONDEO_MS)
    }
  }
} finally {
  db.release(true)
  await cerrarPdf()
  await pool.end()
}
