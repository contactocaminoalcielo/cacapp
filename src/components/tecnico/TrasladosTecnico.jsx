// src/components/tecnico/TrasladosTecnico.jsx — los traslados adicionales que
// coordinación le asignó al técnico (migr. 246/247), en su pestaña Recogidas.
//
// David, 9-dic-2026: «que esa asignación le salga al técnico en su pendiente como
// si fuera un servicio, ya que él tiene que ir a recogerlo y luego marcará que ya
// llegó a entregarlo». Dos pasos: «Ya la recogí» (en una devolución, ahí sale del
// cuarto frío) y «Ya la entregué» (queda realizado y entra a su cuadre).
import { useState } from 'react'
import { MapPin, Phone, Clock, CheckCircle2, Truck, Loader2 } from 'lucide-react'
import { db } from '@/lib/supabase'
import { waLink } from '@/lib/utils'
import { crearNotificacion } from '@/lib/notificaciones'
import { marcarTrasladoRecogido, marcarTrasladoRealizado, mensajeTraslado, TIPOS_TRASLADO } from '@/lib/traslados'

const fmtFechaHora = ts => {
  if (!ts) return null
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
}

const esCuartoFrio = t => /cuarto\s*fr[ií]o/i.test(String(t || ''))

function mapsUrl(lugar, ciudad) {
  const q = [lugar, ciudad && ciudad !== 'Bogotá' ? ciudad : 'Bogotá', 'Colombia'].filter(Boolean).join(', ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

async function avisarCoordinacion({ tecnico, t, titulo, mensaje }) {
  try {
    const { data: coords } = await db.from('personal')
      .select('id').in('rol_principal_id', [1, 6]).eq('activo', true)   // COORDINADOR=1, ADMIN=6
    await Promise.all((coords || []).map(c => crearNotificacion({
      para_personal_id: c.id, de_personal_id: tecnico?.id, tipo: 'TRASLADO_AVANCE',
      titulo, mensaje, servicio_id: t.servicio_id, datos: { traslado_id: t.id },
    })))
  } catch { /* el aviso no frena el paso: la novedad ya quedó en el servicio */ }
}

function TarjetaTraslado({ t, tecnico, onCambio }) {
  const [confirmando, setConfirmando] = useState(false)
  const [guardando, setGuardando]     = useState(false)
  const [error, setError]             = useState('')

  const tipo    = TIPOS_TRASLADO[t.tipo] || TIPOS_TRASLADO.OTRO
  const mascota = t.servicios?.mascotas
  const cliente = mascota?.clientes
  const telefono = cliente?.whatsapp || cliente?.telefono || cliente?.telefono2 || null
  const recogido = !!t.recogido_en
  const cancelado = t.servicios?.estado === 'CANCELADO'
  // A dónde va AHORA: antes de recogerla, al origen; después, al destino.
  const tramo = recogido ? t.destino : t.origen
  const nombreMascota = mascota?.nombre || 'la mascota'

  async function avanzar() {
    setGuardando(true); setError('')
    try {
      if (!recogido) {
        await marcarTrasladoRecogido({ trasladoId: t.id })
        await avisarCoordinacion({
          tecnico, t,
          titulo:  `${tecnico?.nombre || 'El técnico'} recogió a ${nombreMascota}`,
          mensaje: `${tipo.label}: va hacia ${t.destino}.`,
        })
      } else {
        await marcarTrasladoRealizado({ trasladoId: t.id })
        await avisarCoordinacion({
          tecnico, t,
          titulo:  `Traslado entregado — ${nombreMascota}`,
          mensaje: `${tecnico?.nombre || 'El técnico'} entregó a ${nombreMascota} en ${t.destino}.`,
        })
      }
      setConfirmando(false)
      onCambio?.()
    } catch (e) {
      setError(mensajeTraslado(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl overflow-hidden" style={{ border: '2px solid #7DD3FC', boxShadow: '0 2px 8px rgba(3,105,161,0.08)' }}>
      <div className="px-4 py-2 flex items-center justify-between gap-2" style={{ background: '#E0F2FE' }}>
        <span className="text-[11px] font-extrabold uppercase tracking-wide" style={{ color: '#075985' }}>
          🚐 Traslado · {tipo.corto}
        </span>
        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full"
          style={recogido ? { background: '#DCFCE7', color: '#166534' } : { background: '#FEF3C7', color: '#92400E' }}>
          {recogido ? 'En camino al destino' : 'Por recoger'}
        </span>
      </div>

      <div className="px-4 py-3 space-y-2">
        <div>
          <p className="text-base font-bold text-gray-900 leading-tight">
            {nombreMascota}
            {mascota?.especies?.nombre && <span className="text-xs font-medium text-gray-500"> · {mascota.especies.nombre}</span>}
            {mascota?.peso_kg ? <span className="text-xs font-medium text-gray-500"> · {mascota.peso_kg} kg</span> : null}
          </p>
          {cliente && <p className="text-xs text-gray-500">Familia: {`${cliente.nombre || ''} ${cliente.apellido || ''}`.trim()}</p>}
        </div>

        {/* Ruta: desde → hacia, con el tramo actual resaltado */}
        <div className="rounded-xl p-2.5 space-y-1.5" style={{ background: '#F8FAFC', border: '1px solid #E2E8F0' }}>
          <div className={`flex items-start gap-2 text-sm ${recogido ? 'text-gray-400 line-through' : 'text-gray-800'}`}>
            <span className="text-[10px] font-bold uppercase text-gray-400 w-12 shrink-0 mt-0.5">Desde</span>
            <span className="font-semibold">{t.origen || '—'}</span>
          </div>
          <div className={`flex items-start gap-2 text-sm ${recogido ? 'text-gray-800' : 'text-gray-600'}`}>
            <span className="text-[10px] font-bold uppercase text-gray-400 w-12 shrink-0 mt-0.5">Hacia</span>
            <span className="font-semibold">{t.destino}{t.ciudad && t.ciudad !== 'Bogotá' ? ` · ${t.ciudad}` : ''}</span>
          </div>
        </div>

        {t.fecha_programada && (
          <p className="text-xs text-gray-600 flex items-center gap-1.5">
            <Clock size={13} className="text-gray-400" /> Programado: <strong>{fmtFechaHora(t.fecha_programada)}</strong>
          </p>
        )}
        <p className="text-xs text-gray-600"><strong>Motivo:</strong> {t.motivo}</p>
        {cancelado && (
          <p className="text-xs font-semibold rounded-lg px-2 py-1.5" style={{ background: '#FEF2F2', color: '#991B1B' }}>
            El servicio está cancelado: este viaje es la devolución a la familia. Hazlo igual.
          </p>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          {tramo && !esCuartoFrio(tramo) && (
            <a href={mapsUrl(tramo, t.ciudad)} target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold active:scale-95"
              style={{ background: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>
              <MapPin size={14} /> Cómo llegar
            </a>
          )}
          {telefono && (
            <>
              <a href={`tel:${String(telefono).replace(/[^\d+]/g, '')}`}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold active:scale-95"
                style={{ background: '#F0FDF4', color: '#166534', border: '1px solid #BBF7D0' }}>
                <Phone size={14} /> Llamar
              </a>
              <a href={waLink(telefono)} target="_blank" rel="noreferrer"
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold active:scale-95"
                style={{ background: '#F0FDF4', color: '#166534', border: '1px solid #BBF7D0' }}>
                WhatsApp
              </a>
            </>
          )}
        </div>

        {error && <p className="text-xs font-semibold text-red-600">{error}</p>}

        {!confirmando ? (
          <button onClick={() => { setError(''); setConfirmando(true) }}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-sm font-bold text-white active:scale-[0.98]"
            style={{ background: recogido ? '#16A34A' : '#0369A1' }}>
            {recogido ? <><CheckCircle2 size={18} /> Ya la entregué en el destino</> : <><Truck size={18} /> Ya recogí a {nombreMascota}</>}
          </button>
        ) : (
          <div className="rounded-xl p-3 space-y-2" style={{ background: recogido ? '#F0FDF4' : '#EFF6FF', border: `1px solid ${recogido ? '#BBF7D0' : '#BFDBFE'}` }}>
            <p className="text-sm font-semibold text-gray-800">
              {recogido
                ? `¿Confirmas que entregaste a ${nombreMascota} en ${t.destino}?`
                : `¿Confirmas que ya tienes a ${nombreMascota} contigo?` + (t.tipo === 'DEVOLUCION' ? ' Saldrá del cuarto frío.' : '')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setConfirmando(false)} disabled={guardando}
                className="py-3 rounded-xl text-sm font-bold text-gray-600 bg-white border border-gray-200">No, volver</button>
              <button onClick={avanzar} disabled={guardando}
                className="py-3 rounded-xl text-sm font-bold text-white flex items-center justify-center gap-1.5 disabled:opacity-60"
                style={{ background: recogido ? '#16A34A' : '#0369A1' }}>
                {guardando ? <><Loader2 size={16} className="animate-spin" /> Guardando…</> : 'Sí, confirmar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function TrasladosTecnico({ traslados = [], tecnico, onCambio }) {
  if (!traslados.length) return null
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wide px-1" style={{ color: '#075985' }}>
        Traslados asignados ({traslados.length})
      </p>
      {traslados.map(t => <TarjetaTraslado key={t.id} t={t} tecnico={tecnico} onCambio={onCambio} />)}
    </div>
  )
}
