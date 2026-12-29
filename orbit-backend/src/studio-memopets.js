import { createHash, randomUUID } from 'node:crypto'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp from 'sharp'
import { restantes } from '../memorial/noche.mjs'
import { pool, log } from './db.js'
import { despertarAltares } from './studio-altares.js'
import { componerHoja } from './studio-retrato.js'
import { GESTION_STUDIO, IMPRESION_STUDIO, LECTURA_STUDIO } from './studio-permisos.js'
import { VERSION_MOLDE, colocarFoto, ANCHO, ALTO, FOTO_ANCHO, FOTO_ALTO } from './memopet-geometria.js'
import { MAX_COPIAS } from './memopet-hoja.js'
import {
  ajustesMemopetValidos, elaborarMemopet, fuenteMemopet, imprimirLoteMemopets, reglasMemopet,
} from './memopet.js'

const uuid = s => typeof s === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(s)
const MAX_BYTES_LOTE = 40 * 1024 * 1024

// El mismo reloj del Photobook, de 22:00 a 06:00 en Bogotá. Un retrato
// iniciado durante el turno puede terminar después de las seis.
export function enTurnoMemopet(ahora = Date.now()) {
  return restantes(ahora) > 0
}

// El contacto es el de la familia que recibe la solicitud de fotos.
// Solo se quita el prefijo colombiano si quedan los diez dígitos nacionales.
function contacto(...numeros) {
  for (const valor of numeros) {
    const n = String(valor || '').trim().replace(/[\s().-]/g,'')
    if (/^\+?57\d{10}$/.test(n)) return n.slice(-10)
    if (/^\+?\d{7,15}$/.test(n)) return n
  }
  return null
}

// La misma cola que ve Studio, con el último trabajo y los datos actuales de
// la ficha. El portal, las ofertas aceptadas y los reemplazos convergen aquí.
// Para reutilizar una foto (migr. 220), se exige trazabilidad en Producción y
// que figure en otra línea del propio servicio. El motor valida además la URL.
async function pedidos(db, { ids = null, archivo, soloConFoto = false, soloManuales = false } = {}) {
  let binario = ''
  if (archivo === 'lote') {
    // Limitar el peso antes de transferir a Node y componer en memoria.
    binario = `, CASE WHEN sum(octet_length(t.pdf)) OVER () <= ${MAX_BYTES_LOTE} THEN t.pdf END AS binario`
  } else if (ids?.length===1 && (archivo === 'miniatura' || archivo === 'prueba')) {
    // Elegir una sola fuente para la pieza consultada e indicar al lector
    // si debe extraer el JPEG del PDF o usar directamente la referencia.
    const corregida = "t.encuadre ?| ARRAY['iluminacion','nitidez']"
    const foto = `CASE WHEN ${corregida} THEN t.pdf ELSE t.original END`
    const disponible = archivo === 'miniatura' ? `CASE WHEN t.estado='APROBADO' THEN ${foto} END` : foto
    binario = `, ${corregida} AS corregida, ${disponible} AS binario`
  } else if (archivo === 'original') {
    binario = ', t.original AS binario'
  } else if (archivo === 'pdf') {
    binario = ", CASE WHEN t.estado='APROBADO' THEN t.pdf END AS binario"
  }
  const {rows} = await db.query(`
    SELECT sr.id, s.id AS servicio, m.id_mascota AS mascota, m.nombre, c.whatsapp, c.telefono,
           coalesce(sr.cantidad,1)::int AS cantidad,
           array(SELECT DISTINCT u FROM unnest(array_append(sr.imagenes_cliente_urls,sr.imagen_cliente_url)) u
                 WHERE nullif(u,'') IS NOT NULL ORDER BY u) AS fotos,
           (SELECT o.oferta_id FROM public.oferta_respuestas o
             WHERE o.servicio_recordatorio_id=sr.id AND o.servicio_id=s.id LIMIT 1) AS oferta,
           EXISTS (SELECT 1 FROM public.produccion_imagen_log l
                    JOIN public.servicio_recordatorios origen ON origen.servicio_id=s.id AND origen.id<>sr.id
                   WHERE l.servicio_recordatorio_id=sr.id AND l.servicio_id=s.id AND l.cambiado_por IS NOT NULL
                     AND l.url_nueva=coalesce(sr.imagen_cliente_url,sr.imagenes_cliente_urls[1])
                     AND origen.origen IS DISTINCT FROM 'REMOVIDO' AND origen.estado<>'NA'
                     AND (l.url_nueva=origen.imagen_cliente_url OR l.url_nueva=ANY(origen.imagenes_cliente_urls))
           ) AS reutilizada,
           (SELECT valor FROM public.studio_config WHERE clave='agentes') AS config,
           t.numero, t.version, t.fuente, t.foto_clave, t.estado, t.ajustes, t.encuadre,
           t.motivo, t.informe, t.intentos,
           (t.estado='GENERANDO' AND t.actualizado < now()-interval '5 minutes') AS interrumpido,
           (t.estado='ERROR' AND t.actualizado < now()-interval '2 minutes') AS reintentar
           ${binario}
      FROM public.servicio_recordatorios sr
      JOIN public.recordatorios r ON r.id=sr.recordatorio_id
      JOIN public.servicios s ON s.id=sr.servicio_id
      JOIN public.mascotas m ON m.id_mascota=s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente=m.cliente_id
      LEFT JOIN LATERAL (SELECT * FROM public.studio_memopets WHERE item=sr.id ORDER BY numero DESC LIMIT 1) t ON true
     WHERE ($1::uuid[] IS NULL OR sr.id=ANY($1::uuid[]))
       ${soloManuales ? "AND t.estado='EN_COLA'" : ''}
       ${soloConFoto ? 'AND (sr.imagen_cliente_url IS NOT NULL OR cardinality(sr.imagenes_cliente_urls)>0)' : ''}
       AND sr.estado IN ('PENDIENTE','EN_PROCESO') AND sr.origen IS DISTINCT FROM 'REMOVIDO'
       AND s.estado NOT IN ('CANCELADO','ENTREGADO') AND s.fecha_ingreso >= DATE '2026-06-09'
       AND r.requiere_imagen IS TRUE AND r.solo_nombre IS NOT TRUE AND r.max_fotos>0
       AND (r.nombre ~* '\\mmemo\\s*pets?\\M' OR r.nombre_cliente ~* '\\mmemo\\s*pets?\\M')
     ORDER BY (t.estado='EN_COLA') DESC NULLS LAST, s.fecha_limite_entrega NULLS LAST, sr.id`, [ids])

  return rows.map(r => {
    r.contacto = contacto(r.whatsapp,r.telefono)
    const reglas = reglasMemopet(r.config)
    const clave = createHash('sha256').update(JSON.stringify([VERSION_MOLDE,r.fotos])).digest('hex')
    if (r.foto_clave !== clave) r.ajustes = null
    r.foto_clave = clave
    // Lo que el equipo ya aprobó con el encuadre anterior sigue aprobado.
    const vigente = r.fuente === fuenteMemopet(r,reglas) ||
      (r.estado==='APROBADO' && r.fuente === fuenteMemopet(r,reglas,'encuadre-auto-v3'))
    if (r.interrumpido) {
      r.estado = 'ERROR'
      r.motivo = 'La generación anterior se interrumpió.'
      r.reintentar = true
    }
    const estado = !r.fotos.length ? 'SIN_FOTO' : vigente ? r.estado : reglas.automatico ? 'PENDIENTE' : 'PAUSADO'
    return {r, reglas, vigente, estado}
  })
}

function resumen({r, vigente, estado}, rol) {
  const {modo,x,y,zoom} = r.ajustes || {}
  return {
    id:r.id, version:vigente ? r.version : null, estado,
    nombre:r.nombre, ...(IMPRESION_STUDIO.includes(rol) ? {contacto:r.contacto} : {}),
    cantidad:r.cantidad, ajustes:r.ajustes ? {modo,x,y,zoom} : null,
    encuadre:vigente ? r.encuadre : null, motivo:vigente ? r.motivo : null, informe:vigente ? r.informe : [],
  }
}

// Cada ajuste y reintento tiene una versión nueva. La clave (item,numero)
// impide reclamar dos veces el mismo trabajo incluso con lectores simultáneos.
async function reservar(db, {r, reglas, vigente, estado}, manual = false) {
  if (!manual && estado === 'EN_COLA') {
    const {rowCount} = await db.query(`UPDATE public.studio_memopets SET estado='GENERANDO', actualizado=now()
      WHERE item=$1 AND version=$2 AND estado='EN_COLA'
      AND numero=(SELECT max(numero) FROM public.studio_memopets WHERE item=$1)`,[r.id,r.version])
    return rowCount ? r.version : null
  }
  const version = randomUUID()
  const {rowCount} = await db.query(`
    INSERT INTO public.studio_memopets (item,numero,fuente,version,intentos,estado,ajustes,foto_clave)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(item,numero) DO NOTHING`,
    [r.id,(r.numero || 0)+1,fuenteMemopet(r,reglas),version,vigente && !manual ? r.intentos+1 : 1,
      manual ? 'EN_COLA' : 'GENERANDO',r.ajustes,r.foto_clave])
  return rowCount ? version : null
}

export async function procesarMemopets(db = pool, elaborar = elaborarMemopet, ahora = Date.now) {
  if (process.env.STUDIO_NOCHE_UNICA === 'true') return 0
  // EN_COLA corresponde a una solicitud explícita de Studio, incluso con el
  // piloto pausado. El horario del piloto se vuelve a comprobar al reservar.
  const soloManuales = !enTurnoMemopet(ahora())
  for (const p of await pedidos(db,{soloConFoto:true, soloManuales})) {
    const {r, reglas, estado, vigente} = p
    if (estado !== 'EN_COLA') {
      const reintento = vigente && r.reintentar && r.intentos < 3
      if (!reglas.automatico || (estado !== 'PENDIENTE' && !reintento) || !enTurnoMemopet(ahora())) continue
    }
    const version = await reservar(db,p)
    if (!version) continue
    await terminar(db,p,version,elaborar)
    return 1
  }
  return 0
}

async function terminar(db,{r,reglas},version,elaborar) {
    const inicio = Date.now()
    let resultado
    try {
      resultado = await elaborar(r,reglas)
    } catch (e) {
      log('[studio/memopet] generar', e.code || e.name)
      resultado = {estado:'ERROR',motivo:'No se completó el PDF. Comprueba la foto y vuelve a intentar.'}
    }
    await db.query(`UPDATE public.studio_memopets SET estado=$3, informe=$4::jsonb, motivo=$5,
      pdf=$6, original=$7, encuadre=$8, duracion_ms=$9, actualizado=now(),
      aprobado_en=CASE WHEN $3='APROBADO' THEN now() END
      WHERE item=$1 AND version=$2 AND estado='GENERANDO'`,
    [r.id,version,resultado.estado,JSON.stringify(resultado.informe || []),resultado.motivo,
      resultado.pdf,resultado.original,resultado.encuadre,Date.now()-inicio])
}

export const tallerMemopets = {
  consultar: async (db, id) => (await pedidos(db,{ids:[id]}))[0],
  reservar,
  generar: (db, p, version, progreso) => terminar(db,p,version,(r,reglas) =>
    elaborarMemopet(r,{...reglas, humana:true},{progreso})),
}

// Todas las copias reutilizan el mismo JPEG. Extraerlo conserva el ajuste
// exacto de la impresión sin aplicar de nuevo la corrección a la referencia.
async function fotoPrueba({binario,corregida}) {
  if (!corregida) return binario
  const doc = await PDFDocument.load(binario,{updateMetadata:false})
  const imagenes = doc.context.enumerateIndirectObjects().map(([,o])=>o)
    .filter(o=>o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))===PDFName.of('Image'))
  if (imagenes.length!==1 || imagenes[0].dict.get(PDFName.of('Filter'))!==PDFName.of('DCTDecode'))
    throw Error('FORMATO_MEMOPET')
  return sharp(imagenes[0].getContents()).resize(1152,1152,{fit:'inside',withoutEnlargement:true})
    .jpeg({quality:91}).toBuffer()
}

// La miniatura del armado de hojas solo incluye el recorte aprobado.
async function miniatura(r) {
  const {x,y,ancho,alto} = colocarFoto(r.encuadre)
  const imagen = sharp(await fotoPrueba(r))
  const {width,height} = await imagen.metadata()
  const izquierda = Math.max(0, Math.round(((ANCHO-FOTO_ANCHO)/2-x)*width/ancho))
  const arriba = Math.max(0, Math.round(((ALTO-FOTO_ALTO)/2-y)*height/alto))
  return imagen.extract({
    left:izquierda, top:arriba,
    width:Math.min(width-izquierda, Math.max(1,Math.round(FOTO_ANCHO*width/ancho))),
    height:Math.min(height-arriba, Math.max(1,Math.round(FOTO_ALTO*height/alto))),
  }).resize({width:480,withoutEnlargement:true}).jpeg({quality:90}).toBuffer()
}

export function rutasMemopets(app, auth, rol, db = pool) {
  const base = '/studio/memopets'
  const coord = rol(...GESTION_STUDIO)
  const produccion = rol(...IMPRESION_STUDIO)
  const lectura = rol(...LECTURA_STUDIO)
  const ruta = (accion, fn) => async (req,res) => {
    res.set('Cache-Control','private, no-store')
    try {
      if (!req.params.id) return await fn(null,req,res)
      if (!uuid(req.params.id)) return res.status(400).json({error:'Identificador de Memopet inválido.'})
      const [p] = await pedidos(db,{ids:[req.params.id],archivo:accion})
      if (!p) return res.status(404).json({error:'Este Memopet ya no está pendiente en Producción.'})
      if (accion !== 'detalle') {
        const version = req.method === 'POST' ? req.body?.version : req.query.version
        if ((accion !== 'generar' && !p.vigente) || (version ?? null) !== resumen(p).version)
          return res.status(409).json({error:'Cambió el Memopet. Actualiza y revisa la nueva prueba.'})
      }
      return await fn(p,req,res)
    } catch (e) {
      log('[studio/memopet]', accion, e.code || e.name)
      return res.status(503).json({error:'No se pudo completar la operación. Verifica el taller de Memopets.'})
    }
  }

  app.get(base, auth, lectura, ruta('lista',async (_p,req,res) =>
    res.json((await pedidos(db)).map(p=>resumen(p,req.personal?.rol)))))
  app.get(base+'/imprimibles', auth, produccion, ruta('imprimibles',async (_p,_req,res) => {
    const aprobados = (await pedidos(db,{soloConFoto:true})).filter(p => p.vigente && p.estado==='APROBADO')
    return res.json(aprobados.map(({r:{id,version,nombre,contacto,cantidad}}) =>
      ({id,version,nombre,contacto,cantidad})))
  }))
  app.get(base+'/:id/miniatura', auth, produccion, ruta('miniatura',async (p,_req,res) => {
    if (p.estado!=='APROBADO' || !p.r.binario || !p.r.encuadre)
      return res.status(409).json({error:'El Memopet no está disponible para imprimir.'})
    return res.type('image/jpeg').send(await miniatura(p.r))
  }))
  app.get(base+'/:id', auth, lectura, ruta('detalle',(p,req,res) => res.json(resumen(p,req.personal?.rol))))
  app.post(base+'/:id/generar', auth, coord, ruta('generar',async (p,req,res) => {
    if (!p.r.fotos.length || ['APROBADO','GENERANDO','EN_COLA'].includes(p.estado))
      return res.status(409).json({error:'Actualiza la pieza antes de volver a generar.'})
    if (req.body?.ajustes !== undefined) {
      const {ajustes} = req.body
      const restablecer = p.estado === 'BLOQUEADO' && ajustes?.modo === 'auto'
      if ((!restablecer && p.estado !== 'REVISION') || !ajustesMemopetValidos(ajustes))
        return res.status(400).json({error:'Revisa los ajustes y la versión de la prueba.'})
      // El editor trabaja sobre la foto de la prueba vigente. Solo el servidor
      // conoce los bordes añadidos y los demás modos vuelven a calcularlos.
      const extension = p.vigente && p.r.encuadre?.extension
      p.r.ajustes = extension && ajustes.modo==='manual' ? {...ajustes,extension} : ajustes
    } else if (p.estado === 'BLOQUEADO' && p.r.ajustes?.modo === 'manual') {
      // Una foto fuera de la abertura no tiene prueba editable. El reintento
      // debe volver al encuadre automático para que se pueda corregir.
      p.r.ajustes = null
    }
    const version = await reservar(db,p,true)
    if (!version) return res.status(409).json({error:'Otro proceso ya tomó esta versión.'})
    void despertarAltares(db)
    return res.status(202).json({estado:'EN_COLA',version})
  }))
  app.post(base+'/:id/aprobar', auth, coord, ruta('aprobar',async (p,req,res) => {
    // El informe nocturno usa actualizado como hora de fin de la generación.
    // Una aprobación posterior queda fechada por separado en aprobado_en.
    const {rowCount} = await db.query(`UPDATE public.studio_memopets SET estado='APROBADO',
      aprobado_por=$3, aprobado_en=now()
      WHERE item=$1 AND version=$2 AND estado='REVISION'
        AND numero=(SELECT max(numero) FROM public.studio_memopets WHERE item=$1)`,[p.r.id,p.r.version,req.personal.id])
    if (!rowCount) return res.status(409).json({error:'Esta prueba ya no está en revisión.'})
    return res.json({estado:'APROBADO'})
  }))
  app.get(base+'/:id/original', auth, lectura, ruta('original',(p,_req,res) => {
    if (!p.r.binario) return res.status(409).json({error:'La foto de referencia aún no está lista.'})
    return res.type('image/jpeg').send(p.r.binario)
  }))
  app.get(base+'/:id/prueba', auth, lectura, ruta('prueba',async (p,_req,res) => {
    if (!p.r.binario) return res.status(409).json({error:'La prueba aún no está lista.'})
    return res.type('image/jpeg').send(await fotoPrueba(p.r))
  }))
  app.get(base+'/:id/pdf', auth, produccion, ruta('pdf',(p,_req,res) => {
    if (p.estado !== 'APROBADO' || !p.r.binario)
      return res.status(409).json({error:'El Memopet aún no está aprobado para imprimir.'})
    res.set('Content-Disposition',`attachment; filename="memopet-${p.r.id}.pdf"`)
    return res.type('application/pdf').send(p.r.binario)
  }))

  let componiendo = false
  app.post(base+'/lote', auth, produccion, ruta('lote',async (_p,req,res) => {
    const items = req.body?.items
    if (!Array.isArray(items) || items.length < 1 || items.length > MAX_COPIAS ||
        !items.every(i => uuid(i?.id) && uuid(i.version) &&
          (i.copias===undefined || (Number.isInteger(i.copias) && i.copias>=1 && i.copias<=20))) ||
        new Set(items.map(i => i.id.toLowerCase())).size !== items.length)
      return res.status(400).json({error:'Revisa los pedidos seleccionados y la cantidad de copias.'})
    if (componiendo) return res.status(503).json({error:'Se está preparando otro lote. Inténtalo en unos segundos.'})
    componiendo = true
    try {
      // Leer todas las versiones y sus PDF aprobados en una sola consulta.
      // Mantener el orden y limitar las copias a las aprobadas por pedido.
      const ids = items.map(i => i.id.toLowerCase())
      const actuales = await pedidos(db,{ids,archivo:'lote'})
      const lote = ids.map(id => actuales.find(p => p.r.id === id))
      if (lote.some((p,i) => !p?.vigente || p.estado !== 'APROBADO' || p.r.version !== items[i].version.toLowerCase()))
        return res.status(409).json({error:'Algún Memopet cambió o aún no está aprobado. Actualiza la lista.'})
      const copias = lote.map((p,i) => items[i].copias ?? p.r.cantidad)
      if (lote.some((p,i) => copias[i]>p.r.cantidad))
        return res.status(400).json({error:'La cantidad supera las copias aprobadas.'})
      if (lote.some(p => !p.r.binario) || copias.reduce((n,c) => n+c,0)>MAX_COPIAS)
        return res.status(413).json({error:'Divide el lote en partes de hasta 40 copias y 40 MB.'})
      const pdf = await componerHoja(()=>imprimirLoteMemopets(lote.map(p => p.r.binario),copias))
      if (!pdf) return res.status(503).json({error:'Studio está preparando otra pieza. Intenta la hoja cuando termine.'})
      res.set('Content-Disposition','attachment; filename="memopets.pdf"')
      return res.type('application/pdf').send(pdf)
    } finally { componiendo = false }
  }))
}
