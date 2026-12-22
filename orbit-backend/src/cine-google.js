import {randomBytes,createCipheriv,createDecipheriv,createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import fs from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {read,write,fail} from './cine-cola.js'

export const redirect='https://orbit.orbitacac.com/api/digitales/cine/google/callback'
const api='https://www.googleapis.com/youtube/v3'
const send=async(url,options={})=>{
  const response=await fetch(url,{signal:AbortSignal.timeout(45000),redirect:'error',...options})
  if(!response.ok)fail('Google rechazó la solicitud. Revisa la cuenta, los permisos y la cuota.',502)
  return response
}
const exchange=async fields=>(await send('https://oauth2.googleapis.com/token',{
  method:'POST',body:new URLSearchParams(fields)})).json()
const headers=token=>({Authorization:'Bearer '+token})
async function channel(token){
  const {items}=await (await send(api+'/channels?part=snippet&mine=true',{headers:headers(token)})).json()
  if(items?.length!==1)fail('Selecciona la cuenta de un único canal de YouTube.')
  return {id:items[0].id,title:items[0].snippet.title}
}
export function google(dir,key){
  const file=dir+'/google.bin'
  let pending
  async function save(data){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    const enc=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()])
    await write(file,[iv,cipher.getAuthTag(),enc].map(v=>v.toString('base64')))
  }
  async function load(){
    const config=await read(file)
    if(!config)return null
    const [iv,tag,data]=config.map(v=>Buffer.from(v,'base64'))
    const decipher=createDecipheriv('aes-256-gcm',key,iv)
    decipher.setAuthTag(tag)
    return JSON.parse(Buffer.concat([decipher.update(data),decipher.final()]).toString())
  }
  function begin({web},actor){
    if(!web?.client_id?.endsWith('.apps.googleusercontent.com')||!web.client_secret||
       !web.redirect_uris?.includes(redirect))fail('Selecciona un cliente OAuth web con la URI de Orbit registrada.',400)
    const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url')
    pending={client_id:web.client_id,client_secret:web.client_secret,actor,state,verifier,expires:Date.now()+600000}
    return 'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({
      client_id:web.client_id,redirect_uri:redirect,state,response_type:'code',access_type:'offline',
      prompt:'consent select_account',scope:'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'})
  }
  async function finish({state,code}){
    if(!pending||state!==pending.state||Date.now()>pending.expires||!code)fail('Autorización cancelada o vencida.')
    const {client_id,client_secret,actor,verifier}=pending
    pending=null
    const tokens=await exchange({client_id,client_secret,redirect_uri:redirect,code,
      grant_type:'authorization_code',code_verifier:verifier})
    if(!tokens.refresh_token)fail('Google no concedió acceso para futuras cargas.')
    const account=await channel(tokens.access_token)
    await save({client_id,client_secret,actor,refresh_token:tokens.refresh_token,account})
    return account
  }
  async function authorize(id){
    const saved=await load()
    if(!saved||saved.account.id!==id)fail('Vuelve a confirmar el canal de YouTube.')
    const {client_id,client_secret,refresh_token}=saved
    const {access_token}=await exchange({client_id,client_secret,refresh_token,grant_type:'refresh_token'})
    if((await channel(access_token)).id!==id)fail('El canal conectado cambió.')
    return headers(access_token)
  }
  async function publish(auth,file,name,channelId,kids,progress,beforePut,privacy='unlisted'){
    if(!['public','unlisted'].includes(privacy) || (privacy==='public' && typeof beforePut!=='function'))
      fail('Falta confirmar la visibilidad autorizada para YouTube.')
    const size=String((await fs.stat(file)).size)
    const start=await send('https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status&uploadType=resumable&notifySubscribers=false',{
      method:'POST',headers:{...auth,'Content-Type':'application/json','X-Upload-Content-Type':'video/mp4','X-Upload-Content-Length':size},
      body:JSON.stringify({snippet:{title:('En memoria de '+name).replace(/[<>]/g,'').slice(0,100),description:'Camino al Cielo'},
        status:{privacyStatus:privacy,selfDeclaredMadeForKids:kids}})})
    const location=new URL(start.headers.get('location'))
    if(location.protocol!=='https:'||!['www.googleapis.com','youtube.googleapis.com','upload.youtube.com'].includes(location.host))
      fail('Destino de carga inesperado.')
    if(beforePut)await beforePut()
    const {id}=await (await send(location,{method:'PUT',body:createReadStream(file),duplex:'half',signal:AbortSignal.timeout(1200000),
      headers:{...auth,'Content-Length':size,'Content-Type':'video/mp4'}})).json()
    if(!/^[a-zA-Z0-9_-]{11}$/.test(id))fail('Identificador de video inesperado.')
    await progress(id)
    for(let i=0;i<60;i++){
      const {items}=await (await send(api+'/videos?part=status,snippet&id='+id,{headers:auth})).json()
      const item=items?.[0]
      if(!item||item.id!==id||item.snippet.channelId!==channelId||item.status.privacyStatus!==privacy)fail('Revisa canal y visibilidad en YouTube Studio.')
      if(item.status.uploadStatus==='processed')return 'https://www.youtube.com/watch?v='+id
      if(['failed','rejected','deleted'].includes(item.status.uploadStatus))break
      await sleep(10000)
    }
    fail('Revisa el estado de procesamiento en YouTube Studio.')
  }
  async function verify(channelId,url){
    const auth=await authorize(channelId)
    const id=new URL(url).searchParams.get('v')
    const {items}=await (await send(api+'/videos?part=status,snippet&id='+encodeURIComponent(id),{headers:auth})).json()
    const item=items?.[0]
    if(!item||item.id!==id||item.snippet.channelId!==channelId||item.status.privacyStatus!=='unlisted'||item.status.uploadStatus!=='processed')
      fail('Verifica canal y visibilidad antes de entregar.')
  }
  return {begin,finish,authorize,publish,verify,info:async()=> (await load())?.account||null,
    disconnect:async()=>{pending=null;await fs.rm(file,{force:true})}}
}
