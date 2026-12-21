// Geometría única de la abertura de Herbario. Las dos máscaras miden lo
// mismo. En cada lado hay 4 px de transición y esquinas de radio 68 px.
export const MARCO = Object.freeze({ ancho:590, alto:562, borde:4, radio:68, seguroX:536, seguroY:510 })

const limitar = (v, d, min, max) => {
  const n = typeof v==='number' || typeof v==='string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d
}
export function normalizarAjuste(a) {
  if (!a || typeof a!=='object' || Array.isArray(a)) return null
  if (a.modo==='completa') return {modo:'completa',zoom:1,posX:50,posY:50}
  // En un retrato alto, dejar aire sobre las orejas. Una posición guardada
  // siempre manda, incluido el cero. Sin excedente vertical no hay desplazamiento.
  return {zoom:limitar(a.zoom,1,1,3),posX:limitar(a.posX,50,0,100),posY:limitar(a.posY,33,0,100)}
}

// Posición en porcentaje del sobrante, desde el extremo izquierdo/superior.
// El navegador mide la imagen ya orientada. FFmpeg hace lo mismo al decodificar.
export function recorte(ancho,alto,ajuste) {
  const {zoom,posX,posY}=normalizarAjuste(ajuste||{})
  const w=Math.max(1,Math.round(Math.min(ancho,alto*MARCO.ancho/MARCO.alto)/zoom))
  const h=Math.max(1,Math.round(Math.min(alto,ancho*MARCO.alto/MARCO.ancho)/zoom))
  return {w,h,x:Math.round((ancho-w)*posX/100),y:Math.round((alto-h)*posY/100)}
}

export function filtroFoto(input) {
  const {ancho:w,alto:h,seguroX,seguroY}=MARCO
  const {modo,zoom,posX,posY}=normalizarAjuste(input||{})
  if (modo==='completa') {
    return '[0:v]setsar=1,split=2[a][b];[a]scale='+w+':'+h+':force_original_aspect_ratio=increase,crop='+w+':'+h+',gblur=sigma=19,eq=brightness=-0.06[back];[b]scale='+seguroX+':'+seguroY+':force_original_aspect_ratio=decrease:flags=lanczos[front];[back][front]overlay=(W-w)/2:(H-h)/2:format=auto,format=rgb24[pic]'
  }
  // Usar iw/ih después de autorotate, no los del encabezado EXIF. Recortar
  // antes de ampliar evita imágenes intermedias gigantes en fotos panorámicas.
  const cw="max(1,round(min(iw,ih*"+w+"/"+h+")/"+zoom+"))"
  const ch="max(1,round(min(ih,iw*"+h+"/"+w+")/"+zoom+"))"
  return "[0:v]setsar=1,crop=w='"+cw+"':h='"+ch+"':x='round((iw-ow)*"+posX+"/100)':y='round((ih-oh)*"+posY+"/100)':exact=1,scale="+w+":"+h+":flags=lanczos,setsar=1,format=rgb24[pic]"
}
