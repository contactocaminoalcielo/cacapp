// El portal y los reintentos manuales solo avisan. La cola está en PostgreSQL
// y sobrevive a una caída del proceso o a un aviso perdido.
import { pool, log } from './db.js'
import { cerrarPdf } from './pdf.js'
import { procesarAltares } from './studio-altares.js'
import { procesarMemopets } from './studio-memopets.js'
import { procesarImpresos } from './studio-impresos.js'
import { readFile } from 'node:fs/promises'

// cgroup v2 incluye el navegador y sus procesos hijos. Un 100 % equivale a un núcleo.
let anterior, midiendo = false
async function pulso() {
  if (midiendo || parar) return
  midiendo = true
  try {
    const leer = ruta => readFile('/sys/fs/cgroup/'+ruta,'utf8').catch(()=>null)
    const [mem,cpu] = await Promise.all([leer('memory.current'),leer('cpu.stat')])
    const ahora = performance.now()
    const uso = Number(cpu?.match(/usage_usec (\d+)/)?.[1])
    const porcentaje = anterior && Number.isFinite(uso) && Number.isFinite(anterior.uso)
      ? Math.max(0,(uso-anterior.uso)/((ahora-anterior.ahora)*10)) : null
    anterior = {uso,ahora}
    await pool.query(`INSERT INTO public.studio_altar_pulso (memoria_mb,cpu_porcentaje)
      VALUES ($1,$2) ON CONFLICT (unico) DO UPDATE SET actualizado=now(),
      memoria_mb=excluded.memoria_mb,cpu_porcentaje=excluded.cpu_porcentaje`,
      [mem ? Number(mem)/1048576 : null,porcentaje])
  } catch (e) { log('[studio/altar] pulso',e.code || e.name) }
  finally { midiendo = false }
}

const PAUSA_MS = 15000
const SONDEO_MS = 60000
// Una sola composición a la vez. Las colas con trabajo se turnan.
const colas = [
  { nombre:'altar', procesar:procesarAltares },
  { nombre:'memopet', procesar:procesarMemopets },
  { nombre:'impresos', procesar:procesarImpresos },
]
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
let monitor
let cerrarTurno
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
  await pulso()
  monitor = setInterval(pulso, 30000)
  if (process.env.STUDIO_NOCHE_UNICA === 'true') {
    // No alternar barridos por producto. El proceso conserva su límite de CPU,
    // memoria y su exclusión frente a versiones anteriores del mismo trabajador.
    const { iniciarFisicos } = await import('./noche/turno.js')
    if (!parar) cerrarTurno = iniciarFisicos()
    log('[studio/altar] esperando el turno único de Studio')
  } else {
    log('[studio/altar] escuchando altares, Memopets, postales y afiches')
  }
  while (!parar) {
    if (cerrarTurno) {
      await esperar(SONDEO_MS)
      continue
    }
    aviso = false
    let hecho = false
    for (let i=0; i<colas.length && !hecho && !parar; i++) {
      const cola = colas.shift()
      colas.push(cola)
      try {
        hecho = await cola.procesar(db)
      } catch (e) {
        log('[studio/'+cola.nombre+'] cola', e.code || e.name)
      }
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
  // Conservar el bloqueo y Chromium hasta que termine el último PDF.
  if (cerrarTurno) await cerrarTurno()
  clearInterval(monitor)
  db.release(true)
  await cerrarPdf()
  await pool.end()
}
