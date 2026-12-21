import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useConfirm } from '@/contexts/ConfirmContext'
import Topbar from '@/components/layout/Topbar'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { db, dbIn } from '@/lib/supabase'
import { FECHA_CORTE } from '@/lib/constants'
import { petEmoji, fmtDateTime, parseDate, hoyLocalISO } from '@/lib/utils'
import {
  generarHTMLIndividual, certificableIndividual, fechaProcesoIndividual, imprimirCertificado, registrarCertificado,
  marcarEnviadoWA, generarYSubirPDF,
} from '@/lib/certificados'
import {
  obtenerReportes, generarReporte, enviarReporte, sincronizar, resumenIA,
  obtenerHistorial, ESTADO_ITEM, ESTADO_REPORTE,
} from '@/lib/reportesGrupales'
import { enviarWhatsApp, obtenerLineasWA, LINEAS_WHATSAPP } from '@/lib/whatsapp'
import ControlGrupal from '@/components/ControlGrupal'
import LotesTab from '@/components/LotesTab'
import {
  FileText, RefreshCw, CheckCircle2, Printer, MessageCircle,
  ChevronDown, ChevronUp, Send, AlertTriangle, Clock, XCircle, Sparkles, ExternalLink,
  Search, X, CalendarDays, Users, User,
} from 'lucide-react'
import { esAliadoVip, VipStar, VIP_ORO } from '@/components/servicio/VipAliado'

function fmtFecha(s) {
  if (!s) return '-'
  return new Date(s + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ─── Búsqueda y agrupación por mes de proceso ────────────────────────────────
// La lista crecía sin fin (todos los lotes y todos los individuales abiertos);
// ahora va por mes de proceso, plegable, con un buscador encima.
const normalizar = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// Texto sin tildes ni mayúsculas; si lo buscado trae 4+ dígitos, también por teléfono.
function coincide(q, ...campos) {
  const t = normalizar(q).trim()
  if (!t) return true
  const dig = q.replace(/\D/g, '')
  return campos.some(c => normalizar(c).includes(t) || (dig.length >= 4 && String(c ?? '').replace(/\D/g, '').includes(dig)))
}

// Fecha de proceso del lote: cuando se completó; si no, la que imprime el
// certificado (la más reciente de sus ítems), el envío o la creación del reporte.
function fechaProcesoReporte(r) {
  const l = r.lotes_grupales || {}
  if (l.fecha_completado) return l.fecha_completado
  const deItems = (r.reportes_grupales_items || [])
    .filter(i => i.estado !== 'EXCLUIDO' && i.fecha_vencimiento)
    .map(i => i.fecha_vencimiento).sort().pop()
  return deItems || l.fecha_envio || r.created_at || null
}

function fmtFechaCorta(f) {
  const d = parseDate(f)
  return d && !isNaN(d) ? d.toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
}

function mesDe(f) {
  const d = parseDate(f)
  if (!d || isNaN(d)) return { key: 'sin-fecha', label: 'Sin fecha de proceso' }
  const label = d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })
  return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: label.charAt(0).toUpperCase() + label.slice(1) }
}

// Entradas { fecha, ... } → [{ key, label, entradas }] del mes más reciente al más viejo
function agruparPorMes(entradas, fechaDe = e => e.fecha) {
  const map = new Map()
  for (const e of entradas) {
    const m = mesDe(fechaDe(e))
    if (!map.has(m.key)) map.set(m.key, { ...m, entradas: [] })
    map.get(m.key).entradas.push(e)
  }
  const ts = e => parseDate(fechaDe(e))?.getTime() || 0
  return [...map.values()]
    .sort((a, b) => (a.key === 'sin-fecha') - (b.key === 'sin-fecha') || b.key.localeCompare(a.key))
    .map(g => ({ ...g, entradas: g.entradas.sort((a, b) => ts(b) - ts(a)) }))
}

// Dentro del mes, por DÍA de proceso (del más reciente al más viejo).
function agruparPorDia(entradas, fechaDe = e => e.fecha) {
  const map = new Map()
  for (const e of entradas) {
    const d = parseDate(fechaDe(e))
    const ok = d && !isNaN(d)
    const key = ok ? hoyLocalISO(d) : 'sin-fecha'
    if (!map.has(key)) {
      const label = ok ? d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Sin fecha de proceso'
      map.set(key, { key, label: label.charAt(0).toUpperCase() + label.slice(1), entradas: [] })
    }
    map.get(key).entradas.push(e)
  }
  return [...map.values()].sort((a, b) => (a.key === 'sin-fecha') - (b.key === 'sin-fecha') || b.key.localeCompare(a.key))
}

// Filtros de la pestaña Pendientes
const FILTRO_PROCESO = [['TODOS', 'Todos los procesos'], ['CREMACION', 'Cremación'], ['COMPOSTAJE', 'Compostaje']]
const FILTRO_ESTADO  = [['TODOS', 'Todos los estados'], ['POR_ENVIAR', 'Por enviar'], ['ENVIADOS', 'Ya enviados']]
const esDeProceso = (tipo, f) => f === 'TODOS' || String(tipo || '').startsWith(f)

const yaEnviadoItem = i => ['ENVIADO', 'REENVIADO'].includes(i.estado)

const TIPO_CFG = {
  CREMACION_GRUPAL:      { label: 'Cremación Grupal',      emoji: '🔥', color: '#B45309', bg: '#FEF3C7' },
  COMPOSTAJE_GRUPAL:     { label: 'Compostaje Grupal',     emoji: '🌿', color: '#065F46', bg: '#D1FAE5' },
  CREMACION_INDIVIDUAL:  { label: 'Cremación Individual',  emoji: '🔥', color: '#7C3AED', bg: '#EDE9FE' },
  COMPOSTAJE_INDIVIDUAL: { label: 'Compostaje Individual', emoji: '🌿', color: '#0369A1', bg: '#E0F2FE' },
}

// Etiquetas legibles de las validaciones obligatorias
const VALID_LABEL = {
  servicio_valido: 'Servicio válido', nombre_mascota: 'Nombre mascota',
  nombre_propietario: 'Propietario', telefono: 'Teléfono', plan: 'Plan',
  tipo_proceso: 'Tipo de proceso', fecha_base: 'Fecha base', no_cancelado: 'No cancelado',
  corresponde_lote: 'Corresponde al lote',
}

function Pill({ cfg, children }) {
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: cfg.bg, color: cfg.color }}>
      {children || cfg.label}
    </span>
  )
}

// Varios certificados completos en una sola ventana de impresión, uno por página
// (abrir una ventana por mascota la bloquea el navegador).
function unirCertificados(docs) {
  if (docs.length <= 1) return docs[0] || ''
  const cuerpo = d => (d.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [, d])[1]
  const resto = docs.slice(1).map(d => `<div style="page-break-before:always"></div>${cuerpo(d)}`).join('')
  return docs[0].replace(/<\/body>/i, `${resto}</body>`)
}

// «Enviado» no es «le llegó»: el acuse de Meta llega por el webhook.
function AcuseMeta({ envio, conAcuse }) {
  if (envio.estado !== 'ENVIADO') return <span className="text-[11px] text-gray-400">—</span>
  if (!conAcuse) return <span className="text-[11px] text-gray-400">No disponible</span>
  const a = envio.acuse
  const cfg = a === 'read'      ? { t: 'Leído',              c: '#065F46', bg: '#D1FAE5' }
            : a === 'delivered' ? { t: 'Le llegó',           c: '#065F46', bg: '#ECFDF5' }
            : a === 'failed'    ? { t: 'No llegó',           c: '#B91C1C', bg: '#FEE2E2' }
            : a === 'sent'      ? { t: 'En camino',          c: '#92400E', bg: '#FEF3C7' }
            :                     { t: 'Sin acuse de Meta',  c: '#6B7280', bg: '#F3F4F6' }
  return (
    <span className="inline-flex flex-col">
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full w-fit" style={{ background: cfg.bg, color: cfg.c }}
        title={a === 'failed' && envio.acuse_error ? envio.acuse_error : undefined}>{cfg.t}</span>
      {envio.acuse_en && a !== 'failed' && <span className="text-[10px] text-gray-400 mt-0.5">{fmtDateTime(envio.acuse_en)}</span>}
      {a === 'failed' && envio.acuse_error && <span className="text-[10px] text-red-600 mt-0.5 max-w-[220px] truncate" title={envio.acuse_error}>{envio.acuse_error}</span>}
    </span>
  )
}

const ChipAlcaldia = () => (
  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 whitespace-nowrap"
    title="Proyecto de la Alcaldía: recibe su propio certificado, solo con su mascota">
    🏛 Alcaldía
  </span>
)

// ─── Fila de destinatario (modelo formal) ────────────────────────────────────
function FilaItem({ item, onEnviar, onReenviar, onImprimir, saving, puedeEnviar }) {
  const cfg = ESTADO_ITEM[item.estado] || ESTADO_ITEM.PENDIENTE
  const fallos = Object.entries(item.validacion || {}).filter(([, ok]) => !ok).map(([k]) => VALID_LABEL[k] || k)
  const yaEnviado = ['ENVIADO', 'REENVIADO'].includes(item.estado)

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl border bg-white" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[12px] font-semibold text-gray-900">{item.mascota_nombre}</span>
          <span className="text-[11px] text-gray-500">{item.propietario_nombre}</span>
          <Pill cfg={cfg} />
          {item.es_alcaldia && <ChipAlcaldia />}
          {item.fecha_vencimiento && !yaEnviado && (
            <span className="text-[10px] flex items-center gap-1 text-gray-400">
              <Clock size={9} /> vence {fmtFecha(item.fecha_vencimiento)}
            </span>
          )}
        </div>
        {item.estado === 'EXCLUIDO' && item.motivo_exclusion && (
          <p className="text-[10px] text-amber-700 mt-0.5">⚠ {item.motivo_exclusion}</p>
        )}
        {!item.datos_completos && item.estado !== 'EXCLUIDO' && fallos.length > 0 && (
          <p className="text-[10px] text-red-600 mt-0.5">Falta: {fallos.join(', ')}</p>
        )}
        {item.enviado_en && (
          <p className="text-[10px] text-green-600 mt-0.5">Enviado {fmtDateTime(item.enviado_en)}</p>
        )}
      </div>
      {item.es_alcaldia && item.estado !== 'EXCLUIDO' && (
        <Button size="sm" variant="secondary" disabled={saving} onClick={() => onImprimir(item)}
          title="Ver e imprimir el certificado propio de esta mascota (solo su fila)">
          <Printer size={11} /> Certificado propio
        </Button>
      )}
      {item.estado === 'EXCLUIDO' ? (
        <span className="text-[10px] text-gray-300 px-2">No incluido</span>
      ) : yaEnviado ? (
        <Button size="sm" variant="secondary" disabled={saving || !puedeEnviar} onClick={() => onReenviar(item)}>
          <RefreshCw size={11} /> Reenviar
        </Button>
      ) : (
        <Button size="sm" disabled={saving || !puedeEnviar || !item.datos_completos}
          style={{ background: '#25D366', color: 'white' }} onClick={() => onEnviar(item)}>
          <MessageCircle size={11} /> Enviar
        </Button>
      )}
    </div>
  )
}

// ─── Tarjeta de reporte grupal ───────────────────────────────────────────────
// `soloAlcaldia`: el filtro de Certificados. La gestión es la misma, pero la
// tarjeta muestra, cuenta y envía SOLO a las mascotas de la Alcaldía.
// `filtroItem`: el buscador encontró a alguien de este lote (y no por el número de
// lote): la tarjeta muestra y envía SOLO a esos destinatarios.
function TarjetaReporte({ reporte, onGenerar, onEnviarTodos, onEnviarUno, onReenviar, onImprimirItem, saving, soloAlcaldia = false, filtroItem = null, fechaProceso = null }) {
  const cfg   = TIPO_CFG[reporte.tipo_proceso] || TIPO_CFG.CREMACION_GRUPAL
  const eCfg  = ESTADO_REPORTE[reporte.estado] || ESTADO_REPORTE.PENDIENTE
  const visibles = (reporte.reportes_grupales_items || []).filter(i => (!soloAlcaldia || i.es_alcaldia) && (!filtroItem || filtroItem(i)))
  const items = visibles.filter(i => i.estado !== 'EXCLUIDO')
  const excluidos = visibles.filter(i => i.estado === 'EXCLUIDO')
  const enviadosVisibles = items.filter(i => ['ENVIADO', 'REENVIADO'].includes(i.estado)).length
  const deAlcaldia = (reporte.reportes_grupales_items || []).filter(i => i.es_alcaldia && i.estado !== 'EXCLUIDO').length
  const enviables = items.filter(i => i.datos_completos && !['ENVIADO', 'REENVIADO'].includes(i.estado))
  const incompletos = items.filter(i => !i.datos_completos).length
  const vencidos = items.filter(i => i.estado === 'VENCIDO').length
  const conErrores = items.filter(i => i.estado === 'ERROR').length
  const generado = reporte.estado !== 'PENDIENTE'
  const numero = reporte.lotes_grupales?.numero_lote || '—'
  // Abierta solo si le queda trabajo: los lotes ya enviados del todo no ocupan pantalla.
  const [open, setOpen] = useState(() => !generado || items.some(i => !yaEnviadoItem(i)))
  const buscando = !!filtroItem
  useEffect(() => { if (buscando) setOpen(true) }, [buscando])
  const acotado = soloAlcaldia || buscando

  return (
    <div className="rounded-2xl border bg-white shadow-sm overflow-hidden"
      style={{ borderColor: vencidos ? 'rgba(185,28,28,0.35)' : 'rgba(30,80,40,0.12)' }}>
      <button className="w-full flex items-center gap-3 px-5 py-4 hover:bg-gray-50 text-left" onClick={() => setOpen(o => !o)}>
        <div className="w-9 h-9 rounded-xl flex items-center justify-center text-base flex-shrink-0" style={{ background: cfg.bg }}>{cfg.emoji}</div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[13px] font-bold text-gray-900">{numero}</span>
            <Pill cfg={cfg} />
            <Pill cfg={eCfg} />
            {vencidos > 0 && <span className="text-[10px] font-semibold text-red-700 bg-red-100 px-2 py-0.5 rounded-full flex items-center gap-1"><AlertTriangle size={9} /> {vencidos} vencido{vencidos !== 1 ? 's' : ''}</span>}
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {fechaProceso && <span className="text-gray-700 font-medium">Proceso {fmtFechaCorta(fechaProceso)} · </span>}
            {items.length} destinatario{items.length !== 1 ? 's' : ''}
            {soloAlcaldia && ' de la Alcaldía'}
            {buscando && <span className="text-sky-700"> que coinciden con la búsqueda</span>}
            {' · '}<span className="text-green-600 font-medium">{enviadosVisibles}/{items.length} enviados</span>
            {incompletos > 0 && <span className="text-red-600"> · {incompletos} con datos incompletos</span>}
            {conErrores > 0 && <span className="text-red-600"> · {conErrores} con error</span>}
            {reporte.fecha_vencimiento && reporte.estado !== 'ENVIADO' && <span> · vence {fmtFecha(reporte.fecha_vencimiento)}</span>}
          </p>
        </div>
        {open ? <ChevronUp size={15} className="text-gray-400" /> : <ChevronDown size={15} className="text-gray-400" />}
      </button>

      {open && (
        <div className="border-t px-5 pb-5 pt-4 space-y-4" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
          <div className="flex flex-wrap gap-2 items-center">
            {/* Con el filtro de la Alcaldía, el botón grande saca SU certificado (solo su
                fila), no el del lote: el 23-oct se imprimía el del lote y OREO no salía. */}
            {soloAlcaldia ? (
              <Button onClick={() => onGenerar(reporte, items.map(i => i.id))} disabled={saving || !items.length}
                style={{ background: '#0369A1', color: 'white' }}>
                <Printer size={13} /> {items.length > 1 ? `Ver certificados de la Alcaldía (${items.length})` : 'Ver certificado de la Alcaldía'}
              </Button>
            ) : (
              <Button onClick={() => onGenerar(reporte)} disabled={saving} variant={generado ? 'secondary' : 'primary'}>
                <Printer size={13} /> {generado ? 'Reimprimir / regenerar' : 'Generar reporte'}
              </Button>
            )}
            {!soloAlcaldia && deAlcaldia > 0 && (
              <span className="text-[11px] text-sky-800 bg-sky-50 px-3 py-1.5 rounded-lg border border-sky-200">
                🏛 {deAlcaldia} de la Alcaldía no {deAlcaldia === 1 ? 'sale' : 'salen'} en este reporte: {deAlcaldia === 1 ? 'tiene' : 'tienen'} su «Certificado propio» en su fila
              </span>
            )}
            {enviables.length > 0 && (
              <Button onClick={() => onEnviarTodos(reporte, acotado ? enviables.map(i => i.id) : null)} disabled={saving} style={{ background: '#25D366', color: 'white' }}>
                <Send size={13} /> {buscando ? 'Enviar a los encontrados' : soloAlcaldia ? 'Enviar a los de la Alcaldía' : 'Enviar a todos'} ({enviables.length})
              </Button>
            )}
            {incompletos > 0 && (
              <span className="text-[11px] text-red-700 bg-red-50 px-3 py-1.5 rounded-lg border border-red-200 flex items-center gap-1">
                <XCircle size={12} /> {incompletos} sin datos completos — no se pueden enviar
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">Revisar y enviar a cada propietario:</p>
            {items.map(it => (
              <FilaItem key={it.id} item={it} saving={saving} puedeEnviar={generado}
                onEnviar={(item) => onEnviarUno(reporte, item)}
                onReenviar={(item) => onReenviar(reporte, item)}
                onImprimir={(item) => onImprimirItem(reporte, item)} />
            ))}
            {!generado && <p className="text-[11px] text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg border border-amber-200">Genera el reporte antes de enviar.</p>}
            {excluidos.length > 0 && (
              <details className="mt-2">
                <summary className="text-[11px] text-gray-400 cursor-pointer">{excluidos.length} excluido(s) del reporte</summary>
                {excluidos.map(it => (
                  <p key={it.id} className="text-[11px] text-gray-500 px-4 py-1">• {it.mascota_nombre} — {it.motivo_exclusion || 'excluido'}</p>
                ))}
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Fila de certificado individual ──────────────────────────────────────────
function FilaIndividual({ item, saving, onGenerar, onEnviarWA }) {
  const cfg = TIPO_CFG[item.tipo] || {}
  const yaEnviado = item.cert?.enviado_whatsapp
  return (
    <div className="flex items-center gap-3 px-4 py-3 rounded-xl border"
      style={item.vip
        ? { borderColor: VIP_ORO.borde, background: VIP_ORO.bg }
        : { borderColor: 'rgba(30,80,40,0.1)', background: '#fff' }}>
      <span className="text-xl">{petEmoji(item.especie)}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[13px] font-semibold text-gray-900">{item.mascota}</span>
          {item.vip && <VipStar />}
          <Pill cfg={cfg} />
          {yaEnviado && <span className="text-[10px] text-green-700 bg-green-100 px-2 py-0.5 rounded-full flex items-center gap-1"><CheckCircle2 size={9} /> Enviado</span>}
        </div>
        <p className="text-[11px] text-gray-500 mt-0.5">
          {item.fecha_proceso && <span className="text-gray-700 font-medium">Proceso {fmtFechaCorta(item.fecha_proceso)} · </span>}
          {item.cliente}{item.whatsapp && <span className="text-gray-400"> · {item.whatsapp}</span>}
        </p>
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => onGenerar(item)} disabled={saving}>
          <Printer size={12} /> {item.cert ? 'Reimprimir' : 'Generar'}
        </Button>
        {item.whatsapp && (
          <Button size="sm" onClick={() => onEnviarWA(item)} disabled={saving}
            style={yaEnviado ? { background: '#16A34A', color: 'white' } : { background: '#25D366', color: 'white' }}>
            <MessageCircle size={12} /> {yaEnviado ? 'Reenviar' : 'Enviar'}
          </Button>
        )}
      </div>
    </div>
  )
}

// ─── Encabezado plegable de un mes ───────────────────────────────────────────
function EncabezadoMes({ label, abierto, onToggle, lotes, individuales, pendientes }) {
  return (
    <button onClick={onToggle}
      className="w-full flex items-center gap-2 px-4 py-2.5 rounded-xl border bg-gray-50 hover:bg-gray-100 text-left transition-colors"
      style={{ borderColor: 'rgba(30,80,40,0.12)' }}>
      <CalendarDays size={14} className="text-gray-500" />
      <span className="text-[13px] font-bold text-gray-800">{label}</span>
      <span className="text-[11px] text-gray-500">
        {[lotes && `${lotes} lote${lotes !== 1 ? 's' : ''}`, individuales && `${individuales} individual${individuales !== 1 ? 'es' : ''}`].filter(Boolean).join(' · ')}
      </span>
      {pendientes > 0
        ? <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">{pendientes} por enviar</span>
        : <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-700 flex items-center gap-1"><CheckCircle2 size={9} /> Todo enviado</span>}
      <span className="ml-auto">{abierto ? <ChevronUp size={15} className="text-gray-400" /> : <ChevronDown size={15} className="text-gray-400" />}</span>
    </button>
  )
}

// ─── Encabezado de un día dentro del mes ─────────────────────────────────────
function EncabezadoDia({ label, cantidad, unidad, pendientes, children }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <span className="text-[12px] font-semibold text-gray-700">{label}</span>
      <span className="text-[11px] text-gray-400">{cantidad} {unidad}{cantidad !== 1 ? (unidad === 'lote' ? 's' : 'es') : ''}</span>
      {pendientes > 0 && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700">{pendientes} por enviar</span>}
      <span className="flex-1 h-px bg-gray-200" />
      {children}
    </div>
  )
}

const selectCls = 'px-3 py-2 rounded-xl border bg-white text-[12px] text-gray-700 outline-none focus:ring-2 focus:ring-sky-200'

// ─── Componente principal ─────────────────────────────────────────────────────
export default function Certificados() {
  const { personalData } = useAuth()
  const { alert: showAlert, confirm } = useConfirm()

  const [tab, setTab]           = useState('pendientes')
  const [loading, setLoading]   = useState(true)
  const [saving, setSaving]     = useState(false)
  const [lineaOrigen, setLineaOrigen] = useState('')
  const [lineasWA, setLineasWA] = useState([])

  const [reportes, setReportes]       = useState([])
  const [coordMap, setCoordMap]       = useState({})
  const [individuales, setIndividuales] = useState([])
  const [historial, setHistorial]     = useState([])
  const [historialConAcuse, setHistorialConAcuse] = useState(true)
  // Filtro de la Alcaldía (migr. 199): la gestión es la misma, solo cambia qué se ve
  const [soloAlcaldia, setSoloAlcaldia] = useState(false)
  const soloAlcaldiaRef = useRef(false)
  const [reenvio, setReenvio]         = useState(null)  // { reporte, item }
  const [motivoReenvio, setMotivoReenvio] = useState('')
  const [iaResumen, setIaResumen]     = useState('')
  const [iaLoading, setIaLoading]     = useState(false)
  // Buscador y meses plegables (sin esto la lista era un scroll eterno)
  const [busqueda, setBusqueda]       = useState('')
  // Grupales e individuales NUNCA se mezclan (David, 17-dic): cada uno su vista,
  // y dentro va por mes y luego por día de proceso.
  const [vista, setVista]             = useState('grupales')  // 'grupales' | 'individuales'
  const [fProceso, setFProceso]       = useState('TODOS')
  const [fEstado, setFEstado]         = useState('TODOS')
  const [fMes, setFMes]               = useState('')          // 'AAAA-MM' o '' (todos)
  const [mesesAbiertos, setMesesAbiertos] = useState({})  // { 'vista:AAAA-MM': bool }
  // «Enviar a todos» de los individuales de un día, mientras corre: { dia, hecho, total }
  const [envioInd, setEnvioInd]       = useState(null)

  const cargarHistorial = useCallback(async (solo) => {
    const r = await obtenerHistorial({ soloAlcaldia: solo })
    setHistorial(r.envios)
    setHistorialConAcuse(r.conAcuse)
  }, [])

  function alternarAlcaldia() {
    const v = !soloAlcaldia
    setSoloAlcaldia(v); soloAlcaldiaRef.current = v
    if (v) setVista('grupales')  // la Alcaldía solo tiene grupales
    cargarHistorial(v).catch(e => console.error('Error cargando historial:', e))
  }

  // ── Carga ─────────────────────────────────────────────────────────────────
  const cargar = useCallback(async () => {
    setLoading(true)
    try {
      // 1. Reportes grupales (modelo formal)
      const reps = await obtenerReportes().catch(e => { console.error(e); return [] })
      setReportes(reps)

      // Coordinadores para el PDF
      const coordIds = [...new Set(reps.map(r => r.lotes_grupales?.coordinador_id).filter(Boolean))]
      let cMap = {}
      if (coordIds.length) {
        const { data: coords } = await db.from('personal').select('id, nombre, apellido').in('id', coordIds)
        ;(coords || []).forEach(p => { cMap[p.id] = p })
      }
      setCoordMap(cMap)

      // 2. Certificados individuales (flujo previo, sin cambios)
      const { data: traslados } = await db
        .from('traslados_tenjo')
        .select('id, fecha_completado, servicio_id, servicios!inner(id, estado, aliados:aliado_origen_id(vip), mascotas(nombre, peso_kg, especie_id, especies(nombre), clientes(nombre, apellido, whatsapp)), planes(nombre, tipo_proceso), lotes_tenjo_items(estado, fecha_fin_proceso))')
        .eq('estado', 'COMPLETADO')
        .gte('servicios.fecha_ingreso', FECHA_CORTE)
        .order('fecha_completado', { ascending: false })

      const indItems = (traslados || [])
        .filter(t => certificableIndividual(t.servicios))
        .map(t => {
          const svc = t.servicios, m = svc?.mascotas, c = m?.clientes
          return {
            servicio_id: svc?.id, traslado: t, tipo: svc?.planes?.tipo_proceso,
            vip: esAliadoVip(svc),
            mascota: m?.nombre || '-', especie: m?.especies?.nombre || '-', peso_kg: m?.peso_kg,
            cliente: `${c?.nombre || ''} ${c?.apellido || ''}`.trim() || '-',
            whatsapp: c?.whatsapp || null, cert: null,
            // La del fin del proceso en la Jornada (la que lleva el certificado);
            // los servicios viejos que avanzaron sin Jornada, la del traslado.
            fecha_proceso: fechaProcesoIndividual(svc) || t.fecha_completado || null,
          }
        })

      // Enriquecer individuales con certificados_emitidos
      const indIds = indItems.map(i => i.servicio_id).filter(Boolean)
      let certMap = {}
      if (indIds.length) {
        // Por lotes (dbIn): con 269 servicios la URL daba 414, el error se ignoraba y
        // todo salía como «no enviado» aunque el envío sí quedaba guardado.
        const certs = await dbIn('certificados_emitidos', '*', 'servicio_id', indIds, q => q.order('created_at', { ascending: false }))
        // El más reciente, pero uno ya enviado manda sobre otro que solo se generó.
        certs.forEach(c => {
          const previo = certMap[c.servicio_id]
          if (!previo || (c.enviado_whatsapp && !previo.enviado_whatsapp)) certMap[c.servicio_id] = c
        })
      }
      setIndividuales(indItems.map(i => ({ ...i, cert: certMap[i.servicio_id] || null })))

      // 3. Historial: evidencia de envíos grupales, con el acuse de Meta
      await cargarHistorial(soloAlcaldiaRef.current)
    } catch (e) {
      console.error('Error cargando certificados:', e)
      await showAlert(`No se pudo cargar la lista completa: ${e.message}\n\nRecarga la página antes de enviar, para no repetir envíos.`, { title: 'Error al cargar certificados' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { cargar() }, [cargar])

  useEffect(() => {
    obtenerLineasWA()
      .then(lines => { setLineasWA(lines); if (lines.length) setLineaOrigen(lines[0].numero) })
      .catch(() => { setLineasWA(LINEAS_WHATSAPP); setLineaOrigen(LINEAS_WHATSAPP[0].numero) })
  }, [])

  const coordDe = (reporte) => coordMap[reporte.lotes_grupales?.coordinador_id] || null

  // ── Acciones grupales (escrituras críticas vía backend) ──────────────────────
  async function handleSincronizar() {
    setSaving(true)
    try { await sincronizar(); await cargar() }
    catch (e) { await showAlert(e.message, { title: 'Error al sincronizar' }) }
    finally { setSaving(false) }
  }

  async function handleResumenIA() {
    setIaLoading(true)
    try { const r = await resumenIA(); setIaResumen(r.resumen || '') }
    catch (e) { await showAlert(e.message, { title: 'Error del asistente IA' }) }
    finally { setIaLoading(false) }
  }

  // `itemIds` (filtro de la Alcaldía): imprime los certificados propios de esas
  // mascotas, uno por página, en vez del certificado del lote.
  async function handleGenerar(reporte, itemIds = null) {
    setSaving(true)
    try {
      const { html, htmls } = await generarReporte(reporte, coordDe(reporte), itemIds ? { itemIds } : {})
      imprimirCertificado(itemIds ? unirCertificados(itemIds.map(id => htmls[id]).filter(Boolean)) : html)
      await cargar()
    } catch (e) {
      await showAlert(e.message, { title: 'Error al generar reporte' })
    } finally { setSaving(false) }
  }

  // Certificado propio de una mascota de la Alcaldía (migr. 199): solo su fila
  async function handleImprimirItem(reporte, item) {
    setSaving(true)
    try {
      const { htmls } = await generarReporte(reporte, coordDe(reporte), { itemIds: [item.id] })
      if (htmls[item.id]) imprimirCertificado(htmls[item.id])
      await cargar()
    } catch (e) {
      await showAlert(e.message, { title: 'Error al generar el certificado' })
    } finally { setSaving(false) }
  }

  // `itemIds`: con el filtro de la Alcaldía, solo esas mascotas (null = todo el lote)
  async function handleEnviarTodos(reporte, itemIds = null) {
    setSaving(true)
    try {
      const { pdfUrl, pdfUrls } = await generarReporte(reporte, coordDe(reporte), itemIds ? { itemIds } : {})
      const r = await enviarReporte(reporte.id, { pdfUrl, pdfUrls, items: itemIds || undefined, fromNumber: lineaOrigen })
      await cargar()
      if (r.errores?.length) {
        await showAlert(`${r.enviados} enviados.\n\nErrores:\n${r.errores.map(e => `${e.mascota}: ${e.error}`).join('\n')}`, { title: 'Envío parcial', variant: 'warning' })
      }
    } catch (e) {
      await showAlert(e.message, { title: 'Error al enviar' })
    } finally { setSaving(false) }
  }

  async function handleEnviarUno(reporte, item) {
    setSaving(true)
    try {
      const { pdfUrl, pdfUrls } = await generarReporte(reporte, coordDe(reporte), { itemIds: [item.id] })
      const r = await enviarReporte(reporte.id, { pdfUrl, pdfUrls, items: [item.id], fromNumber: lineaOrigen })
      await cargar()
      if (r.errores?.length) await showAlert(r.errores.map(e => `${e.mascota}: ${e.error}`).join('\n'), { title: 'Error al enviar' })
    } catch (e) {
      await showAlert(e.message, { title: 'Error al enviar' })
    } finally { setSaving(false) }
  }

  async function confirmarReenvio() {
    if (!reenvio || !motivoReenvio.trim()) return
    const { reporte, item } = reenvio
    setSaving(true); setReenvio(null)
    try {
      const { pdfUrl, pdfUrls } = await generarReporte(reporte, coordDe(reporte), { itemIds: [item.id] })
      await enviarReporte(reporte.id, { pdfUrl, pdfUrls, items: [item.id], reenvio: true, motivo: motivoReenvio.trim(), fromNumber: lineaOrigen })
      setMotivoReenvio('')
      await cargar()
    } catch (e) {
      await showAlert(e.message, { title: 'Error al reenviar' })
    } finally { setSaving(false) }
  }

  // ── Acciones individuales (flujo previo) ─────────────────────────────────────
  async function handleGenerarIndividual(item) {
    setSaving(true)
    try {
      const html = generarHTMLIndividual({ traslado: item.traslado })
      imprimirCertificado(html)
      if (!item.cert) await registrarCertificado({ servicioId: item.servicio_id, tipo: item.tipo, generadoPor: personalData?.id || null })
      await cargar()
    } catch (e) { await showAlert(e.message, { title: 'Error al generar' }) }
    finally { setSaving(false) }
  }

  // Un certificado individual por WhatsApp. Sin `saving` ni recarga: lo usan el
  // botón de la fila y «Enviar a todos».
  async function enviarIndividual(item) {
    const html = generarHTMLIndividual({ traslado: item.traslado })
    const cfg = TIPO_CFG[item.tipo] || {}
    const pdfUrl = await generarYSubirPDF(html, `cert_individual_${item.mascota}`)
    const mensaje = `Hola ${item.cliente.split(' ')[0]}, le compartimos el certificado de ${cfg.label?.toLowerCase() || 'proceso individual'} de *${item.mascota}*. — Camino al Cielo 🕊️`
    await enviarWhatsApp({
      telefono: item.whatsapp,
      nombre: item.cliente,
      mensaje,
      pdfUrl,
      pdfFilename: `Certificado ${item.mascota}.pdf`,
      tipoDocumento: 'CERTIFICADO',
      mascota: item.mascota,
    })
    let certId = item.cert?.id
    if (!certId) certId = await registrarCertificado({ servicioId: item.servicio_id, tipo: item.tipo, generadoPor: personalData?.id || null })
    const marcado = certId ? await marcarEnviadoWA(certId) : false
    if (!marcado) throw new Error('El WhatsApp sí salió, pero no quedó marcado como enviado. No lo envíes otra vez.')
  }

  async function handleEnviarWAIndividual(item) {
    if (!item.whatsapp) return
    setSaving(true)
    try {
      await enviarIndividual(item)
      await cargar()
    } catch (e) { await showAlert(e.message, { title: 'Error al enviar' }) }
    finally { setSaving(false) }
  }

  // Como «Enviar a todos» de un lote grupal, para los individuales de un día de
  // proceso. Van uno por uno (cada PDF se arma en el navegador) y cada uno queda
  // marcado en cuanto sale: un fallo no frena a los demás ni hace repetir lo enviado.
  async function handleEnviarTodosIndividuales(dia, items) {
    if (!items.length) return
    const cuantos = items.length === 1 ? '1 certificado individual' : `${items.length} certificados individuales`
    const ok = await confirm(`Se enviará${items.length === 1 ? '' : 'n'} ${cuantos} por WhatsApp (${dia.label}), cada uno a su propietario.`,
      { title: 'Enviar a todos', confirmLabel: 'Enviar', variant: 'warning' })
    if (!ok) return
    setSaving(true)
    const errores = []
    try {
      for (let n = 0; n < items.length; n++) {
        setEnvioInd({ dia: dia.key, hecho: n, total: items.length })
        try { await enviarIndividual(items[n]) }
        catch (e) { errores.push(`${items[n].mascota}: ${e.message}`) }
      }
      await cargar()
      if (errores.length) {
        await showAlert(`${items.length - errores.length} enviados.\n\nErrores:\n${errores.join('\n')}`, { title: 'Envío parcial', variant: 'warning' })
      }
    } finally { setEnvioInd(null); setSaving(false) }
  }

  // ── Contadores ───────────────────────────────────────────────────────────────
  const pendGrupales = reportes.reduce((acc, r) =>
    acc + (r.reportes_grupales_items || []).filter(i => i.estado !== 'EXCLUIDO' && !['ENVIADO', 'REENVIADO'].includes(i.estado)).length, 0)
  const pendInd = individuales.filter(i => !i.cert?.enviado_whatsapp).length
  const pendAlcaldia = reportes.reduce((acc, r) =>
    acc + (r.reportes_grupales_items || []).filter(i => i.es_alcaldia && i.estado !== 'EXCLUIDO' && !['ENVIADO', 'REENVIADO'].includes(i.estado)).length, 0)
  const reportesVisibles = soloAlcaldia
    ? reportes.filter(r => (r.reportes_grupales_items || []).some(i => i.es_alcaldia && i.estado !== 'EXCLUIDO'))
    : reportes
  const totalPend = pendGrupales + pendInd

  // ── Búsqueda + filtros; cada vista agrupa por mes y por día de proceso ───────
  const q = busqueda.trim()
  const pasaEstado = (pend, sinGenerar = false) =>
    fEstado === 'TODOS' || (fEstado === 'POR_ENVIAR' ? (pend > 0 || sinGenerar) : (pend === 0 && !sinGenerar))
  const entradasGrupales = reportesVisibles.map(r => {
    if (!esDeProceso(r.tipo_proceso, fProceso)) return null
    const vivos = (r.reportes_grupales_items || []).filter(i => i.estado !== 'EXCLUIDO' && (!soloAlcaldia || i.es_alcaldia))
    let filtroItem = null
    // Si coincide el número de lote se ve el lote entero; si no, solo las mascotas encontradas
    if (q && !coincide(q, r.lotes_grupales?.numero_lote)) {
      filtroItem = i => coincide(q, i.mascota_nombre, i.propietario_nombre, i.canal_destino)
      if (!vivos.some(filtroItem)) return null
    }
    const pend = vivos.filter(i => (!filtroItem || filtroItem(i)) && !yaEnviadoItem(i)).length
    if (!pasaEstado(pend, r.estado === 'PENDIENTE')) return null
    return { key: r.id, fecha: fechaProcesoReporte(r), reporte: r, pend, filtroItem }
  }).filter(Boolean)
  const entradasInd = individuales
    .filter(i => esDeProceso(i.tipo, fProceso) && coincide(q, i.mascota, i.cliente, i.whatsapp)
      && pasaEstado(i.cert?.enviado_whatsapp ? 0 : 1))
    .map(i => ({ key: `ind-${i.servicio_id}`, fecha: i.fecha_proceso, item: i, pend: i.cert?.enviado_whatsapp ? 0 : 1 }))
  const esGrupal = vista === 'grupales'
  const mesesDeVista = agruparPorMes(esGrupal ? entradasGrupales : entradasInd)
  const mesesPendientes = fMes ? mesesDeVista.filter(g => g.key === fMes) : mesesDeVista
  // Buscando o con un mes elegido: abierto. Si no: el más reciente abierto, los demás plegados.
  const mesAbierto = (key, idx) => (q || fMes) ? true : (mesesAbiertos[`${vista}:${key}`] ?? idx === 0)
  const alternarMes = (key, idx) => setMesesAbiertos(m => ({ ...m, [`${vista}:${key}`]: !mesAbierto(key, idx) }))
  const filtrando = !!q || fProceso !== 'TODOS' || fEstado !== 'TODOS' || !!fMes
  const limpiarFiltros = () => { setBusqueda(''); setFProceso('TODOS'); setFEstado('TODOS'); setFMes('') }
  const hayDeVista = esGrupal ? reportesVisibles.length > 0 : individuales.length > 0

  const historialFiltrado = q
    ? historial.filter(e => coincide(q, e.mascota_nombre, e.propietario_nombre, e.numero_lote))
    : historial
  const mesesHistorial = agruparPorMes(historialFiltrado, e => e.created_at)

  const TABS = [
    { id: 'pendientes', label: 'Pendientes', badge: totalPend, dot: totalPend > 0 },
    { id: 'lotes', label: 'Lotes' },
    { id: 'control', label: 'Control' },
    { id: 'historial', label: 'Historial', badge: historial.length },
  ]

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <Topbar />
      <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">

        {/* Selector de línea WhatsApp */}
        <div className="rounded-xl p-4 border flex items-center gap-4 flex-wrap" style={{ background: '#F0FDF4', borderColor: '#86EFAC' }}>
          <div className="flex items-center gap-2 flex-shrink-0">
            <MessageCircle size={16} className="text-green-600" />
            <span className="text-[12px] font-semibold text-green-800">Línea de envío:</span>
          </div>
          {lineasWA.map(l => (
            <button key={l.numero} onClick={() => setLineaOrigen(l.numero)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all border"
              style={{
                background: lineaOrigen === l.numero ? '#16A34A' : 'white',
                color: lineaOrigen === l.numero ? 'white' : '#374151',
                borderColor: lineaOrigen === l.numero ? '#16A34A' : '#D1D5DB',
              }}>
              {lineaOrigen === l.numero && <CheckCircle2 size={12} />}{l.label}
            </button>
          ))}
          <span className="text-[11px] text-green-700 ml-auto">Los mensajes salen por Orbit desde la línea oficial.</span>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 bg-gray-100 rounded-xl p-1 w-fit">
          {TABS.map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all"
              style={{
                background: tab === t.id ? 'white' : 'transparent',
                color: tab === t.id ? '#111827' : '#6B7280',
                boxShadow: tab === t.id ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
              }}>
              {t.dot && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
              {t.label}
              {t.badge > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full" style={{ background: tab === t.id ? '#1A5CD8' : '#9CA3AF', color: 'white', minWidth: 18, textAlign: 'center' }}>{t.badge}</span>}
            </button>
          ))}
          <button onClick={alternarAlcaldia}
            className="ml-2 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1.5 border"
            style={soloAlcaldia
              ? { background: '#0369A1', color: 'white', borderColor: '#0369A1' }
              : { background: 'white', color: '#075985', borderColor: '#BAE6FD' }}
            title="Ver solo las mascotas del proyecto de la Alcaldía">
            🏛 Solo Alcaldía
            {pendAlcaldia > 0 && <span className="text-[10px] font-bold px-1.5 rounded-full" style={{ background: soloAlcaldia ? 'white' : '#0369A1', color: soloAlcaldia ? '#0369A1' : 'white' }}>{pendAlcaldia}</span>}
          </button>
          <button onClick={handleSincronizar} disabled={saving || loading}
            className="ml-2 px-3 py-1.5 rounded-lg text-[11px] text-gray-500 hover:text-gray-700 hover:bg-white transition-colors flex items-center gap-1">
            <RefreshCw size={12} className={saving ? 'animate-spin' : ''} /> Sincronizar
          </button>
        </div>

        {/* Buscador (Pendientes e Historial) */}
        {(tab === 'pendientes' || tab === 'historial') && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input value={busqueda} onChange={e => setBusqueda(e.target.value)}
                placeholder="Buscar mascota, propietario, teléfono o lote…"
                className="w-full pl-9 pr-8 py-2 rounded-xl border bg-white text-[12px] outline-none focus:ring-2 focus:ring-sky-200"
                style={{ borderColor: 'rgba(30,80,40,0.15)' }} />
              {busqueda && (
                <button onClick={() => setBusqueda('')} title="Limpiar búsqueda"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-gray-400 hover:text-gray-700 hover:bg-gray-100">
                  <X size={13} />
                </button>
              )}
            </div>
            {tab === 'pendientes' && (
              <>
                <select value={fProceso} onChange={e => setFProceso(e.target.value)} className={selectCls}
                  style={{ borderColor: 'rgba(30,80,40,0.15)' }} title="Filtrar por tipo de proceso">
                  {FILTRO_PROCESO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <select value={fEstado} onChange={e => setFEstado(e.target.value)} className={selectCls}
                  style={{ borderColor: 'rgba(30,80,40,0.15)' }} title="Filtrar por estado de envío">
                  {FILTRO_ESTADO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <select value={fMes} onChange={e => setFMes(e.target.value)} className={selectCls}
                  style={{ borderColor: 'rgba(30,80,40,0.15)' }} title="Filtrar por mes de proceso">
                  <option value="">Todos los meses</option>
                  {fMes && !mesesDeVista.some(g => g.key === fMes) && <option value={fMes}>{mesDe(`${fMes}-01`).label}</option>}
                  {mesesDeVista.map(g => <option key={g.key} value={g.key}>{g.label}</option>)}
                </select>
                {filtrando && (
                  <button onClick={limpiarFiltros}
                    className="px-3 py-2 rounded-xl text-[11px] font-semibold text-gray-600 hover:bg-gray-100 flex items-center gap-1">
                    <X size={12} /> Limpiar filtros
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {loading && <div className="text-center py-12 text-gray-400">Cargando...</div>}

        {/* ── PENDIENTES ──────────────────────────────────────────────────────── */}
        {!loading && tab === 'pendientes' && (
          <div className="space-y-6">
            {/* Grupales e individuales van aparte: nunca en la misma lista */}
            <div className="grid grid-cols-2 gap-2 max-w-xl">
              {[
                { id: 'grupales', label: 'Grupales', Icono: Users, pend: soloAlcaldia ? pendAlcaldia : pendGrupales },
                { id: 'individuales', label: 'Individuales', Icono: User, pend: pendInd, off: soloAlcaldia },
              ].map(({ id, label, Icono, pend, off }) => (
                <button key={id} onClick={() => setVista(id)} disabled={off}
                  title={off ? 'La Alcaldía solo tiene certificados grupales' : undefined}
                  className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl border text-[13px] font-semibold transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                  style={vista === id
                    ? { background: '#0B1D4F', color: 'white', borderColor: '#0B1D4F' }
                    : { background: 'white', color: '#374151', borderColor: 'rgba(30,80,40,0.15)' }}>
                  <Icono size={15} /> {label}
                  {pend > 0 && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full"
                    style={vista === id ? { background: 'white', color: '#0B1D4F' } : { background: '#FEF3C7', color: '#92400E' }}>{pend} por enviar</span>}
                </button>
              ))}
            </div>

            {/* Asistente IA: resumen + priorización (solo sugiere) */}
            {esGrupal && reportes.length > 0 && (
              <div className="rounded-xl border p-4" style={{ background: '#F5F3FF', borderColor: '#C4B5FD' }}>
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-violet-600" />
                    <span className="text-[12px] font-semibold text-violet-800">Asistente ORBIT — resumen de pendientes</span>
                  </div>
                  <Button size="sm" variant="secondary" onClick={handleResumenIA} disabled={iaLoading}>
                    <Sparkles size={12} className={iaLoading ? 'animate-pulse' : ''} /> {iaLoading ? 'Analizando…' : 'Generar resumen'}
                  </Button>
                </div>
                {iaResumen && (
                  <p className="text-[12px] text-gray-700 mt-3 whitespace-pre-wrap leading-relaxed">{iaResumen}</p>
                )}
                <p className="text-[10px] text-violet-500 mt-2">La IA solo sugiere y prioriza; tú revisas y confirmas cada envío.</p>
              </div>
            )}

            {esGrupal && soloAlcaldia && reportesVisibles.length === 0 && (
              <div className="rounded-2xl border border-dashed p-8 text-center text-[13px] text-gray-500" style={{ borderColor: '#BAE6FD' }}>
                🏛 No hay mascotas de la Alcaldía en los reportes grupales.
              </div>
            )}
            {/* Mes (plegable) → día → lotes o individuales de la vista elegida */}
            {mesesPendientes.map((g, idx) => {
              const abierto = mesAbierto(g.key, idx)
              return (
                <div key={g.key} className="space-y-3">
                  <EncabezadoMes label={g.label} abierto={abierto} onToggle={() => alternarMes(g.key, idx)}
                    lotes={esGrupal ? g.entradas.length : 0} individuales={esGrupal ? 0 : g.entradas.length}
                    pendientes={g.entradas.reduce((a, e) => a + e.pend, 0)} />
                  {abierto && (
                    <div className="space-y-4 pl-2 md:pl-4">
                      {agruparPorDia(g.entradas).map(d => {
                        // Lo que «Enviar a todos» manda: lo que se ve de ese día, con WhatsApp y sin enviar
                        const indEnviables = esGrupal ? [] : d.entradas.map(e => e.item).filter(i => i.whatsapp && !i.cert?.enviado_whatsapp)
                        const enviandoInd = !esGrupal && envioInd?.dia === d.key ? envioInd : null
                        return (
                        <div key={d.key} className="space-y-2">
                          <EncabezadoDia label={d.label} cantidad={d.entradas.length} unidad={esGrupal ? 'lote' : 'individual'}
                            pendientes={d.entradas.reduce((a, e) => a + e.pend, 0)}>
                            {(indEnviables.length > 0 || enviandoInd) && (
                              <Button size="sm" onClick={() => handleEnviarTodosIndividuales(d, indEnviables)} disabled={saving} style={{ background: '#25D366', color: 'white' }}>
                                <Send size={12} /> {enviandoInd
                                  ? `Enviando ${enviandoInd.hecho + 1} de ${enviandoInd.total}…`
                                  : `${q ? 'Enviar a los encontrados' : 'Enviar a todos'} (${indEnviables.length})`}
                              </Button>
                            )}
                          </EncabezadoDia>
                          {esGrupal
                            ? d.entradas.map(e => (
                                <TarjetaReporte key={e.key} reporte={e.reporte} saving={saving} soloAlcaldia={soloAlcaldia}
                                  filtroItem={e.filtroItem} fechaProceso={e.fecha}
                                  onGenerar={handleGenerar} onEnviarTodos={handleEnviarTodos}
                                  onEnviarUno={handleEnviarUno} onReenviar={(reporte, item) => setReenvio({ reporte, item })}
                                  onImprimirItem={handleImprimirItem} />
                              ))
                            : d.entradas.map(e => (
                                <FilaIndividual key={e.key} item={e.item} saving={saving}
                                  onGenerar={handleGenerarIndividual} onEnviarWA={handleEnviarWAIndividual} />
                              ))}
                        </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}

            {mesesPendientes.length === 0 && hayDeVista && (
              <div className="rounded-2xl border border-dashed p-8 text-center text-[13px] text-gray-500" style={{ borderColor: 'rgba(30,80,40,0.2)' }}>
                {q ? <>Nada coincide con «{q}» en {esGrupal ? 'grupales' : 'individuales'} con estos filtros.</> : 'Nada coincide con estos filtros.'}
                {' '}<button onClick={limpiarFiltros} className="font-semibold text-sky-700 hover:underline">Limpiar filtros</button>
              </div>
            )}

            {!hayDeVista && !(esGrupal && soloAlcaldia) && (reportes.length > 0 || individuales.length > 0) && (
              <div className="rounded-2xl border border-dashed p-8 text-center text-[13px] text-gray-500" style={{ borderColor: 'rgba(30,80,40,0.2)' }}>
                No hay certificados {esGrupal ? 'grupales' : 'individuales'} por ahora.
              </div>
            )}

            {reportes.length === 0 && individuales.length === 0 && (
              <div className="rounded-2xl border border-dashed p-12 text-center" style={{ borderColor: 'rgba(30,80,40,0.2)' }}>
                <CheckCircle2 size={36} className="mx-auto mb-3 text-green-500" />
                <p className="font-semibold text-gray-700">Sin reportes pendientes</p>
                <p className="text-[12px] text-gray-400 mt-1">Los reportes aparecen aquí cuando los lotes están completados. Usa "Sincronizar" si falta alguno.</p>
              </div>
            )}
          </div>
        )}

        {/* ── CONTROL (tabla de servicios elegibles) ──────────────────────────── */}
        {tab === 'lotes' && <LotesTab onChanged={cargar} onGoPendientes={() => setTab('pendientes')} />}
        {tab === 'control' && <ControlGrupal onChanged={cargar} onGoPendientes={() => setTab('pendientes')} />}

        {/* ── HISTORIAL (evidencia de envíos) ─────────────────────────────────── */}
        {!loading && tab === 'historial' && (
          historial.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-12 text-center" style={{ borderColor: 'rgba(30,80,40,0.2)' }}>
              <FileText size={32} className="mx-auto mb-3 text-gray-300" />
              <p className="text-[13px] text-gray-500">Aún no hay envíos registrados.</p>
            </div>
          ) : (
            <div className="rounded-2xl border bg-white shadow-sm overflow-hidden" style={{ borderColor: 'rgba(30,80,40,0.12)' }}>
              <table className="w-full text-[12px]">
                <thead className="bg-gray-50 border-b" style={{ borderColor: 'rgba(30,80,40,0.1)' }}>
                  <tr>{['Mascota', 'Propietario', 'Lote', 'Estado', '¿Le llegó?', 'PDF enviado', 'Fecha'].map(h => (
                    <th key={h} className="text-left px-4 py-3 font-semibold text-gray-500 text-[11px] uppercase tracking-wide">{h}</th>
                  ))}</tr>
                </thead>
                <tbody>
                  {historialFiltrado.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-[13px] text-gray-500">Nada coincide con «{q}».</td></tr>
                  )}
                  {mesesHistorial.map(g => [
                    <tr key={`mes-${g.key}`} className="bg-gray-50 border-b" style={{ borderColor: 'rgba(30,80,40,0.1)' }}>
                      <td colSpan={7} className="px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-gray-600">
                        <span className="inline-flex items-center gap-1.5"><CalendarDays size={12} /> {g.label} · {g.entradas.length} envío{g.entradas.length !== 1 ? 's' : ''}</span>
                      </td>
                    </tr>,
                    ...g.entradas.map(e => (
                    <tr key={e.id} className="border-b hover:bg-gray-50" style={{ borderColor: 'rgba(30,80,40,0.06)' }}>
                      <td className="px-4 py-3 font-semibold text-gray-900">
                        <span className="flex items-center gap-1.5 flex-wrap">{e.mascota_nombre || '-'}{e.es_alcaldia && <ChipAlcaldia />}</span>
                      </td>
                      <td className="px-4 py-3 text-gray-600">{e.propietario_nombre || '-'}</td>
                      <td className="px-4 py-3 text-gray-500">{e.numero_lote || '-'}</td>
                      <td className="px-4 py-3">
                        {e.estado === 'ENVIADO'
                          ? <span className="flex items-center gap-1 text-green-700 font-medium text-[11px]"><CheckCircle2 size={11} /> {e.es_reenvio ? 'Reenviado' : 'Enviado'}</span>
                          : <span className="flex items-center gap-1 text-red-600 font-medium text-[11px]"><XCircle size={11} /> Error</span>}
                      </td>
                      <td className="px-4 py-3">
                        {e.estado === 'ENVIADO'
                          ? <AcuseMeta envio={e} conAcuse={historialConAcuse} />
                          : <span className="text-[10px] text-red-600 max-w-[220px] truncate inline-block" title={e.error || ''}>{e.error || '-'}</span>}
                      </td>
                      <td className="px-4 py-3">
                        {e.pdf_url
                          ? <a href={e.pdf_url} target="_blank" rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:underline">
                              <ExternalLink size={11} /> Ver PDF
                            </a>
                          : <span className="text-[11px] text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-gray-500">{fmtDateTime(e.created_at)}</td>
                    </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      {/* Modal reenvío (exige motivo — criterio #7) */}
      {reenvio && (
        <Modal open onClose={() => setReenvio(null)} title={`Reenviar a ${reenvio.item.propietario_nombre}`}>
          <div className="space-y-4">
            <div className="rounded-xl p-3 bg-amber-50 border border-amber-200 text-[12px] text-amber-800">
              El reenvío queda auditado. Indica el motivo (obligatorio).
            </div>
            <Textarea value={motivoReenvio} onChange={e => setMotivoReenvio(e.target.value)} rows={2}
              placeholder="Ej: el cliente no recibió el primer mensaje / número corregido…" />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReenvio(null)}>Cancelar</Button>
              <Button disabled={!motivoReenvio.trim() || saving} onClick={confirmarReenvio}>
                <RefreshCw size={13} /> Reenviar
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
