import { useState } from 'react'
import { db } from '@/lib/supabase'
import { useConfirm } from '@/contexts/ConfirmContext'
import { fmt, parsearErrorDB } from '@/lib/utils'
import { calcularEstadoPago, trazaValor } from '@/lib/servicios'
import { leerNotaTransporte, notasConTransporte, tarifaDeCiudad, montoTarifa, calcularCorreccion } from '@/lib/transporte'

const COLS = 'valor_total, valor_pagado, valor_transporte, ciudad_recogida, notas, estado'

/** Se lee al abrir y otra vez justo antes de guardar. Lanza si algo falla. */
async function leerServicio(servicioId) {
  const [sv, cuadres, recibos] = await Promise.all([
    db.from('servicios').select(COLS).eq('id', servicioId).single(),
    db.from('cuadre_items').select('id, cuadres_tecnico!inner(estado)').eq('servicio_id', servicioId),
    db.from('recibos_tecnico').select('id').eq('servicio_id', servicioId).limit(1),
  ])
  const error = sv.error || cuadres.error || recibos.error
  if (error) throw error
  const estados = (cuadres.data || []).map(c => c.cuadres_tecnico?.estado)
  return {
    ...sv.data,
    cerrado:     estados.includes('CERRADO'),
    borrador:    estados.includes('BORRADOR'),
    tieneRecibo: (recibos.data || []).length > 0,
  }
}

function motivoBloqueo(sv) {
  if (sv.estado === 'CANCELADO') return 'El servicio está cancelado.'
  if (sv.cerrado) return 'Este servicio ya está en un cuadre CERRADO con el técnico: el transporte quedó firmado y no se puede cambiar.'
  if (sv.valor_transporte == null) return 'Este servicio antiguo no tiene guardado cuánto se cobró de transporte, así que no se puede calcular la diferencia sin riesgo de cobrarlo dos veces.'
  return null
}

/**
 * Corrige la tarifa o el vehículo del transporte de un servicio ya creado.
 * `valor_transporte` va dentro del total del cliente y es también lo que el
 * cuadre le reconoce al técnico, por eso se actualizan juntos.
 */
export default function CorregirTransporte({ servicioId, transporteActual, tarifas, actorId, onGuardado }) {
  const { alert: showAlert, confirm } = useConfirm()
  const [sv, setSv]               = useState(null)   // null = formulario cerrado
  const [ciudad, setCiudad]       = useState('')     // '' = Bogotá, sin recargo
  const [vehiculo, setVehiculo]   = useState('')     // MOTO | CAMIONETA | NO_COBRAR
  const [motivo, setMotivo]       = useState('')
  const [ocupado, setOcupado]     = useState(false)

  const tarifa   = tarifas.find(t => t.ciudad === ciudad) || null
  const cobra    = !!tarifa && ['MOTO', 'CAMIONETA'].includes(vehiculo)
  const nuevo    = cobra ? montoTarifa(tarifa, vehiculo) : 0
  const elegido  = !tarifa || !!vehiculo
  const linea    = cobra ? `Recargo transporte ${vehiculo.toLowerCase()} ${tarifa.ciudad}: ${fmt(nuevo)}` : ''
  const cuenta   = sv ? calcularCorreccion(sv, nuevo) : null
  const cambia   = !!sv && elegido && (nuevo !== cuenta.antes || (cobra && notasConTransporte(sv.notas, linea) !== sv.notas))

  async function abrir() {
    setOcupado(true)
    try {
      const actual = await leerServicio(servicioId)
      const bloqueo = motivoBloqueo(actual)
      if (bloqueo) { await showAlert(bloqueo, { title: 'No se puede corregir el transporte', variant: 'warning' }); return }
      const nota = leerNotaTransporte(actual.notas)
      const t = tarifaDeCiudad(tarifas, nota?.ciudad) || tarifaDeCiudad(tarifas, actual.ciudad_recogida)
      setCiudad(t?.ciudad || '')
      setVehiculo(nota?.vehiculo || '')
      setMotivo('')
      setSv(actual)
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'No se pudo abrir la corrección' })
    } finally { setOcupado(false) }
  }

  async function guardar() {
    if (ocupado || !cambia || !motivo.trim()) return
    setOcupado(true)
    try {
      // Se relee: pudo entrar un pago, un recibo o cerrarse el cuadre mientras tanto.
      const hoy = await leerServicio(servicioId)
      const bloqueo = motivoBloqueo(hoy)
      if (bloqueo) { await showAlert(bloqueo, { title: 'No se puede corregir el transporte', variant: 'warning' }); return }
      const c = calcularCorreccion(hoy, nuevo)
      if (c.totalDespues < 0) {
        await showAlert('El total quedaría negativo. Revisa los valores del servicio.', { title: 'No se puede corregir', variant: 'warning' })
        return
      }
      const avisos = [
        c.saldo > 0 && `Queda por cobrar: ${fmt(c.saldo)}.`,
        c.saldo < 0 && `El cliente pagó ${fmt(-c.saldo)} de más.`,
        hoy.tieneRecibo && 'Ya hay un recibo emitido: conserva el valor original.',
        hoy.borrador && 'Está en un cuadre en borrador: hay que volver a generarlo para que tome este valor.',
      ].filter(Boolean)
      const ok = await confirm(
        `Transporte: ${fmt(c.antes)} → ${fmt(nuevo)}\nTotal del servicio: ${fmt(c.totalAntes)} → ${fmt(c.totalDespues)}` +
        (avisos.length ? `\n\n${avisos.join('\n')}` : ''),
        { title: 'Corregir transporte', confirmLabel: 'Sí, corregir', variant: 'warning' })
      if (!ok) return

      const updates = {
        valor_transporte: nuevo,
        valor_total:      c.totalDespues,
        estado_pago:      calcularEstadoPago(c.totalDespues, hoy.valor_pagado),
        notas:            notasConTransporte(hoy.notas, linea),
      }
      // Solo escribe si nadie movió la plata desde la lectura de arriba.
      let q = db.from('servicios').update(updates).eq('id', servicioId)
        .eq('valor_total', hoy.valor_total).eq('valor_transporte', hoy.valor_transporte)
      q = hoy.valor_pagado == null ? q.is('valor_pagado', null) : q.eq('valor_pagado', hoy.valor_pagado)
      const { data: filas, error } = await q.select('id')
      if (error) throw error
      if (!filas?.length) {
        setSv(null)
        await showAlert('El valor o el pago del servicio cambió mientras corregías. No se guardó nada: vuelve a abrir la corrección.', { title: 'El servicio cambió', variant: 'warning' })
        return
      }

      const { data: nov, error: eNov } = await db.from('novedades_servicio').insert({
        servicio_id:    servicioId,
        tipo_novedad:   'NOTA',
        descripcion:    `Transporte corregido: ${fmt(c.antes)} → ${fmt(nuevo)}` +
          (cobra ? ` (${vehiculo.toLowerCase()}, ${tarifa.ciudad})` : ' (sin cobro)') +
          `. Motivo: ${motivo.trim()}` +
          (c.saldo > 0 ? ` · Queda un saldo pendiente de ${fmt(c.saldo)}` : '') +
          (c.saldo < 0 ? ` · El cliente pagó ${fmt(-c.saldo)} de más` : ''),
        registrado_por: actorId || null,
        ...trazaValor(c.totalAntes, c.totalDespues, 'CORRECCION'),
      }).select('id, tipo_novedad, descripcion, valor_ajuste, created_at, personal:registrado_por(nombre, apellido)')

      setSv(null)
      onGuardado({ ...updates, saldo_pendiente: c.saldo }, linea, nov?.[0] || null)
      if (eNov) await showAlert('El transporte quedó corregido, pero no se pudo dejar la anotación en el historial.', { title: 'Corregido sin anotación', variant: 'warning' })
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'No se pudo corregir el transporte' })
    } finally { setOcupado(false) }
  }

  return (
    <div className="rounded-xl p-3 space-y-2 border-[1.5px] border-amber-200 bg-amber-50">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">🚚 Transporte de la recogida</div>
          <div className="text-[11px] text-gray-600 mt-0.5">
            {transporteActual == null ? 'Sin dato guardado'
              : Number(transporteActual) > 0 ? <><b className="text-gray-900">{fmt(transporteActual)}</b> (ya sumado al total)</>
              : 'No se cobra transporte'}
          </div>
        </div>
        {!sv && (
          <button type="button" onClick={abrir} disabled={ocupado}
            className="flex-shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50">
            {ocupado ? 'Abriendo…' : 'Corregir transporte'}
          </button>
        )}
      </div>

      {sv && (
        <div className="space-y-2">
          <label className="block text-[10px] font-bold text-amber-800">
            Tarifa
            <select value={ciudad} onChange={e => { setCiudad(e.target.value); setVehiculo('') }}
              className="mt-1 w-full px-2 py-2 rounded-lg border border-amber-300 bg-white text-[12px] font-normal text-gray-800 outline-none focus:border-amber-500">
              <option value="">Bogotá — sin recargo</option>
              {tarifas.map(t => <option key={t.ciudad} value={t.ciudad}>{t.ciudad}</option>)}
            </select>
          </label>

          {tarifa && (
            <div className="flex flex-wrap gap-2">
              {[['MOTO', '🏍 Moto'], ['CAMIONETA', '🚙 Camioneta'], ['NO_COBRAR', 'No cobrar']].map(([v, txt]) => {
                const monto = montoTarifa(tarifa, v)
                return (
                  <button key={v} type="button" aria-pressed={vehiculo === v}
                    disabled={v !== 'NO_COBRAR' && monto <= 0}
                    onClick={() => setVehiculo(v)}
                    className={`flex-1 px-2 py-2 text-[12px] font-semibold rounded-lg border-2 whitespace-nowrap disabled:opacity-40 ${
                      vehiculo === v ? 'border-amber-500 bg-amber-100 text-amber-900' : 'border-amber-200 bg-white text-gray-600 hover:border-amber-300'
                    }`}>
                    {txt}{v !== 'NO_COBRAR' && <span className="ml-1 text-[10px]">{fmt(monto)}</span>}
                  </button>
                )
              })}
            </div>
          )}

          <label className="block text-[10px] font-bold text-amber-800">
            Motivo (obligatorio)
            <input value={motivo} onChange={e => setMotivo(e.target.value)} maxLength={200}
              placeholder="Ej.: se recogió en camioneta, no en moto"
              className="mt-1 w-full px-2 py-2 rounded-lg border border-amber-300 bg-white text-[12px] font-normal text-gray-800 outline-none focus:border-amber-500" />
          </label>

          {elegido && (
            <div className="text-[11px] text-gray-700">
              Transporte: {fmt(cuenta.antes)} → <b>{fmt(nuevo)}</b> · Total: {fmt(cuenta.totalAntes)} → <b>{fmt(cuenta.totalDespues)}</b>
            </div>
          )}
          {sv.tieneRecibo && <p className="text-[10px] text-amber-800">⚠️ Ya hay un recibo emitido: conserva el valor original.</p>}
          {sv.borrador && <p className="text-[10px] text-amber-800">⚠️ Está en un cuadre en borrador: hay que volver a generarlo después de corregir.</p>}

          <div className="flex items-center gap-2">
            <button type="button" onClick={guardar} disabled={ocupado || !cambia || !motivo.trim()}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50">
              {ocupado ? 'Guardando…' : 'Guardar'}
            </button>
            <button type="button" onClick={() => setSv(null)} disabled={ocupado}
              className="px-2 py-1.5 rounded-lg text-[11px] font-semibold text-gray-600 hover:bg-amber-100">
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
