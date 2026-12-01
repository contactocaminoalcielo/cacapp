// Reglas puras del AVISO DE LA CÁPSULA DE LOS RECUERDOS (migr. 245) — sin base
// de datos ni Express, para probarlas con `node --test` desde la raíz del repo
// (tests/aviso-capsula.test.mjs). aviso-capsula.js las importa.
//
// REPORTE ORBIT 2026-12-01 (urgencia alta): «cuando el técnico registra la
// recolección e indica que ENTREGÓ la Cápsula de los Recuerdos, Orbit le envía
// al propietario qué contiene, con una fotografía informativa, y que se dejó el
// mismo día en el lugar de la recolección; si fue en una veterinaria, que si aún
// no la tiene la puede pedir allí».
//
// 🔑 La señal REAL de «entregó la cápsula» (ver memory/alerta_pendientes_del_tecnico.md):
// el checklist de la recogida en TecnicoApp NO se guarda en ninguna parte. Lo que
// sí persiste es la casilla «Entrega de recordatorios básicos» del RECIBO
// (`recibos_tecnico.datos_form.entrega_rec_basicos`), y el trigger de la migr.
// 147 (`fn_recibo_entrega_basicos`) pasa con ella la «Cápsula de recuerdos» del
// plan a ENTREGADO. El aviso exige LAS DOS cosas: el recibo GUARDADO con la
// casilla y el ítem de la cápsula del plan en ENTREGADO. Así un plan sin
// cápsula (eco-grupal, desamparado…) nunca recibe un mensaje que no le aplica.

import { nombreMascota, normalizarFecha } from './aviso-tiempos-reglas.js'
import { paraMeta } from './aviso-tecnico-reglas.js'

export { nombreMascota }

/** Nombre propuesto de la plantilla (UTILITY, encabezado de IMAGEN, WABA de familias). */
export const NOMBRE_PLANTILLA = 'capsula_recuerdos_entregada'
export const IDIOMA_PLANTILLA = 'es_MX'

/**
 * Cuerpo EXACTO de la plantilla en Meta. {{1}} = mascota, {{2}} = la frase del
 * lugar de la recogida (veterinaria / domicilio / sin dato).
 *
 * Adaptado del texto del equipo a las reglas de Meta: el cuerpo no empieza ni
 * termina en una variable, y lo que cambia según el lugar va en {{2}} (una sola
 * línea: Meta rechaza saltos de línea dentro de una variable). Así basta UNA
 * plantilla para los dos casos en vez de dos aprobaciones.
 */
export const CUERPO_PLANTILLA =
  '🐾🌸 Recibe un cálido y respetuoso saludo de parte de todo el equipo de Camino al Cielo.\n\n' +
  'Queremos informarte que, durante la recolección de tu querida mascotica {{1}}, nuestro técnico ' +
  'registró la entrega de su Cápsula de los Recuerdos. 🤍\n\n' +
  'Este homenaje contiene:\n' +
  '🐾 Soporte Lazos de Amor.\n' +
  '🐾 Un mechoncito de su pelito.\n' +
  '🐾 Su huellita impresa.\n' +
  '🐾 Un amuleto Huella Corazón.\n\n' +
  '🌷 De acuerdo con nuestro protocolo, estos recuerdos se dejan el mismo día y en el lugar donde ' +
  'se realiza la recolección. {{2}}\n\n' +
  'Agradecemos profundamente tu confianza. 🕊️🤍'

/** Tope de Meta para el cuerpo YA resuelto. */
export const MAX_CUERPO_META = 1024

/** Hasta dónde se deja el nombre de la clínica dentro de {{2}}. */
const MAX_CLINICA = 70

export const CONFIG_DEFAULTS = {
  // Apagado: la plantilla hay que crearla y aprobarla en Meta antes de nada.
  activo:                 false,
  plantilla:              null,
  // Se fija sola al encender en /automatizaciones: nada de recogidas viejas.
  arranque_desde:         null,
  // Foto informativa de la cápsula (https pública). Si está vacía se usa el
  // archivo asignado a la cabecera de la plantilla en Plantillas → Datos.
  imagen_url:             null,
  // Una recogida (primer recibo del servicio) de hace más de esto ya no dispara el aviso: «se dejó el
  // mismo día» dicho tres días después confunde más de lo que informa.
  horas_max_atraso:       24,
  max_envios_por_corrida: 20,
}

/** La config ya acotada. Un valor raro no puede disparar un envío masivo. */
export function reglas(cfg = {}) {
  const n = (v, def, min, max) => Math.min(Math.max(parseInt(String(v ?? '').replace(/"/g, '')) || def, min), max)
  return {
    activo:    cfg.activo === true || cfg.activo === 'true',
    arranque:  normalizarFecha(cfg.arranque_desde),
    horas:     n(cfg.horas_max_atraso, CONFIG_DEFAULTS.horas_max_atraso, 1, 72),
    tope:      n(cfg.max_envios_por_corrida, CONFIG_DEFAULTS.max_envios_por_corrida, 1, 50),
    imagenUrl: imagenCabecera(cfg),
  }
}

function safeJson(s) { try { return JSON.parse(s) } catch { return null } }

/** null si no hay plantilla configurada → nadie debe enviar. */
export function plantillaAviso(cfg = {}) {
  const raw = cfg.plantilla
  const p = typeof raw === 'string' ? safeJson(raw) : raw
  if (!p || !p.nombre) return null
  return { nombre: p.nombre, idioma: p.idioma || IDIOMA_PLANTILLA, categoria: p.categoria || 'UTILITY' }
}

/**
 * La URL de la foto informativa, o null. Meta baja la imagen de ahí en cada
 * envío: tiene que ser https y pública. Cualquier otra cosa se ignora (y se
 * cae al archivo asignado a la plantilla) antes que mandar un enlace roto.
 */
export function imagenCabecera(cfg = {}) {
  const raw = cfg.imagen_url
  const s = String((typeof raw === 'string' ? (safeJson(raw) ?? raw) : raw) ?? '').trim().replace(/^"|"$/g, '')
  return /^https:\/\/[^\s]+$/i.test(s) ? s : null
}

/**
 * El {{2}}: qué hacer si la cápsula no está en manos de la familia, según dónde
 * se hizo la recogida (`recogidas.tipo_lugar`, el mismo dato que decide el
 * aviso de hora a la clínica, migr. 154).
 *
 *  · CLINICA_ALIADA → la cápsula quedó en la veterinaria: que la pida allí.
 *  · DOMICILIO      → quedó con la familia: solo se ofrece el canal.
 *  · OTRO / sin dato → la frase condicional del texto original del equipo.
 */
export function textoLugar({ tipoLugar, clinica } = {}) {
  const lugar = String(tipoLugar || '').toUpperCase()
  if (lugar === 'CLINICA_ALIADA') {
    const nombre = paraMeta(clinica, '', MAX_CLINICA)
    const donde = nombre ? `en ${nombre}` : 'en una veterinaria'
    return `Como la recolección se realizó ${donde}, si aún no has recibido su cápsula te invitamos a ` +
      'comunicarte o acercarte a ese establecimiento para solicitarla.'
  }
  if (lugar === 'DOMICILIO') {
    return 'Si tienes alguna inquietud sobre su cápsula, puedes escribirnos por este medio.'
  }
  return 'Si la recogida de tu mascotica se realizó en una veterinaria y aún no has recibido su cápsula, ' +
    'te invitamos a comunicarte o acercarte a ese establecimiento para solicitarla.'
}

/** El mensaje completo tal como lo ve la familia (lo que queda en la traza). */
export function mensajeCompleto(mascota, lugar) {
  return CUERPO_PLANTILLA.replace('{{1}}', mascota).replace('{{2}}', lugar)
}

/** Las dos variables, ya limpias para Meta. */
export function variables({ mascota, tipoLugar, clinica }) {
  return [paraMeta(nombreMascota(mascota), '', 60), textoLugar({ tipoLugar, clinica })]
}

/**
 * ¿A quién se le escribe? Solo al WhatsApp del PROPIETARIO, y nunca si ese
 * número es del personal o de una veterinaria: el mensaje habla de «tu querida
 * mascotica» y llegarle a la clínica (o al técnico) como si fuera la familia es
 * justo lo que no puede pasar. Medido el 17-sep: en 174 de 708 recibos de vet el
 * número del aliado era el mismo de la «familia» (memory/recibo_linea_por_destinatario.md).
 *
 * `d` = { whatsapp, mascota, esPersonal, esAliado }
 * → { destino } o { excluir: motivo }
 */
export function decidirDestino(d = {}) {
  const s = String(d.whatsapp || '').trim()
  if (s.replace(/\D/g, '').length < 10) return { excluir: 'Sin WhatsApp válido del propietario' }
  if (d.esPersonal) return { excluir: 'El WhatsApp del propietario es de alguien del personal' }
  if (d.esAliado)   return { excluir: 'El WhatsApp del propietario es el de una veterinaria aliada' }
  if (!String(d.mascota || '').trim()) return { excluir: 'La mascota no tiene nombre registrado' }
  return { destino: s }
}

// ─── Cuándo ──────────────────────────────────────────────────────────────────

/** Primera y última hora (Bogotá) en que el job envía: familias en duelo, nada antes de las 8. */
export const HORA_DESDE = 8
export const HORA_HASTA = 20

/** Bogotá es UTC-5 todo el año (sin horario de verano). */
const BOGOTA_MS = 5 * 3600 * 1000

/** «2026-12-01» (Bogotá) de un instante. */
export function fechaBogota(t) {
  const ms = new Date(t).getTime()
  if (!Number.isFinite(ms)) return null
  return new Date(ms - BOGOTA_MS).toISOString().slice(0, 10)
}

/** ¿Es hora de escribirle a una familia? 8:00 a 20:59 en Bogotá. */
export function enHorario(ahora = new Date()) {
  const h = new Date(new Date(ahora).getTime() - BOGOTA_MS).getUTCHours()
  return h >= HORA_DESDE && h <= HORA_HASTA
}

/**
 * ¿La recogida es tan reciente como para decir «se dejó el mismo día»?
 *
 * 🩸 Se ancla al PRIMER recibo GUARDADO del servicio (tenga o no la casilla) y a
 * la fecha real de la recogida (`recogidas.fecha_realizada`), NUNCA al recibo
 * que trae la casilla: cada guardado inserta una fila nueva en
 * `recibos_tecnico` (migr. 224) y ReciboForm copia `entrega_rec_basicos`. Un
 * recibo regenerado el 5-dic de una recogida del 20-nov le diría a la familia
 * «se dejó el mismo día» dos semanas tarde.
 *
 * `d` = { primerRecibo (instante), fechaRecogida ('YYYY-MM-DD' Bogotá o null),
 *         ahora, horas, arranque ('YYYY-MM-DD' o null) }
 * → { ok: true } o { ok: false, motivo }
 */
export function dentroDeVentana({ primerRecibo, fechaRecogida = null, ahora = new Date(), horas, arranque = null } = {}) {
  const t = new Date(primerRecibo ?? NaN).getTime()
  if (!Number.isFinite(t)) return { ok: false, motivo: 'El servicio no tiene recibo guardado' }
  const h = Number(horas) > 0 ? Number(horas) : CONFIG_DEFAULTS.horas_max_atraso
  const desde = new Date(ahora).getTime() - h * 3600 * 1000
  const fuera = { ok: false, motivo: `La recogida fue hace más de ${h} h: el aviso ya no aplica` }
  if (t < desde) return fuera
  const rec = /^\d{4}-\d{2}-\d{2}$/.test(String(fechaRecogida || '')) ? String(fechaRecogida) : null
  // Fecha (no hora) de la recogida: basta con que no sea anterior al día en que empieza la ventana.
  if (rec && rec < fechaBogota(desde)) return fuera
  if (arranque) {
    const antes = { ok: false, motivo: 'La recogida es anterior al encendido del aviso' }
    if (fechaBogota(t) < arranque) return antes
    if (rec && rec < arranque) return antes
  }
  return { ok: true }
}

/** Ejemplos para la revisión de Meta (los pide para aprobar la plantilla). */
export const EJEMPLO = ['Luna', textoLugar({ tipoLugar: 'CLINICA_ALIADA', clinica: 'Veterinaria Patitas' })]
