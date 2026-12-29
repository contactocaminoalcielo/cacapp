const estados = {
  SIN_FOTO: 'Esperando foto', PENDIENTE: 'Turno nocturno', EN_COLA: 'Turno nocturno',
  PAUSADO: 'En pausa', GENERANDO: 'Generando…', REVISION: 'Revisar prueba',
  APROBADO: 'PDF aprobado', ERROR: 'Reintentar', BLOQUEADO: 'Revisar datos',
}
const consulta = {
  ERROR: 'Error de generación', BLOQUEADO: 'Datos por revisar',
  REVISION: 'Prueba en revisión',
}

export const esImpreso = clave => clave==='postales' || clave==='afiche' || clave==='pin'

export const puedeAdelantar = (estado, urgente) =>
  estado === 'PENDIENTE' || estado === 'PAUSADO' || (estado === 'EN_COLA' && !urgente)

// La generación explícita incluye reintentos y correcciones manuales.
export function solicitudPrueba(tipo, version, ajustes) {
  if (tipo !== 'generar') return { version }
  return { version: version ?? null, urgente: true, ...(ajustes === undefined ? {} : { ajustes }) }
}

export function tituloPrueba(pieza, estado, soloLectura = false, urgente = false) {
  if (estado === 'EN_COLA' && urgente) return 'En cola prioritaria'
  if (!soloLectura && puedeAdelantar(estado, urgente)) return 'Adelantar pedido'
  if (soloLectura && consulta[estado]) return consulta[estado]
  if ((pieza === 'afiche' || pieza === 'postales') && estado === 'SIN_FOTO') return 'Esperando fotos'
  return estados[estado] || 'Sin estado'
}
