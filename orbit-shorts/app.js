const el=s=>document.querySelector(s)
const statusLine=el('#status'),modal=el('dialog'),video=el('video')
const labels={retirando:'Retirando el temporal',pendiente:'Sin generar',descargando:'Preparando fotos',cola:'En cola nocturna · desde las 10 p. m. de Bogotá',generando:'Generando',error:'Revisar originales',datos:'Revisa el nombre y las tres fotos',descarga:'No se pudieron cargar las fotos',caducado:'Archivo temporal retirado',revisar:'Listo para revisión'}
function session(){
 const keys=Object.keys(localStorage).filter(k=>/^sb-[a-zA-Z0-9_-]+-auth-token$/.test(k))
 const key=keys.includes('sb-db-auth-token')?'sb-db-auth-token':keys.length===1?keys[0]:null
 if(!key)return null
 return JSON.parse(localStorage.getItem(key))?.access_token
}
async function call(path,method='GET'){
 const token=session()
 if(!token)throw Error('Abre Orbit e inicia sesión en este navegador. Luego pulsa Actualizar.')
 const r=await fetch('./'+path,{method,redirect:'error',headers:{Authorization:'Bearer '+token},cache:'no-store'})
 if(!r.ok)throw Error(({401:'Vuelve a iniciar sesión en Orbit.',403:'Acceso restringido al equipo de producción.'})[r.status]||'Actualiza la bandeja y revisa la selección de fotos.')
 return r
}
let busy=false,url=null
modal.addEventListener('close',()=>{
 video.pause();video.removeAttribute('src');video.load()
 el('#save').removeAttribute('href')
 if(url)URL.revokeObjectURL(url)
 url=null
})
function node(parent,tag,value){
 const n=document.createElement(tag)
 if(value)n.textContent=value
 parent.appendChild(n)
 return n
}
async function refresh(){
 if(busy||modal.open)return
 busy=true
 try{
  const {jobs,last}=await (await call('bandeja')).json()
  el('#list').replaceChildren()
  statusLine.textContent=jobs.length+' pedidos · '+(last?'Última consulta '+new Date(last).toLocaleTimeString('es-CO'):'Sincronizando')
  for(const j of jobs){
   const row=node(el('#list'),'article'),desc=node(row,'div')
   node(desc,'h2',j.name)
   const timing=j.renderSeconds?' · '+Math.floor(j.renderSeconds/60)+' min '+j.renderSeconds%60+' s':''
   node(desc,'small',new Date(j.received).toLocaleDateString('es-CO')+' · '+labels[j.state]+(j.progress?' '+j.progress+' %':'')+timing)
   if(j.state==='revisar')node(desc,'p',j.copy[0].map(x=>x[1]).join('  ·  '))
   const ready=j.state==='revisar'
   if(!ready&&!['pendiente','descarga','error','caducado'].includes(j.state))continue
   const b=node(row,'button',ready?'Ver corte':'Generar en privado')
   b.onclick=async()=>{
    if(busy)return
    busy=true;b.disabled=true;b.textContent='Cargando…'
    try{
     if(ready){
      const r=await call(j.id+'/video/'+j.digest)
      url=URL.createObjectURL(await r.blob())
      el('#save').href=url;video.src=url;modal.showModal();video.play().catch(()=>{})
     }else await call(j.id+'/generar','POST')
    }catch(e){statusLine.textContent=e.message;return}
    finally{busy=false;b.disabled=false;b.textContent=ready?'Ver corte':'Generar en privado'}
    if(!ready)refresh()
   }
  }
 }catch(e){statusLine.textContent=e.message}
 finally{busy=false}
}
el('#refresh').onclick=refresh
refresh()
setInterval(()=>{if(!document.hidden)refresh()},20000)
