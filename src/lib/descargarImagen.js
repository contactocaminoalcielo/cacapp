// ── Descarga directa de imágenes ──────────────────────────────────────────────
// Antes vivía dentro de Kanban.jsx; salió aquí para que Producción descargue
// las fotos igual que el Tablero (REPORTE ORBIT 2026-12-01: la foto del cofre
// cenizario de los restos cálcicos tiene que ser "descargable como las demás").
//
// Las URLs del storage son cross-origin: el atributo `download` de un <a> se
// ignora entre orígenes distintos (solo abriría la imagen). Por eso se baja el
// blob por fetch y se fuerza la descarga con un object URL. Si CORS lo bloquea,
// cae en abrir la imagen en pestaña nueva (comportamiento anterior).

/** Nombre de archivo legible: «Luna-Memorial-2.jpg». Sin tildes ni símbolos. */
export function nombreArchivoImagen(mascota, nombre, idx, total, url) {
  const ext = (String(url || '').split('?')[0].match(/\.(jpe?g|png|webp|gif|heic)$/i)?.[1] || 'jpg').toLowerCase()
  const base = [mascota, nombre, total > 1 ? idx + 1 : null]
    .filter(Boolean).join('-')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9-]+/g, '_').replace(/^_+|_+$/g, '')
  return `${base || 'imagen'}.${ext}`
}

export async function descargarImagen(url, filename) {
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error('fetch failed')
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = objUrl
    a.download = filename || 'imagen.jpg'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(objUrl), 1000)
    return true
  } catch {
    window.open(url, '_blank', 'noopener')
    return false
  }
}
