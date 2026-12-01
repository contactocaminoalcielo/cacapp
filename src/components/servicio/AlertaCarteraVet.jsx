import { useEffect, useState, lazy, Suspense } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react'
import { fmt, parseDate } from '@/lib/utils'
import { cargarCarteraVet, NIVEL_CARTERA } from '@/lib/carteraVet'

// La ficha solo se baja si alguien abre un servicio de la lista.
const FichaServicio = lazy(() => import('@/components/servicio/FichaServicio'))

// ── Cartera pendiente de la veterinaria (REPORTE ORBIT 1-dic) ─────────────────
// Se muestra ANTES de aceptar o registrar un servicio de una vet: 🟡 un servicio
// pendiente de pago, 🔴 dos o más. Informa y NO bloquea: el equipo decide si autoriza.
// El saldo es solo de SERVICIOS (plan + recategorizaciones): los recordatorios y
// adicionales no entran, para que no se confunda (regla en carteraVetCalculo.js).

const ESTILO = {
  [NIVEL_CARTERA.ROJO]:     { bg: '#FEF2F2', borde: '#FCA5A5', texto: '#991B1B', suave: '#B91C1C', punto: '🔴' },
  [NIVEL_CARTERA.AMARILLO]: { bg: '#FFFBEB', borde: '#FCD34D', texto: '#92400E', suave: '#B45309', punto: '🟡' },
}

const fmtD = f => f ? parseDate(String(f).slice(0, 10))?.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

/** Chip compacto para una tarjeta (la columna de Solicitudes). Nada si la vet está al día. */
export function ChipCarteraVet({ resumen }) {
  if (!resumen || resumen.nivel === NIVEL_CARTERA.NINGUNO) return null
  const e = ESTILO[resumen.nivel]
  return (
    <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold"
      style={{ background: e.bg, color: e.texto, border: `1px solid ${e.borde}` }}
      title={`La veterinaria tiene ${plural(resumen.cantidad, 'servicio pendiente', 'servicios pendientes')} de pago por ${fmt(resumen.saldo)} (sin recordatorios ni adicionales). Revisa antes de aceptar.`}>
      {e.punto} {plural(resumen.cantidad, 'pendiente', 'pendientes')} · {fmt(resumen.saldo)}
    </span>
  )
}

function FilaServicio({ s, onAbrir }) {
  return (
    <li>
      <button type="button" onClick={() => onAbrir(s.id)}
        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left hover:bg-white/70 transition-colors">
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold text-gray-800 truncate">
            {s.mascotas?.nombre || 'Mascota'} <span className="font-normal text-gray-500">· {s.planes?.nombre || 'Plan'}</span>
          </div>
          <div className="text-[10px] text-gray-500 truncate">
            Ingresó {fmtD(s.fecha_ingreso)}{s.motivo ? ` · ${s.motivo}` : ''}{s.pagosSinConcepto ? ' · ⚠ pagos sin concepto' : ''}
          </div>
        </div>
        <span className="text-[11px] font-bold text-gray-900 shrink-0">{fmt(s.saldoVet)}</span>
        <ExternalLink size={11} className="text-gray-400 shrink-0" />
      </button>
    </li>
  )
}

/**
 * Aviso de cartera de una veterinaria. Se carga solo con `aliadoId`.
 * @param {string}  aliadoId
 * @param {string}  nombre    nombre de la vet (para el texto)
 * @param {string}  accion    qué está por hacer el equipo: «aceptar esta solicitud», «registrar este servicio»…
 */
export default function AlertaCarteraVet({ aliadoId, nombre = '', accion = 'aceptar un servicio nuevo', className = '' }) {
  const [resumen, setResumen] = useState(null)
  const [error, setError]     = useState(false)
  const [abierto, setAbierto] = useState(false)
  const [fichaId, setFichaId] = useState(null)

  useEffect(() => {
    let vivo = true
    setResumen(null); setError(false); setAbierto(false)
    if (!aliadoId) return
    cargarCarteraVet(aliadoId)
      .then(r => { if (vivo) setResumen(r) })
      .catch(err => {
        // Best-effort: si la consulta falla, el flujo de aceptar sigue igual. Se dice,
        // eso sí — un «al día» falso sería peor que no mostrar nada.
        console.error('[cartera vet] no se pudo revisar la cartera:', err)
        if (vivo) setError(true)
      })
    return () => { vivo = false }
  }, [aliadoId])

  if (!aliadoId) return null
  if (error) return (
    <p className={`text-[11px] text-gray-500 ${className}`}>No se pudo revisar la cartera de la veterinaria. Consúltala en Finanzas antes de aceptar.</p>
  )
  if (!resumen) return (
    <p className={`text-[11px] text-gray-400 ${className}`}>Revisando la cartera de la veterinaria…</p>
  )

  const enCurso = resumen.cantidadEnCurso > 0 && (
    <span>
      {' '}Además lleva {plural(resumen.cantidadEnCurso, 'servicio', 'servicios')} de facturación mensual aún por facturar ({fmt(resumen.saldoEnCurso)}); eso no es mora.
    </span>
  )
  // Notas de duda: nunca se esconden detrás de un «al día».
  const notas = (resumen.incompletos > 0 || resumen.hayPagosSinConcepto) && (
    <span className="block mt-1 font-semibold">
      {resumen.incompletos > 0 && <>⚠ No se pudo calcular todo: {plural(resumen.incompletos, 'servicio quedó', 'servicios quedaron')} sin revisar; confírmalo en Finanzas. </>}
      {resumen.hayPagosSinConcepto && <>⚠ Hay pagos sin concepto: confirmar el saldo.</>}
    </span>
  )

  if (resumen.nivel === NIVEL_CARTERA.NINGUNO) return (
    <p className={`flex items-start gap-1.5 text-[11px] ${resumen.incompletos > 0 ? 'text-amber-700' : 'text-emerald-700'} ${className}`}>
      {resumen.incompletos > 0
        ? <AlertTriangle size={12} className="mt-px shrink-0" />
        : <CheckCircle2 size={12} className="mt-px shrink-0" />}
      <span>
        {resumen.incompletos > 0
          ? `${nombre || 'La veterinaria'}: sin servicios pendientes entre los que se pudieron revisar.`
          : `${nombre || 'La veterinaria'} está al día: sin servicios pendientes de pago.`}
        {enCurso}{notas}
      </span>
    </p>
  )

  const e = ESTILO[resumen.nivel]
  const lista = [...resumen.pendientes, ...resumen.enCurso.map(s => ({ ...s, motivo: `${s.motivo ? `${s.motivo} · ` : ''}por facturar` }))]
  return (
    <div className={`rounded-xl overflow-hidden ${className}`} style={{ background: e.bg, border: `1px solid ${e.borde}` }}>
      <button type="button" onClick={() => setAbierto(v => !v)}
        className="w-full flex items-start gap-2 px-3 py-2.5 text-left" aria-expanded={abierto}>
        <AlertTriangle size={15} className="mt-0.5 shrink-0" style={{ color: e.suave }} />
        <div className="flex-1 min-w-0">
          <p className="text-[12px] font-bold" style={{ color: e.texto }}>
            {e.punto} {nombre || 'Esta veterinaria'} tiene {plural(resumen.cantidad, 'servicio pendiente', 'servicios pendientes')} de pago · {fmt(resumen.saldo)}
          </p>
          <p className="text-[11px] mt-0.5" style={{ color: e.suave }}>
            Revisa antes de {accion}. No bloquea: el equipo decide si lo autoriza.
            {' '}El saldo es solo de servicios (plan y recategorizaciones), sin recordatorios ni adicionales.{enCurso}{notas}
          </p>
        </div>
        <span className="text-[11px] font-semibold shrink-0 flex items-center gap-0.5" style={{ color: e.suave }}>
          {abierto ? <>Ocultar <ChevronUp size={12} /></> : <>Ver cuáles <ChevronDown size={12} /></>}
        </span>
      </button>
      {abierto && (
        <ul className="px-2 pb-2 space-y-0.5 border-t" style={{ borderColor: e.borde }}>
          {lista.map(s => <FilaServicio key={s.id} s={s} onAbrir={setFichaId} />)}
        </ul>
      )}
      {fichaId && (
        <Suspense fallback={null}>
          <FichaServicio servicioId={fichaId} onClose={() => setFichaId(null)} />
        </Suspense>
      )}
    </div>
  )
}
