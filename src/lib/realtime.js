/**
 * Agrupa las ráfagas de eventos realtime en una sola recarga.
 *
 * Una sola acción del usuario (cambiar de plan, cerrar un servicio) escribe en
 * varias tablas y dispara varios `postgres_changes` seguidos. Sin agrupar, cada
 * evento lanza su propia consulta completa: el tablero se recarga 3–4 veces por
 * cada cambio que hace cualquier usuario conectado.
 *
 * Con la pestaña en SEGUNDO PLANO no recarga: deja la recarga pendiente y la
 * hace UNA vez al volver a la pestaña. Medido el 24-nov-2026: el Kanban se
 * recargó ~770 veces en un día (cada recarga baja los ~2.100 servicios desde
 * FECHA_CORTE, ~85 peticiones y >1 MB) porque cada pestaña abierta —mirada o
 * no— recargaba con cada cambio de cualquier servicio. Nadie mira una pestaña
 * oculta; al volver ve el dato al día igual.
 *
 * Devuelve la función a enganchar en el `.on(...)`; hay que llamar a
 * `refrescar.cancelar()` en el cleanup del efecto para no dejar un timer vivo
 * (ni un listener) que recargue una página ya desmontada.
 */
export function agruparRefresco(fn, ms = 400) {
  let timer = null
  let pendiente = false

  const alVolver = () => {
    if (document.visibilityState !== 'visible' || !pendiente) return
    pendiente = false
    document.removeEventListener('visibilitychange', alVolver)
    fn()
  }

  const disparar = () => {
    timer = null
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      if (!pendiente) {
        pendiente = true
        document.addEventListener('visibilitychange', alVolver)
      }
      return
    }
    fn()
  }

  const refrescar = () => {
    clearTimeout(timer)
    timer = setTimeout(disparar, ms)
  }
  refrescar.cancelar = () => {
    clearTimeout(timer)
    timer = null
    if (pendiente && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', alVolver)
    }
    pendiente = false
  }
  return refrescar
}
