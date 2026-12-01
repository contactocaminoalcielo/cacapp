import { useEffect, useMemo, useState } from 'react'
import { X, Paperclip, FileText, AlertCircle, Banknote, HandCoins } from 'lucide-react'
import { db } from '@/lib/supabase'
import { fmt, today, parsearErrorDB } from '@/lib/utils'
import { subirComprobanteComision } from '@/lib/comprobantes'
import {
  METODOS_PAGO_COMISION, pendienteComision, repartirPago, validarPagoComision, parsearPesos,
} from '@/lib/pagoComisionesCalculo'
import { useConfirm } from '@/contexts/ConfirmContext'

// Las RPC de la 243 explican el problema en su RAISE (P0001 / 42501): ese texto
// es el que sirve, no el genérico de parsearErrorDB. PGRST202 = la función no
// existe todavía (frontend desplegado antes que la migración).
export function mensajeErrorPagoComision(err) {
  const code = err?.code || ''
  if (code === 'P0001' || code === '42501') return err.message
  if (code === 'PGRST202') return 'Falta aplicar la migración 243 en la base de datos: avísale a David.'
  if (code) return parsearErrorDB(err)
  return err?.message || String(err)
}

// Registrar el pago de comisiones a una veterinaria hecho por transferencia,
// Nequi o Daviplata, con su comprobante (REPORTE ORBIT 1-dic-2026, migr. 243).
//
// Una transferencia suele pagar VARIAS comisiones de la misma vet: se eligen
// con casillas y el valor pagado se reparte de la más vieja a la más nueva
// (pagoComisionesCalculo.js). Si el valor es menor que lo elegido, la última
// queda parcial; si es mayor, no se deja guardar. Todo se escribe en UNA
// transacción con `registrar_pago_comision`: o queda el pago completo o nada.
export default function PagoComisionModal({ aliado, servicios, onClose, onGuardado }) {
  const pendientes = useMemo(
    () => (servicios || [])
      .filter(s => pendienteComision(s) > 0)
      .sort((a, b) => String(a.fecha_ingreso || '').localeCompare(String(b.fecha_ingreso || ''))),
    [servicios])

  const [elegidos,    setElegidos]    = useState(() => new Set(pendientes.map(s => s.id)))
  const [valor,       setValor]       = useState('')
  const [valorEditado, setValorEditado] = useState(false)   // hasta que lo toquen, sigue a lo elegido
  const [fecha,       setFecha]       = useState(today())
  const [metodo,      setMetodo]      = useState('TRANSFERENCIA')
  const [pagadoPor,   setPagadoPor]   = useState('')
  const [referencia,  setReferencia]  = useState('')
  const [notas,       setNotas]       = useState('')
  const [archivo,     setArchivo]     = useState(null)
  // Si el guardado falla DESPUÉS de subir, el reintento no vuelve a subir el
  // mismo archivo (quedarían copias huérfanas en el bucket).
  const [subido,      setSubido]      = useState(null)      // { file, storage_path, mime_type }
  const [personal,    setPersonal]    = useState([])
  const [errPersonal, setErrPersonal] = useState('')
  const { confirm } = useConfirm()
  const [saving,      setSaving]      = useState(false)
  const [error,       setError]       = useState('')
  // Una llave por apertura del modal: un doble clic no registra dos pagos.
  const [idemKey]                     = useState(() => crypto.randomUUID())

  useEffect(() => {
    db.from('personal')
      .select('id, nombre, apellido')
      .eq('activo', true)
      .order('nombre')
      .then(({ data, error: e }) => {
        // Sin la lista no se puede elegir responsable: que se vea, no un desplegable vacío.
        if (e) setErrPersonal('No se pudo cargar la lista del personal: ' + e.message + '. Cierra y vuelve a abrir.')
        setPersonal(data || [])
      })
  }, [])

  const seleccion = useMemo(() => pendientes.filter(s => elegidos.has(s.id)), [pendientes, elegidos])
  const totalElegido = useMemo(() => seleccion.reduce((a, s) => a + pendienteComision(s), 0), [seleccion])

  // Mientras no escriban un valor, el valor es lo pendiente de lo elegido.
  useEffect(() => {
    if (!valorEditado) setValor(totalElegido ? String(totalElegido) : '')
  }, [totalElegido, valorEditado])

  // «50.000» es cincuenta mil (formato colombiano), no cincuenta: parsearPesos.
  const valorNum = useMemo(() => parsearPesos(valor), [valor])
  const valorOk  = Number.isFinite(valorNum) ? valorNum : 0
  const reparto = useMemo(() => repartirPago(valorOk, seleccion), [valorOk, seleccion])
  const montoPorId = useMemo(() => Object.fromEntries(reparto.lineas.map(l => [l.servicio_id, l])), [reparto])

  function toggle(id) {
    setElegidos(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
    setError('')
  }
  function toggleTodos() {
    setElegidos(prev => prev.size === pendientes.length ? new Set() : new Set(pendientes.map(s => s.id)))
    setError('')
  }

  async function guardar() {
    const problema = validarPagoComision({
      valor: valorOk, fecha, hoy: today(), metodo, pagadoPor, archivo, servicios: seleccion,
    })
    if (!Number.isFinite(valorNum)) { setError('El valor pagado no es un número (ej.: 50.000).'); return }
    if (problema) { setError(problema); return }
    // Pago parcial: confirmación explícita (el resto sigue pendiente).
    if (valorOk < totalElegido) {
      const ok = await confirm(
        `El valor pagado (${fmt(valorOk)}) es MENOR que lo elegido (${fmt(totalElegido)}). `
        + `Es un pago PARCIAL: se reparte de la comisión más vieja a la más nueva y quedan ${fmt(totalElegido - valorOk)} pendientes. ¿Registrar así?`,
        { title: 'Pago parcial', variant: 'warning', confirmLabel: 'Sí, pago parcial' })
      if (!ok) return
    }
    setSaving(true)
    setError('')
    try {
      let comp = subido && subido.file === archivo ? subido : null
      if (!comp) {
        const r = await subirComprobanteComision(aliado.id_aliado, archivo)
        comp = { file: archivo, storage_path: r.storage_path, mime_type: r.mime_type }
        setSubido(comp)
      }
      const { data, error: e } = await db.rpc('registrar_pago_comision', {
        p_aliado_id:        aliado.id_aliado,
        p_fecha_pago:       fecha,
        p_valor_pagado:     valorOk,
        p_metodo:           metodo,
        p_pagado_por:       pagadoPor,
        p_comprobante_path: comp.storage_path,
        p_lineas:           reparto.lineas.map(l => ({ servicio_id: l.servicio_id, monto: l.monto })),
        p_comprobante_mime: comp.mime_type,
        p_referencia:       referencia.trim() || null,
        p_notas:            notas.trim() || null,
        p_idempotency_key:  idemKey,
      })
      if (e) throw e
      await onGuardado?.(data)
    } catch (err) {
      console.error('[Finanzas] Error registrando pago de comisión:', err)
      setError(mensajeErrorPagoComision(err))
    } finally {
      setSaving(false)
    }
  }

  const campo = 'w-full px-3 py-2 rounded-xl border text-[13px] outline-none focus:ring-2 focus:ring-[#1A5CD8]/20 focus:border-[#1A5CD8] transition-all bg-white'
  const borde = { borderColor: 'rgba(30,80,40,0.2)' }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-10 overflow-y-auto"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onClick={e => { if (e.target === e.currentTarget && !saving) onClose() }}
    >
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg" style={{ border: '1px solid rgba(30,80,40,0.12)' }}>
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <div className="flex items-center gap-2 min-w-0">
            <HandCoins size={17} className="text-[#1A5CD8] flex-shrink-0" />
            <div className="min-w-0">
              <div className="text-[14px] font-bold text-gray-900">Registrar pago de comisiones</div>
              <div className="text-[12px] text-gray-500 truncate">{aliado.nombre}</div>
            </div>
          </div>
          <button onClick={onClose} disabled={saving} aria-label="Cerrar"
            className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 transition-colors text-gray-400">
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {/* Comisiones que cubre el pago */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[12px] font-semibold text-gray-700">
                Comisiones que cubre <span className="font-normal text-gray-400">· {seleccion.length} de {pendientes.length}</span>
              </span>
              {pendientes.length > 1 && (
                <button type="button" onClick={toggleTodos} className="text-[11px] font-semibold text-[#1A5CD8] hover:underline">
                  {elegidos.size === pendientes.length ? 'Quitar todas' : 'Elegir todas'}
                </button>
              )}
            </div>
            <div className="rounded-xl border divide-y max-h-56 overflow-y-auto" style={{ borderColor: 'rgba(30,80,40,0.12)' }}>
              {pendientes.map(s => {
                const linea = montoPorId[s.id]
                const marcado = elegidos.has(s.id)
                return (
                  <label key={s.id} className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-gray-50 text-[12px]" style={{ borderColor: 'rgba(30,80,40,0.06)' }}>
                    <input type="checkbox" checked={marcado} onChange={() => toggle(s.id)} className="accent-[#1A5CD8]" />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-900 truncate">{s.mascota?.nombre || '—'}</div>
                      <div className="text-[11px] text-gray-400">{s.fecha_ingreso || '—'} · pendiente {fmt(pendienteComision(s))}</div>
                    </div>
                    <div className="text-right tabular-nums">
                      {marcado && linea ? (
                        <>
                          <div className="font-bold text-gray-900">{fmt(linea.monto)}</div>
                          <div className={`text-[10px] font-semibold ${linea.parcial ? 'text-[#d97706]' : 'text-[#16a34a]'}`}>
                            {linea.parcial ? `parcial · quedan ${fmt(linea.pendiente - linea.monto)}` : 'queda pagada'}
                          </div>
                        </>
                      ) : marcado ? (
                        <div className="text-[10px] text-gray-400">no alcanza</div>
                      ) : null}
                    </div>
                  </label>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-400 mt-1">
              Lo elegido suma {fmt(totalElegido)}. Si pagaron menos, se reparte de la más vieja a la más nueva y la última queda parcial.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Valor pagado</label>
              <input type="text" inputMode="numeric" placeholder="Ej.: 50.000" value={valor}
                onChange={e => { setValor(e.target.value); setValorEditado(true); setError('') }}
                className={campo + ' tabular-nums'} style={borde} />
              {valorEditado && valor !== '' && (
                <div className={`text-[11px] mt-0.5 ${Number.isFinite(valorNum) ? 'text-gray-500' : 'text-red-600'}`}>
                  {Number.isFinite(valorNum) ? `= ${fmt(valorNum)}` : 'No es un número'}
                </div>
              )}
              {valorEditado && valorOk !== totalElegido && totalElegido > 0 && (
                <button type="button" onClick={() => setValorEditado(false)} className="text-[11px] text-[#1A5CD8] hover:underline mt-0.5">
                  Usar {fmt(totalElegido)} (todo lo elegido)
                </button>
              )}
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Fecha del pago</label>
              <input type="date" value={fecha} max={today()} onChange={e => { setFecha(e.target.value); setError('') }}
                className={campo} style={borde} />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Método de pago</label>
              <select value={metodo} onChange={e => setMetodo(e.target.value)} className={campo} style={borde}>
                {METODOS_PAGO_COMISION.map(m => <option key={m.k} value={m.k}>{m.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Responsable del pago</label>
              <select value={pagadoPor} onChange={e => { setPagadoPor(e.target.value); setError('') }} className={campo} style={borde}>
                <option value="">¿Quién hizo el pago?</option>
                {personal.map(p => (
                  <option key={p.id} value={p.id}>{`${p.nombre || ''} ${p.apellido || ''}`.trim() || p.id}</option>
                ))}
              </select>
              {errPersonal && <p className="text-[11px] text-red-600 mt-0.5">{errPersonal}</p>}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gray-700 mb-1">
              Referencia <span className="font-normal text-gray-400">(opcional: n.º de transacción)</span>
            </label>
            <input type="text" value={referencia} onChange={e => setReferencia(e.target.value)} maxLength={80}
              className={campo} style={borde} />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gray-700 mb-1">Comprobante de la transferencia</label>
            {archivo ? (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl border bg-gray-50" style={borde}>
                <FileText size={14} className="text-[#1A5CD8] flex-shrink-0" />
                <span className="text-[12px] text-gray-700 truncate flex-1">{archivo.name}</span>
                <button type="button" onClick={() => setArchivo(null)} disabled={saving}
                  className="text-gray-400 hover:text-red-500" title="Quitar"><X size={14} /></button>
              </div>
            ) : (
              <label className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border border-dashed cursor-pointer text-[12px] font-semibold text-gray-500 hover:bg-gray-50 transition-colors" style={{ borderColor: 'rgba(30,80,40,0.25)' }}>
                <Paperclip size={14} /> Adjuntar imagen o PDF
                <input type="file" accept="image/*,application/pdf" className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) { setArchivo(f); setError('') }
                  }} />
              </label>
            )}
            <p className="text-[11px] text-gray-400 mt-1">Obligatorio. Imagen o PDF, máx. 8 MB.</p>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gray-700 mb-1">
              Notas <span className="font-normal text-gray-400">(opcional)</span>
            </label>
            <textarea rows={2} value={notas} onChange={e => setNotas(e.target.value)}
              className={campo + ' resize-none'} style={borde} />
          </div>

          {error && (
            <div className="flex items-start gap-2 bg-red-50 text-red-700 text-[12px] font-medium px-3 py-2 rounded-xl border border-red-100">
              <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-4 border-t" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <button onClick={onClose} disabled={saving}
            className="px-4 py-2 rounded-xl text-[13px] font-semibold border text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-60"
            style={{ borderColor: 'rgba(30,80,40,0.15)' }}>
            Cancelar
          </button>
          <button onClick={guardar} disabled={saving || seleccion.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#1A5CD8] hover:bg-[#1550C0] text-white rounded-xl text-[13px] font-semibold transition-colors disabled:opacity-60">
            {saving
              ? <><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Guardando…</>
              : <><Banknote size={14} /> Registrar pago {valorOk > 0 ? fmt(valorOk) : ''}</>}
          </button>
        </div>
      </div>
    </div>
  )
}
