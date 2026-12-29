import { pool, log } from './db.js'
import { transaccion } from './arte/pedidos.js'
import { nocturna } from './noche/cola.js'
import { permiteTaller, priorizar } from './noche/urgencias.js'

// Solo se consulta el turno para una versión en espera. El motor anterior
// ya atiende cualquier reserva manual sin esperar a la noche.
export function sqlUrgente(alias) {
  if (!nocturna()) return `(${alias}.estado='EN_COLA')`
  return `CASE WHEN ${alias}.estado='EN_COLA' THEN EXISTS (
    SELECT 1 FROM public.studio_noche_piezas n
    WHERE n.servicio_id=sr.servicio_id AND n.datos->>'linea'=sr.id::text
      AND n.datos->>'version'=${alias}.version::text AND n.datos->>'urgente'='true'
      AND n.estado IN ('COLA','EN_CURSO','ESPERA')
  ) ELSE false END`
}

// El aviso reduce la espera hasta el próximo sondeo del motor anterior.
export async function despertarAltares(db = pool) {
  try { await db.query('NOTIFY orbit_altar') }
  catch (error) { log('[studio/altar] aviso',error.code || error.name) }
}

const tablas = {
  ALTAR:'studio_altares', MEMOPET:'studio_memopets',
  POSTAL:'studio_impresos', AFICHE:'studio_impresos', PIN:'studio_impresos',
}

export async function solicitarPrueba(db, p, tipo, reservar, req, res) {
  if (req.body?.urgente !== undefined && typeof req.body.urgente !== 'boolean')
    return res.status(400).json({error:'Indica si quieres generar la prueba ahora.'})
  const urgente = req.body?.urgente === true
  const adelantar = p.estado === 'EN_COLA'
  const cambio = () => res.status(409).json({error:'El pedido cambió, ya está en proceso o el turno está en pausa. Actualiza la cola.'})
  if (adelantar && (!urgente || !nocturna() || p.r.urgente || req.body.ajustes !== undefined)) return cambio()

  let version
  if (nocturna() && urgente) {
    // Una solicitud y su turno se guardan juntos. Si ya existe una prueba
    // en cola se adelanta la misma versión, sin cambiar la foto ni los ajustes.
    const conflicto = new Error('La reserva cambió.')
    try {
      version = await transaccion(db, async tx => {
        const {id:linea, servicio} = p.r
        if (!await permiteTaller(tx, servicio)) return null
        if (adelantar) {
          const tabla = tablas[tipo]
          const {rowCount} = await tx.query(`SELECT 1 FROM public.${tabla}
            WHERE item=$1 AND version=$2 AND estado='EN_COLA'
              AND numero=(SELECT max(numero) FROM public.${tabla} WHERE item=$1)
            FOR UPDATE`, [linea,p.r.version])
          if (!rowCount) throw conflicto
        }
        const v = adelantar ? p.r.version : await reservar(tx,p,true)
        if (!v || !await priorizar(tx,{linea,tipo,version:v,manual:true,actor:req.personal.id})) throw conflicto
        return v
      })
    } catch (e) {
      if (e === conflicto) return cambio()
      throw e
    }
    if (!version) return res.status(409).json({error:'Falta autorización vigente para usar las fotos de este servicio.'})
  } else {
    version = await reservar(db,p,true)
    if (!version) return cambio()
    void despertarAltares(db)
  }
  return res.status(202).json({estado:'EN_COLA',version,urgente:urgente || !nocturna()})
}
