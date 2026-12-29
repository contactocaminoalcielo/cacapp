import { Button } from '@/components/ui/button'
import { esImpreso, puedeAdelantar } from './estadoPrueba.js'

// El enlace solo abre el pedido. La orden se confirma dentro del taller.
export function AccesoPrueba({ id, dato, pieza, puedeRevisar }) {
  if (!puedeRevisar || !dato || dato.id !== id || ['SIN_FOTO','APROBADO'].includes(dato.estado)) return null
  const tipo = pieza || (esImpreso(dato.pieza) && dato.pieza)
  if (!tipo || (dato.pieza && dato.pieza !== tipo)) return null
  const destino = new URLSearchParams({ v:'cola', pieza:tipo, pedido:id, revisar:'1' })
  return <a href={'/#/studio?'+destino} target="_blank" rel="noopener noreferrer"
    className="inline-flex min-h-11 items-center rounded-lg bg-blue-800 px-3 text-xs font-semibold text-white hover:bg-blue-900">
    {puedeAdelantar(dato.estado, dato.urgente) ? 'Adelantar en Studio' : 'Abrir prueba en Studio'}
    <span className="sr-only"> en otra pestaña</span>
  </a>
}

export function SolicitudPrueba({ dato, soloLectura, ocupado, accion }) {
  const { estado, urgente } = dato
  if (estado === 'EN_COLA' && urgente) {
    return <p role="status">Solicitud prioritaria recibida. Orbit preparará la prueba en cuanto se libere el taller.</p>
  }
  if (!puedeAdelantar(estado, urgente)) return null
  return <div className="space-y-3 text-sm leading-5 text-slate-700">
    <p role="status">{estado === 'PAUSADO'
      ? 'La generación automática está en pausa.'
      : 'La prueba está programada para el turno de 10 p. m. a 6 a. m. de Bogotá.'}
      {!soloLectura && ' Puedes adelantar solo esta pieza. Los demás pedidos conservan su turno.'}
    </p>
    {!soloLectura && <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => accion('generar')}>
      {ocupado ? 'Solicitando…' : 'Generar ahora'}
    </Button>}
  </div>
}
