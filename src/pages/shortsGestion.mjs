export const filters = [
  ['all', 'Todos'], ['pending', 'Pendientes'], ['review', 'En revisión'], ['published', 'Publicados'],
]

export const labels = {
  pendiente: 'Sin generar', descargando: 'Preparando fotos', cola: 'En cola nocturna',
  generando: 'Generando', revisar: 'En revisión', publicado: 'Publicado',
  error: 'Revisar originales', datos: 'Revisar nombre y fotos', descarga: 'Error al cargar fotos',
  retirando: 'Retirando archivo', caducado: 'Corte vencido',
}

export function youtubeLink(raw) {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    const shortHost = url.hostname === 'youtu.be'
    if (!shortHost && !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) return null
    const id = shortHost ? url.pathname.slice(1)
      : url.pathname === '/watch' ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1]
    if (!id || !/^[\w-]{6,20}$/.test(id)) return null
    return 'https://www.youtube.com/' + (url.pathname.startsWith('/shorts/') ? 'shorts/' : 'watch?v=') + id
  } catch {
    return null
  }
}

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

// Se puede registrar un enlace entre las dos lecturas. El registro publicado
// tiene prioridad sobre el borrador y nunca ofrece volver a generarlo.
export function shortRows(jobs, history, services) {
  const orders = new Map(services.map(s => [String(s.servicio_id), s]))
  const linked = new Set(history.map(p => String(p.service)))
  const active = jobs.filter(job => !linked.has(String(job.service))).map(job => ({
    ...job, group: job.state === 'revisar' ? 'review' : 'pending',
  }))
  const published = history.map(p => ({
    ...p, id: 'published-' + p.service, link: youtubeLink(p.url), state: 'publicado', group: 'published',
  }))
  return [...active, ...published].map(row => {
    const order = orders.get(String(row.service))
    const name = row.name || order?.mascota || 'Sin nombre'
    return { ...row, name, order, search: normalize([name, order?.propietario, row.service].join(' ')) }
  })
}

export function selectShorts(rows, query, filter) {
  const term = normalize(query.trim())
  const counts = { all: 0, pending: 0, review: 0, published: 0 }
  const matches = rows.filter(row => {
    if (!row.search.includes(term)) return false
    counts.all++
    counts[row.group]++
    return filter === 'all' || row.group === filter
  })
  return { matches, counts }
}
