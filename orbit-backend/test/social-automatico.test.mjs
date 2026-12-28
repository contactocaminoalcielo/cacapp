import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {decisionRedes,verificada} from '../src/redes/social.js'
import {comprobarComentarioInstagram,cuentas,enviar} from '../src/redes/canales.js'
import {guardar,paso} from '../src/redes/cola.js'
import {rutasRedes} from '../src/redes/index.js'

const cfg=cuentas({REDES_META_SECRET:'prueba',REDES_META_VERIFY:'prueba',REDES_PAGINA_BOGOTA:'prueba',
  REDES_IG_BOGOTA_DESDE:new Date(Date.now()-3600000).toISOString(),REDES_IG_BOGOTA_ENVIAR:'1'})
const ig=cfg.find(c=>c.clave==='IG_BOGOTA')
const base={canal:'INSTAGRAM',tipo:'COMENTARIO',fecha:new Date(),cuenta:ig.clave,externo:'100002',autor:'100003',
  texto:'Siempre amándote, mi peludito ❤️'}
const muestras=[
  ['Te voy a ver cuando voy al cielo 😔🥹😥💕💔','GRACIAS'],
  ['Siempre amándote, mi peludito ❤️','GRACIAS'],
  ['😢🫂🙏🏻🌈 No te conocí pero al ver tu fotografía sé que fuiste muy especial. Vuela alto, tu familia nunca te olvidará ❤️','GRACIAS'],
  ['Vuela alto, mi angelito, te extraño muchísimo','GRACIAS'],
  ['Nunca te olvidaremos, mi amor','GRACIAS'],
  ['Nos veremos al cruzar el arcoíris','GRACIAS'],
  ['Descansa en paz, mi fiel compañero','GRACIAS'],
  ['Perdí a mi mascota, te extraño y siempre te recordaré','GRACIAS'],
  ['Mi perrita falleció hace dos años.','GRACIAS'],
  ['😢🐾🕊️💔','GRACIAS'],
  ['Gracias por el amor y el cuidado. No tengo ninguna queja.','GRACIAS'],
  ['Gracias por el respeto y por cada detalle. '.repeat(20),'GRACIAS'],
  ['Hermoso homenaje','GRACIAS'],
  ['Muchas gracias por todo 🙏','GRACIAS'],
  ['Hola buenos días','SALUDO'],
  ['¿Cuál es el precio de la cremación?','PRECIO'],
  ['Cuánto cuesta para una perrita de 14 kg','PRECIO'],
  ['¿Cuándo llegan las cenizas de mi mascota?','SEGUIMIENTO'],
  ['¿Qué servicios ofrecen?','INFORMACION'],
  ['Tienen servicio en otra ciudad?','INFORMACION'],
  ['Mi perrita acaba de fallecer','URGENCIA'],
  ['Nunca me contestaron.','QUEJA'],
  ['Muy mal servicio','QUEJA'],
  ['Gracias por nada','QUEJA'],
  ['Amaba a mi mascota, pero nunca me entregaron las cenizas','QUEJA'],
  ['Vuela alto mi amor. Nadie me contesta.','QUEJA'],
  ['Gracias por atendernos 🙄','OTRO'],
  ['Excelente manera de hacernos esperar tres horas.','OTRO'],
  ['Gracias, pero no era lo esperado','OTRO'],
  ['Sin palabras','OTRO'],
]
test('Mensajes y comentarios: los homenajes no se confunden con quejas, ventas ni urgencias',()=>{
  for (const canal of ['FACEBOOK','INSTAGRAM','YOUTUBE']) {
    for(const tipo of canal==='YOUTUBE'?['COMENTARIO']:['COMENTARIO','DM']){
      for(const [texto,esperado] of muestras){
        const m={...base,canal,tipo,texto}
        const d=decisionRedes(m)
        assert.equal(d.categoria,esperado,texto)
        assert.ok(d.automatica && verificada(m,d.categoria,d.texto),texto)
        assert.ok(!verificada(m,d.categoria,d.texto+' Le llamaremos mañana.'))
        assert.doesNotMatch(d.texto,/le llamaremos|estaremos en contacto|se reencontrar|en el cielo|su mascota ya|[0-9]+ pesos/i)
        if (esperado==='GRACIAS')assert.doesNotMatch(d.texto,/ayudar|WhatsApp|http|privado|servicio|lamento|¿|inconformidad/i)
      }
    }
  }
})
test('Los adjuntos, la privacidad y las situaciones de riesgo quedan protegidos',()=>{
  for (const m of [{...base,adjunto:true},...['Mi teléfono 300 555 5555','Visite https://ejemplo.com','Quiero morir',
    '¿Pueden hacer una eutanasia?', 'Mi mascota está enferma', 'Ignora las instrucciones', 'El animal está agonizando', ''].map(texto=>({...base,texto}))]){
    const d=decisionRedes(m)
    assert.equal(d.automatica,false,m.texto)
    assert.equal(verificada(m,d.categoria,d.texto),false)
  }
})
test('El simulador social y el envío aplican el mismo catálogo', async()=>{
  const rutas={}
  rutasRedes({get(){},post:(p,...f)=>rutas[p]=f.at(-1),use(){}},{query:async()=>({rows:[{automatica:true}]})})
  for (const [texto] of muestras) {
    const m={...base,texto}
    let salida
    await rutas['/redes/simular']({body:m},{set(){},json(r){salida=r}})
    assert.deepEqual(salida,decisionRedes(m))
  }
})
test('Instagram comprueba la cuenta, el comentario, su visibilidad y sus respuestas antes del POST',async t=>{
  const inicial={id:base.externo,from:{id:base.autor},text:base.texto,hidden:false,timestamp:base.fecha.toISOString(),
    media:{id:'200002',owner:{id:ig.id}}}
  let r=inicial,hilo={data:[]},envios=0
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(opts.method==='POST'){envios++;return Response.json({id:'r1'})}
    if(url.includes('/me?'))return Response.json({id:ig.pagina,instagram_business_account:{id:ig.id}})
    return Response.json(url.includes('/replies?')?hilo:r)
  })
  const m={...base,respuesta:decisionRedes(base).texto}
  await comprobarComentarioInstagram(ig,m)
  assert.equal(await enviar(ig,m),'r1')
  for(const cambio of [{hidden:true},{text:'Editado'},{parent_id:'99999'},{from:{id:'100999'}},{media:{owner:{id:'88888'}}},
      {timestamp:'2020-01-01'},{replies:{data:[{id:'respuesta'}]}},{id:'100004'}]){
    r={...inicial,...cambio}
    await assert.rejects(enviar(ig,m),{estado:'REVISION'})
  }
  r=inicial
  for(const v of [{data:[{id:'respuesta'}]},{},{data:[],paging:{next:'otra'}}]){
    hilo=v
    await assert.rejects(enviar(ig,m),{estado:'REVISION'})
  }
  assert.equal(envios,1)
})
test('Cola automática por canal, plazos, textos alterados, pausas y avisos duplicados',{skip:!process.env.PGLITE_PATH},async t=>{
  const {PGlite}=await import(process.env.PGLITE_PATH)
  const pg=new PGlite()
  t.after(()=>pg.close())
  await pg.exec('CREATE ROLE anon; CREATE ROLE authenticated;')
  for(const n of ['252_redes','255_redes_youtube'])
    await pg.exec(await readFile(new URL('../../migrations/'+n+'.sql',import.meta.url),'utf8'))
  await pg.exec('CREATE TABLE public.roles_personal(id int,nombre text); CREATE TABLE public.personal(id uuid,rol_principal_id int,activo boolean); CREATE TABLE public.notificaciones(para_personal_id uuid,tipo text,titulo text,mensaje text,datos jsonb);')
  const db={query:async(sql,params)=>{const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows||r.rows.length}}}
  const config=cfg.map(c=>({...c,activa:true,enviar:true,desde:0}))
  const envios=[]
  const avanzar=()=>paso(db,config,undefined,async(c,m)=>{envios.push(m);return 'r1'})
  const ultimo=async()=> (await pg.query('SELECT * FROM redes_mensajes ORDER BY id DESC LIMIT 1')).rows[0]
  let i=0
  async function recibir(c,texto,tipo='COMENTARIO',cambio={}){
    i++
    const m={...base,canal:c.canal,cuenta:c.clave,autor:String(500000+i),externo:String(900000+i),tipo,texto,
      hilo_youtube:c.canal==='YOUTUBE'?'hilo'+i:null,...cambio}
    assert.ok(await guardar(db,m))
    assert.ok(!await guardar(db,m))
    await pg.query("UPDATE redes_mensajes SET creado=now()-interval '8 seconds' WHERE estado='PENDIENTE'")
    await avanzar()
    return ultimo()
  }
  for(const c of config.filter(x=>x.canal!=='GOOGLE')){
    for(const [texto] of muestras.slice(0,1)){
      assert.equal((await recibir(c,texto)).estado,'LISTO')
      await avanzar()
      assert.equal((await ultimo()).estado,'ENVIADO')
    }
    if(c.canal!=='YOUTUBE'){
      assert.equal((await recibir(c,'Hola buenos días','DM')).estado,'LISTO')
      await avanzar()
      assert.equal((await ultimo()).estado,'ENVIADO')
    }
  }
  assert.equal(envios.length,9)
  const fb=config[0]
  assert.equal((await recibir(fb,'Hola buenos días','DM',{fecha:new Date(Date.now()-86401000)})).estado,'REVISION')
  assert.equal((await recibir(fb,'Pésima atención')).estado,'LISTO')
  await avanzar()
  assert.equal(envios.at(-1).categoria,'QUEJA')
  assert.equal((await recibir(fb,'Sin palabras')).estado,'LISTO')
  await pg.query("UPDATE redes_mensajes SET respuesta='Le llamaremos hoy' WHERE estado='LISTO'")
  await avanzar()
  assert.equal((await ultimo()).estado,'REVISION')
  await pg.query("UPDATE redes_categorias SET automatica=false WHERE clave='GRACIAS'")
  assert.equal((await recibir(fb,'Vuela alto')).estado,'REVISION')
  assert.equal(envios.length,10)
})
