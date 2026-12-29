import express from 'express'
import { requireRol } from '../auth.js'
import { log } from '../db.js'
import { ErrorProveedor, prepararFoto } from './proveedor.js'
import { almacenamiento, leerFoto } from './archivos.js'
import {
  cargarItem, cambiarVersion, ErrorArte, exigir, historial, transaccion, versionesItem,
} from './pedidos.js'
import { activo, automatico, cancelar, ejecutarEdicion, programar, reservar } from './generacion.js'

function manejar(fn) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.set('X-Content-Type-Options', 'nosniff')
    try {
      const data = await fn(req)
      if (Buffer.isBuffer(data)) return res.type('image/jpeg').send(data)
      res.json(data)
    } catch (e) {
      if (e instanceof ErrorArte || e instanceof ErrorProveedor) {
        return res.status(e.status || 422).json({ error: e.message })
      }
      if (['23505','55P03','40P01'].includes(e.code)) {
        return res.status(409).json({ error: 'Hay otra operación en curso. Vuelve a consultar el pedido.' })
      }
      if (['42P01','42883'].includes(e.code)) {
        return res.status(503).json({ error: 'Falta activar la migración de diseño en el servidor.' })
      }
      log('[arte]', e.code || 'error')
      res.status(500).json({ error: 'No se pudo acceder al diseño. Revisa el servidor y los archivos.' })
    }
  }
}

export function rutasArte({ pool, config = process.env, archivos = almacenamiento(config),
  descargar = leerFoto, editar }) {
  const deps = { pool, config, archivos, descargar, editar }
  const router = express.Router()
  const base = '/:origen/:item'
  router.use(requireRol('PRODUCTOR','COORDINADOR','ADMIN'))
  function pedido(req, db = pool, bloquear = false) {
    return cargarItem(db, req.params.origen, req.params.item, bloquear)
  }

  router.get(base, manejar(async req =>
    historial(pool, await pedido(req), activo(config), automatico(config), config)))

  router.get(base + '/foto/:foto', manejar(async req => {
    const item = await pedido(req)
    const foto = item.fotos.find(f => f.id === req.params.foto)
    exigir(foto, 'Esta foto no pertenece al pedido.', 404)
    // Sin SVG ni contenido activo del archivo externo.
    return prepararFoto(await descargar(item, foto.ruta, config, req.headers.authorization))
  }))

  router.get(base + '/imagen/:version', manejar(async req => {
    const item = await pedido(req)
    const v = (await versionesItem(pool, item)).find(x => x.id === req.params.version)
    exigir(v && !['ERROR','EN_COLA','GENERANDO'].includes(v.estado), 'Imagen no disponible.', 404)
    return archivos.leer(v.base_id)
  }))

  const escritura = fn => manejar(async req => {
    const respuesta = await transaccion(pool, async db => {
      const item = await pedido(req, db, true)
      const lista = await versionesItem(db, item)
      return fn(db, item, lista, req.body || {}, req.personal.id, req)
    })
    // Responder tras guardar el intento, sin mantener la transacción o la
    // conexión HTTP abiertas durante los minutos de la edición.
    if (respuesta?.trabajo) {
      ejecutarEdicion(deps, respuesta.trabajo, req.headers.authorization)
        .catch(e => log('[arte] No se pudo registrar el resultado', e.code))
    }
    return respuesta?.id ? { id: respuesta.id } : { ok: true }
  })

  router.post(base + '/generar', escritura((db, item, lista, b, actor, req) =>
    reservar(db, item, lista, b, actor, config, req.headers.authorization)))
  router.post(base + '/version/:version', escritura((db, item, lista, b, actor, req) =>
    cambiarVersion(db, item, lista, req.params.version, b, actor)))
  router.post(base + '/programar', escritura((db, item, lista, b, actor) =>
    programar(db, item, lista, b, actor, config)))
  router.post(base + '/cancelar', escritura((db, item, _lista, _b, actor) =>
    cancelar(db, item, actor)))

  return router
}
