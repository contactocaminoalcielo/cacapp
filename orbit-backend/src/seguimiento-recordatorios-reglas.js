// Reglas puras de la LÍNEA DE TIEMPO de los recordatorios (migr. 268) — sin base
// de datos ni Express, para probarlas con `node --test tests/seguimiento-recordatorios.test.mjs`.
//
// Pedido de David (23-dic-2026): que la familia siga sus recordatorios «como una
// guía en línea del pedido», con un WhatsApp en cada etapa.
import { nombreMascota, normalizarFecha } from './aviso-tiempos-reglas.js'

export { nombreMascota }

/**
 * Las siete etapas. `columna` es donde queda la hora en `seguimiento_recordatorios`;
 * `cuerpo` es el texto EXACTO de la plantilla en Meta ({{1}} = mascota; solo la 1
 * lleva {{2}} = cuándo estarán listos).
 */
export const ETAPAS = [
  {
    n: 1, columna: 'recibidas_en', titulo: 'Recibimos sus fotografías',
    detalle: 'Ya tenemos todo lo necesario para comenzar.',
    plantilla: 'seguimiento_1_imagenes_recibidas',
    cuerpo: 'Hemos recibido las fotografías de {{1}} 🤍 Gracias por confiarnos sus recuerdos.\n\n'
      + 'Con mucho cariño comenzaremos a preparar sus recordatorios, que estarán listos {{2}}.\n\n'
      + 'En el botón de abajo podrás acompañar cada paso del proceso. — Camino al Cielo',
  },
  {
    n: 2, columna: 'diseno_en', titulo: 'Iniciamos el diseño',
    detalle: 'Nuestro equipo está elaborando los recordatorios, uno a uno.',
    plantilla: 'seguimiento_2_inicio_diseno_v2',
    cuerpo: 'Actualización de los recordatorios de {{1}} 🤍\n\n'
      + 'Hoy pasaron a la etapa de diseño. Te avisaremos cuando estén cerca de terminar.\n\n'
      + 'En el botón de abajo puedes consultar el estado del pedido. — Camino al Cielo',
  },
  {
    n: 3, columna: 'casi_listos_en', titulo: 'Pronto a finalizar',
    detalle: 'La mayor parte está terminada; estamos en los últimos detalles.',
    plantilla: 'seguimiento_3_pronto_a_finalizar_v3',
    cuerpo: 'Actualización de los recordatorios de {{1}} 🤍\n\n'
      + 'Ya pasaron a la etapa de acabados, la última antes de quedar listos. Te avisaremos cuando terminen.\n\n'
      + 'En el botón de abajo puedes consultar el estado del pedido. — Camino al Cielo',
  },
  {
    n: 4, columna: 'listos_en', titulo: 'Recordatorios listos',
    detalle: 'Están terminados y esperan turno en nuestra ruta de entrega.',
    plantilla: 'seguimiento_4_listos_v3',
    cuerpo: 'Actualización de los recordatorios de {{1}} 🤍\n\n'
      + 'Ya pasaron a la etapa de entrega. Te avisaremos cuando nuestro mensajero los tenga asignados.\n\n'
      + 'En el botón de abajo puedes consultar el estado del pedido. — Camino al Cielo',
  },
  {
    n: 5, columna: 'con_mensajero_en', titulo: 'Con nuestro mensajero',
    detalle: 'El mensajero ya los tiene asignados para su ruta.',
    plantilla: 'seguimiento_5_con_mensajero',
    cuerpo: 'Nuestro mensajero ya tiene asignados los recordatorios de {{1}} para su ruta de entrega 🤍\n\n'
      + 'Te avisaremos cuando salga hacia su destino. — Camino al Cielo',
  },
  {
    n: 6, columna: 'en_ruta_en', titulo: 'En camino',
    detalle: 'El mensajero inició su ruta de entrega.',
    plantilla: 'seguimiento_6_en_camino',
    cuerpo: 'Los recordatorios de {{1}} van en camino 🤍\n\n'
      + 'Nuestro mensajero ya inició su ruta de entrega. Te agradecemos estar pendiente '
      + 'del teléfono durante el recorrido. — Camino al Cielo',
  },
  {
    n: 7, columna: 'entregados_en', titulo: 'Entregados',
    detalle: 'Esperamos que sean un abrazo para tu familia.',
    plantilla: 'seguimiento_7_entregados_v2',
    cuerpo: 'Los recordatorios de {{1}} fueron entregados 🤍\n\n'
      + 'Con esto finaliza tu pedido. Si algo no llegó como esperabas, responde a este mensaje y te ayudamos.\n\n'
      + 'Gracias por confiar en nosotros. — Camino al Cielo',
  },
]

// Compostaje individual que solo entrega la planta («Compets sin recordatorios»): no
// hay fotografías ni diseño. Mismos números de etapa, sin la 2 ni la 3. La 1 no se
// avisa: esa familia no envió nada y ya recibió los tiempos de su proceso.
export const ETAPAS_PLANTA = [
  { n: 1, titulo: 'Compostaje en proceso', cumplida: 'Compostaje finalizado', detalle: 'Al finalizar, te entregaremos su planta.' },
  {
    n: 4, titulo: 'Su planta está lista', detalle: 'Espera turno en nuestra ruta de entrega.',
    plantilla: 'seguimiento_planta_4_lista',
    cuerpo: 'Actualización del compostaje de {{1}} 🤍\n\n'
      + 'El proceso finalizó y su planta ya está lista para la entrega. Te avisaremos cuando nuestro mensajero la tenga asignada.\n\n'
      + 'En el botón de abajo puedes consultar el estado de la entrega. — Camino al Cielo',
  },
  {
    n: 5, titulo: 'Con nuestro mensajero', detalle: 'El mensajero ya la tiene asignada para su ruta.',
    plantilla: 'seguimiento_planta_5_con_mensajero',
    cuerpo: 'Nuestro mensajero ya tiene asignada la planta de {{1}} para su ruta de entrega 🤍\n\n'
      + 'Te avisaremos cuando salga hacia su destino. — Camino al Cielo',
  },
  {
    n: 6, titulo: 'En camino', detalle: 'El mensajero inició su ruta de entrega.',
    plantilla: 'seguimiento_planta_6_en_camino',
    cuerpo: 'La planta de {{1}} va en camino 🤍\n\n'
      + 'Nuestro mensajero ya inició su ruta de entrega. Te agradecemos estar pendiente '
      + 'del teléfono durante el recorrido. — Camino al Cielo',
  },
  {
    n: 7, titulo: 'Planta entregada', detalle: 'Esperamos que acompañe a tu familia por mucho tiempo.',
    plantilla: 'seguimiento_planta_7_entregada',
    cuerpo: 'La planta de {{1}} fue entregada 🤍\n\n'
      + 'Con esto finaliza tu pedido. Si algo no llegó como esperabas, responde a este mensaje y te ayudamos.\n\n'
      + 'Gracias por confiar en nosotros. — Camino al Cielo',
  },
]

export const TEXTO_BOTON = 'Ver el avance'
export const etapa = (n, planta = false) => (planta ? ETAPAS_PLANTA : ETAPAS).find(e => e.n === Number(n)) || null

export const CONFIG_DEFAULTS = {
  activo:                 false,
  arranque_desde:         null,
  plantilla:              null,
  porcentaje_casi_listos: 70,
  hora_desde:             8,
  hora_hasta:             19,
  minutos_entre_avisos:   60,
  max_envios_por_corrida: 30,
  // La foto que toma el mensajero. Apagada: hoy sale detrás el papel del pedido, con
  // el valor a cobrar (visto el 28-dic-2026). Encender cuando las fotos sean limpias.
  foto_entrega:           false,
}

/** La config ya acotada: un valor raro no puede disparar un envío masivo. */
export function reglas(cfg = {}) {
  const n = (v, def, min, max) => {
    const x = parseInt(String(v ?? '').replace(/"/g, ''))
    return Math.min(Math.max(Number.isNaN(x) ? def : x, min), max)
  }
  return {
    activo:     cfg.activo === true || cfg.activo === 'true',
    fotoEntrega: cfg.foto_entrega === true || cfg.foto_entrega === 'true',
    arranque:   normalizarFecha(cfg.arranque_desde),
    porcentaje: n(cfg.porcentaje_casi_listos, 70, 1, 100),
    desde:      n(cfg.hora_desde, 8, 7, 12),
    hasta:      n(cfg.hora_hasta, 19, 13, 20),
    espacio:    n(cfg.minutos_entre_avisos, 60, 0, 1440),
    tope:       n(cfg.max_envios_por_corrida, 30, 1, 100),
  }
}

/** La plantilla aprobada de una etapa, o null (sin ella esa etapa no se envía). */
export function plantillaDe(cfg, n, planta = false) {
  let p = cfg?.plantilla
  if (typeof p === 'string') { try { p = JSON.parse(p) } catch { return null } }
  const x = p?.[planta ? 'planta' : 'etapas']?.[String(n)]
  return x?.nombre ? { nombre: x.nombre, idioma: x.idioma || 'es_MX', categoria: x.categoria || 'UTILITY' } : null
}

const TERMINADO = new Set(['LISTO', 'ENTREGADO'])

/**
 * Las piezas que cuentan. Fuera: quitadas, no aplica, ceremonia/otro (no se
 * elaboran) y lo que recoge el técnico en la recogida (huella, mechón, cápsula):
 * eso pasa a EN_PROCESO el día de la recogida y adelantaría «iniciamos el diseño».
 */
export function piezas(items) {
  return (items || []).filter(i => i.origen !== 'REMOVIDO' && i.estado !== 'NA'
    && !i.recolecta_tecnico && (i.categoria === 'fisico' || i.categoria === 'digital'))
}

/** ¿Tiene al menos un recordatorio físico que elaborar? Sin eso no hay seguimiento. */
export const llevaSeguimiento = items => piezas(items).some(i => i.categoria === 'fisico')

/** ¿Es un compostaje individual que solo espera su planta, sin nada que lleve fotos? */
export function soloPlanta({ tipo_proceso: tipo, items }) {
  const p = piezas(items)
  return tipo === 'COMPOSTAJE_INDIVIDUAL' && p.some(i => i.planta) && !p.some(i => i.requiere_imagen)
}

/**
 * Regla del 70 %: el 70 % de TODAS las piezas terminadas, o todos los físicos
 * terminados y solo faltan digitales. La segunda es la que sirve con 1 o 2
 * recordatorios: contando piezas pasan de 0 a 100 sin tocar el 70 (medido en
 * producción: 242 de 274 pedidos de 1-2 físicos la cumplen antes de «Listo»).
 *
 * Compostaje individual que recibe todo al final, junto con la planta: solo vale
 * la segunda. Si no, «pronto a finalizar» llegaría meses antes de tiempo.
 */
export function casiListos(items, { porcentaje = 70, alFinal = false } = {}) {
  const p = piezas(items)
  const fisicos = p.filter(i => i.categoria === 'fisico')
  if (!fisicos.length) return false
  if (fisicos.every(i => TERMINADO.has(i.estado))) return true
  if (alFinal) return false
  return p.filter(i => TERMINADO.has(i.estado)).length * 100 >= porcentaje * p.length
}

/**
 * Qué etapas se cumplen AHORA, según el estado real.
 * `d` = { estado, tipo_proceso, recordatorios_anticipados, items,
 *         entrega_estado, tomada_en, aceptada_en }
 * Devuelve { 1: true, 2: bool, … 7: bool }.
 */
export function etapasCumplidas(d, r = reglas()) {
  const p = piezas(d.items)
  const planta = soloPlanta(d)
  const entregado = d.estado === 'ENTREGADO'
  // Con el servicio ya entregado, las etapas del mensajero solo existieron si
  // quedó su hora: muchas entregas se cierran desde el Tablero, sin mensajero.
  const ruta = entregado ? !!d.aceptada_en : d.entrega_estado === 'EN_CAMINO'
  const mens = entregado ? !!(d.tomada_en || d.aceptada_en) : (ruta || d.entrega_estado === 'ASIGNADA')
  const listo = entregado || mens || d.estado === 'LISTO' || d.estado === 'EN_ENTREGA'
  const fisicoEmpezado = p.some(i => i.categoria === 'fisico' && i.estado !== 'PENDIENTE')
  const digitalEnCurso = p.some(i => i.categoria === 'digital' && i.estado === 'EN_PROCESO')
  const diseno  = listo || fisicoEmpezado || digitalEnCurso
  const alFinal = d.tipo_proceso === 'COMPOSTAJE_INDIVIDUAL' && d.recordatorios_anticipados !== true
  const casi    = listo || (diseno && casiListos(d.items, { porcentaje: r.porcentaje, alFinal }))
  return { 1: true, 2: !planta && diseno, 3: !planta && casi, 4: listo, 5: mens, 6: ruta, 7: entregado }
}

/** La etapa más avanzada que se cumple. */
export const etapaActual = c => Math.max(...Object.keys(c).filter(k => c[k]).map(Number))

/**
 * Qué aviso toca, si toca alguno.
 *   actual   : etapa más avanzada que se cumple ahora
 *   avisos   : [{ etapa, estado, reintentable }] ya registrados
 *   minutos  : minutos desde el último aviso ENVIADO (null = ninguno)
 *   vencida  : la etapa actual pasó hace demasiado para anunciarla
 * → { enviar: n|null, omitir: [n…] }
 *
 * Una etapa = una fila = un solo aviso, aunque el estado vaya y vuelva. Si varias
 * ocurren juntas sale solo la más reciente y las anteriores quedan OMITIDAS.
 * Excepción: la 1 no se salta por la 2, porque es la que lleva el plazo.
 */
export function decidirAviso({ actual, avisos = [], minutos = null, espacio = 60, vencida = false }) {
  const fila = n => avisos.find(a => a.etapa === n)
  const nada = { enviar: null, omitir: [] }
  // Nunca hacia atrás: si ya se avisó una posterior, el estado se devolvió.
  if (avisos.some(a => a.etapa > actual)) return nada
  // Algo a medio enviar: no se le encima otro mensaje.
  if (avisos.some(a => a.estado === 'ENVIANDO')) return nada

  const libre = n => !fila(n) || (fila(n).estado === 'ERROR' && !!fila(n).reintentable)
  const objetivo = actual === 2 && !fila(2) && libre(1) ? 1 : actual
  if (!libre(objetivo)) return nada

  const omitir = []
  for (let n = 1; n < objetivo; n++) if (!fila(n)) omitir.push(n)
  if (vencida && objetivo === actual) {
    return { enviar: null, omitir: fila(objetivo) ? omitir : [...omitir, objetivo] }
  }
  // Respiro entre mensajes, salvo «en camino» y «entregados»: tarde no sirven.
  if (objetivo < 6 && minutos !== null && minutos < espacio) return nada
  return { enviar: objetivo, omitir }
}

/** El {{2}} del primer aviso. `plazo` = «8 a 10» (o con la nota del Memopet), o null. */
export function fraseCuando(plazo) {
  return plazo
    ? `en aproximadamente ${plazo} días hábiles (de lunes a viernes, sin festivos), contados desde que recibimos las fotografías completas`
    : 'al finalizar el proceso de compostaje, para entregártelos junto con su planta'
}

export function variablesDe(n, { mascota, plazo }) {
  return n === 1 ? [mascota, fraseCuando(plazo)] : [mascota]
}

export function mensajeDe(n, datos) {
  const v = variablesDe(n, datos)
  return etapa(n, datos.planta).cuerpo.replace(/\{\{(\d)\}\}/g, (_, i) => v[i - 1] ?? '')
}

// ─── Fechas ─────────────────────────────────────────────────────────────────
// Todo en texto 'AAAA-MM-DD' (día de Bogotá): así ningún huso corre un día.
const masDias = (f, n) => new Date(Date.parse(`${f}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
export const diaBogota = d => new Date(new Date(d).getTime() - 5 * 36e5).toISOString().slice(0, 10)

/** El día hábil número `n` después de `desde` (lunes a viernes, sin festivos ni recesos). */
export function sumarHabiles(desde, n, noHabiles = new Set()) {
  let f = desde
  for (let faltan = n, tope = 0; faltan > 0 && tope < 400; tope++) {
    f = masDias(f, 1)
    const dia = new Date(`${f}T00:00:00Z`).getUTCDay()
    if (dia !== 0 && dia !== 6 && !noHabiles.has(f)) faltan--
  }
  return f
}

/**
 * Cuándo estarán listos, en fechas: «8 a 10 (el Memopet, 15)» contado desde el día en
 * que llegaron las fotos. Una fecha que ya pasó no se muestra: queda `demorado`.
 */
export function estimado({ plazo, recibidas, hoy, noHabiles }) {
  const [, a, b, m] = String(plazo || '').match(/^(\d+) a (\d+)(?: \(el Memopet, (\d+)\))?$/) || []
  if (!a || !recibidas) return null
  const [desde, hasta, memopet] = [a, b, m].map(n => (n ? sumarHabiles(recibidas, Number(n), noHabiles) : null))
  if (hoy <= hasta) return { desde, hasta, memopet }
  return memopet && hoy <= memopet ? { memopet } : { demorado: true }
}

/** El receso (modo ausencia) que se cruza con la espera de esta familia, o null. */
export function recesoDe(festivos, { hoy, hasta }) {
  const dias = festivos.filter(f => f.ausencia_id && f.fecha >= hoy)
  if (!dias.length || dias[0].fecha > hasta) return null
  const mios = festivos.filter(f => f.ausencia_id === dias[0].ausencia_id)
  return { desde: mios[0].fecha, hasta: mios.at(-1).fecha }
}

/**
 * Cuánto espera un pedido entre «Listos» y la entrega, en días hábiles: la mitad del
 * medio de 306 entregas de 60 días (nov-dic 2026). El compostaje individual va con su
 * planta y no tiene un tiempo parejo (de 7 a 42 días): ahí no se dice ninguno.
 */
const ESPERA_ENTREGA = { CREMACION_GRUPAL: '3 a 7', CREMACION_INDIVIDUAL: '5 a 9', COMPOSTAJE_GRUPAL: '2 a 8' }
export const esperaEntrega = tipo => ESPERA_ENTREGA[tipo] || null

/** «Dos postales» con cantidad 2 son dos, no cuatro. */
const cantidadDe = i => (Number(i.cantidad) > 1 && !/^dos\s/i.test(i.nombre) ? Number(i.cantidad) : 1)

/**
 * El estado de UN recordatorio para la familia. Manda la etapa del pedido y no solo
 * la casilla del ítem: al entregar, muchas piezas se quedan en PENDIENTE en la base
 * y la página no puede decir «por comenzar» de algo que ya está en su casa.
 */
export function estadoPieza(i, actual, parcial = false) {
  // Recibió los recordatorios; su planta sigue en camino (migr. 271).
  if (parcial && i.planta && i.estado !== 'ENTREGADO') return i.estado === 'LISTO' ? 'listo' : 'en_proceso'
  if (actual === 7 || i.entregado_anticipado || i.estado === 'ENTREGADO') return 'entregado'
  if (actual === 6) return 'en_camino'
  if (actual >= 4 || i.estado === 'LISTO') return 'listo'
  if (i.planta) return 'en_proceso'
  return actual === 1 || i.estado === 'PENDIENTE' ? 'por_comenzar' : 'en_elaboracion'
}

/** Los recordatorios físicos con el nombre que conoce la familia. */
const recordatoriosDe = (items, actual, parcial) => piezas(items)
  .filter(i => i.categoria === 'fisico' && i.nombre)
  .map(i => ({
    nombre:   String(i.nombre).replace(/\s*promoci[oó]n\s*$/i, '').trim(),
    cantidad: cantidadDe(i),
    estado:   estadoPieza(i, actual, parcial),
  }))

/**
 * Lo que ve la familia. Es una LISTA BLANCA: nada de ids, dirección, teléfono,
 * dinero, nombres de personas ni datos de otros servicios. `foto` solo dice si hay
 * una: la imagen se pide aparte con el mismo código y nunca se expone su URL.
 */
export function vistaPublica({ parcial = false, mascota, estado, plazo, cumplidas, fechas, items = [], foto = false,
  tipo = null, anticipados = null, festivos = [], hoy = diaBogota(Date.now()), entrega = {} }) {
  if (estado === 'CANCELADO') return { mascota: nombreMascota(mascota), activo: false, etapas: [] }
  const actual = etapaActual(cumplidas)
  const planta = soloPlanta({ tipo_proceso: tipo, items })
  const noHabiles = new Set(festivos.map(f => f.fecha))
  const est = actual < 4 && fechas?.[1]
    ? estimado({ plazo, recibidas: diaBogota(fechas[1]), hoy, noHabiles }) : null
  const visibles = (planta ? ETAPAS_PLANTA : ETAPAS).filter(e =>
    // Entregado sin mensajero: esas dos etapas no existieron, no se inventan.
    !(cumplidas[7] && (e.n === 5 || e.n === 6) && !cumplidas[e.n]))
  return {
    mascota: nombreMascota(mascota),
    activo:  true,
    actual,
    plazo:   actual < 4 ? (plazo || null) : null,
    estimado: est,
    planta,
    // Lo recibe todo junto con su planta: no hay una fecha, y se dice.
    alFinal: actual < 4 && !plazo && tipo === 'COMPOSTAJE_INDIVIDUAL' && anticipados !== true,
    espera:  actual === 4 ? esperaEntrega(tipo) : null,
    receso:  actual < 6 ? recesoDe(festivos, { hoy, hasta: est?.memopet || est?.hasta || masDias(hoy, 14) }) : null,
    foto:    !!foto,
    fotoEntrega: actual === 7 && !!entrega.foto,
    conHora: actual === 7 && !!entrega.conHora,
    recordatorios: recordatoriosDe(items, actual, parcial),
    etapas:  visibles.map(e => ({
      n: e.n, titulo: (e.n < actual && e.cumplida) || e.titulo, detalle: e.detalle,
      estado: e.n === actual ? 'actual' : e.n < actual ? 'hecha' : 'pendiente',
      // La fecha guardada de la etapa 1 es la de las fotos: aquí no hubo.
      fecha:  e.n <= actual && !(planta && e.n === 1) ? (fechas?.[e.n] || null) : null,
    })),
  }
}
