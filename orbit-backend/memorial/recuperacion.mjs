import {setTimeout as pausa} from 'node:timers/promises'
import {restantes} from './noche.mjs'

const transitorios=new Set(['EAGAIN','ETIMEDOUT','ECONNRESET','EAI_AGAIN','EINTR',
  'UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'])

function recuperable(e){
  if(e.killed || e.signal || e.code==='ENOMEM' || e.code==='ENOSPC')return false
  if(transitorios.has(e.code)||transitorios.has(e.cause?.code)||e.name==='TimeoutError')return true
  if([502,503,504].includes(e.status))return true
  return !!e.cmd && /resource temporarily unavailable|interrupted system call/i.test(String(e.stderr||''))
}

// Un único segundo intento por pieza, dentro del turno y del proceso que ya
// tiene el bloqueo. No se llama desde publicación, aprobación ni mensajería.
export function sesionRender({ahora=Date.now,esperar=pausa}={}){
  const inicio=ahora()
  let reintento=null
  const margen=()=>ahora()-inicio<60000 && restantes(ahora())>=300
  async function paso(etapa,operacion,reparar){
    try{
      return await operacion()
    }catch(e){
      if(!reintento && reparar && margen() && e.cmd && Number.isInteger(e.code) && e.code>0 &&
         !e.killed && !e.signal && !/no space left|cannot allocate memory|permission denied/i.test(String(e.stderr||''))){
        reintento=etapa
        try { return await reparar() }
        catch { throw Error('Falló '+etapa+' tras la corrección automática. Revisa el original.') }
      }
      if(!reintento && recuperable(e) && margen()){
        await esperar(1500)
        if(margen()){
          reintento=etapa
          try{return await operacion()}catch(ultimo){e=ultimo}
        }
      }
      // El comando puede contener rutas privadas. Solo se expone la etapa.
      if(e.cmd || e.code || e.status || e.cause || e.name==='TimeoutError'){
        throw Error('Falló '+etapa+(reintento===etapa?' tras un reintento automático.':'.'))
      }
      throw e
    }
  }
  return {paso,get reintento(){return reintento}}
}

// Solo originales estáticos de la familia. Se conserva el hash del original
// y se cambia de decodificador en un temporal privado, sin recortar ni estirar.
export async function normalizarFoto(bytes, destino) {
  const {default:sharp}=await import('sharp')
  const fuente=sharp(bytes,{limitInputPixels:65000000,failOn:'error',sequentialRead:true})
  const m=await fuente.metadata()
  if(!['jpeg','png','webp'].includes(m.format) || (m.pages||1)!==1 ||
    !m.width || !m.height || Math.max(m.width/m.height,m.height/m.width)>=12)
    throw Error('Se necesita una foto fija en JPG, PNG o WebP.')
  await fuente.rotate().flatten({background:'#fffcf5'}).png({compressionLevel:1}).toFile(destino)
}
