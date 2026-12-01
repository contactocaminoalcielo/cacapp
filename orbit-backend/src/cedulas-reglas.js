// Reglas puras del formulario de cédulas (migr. 229) — sin base de datos ni
// Express, para probarlas con `node --test tests/cedulas.test.mjs`.
//
// El formulario reemplaza los dos Google Forms «Diseña tu cédula». Allá todo
// era texto libre con la instrucción «EN MAYÚSCULA» y lo que la familia
// escribía mal salía impreso mal. Aquí las mayúsculas las pone Orbit, la fecha
// se valida y el tamaño de la mini se escoge de una lista.
import { HttpError, t, precioPublico } from './compras-recordatorios-reglas.js'
import { lugarNacimiento } from './cedula-arte.js'

export const TAMANOS_MINI = ['Raza pequeña', 'Raza grande']
export const MAX_CEDULAS_POR_PEDIDO = 20
export const MAX_CANTIDAD = 4          // el formulario de Google ofrecía de 1 a 4

// Etiquetas de `datos_cliente` de la línea. Las tres primeras (y el tamaño)
// coinciden con `recordatorios.campos_texto` de la 229: así coordinación las
// puede corregir desde el detalle de la compra.
export const ET = {
  nacimiento: 'Fecha de nacimiento',
  ciudad:     'Ciudad de nacimiento',
  color:      'Color',
  tamano:     'Tamaño de la mini cédula',
  chip:       'Número de chip',
  responsable: 'Adulto responsable',
  contacto:   'Número de contacto',
  adicional:  'Número adicional',
}

const soloDigitos = v => String(v ?? '').replace(/\D/g, '')
const mayus = (v, max) => { const s = t(v, max); return s ? s.toLocaleUpperCase('es') : null }

/** Precio para una veterinaria aliada: el público menos su descuento, sin decimales. */
export function precioAliado(precio, pct) {
  const p = Math.min(100, Math.max(0, Number(pct) || 0))
  return Math.round((Number(precio) || 0) * (100 - p) / 100)
}

/** 'AAAA-MM-DD' real y no futura; null si no sirve. `hoy` se inyecta para probar. */
export function fechaNacimientoValida(v, hoy = new Date()) {
  const s = String(v || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T12:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null
  if (d.getTime() > hoy.getTime() + 24 * 3600 * 1000) return null
  if (d.getUTCFullYear() < 1980) return null
  return s
}

/**
 * Valida y limpia las cédulas de un pedido contra el catálogo de la base.
 *
 * `catalogo`: id → { nombre, cedula_tipo, activo, precio_base, precio_publico }.
 * `prefijoFotos`: carpeta del borrador; una foto de otra parte no se acepta.
 * `opciones.descuentoPct`: descuento de la veterinaria (0 para una familia).
 * `opciones.conResponsable`: en el pedido de una veterinaria cada cédula trae a
 *   su propio dueño; en el de una familia el dueño es uno solo y va aparte.
 *
 * El precio NUNCA viene del navegador. Devuelve { cedulas, subtotal }.
 */
export function normalizarCedulas(lista, catalogo, prefijoFotos, { descuentoPct = 0, conResponsable = false, hoy = new Date() } = {}) {
  if (!Array.isArray(lista) || lista.length === 0) throw new HttpError(400, 'Agrega al menos una cédula.')
  if (lista.length > MAX_CEDULAS_POR_PEDIDO) {
    throw new HttpError(400, `Un pedido lleva máximo ${MAX_CEDULAS_POR_PEDIDO} cédulas. Envía este y arma otro.`)
  }
  const cedulas = lista.map((c, i) => {
    const n = lista.length > 1 ? ` (cédula ${i + 1})` : ''
    const rec = catalogo[c?.recordatorio_id]
    if (!rec || rec.activo === false || !rec.cedula_tipo) {
      throw new HttpError(400, `Ese tipo de cédula ya no está disponible${n}. Recarga la página.`)
    }
    const cantidad = Number(c.cantidad ?? 1)
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) {
      throw new HttpError(400, `La cantidad va de 1 a ${MAX_CANTIDAD}${n}.`)
    }
    const llevaMini = rec.cedula_tipo === 'MINI' || rec.cedula_tipo === 'COMBO'
    const tamano = llevaMini ? (TAMANOS_MINI.includes(c.tamano_mini) ? c.tamano_mini : null) : null
    if (llevaMini && !tamano) throw new HttpError(400, `Escoge el tamaño de la mini cédula${n}.`)

    const m = c.mascota || {}
    const nombre = mayus(m.nombre, 60)
    if (!nombre) throw new HttpError(400, `Escribe el nombre de la mascota${n}.`)
    const especieId = parseInt(m.especie_id) || null
    if (!especieId) throw new HttpError(400, `Escoge la especie de ${nombre}.`)
    if (!['Macho', 'Hembra'].includes(m.sexo)) throw new HttpError(400, `Indica si ${nombre} es macho o hembra.`)
    const raza = mayus(m.raza, 60)
    if (!raza) throw new HttpError(400, `Escribe la raza de ${nombre}.`)
    const color = mayus(m.color, 60)
    if (!color) throw new HttpError(400, `Escribe el color de ${nombre}.`)
    // Con el departamento escogido sale «MEDELLÍN (ANTIOQUIA)» (David, 1-dic-2026).
    const ciudad = lugarNacimiento(t(m.ciudad_nacimiento, 60), m.departamento_nacimiento) || null
    if (!ciudad) throw new HttpError(400, `Escribe la ciudad de nacimiento de ${nombre}.`)
    const nacimiento = fechaNacimientoValida(m.fecha_nacimiento, hoy)
    if (!nacimiento) throw new HttpError(400, `Revisa la fecha de nacimiento de ${nombre}.`)
    const chip = t(m.chip, 40)

    const foto = t(c.foto_url, 500)
    if (!foto) throw new HttpError(400, `Falta la foto de ${nombre}.`)
    if (!prefijoFotos || !foto.startsWith(prefijoFotos)) throw new HttpError(400, `La foto de ${nombre} no es válida. Vuelve a subirla.`)
    // El recorte (la carita sin fondo) es opcional: si el servicio no pudo, la
    // cédula entra igual con la foto original y coordinación la recorta.
    const recorte = t(c.foto_recorte_url, 500) || null
    if (recorte && !recorte.startsWith(prefijoFotos)) throw new HttpError(400, `La foto de ${nombre} no es válida. Vuelve a subirla.`)

    // Las demás fotos (David, 30-nov-2026), TODAS opcionales: otra foto para la
    // mini del combo, la huella o patica (reverso de la grande) y la foto del
    // QR (reverso de la mini). Sin huella sale la del diseño; sin foto del QR,
    // Orbit lo genera con el número de contacto. Lo que no aplica al producto
    // se ignora, venga o no.
    const opcional = (v, que) => {
      const u = t(v, 500) || null
      if (u && !u.startsWith(prefijoFotos)) throw new HttpError(400, `${que} de ${nombre} no es válida. Vuelve a subirla.`)
      return u
    }
    const par = (original, rec2) => (original ? { original, ...(rec2 ? { recorte: rec2 } : {}) } : null)
    const fotos = { cara: par(foto, recorte) }
    const mini = rec.cedula_tipo === 'COMBO'
      ? par(opcional(c.foto_mini_url, 'La foto para la mini'), opcional(c.foto_mini_recorte_url, 'La foto para la mini')) : null
    const huella = rec.cedula_tipo !== 'MINI'
      ? par(opcional(c.foto_huella_url, 'La foto de la huella'), opcional(c.foto_huella_recorte_url, 'La foto de la huella')) : null
    const qr = llevaMini ? par(opcional(c.foto_qr_url, 'La foto del QR'), null) : null
    if (mini) fotos.mini = mini
    if (huella) fotos.huella = huella
    if (qr) fotos.qr = qr

    let responsable = null
    if (conResponsable) {
      const r = c.responsable || {}
      const rNombre = mayus(r.nombre, 80)
      const rWa = soloDigitos(r.whatsapp).slice(0, 25)
      if (!rNombre) throw new HttpError(400, `Escribe el adulto responsable de ${nombre}.`)
      if (rWa.length < 10) throw new HttpError(400, `Escribe el número de contacto del responsable de ${nombre} (10 dígitos).`)
      responsable = { nombre: rNombre, whatsapp: rWa, telefono2: soloDigitos(r.telefono2).slice(0, 25) || null }
    }

    const datos = { [ET.nacimiento]: [nacimiento], [ET.ciudad]: [ciudad], [ET.color]: [color] }
    if (tamano) datos[ET.tamano] = [tamano]
    if (chip)   datos[ET.chip] = [chip]

    return {
      recordatorio_id: c.recordatorio_id,
      tipo: rec.cedula_tipo,
      nombre: rec.nombre,
      cantidad,
      precio_unitario: precioAliado(precioPublico(rec), descuentoPct),
      mascota: { nombre, especie_id: especieId, sexo: m.sexo, raza, fecha_nacimiento: nacimiento },
      datos_cliente: datos,
      foto_url: foto,
      foto_recorte_url: recorte,
      fotos,
      responsable,
    }
  })
  const subtotal = cedulas.reduce((a, c) => a + c.cantidad * c.precio_unitario, 0)
  return { cedulas, subtotal }
}

/** Lo que la cédula imprime del dueño va también en la línea, tal como lo confirmó. */
export function datosDelResponsable(datos, { nombre, whatsapp, telefono2 }) {
  const out = { ...datos }
  if (nombre)    out[ET.responsable] = [nombre]
  if (whatsapp)  out[ET.contacto] = [whatsapp]
  if (telefono2) out[ET.adicional] = [telefono2]
  return out
}
