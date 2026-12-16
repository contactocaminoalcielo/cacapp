import {randomBytes,createCipheriv,createDecipheriv,hkdfSync} from 'node:crypto'
import {fail,read,write} from './cine-cola.js'

const urls={openai:'https://api.openai.com/v1/models',claude:'https://api.anthropic.com/v1/models'}
const roles=['identity','editor','photography','sound','quality']
export function providers(dir,master,send=fetch){
  const file=dir+'/proveedores-video.bin'
  const key=hkdfSync('sha256',master,'orbit-cine','proveedores/v1',32)
  async function load(){
    const raw=await read(file)
    if(!raw)return {version:0,accounts:{},assignments:{}}
    const [iv,tag,data]=raw.map(s=>Buffer.from(s,'base64'))
    const dec=createDecipheriv('aes-256-gcm',key,iv)
    dec.setAuthTag(tag)
    return JSON.parse(Buffer.concat([dec.update(data),dec.final()]).toString())
  }
  const view=state=>({version:state.version,assignments:state.assignments,
    accounts:Object.fromEntries(Object.entries(state.accounts).map(([name,a])=>[name,{models:a.models,at:a.at}]))})
  async function catalog(name,secret){
    const headers=name==='openai'?{Authorization:'Bearer '+secret}:{'x-api-key':secret,'anthropic-version':'2023-06-01'}
    let response
    try{response=await send(urls[name],{headers,redirect:'error',signal:AbortSignal.timeout(15000)})}
    catch{fail('No se pudo contactar al proveedor. Reintenta más tarde.',502)}
    if(!response.ok)fail([401,403].includes(response.status)?'Revisa la clave y su permiso para consultar modelos.':'El proveedor no pudo validar la cuenta. Reintenta más tarde.',502)
    const data=await response.json()
    const models=(data.data||[]).map(m=>m.id).filter(id=>typeof id==='string'&&/^[a-z0-9][a-z0-9.:_-]{0,149}$/i.test(id)&&!id.includes(secret)).sort()
    if(!models.length)fail('La cuenta no devolvió modelos disponibles.',422)
    return models
  }
  async function update(body,actor){
    const state=await load()
    if(body?.version!==state.version)fail('La configuración cambió. Vuelve a cargarla.')
    const {action,provider:name}=body
    if(action==='assign'){
      const choices={}
      for(const role of roles){
        const choice=body.assignments?.[role]
        if(choice==null)continue
        const {provider,model}=choice
        if(!Object.hasOwn(urls,provider)||!state.accounts[provider]?.models.includes(model))
          fail('Modelo o proveedor no disponible.',400)
        choices[role]={provider,model}
      }
      state.assignments=choices
    }else{
      if(!Object.hasOwn(urls,name)||!['connect','refresh','remove'].includes(action))fail('Operación inválida.',400)
      if(action==='remove')delete state.accounts[name]
      else{
        const secret=action==='connect'?body.key:state.accounts[name]?.key
        if(typeof secret!=='string'||!/^sk-[A-Za-z0-9_.-]{15,500}$/.test(secret)||
          (name==='claude')!==secret.startsWith('sk-ant-'))fail('La clave no corresponde al proveedor elegido.',400)
        const models=await catalog(name,secret)
        state.accounts[name]={key:secret,models,at:Date.now()}
      }
      for(const [role,c] of Object.entries(state.assignments))
        if(c.provider===name&&(action!=='refresh'||!state.accounts[name].models.includes(c.model)))delete state.assignments[role]
    }
    state.version++
    state.actor=actor
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    const enc=Buffer.concat([cipher.update(JSON.stringify(state)),cipher.final()])
    await write(file,[iv,cipher.getAuthTag(),enc].map(v=>v.toString('base64')))
    return view(state)
  }
  async function review(body){
    const {accounts}=await load()
    const secret=accounts.claude?.key
    if(!secret)fail('Claude no conectado.')
    const res=await send('https://api.anthropic.com/v1/messages',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(30000),headers:{'x-api-key':secret,'anthropic-version':'2023-06-01','content-type':'application/json'},
      body:JSON.stringify(body)})
    if(!res.ok)fail('Claude no disponible.',502)
    return res.json()
  }
  return {info:async()=>view(await load()),update,review}
}
