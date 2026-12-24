import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cuentas, eventosMeta } from '../src/redes/canales.js'
import { clasificar } from '../src/redes/valeria.js'
import { guardar, paso, revisar } from '../src/redes/cola.js'

const inicio=new Date(Date.now()-120000).toISOString()
const config=cuentas({
  REDES_META_SECRET:'simulado',REDES_META_VERIFY:'simulado',REDES_PAGINA_BOGOTA:'simulado',
  REDES_IG_BOGOTA_DESDE:inicio,REDES_IG_BOGOTA_ENVIAR:'1',
  REDES_FB_BOGOTA_DESDE:inicio,REDES_FB_BOGOTA_ENVIAR:'1',
  REDES_PAGINA_MEMORIALES:'simulado',REDES_IG_MEMORIALES_DESDE:inicio,
})
const [fb,ig,,otro]=config
function evento(mid,msg,cuenta=ig,autor='1234567',destino=cuenta.id,ts=Date.now()) {
  return eventosMeta({object:cuenta===fb?'page':'instagram',entry:[{id:cuenta.id,messaging:[
    {sender:{id:autor},recipient:{id:destino},timestamp:ts,message:{mid,...msg}}
  ]}]},config)
}
const retirado={is_deleted:true}
test('Instagram acepta solo anulaciones identificadas de la cuenta, sin guardar texto ni adjuntos',()=>{
  const [m]=evento('mid1',{...retirado,text:'ejemplo',attachments:[{}]})
  assert.equal(m.anulado,true)
  assert.equal(m.texto,undefined)
  assert.equal(m.cuenta,ig.clave)
  for(const args of [
    ['',retirado],['id',{is_deleted:'false'}],['id',retirado,fb],
    ['id',retirado,ig,ig.id],['id',retirado,ig,'1234567',otro.id],
    ['id',retirado,ig,'1234567',ig.id,1],['id',{...retirado,is_echo:true}],
  ])assert.equal(evento(...args).length,0)
})

test('Cola de Instagram cancela incluso si se anula antes del original o al comprobar la página',
  {skip:!process.env.PGLITE_PATH}, async t=>{
    const {PGlite}=await import(process.env.PGLITE_PATH)
    const pg=new PGlite()
    t.after(()=>pg.close())
    await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated;')
    for(const nombre of ['252_redes','255_redes_youtube']){
      await pg.exec(await readFile(new URL('../../migrations/'+nombre+'.sql',import.meta.url),'utf8'))
    }
    const db={query:async(sql,params)=>{
      const r=await pg.query(sql,params)
      return {...r,rowCount:r.affectedRows||r.rows.length}
    }}
    const recibir=(...args)=>guardar(db,evento(...args)[0])
    // Simular otra conversación para no activar el freno de saludos repetidos.
    const autor=mid=>mid==='en-verificacion' ? '1234568' : '1234567'
    const dm=mid=>recibir(mid,{text:'Hola Valeria'},ig,autor(mid))
    const retirar=mid=>recibir(mid,retirado,ig,autor(mid))
    const fila=async mid=>(await pg.query('SELECT * FROM redes_mensajes WHERE cuenta=$1 AND externo=$2',[ig.clave,mid])).rows[0]
    const preparar=async mid=>{
      assert.ok(await dm(mid))
      await pg.query("UPDATE redes_mensajes SET creado=now()-interval '8 seconds' WHERE externo=$1",[mid])
      assert.ok(await paso(db,config,clasificar))
      assert.equal((await fila(mid)).estado,'LISTO')
    }
    // Anulación antes de la entrega inicial, reenvío, mensaje ya en cola y respuesta preparada.
    assert.ok(await retirar('antes'))
    assert.equal(await dm('antes'),false)
    assert.equal(await retirar('antes'),false)
    assert.ok(await dm('cola'))
    assert.ok(await retirar('cola'))
    await preparar('listo')
    await retirar('listo')
    assert.equal(await paso(db,config,clasificar),false)
    // Aislar cuenta y remitente incluso si se repite el mismo identificador.
    await preparar('control')
    assert.equal(await recibir('control',retirado,ig,'9999999'),false)
    assert.ok(await recibir('control',retirado,otro))
    assert.equal((await fila('control')).estado,'LISTO')
    let envios=0, durante=false
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
      if(opts.method==='GET') {
        if(durante) await retirar('en-verificacion')
        return Response.json({id:fb.id,instagram_business_account:{id:ig.id}})
      }
      envios++
      return Response.json({message_id:'simulado'})
    })
    await paso(db,config,clasificar)
    assert.equal((await fila('control')).estado,'ENVIADO')
    assert.equal(envios,1)
    durante=true
    await preparar('en-verificacion')
    await paso(db,config,clasificar)
    assert.equal(envios,1)
    for(const mid of ['antes','cola','listo','en-verificacion']){
      const m=await fila(mid)
      assert.equal(m.estado,'DESCARTADO')
      assert.equal(m.texto,'')
      assert.equal(m.autor,'')
      assert.equal(m.respuesta,null)
      assert.equal(m.borrador,null)
      assert.equal(m.error,null)
      assert.equal(await dm(mid),false)
      assert.ok(await revisar(db,m.id,null,'enviar','Mensaje de prueba',config))
    }
  })
