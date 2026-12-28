import { pool, log } from '../db.js'
import { requireAuth, requireRol, tokenIgual } from '../auth.js'
import { cuentas, eventosMeta, firmaValida, vencido } from './canales.js'
import { anteriores, guardar, pendientes, revisar } from './cola.js'
import { proponer, resenaAutorizada } from './valeria.js'

const ruta = '/webhook/meta-redes'
const roles = requireRol('ADMIN','COORDINADOR','PRODUCTOR')
const manejar = fn => async(req,res)=>{
  res.set('Cache-Control','no-store')
  try { await fn(req,res) }
  catch (e) {
    log('[redes] Error en',req.route.path,e.code || 'interno')
    res.status(500).json({error:'No se pudo procesar la solicitud de Redes.'})
  }
}
const valido = id => /^[1-9]\d{0,17}$/.test(id)

export function rutasRedes(app,db=pool) {
  app.get(ruta,(req,res)=>{
    const q=req.query
    if (q['hub.mode']!=='subscribe' || !tokenIgual(q['hub.verify_token'],process.env.REDES_META_VERIFY)
        || typeof q['hub.challenge']!=='string') return res.sendStatus(403)
    res.type('text/plain').send(q['hub.challenge'])
  })
  app.post(ruta,manejar(async(req,res)=>{
    if (!firmaValida(req.body,req.get('x-hub-signature-256'),process.env.REDES_META_SECRET)) return res.sendStatus(403)
    let data
    try { data=JSON.parse(req.body.toString('utf8')) } catch { return res.sendStatus(400) }
    // Responder 200 solo tras confirmar persistencia. Los reenvíos se deduplican en BD.
    for (const m of eventosMeta(data,cuentas())) await guardar(db,m)
    res.sendStatus(200)
  }))

  app.use('/redes',requireAuth,roles)
  app.get('/redes/pendientes',manejar(async(_req,res)=>{
    const {rows:[r]}=await db.query(`SELECT count(*)::int total FROM public.redes_mensajes WHERE estado IN ${pendientes}`)
    res.json(r)
  }))
  app.get('/redes',manejar(async(req,res)=>{
    const filtro = {revision:`estado IN ${pendientes}`,cola:"estado IN ('PENDIENTE','PROCESANDO','LISTO','ENVIANDO')",
      historial:"estado IN ('ENVIADO','DESCARTADO')"}
    const vista = Object.hasOwn(filtro,req.query.vista) ? req.query.vista : 'revision'
    const antes = valido(req.query.antes) ? req.query.antes : null
    const config=cuentas()
    const cuenta=config.find(c=>c.clave===req.query.cuenta)?.clave || null
    const {rows}=await db.query(`SELECT id,cuenta,canal,tipo,texto,fecha,estrellas,adjunto,estado,categoria,
        motivo,borrador,respuesta,revisado_por IS NOT NULL AS manual,publicado,error
      FROM public.redes_mensajes WHERE ${filtro[vista]} AND ($1::text IS NULL OR cuenta=$1)
        AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT 31`,[cuenta,antes])
    const {rows:control}=await db.query(`SELECT c.*, r.por_revisar, r.ultima_publicacion
      FROM public.redes_control c LEFT JOIN (
        SELECT cuenta, count(*) FILTER (WHERE estado IN ${pendientes})::int AS por_revisar,
          max(publicado) FILTER (WHERE estado='ENVIADO' AND revisado_por IS NULL) AS ultima_publicacion
        FROM public.redes_mensajes WHERE canal='GOOGLE' GROUP BY cuenta
      ) r USING (cuenta)`)
    const {rows:categorias}=await db.query('SELECT clave,automatica FROM public.redes_categorias ORDER BY clave')
    const {rows:[totales]}=await db.query(`SELECT count(*) FILTER(WHERE estado IN ${pendientes})::int revision,
      count(*) FILTER(WHERE estado IN ('PENDIENTE','PROCESANDO','LISTO','ENVIANDO'))::int cola,
      count(*) FILTER(WHERE publicado>now()-interval '24 hours')::int enviadas FROM public.redes_mensajes`)
    res.json({totales,categorias,hayMas:rows.length>30,
      cuentas:config.map(({clave,nombre,canal,faltan,activa,enviar})=>({
        clave,nombre,canal,faltan,activa,enviar,...control.find(a=>a.cuenta===clave)})),
      mensajes:rows.slice(0,30).map(m=>({...m,vencido:vencido(m)}))})
  }))
  app.get('/redes/:id/contexto',manejar(async(req,res)=>{
    if (!valido(req.params.id)) return res.sendStatus(400)
    const {rows:[m]}=await db.query('SELECT id,autor,cuenta,tipo,fecha FROM public.redes_mensajes WHERE id=$1',[req.params.id])
    if (!m) return res.sendStatus(404)
    res.json({mensajes:await anteriores(db,m)})
  }))
  app.post('/redes/:id/revisar',manejar(async(req,res)=>{
    if (!valido(req.params.id)) return res.sendStatus(400)
    const error=await revisar(db,req.params.id,req.personal.id,req.body?.accion,req.body?.texto,undefined,req.body?.leccion)
    if (error) return res.status(409).json({error})
    res.json({ok:true})
  }))
  app.post('/redes/categorias/:clave',requireRol('ADMIN'),manejar(async(req,res)=>{
    const auto=req.body?.automatica
    if (typeof auto!=='boolean' || ['QUEJA','OTRO'].includes(req.params.clave)) return res.sendStatus(400)
    const r=await db.query(`UPDATE public.redes_categorias SET automatica=$2,actualizado_por=$3,actualizado_en=now()
      WHERE clave=$1`,[req.params.clave,auto,req.personal.id])
    if (!r.rowCount) return res.sendStatus(404)
    res.json({ok:true})
  }))
  // El simulador responde como lo haría Valeria hoy, con la IA y lo que se le ha
  // enseñado. No guarda el mensaje ni contacta un canal.
  app.post('/redes/simular',manejar(async(req,res)=>{
    const {tipo,estrellas,texto}=req.body || {}
    if (!['DM','COMENTARIO','RESENA'].includes(tipo) || typeof texto!=='string' || texto.length>2000 ||
        (tipo==='RESENA' ? ![1,2,3,4,5].includes(estrellas) : !texto.trim())) return res.sendStatus(400)
    const m={tipo,texto,canal:tipo==='RESENA'?'GOOGLE':'INSTAGRAM',estrellas:tipo==='RESENA'?estrellas:null}
    const d=await proponer(m)
    if (tipo==='RESENA') return res.json({...d,automatica:resenaAutorizada(m,d.categoria,d.texto)})
    const {rows:[r]}=await db.query('SELECT automatica FROM public.redes_categorias WHERE clave=$1',[d.categoria])
    res.json({...d,automatica:d.automatica && !!r?.automatica})
  }))
}
