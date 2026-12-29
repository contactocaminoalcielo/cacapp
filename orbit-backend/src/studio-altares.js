import { randomUUID, createHash } from 'node:crypto'
import { pool, log } from './db.js'
import { elaborarAltar, fuenteAltar, reglasAltar } from './altar-agentes.js'
import { ajustesValidos } from './altar-foto.js'
import { mesAnioAltar } from './pdf-plantillas/altar.js'
import { imprimirLote } from './altar-lote.js'
import { componerHoja } from './studio-retrato.js'
import { GESTION_STUDIO, IMPRESION_STUDIO, LECTURA_STUDIO } from './studio-permisos.js'

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

// La propia fila del portal es la cola durable. Nunca usar una foto de otro ítem.
async function pedidos(db, id = null, archivo = null, soloConFoto = false) {
  const binario = ['pdf','prueba','original'].includes(archivo) ? ', a.'+archivo+' AS binario' : ''
  const {rows} = await db.query(`
    SELECT sr.id, sr.servicio_id AS servicio, m.id_mascota AS mascota, m.nombre,
           to_char(m.fecha_fallecimiento,'YYYY-MM-DD') AS fecha,
           -- El pedido determina el formato, aunque la foto o la aprobación lleguen después.
           coalesce(sr.created_at < timestamptz '2026-12-22 11:15:00-05',true) AS fecha_completa,
           coalesce(sr.cantidad,1)::int AS cantidad,
           array(SELECT DISTINCT u FROM unnest(array_append(sr.imagenes_cliente_urls,sr.imagen_cliente_url)) u
                 WHERE nullif(u,'') IS NOT NULL ORDER BY u) AS fotos,
           (SELECT o.oferta_id FROM public.oferta_respuestas o WHERE o.servicio_recordatorio_id=sr.id
            AND o.servicio_id=s.id LIMIT 1) AS oferta,
           (SELECT valor FROM public.studio_config WHERE clave='agentes') AS config,
           (SELECT valor->'altar' FROM public.studio_config WHERE clave='disenos') AS diseno,
           a.fuente, a.numero, a.version, a.estado, a.motivo, a.informe, a.intentos,
           a.ajustes, a.foto_clave, a.encuadre, a.original IS NOT NULL AS referencia,
           (a.estado='GENERANDO' AND a.actualizado < now()-interval '5 minutes') OR
           (a.estado='ERROR' AND a.intentos<3 AND a.actualizado < now()-interval '2 minutes') AS reintentar
           ${binario}
      FROM public.servicio_recordatorios sr
      JOIN public.recordatorios r ON r.id=sr.recordatorio_id
      JOIN public.servicios s ON s.id=sr.servicio_id
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      LEFT JOIN LATERAL (SELECT * FROM public.studio_altares WHERE item=sr.id ORDER BY numero DESC LIMIT 1) a ON true
     WHERE ($1::uuid[] IS NULL OR sr.id=ANY($1::uuid[]))
       ${soloConFoto ? 'AND (sr.imagen_cliente_url IS NOT NULL OR cardinality(sr.imagenes_cliente_urls)>0)' : ''}
       AND sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
       AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_ingreso >= DATE '2026-06-09'
       AND r.requiere_imagen IS TRUE AND r.solo_nombre IS NOT TRUE AND r.max_fotos>0
       AND (r.nombre ~* '\\maltar\\M' OR r.nombre_cliente ~* '\\maltar\\M')
     ORDER BY (a.estado='EN_COLA') DESC NULLS LAST, s.fecha_limite_entrega NULLS LAST, sr.id`,[id === null ? null : [id].flat()])
  return rows.map(r => {
    const reglas = reglasAltar(r.config,r.diseno)
    const clave = createHash('sha256').update(JSON.stringify([r.fotos,reglas.estilo])).digest('hex')
    if (r.foto_clave !== clave) r.ajustes = null
    r.foto_clave = clave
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

function etiqueta({id,version,nombre,fecha,cantidad}) {
  return {id, version, nombre, mesAnio:mesAnioAltar(fecha), cantidad}
}

function resumen({r, vigente, estado, reglas}) {
  return {id:r.id, estado, version:vigente ? r.version : null,
    ...(estado==='APROBADO' ? etiqueta(r) : {}),
    estilo:reglas.estilo, referencia:vigente && r.referencia, encuadre:vigente ? r.encuadre : null,
    ajustes:r.ajustes,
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
    INSERT INTO public.studio_altares (item,numero,fuente,version,intentos,estado,ajustes,foto_clave)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(item,numero) DO NOTHING`,
    [p.r.id,(p.r.numero || 0)+1,p.fuente,version,p.vigente && !manual ? p.r.intentos+1 : 1,
      manual ? 'EN_COLA' : 'GENERANDO',p.r.ajustes,p.r.foto_clave])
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
    prueba=$6, pdf=$7, duracion_ms=$8, original=$9, encuadre=$10,
    actualizado=now(), generado_en=now(), aprobado_en=CASE WHEN $3='APROBADO' THEN now() END
    WHERE item=$1 AND version=$2 AND estado='GENERANDO'`,
  [p.r.id,version,estado,JSON.stringify(informe || []),motivo,prueba,pdf,Date.now()-inicio,
    resultado.original,resultado.encuadre])
  log('[studio/altar]',estado, 'ms', Date.now()-inicio, 'pdf_bytes', pdf?.length || 0)
}

export async function procesarAltares(db = pool, elaborar = elaborarAltar) {
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return 0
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

export const tallerAltares = {
  consultar: async (db, id) => (await pedidos(db,id))[0],
  reservar,
  generar: (db, p, version, progreso) => terminar(db,p,version,(r,reglas) =>
    elaborarAltar(r,{...reglas, humana:true},{progreso})),
}

// La foto ya está guardada. El aviso solo reduce la espera hasta el próximo sondeo.
export async function despertarAltares(db = pool) {
  try { await db.query('NOTIFY orbit_altar') }
  catch (error) { log('[studio/altar] aviso',error.code || error.name) }
}

export function rutasAltares(app, auth, rol, db = pool) {
  const base = '/studio/altares'
  const coord = rol(...GESTION_STUDIO)
  const produccion = rol(...IMPRESION_STUDIO)
  const lectura = rol(...LECTURA_STUDIO)
  const ruta = (accion, fn) => async (req,res) => {
    res.set('Cache-Control','private, no-store')
    try {
      if (!req.params.id) return res.json((await pedidos(db)).map(resumen))
      if (!uuid.test(req.params.id)) return res.status(400).json({error:'Identificador de altar inválido.'})
      const [p] = await pedidos(db, req.params.id, accion)
      if (!p) return res.status(404).json({error:'Este altar ya no está pendiente en Producción.'})
      if (['pdf','prueba','original','aprobar'].includes(accion) &&
          (!p.vigente || p.r.version !== (req.body?.version || req.query.version)))
        return res.status(409).json({error:'Cambió el altar. Actualiza y revisa la nueva prueba.'})
      return await fn(p,req,res)
    } catch (e) {
      log('[studio/altar]',accion,e.code || e.name)
      return res.status(503).json({error:'No se pudo consultar el taller de altares. Verifica el servicio y las migraciones de Studio.'})
    }
  }
  app.get(base, auth, lectura, ruta('lista'))
  app.get(base+'/metricas',auth,lectura,async (_req,res) => {
    res.set('Cache-Control','private, no-store')
    try {
      const {rows:[datos]} = await db.query(`
        SELECT pg_total_relation_size('public.studio_altares')::float8 AS bytes,
          count(*) FILTER (WHERE estado IN ('APROBADO','REVISION'))::int AS generados,
          count(*) FILTER (WHERE estado='ERROR')::int AS errores,
          count(*) FILTER (WHERE estado='BLOQUEADO')::int AS bloqueados,
          round(avg(duracion_ms) FILTER (WHERE estado IN ('APROBADO','REVISION'))/1000.0,1)::float8 AS segundos,
          (SELECT json_build_object('memoria',round(memoria_mb),'cpu',round(cpu_porcentaje),
            'activo',actualizado>now()-interval '100 seconds') FROM public.studio_altar_pulso) AS pulso
        FROM public.studio_altares WHERE generado_en >= now()-interval '24 hours'`)
      res.json(datos)
    } catch (e) {
      log('[studio/altar] métricas',e.code || e.name)
      res.status(503).json({error:'No se pudieron cargar los indicadores del altar.'})
    }
  })
  app.get(base+'/:id', auth, lectura, ruta('detalle',(p,req,res) => res.json(resumen(p))))
  app.get(base+'/:id/companeros',auth,produccion,async (req,res) => {
    res.set('Cache-Control','private, no-store')
    if (!uuid.test(req.params.id) || typeof req.query.version!=='string' || !uuid.test(req.query.version))
      return res.status(400).json({error:'Identificador o versión de altar inválidos.'})
    try {
      const aprobados = (await pedidos(db,null,null,true)).filter(p => p.estado==='APROBADO' && p.vigente)
      const primero = aprobados.find(p => p.r.id===req.params.id.toLowerCase())
      if (!primero || primero.r.version!==req.query.version.toLowerCase())
        return res.status(409).json({error:'Cambió el primer altar. Actualiza la lista.'})
      return res.json(aprobados.filter(p => p.r.mascota!==primero.r.mascota).map(p => etiqueta(p.r)))
    } catch (e) {
      log('[studio/altar] compañeros',e.code || e.name)
      return res.status(503).json({error:'No se pudieron consultar los altares aprobados.'})
    }
  })
  let componiendo = false
  app.post(base+'/lote',auth,produccion,async (req,res) => {
    res.set('Cache-Control','private, no-store')
    const items = req.body?.items
    const valido = v => typeof v==='string' && uuid.test(v)
    if (!Array.isArray(items) || items.length!==2 || !items.every(i => valido(i?.id) && valido(i?.version)) ||
        items[0].id.toLowerCase()===items[1].id.toLowerCase())
      return res.status(400).json({error:'Selecciona dos altares distintos con sus versiones.'})
    if (componiendo) return res.status(503).json({error:'Se está preparando otra hoja. Inténtalo en unos segundos.'})
    componiendo = true
    try {
      // Una sola lectura de las dos versiones. No se regenera ni se cambia la cola.
      const ids = items.map(i => i.id.toLowerCase())
      const actuales = await pedidos(db,ids,'pdf')
      const par = ids.map(id => actuales.find(p => p.r.id===id))
      if (par.some((p,i) => !p?.vigente || p.estado!=='APROBADO' || !p.r.binario ||
          p.r.version!==items[i].version.toLowerCase()))
        return res.status(409).json({error:'Alguno de los altares cambió o ya no está aprobado. Actualiza la lista.'})
      if (par[0].r.mascota===par[1].r.mascota)
        return res.status(409).json({error:'Elige dos mascotas distintas.'})
      const pdf = await componerHoja(()=>imprimirLote(par.map(p => p.r.binario)))
      if (!pdf) return res.status(503).json({error:'Studio está preparando otra pieza. Intenta la hoja cuando termine.'})
      res.set('Content-Disposition','attachment; filename="altares-2.pdf"')
      return res.type('application/pdf').send(pdf)
    } catch (e) {
      log('[studio/altar] lote',e.code || e.name)
      return res.status(503).json({error:'No se pudo preparar la hoja. Las descargas individuales siguen disponibles.'})
    } finally { componiendo = false }
  })
  app.post(base+'/:id/generar',auth,coord,ruta('generar',async (p,req,res) => {
    if (!p.r.fotos.length || ['APROBADO','GENERANDO','EN_COLA'].includes(p.estado) ||
        (req.body?.version || null) !== resumen(p).version)
      return res.status(409).json({error:'Actualiza la pieza antes de volver a generar.'})
    if (req.body?.ajustes !== undefined) {
      if (p.estado!=='REVISION' || !p.vigente || !ajustesValidos(req.body.ajustes))
        return res.status(400).json({error:'Revisa los ajustes y la versión de la prueba.'})
      p.r.ajustes = req.body.ajustes
    }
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
  for (const archivo of ['prueba','pdf','original']) {
    const pdf = archivo==='pdf'
    app.get(base+'/:id/'+archivo,auth,pdf ? produccion : lectura,ruta(archivo,(p,req,res) => {
      if (!p.r.binario || (pdf && p.estado!=='APROBADO'))
        return res.status(409).json({error:'La pieza aún no está aprobada para imprimir.'})
      if (pdf) res.set('Content-Disposition',`attachment; filename="altar-${p.r.id}.pdf"`)
      res.type(pdf ? 'application/pdf' : 'image/jpeg').send(p.r.binario)
    }))
  }
}
