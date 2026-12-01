// FOTO PARA EL COFRE CENIZARIO DE LOS RESTOS CÁLCICOS (Compets, migración 205)
//
// REPORTE ORBIT 2026-12-01: la familia sube esa foto y Diseño no la veía junto
// a las fotos de la mascota. Causa: la foto NO es de un recordatorio. Vive en
// `planta_elecciones.restos_foto_url` (una fila por servicio), mientras que
// las fotos de la mascota que pintan el Tablero y Producción salen SOLO de
// `servicio_recordatorios.imagen(es)_cliente_url(s)`. Nadie la cruzaba.
//
// Reglas puras (sin DOM ni Supabase) para que el Tablero y Producción decidan
// igual cuándo mostrarla. Probadas en tests/foto-cofre-restos.test.mjs.

/** Etiqueta única en todas las pantallas (pedida textual en el reporte). */
export const ETIQUETA_FOTO_COFRE = 'Foto para el cofre cenizario (restos cálcicos)'

/** Para el nombre del archivo descargado: «Luna-Cofre_cenizario_restos_calcicos.jpg». */
export const NOMBRE_ARCHIVO_COFRE = 'Cofre cenizario restos calcicos'

/**
 * La foto del cofre que Diseño debe ver, o null.
 * Solo si los restos siguen contratados: con los restos cancelados (migr. 208)
 * la foto se conserva como historia, pero mostrarla junto a las de la mascota
 * invitaría a hacer un cenizario que ya nadie va a recibir.
 * `restos_cancelado_en` se mira aparte por si alguna fila vieja quedó con la
 * marca encendida y la fecha de cancelación puesta.
 */
export function fotoCofreVigente(eleccion) {
  if (!eleccion || eleccion.restos_calcicos !== true) return null
  if (eleccion.restos_cancelado_en) return null
  // La elección entera cancelada: misma regla que el endpoint de Producción
  // (`cenizariosRestos()`: pe.estado <> 'CANCELADA'), para que el Tablero y
  // Producción nunca discrepen.
  if (eleccion.estado === 'CANCELADA') return null
  const url = typeof eleccion.restos_foto_url === 'string' ? eleccion.restos_foto_url.trim() : ''
  return url || null
}

/**
 * servicio_id (texto) → { url, en, listo } con las filas de
 * `/produccion/restos-calcicos`. Acepta `null`/`false` (cargando / falló) y
 * devuelve un mapa vacío: sin la lista, simplemente no se pinta la foto.
 * Las filas sin foto NO entran: la tarjeta de cenizarios ya avisa «FOTO
 * PENDIENTE»; aquí solo interesa la foto que existe.
 */
export function mapaFotosCofre(filas) {
  const mapa = new Map()
  if (!Array.isArray(filas)) return mapa
  for (const f of filas) {
    // El endpoint ya trae solo restos vigentes; igual se valida con la misma regla.
    const url = fotoCofreVigente({ restos_calcicos: true, ...f })
    if (!url || f?.servicio_id == null) continue
    mapa.set(String(f.servicio_id), {
      url,
      en: f.restos_foto_en || null,
      listo: !!f.restos_cenizario_listo_en,
    })
  }
  return mapa
}
