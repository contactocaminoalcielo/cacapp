// node tests/studio-turno.mjs · datos ficticios, tráfico limitado a loopback.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { destino, nocheDe, rutaPrueba, ultimoCierre } from '../src/pages/studio/estadoTurno.mjs'

assert.equal(nocheDe('2027-01-01T02:59:59Z'), '')
assert.equal(nocheDe('2027-01-01T03:00:00Z'), '2026-12-31')
assert.equal(nocheDe('2027-01-01T10:59:59Z'), '2026-12-31')
assert.equal(nocheDe('2027-01-01T11:00:00Z'), '')
assert.equal(ultimoCierre('2027-01-01T10:59:59Z'), '2026-12-30')
assert.equal(ultimoCierre('2027-01-01T11:00:00Z'), '2026-12-31')
for (const enlace of ['http://youtube.com/abc','javascript:alert(0)','https://instagram.com.invalid/', 'https://user@youtube.com/'])
  assert.equal(destino({ tipo:'VIDEO', estado:'PUBLICADO', enlace }), null)
assert.equal(destino({ tipo:'VIDEO', estado:'LISTO', enlace:'https://youtube.com/abc' }), null)
assert.equal(rutaPrueba({ tipo:'ALTAR', item_id:'../../../otro' }), null)

const servidor = await createServer({
  configFile:false, envFile:false, logLevel:'error',
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
  cacheDir:'node_modules/.vite-turno',
  optimizeDeps:{entries:['src/pages/studio/Turno.jsx'], include:['react-dom/client','react-router-dom']},
  resolve:{alias:{'@':resolve('src')}},
  plugins:[react(),tailwindcss(),{
    name:'turno-aislado', enforce:'pre',
    configureServer(vite) {
      vite.middlewares.use('/prueba',(_req,res)=>{
        res.setHeader('Content-Type','text/html')
        res.end('<!doctype html><meta charset="utf-8"><div id="raiz"></div><script type="module" src="/inicio.jsx"></script>')
      })
    },
    resolveId(id){if(id==='/inicio.jsx')return id},
    load(id) {
      if(id==='/inicio.jsx') return `
        import {createRoot} from 'react-dom/client'
        import {MemoryRouter} from 'react-router-dom'
        import {ConfirmProvider} from '@/contexts/ConfirmContext'
        import Turno from '@/pages/studio/Turno'
        import '@/index.css'
        import '@/pages/studio/studio.css'
        createRoot(document.getElementById('raiz')).render(
          <MemoryRouter><ConfirmProvider><main className="mx-auto max-w-6xl p-4">
            <Turno soloLectura={location.search==='?consulta'}/>
          </main></ConfirmProvider></MemoryRouter>)`
      if(id.endsWith('/src/lib/supabase.js')) return 'export const db = {}'
      if(id.endsWith('/src/lib/orbitApi.js')) return `
        export function orbitApiBlob(){ throw Error('Sin archivos reales') }
        export async function orbitApi(path,options={}) {
          const res=await fetch(path,{method:options.method,body:JSON.stringify(options.body)})
          if(!res.ok) throw Error('Prueba sin conexión')
          return res.json()
        }`
    },
  }],
})

const servicio_id='00000000-0000-4000-b000-000000000001'
const fecha='2026-12-29T19:00:00Z', generado='2026-12-30T03:05:00Z', cierre='2026-12-30T10:22:00Z'
const pieza=(id,tipo,estado,otros={})=>({ id, tipo, estado, agente:'curador', fase:'GENERAR', actualizado_en:cierre, ...otros })
const eventos=[
  {agente:'Canal', estado:'PUBLICADO', fase:'PUBLICAR', fecha:cierre, motivo:'Visibilidad comprobada'},
  {agente:'Motor', estado:'LISTO', fase:'GENERAR', fecha:generado, motivo:'Archivo generado'},
  {agente:'Recepción', estado:'COLA', fase:'GENERAR', fecha, motivo:'Recepción diurna'},
]
const ejemplos=[
  {servicio_id, mascota:'Lúna', fecha, piezas:[
    pieza('1','VIDEO','PUBLICADO',{agente:'Canal',fase:'PUBLICAR',enlace:'https://www.youtube.com/watch?v=local',eventos}),
    pieza('2','MEMORIAL','PENDIENTE',{agente:'Publicación',fase:'PUBLICAR',motivo:'Falta permiso de publicación.',continuar:true}),
    pieza('3','SHORT','ERROR',{agente:'Supervisor',fase:'PUBLICAR',motivo:'Falta confirmar visibilidad.',enlace:'https://youtu.be/privado'}),
    pieza('4','ALTAR','REVISION',{item_id:servicio_id,agentes:[{clave:'curador',activo:true},{clave:'revisor',activo:false}]}),
    pieza('5','PHOTOBOOK','COLA'), pieza('6','POSTAL','COLA'), pieza('7','PIN','COLA'), pieza('8','MEMOPET','COLA'),
    pieza('9','AFICHE','COLA'),pieza('10','COJIN','COLA',{item_id:servicio_id}), pieza('11','CRISTAL','COLA',{item_id:servicio_id}),
  ]},
  {servicio_id:'11111111-0000-4000-b000-000000000002', mascota:'Sol', fecha, piezas:[pieza('12','VIDEO','COLA',{actualizado_en:fecha})]},
]
let navegador
try {
  await servidor.listen()
  const base=servidor.resolvedUrls.local[0]
  navegador=await chromium.launch({headless:true})
  for (const consulta of [false,true]) {
    const pagina=await navegador.newPage({viewport:consulta?{width:390,height:844}:{width:1280,height:980}, serviceWorkers:'block'})
    pagina.setDefaultTimeout(30000)
    const acciones=[], errores=[]
    let fallo=false
    const ahora='2026-12-30T11:38:00Z'
    const datos={pausa:false,activo:true,horario:false,actualizado_en:ahora,pulso_api:ahora,pulso_taller:ahora,sincronizado_en:ahora,casos:structuredClone(ejemplos)}
    pagina.on('pageerror',e=>errores.push(e.message))
    await pagina.route('**/*',async route=>{
      const req=route.request()
      if(!req.url().startsWith(base))return route.abort()
      if(req.url()!==base+'studio/turno')return route.continue()
      if(fallo)return route.fulfill({status:503,json:{}})
      if(req.method()==='GET')return route.fulfill({json:datos})
      const body=JSON.parse(req.postData())
      acciones.push(body)
      if(body.accion==='continuar') Object.assign(datos.casos[0].piezas[1],{estado:'COLA',continuar:false})
      else datos.pausa=body.accion==='pausar'
      return route.fulfill({json:{ok:true}})
    })
    await pagina.goto(base+'prueba'+(consulta?'?consulta':''),{timeout:90000})
    const boton=name=>pagina.getByRole('button',{name,exact:typeof name==='string'})
    const ver=async name=>pagina.getByText(name,{exact:true}).first().waitFor()
    await boton(/Lúna/).click()
    await ver('Falta permiso de publicación.')
    await ver('Falló la publicación')
    assert.equal(await pagina.getByRole('link',{name:'Ver en YouTube'}).count(),consulta?0:1)
    assert.equal(await pagina.locator('a[href*=privado]').count(),0)
    assert.equal(await pagina.getByRole('link',{name:'Abrir pedido'}).getAttribute('href'),'/studio?v=cola&pieza=altar&pedido='+servicio_id)
    assert.equal(await boton('Pausar turno').count(),consulta?0:1)
    assert.equal(await boton('Continuar en cola').count(),consulta?0:1)
    if(!consulta) await boton('Diseño personalizado con IA').first().waitFor()
    else assert.equal(await boton('Diseño personalizado con IA').count(),0)
    await pagina.getByText(/Actividad de agentes/).first().click()
    await ver('Archivo generado')
    await ver('Visibilidad comprobada')
    await pagina.getByText(/Actividad de agentes/).last().click()
    await ver('Control de calidad · Apagado')
    assert.equal(await pagina.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await boton('Último cierre').click()
    assert.equal(await pagina.getByLabel('Actividad en la noche del').inputValue(),'2026-12-29')
    if(process.env.ORBIT_TURNO_CAPTURAS) {
      await pagina.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
      await pagina.screenshot({path:resolve(process.env.ORBIT_TURNO_CAPTURAS,consulta?'turno-movil.png':'turno-escritorio.png'),animations:'disabled'})
    }
    assert.equal(await boton(/Sol/).count(),0)
    assert.equal(await pagina.getByText('Recepción diurna').count(),0)
    await boton('Ver todo').click()
    await pagina.getByRole('searchbox').fill('luna')
    assert.equal(await boton(/Lúna/).count(),1)
    await boton(/Fallos/).click()
    assert.equal(await pagina.getByRole('heading',{level:3}).count(),1)
    await boton('Ver todo').click()
    if(!consulta) {
      await boton('Pausar turno').click()
      await boton('Cancelar').click()
      assert.deepEqual(acciones,[])
      await boton('Pausar turno').click()
      await boton('Pausar').click()
      await boton('Reanudar turno').click()
      await boton('Reanudar').click()
      await boton('Continuar en cola').click()
      await pagina.getByRole('alertdialog').or(pagina.getByRole('dialog')).getByRole('button',{name:'Continuar en cola'}).click()
      await ver('Solicitud registrada. Comprueba el estado de la pieza.')
      assert.deepEqual(acciones,[{accion:'pausar'},{accion:'reanudar'},{accion:'continuar',id:'2'}])
      fallo=true
      await boton('Actualizar').click()
      await pagina.getByRole('alert').waitFor()
      assert.equal(await boton('Pausar turno').count(),0)
      fallo=false
      datos.incidencia='Falta la señal reciente del taller.'
      await boton('Actualizar').click()
      await ver(datos.incidencia)
    } else assert.deepEqual(acciones,[])
    assert.deepEqual(errores,[])
    console.log('Turno de Studio verificado ·', consulta?'consulta móvil':'gestión de escritorio')
    await pagina.close()
  }
} finally {
  await navegador?.close()
  await servidor.close()
}
