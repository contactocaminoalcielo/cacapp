import { randomUUID } from 'node:crypto'
import { pool, log } from './db.js'
import { elaborarAltar, fuenteAltar, reglasAltar } from './altar-agentes.js'

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

// La propia fila del portal es la cola durable. Nunca usar una foto de otro ítem.
async function pedidos(db, id = null, archivo = null, soloConFoto = false) {
  const binario = archivo === 'pdf' ? ', a.pdf AS binario' : archivo === 'prueba' ? ', a.prueba AS binario' : ''
  const {rows} = await db.query(`
    SELECT sr.id, sr.servicio_id AS servicio, m.id_mascota AS mascota, m.nombre,
           to_char(m.fecha_fallecimiento,'YYYY-MM-DD') AS fecha,
           coalesce(sr.cantidad,1)::int AS cantidad,
           array(SELECT DISTINCT u FROM unnest(array_append(sr.imagenes_cliente_urls,sr.imagen_cliente_url)) u
                 WHERE nullif(u,'') IS NOT NULL ORDER BY u) AS fotos,
           (SELECT o.oferta_id FROM public.oferta_respuestas o WHERE o.servicio_recordatorio_id=sr.id
            AND o.servicio_id=s.id LIMIT 1) AS oferta,
           (SELECT valor FROM public.studio_config WHERE clave='agentes') AS config,
           (SELECT valor->'altar' FROM public.studio_config WHERE clave='disenos') AS diseno,
           a.fuente, a.numero, a.version, a.estado, a.motivo, a.informe, a.intentos,
           (a.estado='GENERANDO' AND a.actualizado < now()-interval '5 minutes') OR
           (a.estado='ERROR' AND a.intentos<3 AND a.actualizado < now()-interval '2 minutes') AS reintentar
           ${binario}
      FROM public.servicio_recordatorios sr
      JOIN public.recordatorios r ON r.id=sr.recordatorio_id
      JOIN public.servicios s ON s.id=sr.servicio_id
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      LEFT JOIN LATERAL (SELECT * FROM public.studio_altares WHERE item=sr.id ORDER BY numero DESC LIMIT 1) a ON true
     WHERE ($1::uuid IS NULL OR sr.id=$1)
       ${soloConFoto ? 'AND (sr.imagen_cliente_url IS NOT NULL OR cardinality(sr.imagenes_cliente_urls)>0)' : ''}
       AND sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
       AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_ingreso >= DATE '2026-06-09'
       AND r.requiere_imagen IS TRUE AND r.solo_nombre IS NOT TRUE AND r.max_fotos>0
       AND (r.nombre ~* '\\maltar\\M' OR r.nombre_cliente ~* '\\maltar\\M')
     ORDER BY (a.estado='EN_COLA') DESC NULLS LAST, s.fecha_limite_entrega NULLS LAST, sr.id`,[id])
  return rows.map(r => {
    const reglas = reglasAltar(r.config,r.diseno)
    const fuente = fuenteAltar(r,reglas)
    const vigente = r.fuente === fuente
    if (vigente && r.estado === 'GENERANDO' && r.reintentar) {
      r.estado = 'ERROR'
      r.motivo = 'La generación anterior se interrumpió.'
      r.reintentar = r.intentos < 3
    }
    const estado = !r.fotos.length ? 'SIN_FOTO' : vigente ? r.estado : reglas.automatico ? 'PENDIENTE' : 'PAUSADO'
    return {r, reglas, fuente, vigente, estado}
  })
}

function resumen({r, vigente, estado}) {
  return {id:r.id, estado, version:vigente ? r.version : null,
    motivo:vigente ? r.motivo : null, informe:vigente ? r.informe : []}
}

// Cada generación tiene su propia prueba y aprobación. El índice único impide
// que dos motores reserven la misma versión y conserva el historial privado.
async function reservar(db, p, manual = false) {
  if (!manual && p.vigente && p.estado === 'EN_COLA') {
    const {rowCount} = await db.query(`UPDATE public.studio_altares SET estado='GENERANDO', actualizado=now()
      WHERE item=$1 AND version=$2 AND estado='EN_COLA'
        AND numero=(SELECT max(numero) FROM public.studio_altares WHERE item=$1)`,[p.r.id,p.r.version])
    return rowCount ? p.r.version : null
  }
  const version = randomUUID()
  const {rowCount} = await db.query(`
    INSERT INTO public.studio_altares (item,numero,fuente,version,intentos,estado)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(item,numero) DO NOTHING`,
    [p.r.id,(p.r.numero || 0)+1,p.fuente,version,p.vigente && !manual ? p.r.intentos+1 : 1,
      manual ? 'EN_COLA' : 'GENERANDO'])
  return rowCount ? version : null
}

async function terminar(db, p, version, elaborar) {
  const inicio = Date.now()
  let resultado
  try {
    resultado = await elaborar(p.r,p.reglas)
  } catch (error) {
    const largo = error.message?.includes('NOMBRE_LARGO')
    resultado = largo
      ? {estado:'BLOQUEADO',motivo:'El nombre no cabe de forma legible. Revisa la ficha antes de imprimir.'}
      : {estado:'ERROR',motivo:'No se completó el PDF. Comprueba la foto y vuelve a intentar.'}
    log('[studio/altar]', p.r.id, error.code || error.name)
  }
  const {estado, informe, motivo, prueba, pdf} = resultado
  await db.query(`UPDATE public.studio_altares SET estado=$3, informe=$4::jsonb, motivo=$5,
    prueba=$6, pdf=$7, duracion_ms=$8, actualizado=now(), aprobado_en=CASE WHEN $3='APROBADO' THEN now() END
    WHERE item=$1 AND version=$2 AND estado='GENERANDO'`,
  [p.r.id,version,estado,JSON.stringify(informe || []),motivo,prueba,pdf,Date.now()-inicio])
  log('[studio/altar]',estado, 'ms', Date.now()-inicio, 'pdf_bytes', pdf?.length || 0)
}

export async function procesarAltares(db = pool, elaborar = elaborarAltar) {
  for (const p of await pedidos(db,null,null,true)) {
    if (!p.r.fotos.length) continue
    if (p.estado !== 'EN_COLA' && (!p.reglas.automatico || (p.vigente && !p.r.reintentar))) continue
    const version = await reservar(db,p)
    if (version) {
      await terminar(db,p,version,elaborar)
      return 1
    }
  }
  return 0
}

// La foto ya está guardada. El aviso solo reduce la espera hasta el próximo sondeo.
export async function despertarAltares(db = pool) {
  try { await db.query('NOTIFY orbit_altar') }
  catch (error) { log('[studio/altar] aviso',error.code || error.name) }
}

export function rutasAltares(app, auth, rol, db = pool) {
  const base = '/studio/altares'
  const coord = rol('ADMIN','COORDINADOR')
  const produccion = rol('ADMIN','COORDINADOR','PRODUCTOR')
  const ruta = (accion, fn) => async (req,res) => {
    res.set('Cache-Control','private, no-store')
    try {
      if (!req.params.id) return res.json((await pedidos(db)).map(resumen))
      if (!uuid.test(req.params.id)) return res.status(400).json({error:'Identificador de altar inválido.'})
      const [p] = await pedidos(db, req.params.id, accion)
      if (!p) return res.status(404).json({error:'Este altar ya no está pendiente en Producción.'})
      if (['pdf','prueba','aprobar'].includes(accion) &&
          (!p.vigente || p.r.version !== (req.body?.version || req.query.version)))
        return res.status(409).json({error:'Cambió el altar. Actualiza y revisa la nueva prueba.'})
      return await fn(p,req,res)
    } catch (e) {
      log('[studio/altar]',accion,e.code || e.name)
      return res.status(503).json({error:'No se pudo consultar el taller de altares. Verifica el servicio y las migraciones de Studio.'})
    }
  }
  app.get(base, auth, coord, ruta('lista'))
  app.get(base+'/:id', auth, produccion, ruta('detalle',(p,req,res) => res.json(resumen(p))))
  app.post(base+'/:id/generar',auth,coord,ruta('generar',async (p,req,res) => {
    if (!p.r.fotos.length || ['APROBADO','GENERANDO','EN_COLA'].includes(p.estado) ||
        (req.body?.version || null) !== resumen(p).version)
      return res.status(409).json({error:'Actualiza la pieza antes de volver a generar.'})
    const version = await reservar(db,p,true)
    if (!version) return res.status(409).json({error:'Otro proceso ya tomó esta versión.'})
    void despertarAltares(db)
    return res.status(202).json({estado:'EN_COLA',version})
  }))
  app.post(base+'/:id/aprobar',auth,coord,ruta('aprobar',async (p,req,res) => {
    const {rowCount} = await db.query(`UPDATE public.studio_altares SET estado='APROBADO',
      aprobado_por=$3, aprobado_en=now(), actualizado=now()
      WHERE item=$1 AND version=$2 AND estado='REVISION'
        AND numero=(SELECT max(numero) FROM public.studio_altares WHERE item=$1)`,[p.r.id,p.r.version,req.personal.id])
    if (!rowCount) return res.status(409).json({error:'Esta prueba ya no está en revisión.'})
    res.json({estado:'APROBADO'})
  }))
  for (const archivo of ['prueba','pdf']) {
    const pdf = archivo==='pdf'
    app.get(base+'/:id/'+archivo,auth,pdf ? produccion : coord,ruta(archivo,(p,req,res) => {
      if (!p.r.binario || (pdf && p.estado!=='APROBADO'))
        return res.status(409).json({error:'La pieza aún no está aprobada para imprimir.'})
      if (pdf) res.set('Content-Disposition',`attachment; filename="altar-${p.r.id}.pdf"`)
      res.type(pdf ? 'application/pdf' : 'image/jpeg').send(p.r.binario)
    }))
  }
}
