import { consultarYoutube } from './youtube.js'
import { log } from '../db.js'
import { cuentas, enviar, consultarGoogle, vencido, FalloCanal, comprobarMeta, leerComentarioFacebook } from './canales.js'
import { textoValido } from './valeria.js'
import { decisionRedes, verificada } from './social.js'

export const pendientes = "('REVISION','FALLIDO','VERIFICAR')"

// La anulación puede llegar antes del original o repetirse. Conservar la clave
// única evita que un reintento vuelva a crear el mensaje o provoque una respuesta.
async function anularInstagram(db,m) {
  if (m.canal!=='INSTAGRAM' || m.tipo!=='DM' || !m.autor) return false
  const r=await db.query(`INSERT INTO public.redes_mensajes AS previo
    (cuenta,canal,tipo,externo,autor,texto,fecha,estado,motivo)
    VALUES ($1,'INSTAGRAM','DM',$2,'','',$3,'DESCARTADO','Mensaje anulado en Instagram')
    ON CONFLICT (cuenta,tipo,externo) DO UPDATE SET
      estado='DESCARTADO',motivo=EXCLUDED.motivo,autor='',texto='',adjunto=false,
      categoria=NULL,borrador=NULL,respuesta=NULL,error=NULL,actualizado=now()
    WHERE previo.canal='INSTAGRAM' AND previo.autor=$4 RETURNING id`,
    [m.cuenta,m.externo,m.fecha,m.autor])
  return !!r.rowCount
}

export async function guardar(db,m) {
  if (m.anulado) return anularInstagram(db,m)
  const r = await db.query(`INSERT INTO public.redes_mensajes
    (cuenta,canal,tipo,externo,autor,texto,fecha,estrellas,adjunto,hilo_youtube)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT (cuenta,tipo,externo) DO NOTHING RETURNING id`,
    [m.cuenta,m.canal,m.tipo,m.externo,m.autor,m.texto,m.fecha,m.estrellas,!!m.adjunto,m.hilo_youtube])
  if (!r.rowCount) return false
  await db.query(`INSERT INTO public.redes_control(cuenta,ultimo_evento) VALUES ($1,now())
    ON CONFLICT(cuenta) DO UPDATE SET ultimo_evento=now()`,[m.cuenta])
  return true
}

async function avisar(db,m) {
  try {
    const motivo = m.error ? 'Compruebe el envío' : m.categoria==='URGENCIA' ? 'Posible urgencia' :
      m.categoria==='QUEJA' ? 'Queja o reseña por revisar' : 'Respuesta por revisar'
    await db.query(`INSERT INTO public.notificaciones (para_personal_id,tipo,titulo,mensaje,datos)
      SELECT p.id,'REDES','Redes sociales',$1,jsonb_build_object('redes_id',$2::text)
      FROM public.personal p JOIN public.roles_personal r ON r.id=p.rol_principal_id
      WHERE p.activo AND r.nombre IN ('PRODUCTOR','COORDINADOR','ADMIN')`,
      [motivo+' · '+m.canal,m.id])
  } catch { log('[redes] No se pudo crear el aviso interno',m.id) }
}

export async function anteriores(db,m) {
  if (m.tipo!=='DM') return []
  const {rows} = await db.query(`SELECT texto,respuesta,estado,fecha,revisado_por IS NOT NULL AS manual FROM public.redes_mensajes
    WHERE cuenta=$1 AND tipo='DM' AND autor=$2 AND (fecha,id)<($3,$4)
      AND fecha > $3::timestamptz - interval '24 hours'
    ORDER BY fecha DESC,id DESC LIMIT 5`,[m.cuenta,m.autor,m.fecha,m.id])
  return rows.reverse()
}

// Reservar con una sola sentencia. La red y el modelo nunca retienen el bloqueo.
async function tomar(db, estado, siguiente) {
  const {rows} = await db.query(`UPDATE public.redes_mensajes SET estado=$2,actualizado=now()
    WHERE id=(SELECT id FROM public.redes_mensajes WHERE estado=$1
      AND ($1!='PENDIENTE' OR tipo!='DM' OR creado<now()-interval '4 seconds')
      ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING *`,[estado,siguiente])
  return rows[0]
}

async function preparar(db,m,c,agente) {
  if (m.canal==='FACEBOOK' && m.tipo==='COMENTARIO' && !m.texto && m.adjunto && c?.activa) {
    // Recuperar fuera del webhook para que la recepción no dependa de Graph.
    // Si no se puede verificar el texto, se conserva la revisión del adjunto.
    let texto
    try {
      await comprobarMeta(c)
      texto=await leerComentarioFacebook(c,m)
    } catch { texto=null }
    if (texto) {
      const {rows:[actual]}=await db.query(`UPDATE public.redes_mensajes
        SET texto=$2,adjunto=false,actualizado=now()
        WHERE id=$1 AND estado='PROCESANDO' AND texto='' AND adjunto AND revisado_por IS NULL
          AND publicado IS NULL AND id_respuesta IS NULL RETURNING *`,[m.id,texto])
      if (!actual) return
      m=actual
    }
  }
  const previos = await anteriores(db,m)
  const historia = previos.filter(x=>x.estado==='ENVIADO').map(x=>x.respuesta?.slice(0,500))
  const d = await agente(m,historia)
  const contexto = previos.some(x=>x.estado!=='DESCARTADO' &&
    (x.estado!=='ENVIADO' || x.manual || x.respuesta===d.texto || d.categoria==='SALUDO'))
  const permite = !!(c?.enviar && d.automatica && textoValido(m.tipo,d.texto) &&
    !vencido(m) && !contexto && +m.fecha>=c.desde)
  const motivo = vencido(m) ? 'Venció la ventana de 24 horas' :
    contexto ? 'Revise la conversación antes de responder' : d.motivo
  const {rows:[nuevo]} = await db.query(`UPDATE public.redes_mensajes m
    SET estado=CASE WHEN $2 AND $6 AND (m.canal='GOOGLE' OR c.automatica OR c.clave IN ('QUEJA','OTRO'))
      THEN 'LISTO' ELSE 'REVISION' END,
      categoria=c.clave,motivo=$3,borrador=$4,respuesta=$4,actualizado=now()
    FROM public.redes_categorias c WHERE m.id=$1 AND m.estado='PROCESANDO' AND c.clave=$5
    RETURNING m.*`,[m.id,permite,motivo,d.texto,d.categoria,verificada(m,d.categoria,d.texto)])
  if (nuevo && (nuevo.estado==='REVISION' || d.categoria==='URGENCIA')) await avisar(db,nuevo)
}

async function publicar(db,m,c,publicador) {
  let externo
  try {
    if (!textoValido(m.tipo,m.respuesta)) throw new FalloCanal('Revise los datos del texto.')
    if (!m.revisado_por) {
      const {rows:[regla]} = await db.query('SELECT automatica FROM public.redes_categorias WHERE clave=$1',[m.categoria])
      // Evitar respuestas públicas repetitivas y sucesivas al mismo autor en YouTube.
      const {rowCount} = m.canal==='YOUTUBE' ? await db.query(`SELECT 1 FROM public.redes_mensajes
        WHERE cuenta=$1 AND id<>$2 AND estado IN ('ENVIADO','VERIFICAR','ENVIANDO')
          AND ((autor=$3 AND actualizado>now()-interval '24 hours')
            OR (respuesta=$4 AND actualizado>now()-interval '30 minutes')) LIMIT 1`,
        [m.cuenta,m.id,m.autor,m.respuesta]) : m.tipo==='DM' ? await db.query(`SELECT 1 FROM public.redes_mensajes
        WHERE cuenta=$1 AND tipo='DM' AND autor=$2 AND id<>$3
          AND (fecha>$4 OR (fecha=$4 AND id>$3) OR
            (fecha>$4::timestamptz-interval '24 hours' AND estado IN ('REVISION','VERIFICAR','FALLIDO')))
        LIMIT 1`,[m.cuenta,m.autor,m.id,m.fecha]) : {rowCount:0}
      const permitida=verificada(m,m.categoria,m.respuesta) &&
        (m.canal==='GOOGLE' || regla?.automatica || ['QUEJA','OTRO'].includes(m.categoria))
      if (!permitida || rowCount || !c?.enviar) {
        throw new FalloCanal('Se necesita revisión antes de responder.', 'REVISION')
      }
    }
    const sigueVigente=async()=> {
      const r=await db.query(`SELECT 1 FROM public.redes_mensajes
        WHERE id=$1 AND estado='ENVIANDO' AND autor=$2`,[m.id,m.autor])
      return r.rowCount===1
    }
    externo = await publicador(c,m,sigueVigente)
  } catch (e) {
    const fallo = e instanceof FalloCanal ? e : new FalloCanal('Confirme la entrega en el canal.', 'VERIFICAR')
    const resultado=await db.query(`UPDATE public.redes_mensajes SET estado=$2,error=$3,actualizado=now()
      WHERE id=$1 AND estado='ENVIANDO'`,[m.id,fallo.estado,fallo.message])
    if (resultado.rowCount) await avisar(db,{...m,error:fallo.message})
    return
  }
  // Si la BD falla después de una entrega, queda ENVIANDO. Nunca reintentar a ciegas.
  await db.query(`UPDATE public.redes_mensajes SET estado='ENVIADO',id_respuesta=$2,
    publicado=now(),actualizado=now(),error=NULL WHERE id=$1 AND estado='ENVIANDO'`,[m.id,externo])
}

export async function paso(db, config=cuentas(), agente=decisionRedes, publicador=enviar) {
  const listo = await tomar(db,'LISTO','ENVIANDO')
  if (listo) {
    await publicar(db,listo,config.find(c=>c.clave===listo.cuenta),publicador)
    return true
  }
  const m = await tomar(db,'PENDIENTE','PROCESANDO')
  if (!m) return false
  await preparar(db,m,config.find(c=>c.clave===m.cuenta),agente)
  return true
}

// Lo que el equipo cambia en un borrador de la IA queda como corrección por
// revisar en Agentes IA. Nada se vuelve regla sin que coordinación lo apruebe.
async function aprender(db,m,actor,texto,leccion) {
  if (!['FACEBOOK','INSTAGRAM'].includes(m.canal) || !['QUEJA','URGENCIA','OTRO'].includes(m.categoria) ||
      texto.trim()===m.borrador?.trim()) return
  try {
    await db.query(`INSERT INTO public.agente_wa_valoraciones (redes_mensaje_id,agente_id,buena,correccion,personal_id)
      SELECT $1,id,false,$2,$3 FROM public.agente_wa WHERE clave='REDES'
      ON CONFLICT (redes_mensaje_id) DO UPDATE SET correccion=EXCLUDED.correccion,personal_id=EXCLUDED.personal_id,
        estado='NUEVA',creado_en=now(),resuelto_en=NULL`,
      [m.id,typeof leccion==='string' && leccion.trim().slice(0,2000) || null,actor])
  } catch (e) { log('[redes] No se guardó la corrección para Valeria',m.id,e.code || 'interno') }
}

export async function revisar(db,id,actor,accion,texto,config=cuentas(),leccion='') {
  const {rows:[m]} = await db.query(`SELECT * FROM public.redes_mensajes WHERE id=$1 AND estado IN ${pendientes}`,[id])
  if (!m) return 'Otro integrante ya gestionó este mensaje.'
  const publicar = accion==='enviar'
  if (publicar) {
    if (m.estado==='VERIFICAR') return 'Compruebe el envío directamente en el canal. No se repetirá desde Orbit.'
    if (!config.some(c=>c.clave===m.cuenta && c.enviar && +m.fecha>=c.desde)) return 'Los envíos están en pausa para esta cuenta.'
    if (vencido(m)) return 'La ventana de respuesta ha vencido.'
    if (!textoValido(m.tipo,texto)) return 'Revise la longitud, los enlaces o los datos privados del texto público.'
  } else if (accion!=='descartar') return 'Acción desconocida.'
  const r = await db.query(`UPDATE public.redes_mensajes SET estado=$2,respuesta=$3,
    revisado_por=$4,revisado_en=now(),actualizado=now(),error=CASE WHEN $2='LISTO' THEN NULL ELSE error END
    WHERE id=$1 AND estado=$5`,[id,publicar?'LISTO':'DESCARTADO',publicar?texto.trim():m.respuesta,actor,m.estado])
  if (!r.rowCount) return 'Otro integrante ya gestionó este mensaje.'
  if (publicar) await aprender(db,m,actor,texto,leccion)
  return null
}

async function sincronizar(db,c) {
  const {rows:[control]} = await db.query('SELECT consulta FROM public.redes_control WHERE cuenta=$1',[c.clave])
  if (control?.consulta && Date.now()-control.consulta.getTime()<600000) return
  const inicio = new Date()
  try {
    const desde = Math.max(c.desde, (control?.consulta?.getTime() || 0)-600000, Date.now()-28*86400000)
    const consultar = c.canal==='YOUTUBE' ? consultarYoutube : consultarGoogle
    await consultar(c,desde,m=>guardar(db,m))
    await db.query(`INSERT INTO public.redes_control(cuenta,consulta) VALUES ($1,$2)
      ON CONFLICT(cuenta) DO UPDATE SET consulta=$2,error=NULL`,[c.clave,inicio])
  } catch (e) {
    const error = e instanceof FalloCanal ? e.message : 'Error al consultar el canal.'
    await db.query(`INSERT INTO public.redes_control(cuenta,error) VALUES ($1,$2)
      ON CONFLICT(cuenta) DO UPDATE SET error=$2`,[c.clave,error])
  }
}

export async function recuperar(db) {
  await db.query(`UPDATE public.redes_mensajes SET estado='PENDIENTE',actualizado=now()
    WHERE estado='PROCESANDO' AND actualizado<now()-interval '5 minutes'`)
  const {rows} = await db.query(`UPDATE public.redes_mensajes SET estado='VERIFICAR',
    error='Envío interrumpido. Compruebe la entrega en el canal.',actualizado=now()
    WHERE estado='ENVIANDO' AND actualizado<now()-interval '2 minutes' RETURNING id,canal,error`)
  for (const m of rows) await avisar(db,m)
  await db.query(`DELETE FROM public.redes_mensajes WHERE canal IN ('GOOGLE','YOUTUBE') AND creado<now()-interval '28 days'`)
}

export function arrancarRedes(db) {
  let ocupado=false, consultando=false
  const atender = async()=>{
    if (ocupado) return
    ocupado=true
    try {
      for (let i=0;i<30;i++) if (!await paso(db)) break
    } catch { log('[redes] No se pudo procesar la cola') }
    finally { ocupado=false }
  }
  const mantener = async()=>{
    if (consultando) return
    consultando=true
    try {
      await recuperar(db)
      for (const c of cuentas().filter(a=>a.activa && ['GOOGLE','YOUTUBE'].includes(a.canal))) await sincronizar(db,c)
    } catch { log('[redes] Error de mantenimiento') }
    finally { consultando=false }
  }
  if (cuentas().some(c=>!c.faltan.length)) {
    setInterval(atender,2500).unref()
    atender()
  }
  setInterval(mantener,60000).unref()
  mantener()
}
