import path from 'node:path'
import {read,write,hash,fail,idFor,validate} from './cine-cola.js'
import {consultaSeleccion} from './registro-video.js'
import {permisoDigital} from './difusion-digital.js'

const youtube='https://www.youtube.com/watch?v='
const videoId=/^[\w-]{11}$/
const cambiado='Cambió el pedido, el permiso o el enlace. Vuelve a revisar la corrección.'
const piezaSQL=`SELECT p.id,p.url_publica,p.control_auto->>'correccion' AS correccion,
    esp.nombre AS especie,m.raza,permiso_actual.id AS permiso,permiso_actual.visibilidad,
    q.estado AS calidad,q.externo,e.estado AS entrega,e.video_url
  FROM public.servicios s
  JOIN public.mascotas m ON m.id_mascota=s.mascota_id
  LEFT JOIN public.especies esp ON esp.id=m.especie_id
  JOIN public.piezas_digitales p ON p.servicio_id=s.id AND p.tipo='VIDEO'
  LEFT JOIN public.calidad_digital q ON q.servicio_id=s.id AND q.tipo='VIDEO'
  LEFT JOIN public.estudio_entregas e ON e.servicio_id=s.id
  JOIN public.config_operativa cfg ON cfg.modulo='DIGITALES' AND cfg.clave='calidad_desde'
  ${permisoDigital({servicio:'s.id',cliente:'m.cliente_id',tipo:"'VIDEO'",alta:'s.created_at',desde:"(cfg.valor #>> '{}')::timestamptz"})}
  WHERE s.id=$1 AND p.estado='PUBLICADO' AND p.plataforma='YOUTUBE'`

// Solo se aceptan copias comprobadas por retakes(). Nunca construir rutas con el parámetro HTTP.
export function correcciones({pool,jobs,root,privateDir,google,enabled,digest}){
  const active=new Set()
  const log=c=>path.join(privateDir,'correccion-yt-'+c.cut+'.json')
  const folder=c=>path.join(root,'.correcciones',c.cut)
  async function origin(c){
    const meta=await read(path.join(folder(c),'origen.json'))
    if(meta?.cut!==c.cut||meta.created+7*86400000!==c.expires||c.expires<=Date.now())fail(cambiado)
    const {job}=await jobs.load(meta.id)
    if(job?.cut!==c.cut||job.upload||job.mediaReleased||!job.service)fail(cambiado)
    return {job,id:meta.id}
  }

  async function inspect(db,c,account,lock=false){
    const {job,id}=await origin(c)
    const service=job.service
    const sel=await db.query(lock?consultaSeleccion:consultaSeleccion.replace('FOR UPDATE OF s,sr,m',''),[service])
    if(sel.rows.length!==1)fail('El pedido ya se entregó, se cerró o cambió la selección.')
    const p=sel.rows[0].pedido
    validate(p)
    const {rows}=await db.query(piezaSQL+(lock?' FOR UPDATE OF p':''),[service])
    const r=rows[0]
    if(rows.length!==1||!r.url_publica?.startsWith(youtube)||!videoId.test(r.url_publica.slice(youtube.length)))
      fail('Revisa el enlace de YouTube vigente en Digitales.')
    const input=await read(path.join(folder(c),'entrada.json'))
    if(p.service!==service||idFor({...p,especie:r.especie})!==id||r.especie!==job.species||(r.raza||null)!==job.breed||
      p.name!==input?.name||input.name!==c.name||JSON.stringify(input.qualities)!==JSON.stringify(p.words.Cualidad)||
      JSON.stringify(input.texts)!==JSON.stringify(p.words['Frase o leyenda']))fail(cambiado)
    if(r.correccion===c.cut) return {state:'publicada',url:r.url_publica,service}
    if((r.calidad && (r.calidad!=='PUBLICADO'||youtube+r.externo!==r.url_publica))||
       (r.entrega && (!['ESPERA','REVISAR'].includes(r.entrega)||r.video_url!==r.url_publica)))
      fail('Revisa la entrega o publicación pendiente del video anterior.')
    if(!enabled||!account?.id)fail('Activa la publicación y comprueba la conexión de YouTube.')
    if(!r.permiso||!['public','unlisted'].includes(r.visibilidad))
      fail('Falta autorización vigente para subir esta película a YouTube.',403)
    const revision=hash(JSON.stringify([id,c.cut,c.digest,c.expires,r.id,r.url_publica,r.permiso,r.visibilidad,account.id]))
    return {state:'lista',service,item:p.item,revision,privacy:r.visibilidad,channel:account.id,
      previous:r.url_publica,piece:r.id,permission:r.permiso,quality:r.calidad,delivery:r.entrega}
  }

  async function status(c,account){
    if(!c.verifiedPet)return c
    try{
      const saved=await read(log(c))
      if(active.has(c.cut))return {...c,publication:{state:saved?.video?'procesando':'subiendo'}}
      const x=await inspect(pool,c,account)
      if(x.state==='publicada')return {...c,publication:x}
      const info={state:'lista',revision:x.revision,privacy:x.privacy,service:x.service,previous:x.previous}
      if(saved&&!['error','preparando'].includes(saved.state)){
        if(saved.revision!==x.revision||!videoId.test(saved.video||''))
          fail('Carga sin confirmar. Revisa YouTube Studio antes de repetirla.')
        info.state='verificar'
        info.reason=saved.reason
      }else if(saved)info.reason=saved.reason
      return {...c,publication:info}
    }catch(e){
      return {...c,publication:{state:'bloqueada',reason:e.safe?e.message:'No se pudo comprobar el pedido. Actualiza la bandeja.'}}
    }
  }

  async function replace(db,c,entry,check){
    const url=youtube+entry.video
    await db.query('BEGIN')
    try{
      await db.query("SET LOCAL lock_timeout='4s'")
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[url])
      const x=await check(true)
      const control={correccion:c.cut,digest:c.digest,anterior:x.previous,permiso:x.permission,visibilidad:x.privacy}
      const updated=await db.query(`UPDATE public.piezas_digitales SET url_publica=$1,
        aprobado_por=$2,publicado_por=$2,aprobado_en=now(),publicado_en=now(),updated_at=now(),
        publicado_auto=false,control_auto=$3::jsonb,error=NULL
        WHERE id=$4 AND servicio_id=$5 AND tipo='VIDEO' AND estado='PUBLICADO' AND url_publica=$6
        AND NOT EXISTS(SELECT 1 FROM public.piezas_digitales WHERE url_publica=$1)`,
        [url,entry.actor,control,x.piece,x.service,x.previous])
      if(updated.rowCount!==1)fail(cambiado)
      if(x.quality){
        const q=await db.query(`UPDATE public.calidad_digital SET externo=$1,corte=$2,actualizado=now(),
          detalle='Corrección verificada en YouTube. Entrega manual pendiente.'
          WHERE servicio_id=$3 AND tipo='VIDEO' AND estado='PUBLICADO' AND externo=$4`,
          [entry.video,c.cut,x.service,x.previous.slice(youtube.length)])
        if(q.rowCount!==1)fail(cambiado)
      }
      if(x.delivery){
        const e=await db.query(`UPDATE public.estudio_entregas SET estado='REVISAR',video_url=$1,actualizado=now()
          WHERE servicio_id=$2 AND video_url=$3 AND estado IN ('ESPERA','REVISAR')`,[url,x.service,x.previous])
        if(e.rowCount!==1)fail(cambiado)
      }
      await db.query('COMMIT')
    }catch(e){await db.query('ROLLBACK');throw e}
  }

  async function start(cut,body,actor,{preparar=false,turno=false}={}){
    if(!actor||body?.checked!==true||body.onlyPet!==true||body.publish!==true||
       !/^[a-f0-9]{64}$/.test(body.digest)||typeof body.revision!=='string')
      fail('Confirma la revisión de la película, sin datos privados ni personas que la familia no haya aceptado.',422)
    const current=async()=>{
      const c=(await jobs.retakes()).find(x=>x.cut===cut&&x.verifiedPet&&x.digest===body.digest)
      if(!c)fail('La corrección venció o cambió. Actualiza la bandeja.')
      return c
    }
    const c=await current()
    const {job}=await origin(c)
    const key='whatsapp-digitales:'+job.service
    if(active.has(cut))fail('Esta corrección ya está en proceso.')
    // El proceso de cine dispone de cinco conexiones. Reservar capacidad para la bandeja y el turno.
    if(active.size>=2)fail('Hay dos cargas en curso. Inténtalo al terminar una de ellas.')
    active.add(cut)
    let db,locked=false
    const release=async()=>{
      active.delete(cut)
      if(!db)return
      if(locked){
        try{await db.query('SELECT pg_advisory_unlock(hashtext($1))',[key])}
        catch{return db.release(true)}
      }
      db.release()
    }
    try{
      // Es el mismo candado que toma confirmarWhatsApp. No hay transacción abierta durante la carga.
      db=await pool.connect()
      locked=(await db.query('SELECT pg_try_advisory_lock(hashtext($1)) ok',[key])).rows[0].ok
      if(!locked)fail('Ya hay una carga o una entrega en curso.')
      const check=async(lock=false)=>{
        const live=await current()
        const x=await inspect(db,live,await google.info(),lock)
        if(x.state!=='lista'||x.service!==job.service||x.revision!==body.revision||x.privacy!==body.privacy)fail(cambiado)
        return x
      }
      const x=await check()
      const saved=await read(log(c))
      const resume=saved&&!['error','preparando'].includes(saved.state)
      if(resume && (body.verifyOnly!==true||saved.revision!==x.revision||!videoId.test(saved.video||'')))
        fail('Ya se inició esta carga. Verifica el video antes de repetirla.')
      if(!resume&&body.verifyOnly)fail(cambiado)
      if(preparar){
        await release()
        return {service:x.service,item:x.item}
      }
      const file=path.join(folder(c),'video.mp4')
      if(!resume&&await digest(file)!==c.digest)fail('La película cambió. Revisa la corrección actual.')
      const entry=resume?{...saved,verifiedBy:actor}:{...x,cut,digest:c.digest,actor,at:Date.now(),onlyPet:true}
      const save=state=>{entry.state=state;return write(log(c),entry)}
      if(!resume)await save('preparando')
      const process=async()=>{
        let started=!!resume
        try{
          if(resume){
            await google.verify(x.channel,youtube+entry.video,x.privacy)
          }else{
            const auth=await google.authorize(x.channel)
            await google.verify(x.channel,x.previous,'anterior',auth)
            const url=await google.publish(auth,file,c.name,x.channel,false,async video=>{
              if(typeof video!=='string'||!videoId.test(video)||youtube+video===x.previous)fail('Identificador de YouTube inválido.')
              entry.video=video
              await save('procesando')
            },async()=>{
              await check()
              // Persistir antes del PUT. Una respuesta perdida nunca permite un segundo envío.
              await save('subiendo')
              started=true
            },x.privacy)
            if(!started||!entry.video||url!==youtube+entry.video)fail('YouTube no confirmó el nuevo enlace.')
          }
          await replace(db,c,entry,check)
          await save('publicada')
        }catch(e){
          entry.reason=e.safe?e.message:'No se pudo confirmar la operación con YouTube.'
          await save(started?'verificar':'error')
        }
      }
      if(turno){
        await process()
        await release()
        return entry.state==='publicada'
      }
      process().finally(release).catch(()=>console.error('Revisar registro de corrección de YouTube'))
    }catch(e){await release();throw e}
  }
  return {start,status}
}
