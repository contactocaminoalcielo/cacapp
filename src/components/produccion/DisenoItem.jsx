import { lazy, Suspense } from 'react'
import { tipoArte } from '../../../orbit-backend/src/arte/catalogo.js'

const ArtePersonalizado = lazy(() => import('./ArtePersonalizado'))

export default function DisenoItem({ item }) {
  const rec = item.recordatorios
  if (!rec?.requiere_imagen || rec.solo_nombre || !tipoArte(item.__compra ? item.nombre : rec.nombre)) return null
  return (
    <Suspense fallback={<p className="text-xs text-ink2">Cargando diseño…</p>}>
      <ArtePersonalizado item={item} />
    </Suspense>
  )
}
