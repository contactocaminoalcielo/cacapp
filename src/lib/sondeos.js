// La campana y los contadores solo se ven con la pestaña activa. Al volver
// se hace una lectura nueva aunque todavía no toque el siguiente intervalo.
export function sondearVisible(ms, leer, { inmediato = true } = {}) {
  let reloj = null
  let version = 0
  let leyendo = false

  async function consultar() {
    if (reloj === null || leyendo) return
    leyendo = true
    const turno = version
    const vigente = () => turno === version
    try {
      await leer(vigente)
    } catch (error) {
      if (vigente()) console.warn('[Sondeo] Falló la lectura:', error)
    } finally {
      leyendo = false
      // Se ocultó y volvió mientras la consulta anterior seguía en curso.
      if (!vigente() && reloj !== null) consultar()
    }
  }

  function pausar() {
    version++
    clearInterval(reloj)
    reloj = null
  }

  function alCambiar() {
    if (document.visibilityState !== 'visible') return pausar()
    if (reloj !== null) return
    reloj = setInterval(consultar, ms)
    if (inmediato || version > 0) consultar()
  }

  document.addEventListener('visibilitychange', alCambiar)
  alCambiar()
  return () => {
    document.removeEventListener('visibilitychange', alCambiar)
    pausar()
  }
}

// Solo se comparte la promesa de una petición en curso. Una vez resuelta o
// rechazada se vuelve a consultar, sin guardar datos de la persona en caché.
export function compartirLectura(consultar) {
  const enCurso = new Map()
  function leer(clave) {
    if (enCurso.has(clave)) return enCurso.get(clave)
    const peticion = consultar(clave).finally(() => {
      if (enCurso.get(clave) === peticion) enCurso.delete(clave)
    })
    enCurso.set(clave, peticion)
    return peticion
  }
  leer.invalidar = clave => clave == null ? enCurso.clear() : enCurso.delete(clave)
  return leer
}
