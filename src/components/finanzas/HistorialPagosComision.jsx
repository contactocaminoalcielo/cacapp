import { useState } from 'react'
import { Eye, History, Undo2, AlertCircle } from 'lucide-react'
import { db } from '@/lib/supabase'
import { fmt, fmtDateTime } from '@/lib/utils'
import { abrirArchivoStorage } from '@/lib/comprobantes'
import { etiquetaMetodoComision } from '@/lib/pagoComisionesCalculo'
import { mensajeErrorPagoComision } from '@/components/finanzas/PagoComisionModal'

const fmtFecha = f => f
  ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })
  : '—'

const nombrePersona = p => p ? (`${p.nombre || ''} ${p.apellido || ''}`.trim() || '—') : '—'

// Historial de pagos de comisión de UNA veterinaria (migr. 243): quién pagó,
// cuándo, cuánto, cómo, qué comisiones cubrió y el comprobante. Un pago
// anulado sigue aquí, tachado, con quién lo anuló y por qué.
export default function HistorialPagosComision({ pagos, personalPorId, mascotaPorServicio, puedeAnular, onAnulado }) {
  const [anulando, setAnulando] = useState(null)   // id del pago con el formulario abierto
  const [motivo,   setMotivo]   = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error,    setError]    = useState('')
  const [abriendo, setAbriendo] = useState(null)

  if (!pagos?.length) return null

  async function verComprobante(p) {
    setAbriendo(p.id)
    const ok = await abrirArchivoStorage(p.comprobante_bucket, p.comprobante_path)
    setAbriendo(null)
    if (!ok) setError('No se pudo abrir el comprobante.')
  }

  async function confirmarAnulacion(p) {
    if (motivo.trim().length < 5) { setError('Escribe el motivo de la anulación (mínimo 5 caracteres).'); return }
    setGuardando(true)
    setError('')
    try {
      const { error: e } = await db.rpc('anular_pago_comision', { p_pago_id: p.id, p_motivo: motivo.trim() })
      if (e) throw e
      setAnulando(null)
      setMotivo('')
      await onAnulado?.()
    } catch (err) {
      setError(mensajeErrorPagoComision(err))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="border-t px-4 py-3 space-y-2" style={{ borderColor: 'rgba(30,80,40,0.08)', background: '#FBFCFF' }}>
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 uppercase tracking-wide">
        <History size={12} /> Pagos registrados ({pagos.length})
      </div>
      {error && (
        <div className="flex items-start gap-2 bg-red-50 text-red-700 text-[12px] font-medium px-3 py-2 rounded-xl border border-red-100">
          <AlertCircle size={13} className="flex-shrink-0 mt-0.5" /><span>{error}</span>
        </div>
      )}
      {pagos.map(p => {
        const anulado = !!p.anulado_en
        // Cruce con cartera (migr. 249): sin transferencia ni comprobante; además
        // de las comisiones que cubrió, muestra los servicios que abonó.
        const esCruce = p.metodo === 'CRUCE_CARTERA'
        return (
          <div key={p.id} className={`rounded-xl border bg-white p-3 text-[12px] ${anulado ? 'opacity-70' : ''}`}
            style={{ borderColor: anulado ? '#FECACA' : 'rgba(30,80,40,0.1)' }}>
            <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
              <div className="flex-1 min-w-[200px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-[14px] font-bold tabular-nums ${anulado ? 'line-through text-gray-500' : 'text-gray-900'}`}>
                    {fmt(p.valor_pagado)}
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#EEF2FF] text-[#3730A3]">
                    {etiquetaMetodoComision(p.metodo)}
                  </span>
                  {anulado
                    ? <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">ANULADO</span>
                    : <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F0FDF4] text-[#166534] border border-[#bbf7d0]">{esCruce ? 'CRUZADO' : 'PAGADO'}</span>}
                </div>
                <div className="text-gray-600 mt-1">
                  {esCruce
                    ? <>Cruzado el <strong>{fmtFecha(p.fecha_pago)}</strong> · sin transferencia</>
                    : <>Pagado el <strong>{fmtFecha(p.fecha_pago)}</strong> por <strong>{nombrePersona(personalPorId[p.pagado_por])}</strong></>}
                  {p.referencia ? <> · ref. {p.referencia}</> : null}
                </div>
                <div className="text-[11px] text-gray-400">
                  Registrado por {nombrePersona(personalPorId[p.registrado_por])} · {fmtDateTime(p.created_at)}
                </div>
                {p.notas && <div className="text-[11px] text-gray-500 mt-0.5">{p.notas}</div>}
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(p.detalle || []).map(d => (
                    <span key={d.servicio_id} className="text-[10.5px] px-2 py-0.5 rounded-lg bg-gray-50 border text-gray-600" style={{ borderColor: 'rgba(30,80,40,0.1)' }}>
                      {mascotaPorServicio[d.servicio_id] || 'Servicio'} · {fmt(d.monto)}
                      {Number(d.pendiente_al_pagar) > Number(d.monto) ? ' (parcial)' : ''}
                    </span>
                  ))}
                </div>
                {esCruce && (p.cartera || []).length > 0 && (
                  <div className="mt-1.5">
                    <div className="text-[10.5px] font-semibold text-gray-500 mb-1">Se abonó a estos servicios de la veterinaria:</div>
                    <div className="flex flex-wrap gap-1">
                      {p.cartera.map(c => (
                        <span key={c.servicio_id} className="text-[10.5px] px-2 py-0.5 rounded-lg border" style={{ background: '#F0F9FF', borderColor: '#BAE6FD', color: '#075985' }}>
                          {c.mascota || mascotaPorServicio[c.servicio_id] || 'Servicio'} · {fmt(c.monto)}
                          {Number(c.saldo_antes) > Number(c.monto) ? ' (parcial)' : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {anulado && (
                  <div className="mt-1.5 text-[11px] text-red-700">
                    Anulado el {fmtDateTime(p.anulado_en)} por {nombrePersona(personalPorId[p.anulado_por])}: {p.anulado_motivo}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {!esCruce && p.comprobante_path && (
                  <button type="button" onClick={() => verComprobante(p)} disabled={abriendo === p.id}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold text-[#1A5CD8] hover:bg-[#EFF6FF] transition-colors disabled:opacity-60"
                    style={{ borderColor: 'rgba(30,80,40,0.15)' }}>
                    <Eye size={12} /> Comprobante
                  </button>
                )}
                {puedeAnular && !anulado && anulando !== p.id && (
                  <button type="button" onClick={() => { setAnulando(p.id); setMotivo(''); setError('') }}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold text-gray-500 hover:text-red-600 hover:bg-red-50 transition-colors"
                    style={{ borderColor: 'rgba(30,80,40,0.15)' }}>
                    <Undo2 size={12} /> Anular
                  </button>
                )}
              </div>
            </div>
            {anulando === p.id && (
              <div className="mt-2 pt-2 border-t space-y-2" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
                <p className="text-[11px] text-gray-600">
                  {esCruce
                    ? <>Las comisiones vuelven a <strong>pendiente</strong> y los servicios que se abonaron <strong>vuelven a deber</strong> ese valor. El cruce queda en el historial como anulado.</>
                    : <>Las comisiones que cubrió este pago vuelven a <strong>pendiente</strong>. El pago queda en el historial como anulado.</>}
                </p>
                <textarea rows={2} value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus
                  placeholder="Motivo de la anulación (obligatorio)"
                  className="w-full px-3 py-2 rounded-xl border text-[12px] outline-none focus:ring-2 focus:ring-red-200 resize-none"
                  style={{ borderColor: 'rgba(30,80,40,0.2)' }} />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => { setAnulando(null); setError('') }} disabled={guardando}
                    className="px-3 py-1.5 rounded-lg border text-[11px] font-semibold text-gray-600 hover:bg-gray-50"
                    style={{ borderColor: 'rgba(30,80,40,0.15)' }}>
                    Cancelar
                  </button>
                  <button type="button" onClick={() => confirmarAnulacion(p)} disabled={guardando}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60">
                    {guardando ? 'Anulando…' : 'Anular pago'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
