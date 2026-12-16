import {providers} from './cine-proveedores.js'
import {pool} from './db.js'
import {requireAuth,requireRol} from './auth.js'
import {google} from './cine-google.js'
import {cineApi} from './cine-api.js'
import {readFileSync} from 'node:fs'

process.umask(0o077)
const privateDir='/privado'
const {app,jobs}=cineApi({pool,connections:providers(privateDir,readFileSync('/keys/google')),requireAuth,requireRol,google:google(privateDir,readFileSync('/keys/google')),
  root:'/cola',privateDir,enabled:process.env.CINE_PUBLICAR==='si'})
app.listen(8795,()=>{
  if(process.env.CINE_PRODUCIR==='si'){
    jobs.sync()
    setInterval(()=>jobs.sync(),300000)
  }
})
