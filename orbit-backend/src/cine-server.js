import {pilot,dispatch} from './cine-operacion.js'
import {prepararEnvioAutomatico,enviarAutomatico,urlArchivoAbsoluta} from './digitales.js'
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
const {app,jobs}=cineApi({pool,connections,start,pilot:reviews,requireAuth,requireRol,google:youtube,
  root:'/cola',privateDir,enabled,prepare:prepararEnvioAutomatico,fileUrl:id=>urlArchivoAbsoluta(id,900)})
async function tick(){
  try{
    const result=await dispatch({pool,dir:privateDir,start,prepare:prepararEnvioAutomatico,send:enviarAutomatico,youtube})
    if(result.ok===false)console.error('Revisar la cola de entregas de video.')
  }catch{console.error('Error del planificador de video.')}
}
app.listen(8795,()=>{
  if(process.env.CINE_PRODUCIR==='si'){
    jobs.sync()
    setInterval(()=>jobs.sync(),300000)
    if(enabled){tick();setInterval(tick,300000)}
  }
})
