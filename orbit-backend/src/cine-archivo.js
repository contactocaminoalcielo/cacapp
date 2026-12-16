import fs from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const media=/^(?:video\.mp4|[0-9]+\.(?:img|jpg))$/
const codeRule=/^v2-(?:canino|felino)-[a-z0-9]{1,40}--?[0-2]-[01]-[01]$/
export const expires=(job,r)=>job?.temporary&&r?.updated&&['revisar','error'].includes(r.state)?
  Math.ceil(r.updated*1000)+7*86400000:null

export async function remember(root,spec,write){
  if(!spec||!codeRule.test(spec.code)||!Array.isArray(spec.shape)||spec.shape.length!==4||
    !spec.shape.every(v=>Number.isFinite(v)&&Math.abs(v)<=2)||
    ![0,1].includes(spec.mask)||![0,1].includes(spec.bib))return
  const dir=path.join(root,'modelos','perfiles')
  await fs.mkdir(dir,{recursive:true})
  const {code,shape,mask,bib}=spec
  await write(path.join(dir,code+'.json'),{code,shape,mask,bib})
}
export async function library(root){
  const dir=path.join(root,'modelos','perfiles')
  const files=await fs.readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e})
  return files.filter(f=>f.endsWith('.json')&&codeRule.test(f.slice(0,-5))).length
}
async function clearFiles(root,cut,keepVideo){
  if(!uuid.test(cut))throw Error('Identificador de corte inválido')
  const dir=path.join(root,cut)
  const stat=await fs.lstat(dir)
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Carpeta no válida')
  for(const file of await fs.readdir(dir,{withFileTypes:true})){
    if(!file.isFile()||!media.test(file.name)||(keepVideo&&file.name==='video.mp4'))continue
    await fs.unlink(path.join(dir,file.name)).catch(e=>{if(e.code!=='ENOENT')throw e})
  }
}
export async function maintain({pool,root,job,result:r,write,read,save,now=Date.now()}){
  if(!job||!uuid.test(job.cut)||!r)return
  const folder=path.join(root,job.cut)
  if(r.state==='revisar'&&r.digest&&r.quality){
    if(job.previous&&uuid.test(job.previous)&&job.previous!==job.cut&&!job.previousReleased){
      const prior=path.join(root,job.previous)
      if(await read(path.join(prior,'retirado'))===true){
        const hash=createHash('sha256')
        for await(const chunk of createReadStream(path.join(folder,'video.mp4')))hash.update(chunk)
        if(hash.digest('hex')!==r.digest)throw Error('El reemplazo no coincide')
        await clearFiles(root,job.previous,false)
        job.previousReleased=now
        await save()
      }
    }
    if(job.temporary&&!job.sourcesReleased){
      await clearFiles(root,job.cut,true)
      job.sourcesReleased=now
      await save()
    }
    if(job.approval?.hash===r.digest&&r.variant&&!job.learned&&r.model){
      await remember(root,r.variant,write)
      job.learned=true
      await save()
    }
  }
  if(job.mediaReleased)return
  let reason
  if(job.upload){
    if(job.upload.state!=='publicado'||!job.service||!job.upload.url||job.approval?.hash!==r.digest)return
    const {rowCount}=await pool.query(`SELECT 1 FROM public.piezas_digitales p JOIN public.estudio_entregas e
      ON e.servicio_id=p.servicio_id AND e.video_url=p.url_publica
      WHERE p.servicio_id=$1 AND p.tipo='VIDEO' AND p.estado='PUBLICADO' AND p.url_publica=$2`,
      [job.service,job.upload.url])
    if(rowCount!==1)return
    reason='publicado'
  }else if(expires(job,r)&&expires(job,r)<=now)reason='caducado'
  if(!reason)return
  await clearFiles(root,job.cut,false)
  job.mediaReleased=reason
  job.releasedAt=now
  await save()
}
