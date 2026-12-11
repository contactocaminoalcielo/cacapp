// src/components/servicio/TrasladosTablero.jsx — franja «Traslados en curso» del
// tablero de coordinación (migr. 248).
//
// David, 11-dic-2026: «que salga en el tablero los transportes para poder
// enviarle al técnico la notificación y tener el seguimiento visualmente».
// Hasta hoy el traslado solo vivía dentro de la ficha del servicio, y el de una
// mascota devuelta (servicio cancelado) no se veía en ninguna columna.
//
// Cada tarjeta dice en qué va (Asignado → Avisado → Recogida → Entregada) y
// ofrece el siguiente paso de coordinación: asignar técnico o avisarle por
// WhatsApp. Los dos pasos del técnico los marca él en su app.
import { useState } from 'react'
import { Truck, ChevronDown, Send, User, Clock, Check, AlertTriangle, Loader2 } from 'lucide-react'
import { fmt, waLink } from '@/lib/utils'
import { useConfirm } from '@/contexts/ConfirmContext'
import {
  TIPOS_TRASLADO, PASOS_TRASLADO, etapaTraslado, mensajeAvisoTraslado,
  asignarTecnicoTraslado, marcarTrasladoAvisado, mensajeTraslado,
} from '@/lib/traslados'

const fmtCuando = ts => {
  if (!ts) return null
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}
const fmtHora = ts => {
  const d = ts ? new Date(ts) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' }) : ''
}
const nombreDe = p => (p ? `${p.nombre || ''} ${p.apellido || ''}`.trim() : '')

function Pasos({ hechos }) {
  return (
    <div className="flex items-start" aria-label={`Paso ${hechos} de ${PASOS_TRASLADO.length}`}>
      {PASOS_TRASLADO.map((p, i) => {
        const hecho = i < hechos
        return (
          <div key={p} className="flex-1 min-w-0">
            <div className="flex items-center">
              <span className="w-3.5 h-3.5 rounded-full flex items-center justify-center flex-shrink-0"
                style={hecho ? { background: '#0369A1' } : { background: '#fff', border: '1.5px solid #CBD5E1' }}>
                {hecho && <Check size={9} color="#fff" strokeWidth={3} />}
              </span>
              {i < PASOS_TRASLADO.length - 1 && (
                <span className="h-0.5 flex-1" style={{ background: i < hechos - 1 ? '#0369A1' : '#E2E8F0' }} />
              )}
            </div>
            <div className={`text-[9px] mt-0.5 truncate ${hecho ? 'font-bold text-sky-900' : 'font-medium text-gray-400'}`}>{p}</div>
          </div>
        )
      })}
    </div>
  )
}

function Tarjeta({ t, tecnicos, puedeEditar, ahora, onAbrir, onCambio }) {
  const { alert: showAlert } = useConfirm()
  const [ocupado, setOcupado]     = useState(false)
  const [cambiando, setCambiando] = useState(false)

  const tipo    = TIPOS_TRASLADO[t.tipo] || TIPOS_TRASLADO.OTRO
  const etapa   = etapaTraslado(t, ahora)
  const mascota = t.servicios?.mascotas
  const cliente = mascota?.clientes
  const tec     = tecnicos.find(x => x.id === t.tecnico_id)
  const tecNombre = nombreDe(tec) || nombreDe(t.tecnico)
  const valor   = Number(t.valor) || 0
  const falta   = Math.max(0, valor - (t.abonado || 0))
  const enManosDeCoordinacion = etapa.paso < 3     // aún no la recoge: se puede asignar y avisar
  const cancelado = t.servicios?.estado === 'CANCELADO'

  async function asignar(tecnicoId) {
    if (ocupado) return
    setOcupado(true)
    try {
      await asignarTecnicoTraslado({ trasladoId: t.id, tecnicoId })
      setCambiando(false)
      await onCambio?.()
    } catch (e) {
      await showAlert(mensajeTraslado(e), { title: 'No se pudo asignar', variant: 'danger' })
    } finally {
      setOcupado(false)
    }
  }

  async function notificar(e) {
    e.stopPropagation()
    if (ocupado) return
    if (!tec?.whatsapp) {
      await showAlert(`${tecNombre || 'El técnico asignado'} no tiene número de WhatsApp registrado.`, { title: 'Sin WhatsApp' })
      return
    }
    const mensaje = mensajeAvisoTraslado({
      t,
      mascota:  mascota?.nombre,
      especie:  mascota?.especies?.nombre,
      pesoKg:   mascota?.peso_kg,
      cliente:  nombreDe(cliente),
      contacto: cliente?.whatsapp || cliente?.telefono || cliente?.telefono2 || '',
      programado: fmtCuando(t.fecha_programada),
      fecha: new Date().toLocaleDateString('es-CO', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }),
    })
    // Primero la ventana (dentro del clic, o el navegador la bloquea); después el sello.
    window.open(waLink(tec.whatsapp, mensaje), '_blank')
    setOcupado(true)
    try {
      await marcarTrasladoAvisado({ trasladoId: t.id })
      await onCambio?.()
    } catch (err) {
      // El WhatsApp ya se abrió. Si no se pudo sellar queda «sin avisar», que es
      // el lado seguro: el pendiente sigue a la vista y se puede repetir.
      console.warn('[traslados] no se pudo sellar el aviso:', mensajeTraslado(err))
    } finally {
      setOcupado(false)
    }
  }

  const borde = etapa.atrasado ? '#F87171' : etapa.clave === 'ENTREGADO' ? '#BBF7D0' : '#BAE6FD'
  return (
    <div role="button" tabIndex={0}
      onClick={() => onAbrir?.(t.servicio_id)}
      onKeyDown={e => { if (e.key === 'Enter') onAbrir?.(t.servicio_id) }}
      title="Abrir la ficha del servicio"
      className="w-[272px] flex-shrink-0 rounded-xl p-3 space-y-2 cursor-pointer hover:shadow-md transition-shadow text-left"
      style={{ background: etapa.atrasado ? '#FEF2F2' : '#fff', border: `1.5px solid ${borde}`, opacity: etapa.clave === 'ENTREGADO' ? 0.75 : 1 }}>
      <div className="flex items-start gap-2">
        <span className="text-lg leading-none flex-shrink-0">{tipo.icono}</span>
        <div className="flex-1 min-w-0">
          <div className="text-[13px] font-bold text-gray-900 truncate leading-tight">{mascota?.nombre || 'Mascota'}</div>
          <div className="text-[10px] font-semibold text-sky-800 truncate">
            {tipo.corto}{cancelado ? ' · servicio cancelado' : ''}
          </div>
        </div>
        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md flex-shrink-0" style={{ background: etapa.bg, color: etapa.color }}>
          {etapa.label}
        </span>
      </div>

      <p className="text-[11px] text-gray-700 leading-snug line-clamp-2" title={`${t.origen ? `${t.origen} → ` : ''}${t.destino}`}>
        {t.origen ? <>{t.origen} → </> : null}<strong>{t.destino}</strong>
        {t.ciudad && t.ciudad !== 'Bogotá' && <> · {t.ciudad}</>}
      </p>

      <div className="flex flex-wrap gap-1">
        {tecNombre && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full max-w-full" style={{ background: '#E0E7FF', color: '#3730A3' }}>
            <User size={9} className="flex-shrink-0" /><span className="truncate">{tecNombre}</span>
          </span>
        )}
        {etapa.clave === 'ENTREGADO' ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-100 text-green-700">
            <Check size={9} /> {fmtHora(t.realizado_en)}
          </span>
        ) : t.fecha_programada && (
          <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${etapa.atrasado ? 'bg-red-100 text-red-700' : 'bg-cyan-50 text-cyan-700'}`}
            title={etapa.atrasado ? 'Ya pasó la hora programada y nadie la ha recogido' : 'Hora programada'}>
            {etapa.atrasado ? <AlertTriangle size={9} /> : <Clock size={9} />} {fmtCuando(t.fecha_programada)}
          </span>
        )}
        {etapa.clave === 'EN_CAMINO' && t.recogido_en && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
            🚐 Recogida {fmtHora(t.recogido_en)}
          </span>
        )}
        {valor > 0 && falta > 0 && (
          <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800"
            title="Lo que falta por pagar de este traslado. Se registra en Finanzas › Registrar pago.">
            Por cobrar {fmt(falta)}
          </span>
        )}
      </div>

      <Pasos hechos={etapa.paso} />

      {/* Siguiente paso de coordinación */}
      {puedeEditar && enManosDeCoordinacion && (
        <div className="space-y-1.5" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
          {(etapa.clave === 'SIN_TECNICO' || cambiando) ? (
            <select aria-label="Asignar técnico al traslado" disabled={ocupado} value={t.tecnico_id || ''}
              onChange={e => asignar(e.target.value || null)}
              className="w-full px-2 py-1.5 rounded-lg border text-[11px] font-semibold bg-white outline-none focus:ring-2 focus:ring-sky-200"
              style={{ borderColor: '#7DD3FC' }}>
              <option value="">— Asignar técnico —</option>
              {tecnicos.map(x => <option key={x.id} value={x.id}>{nombreDe(x)}</option>)}
            </select>
          ) : null}
          {cambiando && etapa.clave !== 'SIN_TECNICO' ? (
            <button onClick={() => setCambiando(false)} disabled={ocupado}
              className="w-full text-[10px] font-semibold text-gray-500 hover:text-sky-700">
              Dejar el técnico como está
            </button>
          ) : etapa.clave === 'SIN_TECNICO' ? null : (
            <>
              <button onClick={notificar} disabled={ocupado}
                className="flex items-center justify-center gap-1.5 w-full py-1.5 rounded-lg text-[11px] font-bold transition-opacity hover:opacity-90 disabled:opacity-60"
                style={etapa.clave === 'POR_AVISAR'
                  ? { background: '#1A5CD8', color: '#fff' }
                  : { background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>
                {ocupado ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                {etapa.clave === 'POR_AVISAR' || t.sin_registro_aviso ? 'Notificar técnico' : `Volver a avisar · avisado ${fmtHora(t.avisado_en)}`}
              </button>
              <button onClick={() => setCambiando(true)} disabled={ocupado}
                className="w-full text-[10px] font-semibold text-gray-500 hover:text-sky-700">
                Cambiar de técnico
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function TrasladosTablero({ traslados, tecnicos = [], puedeEditar, ahora, onAbrir, onCambio }) {
  const [abierto, setAbierto] = useState(true)
  if (!traslados?.length) return null

  // Lo vivo primero (ya viene por hora programada); lo entregado hoy, al final.
  const orden     = [...traslados].sort((a, b) => (a.estado === 'REALIZADO') - (b.estado === 'REALIZADO'))
  const etapas    = traslados.map(t => etapaTraslado(t, ahora))
  const enCurso   = etapas.filter(e => e.clave !== 'ENTREGADO').length
  const sinTec    = etapas.filter(e => e.clave === 'SIN_TECNICO').length
  const sinAvisar = etapas.filter(e => e.clave === 'POR_AVISAR').length
  const atrasados = etapas.filter(e => e.atrasado).length
  const entregados = traslados.length - enCurso

  return (
    <section className="rounded-xl flex-shrink-0" style={{ background: '#F0F9FF', border: '1.5px solid #BAE6FD' }}>
      <button onClick={() => setAbierto(a => !a)} aria-expanded={abierto}
        className="w-full flex flex-wrap items-center gap-2 px-3 py-2 text-left">
        <Truck size={14} style={{ color: '#075985' }} />
        <span className="text-[12px] font-extrabold uppercase tracking-wide" style={{ color: '#075985' }}>
          Traslados en curso
        </span>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: '#BAE6FD', color: '#075985' }}>{enCurso}</span>
        {sinTec > 0    && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: '#FFEDD5', color: '#9A3412' }}>{sinTec} sin técnico</span>}
        {sinAvisar > 0 && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full" style={{ background: '#FEF3C7', color: '#92400E' }}>{sinAvisar} sin avisar</span>}
        {atrasados > 0 && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700">{atrasados} atrasado{atrasados > 1 ? 's' : ''}</span>}
        {entregados > 0 && <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-100 text-green-700">{entregados} entregado{entregados > 1 ? 's' : ''} hoy</span>}
        <ChevronDown size={14} className="ml-auto transition-transform" style={{ color: '#075985', transform: abierto ? 'rotate(0deg)' : 'rotate(-90deg)' }} />
      </button>
      {abierto && (
        <div className="flex gap-2.5 overflow-x-auto px-3 pb-3">
          {orden.map(t => (
            <Tarjeta key={t.id} t={t} tecnicos={tecnicos} puedeEditar={puedeEditar} ahora={ahora} onAbrir={onAbrir} onCambio={onCambio} />
          ))}
        </div>
      )}
    </section>
  )
}
