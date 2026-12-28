// node --experimental-test-module-mocks --test test/valeria.test.mjs
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'

let salida = ''
const avisos = []
mock.module('../src/db.js',{namedExports:{log:(...a)=>avisos.push(a.join(' ')),pool:{}}})
mock.module('../src/costos.js',{namedExports:{registrar(){}}})
mock.module('../src/redes/cerebro.js',{namedExports:{armarSistema:()=>[],armarMensaje:()=>[],cargarCerebro:async()=>({agente:{activo:true}})}})
mock.module('../src/motores/index.js',{namedExports:{pensar:async()=>{
  if (salida instanceof Error) throw salida
  return {texto:salida}
}}})
const { clasificar, proponer } = await import('../src/redes/valeria.js')

const dm = texto => ({canal:'INSTAGRAM',tipo:'DM',texto})
const libre = dm('Tienen servicio en Medellín?')
const json = '{"categoria":"OTRO","texto":"Con gusto le orientamos."}'

test('Valeria lee el borrador de la IA aunque venga dentro de un bloque de código',async()=>{
  for (const texto of [json,'```json\n'+json+'\n```','```\n'+json+'\n```','Aquí está:\n'+json]) {
    salida=texto
    const d=await proponer(libre)
    assert.equal(d.texto,'Con gusto le orientamos.',texto)
    assert.equal(d.motivo,'Borrador de Valeria para revisar')
    assert.equal(d.automatica,false,'Un texto libre nunca sale solo')
  }
})

test('Si la IA falla queda la sugerencia de respaldo y un registro sin contenido del mensaje',async()=>{
  for (const mala of ['sin formato','{"categoria":',new Error('Medellín')]) {
    salida=mala; avisos.length=0
    const d=await proponer(libre)
    assert.match(d.motivo,/IA no disponible/)
    assert.equal(d.automatica,false)
    assert.equal(avisos.length,1)
    assert.doesNotMatch(avisos[0],/Medell/)
  }
  salida='{"categoria":"SALUDO","texto":"x"}'
  assert.equal((await proponer(libre)).automatica,false)
})

test('Reconoce saludos y preguntas con las frases normales de un cliente',()=>{
  const casos = {
    SALUDO:['Hola','Hola buenas tardes','Hola, buenos días','Buenos días, ¿cómo están?','Hola Valeria, buenas noches',
      'Buenas tardes, ¿cómo está?','Hola 👋','Hola 😊','Holaaa'],
    PRECIO:['Hola, quisiera saber los precios de cremación','Buenas tardes, me gustaría saber cuánto cuesta la cremación',
      'Hola, ¿me pueden dar los precios?','Precio de la cremación para un perro','¿Cuánto cuesta la cremación de un gato? Gracias',
      'Hola buenas tardes, ¿qué precio tiene la cremación individual?'],
    INFORMACION:['Hola buenas, quiero información por favor','Me pueden dar información sobre la cremación',
      'Buenas noches, quisiera información de los planes, gracias','¿Me pueden decir dónde están ubicados?',
      'Hola, quería saber si atienden en Chía'],
    SEGUIMIENTO:['Buenos días, quiero saber cómo va mi servicio'],
    GRACIAS:['Muchas gracias','Gracias 🙏','Buenas tardes, muchas gracias por todo'],
    URGENCIA:['Hola buenas noches, mi perrito falleció'],
  }
  for (const [categoria,textos] of Object.entries(casos)) for (const texto of textos) {
    const d=clasificar(dm(texto))
    assert.deepEqual([d.categoria,d.automatica],[categoria,true],texto)
  }
})

test('Lo delicado o ambiguo sigue esperando a una persona',()=>{
  for (const texto of ['Hola buenas tardes, pésimo servicio','Buenos días, nadie me contesta','Hola, ¿cómo están las cenizas de Luna?',
    'Hola, ¿cómo está mi servicio de Rocky?','Hola buenas, mi perro está enfermo','Quisiera saber si hacen eutanasia',
    'Me pueden dar los precios y un descuento','Quiero saber por qué cobraron más','Hola, gracias pero sigo esperando',
    'Buenas tardes, mi teléfono es 3001234567','Hola, quisiera saber si falleció tranquilo','Hola, prueba',
    'Gracias 👎','Hola 😡','Hola 😭','Tienen servicio en Medellín?','Me pueden dar una respuesta','Quiero saber','Precio para un perro de 10 kilos']) {
    assert.equal(clasificar(dm(texto)).automatica,false,texto)
  }
})
