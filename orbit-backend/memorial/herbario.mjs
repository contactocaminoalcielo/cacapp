// Herbario nocturno. Los fondos son comunes y no contienen datos del pedido.
import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fechaLarga, fotoValida } from './datos.mjs'
const run = promisify(execFile)
const root = path.dirname(fileURLToPath(import.meta.url))
const cap = (x,d,min,max) => Number.isFinite(+x) ? Math.max(min,Math.min(max,+x)) : d
const maxBytes = 24*1024*1024

async function descargar({photo, servicioId, itemId}) {
  if (!fotoValida(photo,servicioId,itemId)) throw Error('La foto no corresponde al memorial del servicio.')
  const res = await fetch(photo,{redirect:'error',signal:AbortSignal.timeout(30000)})
  if (!res.ok || Number(res.headers.get('content-length'))>maxBytes) throw Error('Foto inaccesible o demasiado grande.')
  let n=0
  const data=[]
  for await(const block of res.body) {
    if ((n+=block.length)>maxBytes) throw Error('La foto supera 24 MB.')
    data.push(block)
  }
  return Buffer.concat(data)
}

async function ff(cwd, args) {
  return run('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y','-filter_threads','1','-filter_complex_threads','1',...args],{cwd,encoding:'buffer',maxBuffer:12*1024*1024,timeout:180000})
}

// El ancho se mide después de dibujar las letras. Los acentos se incluyen en la caja.
// El texto del cliente siempre viaja en archivos de datos, nunca dentro de un filtro.
async function titulo(dir,id,text,font,height,width,color){
  const chars=Array.from(text)
  if (!chars.length || chars.length>90 || /[\p{Cc}\p{Cf}]/u.test(text)) throw Error('Revisar contenido del título.')
  const W=8192,H=256
  await fs.writeFile(path.join(dir,id+'.txt'),chars.join(chars.length>20?'\u200a':'\u2009'))
  await fs.copyFile(path.join(root,'public/fonts',font+'.ttf'),path.join(dir,id+'.ttf'))
  const {stdout:raw}=await ff(dir,['-f','lavfi','-i','color=black:s='+W+'x'+H,
    '-vf','drawtext=fontfile='+id+'.ttf:textfile='+id+'.txt:expansion=none:fontsize=120:x=20:y=42:fontcolor=white,format=gray',
    '-frames:v','1','-threads','1','-f','rawvideo','pipe:1'])
  let l=W,r=0,u=H,b=0
  for(let y=0;y<H;y++)for(let x=0;x<W;x++) if(raw[y*W+x]>32){
    l=Math.min(x,l);r=Math.max(x,r);u=Math.min(y,u);b=Math.max(y,b)
  }
  if(r<l || r>=W-3 || b>=H-3) throw Error('Revisar longitud del nombre.')
  const w=r-l+5,h=b-u+5
  const factor=Math.min(width/w,height/h)
  if(id==='nombre' && h*factor<35) throw Error('Nombre demasiado largo. Revisar antes de generar.')
  const pixels=Buffer.alloc(w*h*4)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const offset=(j*w+i)*4
    pixels[offset]=color[0];pixels[offset+1]=color[1];pixels[offset+2]=color[2]
    const ix=(j+u-2)*W+i+l-2
    pixels[offset+3]=id==='fecha'?Math.max(raw[ix],raw[ix+1],raw[ix+2],raw[ix-1],raw[ix+W],raw[ix-W]):raw[ix]
  }
  await fs.writeFile(path.join(dir,id+'.rgba'),pixels)
  const dim=[Math.round(w*factor),Math.round(h*factor)]
  await ff(dir,['-f','rawvideo','-pixel_format','rgba','-video_size',w+'x'+h,'-i',id+'.rgba','-vf','scale='+dim.join(':')+':flags=lanczos','-frames:v','1','-threads','1',id+'.png'])
}

export async function render(payload, prueba=null) {
  const {name,date,compositionId,outPath}=payload
  const nombre=String(name||'').trim().normalize('NFC').toLocaleUpperCase('es')
  const fecha=fechaLarga(date)
  if(payload.frase && payload.frase.trim()!=='Siempre en nuestro corazón')throw Error('La dedicatoria configurada cambió. Revisar la plantilla antes de publicar.')
  if(!nombre||!fecha||!outPath) throw Error('Nombre o fecha del memorial sin confirmar.')
  const vertical=compositionId==='MemorialVertical'
  const ratio=vertical?'9x16':'4x5'
  const H=vertical?1920:1350
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'herbario-'))
  const dest=path.resolve(outPath),tmp=dest+'.parcial.mp4'
  try{
    const data=prueba || await descargar(payload)
    const magic=data.subarray(0,12).toString('hex')
    if(!/^(ffd8ff|89504e470d0a1a0a|52494646........57454250)/.test(magic))throw Error('La foto debe ser JPEG, PNG o WebP.')
    await fs.writeFile(path.join(dir,'imagen'),data)
    const opts=['-protocol_whitelist','file','-threads','1','-max_pixels','65000000']
    const {stdout:dim}=await run('ffprobe',['-v','error',...opts,'-select_streams','v:0','-show_entries','stream=width,height','-of','csv=p=0','imagen'],{cwd:dir,timeout:12000})
    const [w,h]=dim.trim().split(',').map(Number)
    if(!(w>0&&h>0&&w*h<=65000000&&Math.max(w/h,h/w)<12))throw Error('Dimensiones de la foto no válidas.')
    await titulo(dir,'nombre',nombre,'Playfair',85,796,[254,250,239])
    await titulo(dir,'fecha',fecha,'Nunito',29,510,[255,207,126])
    // La foto entera queda dentro de las cuatro esquinas curvas al 100 %.
    // El mismo original desenfocado rellena el espacio sobrante. Solo el ajuste manual amplía.
    const zoom=cap(payload.zoom,1,1,3),x=cap(payload.posX,50,0,100)/100,y=cap(payload.posY,50,0,100)/100
    const fw=Math.round(536*zoom),fh=Math.round(510*zoom)
    const prep='[0:v]setsar=1,split=2[a][b];[a]scale=590:562:force_original_aspect_ratio=increase,crop=590:562,gblur=sigma=19,eq=brightness=-0.06[back];[b]scale='+fw+':'+fh+':force_original_aspect_ratio=decrease:flags=lanczos[front];[back][front]overlay=(W-w)*'+x+':(H-h)*'+y+':format=auto,format=rgb24[pic]'
    await ff(dir,[...opts,'-i','imagen','-filter_complex',prep,'-map','[pic]','-frames:v','1','-threads','1','foto.png'])
    const ny=vertical?1284:1000,dy=vertical?1392:1103
    const graph=[
      '[1:v]scale=in_range=tv:out_range=full,format=gray,crop=590:562:245:'+(vertical?499:242)+'[matte]',
      '[2:v]format=yuva444p[portrait]',
      '[portrait][matte]alphamerge[masked]',
      '[0:v][masked]overlay=245:'+(vertical?499:242)+':format=yuv444[frame]',
      '[3:v]format=rgba,fade=t=in:st=2.67:d=0.95:alpha=1[title]',
      '[4:v]format=rgba,fade=t=in:st=3.35:d=0.95:alpha=1[date]',
      '[frame][title]overlay=(W-w)/2:'+ny+'-h/2+12*clip((3.62-t)/0.95\\,0\\,1):format=yuv444[named]',
      '[named][date]overlay=(W-w)/2:'+dy+'-h/2+12*clip((4.30-t)/0.95\\,0\\,1):format=yuv444,format=yuv420p[out]'
    ].join(';')
    const still=n=>['-threads','1','-loop','1','-framerate','30','-i',n+'.png']
    await ff(dir,['-threads','2','-i',path.join(root,'herbario','fondo-'+ratio+'.mp4'),'-threads','1','-i',path.join(root,'herbario','marco-'+ratio+'.mp4'),...still('foto'),...still('nombre'),...still('fecha'),
      '-filter_complex',graph,'-map','[out]','-map','0:a:0','-t','12','-c:a','copy','-c:v','libx264','-preset','veryfast','-crf','16','-threads','2','-movflags','+faststart',tmp])
    const {stdout}=await run('ffprobe',['-v','error','-show_streams','-of','json',tmp])
    const [v,a]=JSON.parse(stdout).streams
    if(v?.width!==1080||v.height!==H||v.nb_frames!=='360'||a?.codec_name!=='aac'||Math.abs(+a.duration-12)>.06)throw Error('El memorial no pasó el control de formato o duración.')
    await fs.rename(tmp,dest)
    return {fuente:createHash('sha256').update(data).digest('hex'),digest:createHash('sha256').update(await fs.readFile(dest)).digest('hex')}
  } finally {
    await fs.rm(dir,{recursive:true,force:true})
    await fs.rm(tmp,{force:true})
  }
}
