// El turno cerrado y la situación actual de la cola tienen tiempos distintos.
const productos = {
  altar: ['altar de vida', 'altares de vida'],
  memopet: ['Memopet', 'Memopets'],
  photobook: ['photobook', 'photobooks'],
  postales: ['pedido de postales', 'pedidos de postales'],
  afiche: ['afiche', 'afiches'],
  pin: ['pedido de pines Esperanza', 'pedidos de pines Esperanza'],
}
const tipos = Object.keys(productos)
const campos = ['generados', 'revision', 'aprobados', 'errores', 'bloqueados']
const estados = { ERROR:'errores', BLOQUEADO:'bloqueados', REVISION:'revision' }
const situaciones = ['PENDIENTE','NUEVA_VERSION','RESUELTO','FUERA_DE_COLA']
const lista = new Intl.ListFormat('es-CO')
const cantidad = (n, uno, varios) => n === 1 ? 'un ' + uno : n + ' ' + varios
const entero = n => Number.isSafeInteger(n) && n >= 0

// Colombia permanece en UTC−5. El turno termina a las 06:00 de Bogotá.
export function demoraCierre(ahora = Date.now()) {
  const corte = new Date(ahora)
  corte.setUTCHours(11, 0, 0, 0)
  if (+corte <= ahora) corte.setUTCDate(corte.getUTCDate() + 1)
  return +corte - ahora
}

export function duracionInforme(ms, voz = false) {
  if (!Number.isFinite(ms) || ms <= 0) return null
  if (ms < 1000) {
    const n = Math.max(1, Math.round(ms))
    return voz ? cantidad(n, 'milisegundo', 'milisegundos') : n+' ms'
  }
  const segundos = ms < 59950 ? Math.round(ms/100)/10 : Math.round(ms/1000)
  const h = Math.floor(segundos/3600)
  const m = Math.floor(segundos/60)%60
  const s = segundos%60
  const partes = []
  if (h) partes.push(voz ? h === 1 ? 'una hora' : h+' horas' : h+' h')
  if (m) partes.push(voz ? cantidad(m,'minuto','minutos') : m+' min')
  if (s) partes.push(s.toLocaleString('es-CO') + (voz ? s === 1 ? ' segundo' : ' segundos' : ' s'))
  return voz ? lista.format(partes) : partes.join(' ')
}

function validar(p) {
  if (!p || !campos.every(k => entero(p[k])) || p.generados !== p.revision + p.aprobados) return null
  const tiempoValido = entero(p.medidos) && p.medidos > 0 && p.medidos <= p.generados &&
    Number.isFinite(p.tiempoMs) && p.tiempoMs > 0
  return {
    ...p,
    copias: entero(p.copias) && (p.generados ? p.copias >= p.generados : p.copias === 0) ? p.copias : null,
    conAvisos: entero(p.conAvisos) && p.conAvisos <= p.generados ? p.conAvisos : null,
    recuperados: entero(p.recuperados) && p.recuperados <= p.generados ? p.recuperados : null,
    medidos: tiempoValido ? p.medidos : 0,
    tiempoMs: tiempoValido ? p.tiempoMs : 0,
    promedioMs: tiempoValido ? p.tiempoMs/p.medidos : null,
  }
}

function prioridad(p) {
  if (p.situacion !== 'PENDIENTE') return 4 + situaciones.indexOf(p.situacion)
  if (p.estado === 'ERROR') return 0
  if (p.estado === 'BLOQUEADO') return 1
  return p.avisos.length ? 2 : 3
}

function detallePedidos(raw, presentes) {
  if (!Array.isArray(raw)) return null
  const vistos = new Set()
  const pedidos = []
  for (const p of raw) {
    if (!p || typeof p.id !== 'string' || !p.id.trim() || vistos.has(p.id) ||
        !presentes.some(f => f.clave === p.clave) || !Object.hasOwn(estados, p.estado) ||
        !situaciones.includes(p.situacion)) continue
    vistos.add(p.id)
    const avisos = Array.isArray(p.avisos)
      ? [...new Set(p.avisos.filter(a => typeof a === 'string').map(a => a.trim()).filter(Boolean))] : []
    pedidos.push({ id:p.id, clave:p.clave, estado:p.estado, situacion:p.situacion, avisos,
      nombre: typeof p.nombre === 'string' ? p.nombre.trim() : '' })
  }
  const completo = presentes.every(f => Object.entries(estados).every(([estado,campo]) =>
    pedidos.filter(p => p.clave === f.clave && p.estado === estado).length === f.datos[campo]))
  pedidos.sort((a,b) => prioridad(a) - prioridad(b))
  const activos = pedidos.filter(p => p.situacion === 'PENDIENTE')
  return { pedidos, completo, activos }
}

function narrar(t, presentes, detalle) {
  const parcial = presentes.length !== tipos.length ? 'Solo pude consultar parte del turno. ' : ''
  const porPieza = campo => lista.format(presentes.filter(p => p.datos[campo])
    .map(p => cantidad(p.datos[campo], ...productos[p.clave])))
  const total = t.generados
    ? 'Generamos ' + cantidad(t.generados,'recordatorio','recordatorios') +
      (t.copias > t.generados ? ', con '+t.copias+' ejemplares en total.' : '.')
    : t.errores || t.bloqueados ? 'No logramos generar recordatorios'+(parcial ? ' en esas piezas.' : ' en este turno.')
    : 'No registramos actividad'+(parcial ? ' en esas piezas.' : ' en el taller durante este turno.')
  const promedio = voz => {
    if (!t.generados) return ''
    if (t.promedioMs === null) return 'No hay tiempos de generación disponibles.'
    const muestra = t.medidos === t.generados ? '' : ' Medimos '+t.medidos+' de '+t.generados+' pedidos.'
    return 'Tardamos '+duracionInforme(t.promedioMs,voz)+' por pedido en promedio.'+muestra
  }
  const cierre = []
  if (t.revision) cierre.push('Dejamos '+t.revision+' para revisión.')
  if (t.conAvisos) cierre.push('Detectamos avisos en '+cantidad(t.conAvisos,'pedido','pedidos')+'.')
  if (t.recuperados) cierre.push('Recuperamos '+cantidad(t.recuperados,'pedido','pedidos')+' tras un error.')
  if (t.bloqueados) cierre.push((t.bloqueados===1 ? 'Quedó bloqueado ' : 'Quedaron bloqueados ')+porPieza('bloqueados')+'.')
  if (t.errores) cierre.push('Durante el turno no pudimos completar '+porPieza('errores')+'.')
  const tareas = []
  if (detalle?.completo && detalle.activos.length) {
    const n = detalle.activos.length
    const p = detalle.activos[0]
    const razon = ['un error','un bloqueo','una alerta de revisión','una revisión'][prioridad(p)]
    tareas.push(n === 1 ? 'Un pedido sigue pendiente.' : n+' pedidos siguen pendientes.')
    const cola = productos[p.clave][0].replace(/^pedido de /, '')
    tareas.push('Empieza por '+razon+' en la cola de '+cola+'.')
  }
  // La voz del dispositivo solo recibe cantidades y nombres de productos.
  const postales = presentes.find(p => p.clave === 'postales')?.datos.copias
  const incidencias = [t.errores && cantidad(t.errores,'error','errores'),
    t.bloqueados && cantidad(t.bloqueados,'bloqueo','bloqueos')].filter(Boolean)
  const texto = [parcial+total, t.generados ? 'Preparamos '+porPieza('generados')+'.' : '',
    postales ? 'En total son '+postales+' postales para imprimir.' : '',
    promedio(true), ...cierre, ...tareas].filter(Boolean).join(' ')
  const resumen = [parcial+total, promedio(false), t.revision ? 'Dejamos '+t.revision+' para revisión.' : '',
    incidencias.length ? 'Hubo '+lista.format(incidencias)+'.' : ''].filter(Boolean).join(' ')
  return { texto, resumen }
}

export function prepararInforme(datos) {
  if (!datos?.desde || !datos?.hasta || !(Date.parse(datos.desde) < Date.parse(datos.hasta)) ||
      !Array.isArray(datos.piezas)) return null
  const piezas = tipos.map(clave => {
    const filas = datos.piezas.filter(p => p?.clave === clave)
    return { clave, datos: filas.length === 1 ? validar(filas[0]) : null }
  })
  const presentes = piezas.filter(p => p.datos)
  if (!presentes.length) return null
  const suma = k => presentes.reduce((s,p) => s+p.datos[k],0)
  const totales = Object.fromEntries([...campos,'medidos','tiempoMs'].map(k => [k,suma(k)]))
  // Promedio ponderado por pedidos con duración. Las copias no suman tiempo.
  totales.promedioMs = totales.medidos ? totales.tiempoMs/totales.medidos : null
  for (const k of ['copias','conAvisos','recuperados']) {
    totales[k] = presentes.every(p => !p.datos.generados || p.datos[k] !== null) ? suma(k) : null
  }
  const detalle = detallePedidos(datos.pendientes, presentes)
  return {desde:datos.desde, hasta:datos.hasta, piezas, totales, detalle, ...narrar(totales, presentes, detalle)}
}
