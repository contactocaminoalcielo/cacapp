// La película empieza con un fundido negro. La portada se calcula en memoria
// a partir del mismo blob ya verificado, sin mover el reproductor de la familia.
export function portadaCine(src,mostrar,doc=document){
  const video=doc.createElement('video')
  let closed=false
  function release(){
    if(closed)return
    closed=true
    clearTimeout(timer)
    video.onloadedmetadata=video.onseeked=video.onerror=null
    video.removeAttribute('src')
    video.load()
  }
  const timer=setTimeout(release,8000)
  video.muted=true
  video.playsInline=true
  video.preload='auto'
  video.onerror=release
  video.onloadedmetadata=()=>{
    if(closed||!Number.isFinite(video.duration)||video.duration<4)return release()
    video.currentTime=3
  }
  video.onseeked=()=>{
    if(closed)return
    try{
      if(video.readyState<2||Math.abs(video.currentTime-3)>.2||!video.videoWidth||!video.videoHeight)return
      const canvas=doc.createElement('canvas')
      canvas.width=Math.min(960,video.videoWidth)
      canvas.height=Math.round(canvas.width*video.videoHeight/video.videoWidth)
      const ctx=canvas.getContext('2d')
      if(!ctx)return
      ctx.drawImage(video,0,0,canvas.width,canvas.height)
      mostrar(canvas.toDataURL('image/jpeg',.9))
    }catch{
      // La película sigue disponible si no se puede decodificar una portada.
    }finally{release()}
  }
  video.src=src
  return release
}
