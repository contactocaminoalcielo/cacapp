import { useEffect, useMemo, useState } from 'react'
import { X, AlertCircle, ArrowLeftRight, Loader2 } from 'lucide-react'
import { db } from '@/lib/supabase'
import { fmt, today } from '@/lib/utils'
import { cargarCarteraVet } from '@/lib/carteraVet'
import { pendienteComision, saldoCartera, maximoCruce, planCruce, parsearPesos } from '@/lib/pagoComisionesCalculo'
import { mensajeErrorPagoComision } from '@/components/finanzas/PagoComisionModal'
import { useConfirm } from '@/contexts/ConfirmContext'

const porFecha = (a, b) => String(a.fecha_ingreso || '').localeCompare(String(b.fecha_ingreso || ''))

function Fila({ marcado, onToggle, titulo, detalle, linea, tope, etiquetaCompleta }) {
  return (
    <label className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-gray-50 text-[12px]">
      <input type="checkbox" checked={marcado} onChange={onToggle} className="accent-[#1A5CD8]" />
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-gray-900 truncate">{titulo}</div>
        <div className="text-[11px] text-gray-400 truncate">{detalle}</div>
      </div>
      <div className="text-right tabular-nums">
        {marcado && linea ? (
          <>
            <div className="font-bold text-gray-900">{fmt(linea.monto)}</div>
            <div className={`text-[10px] font-semibold ${linea.parcial ? 'text-[#d97706]' : 'text-[#16a34a]'}`}>
              {linea.parcial ? `parcial · quedan ${fmt(tope - linea.monto)}` : etiquetaCompleta}
            </div>
          </>
        ) : marcado ? <div className="text-[10px] text-gray-400">no alcanza</div> : null}
      </div>
    </label>
  )
}

// Cruzar las comisiones que se le deben a una veterinaria con los servicios que
// ella tiene pendientes de pago (REPORTE ORBIT dic-2026, migr. 249).
//
// Nadie transfiere plata: por el mismo valor, las comisiones elegidas quedan
// pagadas (o parciales) y los servicios elegidos quedan abonados (o parciales).
// La cartera es la MISMA de la alerta del Tablero (`cargarCarteraVet`): solo lo
// que paga la veterinaria, sin recordatorios ni adicionales del propietario.
// Todo se escribe en UNA transacción con `registrar_cruce_comision_cartera`.
export default function CruceComisionCarteraModal({ aliado, servicios, onClose, onGuardado }) {
  const comisiones = useMemo(
    () => (servicios || []).filter(s => pendienteComision(s) > 0).sort(porFecha),
    [servicios])

  const [cartera,      setCartera]      = useState(null)          // null = cargando
  const [errCartera,   setErrCartera]   = useState('')
  const [incompletos,  setIncompletos]  = useState(0)
  const [elegCom,      setElegCom]      = useState(() => new Set(comisiones.map(s => s.id)))
  const [elegCar,      setElegCar]      = useState(new Set())
  const [valor,        setValor]        = useState('')
  const [valorEditado, setValorEditado] = useState(false)         // hasta que lo toquen, es el máximo
  const [fecha,        setFecha]        = useState(today())
  const [notas,        setNotas]        = useState('')
  const [saving,       setSaving]       = useState(false)
  const [error,        setError]        = useState('')
  const [idemKey]                       = useState(() => crypto.randomUUID())
  const { confirm } = useConfirm()

  useEffect(() => {
    let vivo = true
    cargarCarteraVet(aliado.id_aliado)
      .then(r => {
        if (!vivo) return
        // «Por facturar» (facturación mensual del mes en curso) también se puede
        // cruzar, pero no viene elegido: todavía no es mora.
        const filas = [
          ...(r.pendientes || []).map(s => ({ ...s, porFacturar: false })),
          ...(r.enCurso || []).map(s => ({ ...s, porFacturar: true })),
        ].filter(s => saldoCartera(s) > 0).sort(porFecha)
        setCartera(filas)
        setIncompletos(r.incompletos || 0)
        setElegCar(new Set(filas.filter(s => !s.porFacturar).map(s => s.id)))
      })
      .catch(e => { if (vivo) { setErrCartera(e?.message || String(e)); setCartera([]) } })
    return () => { vivo = false }
  }, [aliado.id_aliado])

  const selCom = useMemo(() => comisiones.filter(s => elegCom.has(s.id)), [comisiones, elegCom])
  const selCar = useMemo(() => (cartera || []).filter(s => elegCar.has(s.id)), [cartera, elegCar])
  const totalCom = useMemo(() => selCom.reduce((a, s) => a + pendienteComision(s), 0), [selCom])
  const totalCar = useMemo(() => selCar.reduce((a, s) => a + saldoCartera(s), 0), [selCar])
  const maximo   = useMemo(() => maximoCruce(selCom, selCar), [selCom, selCar])

  useEffect(() => {
    if (!valorEditado) setValor(maximo ? String(maximo) : '')
  }, [maximo, valorEditado])

  const valorNum = useMemo(() => parsearPesos(valor), [valor])
  const valorOk  = Number.isFinite(valorNum) ? valorNum : 0
  const plan = useMemo(
    () => planCruce({ valor: valorOk, comisiones: selCom, cartera: selCar, fecha, hoy: today() }),
    [valorOk, selCom, selCar, fecha])
  const lineaCom = useMemo(() => Object.fromEntries(plan.lineasComision.map(l => [l.servicio_id, l])), [plan])
  const lineaCar = useMemo(() => Object.fromEntries(plan.lineasCartera.map(l => [l.servicio_id, l])), [plan])

  const alternar = setter => id => {
    setter(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
    setError('')
  }
  // Facturación mensual: `saldoVet` ya resta la comisión pendiente del propio
  // servicio (carteraVetCalculo, regla 5), así que el cruce no baja el neto.
  const esFM = aliado.modalidad_comision === 'FACTURACION_MENSUAL'
  const toggleCom = alternar(setElegCom)
  const toggleCar = alternar(setElegCar)

  async function guardar() {
    if (!Number.isFinite(valorNum)) { setError('El valor a cruzar no es un número (ej.: 50.000).'); return }
    if (plan.problema) { setError(plan.problema.replace(/\((\d+)\)/, (_, n) => `(${fmt(Number(n))})`)); return }
    const nCom = plan.lineasComision.length, nCar = plan.lineasCartera.length
    const ok = await confirm(
      `Se van a cruzar ${fmt(plan.valor)} con ${aliado.nombre}: `
      + `${nCom} comisi${nCom === 1 ? 'ón queda' : 'ones quedan'} pagada${nCom === 1 ? '' : 's'} (o parcial) `
      + `y ${nCar} servicio${nCar === 1 ? ' recibe' : 's reciben'} el abono. `
      + 'No se registra ninguna transferencia. ¿Confirmas?',
      { title: 'Cruzar comisiones con cartera', confirmLabel: 'Sí, cruzar' })
    if (!ok) return
    setSaving(true)
    setError('')
    try {
      const { data, error: e } = await db.rpc('registrar_cruce_comision_cartera', {
        p_aliado_id:       aliado.id_aliado,
        p_lineas_comision: plan.lineasComision.map(l => ({ servicio_id: l.servicio_id, monto: l.monto })),
        p_lineas_cartera:  plan.lineasCartera.map(l => ({ servicio_id: l.servicio_id, monto: l.monto })),
        p_fecha:           fecha,
        p_notas:           notas.trim() || null,
        p_idempotency_key: idemKey,
      })
      if (e) throw e
      await onGuardado?.(data)
    } catch (err) {
      console.error('[Finanzas] Error cruzando comisiones con cartera:', err)
      setError(err?.code === 'PGRST202'
        ? 'Falta aplicar la migración 249 en la base de datos: avísale a David.'
        : mensajeErrorPagoComision(err))
    } finally {
      setSaving(false)
    }
  }

  const campo = 'w-full px-3 py-2 rounded-xl border text-[13px] outline-none focus:ring-2 focus:ring-[#1A5CD8]/20 focus:border-[#1A5CD8] transition-all bg-white'
  const borde = { borderColor: 'rgba(30,80,40,0.2)' }
  const caja  = { borderColor: 'rgba(30,80,40,0.12)' }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-10 overflow-y-auto"
      style={{ background: 'rgba(0,0,0,0.5)' }}
      onClick={e => { if (e.target === e.currentTarget && !saving) onClose() }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg" style={{ border: '1px solid rgba(30,80,40,0.12)' }}>
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <div className="flex items-center gap-2 min-w-0">
            <ArrowLeftRight size={17} className="text-[#1A5CD8] flex-shrink-0" />
            <div className="min-w-0">
              <div className="text-[14px] font-bold text-gray-900">Cruzar comisiones con cartera</div>
              <div className="text-[12px] text-gray-500 truncate">{aliado.nombre}</div>
            </div>
          </div>
          <button onClick={onClose} disabled={saving} aria-label="Cerrar"
            className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 transition-colors text-gray-400">
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <p className="text-[12px] text-gray-600 leading-snug">
            Lo que le debemos en comisiones se descuenta de lo que la veterinaria debe por servicios. No hay transferencia ni comprobante: por el mismo valor, las comisiones quedan pagadas y los servicios quedan abonados.
          </p>

          {/* Lo que le debemos: comisiones */}
          <div>
            <div className="text-[12px] font-semibold text-gray-700 mb-1.5">
              Comisiones que le debemos <span className="font-normal text-gray-400">· {selCom.length} de {comisiones.length} · {fmt(totalCom)}</span>
            </div>
            <div className="rounded-xl border divide-y max-h-44 overflow-y-auto" style={caja}>
              {comisiones.map(s => (
                <Fila key={s.id} marcado={elegCom.has(s.id)} onToggle={() => toggleCom(s.id)}
                  titulo={s.mascota?.nombre || '—'}
                  detalle={`${s.fecha_ingreso || '—'} · comisión pendiente ${fmt(pendienteComision(s))}`}
                  linea={lineaCom[s.id]} tope={pendienteComision(s)} etiquetaCompleta="queda pagada" />
              ))}
            </div>
          </div>

          {/* Lo que nos debe: cartera */}
          <div>
            <div className="text-[12px] font-semibold text-gray-700 mb-1.5">
              Servicios que la veterinaria debe <span className="font-normal text-gray-400">· {selCar.length} de {(cartera || []).length} · {fmt(totalCar)}</span>
            </div>
            {cartera === null ? (
              <div className="flex items-center gap-2 text-[12px] text-gray-400 px-3 py-3 rounded-xl border" style={caja}>
                <Loader2 size={13} className="animate-spin" /> Revisando la cartera de la veterinaria…
              </div>
            ) : cartera.length === 0 ? (
              <div className="text-[12px] text-gray-500 px-3 py-3 rounded-xl border bg-gray-50" style={caja}>
                {errCartera
                  ? `No se pudo leer la cartera: ${errCartera}`
                  : 'Esta veterinaria no tiene servicios pendientes de pago: no hay contra qué cruzar. Sus comisiones se pagan con «Registrar pago».'}
              </div>
            ) : (
              <div className="rounded-xl border divide-y max-h-44 overflow-y-auto" style={caja}>
                {cartera.map(s => (
                  <Fila key={s.id} marcado={elegCar.has(s.id)} onToggle={() => toggleCar(s.id)}
                    titulo={<>{s.mascotas?.nombre || '—'}{s.porFacturar && <span className="ml-1.5 text-[10px] font-semibold text-[#3730A3]">por facturar</span>}</>}
                    detalle={`${s.fecha_ingreso || '—'}${s.planes?.nombre ? ` · ${s.planes.nombre}` : ''} · debe ${fmt(saldoCartera(s))}`}
                    linea={lineaCar[s.id]} tope={saldoCartera(s)} etiquetaCompleta="queda pagado" />
                ))}
              </div>
            )}
            {incompletos > 0 && (
              <p className="text-[11px] text-[#92400E] mt-1">
                {incompletos} servicio{incompletos > 1 ? 's' : ''} con saldo no se pudo calcular y no aparece aquí. Revísalo en Cartera.
              </p>
            )}
            <p className="text-[11px] text-gray-400 mt-1">
              Solo el saldo del servicio que paga la veterinaria (sin recordatorios ni adicionales del propietario). Se abona de lo más viejo a lo más nuevo.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Valor a cruzar</label>
              <input type="text" inputMode="numeric" placeholder="Ej.: 50.000" value={valor}
                onChange={e => { setValor(e.target.value); setValorEditado(true); setError('') }}
                className={campo + ' tabular-nums'} style={borde} />
              <div className="text-[11px] mt-0.5 text-gray-500">
                {valor !== '' && !Number.isFinite(valorNum)
                  ? <span className="text-red-600">No es un número</span>
                  : <>Máximo con lo elegido: <strong>{fmt(maximo)}</strong></>}
              </div>
              {valorEditado && valorOk !== maximo && maximo > 0 && (
                <button type="button" onClick={() => setValorEditado(false)} className="text-[11px] text-[#1A5CD8] hover:underline mt-0.5">
                  Cruzar todo lo posible ({fmt(maximo)})
                </button>
              )}
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gray-700 mb-1">Fecha del cruce</label>
              <input type="date" value={fecha} max={today()} onChange={e => { setFecha(e.target.value); setError('') }}
                className={campo} style={borde} />
            </div>
          </div>

          {valorOk > 0 && !plan.problema && (
            <div className="rounded-xl px-3 py-2 text-[12px] space-y-0.5" style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', color: '#075985' }}>
              <div>Después del cruce le quedamos debiendo <strong>{fmt(totalCom - plan.valor)}</strong> de las comisiones elegidas.</div>
              {!esFM && <div>Y la veterinaria queda debiendo <strong>{fmt(totalCar - plan.valor)}</strong> de los servicios elegidos.</div>}
            </div>
          )}

          {esFM && (
            <div className="rounded-xl px-3 py-2 text-[12px] leading-snug" style={{ background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E' }}>
              <strong>Facturación mensual:</strong> la cartera de esta veterinaria ya viene en neto (a cada servicio se le resta su comisión pendiente). Al cruzar una comisión, el servicio del que salió deja de tener ese descuento, así que el total que la veterinaria debe no baja: el cruce solo deja registrado qué comisión se compensó con qué servicio.
            </div>
          )}

          <div>
            <label className="block text-[12px] font-semibold text-gray-700 mb-1">
              Notas <span className="font-normal text-gray-400">(opcional: con quién se acordó)</span>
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
          <button onClick={guardar} disabled={saving || cartera === null || maximo <= 0}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#1A5CD8] hover:bg-[#1550C0] text-white rounded-xl text-[13px] font-semibold transition-colors disabled:opacity-60">
            {saving
              ? <><div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Cruzando…</>
              : <><ArrowLeftRight size={14} /> Cruzar {valorOk > 0 ? fmt(valorOk) : ''}</>}
          </button>
        </div>
      </div>
    </div>
  )
}
