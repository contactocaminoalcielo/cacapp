// Se ejecuta en orbit-backend, con el mismo volumen y rol de la aplicación.
// La entrada y la salida estándar son privadas para el protocolo de almacenamiento.
// El informe agregado va por stderr sin direcciones, nombres ni tokens.
import { createHash } from 'node:crypto'
import { readFile, lstat, unlink, writeFile, realpath } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const VERSIONES = ['B','C','H3']
const TAMANO = 48 * 1024 * 1024
const hash = data => createHash('sha256').update(data).digest('hex')
const fuente = x => hash(JSON.stringify([x.sr, x.mascota, x.urls]))
const BASE = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/').replace(/\/+$/, '') + '/object/public/fotos-clientes/'
function comprobar(valor, mensaje) { if (!valor) throw Error(mensaje) }

export function archivosFoto(x) {
  // No tocar paquetes con fotos adicionales, ofertas sin identificar o enlaces
  // ajenos, repetidos o compartidos. El portal usa identificadores inmutables.
  if (x.urls?.length !== 29 || new Set(x.urls).size !== 29 ||
      (x.principal && !x.urls.includes(x.principal)) || fuente(x) !== x.resultado.fuente) return []
  const keys = []
  for (const url of x.urls) {
    if (typeof url !== 'string' || !url.startsWith(BASE)) return []
    const key = url.slice(BASE.length)
    const [servicio, pieza, nombre] = key.split('/')
    if (key.split('/').length !== 3 || servicio !== x.servicio || !UUID.test(servicio) ||
        !UUID.test(x.sr) || (pieza !== x.sr && !(UUID.test(x.oferta) && pieza === 'oferta-' + x.oferta)) ||
        !/^[a-zA-Z0-9_-]+\.(?:jpe?g|webp|png|heic|heif)$/i.test(nombre)) return []
    keys.push(key)
  }
  return keys
}

export function plan(x) {
  const r = x.resultado
  const a = r?.retencion
  if (!UUID.test(x.id) || !UUID.test(x.sr) || x.estado !== 'ENTREGADO' || !x.entrega ||
      !['LISTO','ENTREGADO'].includes(x.item) || x.origen === 'REMOVIDO' ||
      !Number.isInteger(x.dias) || x.dias < 0 || x.activo || x.trabajo !== 'LISTO' ||
      !VERSIONES.includes(x.elegida) || !x.eleccion || !r?.versiones?.[x.elegida] ||
      r.guias_corte !== 3 || r.fotos !== 29 || !r.fuente || a?.vencido) return []
  if (a && (a.diseno !== x.elegida || a.entrega !== x.entrega || a.eleccion !== x.eleccion)) return ['revisar']
  if (fuente(x) !== r.fuente) return ['revisar']
  if (!a) return ['respaldar']
  if (!a.sha256 || !a.verificado || a.vence !== x.vence) return ['revisar']
  if (x.vencido && a.descartadas && a.originales) return ['vencer']
  const operaciones = []
  if (x.dias >= 15 && !a.descartadas) operaciones.push('descartar')
  if (x.dias >= 90 && !a.originales) operaciones.push('originales')
  if (x.dias >= 90 && (!a.local || (a.recuperado && x.hoy > a.recuperado))) operaciones.push('liberar')
  return operaciones
}

async function leerLocal(path) {
  const st = await lstat(path).catch(e => { if (e.code === 'ENOENT') return null; throw e })
  if (!st) return null
  comprobar(st.isFile() && !st.isSymbolicLink() && st.nlink === 1, 'archivo_irregular')
  return st
}

async function pdfValido(buf) {
  const doc = await PDFDocument.load(buf)
  comprobar(doc.getPageCount() === 2 && doc.getPages().every(p =>
    p.getWidth() === 906.75 && p.getHeight() === 1275.75 && !p.getRotation().angle), 'formato_invalido')
}

function rutas(x, a) {
  comprobar(/^[0-9a-f]{64}$/.test(a.sha256) && Number.isInteger(a.bytes) && a.bytes > 0 &&
    a.bytes <= 12 * TAMANO && VERSIONES.includes(a.diseno) && UUID.test(x.id), 'metadatos')
  const base = 'v1/' + x.id + '/' + a.diseno + '-' + a.sha256 + '.pdf'
  const n = Math.ceil(a.bytes / TAMANO)
  return Array.from({length:n}, (_,i) => n===1 ? base : base + '.parte-' + String(i).padStart(3,'0'))
}

async function verificar(x, a, remoto, origen) {
  await remoto('comprobar')
  const partes = []
  for (const [i, key] of rutas(x,a).entries()) {
    let v = await remoto('leer',key)
    if (v === null && origen) {
      const datos = origen.subarray(i*TAMANO,(i+1)*TAMANO)
      await remoto('guardar',key,datos.toString('base64'))
      v = await remoto('leer',key)
    }
    comprobar(v, 'respaldo_ausente')
    partes.push(Buffer.from(v,'base64'))
  }
  const pdf = Buffer.concat(partes)
  comprobar(pdf.length === a.bytes && hash(pdf) === a.sha256,'respaldo_diferente')
  await pdfValido(pdf)
  return pdf
}

export async function procesar(x, {raiz, remoto, compartidas, guardar, recuperar=false}) {
  const ops = plan(x)
  if (ops.includes('revisar')) throw Error('requiere_revision')
  if (!ops.length && !recuperar) return 0
  const r = x.resultado
  let a = r.retencion
  if (recuperar) {
    comprobar(a?.verificado && !a.vencido && !x.vencido && x.estado === 'ENTREGADO' && x.entrega && x.trabajo === 'LISTO' &&
      a.diseno === x.elegida && UUID.test(x.id) && !x.activo,'recuperacion_no_disponible')
  }
  const root = await realpath(raiz)
  const dir = join(root,x.id)
  comprobar(await realpath(dir) === dir && (await lstat(dir)).isDirectory(),'directorio_invalido')
  const local = (v,tipo) => join(dir,v+'-'+tipo)
  const final = local(x.elegida,'pliego.pdf')
  let liberados = 0
  async function retirar(v,tipo) {
    comprobar(VERSIONES.includes(v) && ['pliego.pdf','libro.pdf','lamina.jpg'].includes(tipo),'ruta_invalida')
    const ruta = local(v,tipo)
    const st = await leerLocal(ruta)
    if (st) { await unlink(ruta); liberados += st.size }
  }
  if (ops.includes('respaldar')) {
    comprobar(await leerLocal(final), 'falta_final')
    const buf = await readFile(final)
    await pdfValido(buf)
    a = {diseno:x.elegida, entrega:x.entrega, eleccion:x.eleccion,
      bytes:buf.length, sha256:hash(buf), verificado:x.hoy, vence:x.vence}
    await verificar(x,a,remoto,buf)
    r.retencion = a
    await guardar(r,false)
    return 0
  }
  if (ops.includes('vencer')) {
    // Solo se retira la copia final vencida, nunca un prefijo del depósito.
    await remoto('comprobar')
    for (const key of rutas(x,a)) {
      const existe = await remoto('leer',key)
      if (existe !== null) await remoto('vencer',key)
    }
    await retirar(x.elegida,'pliego.pdf')
    await retirar(x.elegida,'lamina.jpg')
    a.historial = {...a.historial,...r.versiones}
    r.versiones = {}
    a.vencido = x.hoy
    await guardar(r,false)
    return liberados
  }
  const copia = await verificar(x,a,remoto)
  if (recuperar) {
    if (!await leerLocal(final)) await writeFile(final,copia,{flag:'wx',mode:0o600})
    comprobar(hash(await readFile(final))===a.sha256,'local_diferente')
    a.recuperado = x.hasta
    await guardar(r,false)
    return 0
  }
  const actual = await leerLocal(final)
  if (actual) comprobar(hash(await readFile(final))===a.sha256,'local_diferente')
  let limpiar = false
  if (ops.includes('descartar')) {
    a.historial = {}
    for (const v of VERSIONES) {
      // Las generaciones antiguas guardaban además una copia para lectura.
      await retirar(v,'libro.pdf')
      if (v === x.elegida) continue
      await retirar(v,'pliego.pdf')
      await retirar(v,'lamina.jpg')
      if (r.versiones[v]) a.historial[v] = r.versiones[v]
      delete r.versiones[v]
    }
    a.descartadas = x.hoy
  }
  if (ops.includes('originales')) {
    const keys = archivosFoto(x)
    if (keys.length !== 29 || await compartidas(keys)) {
      // Nunca invalidar enlaces de otros productos ni fotos no reconocidas.
      a.originales = 'protegidas'
    } else {
      for (const k of keys) await remoto('foto',k)
      a.fuenteInicial = r.fuente
      r.fuente = fuente({...x,urls:[]})
      a.originales = x.hoy
      limpiar = true
    }
  }
  if (ops.includes('liberar') && (!a.recuperado || x.hoy > a.recuperado)) {
    await retirar(x.elegida,'pliego.pdf')
    a.local = x.hoy
    delete a.recuperado
  }
  await guardar(r,limpiar)
  return liberados
}

// Solo trabajos oficiales que ya tienen una elección y una entrega real.
// Si hubo una elección tardía, los plazos nunca empiezan antes de ella.
const consulta = `
  SELECT t.id, t.estado AS trabajo, t.elegida,
    to_char(t.elegida_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') AS eleccion, t.resultado,
    sr.id AS sr, sr.servicio_id AS servicio, sr.estado AS item, sr.origen, sr.imagen_cliente_url AS principal,
    sr.imagenes_cliente_urls AS urls, s.estado, s.fecha_entrega_real::text AS entrega, m.nombre AS mascota,
    (SELECT o.oferta_id FROM public.oferta_respuestas o
     WHERE o.servicio_recordatorio_id=sr.id AND o.servicio_id=s.id LIMIT 1) AS oferta,
    fechas.hoy::text AS hoy, (fechas.hoy + 2)::text AS hasta,
    fechas.hoy - fechas.inicio AS dias, (fechas.inicio + interval '1 year')::date::text AS vence,
    fechas.hoy >= (fechas.inicio + interval '1 year')::date AS vencido,
    EXISTS (SELECT 1 FROM public.studio_trabajos otro WHERE otro.servicio_recordatorio_id=sr.id
      AND otro.pieza='photobook' AND otro.estado IN ('GENERANDO','EN_COLA')) AS activo
  FROM public.studio_trabajos t
  JOIN public.servicio_recordatorios sr ON sr.id=t.servicio_recordatorio_id
  JOIN public.servicios s ON s.id=sr.servicio_id
  JOIN public.mascotas m ON m.id_mascota=s.mascota_id
  CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE 'America/Bogota')::date AS hoy,
    greatest(s.fecha_entrega_real, (t.elegida_at AT TIME ZONE 'America/Bogota')::date,
      (t.created_at AT TIME ZONE 'America/Bogota')::date) AS inicio) fechas
  WHERE t.id=$1 AND t.pieza='photobook' AND t.estado='LISTO' AND t.elegida IS NOT NULL
    AND t.elegida_at IS NOT NULL AND t.resultado->'versiones' ? t.elegida::text
    AND s.estado='ENTREGADO' AND s.fecha_entrega_real IS NOT NULL
    AND sr.estado IN ('LISTO','ENTREGADO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
    AND NOT EXISTS (SELECT 1 FROM public.studio_trabajos n WHERE n.servicio_recordatorio_id=sr.id
       AND n.pieza='photobook' AND n.estado='LISTO' AND n.created_at > t.created_at)
  FOR UPDATE OF t, sr, s SKIP LOCKED`

const compartidasSQL = `
  WITH referencias AS (
    SELECT concat_ws(' ',imagen_cliente_url,array_to_string(imagenes_cliente_urls,' ')) AS texto
      FROM public.servicio_recordatorios WHERE id <> $1 AND (imagen_cliente_url IS NOT NULL OR imagenes_cliente_urls IS NOT NULL)
    UNION ALL SELECT concat_ws(' ',foto_url,foto_huella_url,foto_qr_contacto) FROM public.mascotas
    UNION ALL SELECT imagen_url FROM public.solicitudes_imagenes
    UNION ALL SELECT concat_ws(' ',cedula_fotos::text,array_to_string(imagenes_urls,' ')) FROM public.compra_recordatorio_items
    UNION ALL SELECT ajuste_foto::text FROM public.piezas_digitales
    UNION ALL SELECT fotos::text FROM public.evidencias_familia
    UNION ALL SELECT datos_cliente::text FROM public.servicio_recordatorios
    UNION ALL SELECT datos_cliente::text FROM public.compra_recordatorio_items
  )
  SELECT EXISTS(SELECT 1 FROM referencias r WHERE strpos(r.texto,$2::text)>0
    AND EXISTS(SELECT 1 FROM unnest($3::text[]) k WHERE strpos(r.texto,k)>0)) AS compartida`

export async function ciclo(pool, modo, remoto, id, raiz) {
  const aplicar = modo === 'ejecutar'
  const recuperar = modo === 'recuperar'
  comprobar(['simular','ejecutar','recuperar'].includes(modo),'modo')
  if (recuperar) comprobar(UUID.test(id),'id')
  const informe = {modo, evaluados:0, omitidos:0, errores:0, liberados:0, protegidas:0}
  const db = await pool.connect()
  try {
    const lock = await db.query("SELECT pg_try_advisory_lock(628615220) AS libre")
    comprobar(lock.rows[0].libre,'ocupado')
    await remoto('comprobar')
    // Verificar SQL y permisos incluso si el primer pedido está en producción.
    await db.query(consulta,['00000000-0000-4000-8000-000000000000'])
    await db.query(compartidasSQL,['00000000-0000-4000-8000-000000000000','__sin_archivos__',[]])
    const {rows} = await db.query(`
      SELECT t.id FROM public.studio_trabajos t
      JOIN public.servicio_recordatorios sr ON sr.id=t.servicio_recordatorio_id
      JOIN public.servicios s ON s.id=sr.servicio_id
      WHERE t.pieza='photobook' AND t.estado='LISTO' AND t.elegida IS NOT NULL
        AND s.estado='ENTREGADO' AND s.fecha_entrega_real IS NOT NULL
        AND (t.resultado #>> '{retencion,vencido}') IS NULL
        AND ($1::uuid IS NULL OR t.id=$1) ORDER BY t.created_at`,[recuperar?id:null])
    for (const fila of rows) {
      try {
        await db.query('BEGIN')
        await db.query("SET LOCAL statement_timeout='15s'")
        await db.query("SET LOCAL lock_timeout='2s'")
        const x = (await db.query(consulta,[fila.id])).rows[0]
        if (!x) { informe.omitidos++; await db.query('ROLLBACK'); continue }
        informe.evaluados++
        const tareas = recuperar ? ['recuperar'] : plan(x)
        for (const etapa of tareas) informe[etapa] = (informe[etapa]||0)+1
        if (tareas.includes('revisar')) throw Error('seleccion_modificada')
        if (tareas.length && (aplicar || recuperar)) {
          const compartidas = async keys => (await db.query(compartidasSQL,[x.sr,x.servicio,keys])).rows[0].compartida
          const guardar = async (r,limpiar) => {
            if (limpiar) {
              const u = await db.query(`UPDATE public.servicio_recordatorios
                  SET imagen_cliente_url=NULL, imagenes_cliente_urls=ARRAY[]::text[]
                  WHERE id=$1 AND imagenes_cliente_urls=$2::text[]`,[x.sr,x.urls])
              comprobar(u.rowCount===1,'fotos_modificadas')
            }
            const u = await db.query(`UPDATE public.studio_trabajos SET resultado=$2::jsonb
              WHERE id=$1 AND estado='LISTO' AND elegida=$3`,[x.id,JSON.stringify(r),x.elegida])
            comprobar(u.rowCount===1,'trabajo_modificado')
          }
          informe.liberados += await procesar(x,{raiz,remoto,compartidas,guardar,recuperar})
          if (x.resultado.retencion?.originales==='protegidas') informe.protegidas++
        }
        await db.query('COMMIT')
      } catch (e) {
        await db.query('ROLLBACK')
        informe.errores++
        console.error('Retención omitida',fila.id,/^[a-z_0-9]{1,40}$/.test(e.message) ? e.message : e.code || 'verificacion')
      }
    }
    if (recuperar && informe.evaluados!==1) throw Error('no_disponible')
    return informe
  } finally { db.release(true) }
}

async function main() {
  const {pool} = await import('./src/db.js')
  const input = createInterface({input:process.stdin,crlfDelay:Infinity})
  const respuestas = input[Symbol.asyncIterator]()
  async function remoto(op,key,data) {
    if (!process.stdout.write(JSON.stringify({op,key,data})+'\n')) await once(process.stdout,'drain')
    const {value,done} = await respuestas.next()
    comprobar(!done,'almacen_cerrado')
    const r = JSON.parse(value)
    comprobar(r.ok,r.code || 'fallo_almacen')
    return r.value
  }
  try {
    const informe=await ciclo(pool,process.argv[1],remoto,process.argv[2],process.env.STUDIO_DATA_DIR)
    console.error(JSON.stringify(informe))
    if (informe.errores) process.exitCode=1
  } finally { input.close(); process.stdin.destroy(); await pool.end() }
}

if (['simular','ejecutar','recuperar'].includes(process.argv[1])) main().catch(e=>{
  console.error('Fallo de retención',e.code || (/^[a-z_0-9]{1,40}$/.test(e.message)?e.message:'configuracion'))
  process.exitCode=1
})
