const estados = {
  SIN_FOTO: 'Esperando foto', PENDIENTE: 'En cola', EN_COLA: 'En cola',
  PAUSADO: 'Generar', GENERANDO: 'Generando…', REVISION: 'Revisar prueba',
  APROBADO: 'PDF aprobado', ERROR: 'Reintentar', BLOQUEADO: 'Revisar datos',
}
const consulta = {
  PAUSADO: 'En pausa', ERROR: 'Error de generación', BLOQUEADO: 'Datos por revisar',
  REVISION: 'Prueba en revisión',
}

// Botón y diálogo describen el mismo estado sin ofrecer acciones no disponibles.
export function tituloPrueba(pieza, estado, soloLectura = false) {
  if (soloLectura && consulta[estado]) return consulta[estado]
  if (pieza === 'memopet' && estado === 'PENDIENTE') return 'Turno nocturno'
  if (pieza === 'afiche' || pieza === 'postales') {
    if (estado === 'SIN_FOTO') return 'Esperando fotos'
    if (estado === 'PAUSADO') return 'Generar PDF'
  }
  return estados[estado] || 'Sin estado'
}
