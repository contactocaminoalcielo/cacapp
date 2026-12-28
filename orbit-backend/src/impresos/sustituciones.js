import { createHash } from 'node:crypto'
import { setTimeout as esperar } from 'node:timers/promises'
import sharp from 'sharp'
import { leerRetrato, detectar, fotoPropia } from '../studio-retrato.js'
import { focoVisual } from './foco.js'
import { evaluarCorte } from './corte.js'

const clave = valor => createHash('sha256').update(JSON.stringify(valor)).digest('hex')
const foto = bytes => sharp(bytes,{limitInputPixels:40000000}).rotate()

// Identificar la toma y su posición de origen sin guardar otra URL del portal.
// Se comprueban las referencias contra los originales vigentes incluso al editar.
export function catalogo(r,otras) {
  const espacios=r.pieza==='afiche' ? 6 : 2
  const extras=r.fotos.slice(espacios).flatMap((url,i)=>
    fotoPropia({...r,fotos:[url]},r.reutilizadas?.includes(url))
      ? [{url,item:r.id,pieza:r.pieza,indice:espacios+i}] : [])
  return [...extras,...otras].slice(0,12).map(f=>({...f,
    huella:clave([r.servicio,r.mascota,f.item,f.indice,f.pieza,f.url])}))
}

export const firmaCatalogo = lista => clave(lista.map(f=>f.huella))

export async function analizarOriginal(bytes,activo=true,vision=detectar) {
  if (!activo) return {bytes}
  let sujeto
  try { sujeto=await vision(bytes) } catch (error) {
    // Una desconexión del servicio puede interrumpir la lectura. Solo
    // reintentar una vez ese caso, sin repetir rechazos ni tiempos agotados.
    if (['ECONNRESET','ECONNREFUSED','UND_ERR_SOCKET','EAI_AGAIN'].includes(error?.cause?.code)) {
      await esperar(1200)
      try { sujeto=await vision(bytes) } catch { /* Conservar la original para revisión. */ }
    }
  }
  if (!sujeto) return {bytes}
  const meta=await foto(bytes).metadata()
  const [w,h]=meta.orientation>=5 ? [meta.height,meta.width] : [meta.width,meta.height]
  const foco=sujeto.cabeza ? null : await focoVisual(bytes)
  return {bytes,sujeto,w,h,foco,corte:evaluarCorte(sujeto,foco,{w,h})}
}

// Una foto subida dos veces puede tener otra ruta, tamaño, EXIF o compresión.
async function miniatura(bytes) {
  return foto(bytes).flatten({background:'#fff'}).resize(32,32,{fit:'fill'})
    .toColourspace('srgb').raw().toBuffer()
}
function repetida(a,b) {
  let total=0
  for (let i=0;i<a.length;i++) {
    total+=Math.abs(a[i]-b[i])
    if (total>3*a.length) return false
  }
  return true
}

// Evaluar primero los otros impresos. Limitar descargas, tiempo y memoria del
// trabajador. Un fallo en una candidata no invalida las fotos del encargo.
export async function sustituir(r,entradas,deps) {
  const cortes=[...new Map(entradas.filter(e=>e.corte?.cortada).map(e=>[e.indice,e])).values()]
  if (!cortes.length) return
  const lista=catalogo(r,await r.buscarAlternativas?.() || [])
  const usadas=[]
  if (lista.length) for (const e of entradas) usadas.push(await miniatura(e.bytes))
  const mejores=[]
  const fin=Date.now()+180000
  for (const origen of lista) {
    if (Date.now()>fin) break
    if (origen.pieza==='otro' && mejores.length===cortes.length) break
    try {
      const bytes=await leerRetrato({fotos:[origen.url]},deps)
      if (!bytes) continue
      const mini=await miniatura(bytes)
      if (usadas.some(otra=>repetida(mini,otra))) continue
      const foto=await analizarOriginal(bytes,true,deps.detectar)
      if (!foto.corte?.apta || Math.min(foto.w,foto.h)<480) continue
      const valor=foto.corte.calidad+.12*Math.min(1,Math.min(foto.w,foto.h)/1200)
      usadas.push(mini)
      mejores.push({foto,origen,valor})
      mejores.sort((a,b)=>b.valor-a.valor)
      if (mejores.length>cortes.length) mejores.pop()
    } catch { /* Imagen ausente o ilegible. Continuar con el siguiente original. */ }
  }
  for (const e of cortes) {
    const candidata=mejores.shift()
    if (!candidata) continue
    const {foto,origen:{huella,indice,pieza}}=candidata
    const sustitucion={huella,indice,pieza,motivo:e.corte.motivo}
    if (candidata.origen.item===r.id) sustitucion.mismoPedido=true
    // Un pedido de una sola foto puede imprimirla en las dos postales.
    // Su índice debe identificar la misma toma al editar cualquiera de ellas.
    for (const destino of entradas) if (destino.indice===e.indice) Object.assign(destino,foto,{sustitucion})
  }
  // Si falta una toma, se podrá reintentar al recibir otra de la misma mascota.
  if (cortes.some(e=>!e.sustitucion)) return firmaCatalogo(lista)
}
