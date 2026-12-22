import { useEffect, useRef, useState } from 'react'
import { PawPrint } from 'lucide-react'

// Solo las fotos públicas de este proyecto. Las URLs privadas o firmadas
// conservan su flujo de acceso en la ficha, sin enviarse a otro endpoint.
export function rutaMiniatura(url, servidor = import.meta.env.VITE_SUPABASE_URL, lado = 96, ajuste = 'cover') {
  if (!servidor || !url) return null
  try {
    const origen = new URL(servidor)
    const foto = new URL(url)
    const prefijo = '/storage/v1/object/public/fotos-clientes/'
    if (foto.origin !== origen.origin || foto.username || foto.password ||
        !foto.pathname.startsWith(prefijo) || foto.pathname === prefijo ||
        foto.hash || foto.search) return null
    foto.pathname = foto.pathname.replace(prefijo, '/storage/v1/render/image/public/fotos-clientes/')
    foto.search = new URLSearchParams({ width: lado, height: lado, resize: ajuste, quality: 80 })
    return foto.href
  } catch { return null }
}

// Una sola cola para las vistas previas. Al filtrar se descartan las filas aún no iniciadas.
const pendientes = new Set()
const visibles = new Map()
let observador
let activas = 0
function avanzar() {
  while (activas < 4 && pendientes.size) {
    const iniciar = pendientes.values().next().value
    pendientes.delete(iniciar)
    activas++
    iniciar().finally(() => { activas--; avanzar() })
  }
}

function observar(nodo, iniciar) {
  if (typeof IntersectionObserver === 'undefined') {
    pendientes.add(iniciar)
    queueMicrotask(avanzar)
  } else {
    observador ??= new IntersectionObserver(entradas => {
      for (const entrada of entradas) {
        const tarea = visibles.get(entrada.target)
        if (!tarea) continue
        if (entrada.isIntersecting) pendientes.add(tarea)
        else pendientes.delete(tarea)
      }
      avanzar()
    })
    visibles.set(nodo, iniciar)
    observador.observe(nodo)
  }
  return () => {
    visibles.delete(nodo)
    observador?.unobserve(nodo)
    pendientes.delete(iniciar)
  }
}

export default function MiniaturaDigital({
  foto, nombre, alt = nombre ? 'Foto de ' + nombre : 'Foto de mascota',
  lado = 96, ajuste = 'cover', className = 'w-10 h-10 rounded-lg object-cover shrink-0',
  originalSiFalla = false,
}) {
  const ref = useRef(null)
  const src = rutaMiniatura(foto, undefined, lado, ajuste)
  const [vista, setVista] = useState(null)
  useEffect(() => {
    if (!src) return
    const ctrl = new AbortController()
    let recurso, desmontada = false
    const quitar = observar(ref.current, async () => {
      let limite
      try {
        quitar()
        limite = setTimeout(() => ctrl.abort(), 12000)
        const leer = () => fetch(src, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
        let r = await leer()
        if ([502, 503, 504, 544].includes(r.status)) {
          await new Promise(resolve => setTimeout(resolve, 600 + Math.random() * 700))
          if (ctrl.signal.aborted || document.hidden || !ref.current) return
          const rect = ref.current.getBoundingClientRect()
          if (rect.bottom <= 0 || rect.top >= window.innerHeight) return
          r = await leer()
        }
        if (!r.ok || !r.headers.get('content-type')?.startsWith('image/')) return
        const blob = await r.blob()
        if (ctrl.signal.aborted) return
        recurso = URL.createObjectURL(blob)
        setVista({ src, recurso })
      } catch {
        // Los listados conservan el enlace al original y la fila disponible.
      } finally {
        clearTimeout(limite)
        if (!desmontada && !recurso) setVista({ src, fallo: true })
      }
    })
    return () => {
      desmontada = true
      quitar()
      ctrl.abort()
      if (recurso) URL.revokeObjectURL(recurso)
    }
  }, [src])
  // Una URL externa o firmada sigue su ruta original y nunca se transforma.
  if (foto && (!src || (originalSiFalla && vista?.src === src && vista.fallo))) {
    return <img src={foto} loading="lazy" decoding="async" referrerPolicy="no-referrer" className={className} alt={alt} />
  }
  return (
    <span ref={ref} className={className + ' inline-flex items-center justify-center overflow-hidden bg-gray-100 text-gray-400'}>
      {vista?.src === src && vista?.recurso
        ? <img src={vista.recurso} decoding="async"
            className={ajuste === 'contain' ? 'w-full h-full object-contain' : 'w-full h-full object-cover'}
            alt={alt} onError={() => setVista({ src, fallo: true })} />
        : <PawPrint size={17} aria-label={foto ? 'Vista previa no disponible' : 'Sin foto'} />}
    </span>
  )
}
