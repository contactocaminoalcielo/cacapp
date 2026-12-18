// Aviso de vacaciones / cierre programado en los portales de la familia
// (migración 254). El texto lo arma el backend (`aviso_ausencia.texto`): aquí
// solo se pinta. Sin aviso, no ocupa espacio.
import { CalendarClock } from 'lucide-react'
import { TINTA } from '@/components/portal/Botanica'

export default function AvisoAusencia({ aviso, className = '' }) {
  if (!aviso?.texto) return null
  return (
    <div role="status"
      className={`flex items-start gap-3 rounded-2xl px-4 py-3 text-left ${className}`}
      style={{ background: '#FBF3E0', border: '1px solid #EBD9AE', color: TINTA }}>
      <CalendarClock size={18} className="flex-shrink-0 mt-0.5" style={{ color: '#9A6B12' }} aria-hidden />
      <div>
        <p className="text-[13px] font-bold leading-snug">
          {aviso.en_curso ? 'Estamos en receso' : 'Pronto estaremos en receso'}
        </p>
        <p className="text-[13px] leading-relaxed mt-0.5">{aviso.texto}</p>
      </div>
    </div>
  )
}
