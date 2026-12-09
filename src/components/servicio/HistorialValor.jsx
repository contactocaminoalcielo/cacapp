import { useEffect, useState } from 'react'
import { db } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'
import { fmt, fmtDateTime, waLink } from '@/lib/utils'
import { trazaValorServicio, MOTIVO_VALOR_LABEL } from '@/lib/servicios'
import { infoRecategorizacion, textoCambioRango, textoCambioPeso, ORIGEN_RECAT_LABEL, mensajeAvisoPropietario } from '@/lib/recategorizacion'

const ICONO = {
  PESO:         '⚖️',
  PLAN:         '📋',
  ADICIONAL:    '➕',
  ITEM_QUITADO: '➖',
  COMISION:     '🏥',
  CORRECCION:   '✏️',
  PRIORIDAD:    '⚡',
  TRASLADO:     '🚐',
  CANCELACION:  '🧾',
}

// Motivos nuevos que todavía no están en MOTIVO_VALOR_LABEL (lib/servicios.js).
// PRIORIDAD = recargo de recogida prioritaria del Desamparado (migr. 222).
const ETIQUETA_EXTRA = {
  PRIORIDAD: 'Recogida con prioridad',
  TRASLADO: 'Traslado adicional',
  CANCELACION: 'Liquidación de la cancelación',
}

const signo = d => (d > 0 ? '+' : '−')

/**
 * Un tramo donde el valor se movió SIN que quedara registrado: lo que dejó el
 * paso anterior no coincide con lo que encontró el siguiente (o con lo que
 * cobra hoy el servicio). Es la huella de un camino que no deja traza — así se
 * perdió el rastro del caso BRUNO — y por eso se muestra como un renglón más de
 * la cadena, en su lugar cronológico, no como una nota al pie.
 */
function Salto({ de, a, desde, hasta }) {
  const delta = a - de
  return (
    <div className="border-t border-dashed border-amber-300 py-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-bold" style={{ color: '#92400E' }}>
          ⚠ Cambio sin registrar
        </span>
        <span className="text-[11px] font-semibold tabular-nums whitespace-nowrap" style={{ color: '#92400E' }}>
          {fmt(de)} → {fmt(a)}
        </span>
      </div>
      <div className="text-[10px] mt-0.5 leading-snug" style={{ color: '#B45309' }}>
        {signo(delta)}{fmt(Math.abs(delta))} que nadie anotó
        {desde && hasta && <> · entre {fmtDateTime(desde)} y {fmtDateTime(hasta)}</>}
        {desde && !hasta && <> · después de {fmtDateTime(desde)}</>}
      </div>
    </div>
  )
}

/**
 * Detalle de una RECATEGORIZACIÓN dentro de la cadena (REPORTE ORBIT 1-dic):
 * de qué rango a qué rango, los kilos, el valor del plan, por dónde se hizo y
 * si coordinación ya la validó. La validación va por la RPC de la migr. 241
 * (solo ADMIN/COORDINADOR) y de paso apaga el aviso de la campana de todos.
 *
 * Las recategorizaciones anteriores a la 241 no traen el rango anterior: se
 * muestra lo que haya y no se ofrece validarlas (no se pidió validarlas
 * entonces y no hay con qué compararlas).
 */
function DetalleRecat({ paso, servicioId, puedeValidar, onValidada }) {
  const [guardando, setGuardando] = useState(false)
  const [error, setError]         = useState(null)
  const info  = infoRecategorizacion(paso)
  if (!info || info.soloComision) return null
  const rango = textoCambioRango(info)
  const peso  = textoCambioPeso(info)
  const plan  = info.valorPlanAntes != null && info.valorPlanDespues != null
    ? `${fmt(info.valorPlanAntes)} → ${fmt(info.valorPlanDespues)}` : null

  async function validar() {
    setGuardando(true); setError(null)
    const { data, error: e } = await db.rpc('validar_recategorizacion', {
      p_novedad_id: String(paso.id), p_servicio_id: servicioId,
    })
    setGuardando(false)
    if (e) { setError(e.message || 'No se pudo validar'); return }
    onValidada?.(paso.id, data || {})
  }

  return (
    <div className="mt-1 rounded-lg px-2 py-1.5 text-[10px] leading-snug"
      style={{ background: '#ECFEFF', border: '1px solid #A5F3FC', color: '#155E75' }}>
      {rango && <div><b>Rango:</b> {rango}</div>}
      {peso && <div><b>Peso:</b> {peso}</div>}
      {plan && <div><b>Valor del plan:</b> {plan}</div>}
      {info.sinDetalle && (
        <div className="text-[#0E7490]">Sin rango registrado (la hizo una versión vieja de la app): revisar con el peso y el valor.</div>
      )}
      {info.origen && ORIGEN_RECAT_LABEL[info.origen] && (
        <div className="text-[#0E7490]">Desde {ORIGEN_RECAT_LABEL[info.origen]}</div>
      )}
      {info.estructurado && (
        info.revisadoEn ? (
          <>
            <div className="mt-1 font-semibold text-[#15803D]">
              ✓ Validada{info.revisor ? ` por ${info.revisor}` : ''} · {fmtDateTime(info.revisadoEn)}
            </div>
            {puedeValidar && <AvisoPropietario info={info} servicioId={servicioId} />}
          </>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="font-bold px-1.5 py-0.5 rounded-full"
              style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
              Por validar
            </span>
            {puedeValidar && (
              <button type="button" onClick={validar} disabled={guardando}
                className="font-bold px-2 py-0.5 rounded-md text-white disabled:opacity-60 transition-opacity"
                style={{ background: '#0E7490' }}>
                {guardando ? 'Validando…' : '✓ Validar recategorización'}
              </button>
            )}
            {error && <span className="text-[#B91C1C]">{error}</span>}
          </div>
        )
      )}
    </div>
  )
}

/**
 * Aviso al propietario: OPCIONAL, nunca automático (David, 2-dic). Solo aparece
 * ya validada la recategorización. Abre WhatsApp (wa.me) con el texto armado; la
 * persona lo revisa y decide si lo envía. Si el servicio es de una veterinaria
 * aliada, primero avisa: muchas veces la diferencia la paga la vet, no la familia.
 */
function AvisoPropietario({ info, servicioId }) {
  const [estado, setEstado] = useState(null)   // null | 'cargando' | { url, vet } | { error }

  async function preparar() {
    setEstado('cargando')
    const { data, error } = await db.from('servicios')
      .select('aliado_origen_id, aliados:aliado_origen_id(nombre), planes(nombre), mascotas(nombre, clientes(nombre, apellido, whatsapp))')
      .eq('id', servicioId).maybeSingle()
    if (error || !data) { setEstado({ error: 'No se pudo leer el servicio' }); return }
    const cli = data.mascotas?.clientes
    if (!cli?.whatsapp) { setEstado({ error: 'El propietario no tiene WhatsApp registrado' }); return }
    const texto = mensajeAvisoPropietario({
      info, cliente: cli.nombre, mascota: data.mascotas?.nombre, plan: data.planes?.nombre,
    })
    const url = waLink(cli.whatsapp, texto)
    const vet = data.aliado_origen_id ? (data.aliados?.nombre || 'una veterinaria aliada') : null
    if (vet) { setEstado({ url, vet }); return }   // pide confirmar antes de abrir
    window.open(url, '_blank', 'noopener')
    setEstado(null)
  }

  if (estado && estado.vet) {
    return (
      <div className="mt-1 rounded-md px-2 py-1" style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#92400E' }}>
        Este servicio es de <b>{estado.vet}</b>: confirma quién paga la diferencia antes de avisarle a la familia.
        <div className="mt-1 flex gap-2">
          <button type="button" className="font-bold underline"
            onClick={() => { window.open(estado.url, '_blank', 'noopener'); setEstado(null) }}>
            Abrir WhatsApp igual
          </button>
          <button type="button" className="underline" onClick={() => setEstado(null)}>Cancelar</button>
        </div>
      </div>
    )
  }
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2">
      <button type="button" onClick={preparar} disabled={estado === 'cargando'}
        className="font-bold px-2 py-0.5 rounded-md border disabled:opacity-60 transition-opacity"
        style={{ borderColor: '#16A34A', color: '#15803D', background: '#F0FDF4' }}>
        {estado === 'cargando' ? 'Preparando…' : '💬 Avisar al propietario (opcional)'}
      </button>
      {estado?.error && <span className="text-[#B91C1C]">{estado.error}</span>}
    </div>
  )
}

/**
 * Cadena de cambios del valor a cobrar de un servicio: de cuánto partió, qué lo
 * movió y en cuánto quedó. Va en la parte de pago porque es ahí donde alguien
 * pregunta "¿por qué cobra esto?" — antes había que abrir la línea de tiempo
 * completa y leer frases sueltas, y los cambios hechos desde el interruptor de
 * comisión ni siquiera aparecían.
 *
 * Sin cambios registrados no renderiza nada: el valor nunca se movió y la caja
 * de pago ya muestra el total.
 */
export default function HistorialValor({ servicioId, valorTotal, className = '', onRecatValidada }) {
  const [pasos, setPasos] = useState(null)   // null = cargando
  const { personalData } = useAuth() || {}
  // Validar una recategorización es de coordinación (la RPC lo vuelve a exigir).
  const puedeValidar = ['ADMIN', 'COORDINADOR'].includes(personalData?.rol)

  function marcarValidada(id, r) {
    const [nombre, ...resto] = String(r.quien || '').split(' ')
    setPasos(prev => (prev || []).map(p => p.id !== id ? p : {
      ...p,
      revisado_en: r.revisado_en || new Date().toISOString(),
      revisor: r.quien ? { nombre, apellido: resto.join(' ') } : p.revisor,
    }))
    // Quien muestra la etiqueta (tarjeta del Kanban, fila de Gestión) relee ese
    // servicio para apagar la chapa «Por validar» sin recargar.
    onRecatValidada?.(id)
  }

  useEffect(() => {
    let vivo = true
    setPasos(null)
    trazaValorServicio(servicioId).then(r => { if (vivo) setPasos(r) })
    return () => { vivo = false }
  }, [servicioId])

  if (!pasos || !pasos.length) return null

  const num     = v => Number(v) || 0
  const inicial = num(pasos[0].valor_antes)
  const ultimo  = num(pasos[pasos.length - 1].valor_despues)
  const actual  = num(valorTotal)

  // Se arma una sola lista en orden cronológico intercalando los cambios
  // registrados con los saltos que quedaron entre ellos. El último salto (el que
  // va del final de la cadena al total de hoy) es el mismo caso, así que se trata
  // igual en vez de tener dos avisos distintos.
  const filas = []
  pasos.forEach((p, i) => {
    const previo = i === 0 ? null : pasos[i - 1]
    if (previo && Math.abs(num(p.valor_antes) - num(previo.valor_despues)) > 0.5) {
      filas.push({
        tipo: 'salto', clave: `s-${p.id}`,
        de: num(previo.valor_despues), a: num(p.valor_antes),
        desde: previo.created_at, hasta: p.created_at,
      })
    }
    filas.push({ tipo: 'paso', clave: p.id, p })
  })
  if (Math.abs(actual - ultimo) > 0.5) {
    filas.push({
      tipo: 'salto', clave: 'salto-final',
      de: ultimo, a: actual,
      desde: pasos[pasos.length - 1].created_at, hasta: null,
    })
  }
  const saltos = filas.filter(f => f.tipo === 'salto').length

  return (
    <div className={`rounded-xl border border-gray-200 bg-gray-50/70 p-3 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[11px] font-bold text-gray-600">Cómo cambió el valor a cobrar</span>
        {saltos > 0 && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
            style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
            {saltos === 1 ? '1 cambio sin registrar' : `${saltos} cambios sin registrar`}
          </span>
        )}
      </div>

      <div className="flex items-baseline justify-between text-[11px] text-gray-500 pb-1.5">
        <span>Valor inicial</span>
        <span className="font-semibold text-gray-700 tabular-nums">{fmt(inicial)}</span>
      </div>

      {filas.map(f => {
        if (f.tipo === 'salto') {
          return <Salto key={f.clave} de={f.de} a={f.a} desde={f.desde} hasta={f.hasta} />
        }
        const p     = f.p
        const antes = num(p.valor_antes)
        const desp  = num(p.valor_despues)
        const quien = p.personal ? `${p.personal.nombre || ''} ${p.personal.apellido || ''}`.trim() : ''
        return (
          <div key={f.clave} className="border-t border-gray-200 py-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[11px] text-gray-600">
                {ICONO[p.motivo_valor] || '•'}{' '}
                {MOTIVO_VALOR_LABEL[p.motivo_valor] || ETIQUETA_EXTRA[p.motivo_valor] || 'Cambio de valor'}
              </span>
              <span className="text-[11px] font-semibold tabular-nums whitespace-nowrap"
                style={{ color: desp > antes ? '#B45309' : '#15803D' }}>
                {fmt(antes)} → {fmt(desp)}
              </span>
            </div>
            <div className="text-[10px] text-gray-400 mt-0.5">
              {fmtDateTime(p.created_at)}{quien ? ` · ${quien}` : ''}
            </div>
            {p.descripcion && (
              <div className="text-[10px] text-gray-500 mt-0.5 leading-snug">{p.descripcion}</div>
            )}
            {p.tipo_novedad === 'RECATEGORIZACION_PESO' && (
              <DetalleRecat paso={p} servicioId={servicioId}
                puedeValidar={puedeValidar} onValidada={marcarValidada} />
            )}
          </div>
        )
      })}

      <div className="flex items-baseline justify-between border-t-2 border-gray-300 pt-1.5 mt-0.5">
        <span className="text-[11px] font-bold text-gray-700">Total actual</span>
        <span className="text-[12px] font-extrabold text-gray-900 tabular-nums">{fmt(actual)}</span>
      </div>

      {saltos > 0 && (
        <div className="mt-2 text-[10px] leading-snug rounded-lg px-2 py-1.5"
          style={{ background: '#FEF3C7', border: '1px solid #FCD34D', color: '#92400E' }}>
          Los tramos marcados en ámbar son plata que se movió por fuera de los caminos que dejan
          traza. Vale la pena confirmar el valor antes de cobrar.
        </div>
      )}
    </div>
  )
}
