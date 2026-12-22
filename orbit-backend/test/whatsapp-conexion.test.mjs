import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pool } from '../src/db.js'
import { enviarPlantillaGenerica } from '../src/whatsapp.js'

const solicitud = {
  telefono: '573000000000', plantillaNombre: 'prueba', idioma: 'es_MX',
  fromNumberId: '111', bodyParams: ['Luna'], personalId: 'usuario-ficticio',
}

function simular(t, { rechazar = false, documento = false, sinReserva = false } = {}) {
  for (const [nombre, valor] of Object.entries({
    WHATSAPP_ACCESS_TOKEN: 'token-simulado', WHATSAPP_OPERATIONAL_TRANSPORT: 'META',
  })) {
    const anterior = process.env[nombre]
    process.env[nombre] = valor
    t.after(() => { if (anterior == null) delete process.env[nombre]; else process.env[nombre] = anterior })
  }
  const consultas = []
  const db = {
    async query(sql) {
      consultas.push(sql)
      if (sql.includes('FROM public.agente_wa')) {
        return { rows: [{ id: 1, waba_id: 'cuenta', phone_number_ids: ['111'] }] }
      }
      if (sql.includes('FROM public.whatsapp_plantilla_cabecera')) {
        return { rows: [{ url: 'https://ejemplo.invalid/prueba.pdf', mime: 'application/pdf' }] }
      }
      return { rows: [{ id: 123 }] }
    },
  }
  const inesperada = async () => { throw new Error('Se solicitó una segunda conexión') }
  const conectar = t.mock.method(pool, 'connect', inesperada)
  const consultar = t.mock.method(pool, 'query', sinReserva ? db.query : inesperada)
  t.mock.method(globalThis, 'fetch', async (url, opciones) => {
    if (url.includes('/cuenta/message_templates?')) {
      const components = [{ type: 'BODY', text: 'Hola {{1}}' }]
      if (documento) components.unshift({ type: 'HEADER', format: 'DOCUMENT' })
      return Response.json({ data: [{ name: 'prueba', language: 'es_MX', status: 'APPROVED', components }] })
    }
    if (url.endsWith('/111/messages')) {
      const envio = JSON.parse(opciones.body)
      assert.equal(envio.template.name, 'prueba')
      assert.equal(envio.template.components.find(c => c.type === 'body').parameters[0].text, 'Luna')
      if (rechazar) return Response.json({ error: { message: 'Rechazo simulado' } }, { status: 400 })
      return Response.json({ messages: [{ id: 'wamid.prueba' }] })
    }
    if (url === 'https://ejemplo.invalid/prueba.pdf') return new Response('pdf simulado')
    throw new Error('URL no simulada')
  })
  t.after(() => {
    assert.equal(conectar.mock.callCount(), 0)
    assert.equal(consultar.mock.callCount(), sinReserva ? consultas.length : 0)
  })
  return { db, consultas }
}

test('Meta reutiliza el cliente reservado para agente, envío, adjunto y acuse', async t => {
  const { db, consultas } = simular(t, { documento: true })
  const r = await enviarPlantillaGenerica({ ...solicitud, db })
  assert.equal(r.messageId, 'wamid.prueba')
  assert.ok(consultas.some(sql => sql.includes('INSERT INTO public.whatsapp_mensajes')))
  assert.ok(consultas.some(sql => sql.includes('INSERT INTO public.whatsapp_media')))
  assert.ok(consultas.some(sql => sql.includes('UPDATE public.whatsapp_contactos')))
})

test('Meta registra un rechazo en la misma conexión', async t => {
  const { db, consultas } = simular(t, { rechazar: true })
  await assert.rejects(enviarPlantillaGenerica({ ...solicitud, db }), /Rechazo simulado/)
  assert.ok(consultas.some(sql => sql.includes("'failed'")))
})

test('El llamador anterior sin reserva sigue consultando mediante el pool', async t => {
  const { consultas } = simular(t, { sinReserva: true })
  const r = await enviarPlantillaGenerica(solicitud)
  assert.equal(r.proveedor, 'META')
  assert.ok(consultas.some(sql => sql.includes('INSERT INTO public.whatsapp_mensajes')))
})
