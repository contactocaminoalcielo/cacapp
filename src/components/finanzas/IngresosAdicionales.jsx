// Ingresos ADICIONALES del técnico (migración 244) — piezas compartidas.
//
//   · `BuscadorReferencia`: el servicio o la veterinaria de los que viene la
//     plata. Solo REFERENCIA: a ese servicio no se le abona nada.
//   · `ChipEstadoIngreso`: Por validar / Validado / Cuadrado / Anulado.
//   · `IngresosAdicionalesPanel` (default): la vista de coordinación dentro de
//     Finanzas › Cuadre con técnicos — registrar a nombre del técnico, validar
//     el soporte, anular con motivo y ver qué falta en el borrador abierto.
//
// La app del técnico tiene su propia pantalla (TecnicoApp › Mis pagos ›
// Ingresos) porque allí el soporte se sube con el cargador liviano de campo
// (stash en IndexedDB, sin decodificar la imagen): en el celular un selector de
// archivos sobre una pantalla pesada reinicia la PWA.
import { useState, useEffect, useRef } from 'react'
import { useConfirm } from '@/contexts/ConfirmContext'
import { fmt, parsearErrorDB } from '@/lib/utils'
import {
  Plus, X, Check, FileText, AlertTriangle, RefreshCw, Search, Ban, ShieldCheck, Upload, Coins,
} from 'lucide-react'
import {
  TIPOS_INGRESO, METODOS_INGRESO, ESTADOS_INGRESO, etiquetaTipoIngreso, exigeSoporte,
  validarIngreso, valorNumerico, estadoVisibleIngreso, puedeAnularIngreso, desfaseIngresosBorrador,
  advertenciaIngreso, digitalesPorValidar, puedeAplicarIngreso,
} from '@/lib/ingresosAdicionales'
import {
  listarIngresosTecnico, registrarIngresoAdicional, validarIngresoAdicional, anularIngresoAdicional,
  aplicarIngresoAdicional,
  abrirSoporteIngreso, subirSoporteIngreso, buscarServiciosReferencia, buscarVeterinariasReferencia,
} from '@/lib/ingresosAdicionalesApi'

const fechaCorta = f => f ? new Date(String(f).slice(0, 10) + 'T12:00:00')
  .toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'
const nombrePersona = p => p ? `${p.nombre || ''} ${p.apellido || ''}`.trim() : ''

export function ChipEstadoIngreso({ ing }) {
  const k = estadoVisibleIngreso(ing)
  const e = ESTADOS_INGRESO[k]
  return (
    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: e.bg, color: e.color }}>{e.label}</span>
  )
}

/** Texto de la referencia de un ingreso ya guardado. */
export function referenciaIngreso(ing) {
  const partes = []
  const masc = ing?.servicio?.mascotas?.nombre
  if (masc) partes.push(`Servicio de ${masc}${ing.servicio.fecha_ingreso ? ` (${fechaCorta(ing.servicio.fecha_ingreso)})` : ''}`)
  if (ing?.aliado?.nombre) partes.push(ing.aliado.nombre)
  if (ing?.pagador) partes.push(`Pagó: ${ing.pagador}`)
  return partes.join(' · ')
}

/**
 * Busca el servicio (por mascota) o la veterinaria de referencia. Liviano a
 * propósito: no carga listas al abrir, consulta solo cuando se escriben 2+
 * letras (con pausa) y trae 8 resultados.
 */
export function BuscadorReferencia({ modo, valor, onElegir }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState([])
  const [buscando, setBuscando] = useState(false)
  const [err, setErr] = useState('')
  const turno = useRef(0)

  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setRes([]); setErr(''); return }
    const mio = ++turno.current
    const h = setTimeout(async () => {
      setBuscando(true); setErr('')
      try {
        const r = modo === 'veterinaria' ? await buscarVeterinariasReferencia(t) : await buscarServiciosReferencia(t)
        if (mio === turno.current) setRes(r)
      } catch (e) {
        if (mio === turno.current) { setRes([]); setErr('No se pudo buscar. Puedes escribirlo en el concepto.') }
      } finally {
        if (mio === turno.current) setBuscando(false)
      }
    }, 350)
    return () => clearTimeout(h)
  }, [q, modo])

  if (valor) {
    return (
      <div className="flex items-center gap-2 rounded-xl border px-3 py-2 bg-[#F0F7FF]" style={{ borderColor: '#BFDBFE' }}>
        <Check size={14} className="text-[#1A5CD8] flex-shrink-0" />
        <span className="flex-1 min-w-0 text-[12px] font-semibold text-[#1E3A8A] truncate">{valor.etiqueta}</span>
        <button type="button" onClick={() => { onElegir(null); setQ('') }}
          className="text-[11px] font-bold text-gray-500 px-2 py-1 rounded-lg hover:bg-white">Quitar</button>
      </div>
    )
  }

  return (
    <div>
      <div className="relative">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input value={q} onChange={e => setQ(e.target.value)}
          placeholder={modo === 'veterinaria' ? 'Nombre de la veterinaria…' : 'Nombre de la mascota…'}
          className="w-full pl-8 pr-3 py-2.5 rounded-xl border text-[13px] outline-none bg-white focus:ring-2 focus:ring-[#1A5CD8]/20"
          style={{ borderColor: '#E5E7EB' }} />
      </div>
      {buscando && <p className="text-[11px] text-gray-400 mt-1">Buscando…</p>}
      {err && <p className="text-[11px] text-amber-700 mt-1">{err}</p>}
      {res.length > 0 && (
        <div className="mt-1 rounded-xl border divide-y bg-white overflow-hidden" style={{ borderColor: '#E5E7EB' }}>
          {res.map(r => {
            if (modo === 'veterinaria') {
              return (
                <button key={r.id_aliado} type="button"
                  onClick={() => onElegir({ aliadoId: r.id_aliado, etiqueta: r.nombre })}
                  className="w-full text-left px-3 py-2 text-[12px] font-semibold text-gray-800 hover:bg-gray-50">
                  {r.nombre}
                </button>
              )
            }
            const saldo = Math.max(0, (Number(r.valor_total) || 0) - (Number(r.valor_pagado) || 0))
            const cli = r.mascotas?.clientes ? nombrePersona(r.mascotas.clientes) : ''
            const etiqueta = `${r.mascotas?.nombre || '—'} · ${fechaCorta(r.fecha_ingreso)}${cli ? ` · ${cli}` : ''}`
            return (
              <button key={r.id} type="button"
                onClick={() => onElegir({ servicioId: r.id, etiqueta })}
                className="w-full text-left px-3 py-2 hover:bg-gray-50">
                <div className="text-[12px] font-semibold text-gray-800">{etiqueta}</div>
                <div className={`text-[11px] ${saldo > 0 ? 'text-amber-700 font-semibold' : 'text-gray-400'}`}>
                  {saldo > 0 ? `Saldo pendiente ${fmt(saldo)}` : 'Sin saldo pendiente'}
                </div>
              </button>
            )
          })}
        </div>
      )}
      {q.trim().length >= 2 && !buscando && !err && res.length === 0 && (
        <p className="text-[11px] text-gray-400 mt-1">Sin resultados. Escríbelo en el concepto.</p>
      )}
    </div>
  )
}

// ── Formulario de coordinación (escritorio) ─────────────────────────────────
function FormIngresoCoordinacion({ tecnicoId, tecnicoNombre, actorId, onClose, onGuardado }) {
  const [f, setF] = useState({ valor: '', tipo: 'SALDO_SERVICIO', metodo: 'EFECTIVO', concepto: '', pagador: '', referencia: '' })
  const [ref, setRef] = useState(null)
  const [soportePath, setSoportePath] = useState('')
  const [subiendo, setSubiendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [err, setErr] = useState('')
  const [adv, setAdv] = useState('')   // advertencia de doble conteo devuelta por la RPC
  // Una llave por formulario: un doble clic o un reintento no crea dos ingresos.
  const idem = useRef(crypto.randomUUID())
  // Cambiar algo después de la advertencia vuelve a pedir la revisión del servidor.
  const set = (k, v) => { setAdv(''); setF(prev => ({ ...prev, [k]: v })) }
  const modoRef = f.tipo === 'CARTERA_VETERINARIA' ? 'veterinaria' : (f.tipo === 'OTRO' ? null : 'servicio')

  async function elegirArchivo(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setSubiendo(true); setErr('')
    try { setSoportePath(await subirSoporteIngreso(tecnicoId, file)) }
    catch (ex) { setErr(ex.message || String(ex)) }
    finally { setSubiendo(false) }
  }

  async function guardar(confirmarAdvertencia = false) {
    const e = validarIngreso({ ...f, tecnicoId, soportePath, servicioId: ref?.servicioId, subiendoSoporte: subiendo })
    if (e) { setErr(e); return }
    setGuardando(true); setErr('')
    try {
      const resp = await registrarIngresoAdicional({
        tecnicoId, actorId,
        valor: valorNumerico(f.valor), metodo: f.metodo, tipo: f.tipo,
        concepto: f.concepto.trim(), pagador: f.pagador.trim(), referencia: f.referencia.trim(),
        soportePath: soportePath || null,
        servicioId: ref?.servicioId || null, aliadoId: ref?.aliadoId || null,
        idempotencyKey: idem.current,
        confirmarAdvertencia,
      })
      // Posible doble conteo: la RPC no guardó. Se muestra y se pide el sí.
      const a = advertenciaIngreso(resp)
      if (a) { setAdv(a); return }
      onGuardado()
    } catch (ex) {
      setErr(parsearErrorDB(ex))
    } finally {
      setGuardando(false)
    }
  }

  const input = 'w-full px-3 py-2 rounded-xl border text-[13px] outline-none bg-white focus:ring-2 focus:ring-[#1A5CD8]/20 focus:border-[#1A5CD8]'
  const borde = { borderColor: 'rgba(30,80,40,0.2)' }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <div>
            <p className="font-bold text-gray-900 text-[15px]">Registrar ingreso adicional</p>
            <p className="text-[11px] text-gray-500">A nombre de {tecnicoNombre} · entra a su cuadre como línea aparte</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400"><X size={16} /></button>
        </div>
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Valor recibido</label>
              <input inputMode="numeric" value={f.valor} onChange={e => set('valor', e.target.value)} placeholder="150000"
                className={input} style={borde} />
              {valorNumerico(f.valor) > 0 && <p className="text-[11px] text-gray-500 mt-0.5">{fmt(valorNumerico(f.valor))}</p>}
              {Number.isNaN(valorNumerico(f.valor)) && <p className="text-[11px] text-red-600 mt-0.5">Sin centavos: 150000, no 150000,00.</p>}
            </div>
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Medio de pago</label>
              <select value={f.metodo} onChange={e => set('metodo', e.target.value)} className={input} style={borde}>
                {METODOS_INGRESO.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">¿De qué es?</label>
            <div className="flex flex-wrap gap-1.5">
              {TIPOS_INGRESO.map(t => (
                <button key={t.key} type="button" onClick={() => { set('tipo', t.key); setRef(null) }} title={t.ayuda}
                  className={`px-2.5 py-1.5 rounded-lg text-[12px] font-semibold border transition-colors ${f.tipo === t.key ? 'bg-[#1A5CD8] text-white border-[#1A5CD8]' : 'bg-white text-gray-600 hover:bg-gray-50'}`}
                  style={f.tipo === t.key ? {} : borde}>{t.label}</button>
              ))}
            </div>
          </div>
          {modoRef && (
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">
                {modoRef === 'veterinaria' ? 'Veterinaria' : 'Servicio'} de referencia <span className="font-normal normal-case text-gray-400">{f.tipo === 'SALDO_SERVICIO' ? '(obligatorio · se abona después con «Aplicar al pago»)' : '(opcional)'}</span>
              </label>
              <BuscadorReferencia modo={modoRef} valor={ref} onElegir={r => { setAdv(''); setRef(r) }} />
            </div>
          )}
          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Concepto</label>
            <textarea rows={2} value={f.concepto} onChange={e => set('concepto', e.target.value)}
              placeholder="Quién pagó y de qué. Ej: la señora Marta pagó el saldo de LUNA"
              className={`${input} resize-none`} style={borde} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Quién pagó <span className="font-normal normal-case text-gray-400">(opc.)</span></label>
              <input value={f.pagador} onChange={e => set('pagador', e.target.value)} className={input} style={borde} />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Referencia / N° <span className="font-normal normal-case text-gray-400">(opc.)</span></label>
              <input value={f.referencia} onChange={e => set('referencia', e.target.value)} className={input} style={borde} />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">
              Soporte {exigeSoporte(f.metodo) ? <span className="text-red-600 normal-case">(obligatorio)</span> : <span className="font-normal normal-case text-gray-400">(opcional en efectivo)</span>}
            </label>
            {soportePath ? (
              <div className="flex items-center gap-2 rounded-xl border px-3 py-2 bg-green-50" style={{ borderColor: '#BBF7D0' }}>
                <Check size={14} className="text-green-700" />
                <button type="button" onClick={() => abrirSoporteIngreso(soportePath)} className="flex-1 text-left text-[12px] font-semibold text-green-800 hover:underline">Soporte subido · ver</button>
                <button type="button" onClick={() => setSoportePath('')} className="text-[11px] font-bold text-gray-500 px-2 py-1 rounded-lg hover:bg-white">Cambiar</button>
              </div>
            ) : (
              <label className={`flex items-center justify-center gap-2 rounded-xl border-2 border-dashed px-3 py-3 text-[12px] font-semibold cursor-pointer ${subiendo ? 'opacity-60 pointer-events-none' : 'hover:bg-gray-50'}`}
                style={{ borderColor: '#D1D5DB', color: '#4B5563' }}>
                {subiendo ? <><RefreshCw size={14} className="animate-spin" /> Subiendo…</> : <><Upload size={14} /> Adjuntar imagen o PDF</>}
                <input type="file" accept="image/*,application/pdf" onChange={elegirArchivo} className="hidden" />
              </label>
            )}
          </div>
          <div className="rounded-xl bg-[#F8FAFC] border px-3 py-2 text-[11px] text-gray-600" style={{ borderColor: '#E2E8F0' }}>
            No cambia el valor ni el estado de pago de ningún servicio. Si es el saldo de un servicio, cuando esté validado usa <strong>«Aplicar al pago»</strong> aquí mismo (no lo registres a mano en Cartera: se contaría dos veces).
            {f.metodo === 'EFECTIVO' ? ' Es efectivo: el técnico lo entrega en su cuadre.' : ' No es efectivo: entra como digital a la empresa, no a lo que el técnico entrega, y hay que validarlo antes de cerrar el cuadre.'}
          </div>
          {adv && (
            <div className="flex items-start gap-2 bg-amber-50 text-amber-800 text-[12px] font-medium px-3 py-2 rounded-xl border border-amber-200">
              <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" />
              <span>{adv} <strong>Aún no se ha guardado.</strong></span>
            </div>
          )}
          {err && (
            <div className="flex items-start gap-2 bg-red-50 text-red-700 text-[12px] font-medium px-3 py-2 rounded-xl border border-red-100">
              <AlertTriangle size={13} className="flex-shrink-0 mt-0.5" /> {err}
            </div>
          )}
        </div>
        <div className="flex gap-2 px-5 py-4 border-t" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl text-[13px] font-semibold border text-gray-600 hover:bg-gray-50" style={borde}>Cancelar</button>
          {/* Ojo: onClick={guardar} pasaría el evento como "confirmar" — siempre explícito. */}
          <button onClick={() => guardar(!!adv)} disabled={guardando || subiendo}
            className={`flex-1 px-4 py-2 rounded-xl text-[13px] font-semibold text-white disabled:opacity-60 ${adv ? 'bg-amber-600 hover:bg-amber-700' : 'bg-[#1A5CD8] hover:bg-[#1550C0]'}`}>
            {guardando ? 'Guardando…' : adv ? 'Registrar de todas formas' : `Registrar ${valorNumerico(f.valor) > 0 ? fmt(valorNumerico(f.valor)) : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Motivo (anular) / nota (validar) ────────────────────────────────────────
function AccionIngresoModal({ accion, onClose, onConfirmar }) {
  const [texto, setTexto] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [err, setErr] = useState('')
  const anular = accion.tipo === 'anular'
  async function confirmar() {
    if (anular && texto.trim().length < 5) { setErr('Escribe el motivo (mínimo 5 letras).'); return }
    setEnviando(true); setErr('')
    try { await onConfirmar(texto.trim()) }
    catch (ex) { setErr(parsearErrorDB(ex)); setEnviando(false) }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-md shadow-xl p-5 space-y-3" onClick={e => e.stopPropagation()}>
        <p className="font-bold text-gray-900 text-[15px]">{anular ? 'Anular ingreso adicional' : 'Validar ingreso adicional'}</p>
        <p className="text-[12px] text-gray-600">
          {fmt(accion.ing.valor)} · {accion.ing.metodo} · {accion.ing.concepto}
        </p>
        {anular ? (
          <p className="text-[11px] text-amber-800 bg-amber-50 rounded-lg px-3 py-2">
            Sale del cuadre del técnico. Si ya estaba en un borrador, dale «Actualizar cuadre» antes de cerrarlo.
          </p>
        ) : (
          <p className="text-[11px] text-gray-500">Revisaste el soporte y la plata es real. Si es efectivo y no lo validas antes, queda validado por quien cierre el cuadre; si no es efectivo, hay que validarlo antes de cerrar.</p>
        )}
        <textarea rows={3} value={texto} onChange={e => setTexto(e.target.value)} autoFocus
          placeholder={anular ? 'Motivo (obligatorio)' : 'Nota (opcional)'}
          className="w-full px-3 py-2 rounded-xl border text-[13px] outline-none resize-none" style={{ borderColor: 'rgba(30,80,40,0.2)' }} />
        {err && <p className="text-[12px] text-red-600">{err}</p>}
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 px-4 py-2 rounded-xl text-[13px] font-semibold border text-gray-600" style={{ borderColor: 'rgba(30,80,40,0.2)' }}>Cancelar</button>
          <button onClick={confirmar} disabled={enviando}
            className={`flex-1 px-4 py-2 rounded-xl text-[13px] font-semibold text-white disabled:opacity-60 ${anular ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : 'bg-[#16a34a] hover:bg-[#15803d]'}`}>
            {enviando ? 'Guardando…' : (anular ? 'Anular' : 'Validar')}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * Panel de coordinación dentro del cuadre del técnico.
 *   cuadre / cuadreItems: el cuadre abierto (o null) — para avisar qué falta
 *   en el borrador. onActualizarCuadre: regenera el borrador abierto.
 */
export default function IngresosAdicionalesPanel({
  tecnicoId, tecnicoNombre, cuadre = null, cuadreItems = [], puedeEditar = false, actorId = null,
  onActualizarCuadre = null,
}) {
  const { alert: showAlert, confirm } = useConfirm()
  const [lista, setLista] = useState(null)   // null = cargando
  const [err, setErr] = useState('')
  const [formAbierto, setFormAbierto] = useState(false)
  const [accion, setAccion] = useState(null) // { tipo: 'anular'|'validar', ing }
  const [verTodos, setVerTodos] = useState(false)
  const [validando, setValidando] = useState(null)   // id del ingreso validándose
  const [aplicando, setAplicando] = useState(null)   // id del ingreso aplicándose al pago
  const pedido = useRef(0)

  async function cargar() {
    if (!tecnicoId) return
    const mio = ++pedido.current
    setErr('')
    try {
      const data = await listarIngresosTecnico(tecnicoId)
      if (mio === pedido.current) setLista(data)
    } catch (ex) {
      if (mio === pedido.current) {
        setLista([])
        // Sin la migración 244 la tabla no existe: el cuadre sigue igual.
        setErr(/tecnico_ingresos_adicionales|PGRST20[05]|42P01/.test(String(ex?.message || ex?.code || ''))
          ? 'Los ingresos adicionales aún no están habilitados (falta la migración 244).'
          : parsearErrorDB(ex))
      }
    }
  }
  useEffect(() => { setLista(null); cargar() }, [tecnicoId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Tras regenerar o cerrar el cuadre cambian los sellos (cuadre_id, validado).
  useEffect(() => { if (lista) cargar() }, [cuadre?.id, cuadre?.estado]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!tecnicoId) return null

  const borrador = cuadre && cuadre.estado === 'BORRADOR' && cuadre.tecnico_id === tecnicoId
  const { faltan, anulados } = borrador
    ? desfaseIngresosBorrador(lista || [], cuadreItems, cuadre.fecha_hasta)
    : { faltan: [], anulados: [] }
  const pendientes = (lista || []).filter(i => !i.cuadre_id && i.estado !== 'ANULADO')
  const totalPend  = pendientes.reduce((a, i) => a + (Number(i.valor) || 0), 0)
  const efectPend  = pendientes.filter(i => i.metodo === 'EFECTIVO').reduce((a, i) => a + (Number(i.valor) || 0), 0)
  const visibles   = verTodos ? (lista || []) : (lista || []).filter(i => !i.cuadre_id)
  const cuadradosOcultos = (lista || []).length - visibles.length

  async function ejecutar(texto) {
    const { tipo, ing } = accion
    if (tipo === 'anular') {
      const r = await anularIngresoAdicional(ing.id, texto, actorId)
      setAccion(null)
      await cargar()
      if (r?.regenerar_borrador) {
        await showAlert('Este ingreso estaba dentro de un borrador. Dale «Actualizar cuadre» para que salga de la cuenta; mientras tanto ese borrador no se puede cerrar.',
          { title: 'Actualiza el cuadre' })
      }
    } else {
      await validarIngresoAdicional(ing.id, texto || null, actorId)
      setAccion(null)
      await cargar()
    }
  }

  // Validar a un clic: los digitales sin validar bloquean el cierre del cuadre
  // (la DB lo exige), así que no se pide nota — solo haber visto el soporte.
  async function validarRapido(ing) {
    setValidando(ing.id)
    try {
      await validarIngresoAdicional(ing.id, null, actorId)
      await cargar()
    } catch (ex) {
      await showAlert(parsearErrorDB(ex), { title: 'No se pudo validar' })
    } finally {
      setValidando(null)
    }
  }
  // Aplicar al pago del servicio de referencia (David, 2-dic-2026): así queda
  // amarrado a qué pago corresponde y no hay que registrarlo a mano en Cartera.
  async function aplicarAlPago(ing) {
    const masc = ing.servicio?.mascotas?.nombre || 'el servicio de referencia'
    if (!await confirm(
      `Se abonarán ${fmt(ing.valor)} (${ing.metodo}) al pago del servicio de ${masc}. `
      + 'Queda la novedad del pago en su bitácora y, si tiene soporte, el comprobante en el servicio. '
      + 'No lo registres también en Cartera: se contaría dos veces.',
      { title: 'Aplicar al pago', confirmLabel: `Aplicar ${fmt(ing.valor)}` })) return
    setAplicando(ing.id)
    try {
      const r = await aplicarIngresoAdicional(ing.id, actorId)
      await cargar()
      if (r?.ya_aplicado) await showAlert('Ese ingreso ya estaba aplicado: no se abonó dos veces.', { title: 'Ya aplicado', variant: 'warning' })
    } catch (ex) {
      await showAlert(parsearErrorDB(ex), { title: 'No se pudo aplicar' })
    } finally {
      setAplicando(null)
    }
  }

  // En un borrador, solo los que están dentro bloquean su cierre; sin borrador
  // abierto se muestran todos los pendientes (bloquearán el próximo cierre).
  const porValidar = digitalesPorValidar(lista || [], borrador ? cuadreItems : null)

  return (
    <div className="bg-white border rounded-2xl p-4 space-y-3" style={{ borderColor: 'rgba(13,148,136,0.25)' }}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2">
          <div className="w-8 h-8 rounded-xl flex items-center justify-center bg-teal-50 text-teal-700 flex-shrink-0"><Coins size={16} /></div>
          <div>
            <p className="text-[13px] font-bold text-gray-900">Ingresos adicionales de {tecnicoNombre}</p>
            <p className="text-[11px] text-gray-500 max-w-xl">
              Plata que recibió por fuera del servicio que atendía (saldos viejos, cartera de una veterinaria, abonos).
              Entra a su cuadre como línea aparte y no toca el valor ni el pago de ningún servicio.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={cargar} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-gray-500 hover:bg-gray-100">
            <RefreshCw size={11} /> Actualizar
          </button>
          {puedeEditar && !err && (
            <button onClick={() => setFormAbierto(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-semibold text-white bg-teal-600 hover:bg-teal-700">
              <Plus size={13} /> Registrar ingreso adicional
            </button>
          )}
        </div>
      </div>

      {err && <p className="text-[12px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2">{err}</p>}

      {pendientes.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
          <span className="text-gray-600">Pendientes de cuadrar: <strong className="tabular-nums">{fmt(totalPend)}</strong> ({pendientes.length})</span>
          <span className="text-green-700">en efectivo: <strong className="tabular-nums">{fmt(efectPend)}</strong></span>
          <span className="text-gray-500">digital → empresa: <strong className="tabular-nums">{fmt(totalPend - efectPend)}</strong></span>
        </div>
      )}

      {porValidar.length > 0 && (
        <div className={`rounded-xl px-3 py-2 border ${borrador ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'}`}>
          <p className={`text-[12px] font-semibold ${borrador ? 'text-red-700' : 'text-amber-800'}`}>
            {porValidar.length} ingreso{porValidar.length !== 1 ? 's' : ''} que no {porValidar.length !== 1 ? 'son' : 'es'} efectivo
            {borrador ? ' sin validar: el cuadre no se puede cerrar hasta validarlos.' : ' por validar: hay que validarlos antes de cerrar el próximo cuadre.'}
            {' '}Revisa el comprobante contra la cuenta.
          </p>
          <div className="mt-1.5 space-y-1">
            {porValidar.map(ing => (
              <div key={ing.id} className="flex items-center gap-2 flex-wrap text-[12px]">
                <span className="font-bold tabular-nums text-gray-900">{fmt(ing.valor)}</span>
                <span className="text-[10px] font-bold text-[#1E40AF]">{ing.metodo}</span>
                <span className="flex-1 min-w-[120px] text-gray-600 truncate">{ing.concepto}</span>
                {ing.soporte_path && (
                  <button onClick={() => abrirSoporteIngreso(ing.soporte_path)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#1A5CD8] hover:bg-white">
                    <FileText size={12} /> Ver soporte
                  </button>
                )}
                {puedeEditar && (
                  <button onClick={() => validarRapido(ing)} disabled={validando === ing.id}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-[#16a34a] hover:bg-[#15803d] disabled:opacity-60">
                    <ShieldCheck size={12} /> {validando === ing.id ? 'Validando…' : 'Validar'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {(faltan.length > 0 || anulados.length > 0) && (
        <div className="flex items-start gap-2 rounded-xl px-3 py-2 bg-amber-50 border border-amber-200">
          <AlertTriangle size={14} className="text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1 text-[12px] text-amber-800">
            {faltan.length > 0 && <p>{faltan.length} ingreso{faltan.length !== 1 ? 's' : ''} ({fmt(faltan.reduce((a, i) => a + Number(i.valor || 0), 0))}) no está{faltan.length !== 1 ? 'n' : ''} en este borrador: se registró después de generarlo. Si no lo actualizas, entra en el próximo cuadre.</p>}
            {anulados.length > 0 && <p className="font-semibold">{anulados.length} ingreso{anulados.length !== 1 ? 's' : ''} anulado{anulados.length !== 1 ? 's' : ''} sigue{anulados.length !== 1 ? 'n' : ''} dentro del borrador: actualízalo, o no se podrá cerrar.</p>}
          </div>
          {onActualizarCuadre && puedeEditar && (
            <button onClick={onActualizarCuadre}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 whitespace-nowrap">
              Actualizar cuadre
            </button>
          )}
        </div>
      )}

      {lista === null ? (
        <p className="text-[12px] text-gray-400 py-2">Cargando…</p>
      ) : visibles.length === 0 ? (
        <p className="text-[12px] text-gray-400 py-1">Sin ingresos adicionales pendientes de cuadrar.</p>
      ) : (
        <div className="overflow-x-auto border rounded-xl" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <table className="w-full min-w-[760px]">
            <thead style={{ background: '#FAFAFA' }}>
              <tr>
                {['Fecha', 'Valor', 'Concepto', 'Registró', 'Estado', ''].map(h => (
                  <th key={h} className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wide px-3 py-2 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibles.map(ing => {
                const anulado = ing.estado === 'ANULADO'
                const ref = referenciaIngreso(ing)
                return (
                  <tr key={ing.id} className={`text-[12px] border-t align-top ${anulado ? 'opacity-60' : ''}`} style={{ borderColor: 'rgba(30,80,40,0.06)' }}>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{fechaCorta(ing.fecha)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className={`font-bold tabular-nums ${anulado ? 'line-through text-gray-500' : 'text-gray-900'}`}>{fmt(ing.valor)}</div>
                      <div className={`text-[10px] font-bold ${ing.metodo === 'EFECTIVO' ? 'text-green-700' : 'text-[#1E40AF]'}`}>{ing.metodo}</div>
                    </td>
                    <td className="px-3 py-2 max-w-[280px]">
                      <div className="text-[10px] font-bold text-teal-700 uppercase">{etiquetaTipoIngreso(ing.tipo)}</div>
                      <div className="text-gray-800">{ing.concepto}</div>
                      {ref && <div className="text-[11px] text-gray-500 mt-0.5">{ref}</div>}
                      {ing.referencia && <div className="text-[11px] text-gray-400">Ref.: {ing.referencia}</div>}
                      {anulado && <div className="text-[11px] text-red-600 mt-0.5">Anulado: {ing.anulado_motivo}</div>}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {nombrePersona(ing.registrador) || '—'}
                      <div className="text-[10px] text-gray-400">{ing.registrado_en ? new Date(ing.registrado_en).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</div>
                    </td>
                    <td className="px-3 py-2">
                      <ChipEstadoIngreso ing={ing} />
                      {ing.validado_en && !anulado && (
                        <div className="text-[10px] text-gray-500 mt-0.5" title={ing.validacion_nota || ''}>
                          {ing.validado_al_cerrar ? 'al cerrar · ' : ''}{nombrePersona(ing.validador) || '—'}
                        </div>
                      )}
                      {ing.aplicado_en && (
                        <div className="text-[10px] font-bold text-green-700 mt-0.5 whitespace-nowrap"
                          title={`Novedad de pago ${ing.aplicado_novedad_id || ''}`}>
                          ✓ Aplicado al pago · {fechaCorta(ing.aplicado_en)}{nombrePersona(ing.aplicador) ? ` · ${nombrePersona(ing.aplicador)}` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1 justify-end">
                        {ing.soporte_path && (
                          <button onClick={() => abrirSoporteIngreso(ing.soporte_path)} title="Ver soporte"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-[#1A5CD8] hover:bg-[#EFF6FF]">
                            <FileText size={12} /> Soporte
                          </button>
                        )}
                        {puedeEditar && ing.estado === 'REGISTRADO' && (
                          <button onClick={() => validarRapido(ing)} disabled={validando === ing.id} title="Revisé el soporte: la plata es real (un clic)"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-green-700 hover:bg-green-50 disabled:opacity-60">
                            <ShieldCheck size={12} /> Validar
                          </button>
                        )}
                        {puedeEditar && puedeAplicarIngreso(ing) && (
                          <button onClick={() => aplicarAlPago(ing)} disabled={aplicando === ing.id}
                            title="Abona este ingreso al pago de su servicio de referencia y lo deja amarrado a ese pago"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap">
                            <Coins size={12} /> {aplicando === ing.id ? 'Aplicando…' : 'Aplicar al pago'}
                          </button>
                        )}
                        {puedeEditar && puedeAnularIngreso(ing, { esCoordinacion: true }) && !ing.aplicado_en && (
                          <button onClick={() => setAccion({ tipo: 'anular', ing })} title="Anular (con motivo)"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-red-600 hover:bg-red-50">
                            <Ban size={12} /> Anular
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {(cuadradosOcultos > 0 || verTodos) && (
        <button onClick={() => setVerTodos(v => !v)} className="text-[11px] font-semibold text-gray-500 hover:text-gray-700">
          {verTodos ? 'Ocultar los ya cuadrados' : `Ver también los ya cuadrados (${cuadradosOcultos})`}
        </button>
      )}

      {formAbierto && (
        <FormIngresoCoordinacion tecnicoId={tecnicoId} tecnicoNombre={tecnicoNombre} actorId={actorId}
          onClose={() => setFormAbierto(false)}
          onGuardado={() => { setFormAbierto(false); cargar() }} />
      )}
      {accion && <AccionIngresoModal accion={accion} onClose={() => setAccion(null)} onConfirmar={ejecutar} />}
    </div>
  )
}
