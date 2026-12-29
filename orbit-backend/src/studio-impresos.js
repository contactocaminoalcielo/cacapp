import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { pool, log } from './db.js'
import { solicitarPrueba, sqlUrgente } from './studio-solicitud.js'
import { reglasRetrato, leerRetrato, componerHoja } from './studio-retrato.js'
import { buscarAlternativas, buscarAlternativasLote } from './impresos/fuentes.js'
import { catalogo, firmaCatalogo } from './impresos/sustituciones.js'
import { ajustesValidos, elaborarImpreso, fondoPostal } from './impresos/motor.js'
import { lotePines, lotePostales } from './impresos/pdf.js'
import { SQL_PIN } from './impresos/tipo-pin.js'
import { PIN } from './impresos/pin.js'
import { GESTION_STUDIO, IMPRESION_STUDIO, LECTURA_STUDIO } from './studio-permisos.js'

const uuid = s => typeof s==='string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s)
const clave = datos => createHash('sha256').update(JSON.stringify(datos)).digest('hex')
const MAX_LOTE = 40*1024*1024

// El primer campo del portal también aparece en la lista. Conservar los
// índices de origen para que cada posición se pueda editar tras la selección.
async function pedidos(db,ids=null,accion='lista') {
  const archivo = {
    pdf:', t.pdf AS binario',
    prueba:', t.prueba AS binario',
    lote:', CASE WHEN sum(octet_length(t.pdf)) OVER () <= '+MAX_LOTE+' THEN t.pdf END AS binario',
  }[accion] || ''
  const {rows} = await db.query(`
    SELECT sr.id,sr.servicio_id AS servicio,m.id_mascota AS mascota,m.nombre,
      CASE WHEN ${SQL_PIN} THEN 'pin'
           WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\mpostal(es)?\\M'
           THEN 'postales' ELSE 'afiche' END AS pieza,
      coalesce(sr.cantidad,1)::int AS cantidad,r.max_fotos,
      sr.imagen_cliente_url AS primera,sr.imagenes_cliente_urls AS urls,
      (SELECT oferta_id FROM public.oferta_respuestas o WHERE o.servicio_recordatorio_id=sr.id
        AND o.servicio_id=s.id LIMIT 1) AS oferta,
      ARRAY(SELECT DISTINCT l.url_nueva FROM public.produccion_imagen_log l
        JOIN public.servicio_recordatorios otro ON otro.servicio_id=s.id AND otro.id<>sr.id
        WHERE l.servicio_recordatorio_id=sr.id AND l.servicio_id=s.id AND l.cambiado_por IS NOT NULL
          AND otro.origen IS DISTINCT FROM 'REMOVIDO' AND otro.estado<>'NA'
          AND (l.url_nueva=otro.imagen_cliente_url OR l.url_nueva=ANY(otro.imagenes_cliente_urls))
          AND (l.url_nueva=sr.imagen_cliente_url OR l.url_nueva=ANY(sr.imagenes_cliente_urls))
        ORDER BY l.url_nueva) AS reutilizadas,
      (SELECT valor FROM public.studio_config WHERE clave='agentes') AS config,
      t.numero,t.version,t.fuente,t.foto_clave,t.estado,t.intentos,t.ajustes,t.encuadres,t.informe,t.motivo,
      ${sqlUrgente('t')} AS urgente,
      t.estado='GENERANDO' AND t.actualizado<now()-interval '20 minutes' AS interrumpido,
      t.estado='ERROR' AND t.actualizado<now()-interval '2 minutes' AS reintentar
      ${archivo}
    FROM public.servicio_recordatorios sr
    JOIN public.servicios s ON s.id=sr.servicio_id
    JOIN public.recordatorios r ON r.id=sr.recordatorio_id
    JOIN public.mascotas m ON m.id_mascota=s.mascota_id
    LEFT JOIN LATERAL (SELECT * FROM public.studio_impresos WHERE item=sr.id ORDER BY numero DESC LIMIT 1) t ON true
    WHERE ($1::uuid[] IS NULL OR sr.id=ANY($1))
      AND sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
      AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_ingreso >= DATE '2026-06-09'
      AND r.requiere_imagen IS TRUE AND r.solo_nombre IS NOT TRUE AND r.max_fotos>0
      AND (${SQL_PIN} OR concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\m(postal(es)?|afiches?)\\M')
      AND concat_ws(' ',r.nombre,r.nombre_cliente) !~* 'photo\\s*book|fotolibro|foto aventura|álbum|album|\\m(altar|memo\\s*pets?)\\M'
      AND coalesce(r.nombre,'') !~* 'memorial|short|video|youtube'
    ORDER BY (t.estado='EN_COLA') DESC NULLS LAST,s.fecha_limite_entrega NULLS LAST,sr.id`,[ids])

  // El origen externo se comprueba en bloque para las pruebas que lo usan.
  // Las demás solo buscan fotos si el análisis encuentra un recorte.
  const consulta = rows.filter(r=>r.pieza!=='pin' && (r.encuadres?.some(e=>e.sustitucion) ||
    (r.estado==='REVISION' && !r.ajustes && r.informe?.[0]?.pendientes)))
  for (const r of rows) {
    r.fotos = (r.urls || []).filter(Boolean)
    if (!r.fotos.length && r.primera) r.fotos.push(r.primera)
    if (r.pieza==='pin') {
      // Una foto elegida por línea. Las copias se indican en cantidad.
      r.fotos = [...new Set(r.fotos)]
      r.max_fotos = 1
    }
  }
  const otras=consulta.length ? await buscarAlternativasLote(db,consulta) : new Map()
  return rows.map(r => {
    // El plan registra las dos postales físicas. Algunos adicionales guardan
    // una unidad del mismo producto «Dos postales». Ambos son una sola pareja.
    const cantidadPedido = r.cantidad
    if (r.pieza==='postales') r.cantidad = Math.ceil(cantidadPedido/2)
    if (r.pieza!=='pin') r.buscarAlternativas=()=>otras.get(r.id) ?? buscarAlternativas(db,r)
    if (otras.has(r.id)) r.catalogo=catalogo(r,otras.get(r.id))
    const reglas = reglasRetrato(r.config)
    const fotos = clave(r.pieza==='pin' ? ['pin',PIN.version,r.fotos] : [r.pieza,r.fotos])
    const retirada=r.encuadres?.some(e=>e.sustitucion &&
      !r.catalogo?.some(f=>f.huella===e.sustitucion.huella))
    const nuevas=r.estado==='REVISION' && !r.ajustes && r.informe?.[0]?.pendientes &&
      r.informe[0].pendientes!==firmaCatalogo(r.catalogo)
    if (r.foto_clave!==fotos || retirada) {
      r.ajustes=null
      r.encuadres=null
    }
    const fuente = clave(['impresos-v2',r.id,r.servicio,r.mascota,r.nombre,cantidadPedido,
      r.max_fotos,fotos,r.primera,r.oferta,r.reutilizadas,reglas.equipo,reglas.humana])
    const vigente = r.fuente===fuente && !retirada && !nuevas
    if (r.interrumpido) {
      r.estado='ERROR'
      r.motivo='Se interrumpió la generación.'
      r.reintentar=true
    }
    const estado = r.fotos.length<r.max_fotos ? 'SIN_FOTO' : vigente ? r.estado : reglas.automatico ? 'PENDIENTE' : 'PAUSADO'
    return {r,reglas,fuente,fotos,vigente,estado}
  })
}

function resumen({r,estado,vigente}) {
  return {id:r.id,mascota:r.mascota,pieza:r.pieza,nombre:r.nombre,cantidad:r.cantidad,estado,version:vigente ? r.version : null,
    ...(estado==='EN_COLA' ? {urgente:r.urgente} : {}),
    recibidas:r.fotos.length,esperadas:r.max_fotos,fondo:fondoPostal(r),ajustes:r.ajustes,
    encuadres:vigente && r.encuadres ? r.encuadres.map(e=>{
      if (!e.sustitucion) return e
      const {huella,...sustitucion}=e.sustitucion
      return {...e,sustitucion}
    }) : null,
    informe:vigente ? r.informe.map(({pendientes,...info})=>info) : [],motivo:vigente ? r.motivo : null}
}

async function reservar(db,{r,fuente,fotos,vigente,estado},manual=false) {
  if (!manual && estado==='EN_COLA') {
    const {rowCount} = await db.query(`UPDATE public.studio_impresos SET estado='GENERANDO',actualizado=now()
      WHERE item=$1 AND version=$2 AND estado='EN_COLA'
      AND numero=(SELECT max(numero) FROM public.studio_impresos WHERE item=$1)`,[r.id,r.version])
    return rowCount ? r.version : null
  }
  const version = randomUUID()
  const referencias = r.ajustes ? r.encuadres?.filter(e=>e.sustitucion &&
    r.ajustes.fotos.some((a,i)=>!a.original && (a.indice ?? i%r.fotos.length)===e.indice))
    .map(({indice,sustitucion})=>({indice,sustitucion})) : null
  const {rowCount} = await db.query(`
    INSERT INTO public.studio_impresos(item,numero,version,fuente,foto_clave,estado,ajustes,intentos,encuadres)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) ON CONFLICT(item,numero) DO NOTHING`,
    [r.id,(r.numero || 0)+1,version,fuente,fotos,manual ? 'EN_COLA' : 'GENERANDO',r.ajustes,
      vigente && !manual ? r.intentos+1 : 1,referencias?.length ? JSON.stringify(referencias) : null])
  return rowCount ? version : null
}

export async function procesarImpresos(db=pool, elaborar=elaborarImpreso) {
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return 0
  for (const pedido of await pedidos(db)) {
    const {r,reglas,estado} = pedido
    if (estado!=='EN_COLA' && !(reglas.automatico &&
        (estado==='PENDIENTE' || (estado==='ERROR' && r.reintentar && r.intentos<3)))) continue
    const version = await reservar(db,pedido)
    if (!version) continue
    await terminar(db,pedido,version,elaborar)
    return 1
  }
  return 0
}

async function terminar(db,{r,reglas},version,elaborar) {
    const inicio = Date.now()
    let salida
    try {
      salida = await elaborar(r,reglas)
    } catch (e) {
      log('[studio/impresos] generar',e.code || e.name)
      salida = {estado:'ERROR',motivo:'No se pudo preparar el PDF. Comprueba las fotos y vuelve a intentar.'}
    }
    await db.query(`UPDATE public.studio_impresos SET estado=$3,informe=$4::jsonb,motivo=$5,
      pdf=$6,prueba=$7,encuadres=coalesce($8::jsonb,encuadres),duracion_ms=$9,actualizado=now(),
      aprobado_en=CASE WHEN $3='APROBADO' THEN now() END
      WHERE item=$1 AND version=$2 AND estado='GENERANDO'`,
      [r.id,version,salida.estado,JSON.stringify(salida.informe || []),salida.motivo,salida.pdf,salida.prueba,
        salida.encuadres ? JSON.stringify(salida.encuadres) : null,Date.now()-inicio])
}

export const tallerImpresos = {
  consultar: async (db, id) => (await pedidos(db,[id]))[0],
  reservar,
  generar: (db, p, version, progreso) => terminar(db,p,version,(r,reglas) =>
    elaborarImpreso(r,{...reglas, humana:true},{progreso})),
}

export function rutasImpresos(app,auth,rol,db=pool,deps={}) {
  const base = '/studio/impresos'
  const taller = rol(...GESTION_STUDIO)
  const produccion = rol(...IMPRESION_STUDIO)
  const lectura = rol(...LECTURA_STUDIO)
  const cambio = res => res.status(409).json({error:'Cambió el pedido. Actualiza y revisa la versión vigente.'})
  const ruta = (accion,fn) => async (req,res) => {
    res.set('Cache-Control','private, no-store')
    try {
      if (!req.params.id) return await fn(null,req,res)
      if (!uuid(req.params.id)) return res.status(400).json({error:'Identificador inválido.'})
      const [p] = await pedidos(db,[req.params.id],accion)
      if (!p) return res.status(404).json({error:'El pedido ya no está pendiente en Producción.'})
      if (accion!=='detalle') {
        const version = req.method==='POST' ? req.body?.version : req.query.version
        if ((accion!=='generar' && !p.vigente) || (version ?? null)!==resumen(p).version) return cambio(res)
      }
      return await fn(p,req,res)
    } catch (e) {
      log('[studio/impresos]',accion,e.code || e.name)
      return res.status(503).json({error:'No se pudo completar la operación en el taller de impresos.'})
    }
  }
  app.get(base,auth,lectura,ruta('lista',async (_p,_req,res)=>res.json((await pedidos(db)).map(resumen))))
  app.get(base+'/postales/disponibles',auth,produccion,ruta('disponibles',async (_p,req,res)=>{
    const revisar = GESTION_STUDIO.includes(req.personal.rol)
    const lista = (await pedidos(db)).filter(({r,estado})=>r.pieza==='postales' &&
      (estado==='APROBADO' || (revisar && estado==='REVISION')))
    res.json(lista.map(({r,estado})=>({
      id:r.id,version:r.version,pieza:r.pieza,nombre:r.nombre,mascota:r.mascota,
      cantidad:r.cantidad,fondo:fondoPostal(r),estado,
    })))
  }))
  app.get(base+'/:id',auth,lectura,ruta('detalle',(p,_req,res)=>res.json(resumen(p))))
  app.post(base+'/:id/generar',auth,taller,ruta('generar',async (p,req,res)=>{
    if (!['PAUSADO','PENDIENTE','ERROR','BLOQUEADO','REVISION','EN_COLA'].includes(p.estado)) return cambio(res)
    if (req.body?.ajustes!==undefined) {
      if (p.estado!=='REVISION' || !ajustesValidos(req.body.ajustes,p.r))
        return res.status(400).json({error:'Revisa los ajustes de las fotos.'})
      p.r.ajustes = req.body.ajustes
    }
    if (p.r.pieza==='pin' && p.estado==='BLOQUEADO') p.r.ajustes=null
    const tipo = {postales:'POSTAL', afiche:'AFICHE', pin:'PIN'}[p.r.pieza]
    return solicitarPrueba(db,p,tipo,reservar,req,res)
  }))
  app.post(base+'/:id/aprobar',auth,taller,ruta('aprobar',async (p,req,res)=>{
    const {rowCount} = await db.query(`UPDATE public.studio_impresos SET estado='APROBADO',
      aprobado_por=$3,aprobado_en=now()
      WHERE item=$1 AND version=$2 AND estado='REVISION'
        AND numero=(SELECT max(numero) FROM public.studio_impresos WHERE item=$1)`,
      [p.r.id,p.r.version,req.personal.id])
    return rowCount ? res.json({estado:'APROBADO'}) : cambio(res)
  }))
  app.get(base+'/:id/prueba',auth,lectura,ruta('prueba',(p,_req,res)=>{
    if (!p.r.binario) return cambio(res)
    res.type('image/jpeg').send(p.r.binario)
  }))
  app.get(base+'/:id/foto',auth,taller,ruta('foto',async (p,req,res)=>{
    if (p.estado!=='REVISION') return cambio(res)
    const {indice}=req.query
    if (typeof indice!=='string' || !/^\d{1,3}$/.test(indice)) return res.status(400).json({error:'Índice de foto inválido.'})
    const ref=p.r.encuadres.find(e=>e.indice===Number(indice))?.sustitucion
    const origen=ref && p.r.catalogo?.find(f=>f.huella===ref.huella)
    if (!origen) return cambio(res)
    const bytes=await leerRetrato({fotos:[origen.url]},deps)
    if (!bytes) return cambio(res)
    const foto=await sharp(bytes,{limitInputPixels:40000000}).rotate()
      .resize(1200,1200,{fit:'inside',withoutEnlargement:true}).jpeg({quality:90}).toBuffer()
    res.type('image/jpeg').send(foto)
  }))
  app.get(base+'/:id/pdf',auth,produccion,ruta('pdf',(p,_req,res)=>{
    if (p.estado!=='APROBADO' || !p.r.binario) return cambio(res)
    res.set('Content-Disposition','attachment; filename="'+p.r.pieza+'-'+p.r.id+'.pdf"')
    res.type('application/pdf').send(p.r.binario)
  }))

  let ocupado=false
  app.post(base+'/pines/hoja',auth,produccion,ruta('pines',async (_p,req,res)=>{
    const items = req.body?.items
    if (!Array.isArray(items) || Object.keys(req.body).some(k=>k!=='items') || !items.length || items.length>40 ||
        !items.every(i=>uuid(i?.id) && uuid(i.version) && Number.isInteger(i.copias) && i.copias>0 &&
          Object.keys(i).every(k=>['id','version','copias'].includes(k))) ||
        new Set(items.map(i=>i.id.toLowerCase())).size!==items.length ||
        items.reduce((n,i)=>n+i.copias,0)>40)
      return res.status(400).json({error:'Elige pedidos distintos y de 1 a 40 pines por PDF.'})
    if (ocupado) return res.status(503).json({error:'Hay otro lote en preparación. Inténtalo en unos segundos.'})
    ocupado=true
    try {
      const actuales = await pedidos(db,items.map(i=>i.id),'lote')
      const lote = items.map(i=>actuales.find(p=>p.r.id===i.id.toLowerCase()))
      if (lote.some((p,i)=>!p || p.r.pieza!=='pin' || p.r.version!==items[i].version ||
          p.estado!=='APROBADO')) return cambio(res)
      if (lote.some((p,i)=>items[i].copias>p.r.cantidad))
        return res.status(400).json({error:'La cantidad supera los pines del pedido.'})
      const piezas = lote.map(({r},i)=>({binario:r.binario,cantidad:items[i].copias}))
      if (piezas.some(p=>!p.binario)) return res.status(413).json({error:'El lote supera los 40 MB. Elige menos pedidos.'})
      const pdf = await componerHoja(()=>lotePines(piezas))
      if (!pdf) return res.status(503).json({error:'Studio está preparando otra pieza. Intenta la hoja cuando termine.'})
      if (pdf.length>MAX_LOTE) return res.status(413).json({error:'El PDF supera los 40 MB. Elige menos pedidos.'})
      res.set('Content-Disposition','attachment; filename="pines-esperanza.pdf"')
      res.type('application/pdf').send(pdf)
    } finally { ocupado=false }
  }))

  // El lote histórico mantiene todas las copias. Una hoja usa solo las parejas
  // elegidas, con un máximo de cuatro filas y dos postales por fila.
  const agrupar = hoja => ruta(hoja ? 'hoja' : 'lote',async (_p,req,res)=>{
    const items = req.body?.items
    const prueba = hoja && req.body?.prueba
    if (hoja && (typeof prueba!=='boolean' || Object.keys(req.body).some(k=>!['items','prueba'].includes(k))))
      return res.status(400).json({error:'Indica si deseas una prueba o una hoja de impresión.'})
    if (prueba && !GESTION_STUDIO.includes(req.personal.rol))
      return res.status(403).json({error:'Solo el taller puede descargar pruebas.'})
    if (!Array.isArray(items) || items.length<(hoja ? 1 : 2) || items.length>4 ||
        !items.every(i=>uuid(i?.id) && uuid(i.version)) || new Set(items.map(i=>i.id.toLowerCase())).size!==items.length)
      return res.status(400).json({error:hoja ? 'Elige de una a cuatro mascotas distintas.' : 'Elige de dos a cuatro pedidos distintos de postales.'})
    if (hoja && (items.some(i=>!Number.isInteger(i.cantidad) || i.cantidad<1 ||
        Object.keys(i).some(k=>!['id','version','cantidad'].includes(k))) || items.reduce((n,i)=>n+i.cantidad,0)>4))
      return res.status(400).json({error:'La hoja A3 admite de una a cuatro parejas de postales.'})
    if (ocupado) return res.status(503).json({error:'Hay otro lote en preparación. Inténtalo en unos segundos.'})
    ocupado=true
    try {
      const actuales = await pedidos(db,items.map(i=>i.id),'lote')
      const lote = items.map(i=>actuales.find(p=>p.r.id===i.id.toLowerCase()))
      if (lote.some((p,i)=>!p || p.r.pieza!=='postales' || p.r.version!==items[i].version ||
          (p.estado!=='APROBADO' && !(prueba && p.estado==='REVISION'))))
        return cambio(res)
      if (hoja && new Set(lote.map(p=>p.r.mascota)).size!==items.length)
        return res.status(400).json({error:'Elige un solo pedido por mascota.'})
      if (hoja && lote.some((p,i)=>items[i].cantidad>p.r.cantidad))
        return res.status(400).json({error:'La cantidad supera las parejas del pedido.'})
      const filas = lote.map(({r},i)=>({binario:r.binario,cantidad:hoja ? items[i].cantidad : r.cantidad}))
      if (filas.some(f=>!f.binario) || filas.reduce((n,f)=>n+f.cantidad,0)>40)
        return res.status(413).json({error:'Divide el lote en grupos de hasta 40 parejas y 40 MB.'})
      const pdf = await componerHoja(()=>lotePostales(filas,{prueba}))
      if (!pdf) return res.status(503).json({error:'Studio está preparando otra pieza. Intenta la hoja cuando termine.'})
      if (hoja && pdf.length>MAX_LOTE) return res.status(413).json({error:'La hoja supera los 40 MB. Elige menos pedidos.'})
      res.set('Content-Disposition',prueba ? 'attachment; filename="postales-prueba.pdf"' : 'attachment; filename="postales.pdf"')
      res.type('application/pdf').send(pdf)
    } finally { ocupado=false }
  })
  app.post(base+'/lote',auth,produccion,agrupar(false))
  app.post(base+'/postales/hoja',auth,produccion,agrupar(true))
}
