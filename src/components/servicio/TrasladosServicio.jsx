// src/components/servicio/TrasladosServicio.jsx — traslados adicionales del servicio
// (migr. 246): devolver la mascota a la familia, reingresarla al cuarto frío,
// llevarla a otra sede. Varios por servicio, con destino, motivo y valor.
//
// Antes, coordinación creaba un servicio DESAMPARADO solo para anotar el
// transporte, y eso sumaba un servicio que no existía. Ahora el traslado vive en
// el servicio: su valor entra al total (como un adicional), su pago se ata a él y
// al marcarlo realizado aparece en el cuadre del técnico.
import { useEffect, useMemo, useState } from 'react'
import { Truck, Plus, Check, X, Paperclip, Loader2 } from 'lucide-react'
import { db } from '@/lib/supabase'
import { fmt, fmtDateTime } from '@/lib/utils'
import { useConfirm } from '@/contexts/ConfirmContext'
import { subirComprobantePago } from '@/lib/comprobantes'
import { crearNotificacion } from '@/lib/notificaciones'
import {
  cargarTraslados, registrarTraslado, marcarTrasladoRealizado, anularTraslado,
  TIPOS_TRASLADO, ESTADOS_TRASLADO, tarifaTraslado, mensajeTraslado,
} from '@/lib/traslados'

const METODOS = ['EFECTIVO', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'OTRO']
const ORIGEN_POR_TIPO = { DEVOLUCION: 'Cuarto frío', REINGRESO: '', TRASLADO: 'Cuarto frío', OTRO: '' }
const DESTINO_POR_TIPO = { REINGRESO: 'Cuarto frío' }

const INP = 'w-full px-2.5 py-1.5 rounded-lg border text-[12px] outline-none bg-white focus:ring-2 focus:ring-[#1A5CD8]/20'
const LBL = 'text-[10px] font-bold text-gray-500 uppercase tracking-wide block mb-1'

// datetime-local ↔ ISO en hora local (el input no entiende zonas).
const ahoraLocal = () => {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}
const localAIso = v => (v ? new Date(v).toISOString() : null)

const FORM_VACIO = {
  tipo: 'DEVOLUCION', origen: 'Cuarto frío', destino: '', ciudad: 'Bogotá', vehiculo: '',
  valor: '', valorTocado: false, motivo: '', tecnicoId: '', fecha: '',
  pagado: false, metodo: 'TRANSFERENCIA', comprobantes: [],
}

export default function TrasladosServicio({ servicio, puedeEditar, tecnicos = [], tarifas = [], personalId, onCambio }) {
  const { alert: showAlert, confirm } = useConfirm()
  const [lista, setLista]       = useState(null)   // null = cargando
  const [errorCarga, setErrorCarga] = useState('')
  const [abierto, setAbierto]   = useState(false)
  const [form, setForm]         = useState(FORM_VACIO)
  const [guardando, setGuardando] = useState(false)
  const [errForm, setErrForm]   = useState('')
  const [realizando, setRealizando] = useState(null)   // { id, tecnicoId, fecha }
  const [anulando, setAnulando] = useState(null)       // { id, motivo }
  const [ocupado, setOcupado]   = useState(false)

  const servicioId = servicio?.servicio_id
  const cancelado  = servicio?.estado === 'CANCELADO'

  async function cargar() {
    try {
      setErrorCarga('')
      setLista(await cargarTraslados(servicioId))
    } catch (e) {
      setErrorCarga(e.message)
      setLista([])
    }
  }
  useEffect(() => { setLista(null); setAbierto(false); setRealizando(null); setAnulando(null); cargar() }, [servicioId]) // eslint-disable-line react-hooks/exhaustive-deps

  const ciudades = useMemo(() => ['Bogotá', ...tarifas.map(t => t.ciudad).filter(c => c && c !== 'Bogotá')], [tarifas])
  const nombreTec = id => {
    const t = tecnicos.find(x => x.id === id)
    return t ? `${t.nombre || ''} ${t.apellido || ''}`.trim() : null
  }

  function set(campo, valor) {
    setForm(prev => {
      const f = { ...prev, [campo]: valor }
      if (campo === 'tipo') {
        f.origen  = ORIGEN_POR_TIPO[valor] ?? prev.origen
        f.destino = DESTINO_POR_TIPO[valor] ?? (DESTINO_POR_TIPO[prev.tipo] ? '' : prev.destino)
      }
      if (campo === 'valor') f.valorTocado = true
      // El valor sigue a la tarifa (ciudad × vehículo) hasta que alguien lo escribe.
      if ((campo === 'ciudad' || campo === 'vehiculo') && !f.valorTocado) {
        const v = tarifaTraslado(tarifas, f.ciudad, f.vehiculo)
        f.valor = v ? String(v) : ''
      }
      return f
    })
  }

  async function guardar() {
    setErrForm('')
    const valor = Math.round(Number(form.valor) || 0)
    if (!form.destino.trim()) return setErrForm('Escribe hacia dónde va el traslado.')
    if (!form.motivo.trim())  return setErrForm('Escribe el motivo del traslado.')
    if (valor < 0)            return setErrForm('El valor no puede ser negativo.')
    if (form.pagado && valor <= 0) return setErrForm('Un traslado sin costo no se marca como pagado.')
    if (valor === 0 && !await confirm('El traslado quedará SIN COSTO para la familia. ¿Seguro?', { title: 'Traslado sin costo', confirmLabel: 'Sí, sin costo' })) return
    setGuardando(true)
    try {
      // 1. Comprobantes primero: si uno falla, no se registra nada.
      const comps = []
      try {
        if (form.pagado) for (const f of form.comprobantes) comps.push(await subirComprobantePago(servicioId, f))
      } catch (e) {
        for (const c of comps) await db.storage.from(c.bucket).remove([c.storage_path])
        throw e
      }

      // 2. El traslado + el valor del servicio + la novedad, en una sola transacción.
      const res = await registrarTraslado({
        servicioId, tipo: form.tipo, origen: form.origen.trim(), destino: form.destino.trim(),
        ciudad: form.ciudad, vehiculo: form.vehiculo || null, motivo: form.motivo.trim(), valor,
        tecnicoId: form.tecnicoId || null, fechaProgramada: localAIso(form.fecha),
        pagado: form.pagado, metodo: form.metodo,
      })

      // 3. Comprobantes al servicio (no crítico: el pago ya quedó).
      let aviso = ''
      if (comps.length) {
        const { error } = await db.from('recibo_comprobantes').insert(comps.map(c => ({
          servicio_id: servicioId, bucket: c.bucket, storage_path: c.storage_path,
          mime_type: c.mime_type, estado: 'APROBADO', uploaded_by: personalId || null,
        })))
        if (error) aviso = 'El traslado quedó registrado, pero el comprobante no se pudo guardar: ' + error.message + '. Vuelve a adjuntarlo desde la ficha.'
      }

      // 4. Aviso al técnico asignado (no bloquea).
      if (form.tecnicoId) {
        try {
          await crearNotificacion({
            para_personal_id: form.tecnicoId, de_personal_id: personalId, tipo: 'TRASLADO_ASIGNADO',
            titulo: `Traslado — ${servicio.mascota || 'servicio'}`,
            mensaje: `${TIPOS_TRASLADO[form.tipo].label}: ${form.origen ? `${form.origen} → ` : ''}${form.destino}` +
                     (form.fecha ? ` · ${fmtDateTime(localAIso(form.fecha))}` : '') + `. Motivo: ${form.motivo.trim()}`,
            servicio_id: servicioId, datos: { traslado_id: res?.traslado_id },
          })
        } catch { /* el aviso no debe frenar el registro */ }
      }

      setForm(FORM_VACIO); setAbierto(false)
      await cargar()
      onCambio?.({ valor_total: res?.valor_total, valor_pagado: res?.valor_pagado })
      if (aviso) await showAlert(aviso, { title: 'Comprobante no guardado', variant: 'warning' })
    } catch (e) {
      setErrForm(mensajeTraslado(e))
    } finally {
      setGuardando(false)
    }
  }

  async function confirmarRealizado() {
    if (!realizando || ocupado) return
    setOcupado(true)
    try {
      const t = lista.find(x => x.id === realizando.id)
      const res = await marcarTrasladoRealizado({
        trasladoId: realizando.id, tecnicoId: realizando.tecnicoId || null, realizadoEn: localAIso(realizando.fecha),
      })
      const sinTecnico = !realizando.tecnicoId && !t?.tecnico_id
      setRealizando(null)
      await cargar()
      onCambio?.({})
      if (t?.tipo === 'DEVOLUCION' && !res?.cuarto_frio_movido)
        await showAlert('El traslado quedó realizado. La mascota no figuraba dentro del cuarto frío, así que allá no se movió nada: revísalo en «Cuarto frío» si hace falta.', { title: 'Cuarto frío sin cambios', variant: 'warning' })
      if (t?.tipo === 'REINGRESO')
        await showAlert(res?.cuarto_frio_movido
          ? 'La mascota volvió a figurar en el cuarto frío. Revisa en «Cuarto frío» en qué nevera quedó.'
          : 'El traslado quedó realizado, pero no había una salida por devolución que reabrir en el cuarto frío. Regístrala a mano en «Cuarto frío».',
          { title: 'Reingreso al cuarto frío', variant: res?.cuarto_frio_movido ? 'success' : 'warning' })
      if (sinTecnico)
        await showAlert('Quedó sin técnico: este traslado no aparecerá en ningún cuadre.', { title: 'Sin técnico', variant: 'warning' })
    } catch (e) {
      await showAlert(mensajeTraslado(e), { title: 'No se pudo marcar', variant: 'danger' })
    } finally {
      setOcupado(false)
    }
  }

  async function confirmarAnular() {
    if (!anulando || ocupado) return
    if (!anulando.motivo.trim()) return showAlert('Escribe por qué se anula el traslado.', { title: 'Motivo requerido', variant: 'warning' })
    setOcupado(true)
    try {
      const res = await anularTraslado({ trasladoId: anulando.id, motivo: anulando.motivo.trim() })
      setAnulando(null)
      await cargar()
      onCambio?.({ valor_total: res?.valor_total })
      if (Number(res?.abonado) > 0)
        await showAlert(`Ese traslado ya tenía ${fmt(res.abonado)} pagados.` +
          (Number(res?.saldo_a_favor) > 0 ? ` La familia queda con ${fmt(res.saldo_a_favor)} a favor: devuélveselos o aplícalos a otro concepto.` : ''),
          { title: 'Traslado con pago', variant: 'warning' })
    } catch (e) {
      await showAlert(mensajeTraslado(e), { title: 'No se pudo anular', variant: 'danger' })
    } finally {
      setOcupado(false)
    }
  }

  if (!servicioId) return null
  const hay = (lista || []).length > 0
  // Sin traslados y sin permiso para registrar, la sección no aporta nada.
  if (lista && !hay && (!puedeEditar || cancelado) && !errorCarga) return null

  return (
    <div className="rounded-xl p-3 space-y-2" style={{ background: '#F0F9FF', border: '1.5px solid #BAE6FD' }}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5" style={{ color: '#075985' }}>
          <Truck size={11} /> Traslados adicionales
        </div>
        {puedeEditar && !cancelado && !abierto && (
          <button onClick={() => { setForm(FORM_VACIO); setErrForm(''); setAbierto(true) }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white hover:opacity-90"
            style={{ background: '#0369A1' }}>
            <Plus size={12} /> Registrar traslado
          </button>
        )}
      </div>

      {errorCarga && <p className="text-[11px] text-red-600">{errorCarga}</p>}
      {lista === null && <p className="text-[11px] text-gray-400 flex items-center gap-1"><Loader2 size={11} className="animate-spin" /> Cargando…</p>}
      {lista && !hay && !abierto && !errorCarga && (
        <p className="text-[11px] text-gray-500">
          Sin traslados. Úsalo cuando la familia pida devolver la mascota, volverla a traer o llevarla a otro lugar: se cobra dentro de este servicio.
        </p>
      )}

      {(lista || []).map(t => {
        const tipo = TIPOS_TRASLADO[t.tipo] || TIPOS_TRASLADO.OTRO
        const est  = ESTADOS_TRASLADO[t.estado] || ESTADOS_TRASLADO.PROGRAMADO
        const valor = Number(t.valor) || 0
        const falta = Math.max(0, valor - (t.abonado || 0))
        const tec  = t.tecnico ? `${t.tecnico.nombre || ''} ${t.tecnico.apellido || ''}`.trim() : null
        return (
          <div key={t.id} className="rounded-lg bg-white px-3 py-2 space-y-1"
            style={{ border: '1px solid #E0F2FE', opacity: t.estado === 'ANULADO' ? 0.6 : 1 }}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] font-bold text-gray-800">{tipo.icono} {tipo.label}</span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ background: est.bg, color: est.color }}>{est.label}</span>
              {t.estado === 'PROGRAMADO' && t.recogido_en && (
                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800"
                  title={`El técnico la recogió ${fmtDateTime(t.recogido_en)} y va hacia el destino`}>🚐 En camino</span>
              )}
              {t.estado !== 'ANULADO' && (valor <= 0
                ? <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">Sin costo</span>
                : falta <= 0
                  ? <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-green-100 text-green-700">Pagado</span>
                  : <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800"
                      title="Si lo pagaron sin indicar concepto, regístralo en Finanzas › Registrar pago eligiendo este traslado.">
                      Por cobrar {fmt(falta)}
                    </span>)}
              <span className="ml-auto text-[13px] font-extrabold tabular-nums text-gray-900">{fmt(valor)}</span>
            </div>
            <p className="text-[11px] text-gray-700">
              {t.origen ? <>{t.origen} → </> : null}<strong>{t.destino}</strong>
              {t.ciudad && t.ciudad !== 'Bogotá' && <> · {t.ciudad}</>}
              {t.vehiculo && <> · {t.vehiculo === 'MOTO' ? 'Moto' : 'Camioneta'}</>}
            </p>
            <p className="text-[11px] text-gray-500"><strong>Motivo:</strong> {t.motivo}</p>
            <p className="text-[10px] text-gray-400">
              {tec ? `Técnico: ${tec}` : 'Sin técnico asignado'}
              {t.estado === 'REALIZADO' && t.realizado_en && ` · realizado ${fmtDateTime(t.realizado_en)}`}
              {t.estado === 'PROGRAMADO' && t.fecha_programada && ` · programado ${fmtDateTime(t.fecha_programada)}`}
              {t.recogido_en && ` · recogida ${fmtDateTime(t.recogido_en)}`}
              {t.registrador && ` · registró ${t.registrador.nombre || ''}`}
            </p>
            {t.estado === 'ANULADO' && <p className="text-[10px] text-gray-500">Anulado: {t.anulado_motivo}</p>}

            {/* Acciones */}
            {puedeEditar && t.estado !== 'ANULADO' && realizando?.id !== t.id && anulando?.id !== t.id && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {t.estado === 'PROGRAMADO' && (
                  <button onClick={() => { setAnulando(null); setRealizando({ id: t.id, tecnicoId: t.tecnico_id || '', fecha: ahoraLocal() }) }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold text-green-700 bg-green-50 hover:bg-green-100">
                    <Check size={11} /> Marcar realizado
                  </button>
                )}
                {!cancelado && !t.recogido_en && (
                  <button onClick={() => { setRealizando(null); setAnulando({ id: t.id, motivo: '' }) }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold text-red-600 hover:bg-red-50">
                    <X size={11} /> Anular
                  </button>
                )}
              </div>
            )}

            {realizando?.id === t.id && (
              <div className="rounded-lg p-2 space-y-1.5" style={{ background: '#F0FDF4', border: '1px solid #BBF7D0' }}>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={LBL}>Lo hizo</label>
                    <select className={INP} value={realizando.tecnicoId} onChange={e => setRealizando(p => ({ ...p, tecnicoId: e.target.value }))}>
                      <option value="">— Nadie del equipo —</option>
                      {tecnicos.map(x => <option key={x.id} value={x.id}>{nombreTec(x.id)}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className={LBL}>Cuándo</label>
                    <input type="datetime-local" className={INP} value={realizando.fecha} max={ahoraLocal()}
                      onChange={e => setRealizando(p => ({ ...p, fecha: e.target.value }))} />
                  </div>
                </div>
                <p className="text-[10px] text-green-800">
                  {t.tipo === 'DEVOLUCION' && !t.recogido_en && 'La mascota saldrá del cuarto frío. '}
                  {t.tipo === 'REINGRESO' && 'La mascota volverá a figurar en el cuarto frío. '}
                  El técnico lo verá en su cuadre; lo que se le reconoce se escribe allá a mano.
                </p>
                <div className="flex gap-1.5 justify-end">
                  <button onClick={() => setRealizando(null)} disabled={ocupado} className="px-2.5 py-1 rounded-md text-[11px] font-bold text-gray-600 hover:bg-white">Cancelar</button>
                  <button onClick={confirmarRealizado} disabled={ocupado}
                    className="px-2.5 py-1 rounded-md text-[11px] font-bold text-white disabled:opacity-50" style={{ background: '#16A34A' }}>
                    {ocupado ? 'Guardando…' : 'Confirmar'}
                  </button>
                </div>
              </div>
            )}

            {anulando?.id === t.id && (
              <div className="rounded-lg p-2 space-y-1.5" style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}>
                <label className={LBL}>Motivo de la anulación</label>
                <input className={INP} value={anulando.motivo} autoFocus placeholder="Ej: la familia ya no quiere que se la llevemos"
                  onChange={e => setAnulando(p => ({ ...p, motivo: e.target.value }))} />
                <p className="text-[10px] text-red-700">Se descuenta {fmt(valor)} del valor del servicio.</p>
                <div className="flex gap-1.5 justify-end">
                  <button onClick={() => setAnulando(null)} disabled={ocupado} className="px-2.5 py-1 rounded-md text-[11px] font-bold text-gray-600 hover:bg-white">Volver</button>
                  <button onClick={confirmarAnular} disabled={ocupado}
                    className="px-2.5 py-1 rounded-md text-[11px] font-bold text-white disabled:opacity-50" style={{ background: '#DC2626' }}>
                    {ocupado ? 'Anulando…' : 'Anular traslado'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )
      })}

      {/* ── Formulario de registro ── */}
      {abierto && (
        <div className="rounded-lg bg-white p-3 space-y-2" style={{ border: '1.5px solid #7DD3FC' }}>
          <div className="grid grid-cols-2 gap-2">
            <div className="col-span-2">
              <label className={LBL}>Tipo de traslado</label>
              <select className={INP} value={form.tipo} onChange={e => set('tipo', e.target.value)}>
                {Object.entries(TIPOS_TRASLADO).map(([k, v]) => <option key={k} value={k}>{v.icono} {v.label}</option>)}
              </select>
            </div>
            <div>
              <label className={LBL}>Desde</label>
              <input className={INP} value={form.origen} onChange={e => set('origen', e.target.value)} placeholder="Ej: Cuarto frío" />
            </div>
            <div>
              <label className={LBL}>Hacia <span className="text-red-500">*</span></label>
              <input className={INP} value={form.destino} onChange={e => set('destino', e.target.value)} placeholder="Dirección o lugar" />
            </div>
            <div>
              <label className={LBL}>Ciudad (tarifa)</label>
              <select className={INP} value={form.ciudad} onChange={e => set('ciudad', e.target.value)}>
                {ciudades.map(c => <option key={c} value={c}>{c === 'Bogotá' ? 'Bogotá (sin tarifa)' : c}</option>)}
              </select>
            </div>
            <div>
              <label className={LBL}>Vehículo</label>
              <div className="flex gap-1">
                {['MOTO', 'CAMIONETA'].map(v => (
                  <button key={v} type="button" onClick={() => set('vehiculo', form.vehiculo === v ? '' : v)}
                    className={`flex-1 px-2 py-1.5 rounded-lg border text-[11px] font-bold ${form.vehiculo === v ? 'text-white' : 'text-gray-600 bg-white'}`}
                    style={form.vehiculo === v ? { background: '#0369A1', borderColor: '#0369A1' } : { borderColor: '#E5E7EB' }}>
                    {v === 'MOTO' ? 'Moto' : 'Camioneta'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className={LBL}>Valor que se cobra <span className="text-red-500">*</span></label>
              <div className="relative">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-[12px]">$</span>
                <input type="number" min={0} className={`${INP} pl-6`} value={form.valor}
                  onChange={e => set('valor', e.target.value)} placeholder="0" />
              </div>
              <p className="text-[10px] text-gray-400 mt-0.5">
                {form.ciudad !== 'Bogotá' && form.vehiculo && !form.valorTocado ? 'Tarifa de la ciudad; puedes cambiarla.' : 'Escríbelo a mano.'}
              </p>
            </div>
            <div>
              <label className={LBL}>Técnico (opcional)</label>
              <select className={INP} value={form.tecnicoId} onChange={e => set('tecnicoId', e.target.value)}>
                <option value="">— Sin asignar —</option>
                {tecnicos.map(x => <option key={x.id} value={x.id}>{nombreTec(x.id)}</option>)}
              </select>
            </div>
            <div className="col-span-2">
              <label className={LBL}>Fecha y hora programada (opcional)</label>
              <input type="datetime-local" className={INP} value={form.fecha} onChange={e => set('fecha', e.target.value)} />
            </div>
            <div className="col-span-2">
              <label className={LBL}>Motivo <span className="text-red-500">*</span></label>
              <textarea rows={2} className={`${INP} resize-none`} value={form.motivo} onChange={e => set('motivo', e.target.value)}
                placeholder="Ej: la familia quiere despedirse en casa y la regresa el lunes" />
            </div>
          </div>

          <label className="flex items-center gap-2 text-[12px] font-semibold text-gray-700 cursor-pointer">
            <input type="checkbox" checked={form.pagado} onChange={e => set('pagado', e.target.checked)} className="w-4 h-4 accent-[#0369A1]" />
            Ya lo pagaron
          </label>
          {form.pagado && (
            <div className="flex flex-wrap gap-2 items-center">
              <select className={`${INP} w-40`} value={form.metodo} onChange={e => set('metodo', e.target.value)}>
                {METODOS.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <label className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-dashed cursor-pointer text-[11px] font-semibold text-sky-700 hover:bg-sky-50"
                style={{ borderColor: '#7DD3FC' }}>
                <Paperclip size={12} /> {form.comprobantes.length ? `${form.comprobantes.length} comprobante(s)` : 'Comprobante'}
                <input type="file" accept="image/*,application/pdf" multiple className="hidden"
                  onChange={e => { const fs = [...(e.target.files || [])]; e.target.value = ''; set('comprobantes', [...form.comprobantes, ...fs]) }} />
              </label>
            </div>
          )}

          <p className="text-[10px] text-sky-800 leading-snug">
            El valor se suma a lo que debe el servicio. Si asignas un técnico, le sale en su app (pestaña Recogidas): marca cuando la recoge y cuando la entrega.
            Al quedar realizado le sale en su cuadre: lo que se le reconoce se escribe allá.
          </p>
          {errForm && <p className="text-[11px] font-semibold text-red-600">{errForm}</p>}
          <div className="flex gap-2 justify-end">
            <button onClick={() => setAbierto(false)} disabled={guardando}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-gray-600 border border-gray-200 hover:bg-gray-50">Cancelar</button>
            <button onClick={guardar} disabled={guardando}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white disabled:opacity-50 hover:opacity-90" style={{ background: '#0369A1' }}>
              {guardando ? 'Guardando…' : 'Registrar traslado'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
