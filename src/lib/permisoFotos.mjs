// La familia acepta UNA sola vez, viendo todo lo que cubre. La aceptación guarda el
// alcance que se le mostró: quitar un recuerdo después no obliga a repetirla, pero
// ampliar lo que se publica sí.
export function alcanceFotos(codigo, servicio, items, omitidos) {
  const activos = items.filter(it => !omitidos.has(it.id))
  const ig = activos.some(it => it.memorial_ig === true)
  const piezas = ['VIDEO','SHORT'].filter(tipo => activos.some(it => it.youtube_tipo === tipo))
  const publico = piezas.length > 0 && activos.filter(it => piezas.includes(it.youtube_tipo)).every(it => it.youtube_publico === true)
  const clave = JSON.stringify([codigo,servicio,activos.map(it => it.id),ig,piezas,publico])
  return {clave,base:JSON.stringify([codigo,servicio]),ig,piezas,publico}
}

export const aceptarAlcance = alcance => ({...alcance, uso: true})

function cubre(eleccion, alcance) {
  return eleccion?.uso === true && eleccion.base === alcance.base &&
    (!alcance.ig || eleccion.ig === true) &&
    alcance.piezas.every(t => eleccion.piezas?.includes(t)) &&
    (!alcance.publico || eleccion.publico === true)
}

export function permisoFotos(alcance, eleccion, version) {
  if (!cubre(eleccion, alcance)) return null
  const youtube = alcance.piezas.length > 0
  const instagram = alcance.ig
  return {
    aceptada: true, politica_version: version, uso_fotos: true,
    memorial_instagram: instagram, modalidad_memorial: instagram ? 'INSTAGRAM' : null,
    modalidad_youtube: youtube ? (alcance.publico ? 'PUBLICO' : 'OCULTO') : null,
    youtube_publico: youtube && alcance.publico, youtube_oculto: youtube && !alcance.publico,
    piezas_youtube: youtube ? alcance.piezas : [],
  }
}
