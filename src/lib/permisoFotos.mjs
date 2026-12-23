// La decisión se vincula a la solicitud y a los productos que la familia conserva.
export function alcanceFotos(codigo, servicio, items, omitidos) {
  const activos = items.filter(it => !omitidos.has(it.id))
  const ig = activos.some(it => it.memorial_ig === true)
  const piezas = ['VIDEO','SHORT'].filter(tipo => activos.some(it => it.youtube_tipo === tipo))
  const publico = piezas.length > 0 && activos.filter(it => piezas.includes(it.youtube_tipo)).every(it => it.youtube_publico === true)
  const clave = JSON.stringify([codigo,servicio,activos.map(it => it.id),ig,piezas,publico])
  return {clave,ig,piezas,publico}
}

export function permisoFotos(alcance, eleccion, version) {
  if (!eleccion || eleccion.clave !== alcance.clave || eleccion.uso !== true) return null
  if (alcance.ig && eleccion.ig !== true) return null
  const y = alcance.piezas.length > 0
  if (y && eleccion.yt !== true) return null
  const youtube = y && eleccion.yt === true
  const instagram = alcance.ig && eleccion.ig === true
  return {
    aceptada: true, politica_version: version, uso_fotos: true,
    memorial_instagram: instagram, modalidad_memorial: instagram ? 'INSTAGRAM' : null,
    modalidad_youtube: youtube ? (alcance.publico ? 'PUBLICO' : 'OCULTO') : null,
    youtube_publico: youtube && alcance.publico, youtube_oculto: youtube && !alcance.publico,
    piezas_youtube: youtube ? alcance.piezas : [],
  }
}
