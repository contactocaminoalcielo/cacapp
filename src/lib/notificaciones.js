// src/lib/notificaciones.js — helpers para el sistema de notificaciones internas
import { db } from '@/lib/supabase'
import { compartirLectura } from '@/lib/sondeos'

export const TIPOS = {
  TECNICO_INICIO_RUTA:  'TECNICO_INICIO_RUTA',    // técnico → coordinador
  TECNICO_LLEGADA:      'TECNICO_LLEGADA',          // técnico → coordinador (hora real de llegada al sitio)
  TECNICO_DECLINA:      'TECNICO_DECLINA',          // técnico → coordinador
  REASIGNACION_TECNICO: 'REASIGNACION_TECNICO',     // coordinador → técnico nuevo
  REASIGNACION_REMOVIDO:'REASIGNACION_REMOVIDO',    // coordinador → técnico anterior
  ENTREGA_ASIGNADA:     'ENTREGA_ASIGNADA',         // coordinador → mensajero
  ENTREGA_EN_CAMINO:    'ENTREGA_EN_CAMINO',        // mensajero → coordinador
  ENTREGA_COMPLETADA:   'ENTREGA_COMPLETADA',       // mensajero → coordinador
}

/** Crear una notificación para un usuario */
export async function crearNotificacion({ para_personal_id, de_personal_id, tipo, titulo, mensaje, servicio_id, datos = {} }) {
  const { error } = await db.from('notificaciones').insert({
    para_personal_id,
    de_personal_id,
    tipo,
    titulo,
    mensaje,
    servicio_id,
    datos,
  })
  obtenerNoLeidas.invalidar(para_personal_id)
  if (error) console.error('[notif] Error creando notificación:', error.message)
}

/** La campana y las alertas de Kanban pueden pedir la misma lista a la vez. */
export const obtenerNoLeidas = compartirLectura(async personalId => {
  if (!personalId) return []
  const { data } = await db.from('notificaciones')
    .select('id, tipo, titulo, mensaje, servicio_id, datos, created_at, servicios(mascotas(nombre))')
    .eq('para_personal_id', personalId)
    .eq('leido', false)
    .order('created_at', { ascending: false })
    .limit(20)
  return data || []
})

/** Marcar como leída */
export async function marcarLeida(id) {
  await db.from('notificaciones').update({ leido: true }).eq('id', id)
  obtenerNoLeidas.invalidar()
}

/** Marcar todas como leídas para un usuario */
export async function marcarTodasLeidas(personalId) {
  await db.from('notificaciones').update({ leido: true }).eq('para_personal_id', personalId).eq('leido', false)
  obtenerNoLeidas.invalidar(personalId)
}
