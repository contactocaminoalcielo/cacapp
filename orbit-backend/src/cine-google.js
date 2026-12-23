import {randomBytes,createCipheriv,createDecipheriv,createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import fs from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {read,write,fail} from './cine-cola.js'

export const redirect='https://orbit.orbitacac.com/api/digitales/cine/google/callback'
const api='https://www.googleapis.com/youtube/v3'
const send=async(url,options={})=>{
  const response=await fetch(url,{signal:AbortSignal.timeout(45000),redirect:'error',...options})
  if(!response.ok){
    const result=await response.json().catch(()=>null)
    const e=new Error('Google rechazó la solicitud. Revisa la cuenta, los permisos y la cuota.')
    e.status=502
    e.safe=true
    e.canal=['invalid_grant','invalid_client','unauthorized_client'].includes(result?.error)?'AUTORIZAR':'VERIFICAR'
    throw e
  }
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
  async function reconnect(actor){
    const saved=await load()
    if(!saved?.account?.id)fail('Conecta primero el canal de YouTube.')
    const url=begin({web:{client_id:saved.client_id,client_secret:saved.client_secret,redirect_uris:[redirect]}},actor)
    pending.expected=saved.account.id
    return url
  }
  async function finish({state,code}){
    if(!pending||state!==pending.state||Date.now()>pending.expires||!code)fail('Autorización cancelada o vencida.')
    const {client_id,client_secret,actor,verifier,expected}=pending
    pending=null
    const tokens=await exchange({client_id,client_secret,redirect_uri:redirect,code,
      grant_type:'authorization_code',code_verifier:verifier})
    if(!tokens.refresh_token)fail('Google no concedió acceso para futuras cargas.')
    const account=await channel(tokens.access_token)
    if(expected && account.id!==expected)fail('Selecciona el canal conectado originalmente. Se conservó la conexión anterior.')
    if((expected||tokens.scope) && !['youtube.upload','youtube.readonly'].every(s=>tokens.scope?.split(' ').includes('https://www.googleapis.com/auth/'+s)))fail('Falta el permiso de lectura o de carga de YouTube.')
    {
      // Validar también el acceso sin sesión antes de sustituir la conexión cifrada.
      const fresh=await exchange({client_id,client_secret,refresh_token:tokens.refresh_token,grant_type:'refresh_token'})
      if(!fresh.access_token||(await channel(fresh.access_token)).id!==account.id)fail('No se pudo verificar el canal para las próximas cargas.')
    }
    await save({client_id,client_secret,actor,refresh_token:tokens.refresh_token,account})
    return account
  }
  async function authorize(id){
    const saved=await load()
    if(!saved||saved.account.id!==id)throw Object.assign(new Error('Vuelve a confirmar el canal de YouTube.'),{safe:true,status:409,canal:saved?'CUENTA':'AUTORIZAR'})
    const {client_id,client_secret,refresh_token}=saved
    const {access_token}=await exchange({client_id,client_secret,refresh_token,grant_type:'refresh_token'})
    if((await channel(access_token)).id!==id)throw Object.assign(new Error('El canal conectado cambió.'),{safe:true,status:409,canal:'CUENTA'})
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
  async function verify(channelId,url,privacy='unlisted',auth=null){
    auth??=await authorize(channelId)
    const id=new URL(url).searchParams.get('v')
    const {items}=await (await send(api+'/videos?part=status,snippet&id='+encodeURIComponent(id),{headers:auth})).json()
    const item=items?.[0]
    if(!item||item.id!==id||item.snippet.channelId!==channelId||!(privacy==='anterior'?['public','unlisted']: [privacy]).includes(item.status.privacyStatus)||item.status.uploadStatus!=='processed')
      fail('Verifica canal y visibilidad antes de entregar.')
  }
  return {begin,reconnect,finish,authorize,publish,verify,info:async()=> (await load())?.account||null,
    disconnect:async()=>{pending=null;await fs.rm(file,{force:true})}}
}
