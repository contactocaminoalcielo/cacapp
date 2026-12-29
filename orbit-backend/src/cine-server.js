import {pilot,dispatch} from './cine-operacion.js'
import {prepararEnvioAutomatico,enviarAutomatico} from './digitales.js'
import {providers} from './cine-proveedores.js'
import {pool} from './db.js'
import {requireAuth,requireRol} from './auth.js'
import {google} from './cine-google.js'
import {cineApi} from './cine-api.js'
import {readFileSync} from 'node:fs'

process.umask(0o077)
const privateDir='/privado'
const master=readFileSync('/keys/google')
const connections=providers(privateDir,master)
const youtube=google(privateDir,master)
const start=process.env.CINE_DESDE
const enabled=process.env.CINE_PUBLICAR==='si'&&Number.isFinite(Date.parse(start))
const reviews=process.env.CINE_PILOTO==='si'?pilot(privateDir,connections.review,async()=>!!(await connections.info()).accounts.claude):null
const {app,jobs,publicarTurno}=cineApi({pool,connections,start,pilot:reviews,requireAuth,requireRol,google:youtube,
  root:'/cola',privateDir,enabled,prepare:prepararEnvioAutomatico})
async function tick(){
  try{
    const result=await dispatch({pool,dir:privateDir,start,prepare:prepararEnvioAutomatico,send:enviarAutomatico,youtube})
    if(result.ok===false)console.error('Revisar la cola de entregas de video.')
  }catch{console.error('Error del planificador de video.')}
}
app.listen(8795,()=>{
  if(process.env.STUDIO_NOCHE_UNICA==='true'){
    let ocupado=false
    const atender=async()=>{
      if(ocupado)return
      ocupado=true
      try{await publicarTurno()}catch{console.error('Revisar turno nocturno de Cine.')}
      finally{ocupado=false}
    }
    setInterval(atender,5000).unref()
  }
  if(process.env.CINE_PRODUCIR==='si'){
    jobs.sync()
    setInterval(()=>jobs.sync(),300000)
    if(enabled){
      // El despliegue del taller nunca adelanta una entrega por WhatsApp.
      if(process.env.STUDIO_NOCHE_UNICA!=='true')tick()
      setInterval(tick,300000)
    }
  }
})
