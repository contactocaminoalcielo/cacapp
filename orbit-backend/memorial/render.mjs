import {render} from './herbario.mjs'
try {
  const payload=JSON.parse(process.argv[2])
  const control=await render(payload)
  process.stdout.write(JSON.stringify({ok:true,control,outPath:payload.outPath}))
} catch(error) {
  const detail=error.cmd||error.code?'No se pudo procesar la foto o el audio. Revisar el archivo y volver a generar.':error.message
  process.stdout.write(JSON.stringify({ok:false,error:detail}))
  process.exitCode=1
}
