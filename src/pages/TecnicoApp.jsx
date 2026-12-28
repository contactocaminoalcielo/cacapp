import { useState, useEffect, useRef, useCallback, Component } from 'react'
import { Link } from 'react-router-dom'
import { useLecturaSerial } from '@/lib/useLecturaSerial'
import { sondearVisible } from '@/lib/sondeos'
import { agruparRefresco } from '@/lib/realtime'
import { db, dbIn, dbTodo } from '@/lib/supabase'
import { FECHA_CORTE } from '@/lib/constants'
import { petEmoji, fmt, waLink, calcularEstadoVet, hoyLocalISO, parseDate } from '@/lib/utils'
import { useAuth } from '@/contexts/AuthContext'
import { getRoleConfig } from '@/lib/roles'
import { crearNotificacion } from '@/lib/notificaciones'
import {
  Phone, MapPin, Clock, CheckCircle, LogOut, Bell,
  Truck, Package, RefreshCw, CreditCard, Camera, Check,
  AlertCircle, X, Snowflake, Weight, MessageSquare, Send,
  FileText, ChevronDown, ChevronUp, History, Download, Pen,
  Plus, Trash2, Upload as UploadIcon, Receipt, Wallet, Search,
  Calendar, Wand2,
} from 'lucide-react'
import { enviarWhatsApp, LINEAS_WHATSAPP } from '@/lib/whatsapp'
import { stashPut, stashDelete, stashGetByPrefix } from '@/lib/pendingUploads'
import { compressImage } from '@/lib/imageUtils'
import { conLimite } from '@/lib/esperas'
import { aplicarRecalculoPorPeso, planComisiona, comisionInconsistente, COLS_CONSISTENCIA_COMISION } from '@/lib/precios'
import { desgloseReciboTecnico } from '@/lib/reciboDesglose'
import { registrarIngresoCuartoFrio } from '@/lib/cuartoFrio'
import { orbitApi } from '@/lib/orbitApi'
import { completarEntregaCompra } from '@/lib/comprasRecordatorios'
import { EMPRESA } from '@/lib/reciboPdf'
import { cargarPagoServicios, cargarPagoServicio } from '@/lib/pagoAdicionales'
import TrasladosTecnico from '@/components/tecnico/TrasladosTecnico'
import { cargarTrasladosTecnico } from '@/lib/traslados'
import { PagoTag } from '@/components/produccion/PagoAdicional'
import { calcularEstadoPago, insertarNovedadPago } from '@/lib/servicios'
import {
  TIPOS_INGRESO, validarIngreso, valorNumerico, exigeSoporte, etiquetaTipoIngreso,
  puedeAnularIngreso, esFilaIngreso, resumenIngresosCuadre, recogidoServiciosCuadre,
  advertenciaIngreso, carpetaSoporteIngreso,
} from '@/lib/ingresosAdicionales'
import {
  listarIngresosTecnico, registrarIngresoAdicional, anularIngresoAdicional, abrirSoporteIngreso,
} from '@/lib/ingresosAdicionalesApi'
import { BuscadorReferencia, ChipEstadoIngreso, referenciaIngreso } from '@/components/finanzas/IngresosAdicionales'

const POLL = 30_000
// Contadores de pestañas y pool de entregas: se refrescan tras una acción del
// técnico o, como mucho, cada tanto. Cada 30 s era pagar 4 viajes (uno de 270 ms)
// por números que casi nunca cambian solos.
const BADGES_MS = 5 * 60_000

// Aviso "ve a cuadrar cuentas": a partir de estos servicios acumulados sin
// cuadrar (regla David 2026-07-22). El conteo lo hace la RPC de la migración
// 071, con la misma regla del cuadre: cuenta hasta que el cuadre se CIERRA.
const UMBRAL_CUADRAR = 40
// Línea de coordinación a la que el técnico pide la cita para cuadrar.
const WA_COORDINACION = '3132666356'

// ─── ERROR BOUNDARY — evita pantalla en blanco si ReciboForm lanza ─────
class ReciboErrorBoundary extends Component {
  state = { hasError: false, message: '' }
  static getDerivedStateFromError(e) { return { hasError: true, message: e?.message || '' } }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 16, background: '#FEF2F2', borderRadius: 12, border: '1px solid #FECACA', color: '#991B1B', fontSize: 13 }}>
          <strong>Error al mostrar el recibo.</strong> Recarga la página o contacta soporte.
          {this.state.message ? <div style={{ fontSize: 11, marginTop: 4, color: '#DC2626' }}>{this.state.message}</div> : null}
        </div>
      )
    }
    return this.props.children
  }
}

// ─── DIRECCIÓN NAVEGABLE ───────────────────────────────────────────────
function DireccionLink({ direccion, barrio, ciudad }) {
  const [open, setOpen] = useState(false)
  if (!direccion) return null

  const texto = [direccion, barrio, ciudad].filter(Boolean).join(', ')
  const query = encodeURIComponent(texto + ', Colombia')
  const gmUrl   = `https://www.google.com/maps/search/?api=1&query=${query}`
  const wazeUrl = `https://waze.com/ul?q=${query}&navigate=yes`

  return (
    <>
      <button onClick={() => setOpen(true)}
        className="flex items-start gap-2 w-full text-left active:opacity-70 transition-opacity">
        <MapPin size={13} className="text-gray-400 mt-0.5 flex-shrink-0" />
        <p className="text-xs leading-tight" style={{ color: '#2563EB', textDecoration: 'underline', textDecorationStyle: 'dotted' }}>
          {direccion}{barrio ? `, ${barrio}` : ''}
          {ciudad ? <span className="font-semibold"> · {ciudad}</span> : ''}
        </p>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'rgba(11,29,79,0.55)' }} onClick={() => setOpen(false)}>
          <div className="bg-white rounded-t-3xl px-5 pt-4 pb-10"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4" />
            <p className="text-xs text-gray-500 mb-1 font-medium">Navegar a</p>
            <p className="text-sm font-semibold text-gray-800 mb-5 leading-tight">{texto}</p>

            <div className="grid grid-cols-2 gap-3">
              <a href={gmUrl} target="_blank" rel="noreferrer"
                onClick={() => setOpen(false)}
                className="flex flex-col items-center gap-2 py-5 rounded-2xl transition-all active:scale-95"
                style={{ background: '#EFF6FF', border: '1.5px solid #BFDBFE' }}>
                <span className="text-3xl">🗺</span>
                <span className="text-sm font-bold" style={{ color: '#1D4ED8' }}>Google Maps</span>
              </a>
              <a href={wazeUrl} target="_blank" rel="noreferrer"
                onClick={() => setOpen(false)}
                className="flex flex-col items-center gap-2 py-5 rounded-2xl transition-all active:scale-95"
                style={{ background: '#F0FDF4', border: '1.5px solid #86EFAC' }}>
                <span className="text-3xl">🚗</span>
                <span className="text-sm font-bold" style={{ color: '#15803D' }}>Waze</span>
              </a>
            </div>

            <button onClick={() => setOpen(false)}
              className="w-full mt-3 py-3 rounded-2xl text-sm font-medium text-gray-500"
              style={{ background: '#F3F4F6' }}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </>
  )
}

// ─── SONIDO ────────────────────────────────────────────────────────────
function playNotifSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    ;[880, 1100, 880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator(); const gain = ctx.createGain()
      osc.connect(gain); gain.connect(ctx.destination)
      osc.type = 'sine'; osc.frequency.value = freq
      const t = ctx.currentTime + i * 0.15
      gain.gain.setValueAtTime(0.25, t)
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12)
      osc.start(t); osc.stop(t + 0.12)
    })
  } catch {}
}

// ─── PIN SCREEN ────────────────────────────────────────────────────────
function PINScreen({ onAuth }) {
  const [pin, setPin]   = useState('')
  const [err, setErr]   = useState('')
  const [busy, setBusy] = useState(false)

  async function verificar(p) {
    setBusy(true); setErr('')
    try {
      const { data, error } = await db.from('personal')
        .select('id, nombre, apellido, cedula, tipo_vehiculo').eq('activo', true)
      if (error) throw error
      const found = (data || []).find(x =>
        String(x.cedula || '').replace(/\D/g, '').slice(-4).padStart(4, '0') === p
      )
      if (found) onAuth(found)
      else { setErr('PIN incorrecto. Intenta de nuevo.'); setPin('') }
    } catch { setErr('Error de conexión'); setPin('') }
    finally { setBusy(false) }
  }

  function tap(d) {
    if (busy) return
    if (d === '⌫') { setPin(p => p.slice(0, -1)); setErr(''); return }
    if (pin.length >= 4) return
    const next = pin + d; setPin(next); setErr('')
    if (next.length === 4) verificar(next)
  }

  const PAD = ['1','2','3','4','5','6','7','8','9',null,'0','⌫']

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4"
      style={{ background: 'linear-gradient(160deg, #0B1D4F 0%, #111a0b 100%)' }}>
      <div className="mb-10 text-center select-none">
        <div className="text-5xl mb-3">🐾</div>
        <div className="text-white font-bold text-2xl tracking-tight">Camino al Cielo</div>
        <div className="text-sm font-semibold mt-1 opacity-90" style={{ color: '#C4A87A' }}>Portal del técnico</div>
      </div>
      <div className="bg-white rounded-3xl p-8 w-full max-w-xs shadow-2xl">
        <div className="flex justify-center gap-5 mb-7">
          {[0,1,2,3].map(i => (
            <div key={i} className="transition-all duration-150" style={{
              width: 14, height: 14, borderRadius: '50%',
              background: i < pin.length ? '#1A5CD8' : 'transparent',
              border: `2px solid ${i < pin.length ? '#1A5CD8' : '#D1D5DB'}`,
              transform: i < pin.length ? 'scale(1.25)' : 'scale(1)',
            }} />
          ))}
        </div>
        {err  && <p className="text-center text-red-500 text-sm font-medium mb-3">{err}</p>}
        {busy && <p className="text-center text-sm mb-3" style={{ color: '#1A5CD8' }}>Verificando…</p>}
        <div className="grid grid-cols-3 gap-3">
          {PAD.map((d, i) => d === null ? <div key={i} /> : (
            <button key={i} onClick={() => tap(d)} disabled={busy}
              className="select-none transition-all duration-100 active:scale-90 rounded-2xl font-bold"
              style={{ height: 56, background: d === '⌫' ? '#F3F4F6' : '#F9FAFB',
                color: d === '⌫' ? '#6B7280' : '#111827', fontSize: d === '⌫' ? 18 : 22 }}>
              {d}
            </button>
          ))}
        </div>
        <p className="text-center text-[11px] text-gray-400 mt-6 leading-tight">
          Ingresa los últimos 4 dígitos<br />de tu número de cédula
        </p>
      </div>
    </div>
  )
}

// ─── BOTTOM SHEET: CONFIRMAR HORA ──────────────────────────────────────
function ConfirmarHoraSheet({ svc, onConfirm, onClose }) {
  const now = new Date()
  const defaultHora = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`
  const [hora, setHora]     = useState(defaultHora)
  const [saving, setSaving] = useState(false)

  async function confirmar() {
    setSaving(true)
    try { await onConfirm(svc, hora) } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ background: 'rgba(11,29,79,0.58)' }} onClick={onClose}>
      <div className="bg-white rounded-t-3xl px-6 pt-4 pb-10 shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-5" />
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-bold text-gray-900">Confirmar hora de llegada</h3>
          <button onClick={onClose} className="p-1 text-gray-400"><X size={18} /></button>
        </div>
        <p className="text-sm text-gray-500 mb-6">
          ¿A qué hora llegarás a recoger a <span className="font-semibold text-gray-700">{svc.mascotas?.nombre}</span>?
        </p>
        <div className="flex justify-center mb-6">
          <input type="time" value={hora} onChange={e => setHora(e.target.value)}
            className="text-5xl font-extrabold text-center border-0 outline-none bg-transparent"
            style={{ color: '#1A5CD8', width: 180 }} />
        </div>
        {svc.direccion_recogida && (
          <div className="flex items-center gap-2 mb-6 px-4 py-3 rounded-xl" style={{ background: '#F0FDF4' }}>
            <MapPin size={14} style={{ color: '#1A5CD8', flexShrink: 0 }} />
            <span className="text-sm text-gray-700">{svc.direccion_recogida}{svc.ciudad_recogida ? `, ${svc.ciudad_recogida}` : ''}</span>
          </div>
        )}
        <button onClick={confirmar} disabled={saving}
          className="w-full py-4 rounded-2xl text-base font-bold disabled:opacity-60 transition-all active:scale-98"
          style={{ background: '#1A5CD8', color: '#fff' }}>
          {saving ? 'Iniciando ruta…' : '🚐 Iniciar ruta'}
        </button>
      </div>
    </div>
  )
}

// ─── FOTO EVIDENCIA (reutilizable) ─────────────────────────────────────
// Comprime una imagen antes de subirla (máx 1200px, calidad 0.82)
// Lee ancho/alto sin decodificar la imagen completa (solo parsea cabeceras)


// En red móvil un fetch puede colgarse sin error: sin timeout el spinner
// "Subiendo…" queda infinito y el técnico no sabe si guardó. Al vencerse,
// se muestra error y el archivo sigue en el stash para reintentar.
const SUBIDA_TIMEOUT_MS = 60000
// El aviso a la vet no es un paso del técnico: si tarda, se sigue sin él.
const AVISO_VET_TIMEOUT_MS = 15000
function conTimeout(promise, msg) {
  return conLimite(promise, SUBIDA_TIMEOUT_MS, msg)
}

// La señal móvil falla y se recupera: reintentamos unas pocas veces con espera
// creciente para que el técnico NO tenga que tocar 3 veces hasta que "quede".
async function conReintentos(fn, intentos = 3) {
  let ultimoErr
  for (let i = 0; i < intentos; i++) {
    try { return await fn(i) }
    catch (e) {
      ultimoErr = e
      if (i < intentos - 1) await new Promise(r => setTimeout(r, 700 * (i + 1)))
    }
  }
  throw ultimoErr
}

// Detector de reinicio por galería: Android puede matar la PWA mientras el
// picker está abierto (falta de RAM del teléfono — ningún código JS lo evita).
// Se marca antes de abrir el picker y se limpia cuando el archivo llega; si al
// montar la app la marca sigue ahí y es reciente, la app se reinició en medio.
const PICKER_FLAG = 'orbit_picker_abierto'
function marcarPickerAbierto()  { try { localStorage.setItem(PICKER_FLAG, String(Date.now())) } catch (_) {} }
function limpiarPickerAbierto() { try { localStorage.removeItem(PICKER_FLAG) } catch (_) {} }

// Validación de archivos a subir SIN decodificar la imagen (cero riesgo de RAM).
// HEIC/HEIF se rechaza con mensaje claro: Chrome Android no lo decodifica y
// el fallo sería silencioso.
const MAX_SUBIDA_MB = 25
const MIME_POR_EXT  = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' }
const EXT_POR_MIME  = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' }

function validarArchivo(file, { permitirPdf = false } = {}) {
  const nombre    = (file.name || '').toLowerCase()
  const extNombre = nombre.includes('.') ? nombre.split('.').pop() : ''
  const mime      = file.type || MIME_POR_EXT[extNombre] || ''
  if (/hei[cf]/.test(mime) || ['heic', 'heif'].includes(extNombre)) {
    return { error: 'Formato HEIC no soportado. Configura la cámara en modo "Más compatible" (JPG) o reenvía la foto por WhatsApp y sube esa copia.' }
  }
  const esPdf = mime === 'application/pdf'
  if (esPdf && !permitirPdf) return { error: 'Aquí solo se permiten imágenes (JPG, PNG o WEBP).' }
  if (!esPdf && !mime.startsWith('image/')) {
    return { error: `Formato no permitido. Usa JPG, PNG, WEBP${permitirPdf ? ' o PDF' : ''}.` }
  }
  if (file.size > MAX_SUBIDA_MB * 1024 * 1024) {
    return { error: `El archivo supera los ${MAX_SUBIDA_MB} MB permitidos.` }
  }
  const ext = EXT_POR_MIME[mime] || extNombre || mime.split('/')[1] || 'bin'
  return { mime, ext, esPdf }
}

function FotoEvidencia({ storagePath, dbSave, fotoUrl, onFotoUploaded, comprimir = true, label = 'Foto de la mascota', sublabel = 'Evidencia de recogida' }) {
  const [uploading, setUploading] = useState(false)
  const [pasoSubida, setPasoSubida] = useState('Preparando foto…')
  const subidaEnCurso = useRef(false)
  const [err, setErr]             = useState('')
  const cameraRef                 = useRef()
  const galeriaRef                = useRef()
  const stashKey                  = `foto_${storagePath}`

  // Recovery: si Chrome mató el renderer durante la subida, reanudar al montar
  useEffect(() => {
    if (fotoUrl) return
    ;(async () => {
      const pendientes = await stashGetByPrefix(stashKey)
      if (pendientes.length > 0 && pendientes[0].blob) {
        subirFoto(pendientes[0].blob, { recuperado: true })
      }
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function subirFoto(file, { recuperado = false } = {}) {
    if (subidaEnCurso.current) return
    const val = validarArchivo(file)
    if (val.error) {
      setErr(val.error)
      if (cameraRef.current)  cameraRef.current.value  = ''
      if (galeriaRef.current) galeriaRef.current.value = ''
      return
    }
    subidaEnCurso.current = true
    setUploading(true); setErr('')
    setPasoSubida('Preparando foto…')
    try {
      if (!recuperado) await stashPut(stashKey, file)
      setPasoSubida('Verificando conexión…')
      // Asegura un token vigente antes de subir: si expiró por inactividad,
      // supabase lo refresca aquí y evita que la 1ª subida falle por token vencido.
      const { data: sesion, error: sesionError } = await conLimite(db.auth.getSession(), 35000, 'No se pudo verificar la sesión. Revisa la conexión y reintenta.')
      if (sesionError) throw sesionError
      if (!sesion?.session) throw new Error('La sesión terminó. Ingresa de nuevo para subir la foto.')
      // comprimir=false (cuarto frío): subir el original sin decodificar —
      // la rama createImageBitmap/canvas es la que falla desde galería Android
      setPasoSubida('Preparando imagen…')
      const body = comprimir ? await compressImage(file) : file
      const formato = body === file ? val : { mime: body.type || 'image/jpeg', ext: 'jpg' }
      // Subida con reintentos: cada intento usa una ruta única (no choca si una
      // subida previa quedó a medias) y un timeout para no colgarse.
      const publicUrl = await conReintentos(async intento => {
        setPasoSubida(intento ? `Reintentando subida (${intento + 1} de 3)…` : 'Subiendo foto…')
        const path = `${storagePath}/${crypto.randomUUID()}.${formato.ext}`
        const { data, error: upErr } = await conTimeout(
          db.storage.from('evidencias').upload(path, body, { upsert: false, contentType: formato.mime }),
          'La subida tardó demasiado — revisa la señal y reintenta'
        )
        if (upErr) throw upErr
        return db.storage.from('evidencias').getPublicUrl(data.path).data.publicUrl
      })
      if (dbSave) {
        setPasoSubida('Guardando foto en el servicio…')
        await conReintentos(async () => {
          const { error: dbErr } = await db.from(dbSave.table)
            .update({ [dbSave.column]: publicUrl }).eq('id', dbSave.id)
          if (dbErr) throw dbErr
        })
      }
      onFotoUploaded(publicUrl)
      await stashDelete(stashKey)
    } catch (e) {
      setErr(e.message || 'Error al subir foto')
    } finally {
      subidaEnCurso.current = false
      setUploading(false)
      if (cameraRef.current)  cameraRef.current.value  = ''
      if (galeriaRef.current) galeriaRef.current.value = ''
    }
  }

  async function handleFile(e) {
    limpiarPickerAbierto()
    const file = e.target.files?.[0]
    if (!file) return
    await subirFoto(file)
  }

  return (
    <div className="mb-4">
      <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Foto de evidencia</div>

      {/* Input cámara */}
      <input type="file" accept="image/*" capture="environment"
        ref={cameraRef} onChange={handleFile} className="hidden" />
      {/* Input galería / archivos */}
      <input type="file" accept="image/*"
        ref={galeriaRef} onChange={handleFile} className="hidden" />

      {fotoUrl ? (
        <div className="relative rounded-2xl overflow-hidden">
          <img src={fotoUrl} alt="Evidencia" className="w-full h-44 object-cover" />
          <div className="absolute inset-0 flex flex-col justify-end p-3"
            style={{ background: 'linear-gradient(transparent, rgba(0,0,0,0.5))' }}>
            <div className="flex items-center justify-between">
              <span className="text-white text-xs font-semibold flex items-center gap-1">
                <CheckCircle size={12} /> Foto guardada
              </span>
              <div className="flex gap-2">
                <button onClick={() => { marcarPickerAbierto(); cameraRef.current?.click() }}
                  className="text-white text-xs font-medium px-2 py-1 rounded-full"
                  style={{ background: 'rgba(255,255,255,0.25)' }}>
                  📷 Cámara
                </button>
                <button onClick={() => { marcarPickerAbierto(); galeriaRef.current?.click() }}
                  className="text-white text-xs font-medium px-2 py-1 rounded-full"
                  style={{ background: 'rgba(255,255,255,0.25)' }}>
                  🖼 Galería
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : uploading ? (
        <div className="w-full py-8 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2"
          style={{ borderColor: '#D1D5DB', background: '#FAFAFA' }}>
          <div className="spinner" style={{ width: 28, height: 28 }} />
          <span role="status" className="text-sm text-gray-500">{pasoSubida}</span>
        </div>
      ) : (
        <div>
          <p className="text-xs text-gray-500 mb-2 text-center">{label} · <span className="text-gray-400">{sublabel}</span></p>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => { marcarPickerAbierto(); cameraRef.current?.click() }}
              className="py-5 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2 transition-all active:scale-95"
              style={{ borderColor: '#D1D5DB', background: '#FAFAFA' }}>
              <Camera size={28} className="text-gray-400" />
              <span className="text-sm font-semibold text-gray-600">Cámara</span>
            </button>
            <button onClick={() => { marcarPickerAbierto(); galeriaRef.current?.click() }}
              className="py-5 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2 transition-all active:scale-95"
              style={{ borderColor: '#D1D5DB', background: '#FAFAFA' }}>
              <span className="text-2xl">🖼</span>
              <span className="text-sm font-semibold text-gray-600">Galería</span>
            </button>
          </div>
        </div>
      )}
      {err && <p className="text-xs text-red-500 mt-1.5 flex items-center gap-1"><AlertCircle size={11} /> {err}</p>}
    </div>
  )
}

// ─── COMENTARIOS DEL PROCESO ───────────────────────────────────────────
function ComentariosSection({ servicioId, personalId }) {
  const [lista, setLista]     = useState([])
  const [texto, setTexto]     = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving]   = useState(false)

  useEffect(() => { if (servicioId) cargar() }, [servicioId])

  async function cargar() {
    setLoading(true)
    const { data } = await db.from('novedades_servicio')
      .select('id, tipo_novedad, descripcion, valor_ajuste, created_at, personal:registrado_por(nombre, apellido)')
      .eq('servicio_id', servicioId)
      .in('tipo_novedad', ['NOTA', 'PAGO_RECIBIDO'])
      .order('created_at', { ascending: true })
    setLista(data || [])
    setLoading(false)
  }

  async function enviar() {
    if (!texto.trim()) return
    setSaving(true)
    try {
      await db.from('novedades_servicio').insert({
        servicio_id: servicioId,
        tipo_novedad: 'NOTA',
        descripcion: texto.trim(),
        registrado_por: personalId || null,
      })
      setTexto('')
      await cargar()
    } finally { setSaving(false) }
  }

  function fmtFecha(ts) {
    if (!ts) return ''
    return new Date(ts).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })
  }

  return (
    <div className="mt-4 pt-3" style={{ borderTop: '1px solid #F0F0F0' }}>
      <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-1.5">
        <MessageSquare size={11} /> Comentarios del proceso
      </div>
      {loading ? (
        <p className="text-xs text-gray-400 py-2 text-center">Cargando…</p>
      ) : lista.length === 0 ? (
        <p className="text-xs text-gray-400 py-2 text-center">Sin comentarios aún</p>
      ) : (
        <div className="space-y-2 mb-3">
          {lista.map(c => (
            <div key={c.id} className="rounded-xl px-3 py-2"
              style={{
                background: c.tipo_novedad === 'PAGO_RECIBIDO' ? '#F0FDF4' : '#F9FAFB',
                border: `1px solid ${c.tipo_novedad === 'PAGO_RECIBIDO' ? '#86EFAC' : '#E5E7EB'}`,
              }}>
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="text-[11px] font-semibold text-gray-700">
                  {c.personal ? `${c.personal.nombre} ${c.personal.apellido}` : 'Sistema'}
                </span>
                <span className="text-[10px] text-gray-400 flex-shrink-0">{fmtFecha(c.created_at)}</span>
              </div>
              <p className="text-xs text-gray-600 leading-relaxed">{c.descripcion}</p>
              {c.valor_ajuste != null && (
                <p className="text-xs font-bold mt-0.5" style={{ color: '#15803D' }}>💰 {fmt(c.valor_ajuste)}</p>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input type="text" value={texto} onChange={e => setTexto(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar() } }}
          placeholder="Escribe un comentario…"
          className="flex-1 px-3 py-2 rounded-xl border text-sm outline-none"
          style={{ borderColor: '#E5E7EB', background: '#FAFAFA' }} />
        <button onClick={enviar} disabled={saving || !texto.trim()}
          className="px-3 py-2 rounded-xl font-bold text-sm flex items-center gap-1.5 disabled:opacity-40 transition-all active:scale-95"
          style={{ background: '#1A5CD8', color: '#fff' }}>
          <Send size={13} />
        </button>
      </div>
    </div>
  )
}

// ─── CHECKLIST RECOGIDA ────────────────────────────────────────────────
function Checklist({ svc, fotoUrl, checked, onChange }) {
  const items = [
    { id: 'id_ok',  emoji: '🪪', label: 'Identidad de la mascota verificada' },
    { id: 'foto_ok',emoji: '📸', label: 'Foto de evidencia tomada', auto: !!fotoUrl },
    { id: 'rec_ok', emoji: '📦', label: 'Recordatorio básico entregado al cliente' },
  ]
  // Este servicio lleva eutanasia DENTRO de su precio: hay que preguntar en el
  // sitio si el doctor ya la cobró. No bloquea la recogida —la decisión con
  // efecto sobre la plata se toma en el recibo, y ahí sí es obligatoria—, pero
  // el técnico tiene que enterarse ANTES de despedirse de la familia.
  const valorEutanasia = Number(svc?.valor_eutanasia) || 0
  return (
    <div className="mb-4">
      {valorEutanasia > 0 && (
        <div className="mb-3 rounded-xl px-3 py-2.5 flex items-start gap-2"
          style={{ background: '#FFF1F2', border: '1.5px solid #FECDD3' }}>
          <span className="text-[15px] leading-none mt-0.5">🕊️</span>
          <div>
            <div className="text-[12px] font-bold" style={{ color: '#9F1239' }}>
              Este servicio incluye eutanasia — {fmt(valorEutanasia)}
            </div>
            <div className="text-[11px] leading-snug" style={{ color: '#9F1239', opacity: 0.85 }}>
              Pregúntale a la familia si ya se la pagó al doctor. Al generar el recibo
              vas a tener que decir quién la cobró.
            </div>
          </div>
        </div>
      )}
      <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Checklist antes de completar</div>
      <div className="space-y-2">
        {items.map(item => {
          const done = item.auto || checked.includes(item.id)
          return (
            <button key={item.id} onClick={() => !item.auto && onChange(item.id)}
              disabled={item.auto}
              className="w-full flex items-center gap-3 p-3 rounded-xl transition-all active:scale-98 text-left"
              style={{
                background: done ? '#F0FDF4' : '#F9FAFB',
                border: `1.5px solid ${done ? '#86EFAC' : '#E5E7EB'}`,
              }}>
              <div className="w-6 h-6 rounded-full flex-shrink-0 flex items-center justify-center"
                style={{ background: done ? '#22C55E' : '#E5E7EB' }}>
                {done && <Check size={13} className="text-white" />}
              </div>
              <span className="text-sm font-medium" style={{ color: done ? '#166534' : '#374151' }}>
                {item.emoji} {item.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

// ─── REGISTRO CUARTO FRÍO ──────────────────────────────────────────────
const NEVERAS_DEFAULT = ['N1','N2','N3','N4','N5','N6']

function RegistroCuartoFrio({ svc, onCompletar, neverasList = NEVERAS_DEFAULT }) {
  const cf = svc.cuarto_frio_data || null
  // La foto ya subida debe sobrevivir reinicios de la PWA (Android mata el
  // renderer al abrir la galería) y cambios de tab: se resiembra desde la DB
  // (cuarto_frio.foto_pesaje_url, vía dbSave) o desde localStorage si aún no
  // existe la fila de cuarto_frio.
  const FOTO_LS_KEY = `cf_foto_${svc.id}`
  const [peso, setPeso]               = useState(String(svc.mascotas?.peso_kg || ''))
  const [nevera, setNevera]           = useState('')
  const [neveraCustom, setNeveraCustom] = useState(false)
  const [fotoUrl, setFotoUrl]         = useState(() => {
    if (cf?.foto_pesaje_url) return cf.foto_pesaje_url
    try { return localStorage.getItem(FOTO_LS_KEY) || null } catch (_) { return null }
  })
  const [saving, setSaving]           = useState(false)
  const [err, setErr]                 = useState('')

  const canConfirm = !!fotoUrl && !!nevera.trim() && !!peso

  function fotoSubida(url) {
    setFotoUrl(url)
    try { localStorage.setItem(FOTO_LS_KEY, url) } catch (_) {}
  }

  async function confirmar() {
    setSaving(true); setErr('')
    try {
      await onCompletar(svc, { cfId: cf?.id, peso, nevera: nevera.trim(), fotoUrl })
      try { localStorage.removeItem(FOTO_LS_KEY) } catch (_) {}
    }
    catch (e) { setErr(e.message || 'Error al guardar') }
    finally { setSaving(false) }
  }

  return (
    <div className="mt-2">
      {/* Banner */}
      <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-4 text-sm font-semibold"
        style={{ background: '#EEF3FB', color: '#1D4ED8', border: '1px solid #BFDBFE' }}>
        <Snowflake size={15} style={{ flexShrink: 0 }} /> Registrar ingreso al cuarto frío
      </div>

      {/* Foto pesaje — comprimida con el camino seguro para OOM (createImageBitmap
          + resizeWidth, igual que la foto de la mascota que "nunca falla"). Subir
          el original colgaba la subida en la señal débil del cuarto frío. */}
      <FotoEvidencia
        storagePath={cf?.id ? `cuarto_frio/${cf.id}` : `cuarto_frio/temp_${svc.id}`}
        dbSave={cf?.id ? { table: 'cuarto_frio', column: 'foto_pesaje_url', id: cf.id } : null}
        fotoUrl={fotoUrl}
        onFotoUploaded={fotoSubida}
        label="Foto de la báscula / pesaje"
        sublabel="Toma una foto del peso en báscula"
      />

      {/* Peso real */}
      <div className="mb-4">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-1.5">
          <Weight size={11} /> Peso real en báscula (kg)
        </div>
        <input type="text" inputMode="decimal"
          value={peso} onChange={e => setPeso(e.target.value.replace(',', '.'))}
          placeholder={svc.mascotas?.peso_kg ? `Registrado: ${svc.mascotas.peso_kg} kg` : 'Ej: 28.5'}
          className="w-full text-2xl font-extrabold px-4 py-3 rounded-xl border-2 outline-none"
          style={{ borderColor: peso ? '#1A5CD8' : '#E5E7EB', color: '#111827' }} />
        {svc.mascotas?.peso_kg && (
          <p className="text-[11px] text-gray-400 mt-1 ml-1">Peso al registro: {svc.mascotas.peso_kg} kg</p>
        )}
      </div>

      {/* Nevera */}
      <div className="mb-4">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Nevera</div>
        {!neveraCustom ? (
          <>
            <div className="grid grid-cols-3 gap-2 mb-2">
              {neverasList.map(n => (
                <button key={n} onClick={() => setNevera(n)}
                  className="py-3.5 rounded-xl text-base font-bold transition-all active:scale-95"
                  style={{
                    background: nevera === n ? '#1D4ED8' : '#F9FAFB',
                    color: nevera === n ? '#fff' : '#374151',
                    border: `1.5px solid ${nevera === n ? '#1D4ED8' : '#E5E7EB'}`,
                  }}>
                  {n}
                </button>
              ))}
            </div>
            <button onClick={() => setNeveraCustom(true)}
              className="text-xs font-medium underline" style={{ color: '#6B7280' }}>
              Otra nevera…
            </button>
          </>
        ) : (
          <div className="flex gap-2">
            <input type="text" value={nevera} onChange={e => setNevera(e.target.value)}
              placeholder="Código de nevera" autoFocus
              className="flex-1 px-4 py-3 rounded-xl border-2 outline-none font-semibold"
              style={{ borderColor: nevera ? '#1D4ED8' : '#E5E7EB' }} />
            <button onClick={() => { setNeveraCustom(false); setNevera('') }}
              className="px-3 rounded-xl border-2 border-gray-200 text-gray-400">
              <X size={16} />
            </button>
          </div>
        )}
      </div>


{err && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#FEE2E2', color: '#991B1B' }}>
          <AlertCircle size={13} /> {err}
        </div>
      )}

      <button onClick={confirmar} disabled={!canConfirm || saving}
        className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-50"
        style={{ background: canConfirm ? '#1D4ED8' : '#9CA3AF', color: '#fff' }}>
        {saving ? 'Guardando…' : canConfirm ? '❄️ Confirmar ingreso al cuarto frío' : 'Completa foto, nevera y posición'}
      </button>
    </div>
  )
}

// ─── CONTACTO SHEET ─────────────────────────────────────────────────────
// modal = { nombre, numero } | null
function ContactoSheet({ modal, onClose }) {
  if (!modal) return null
  const numero = String(modal.numero || '').replace(/\D/g, '')
  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end"
      style={{ background: 'rgba(11,29,79,0.50)' }}
      onClick={onClose}>
      <div className="rounded-t-3xl bg-white px-5 pt-5 pb-8 safe-area-bottom"
        onClick={e => e.stopPropagation()}>
        {/* Handle */}
        <div className="w-10 h-1 rounded-full bg-gray-200 mx-auto mb-4" />
        {/* Encabezado */}
        <p className="text-[13px] text-gray-400 text-center mb-0.5">Contactar</p>
        <p className="text-[16px] font-bold text-gray-900 text-center mb-1">{modal.nombre}</p>
        <p className="text-[13px] text-gray-500 text-center mb-5">{modal.numero}</p>
        {/* Opciones */}
        <div className="grid grid-cols-2 gap-3 mb-3">
          <a href={`tel:${numero}`} onClick={onClose}
            className="flex flex-col items-center gap-2 py-4 rounded-2xl font-bold text-white active:opacity-80 transition-opacity"
            style={{ background: '#1A5CD8' }}>
            <Phone size={22} />
            <span className="text-[13px]">Llamar</span>
          </a>
          <a href={waLink(numero)} target="_blank" rel="noreferrer" onClick={onClose}
            className="flex flex-col items-center gap-2 py-4 rounded-2xl font-bold text-white active:opacity-80 transition-opacity"
            style={{ background: '#25D366' }}>
            <MessageSquare size={22} />
            <span className="text-[13px]">WhatsApp</span>
          </a>
        </div>
        <button onClick={onClose}
          className="w-full py-3.5 rounded-2xl text-[14px] font-semibold text-gray-500"
          style={{ background: '#F3F4F6' }}>
          Cancelar
        </button>
      </div>
    </div>
  )
}

// ─── CARD RECOGIDA ──────────────────────────────────────────────────────
// Gate del paso "Confirmar llegada", leído de DB (nunca de useState): mientras
// no haya hora_llegada, el técnico no ve la foto ni el botón de completar.
// Un servicio sin fila en `recogidas` no puede sellar la hora, así que el paso
// no aplica y el flujo sigue exactamente como antes (no se bloquea al técnico).
function yaLlegoAlSitio(svc) {
  const r = svc?.recogidas?.[0]
  return !r?.id || !!r?.hora_llegada
}

// Minutos en sitio desde la llegada (solo informativo, para la card del técnico)
function minutosEnSitio(recogida) {
  if (!recogida?.fecha_llegada || !recogida?.hora_llegada) return null
  const inicio = new Date(`${recogida.fecha_llegada}T${String(recogida.hora_llegada).slice(0, 8)}`)
  if (isNaN(inicio)) return null
  const mins = Math.floor((Date.now() - inicio.getTime()) / 60000)
  return mins >= 0 ? mins : null
}

function CardRecogida({ svc, tecnico, neverasList = NEVERAS_DEFAULT, onIniciar, onConfirmarLlegada, onCompletar, onCuartoFrio, onDeclinar, onReportarProblema }) {
  const [contactoModal, setContactoModal] = useState(null)
  const [sheetOpen, setSheetOpen]         = useState(false)
  const [declinarOpen, setDeclinarOpen]   = useState(false)
  const [motivoDeclina, setMotivoDeclina] = useState('')
  const [problemaOpen, setProblemaOpen]   = useState(false)
  const [motivoProblema, setMotivoProblema] = useState('')
  const [enviandoProblema, setEnviandoProblema] = useState(false)
  const [fotoUrl, setFotoUrl]         = useState(
    svc.recogidas?.[0]?.foto_recogida_url || null
  )
  const [checked, setChecked]         = useState([])
  const [valorCobrado, setValorCobrado] = useState('')
  const [completing, setCompleting]   = useState(false)
  const [confirmandoLlegada, setConfirmandoLlegada] = useState(false)
  const [actErr, setActErr]           = useState('')

  const mascota  = svc.mascotas
  const especie  = mascota?.especies?.nombre || ''
  const emoji    = petEmoji(especie)
  const cliente  = mascota?.clientes
  const recogida = svc.recogidas?.[0]
  const cf       = svc.cuarto_frio_data || null

  const pendiente    = svc.estado === 'INGRESADO'
  const llego        = yaLlegoAlSitio(svc)
  const enCamino     = svc.estado === 'EN_RECOGIDA' && !llego
  const enSitio      = svc.estado === 'EN_RECOGIDA' &&  llego
  const enCuartoFrio = svc.estado === 'EN_CUARTO_FRIO' && !cf?.nevera_codigo

  const horaLlegada = recogida?.hora_llegada ? String(recogida.hora_llegada).slice(0, 5) : null
  const minsSitio   = minutosEnSitio(recogida)

  const itemsReq = ['id_ok']
  const checklistListo = checked.includes('id_ok') && !!fotoUrl
  // El recibo ya NO bloquea la recogida: se gestiona aparte en el tab Recibos
  const puedeCompletar = checklistListo

  function toggleCheck(id) {
    setChecked(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  async function completar() {
    setCompleting(true); setActErr('')
    try { await onCompletar(svc, recogida?.id, 0) }
    catch (e) { setActErr(e.message || 'Error al completar') }
    finally { setCompleting(false) }
  }

  async function confirmarLlegada() {
    setConfirmandoLlegada(true); setActErr('')
    try { await onConfirmarLlegada(svc, recogida?.id) }
    catch (e) { setActErr(e.message || 'Error al confirmar la llegada') }
    finally { setConfirmandoLlegada(false) }
  }

  const BADGE = {
    INGRESADO:    { bg: '#FEF3C7', color: '#92400E', label: 'Pendiente' },
    EN_RECOGIDA:  { bg: '#DBEAFE', color: '#1E40AF', label: 'En camino' },
    EN_CUARTO_FRIO:{ bg: '#EEF3FB', color: '#1D4ED8', label: 'En cuarto frío' },
  }
  const badge = enSitio
    ? { bg: '#EDE9FE', color: '#5B21B6', label: 'En sitio' }
    : (BADGE[svc.estado] || { bg: '#F3F4F6', color: '#374151', label: svc.estado })

  const borderColor = enSitio ? '#C4B5FD' : enCamino ? '#93C5FD' : enCuartoFrio ? '#BFDBFE' : '#F0F0F0'
  const borderWidth = (enCamino || enSitio || enCuartoFrio) ? 2 : 1

  return (
    <>
      {sheetOpen && (
        <ConfirmarHoraSheet svc={svc} onClose={() => setSheetOpen(false)}
          onConfirm={async (s, hora) => { await onIniciar(s, hora); setSheetOpen(false) }} />
      )}

      <div className="bg-white rounded-2xl border p-4 mb-3 shadow-sm"
        style={{ borderColor, borderWidth }}>

        {/* Header mascota */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-3">
            <span style={{ fontSize: 30 }}>{emoji}</span>
            <div>
              <div className="font-bold text-gray-900 text-base leading-tight">{mascota?.nombre || '—'}</div>
              <div className="text-xs text-gray-500">
                {especie}{mascota?.tamano ? ` · ${mascota.tamano}` : ''}{mascota?.peso_kg ? ` · ${mascota.peso_kg} kg` : ''}
              </div>
              {svc.planes?.nombre && (
                <div className="text-[11px] font-semibold mt-0.5" style={{ color: '#3D5A27' }}>
                  📦 {svc.planes.nombre}
                </div>
              )}
              {svc.fecha_ingreso && (
                <div className="text-[10px] text-gray-400 mt-0.5">
                  📅 Ingreso: {new Date(svc.fecha_ingreso + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' })}
                </div>
              )}
            </div>
          </div>
          <span className="text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0"
            style={{ background: badge.bg, color: badge.color }}>{badge.label}</span>
        </div>

        {/* Alerta horario veterinaria */}
        {recogida?.tipo_lugar === 'CLINICA_ALIADA' && svc.aliados && (() => {
          const est = calcularEstadoVet(svc.aliados.horario)
          if (!est.tieneHorario) return null
          const COLOR = { verde: { bg: '#DCFCE7', border: '#86EFAC', text: '#166534' }, naranja: { bg: '#FFF7ED', border: '#FED7AA', text: '#92400E' }, rojo: { bg: '#FEE2E2', border: '#FECACA', text: '#991B1B' } }
          const c = COLOR[est.nivel] || COLOR.rojo
          return (
            <div className="mb-3 flex items-start gap-2 px-3 py-2.5 rounded-xl text-[12px] font-semibold"
              style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.text }}>
              <span className="shrink-0">🏥</span>
              <div className="min-w-0">
                <span className="block font-bold truncate">{svc.aliados.nombre}</span>
                <span className="font-medium">{est.textoEstado}</span>
              </div>
            </div>
          )
        })()}

        {/* Monto */}

        {/* Cliente */}
        {cliente && (
          <div className="flex items-center gap-2.5 mb-2.5">
            <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-[11px] font-bold text-white"
              style={{ background: '#1A5CD8' }}>
              {(cliente.nombre?.[0] || '').toUpperCase()}{(cliente.apellido?.[0] || '').toUpperCase()}
            </div>
            <div>
              <div className="text-sm font-semibold text-gray-800 leading-tight">{cliente.nombre} {cliente.apellido}</div>
              {cliente.whatsapp && (
                <button
                  onClick={() => setContactoModal({ nombre: `${cliente.nombre} ${cliente.apellido}`.trim(), numero: cliente.whatsapp })}
                  className="text-xs font-medium flex items-center gap-1" style={{ color: '#25D366' }}>
                  <Phone size={10} /> {cliente.whatsapp}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Dirección navegable */}
        <div className="mb-2">
          <DireccionLink
            direccion={svc.direccion_recogida}
            barrio={svc.barrio_recogida}
            ciudad={svc.ciudad_recogida}
          />
        </div>

        {/* Contacto */}
        {recogida?.contacto_nombre && (
          <div className="flex items-center gap-2 mb-2">
            <Phone size={12} className="text-gray-400 flex-shrink-0" />
            <span className="text-xs text-gray-600">{recogida.contacto_nombre}</span>
            {recogida.contacto_telefono && (
              <button
                onClick={() => setContactoModal({ nombre: recogida.contacto_nombre, numero: recogida.contacto_telefono })}
                className="text-xs font-semibold ml-1" style={{ color: '#1A5CD8' }}>
                {recogida.contacto_telefono}
              </button>
            )}
          </div>
        )}

        {/* Hora */}
        {(recogida?.fecha_programada || recogida?.hora_programada) && (
          <div className="flex items-center gap-2 mb-3">
            <Clock size={12} className="text-gray-400 flex-shrink-0" />
            <span className="text-xs text-gray-600">
              {recogida.fecha_programada}{recogida.hora_programada ? ` · Llegada ${recogida.hora_programada}` : ''}
            </span>
          </div>
        )}

        {/* Indicaciones */}
        {svc.indicaciones_recogida && (
          <div className="rounded-xl px-3 py-2 text-xs mb-3"
            style={{ background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A' }}>
            📋 {svc.indicaciones_recogida}
          </div>
        )}

        {/* ── FASE 1: INICIAR RUTA ── */}
        {pendiente && (
          <div className="space-y-2">
            <button onClick={() => setSheetOpen(true)}
              className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98"
              style={{ background: '#1A5CD8', color: '#fff' }}>
              🚐 Iniciar ruta
            </button>
            <button onClick={() => setDeclinarOpen(true)}
              className="w-full py-3 rounded-2xl text-sm font-semibold transition-all active:scale-98 border"
              style={{ background: '#FEF2F2', color: '#DC2626', borderColor: '#FECACA' }}>
              ❌ No puedo aceptar este servicio
            </button>
          </div>
        )}

        {/* Modal declinar */}
        {declinarOpen && (
          <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(11,29,79,0.58)' }}
            onClick={() => setDeclinarOpen(false)}>
            <div className="bg-white rounded-t-3xl px-6 pt-4 pb-10" onClick={e => e.stopPropagation()}>
              <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-5" />
              <h3 className="text-base font-bold text-gray-900 mb-1">¿Por qué no puedes aceptar?</h3>
              <p className="text-xs text-gray-500 mb-4">El coordinador recibirá una alerta para reasignar.</p>
              <textarea
                value={motivoDeclina}
                onChange={e => setMotivoDeclina(e.target.value)}
                placeholder="Ej: No tengo disponibilidad, problema con el vehículo..."
                className="w-full border rounded-xl px-4 py-3 text-sm outline-none mb-4 resize-none"
                rows={3}
                style={{ borderColor: '#E5E7EB' }}
              />
              <button
                onClick={async () => {
                  await onDeclinar(svc, motivoDeclina)
                  setDeclinarOpen(false)
                  setMotivoDeclina('')
                }}
                className="w-full py-4 rounded-2xl text-base font-bold"
                style={{ background: '#DC2626', color: '#fff' }}>
                Enviar aviso al coordinador
              </button>
            </div>
          </div>
        )}

        {/* Modal problema en ruta */}
        {problemaOpen && (
          <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(11,29,79,0.58)' }}
            onClick={() => { if (!enviandoProblema) setProblemaOpen(false) }}>
            <div className="bg-white rounded-t-3xl px-6 pt-4 pb-10" onClick={e => e.stopPropagation()}>
              <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-5" />
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xl">⚠️</span>
                <h3 className="text-base font-bold text-gray-900">Reportar problema en ruta</h3>
              </div>
              <p className="text-xs text-gray-500 mb-1">El servicio volverá a <strong>pendiente</strong> y el coordinador recibirá una alerta urgente para reasignar.</p>
              <p className="text-xs text-amber-600 mb-4 font-medium">Tu asignación será liberada.</p>
              <textarea
                value={motivoProblema}
                onChange={e => setMotivoProblema(e.target.value)}
                placeholder="Ej: Problema mecánico, accidente, emergencia personal..."
                className="w-full border rounded-xl px-4 py-3 text-sm outline-none mb-4 resize-none"
                rows={3}
                style={{ borderColor: '#FCA5A5' }}
              />
              <div className="flex gap-3">
                <button
                  onClick={() => { setProblemaOpen(false); setMotivoProblema('') }}
                  disabled={enviandoProblema}
                  className="flex-1 py-3 rounded-2xl text-sm font-semibold border"
                  style={{ borderColor: '#E5E7EB', color: '#374151' }}>
                  Cancelar
                </button>
                <button
                  onClick={async () => {
                    setEnviandoProblema(true)
                    try {
                      await onReportarProblema(svc, motivoProblema)
                      setProblemaOpen(false)
                      setMotivoProblema('')
                    } finally {
                      setEnviandoProblema(false)
                    }
                  }}
                  disabled={enviandoProblema}
                  className="flex-1 py-3 rounded-2xl text-sm font-bold disabled:opacity-60"
                  style={{ background: '#DC2626', color: '#fff' }}>
                  {enviandoProblema ? 'Enviando…' : 'Reportar problema'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ── FASE 2: EN CAMINO — solo se puede confirmar la llegada ── */}
        {enCamino && (
          <div className="mt-2">
            <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 mb-4"
              style={{ background: '#DBEAFE' }}>
              <span className="text-sm font-semibold" style={{ color: '#1E40AF' }}>🚐 En camino a la recogida</span>
              <button
                onClick={() => setProblemaOpen(true)}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all active:scale-95"
                style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>
                ⚠️ Reportar problema
              </button>
            </div>

            <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 mb-4"
              style={{ background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
              <MapPin size={14} style={{ color: '#7C3AED', flexShrink: 0, marginTop: 1 }} />
              <span className="text-[11px] font-medium" style={{ color: '#5B21B6' }}>
                Apenas llegues al sitio, toca <strong>Confirmar llegada</strong>. Queda registrada la hora exacta —
                luego tomas la foto y generas el recibo con calma.
              </span>
            </div>

            {actErr && (
              <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
                style={{ background: '#FEE2E2', color: '#991B1B' }}>
                <AlertCircle size={13} /> {actErr}
              </div>
            )}

            <button onClick={confirmarLlegada} disabled={confirmandoLlegada}
              className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-60"
              style={{ background: '#7C3AED', color: '#fff' }}>
              {confirmandoLlegada ? 'Registrando llegada…' : '📍 Confirmar llegada'}
            </button>
          </div>
        )}

        {/* ── FASE 3: EN SITIO — foto, checklist y cierre de la recogida ── */}
        {enSitio && (
          <div className="mt-2">
            <div className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 mb-4"
              style={{ background: '#EDE9FE' }}>
              <span className="text-sm font-semibold" style={{ color: '#5B21B6' }}>
                📍 En sitio{horaLlegada ? ` desde las ${horaLlegada}` : ''}
                {minsSitio !== null && (
                  <span className="block text-[11px] font-medium mt-0.5" style={{ color: '#7C3AED' }}>
                    Llevas {minsSitio < 60 ? `${minsSitio} min` : `${Math.floor(minsSitio / 60)} h ${minsSitio % 60} min`} aquí
                  </span>
                )}
              </span>
              <button
                onClick={() => setProblemaOpen(true)}
                className="text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all active:scale-95 flex-shrink-0"
                style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}>
                ⚠️ Reportar problema
              </button>
            </div>
            <FotoEvidencia
              storagePath={recogida?.id ? `recogidas/${recogida.id}` : `recogidas/temp_${svc.id}`}
              dbSave={recogida?.id ? { table: 'recogidas', column: 'foto_recogida_url', id: recogida.id } : null}
              fotoUrl={fotoUrl}
              onFotoUploaded={setFotoUrl}
              label="Tomar foto de la mascota"
              sublabel="Evidencia de recogida"
            />
            <Checklist svc={svc} fotoUrl={fotoUrl} checked={checked} onChange={toggleCheck} />

            {/* Al completar, el técnico va directo al recibo. La mascota no
                entra al cuarto frío sin recibo generado (gate por DB). */}
            <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 mb-4"
              style={{ background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
              <Receipt size={14} style={{ color: '#7C3AED', flexShrink: 0, marginTop: 1 }} />
              <span className="text-[11px] font-medium" style={{ color: '#5B21B6' }}>
                Al completar irás directo a generar el <strong>recibo</strong>. La mascota no entra al cuarto frío sin recibo.
              </span>
            </div>

            {actErr && (
              <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
                style={{ background: '#FEE2E2', color: '#991B1B' }}>
                <AlertCircle size={13} /> {actErr}
              </div>
            )}
            <button onClick={completar} disabled={!puedeCompletar || completing}
              className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-50"
              style={{ background: puedeCompletar ? '#22C55E' : '#9CA3AF', color: '#fff' }}>
              {completing ? 'Completando…'
                : !fotoUrl ? 'Falta: foto de la mascota'
                : !checked.includes('id_ok') ? 'Falta: verificar identidad'
                : '✅ Completar recogida'}
            </button>
          </div>
        )}

        {/* EN_CUARTO_FRIO: ahora se gestiona en el tab C. Frío */}

        {/* ── COMENTARIOS ── siempre visibles */}
        <ComentariosSection servicioId={svc.id} personalId={tecnico?.id} />
      </div>

      <ContactoSheet modal={contactoModal} onClose={() => setContactoModal(null)} />
    </>
  )
}

// ─── ENTREGA DE UNA COMPRA SIN SERVICIO (migr. 204) ─────────────────────
// Una compra de recordatorios sin servicio funerario no tiene `servicios`. Se
// le arma uno «de mentiras» con lo que leen las tarjetas (mascota, cliente,
// saldo, nombre del plan) para que se vean y se cobren igual que las de un
// servicio. Lo que ESCRIBE una entrega así nunca toca `servicios`: va por el
// backend (`completarEntregaCompra`). `__compra` es la marca para bifurcar.
function entregaDeCompraComoServicio(e) {
  const c = e?.compra
  if (!e?.compra_id || !c) return e
  const items = c.compra_recordatorio_items || []
  return {
    ...e,
    __compra: c,
    // Anulada o ya entregada (coordinación la cerró a mano): ya no es tarea.
    __compraCerrada: !!c.anulada_en || (items.length > 0 && items.every(i => i.estado === 'ENTREGADO')),
    servicios: {
      id: null,
      estado: c.anulada_en ? 'CANCELADO' : 'LISTO',
      valor_total:  Number(c.total) || 0,
      valor_pagado: Number(c.valor_pagado) || 0,
      mascotas: { ...(c.mascotas || {}), clientes: c.clientes },
      planes: { nombre: `Compra CR-${c.numero} · ${items.map(i => i.nombre + (i.cantidad > 1 ? ` ×${i.cantidad}` : '')).join(', ')}` },
    },
  }
}

function MarcaCompraEntrega({ ent }) {
  // Segunda entrega de un compostaje: los recordatorios ya los tiene la familia (migr. 260).
  if (ent?.servicios?.entrega_parcial_en && !ent.es_parcial) return (
    <div className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full mb-2"
      style={{ background: '#ECFDF5', color: '#065F46', border: '1px solid #A7F3D0' }}>
      🌱 Entrega final: la planta (los recordatorios ya se entregaron)
    </div>
  )
  if (!ent?.__compra) return null
  return (
    <div className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full mb-2"
      style={{ background: '#F5F3FF', color: '#5B21B6', border: '1px dashed #7C3AED' }}>
      🛒 Compra de recordatorios CR-{ent.__compra.numero} · sin servicio funerario
    </div>
  )
}

// ─── CARD ENTREGA DISPONIBLE (pool) ─────────────────────────────────────
// Lo justo para decidir si me sirve: qué mascota, para dónde, cuándo y si hay
// plata por cobrar. El detalle completo aparece cuando ya es mía.
function CardDisponible({ ent, pago, tomando, onTomar }) {
  const mascota = ent.servicios?.mascotas
  const cliente = mascota?.clientes
  const emoji   = petEmoji(mascota?.especies?.nombre)
  // Lo que se le cobra al PROPIETARIO; el saldo de la veterinaria no (REPORTE 23-nov).
  const saldo   = !ent.__compra && pago ? pago.pendientePropietario
    : Math.max(0, (ent.servicios?.valor_total || 0) - (ent.servicios?.valor_pagado || 0))
  const zona    = [ent.barrio, ent.localidad, ent.ciudad].filter(Boolean).join(' · ')

  return (
    <div className="bg-white rounded-2xl border p-4 mb-3 shadow-sm" style={{ borderColor: ent.__compra ? '#C4B5FD' : '#C7D2FE' }}>
      <MarcaCompraEntrega ent={ent} />
      <div className="flex items-start gap-3 mb-2.5">
        <span style={{ fontSize: 26 }}>{emoji}</span>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-gray-900 text-base leading-tight">{mascota?.nombre || '—'}</div>
          <div className="text-xs text-gray-500 truncate">
            {cliente ? `${cliente.nombre} ${cliente.apellido}` : ''}
            {ent.tipo_entrega && ent.tipo_entrega !== 'DOMICILIO' ? ` · ${ent.tipo_entrega}` : ''}
          </div>
        </div>
        {saldo > 0 && (
          <span className="text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0"
            style={{ background: '#FEF3C7', color: '#92400E' }}>
            Cobrar {fmt(saldo)}
          </span>
        )}
      </div>

      <div className="text-[13px] text-gray-700 mb-1 flex items-start gap-1.5">
        <MapPin size={13} className="mt-0.5 flex-shrink-0 text-gray-400" />
        <span>{ent.direccion_entrega || 'Sin dirección registrada'}</span>
      </div>
      {zona && <div className="text-[11px] text-gray-400 mb-1 pl-[19px]">{zona}</div>}
      {ent.fecha_programada && (
        <div className="text-[11px] text-gray-500 mb-1 pl-[19px]">
          📅 Programada: {new Date(ent.fecha_programada + 'T00:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })}
        </div>
      )}
      {ent.horarios_atencion && (
        <div className="text-[11px] text-gray-500 pl-[19px]">🕐 {ent.horarios_atencion}</div>
      )}

      <button onClick={() => onTomar(ent)} disabled={tomando}
        className="w-full mt-3 py-3 rounded-2xl text-[15px] font-bold transition-all active:scale-98 disabled:opacity-60"
        style={{ background: '#4F46E5', color: '#fff' }}>
        {tomando ? 'Tomando…' : '🙋 Tomar esta entrega'}
      </button>
    </div>
  )
}

// ─── COBRO EN LA PUERTA ─────────────────────────────────────────────────
// Cuando la mascota se entrega con saldo pendiente, el mensajero recibe el
// dinero ahí mismo. Antes no tenía dónde registrarlo (solo ve el tab Entregas,
// decisión de la migración 083) y ese cobro se le contaba a mano a
// coordinación. Acá lo resuelve sin salir de la entrega.
//
// El mensajero dice CUÁNTO recibió (reporte 19-nov). Antes era todo o nada y
// registraba el saldo COMPLETO: cuando el plan estaba pendiente con la
// veterinaria y en la puerta solo se cobraba el recordatorio adicional, el
// servicio quedaba como pagado (Muñeca, HORUS, Leonidas). Si recibe menos del
// saldo, dice quién paga el resto y eso queda pendiente en Cartera. El tope se
// relee de la DB al completar: entre que la tarjeta cargó y el mensajero llegó
// a la puerta el valor pudo cambiar. Las compras sin servicio siguen siendo
// todo o nada (las cobra el backend y no tienen "plan" aparte).
const COBRO_VACIO = { decision: '', metodo: 'EFECTIVO', comprobante: null, motivo: '', monto: '', nota: '' }

// ¿El mensajero ya resolvió el tema plata? Sin esto la entrega no se completa.
function cobroResuelto(saldo, cobro, conMonto = false) {
  if (!(saldo > 0)) return true
  if (cobro.decision === 'NO_COBRE') return cobro.motivo.trim().length >= 4
  if (cobro.decision !== 'COBRE') return false
  if (!cobro.metodo) return false
  if (conMonto) {
    const m = Number(cobro.monto)
    if (!(m > 0) || m > saldo) return false
    if (m < saldo && (cobro.nota || '').trim().length < 4) return false
  }
  // Un pago digital sin soporte es el hueco que ya obligó a crear la pestaña
  // Comprobantes: acá se exige antes de cerrar, no después.
  if (METODOS_CON_COMPROBANTE.includes(cobro.metodo)) return !!cobro.comprobante?.path
  return true
}

// Qué le falta al cobro, en palabras del mensajero. '' = nada.
function faltaCobroTexto(saldo, cobro, conMonto = false) {
  if (cobroResuelto(saldo, cobro, conMonto)) return ''
  if (cobro.decision === 'NO_COBRE') return 'el motivo de por qué no te pagaron'
  if (cobro.decision === 'COBRE') {
    const m = Number(cobro.monto)
    if (conMonto && !(m > 0))  return 'cuánto te pagaron'
    if (conMonto && m > saldo) return `un valor que no pase de ${fmt(saldo)}`
    if (conMonto && m < saldo && (cobro.nota || '').trim().length < 4) return 'quién paga el resto'
    return 'el comprobante del pago'
  }
  return 'decir si te pagaron el saldo'
}

function PanelCobroEntrega({ servicioId, entregaId, saldo, adicionales = 0, conMonto = false, cobro, onChange }) {
  const set = patch => onChange({ ...cobro, ...patch })
  const exigeComprobante = METODOS_CON_COMPROBANTE.includes(cobro.metodo)
  const montoNum   = Number(cobro.monto) || 0
  const soloAdic   = adicionales > 0 && adicionales < saldo ? adicionales : 0
  const parcial    = conMonto && montoNum > 0 && montoNum < saldo
  const Chip = ({ valor, children }) => {
    const activo = montoNum === valor
    return (
      <button type="button" onClick={() => set({ monto: String(valor) })}
        className="py-2.5 px-2 rounded-xl text-[12px] font-bold border-2 transition-all active:scale-98 leading-tight"
        style={activo
          ? { background: '#B45309', color: '#fff', borderColor: '#B45309' }
          : { background: '#fff', color: '#92400E', borderColor: '#FDE68A' }}>
        {children}
      </button>
    )
  }

  const OpcionBtn = ({ valor, children, activoBg, activoColor }) => {
    const activo = cobro.decision === valor
    return (
      <button type="button"
        onClick={() => set({ decision: activo ? '' : valor })}
        className="py-3 rounded-xl text-[13px] font-bold border-2 transition-all active:scale-98"
        style={activo
          ? { background: activoBg, color: '#fff', borderColor: activoBg }
          : { background: '#fff', color: '#6B7280', borderColor: '#E5E7EB' }}>
        {children}
      </button>
    )
  }

  return (
    <div className="rounded-2xl p-3.5" style={{ background: '#FFFBEB', border: '1px solid #FDE68A' }}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5" style={{ color: '#92400E' }}>
          <Wallet size={12} /> Dinero por cobrar
        </span>
        <span className="font-extrabold text-[17px]" style={{ color: '#B45309' }}>{fmt(saldo)}</span>
      </div>
      <p className="text-[11px] mb-3" style={{ color: '#A16207' }}>
        Cóbralo antes de entregar. Si el cliente no paga, dilo acá y entrega igual.
      </p>

      <div className="grid grid-cols-2 gap-2">
        <OpcionBtn valor="COBRE"    activoBg="#16A34A">💵 Recibí el dinero</OpcionBtn>
        <OpcionBtn valor="NO_COBRE" activoBg="#6B7280">No me pagaron</OpcionBtn>
      </div>

      {cobro.decision === 'COBRE' && (
        <div className="mt-3">
          {conMonto && (
            <div className="mb-3">
              <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5" style={{ color: '#92400E' }}>
                ¿Cuánto te pagaron?
              </div>
              <div className={`grid gap-2 ${soloAdic ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {soloAdic > 0 && <Chip valor={soloAdic}>Solo los recordatorios<br />{fmt(soloAdic)}</Chip>}
                <Chip valor={saldo}>Todo el saldo<br />{fmt(saldo)}</Chip>
              </div>
              <input inputMode="numeric" value={cobro.monto}
                onChange={e => set({ monto: e.target.value.replace(/[^\d]/g, '') })}
                placeholder="u otro valor"
                className="w-full mt-2 px-3 py-3 rounded-xl border-2 outline-none font-bold text-sm bg-white"
                style={{ borderColor: montoNum > saldo ? '#DC2626' : montoNum > 0 ? '#16A34A' : '#FDE68A' }} />
              {montoNum > saldo && (
                <p className="text-[11px] mt-1 font-semibold text-red-600">No puede pasar del saldo: {fmt(saldo)}.</p>
              )}
              {parcial && (
                <>
                  <div className="text-[11px] font-bold uppercase tracking-wide mt-3 mb-1" style={{ color: '#92400E' }}>
                    Quedan {fmt(saldo - montoNum)} · ¿quién los paga?
                  </div>
                  <textarea value={cobro.nota} rows={2}
                    onChange={e => set({ nota: e.target.value })}
                    placeholder="Ej: el plan lo paga la veterinaria / el cliente transfiere el viernes"
                    className="w-full px-3 py-2.5 rounded-xl border-2 outline-none text-sm bg-white"
                    style={{ borderColor: (cobro.nota || '').trim().length >= 4 ? '#16A34A' : '#FDE68A' }} />
                  <p className="text-[11px] mt-1" style={{ color: '#A16207' }}>
                    Ese valor sigue pendiente y coordinación lo ve en Cartera.
                  </p>
                </>
              )}
            </div>
          )}
          <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5" style={{ color: '#92400E' }}>
            ¿Cómo te pagó?
          </div>
          <select value={cobro.metodo}
            onChange={e => set({ metodo: e.target.value })}
            className="w-full px-3 py-3 rounded-xl border-2 outline-none font-bold text-sm bg-white"
            style={{ borderColor: '#FDE68A' }}>
            {METODOS_PAGO.map(mp => <option key={mp} value={mp}>{mp}</option>)}
          </select>

          <div className="text-[11px] font-bold uppercase tracking-wide mt-3 mb-0.5" style={{ color: '#92400E' }}>
            Comprobante {exigeComprobante ? '(obligatorio)' : '(opcional)'}
          </div>
          <p className="text-[11px]" style={{ color: '#A16207' }}>
            {exigeComprobante
              ? 'Sube la foto de la transferencia: sin ella no se puede cerrar la entrega.'
              : 'Si tienes un soporte del efectivo, súbelo. No es obligatorio.'}
          </p>
          <ComprobanteUploader
            servicioId={servicioId}
            stashId={`entrega_${entregaId}`}
            onSubido={(publicUrl, path, val) =>
              set({ comprobante: { url: publicUrl, path, mime: val?.mime || null } })}
          />
        </div>
      )}

      {cobro.decision === 'NO_COBRE' && (
        <div className="mt-3">
          <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5" style={{ color: '#92400E' }}>
            ¿Por qué no se cobró?
          </div>
          <textarea value={cobro.motivo} rows={2}
            onChange={e => set({ motivo: e.target.value })}
            placeholder="Ej: el cliente dice que transfiere hoy en la noche"
            className="w-full px-3 py-2.5 rounded-xl border-2 outline-none text-sm bg-white"
            style={{ borderColor: cobro.motivo.trim().length >= 4 ? '#16A34A' : '#FDE68A' }} />
          <p className="text-[11px] mt-1" style={{ color: '#A16207' }}>
            Queda registrado en el servicio y coordinación lo ve. El saldo sigue pendiente.
          </p>
        </div>
      )}
    </div>
  )
}

// ─── QUÉ SE ENTREGA Y QUÉ SE COBRA (servicios) ──────────────────────────
// REPORTE ORBIT 23-nov (Reporte de entrega del mensajero, urgencia ALTA): en un
// servicio referido por una veterinaria el saldo mezcla lo que debe el
// propietario con lo que la veterinaria le debe a Camino, y el mensajero no
// sabía qué recordatorio estaba entregando ni a qué correspondía la plata.
// Ahora: (1) marca qué adicionales entrega de verdad; (2) cobra concepto por
// concepto lo que le falta al PROPIETARIO; (3) el saldo de la veterinaria se ve
// aparte y nunca se le cobra al propietario. El estado de pago de cada concepto
// sale de lib/pagoAdicionalesCalculo.js (el mismo que ven Producción y la carta).

// Adicionales que se pueden marcar como entregados en esta visita.
function adicionalesEntregables(pago) {
  return (pago?.conceptos || []).filter(c => c.tipo === 'ADICIONAL' && c.estadoItem !== 'ENTREGADO')
}

// Lo que el propietario puede pagar en la puerta, un renglón por concepto.
// Suma exactamente `pago.pendientePropietario`.
function conceptosCobrables(pago) {
  const lista = (pago?.conceptos || []).filter(c => c.pendiente > 0).map(c => ({
    key: c.key, itemId: c.itemId, tipo: c.tipo, monto: c.pendiente, dudoso: !!c.dudoso,
    nombre: c.estado === 'PARCIAL' ? `${c.nombre} (saldo)` : c.nombre,
  }))
  if (pago?.planLoPaga === 'PROPIETARIO' && pago.saldoPlan > 0)
    lista.push({ key: 'plan', itemId: null, tipo: 'PLAN', monto: pago.saldoPlan, nombre: 'Saldo del servicio (plan)' })
  return lista
}

function cobroConceptosResuelto(cobrables, cobro) {
  if (!cobrables.length) return true
  if (cobro.decision === 'NO_COBRE') return cobro.motivo.trim().length >= 4
  if (cobro.decision !== 'COBRE') return false
  const sel = cobro.conceptos || []
  if (!sel.length || !cobro.metodo) return false
  if (sel.length < cobrables.length && (cobro.nota || '').trim().length < 4) return false
  if (METODOS_CON_COMPROBANTE.includes(cobro.metodo)) return !!cobro.comprobante?.path
  return true
}

function faltaCobroConceptosTexto(cobrables, cobro) {
  if (cobroConceptosResuelto(cobrables, cobro)) return ''
  if (cobro.decision === 'NO_COBRE') return 'el motivo de por qué no te pagaron'
  if (cobro.decision === 'COBRE') {
    if (!(cobro.conceptos || []).length) return 'qué te pagaron'
    if ((cobro.conceptos || []).length < cobrables.length && (cobro.nota || '').trim().length < 4) return 'quién paga el resto'
    return 'el comprobante del pago'
  }
  return 'decir si te pagaron'
}

function PanelQueEntregas({ pago, entregar, onChange }) {
  const lista = adicionalesEntregables(pago)
  if (!lista.length) return null
  const toggle = id => {
    const s = new Set(entregar)
    s.has(id) ? s.delete(id) : s.add(id)
    onChange(s)
  }
  return (
    <div className="rounded-2xl p-3.5" style={{ background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
      <div className="text-[11px] font-bold uppercase tracking-wide mb-1 flex items-center gap-1.5" style={{ color: '#5B21B6' }}>
        <Package size={12} /> Adicionales que entregas hoy
      </div>
      <p className="text-[11px] mb-2.5" style={{ color: '#6D28D9' }}>
        Marca solo lo que de verdad le estás entregando. Lo que no marques sigue pendiente de entrega.
        Los recordatorios del plan van con la entrega.
      </p>
      <div className="space-y-1.5">
        {lista.map(c => {
          const digital = c.categoria === 'digital'
          const enProd  = c.estadoItem !== 'LISTO'
          const sel     = entregar.has(c.itemId)
          return (
            <button key={c.itemId} type="button" onClick={() => !digital && toggle(c.itemId)} disabled={digital}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 text-left transition-all active:scale-98"
              style={{ background: '#fff', borderColor: sel ? '#7C3AED' : '#E5E7EB', opacity: digital ? 0.75 : 1 }}>
              <span className="w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 text-white text-[12px] font-black"
                style={{ background: sel ? '#7C3AED' : '#fff', border: `2px solid ${sel ? '#7C3AED' : '#D1D5DB'}` }}>
                {sel ? '✓' : ''}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-[13px] font-bold text-gray-900 truncate">{c.nombre}</span>
                <span className="block text-[11px] text-gray-500">
                  {digital ? '📩 Se envía digital, no se entrega en físico'
                    : enProd ? '⚠️ Producción aún no lo marca listo' : 'Listo para entregar'}
                </span>
              </span>
              <PagoTag concepto={c} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function PanelCobroConceptos({ servicioId, entregaId, pago, cobro, onChange }) {
  const cobrables = conceptosCobrables(pago)
  const set = patch => onChange({ ...cobro, ...patch })
  const total = cobrables.reduce((s, c) => s + c.monto, 0)
  const sel = new Set(cobro.conceptos || [])
  const montoSel = cobrables.filter(c => sel.has(c.key)).reduce((s, c) => s + c.monto, 0)
  const faltan = cobrables.filter(c => !sel.has(c.key))
  const exigeComprobante = METODOS_CON_COMPROBANTE.includes(cobro.metodo)
  const vet = pago?.aliadoNombre || 'la veterinaria'

  const OpcionBtn = ({ valor, children, activoBg }) => {
    const activo = cobro.decision === valor
    return (
      <button type="button"
        onClick={() => set(activo ? { decision: '' }
          // Los dudosos («confirmar») no van marcados: pudieron pagarse ya.
          : { decision: valor, ...(valor === 'COBRE' && !cobro.conceptos ? { conceptos: cobrables.filter(c => !c.dudoso).map(c => c.key) } : {}) })}
        className="py-3 rounded-xl text-[13px] font-bold border-2 transition-all active:scale-98"
        style={activo
          ? { background: activoBg, color: '#fff', borderColor: activoBg }
          : { background: '#fff', color: '#6B7280', borderColor: '#E5E7EB' }}>
        {children}
      </button>
    )
  }
  const toggle = key => {
    const s = new Set(cobro.conceptos || [])
    s.has(key) ? s.delete(key) : s.add(key)
    set({ conceptos: [...s] })
  }

  const infoVet = pago?.saldoVeterinaria > 0 && (
    <div className="rounded-xl px-3 py-2 text-[11px]" style={{ background: '#F0FDFA', border: '1px solid #99F6E4', color: '#115E59' }}>
      <b>{vet}</b> tiene un saldo de <b>{fmt(pago.saldoVeterinaria)}</b> con Camino al Cielo.
      Eso lo cobra coordinación a la veterinaria: <b>no se le cobra al propietario.</b>
    </div>
  )

  if (!cobrables.length) return infoVet ? <div>{infoVet}</div> : null

  return (
    <div className="rounded-2xl p-3.5 space-y-3" style={{ background: '#FFFBEB', border: '1px solid #FDE68A' }}>
      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] font-bold uppercase tracking-wide flex items-center gap-1.5" style={{ color: '#92400E' }}>
            <Wallet size={12} /> Por cobrar al propietario
          </span>
          <span className="font-extrabold text-[17px]" style={{ color: '#B45309' }}>{fmt(total)}</span>
        </div>
        <div className="space-y-0.5">
          {cobrables.map(c => (
            <div key={c.key} className="flex justify-between text-[12px]" style={{ color: '#78350F' }}>
              <span className="truncate pr-2">{c.nombre}{c.dudoso ? ' ⚠️' : ''}</span><span className="font-bold">{fmt(c.monto)}</span>
            </div>
          ))}
        </div>
        {cobrables.some(c => c.dudoso) && (
          <p className="text-[11px] mt-1.5 font-semibold" style={{ color: '#B45309' }}>
            ⚠️ Puede que el propietario ya haya pagado lo marcado con ⚠️. Pregúntale antes de cobrarlo; si dice que ya pagó, no lo marques.
          </p>
        )}
      </div>
      {infoVet}
      <p className="text-[11px]" style={{ color: '#A16207' }}>
        Cóbralo antes de entregar. Si el propietario no paga, dilo acá y entrega igual.
      </p>

      <div className="grid grid-cols-2 gap-2">
        <OpcionBtn valor="COBRE"    activoBg="#16A34A">💵 Recibí dinero</OpcionBtn>
        <OpcionBtn valor="NO_COBRE" activoBg="#6B7280">No me pagaron</OpcionBtn>
      </div>

      {cobro.decision === 'COBRE' && (
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5" style={{ color: '#92400E' }}>
            ¿Qué te pagó?
          </div>
          <div className="space-y-1.5">
            {cobrables.map(c => {
              const activo = sel.has(c.key)
              return (
                <button key={c.key} type="button" onClick={() => toggle(c.key)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border-2 text-left transition-all active:scale-98"
                  style={{ background: '#fff', borderColor: activo ? '#16A34A' : '#FDE68A' }}>
                  <span className="w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 text-white text-[12px] font-black"
                    style={{ background: activo ? '#16A34A' : '#fff', border: `2px solid ${activo ? '#16A34A' : '#D1D5DB'}` }}>
                    {activo ? '✓' : ''}
                  </span>
                  <span className="flex-1 text-[13px] font-bold text-gray-900">{c.nombre}</span>
                  <span className="text-[13px] font-extrabold" style={{ color: '#B45309' }}>{fmt(c.monto)}</span>
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-between mt-2 px-1 text-[13px] font-extrabold" style={{ color: '#166534' }}>
            <span>Recibes</span><span>{fmt(montoSel)}</span>
          </div>

          {montoSel > 0 && faltan.length > 0 && (
            <>
              <div className="text-[11px] font-bold uppercase tracking-wide mt-3 mb-1" style={{ color: '#92400E' }}>
                Quedan {fmt(total - montoSel)} · ¿quién los paga?
              </div>
              <textarea value={cobro.nota} rows={2}
                onChange={e => set({ nota: e.target.value })}
                placeholder="Ej: el cliente transfiere el viernes"
                className="w-full px-3 py-2.5 rounded-xl border-2 outline-none text-sm bg-white"
                style={{ borderColor: (cobro.nota || '').trim().length >= 4 ? '#16A34A' : '#FDE68A' }} />
              <p className="text-[11px] mt-1" style={{ color: '#A16207' }}>Ese valor sigue pendiente y coordinación lo ve en Cartera.</p>
            </>
          )}

          <div className="text-[11px] font-bold uppercase tracking-wide mt-3 mb-1.5" style={{ color: '#92400E' }}>
            ¿Cómo te pagó?
          </div>
          <select value={cobro.metodo} onChange={e => set({ metodo: e.target.value })}
            className="w-full px-3 py-3 rounded-xl border-2 outline-none font-bold text-sm bg-white"
            style={{ borderColor: '#FDE68A' }}>
            {METODOS_PAGO.map(mp => <option key={mp} value={mp}>{mp}</option>)}
          </select>

          <div className="text-[11px] font-bold uppercase tracking-wide mt-3 mb-0.5" style={{ color: '#92400E' }}>
            Comprobante {exigeComprobante ? '(obligatorio)' : '(opcional)'}
          </div>
          <p className="text-[11px]" style={{ color: '#A16207' }}>
            {exigeComprobante
              ? 'Sube la foto de la transferencia: sin ella no se puede cerrar la entrega.'
              : 'Si tienes un soporte del efectivo, súbelo. No es obligatorio.'}
          </p>
          <ComprobanteUploader
            servicioId={servicioId}
            stashId={`entrega_${entregaId}`}
            onSubido={(publicUrl, path, val) => set({ comprobante: { url: publicUrl, path, mime: val?.mime || null } })}
          />
        </div>
      )}

      {cobro.decision === 'NO_COBRE' && (
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wide mb-1.5" style={{ color: '#92400E' }}>
            ¿Por qué no se cobró?
          </div>
          <textarea value={cobro.motivo} rows={2}
            onChange={e => set({ motivo: e.target.value })}
            placeholder="Ej: el cliente dice que transfiere hoy en la noche"
            className="w-full px-3 py-2.5 rounded-xl border-2 outline-none text-sm bg-white"
            style={{ borderColor: cobro.motivo.trim().length >= 4 ? '#16A34A' : '#FDE68A' }} />
          <p className="text-[11px] mt-1" style={{ color: '#A16207' }}>
            Queda registrado en el servicio y coordinación lo ve. Lo pendiente sigue pendiente.
          </p>
        </div>
      )}
    </div>
  )
}

// ─── CARD ENTREGA ───────────────────────────────────────────────────────
/** Sale con varias entregas de un solo toque. Las de otro día arrancan sin marcar. */
function IniciarRuta({ entregas, onIniciar }) {
  const [abierto,  setAbierto]  = useState(false)
  const [marcadas, setMarcadas] = useState(() => new Set())
  const [saliendo, setSaliendo] = useState(false)
  if (!entregas.length && !saliendo) return null

  const elegidas = entregas.filter(e => marcadas.has(e.id))
  const abrir = () => {
    const hoy = hoyLocalISO()
    setMarcadas(new Set(entregas.filter(e => !e.fecha_programada || e.fecha_programada <= hoy).map(e => e.id)))
    setAbierto(true)
  }
  const alternar = id => setMarcadas(s => {
    const n = new Set(s)
    if (!n.delete(id)) n.add(id)
    return n
  })
  async function salir() {
    setSaliendo(true)
    try { await onIniciar(elegidas); setAbierto(false) }
    finally { setSaliendo(false) }
  }

  if (!abierto) return (
    <button type="button" onClick={abrir}
      className="w-full min-h-[56px] rounded-2xl text-base font-bold flex items-center justify-center gap-2 active:scale-98"
      style={{ background: '#166534', color: '#fff' }}>
      <Truck size={19} /> Iniciar mi ruta ({entregas.length})
    </button>
  )
  return (
    <section aria-label="Iniciar mi ruta" className="bg-white rounded-2xl border-2 p-4" style={{ borderColor: '#166534' }}>
      <h3 className="text-base font-bold text-gray-900">¿Con cuáles sales ahora?</h3>
      <p className="text-sm text-gray-600 mt-0.5">Quedarán en camino. Marca solo las que llevas contigo.</p>
      <div className="mt-3 space-y-1.5">
        {entregas.map(e => (
          <label key={e.id} className="flex items-center gap-3 min-h-[48px] rounded-xl px-3 py-2 cursor-pointer" style={{ background: '#F3F4F6' }}>
            <input type="checkbox" checked={marcadas.has(e.id)} disabled={saliendo} onChange={() => alternar(e.id)}
              className="w-5 h-5 shrink-0" style={{ accentColor: '#166534' }} />
            <span className="min-w-0">
              <span className="block text-sm font-bold text-gray-900">{e.servicios?.mascotas?.nombre || 'Entrega'}</span>
              <span className="block text-xs text-gray-600 truncate">{e.direccion_entrega || 'Sin dirección'}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={() => setAbierto(false)} disabled={saliendo}
          className="min-h-[48px] px-4 rounded-xl text-sm font-semibold disabled:opacity-60" style={{ background: '#F3F4F6', color: '#374151' }}>
          Todavía no
        </button>
        <button type="button" onClick={salir} disabled={saliendo || !elegidas.length}
          className="flex-1 min-h-[48px] rounded-xl text-sm font-bold disabled:opacity-50" style={{ background: '#166534', color: '#fff' }}>
          {saliendo ? 'Saliendo…' : `Salir con ${elegidas.length}`}
        </button>
      </div>
    </section>
  )
}

function CardEntrega({ ent, tecnico, pago, onAceptar, onCompletar, onSoltar }) {
  const [contactoModal,  setContactoModal]  = useState(null)
  const [actErr,         setActErr]         = useState('')
  const [aceptando,      setAceptando]      = useState(false)
  const [soltando,       setSoltando]       = useState(false)
  const [completando,    setCompletando]    = useState(false)
  const [fotoUrl,        setFotoUrl]        = useState(ent.foto_entrega_url || null)
  const [firmaDataUrl,   setFirmaDataUrl]   = useState(null)
  const [nombreCliente,  setNombreCliente]  = useState('')
  const [genCert,        setGenCert]        = useState(false)
  const [cobro,          setCobro]          = useState(COBRO_VACIO)
  // Adicionales que el mensajero marca como entregados (ids). null = aún no se
  // cargó el estado de pago; al llegar se marcan los que producción dejó LISTO.
  const [entregar,       setEntregar]       = useState(null)

  const mascota = ent.servicios?.mascotas
  const especie = mascota?.especies?.nombre || ''
  const emoji   = petEmoji(especie)
  const cliente = mascota?.clientes
  const saldo   = Math.max(0, (ent.servicios?.valor_total || 0) - (ent.servicios?.valor_pagado || 0))

  const BADGE = {
    ASIGNADA:   { bg: '#EDE9FE', color: '#5B21B6', label: 'Asignada' },
    EN_CAMINO:  { bg: '#DBEAFE', color: '#1E40AF', label: 'En camino' },
    ENTREGADA:  { bg: '#D1FAE5', color: '#065F46', label: 'Entregada' },
  }
  const badge = BADGE[ent.estado] || { bg: '#F3F4F6', color: '#374151', label: ent.estado }

  // En una compra sin servicio no hay plan aparte: se cobra todo o nada.
  const conMonto       = !ent.__compra
  const adicionales    = Number(ent.servicios?.valor_adicionales) || 0
  // Servicio con su estado de pago cargado: se entrega y se cobra por concepto.
  // Sin él (no cargó, compra sin servicio) sigue el panel de siempre por saldo.
  const porConceptos   = !ent.__compra && !!pago
  const cobrables      = porConceptos ? conceptosCobrables(pago) : []
  const aCobrar        = porConceptos ? pago.pendientePropietario : saldo
  const cobroOk        = porConceptos ? cobroConceptosResuelto(cobrables, cobro) : cobroResuelto(saldo, cobro, conMonto)
  const puedeCompletar = !!fotoUrl && (!!firmaDataUrl || !!nombreCliente.trim()) && cobroOk && (!porConceptos || !!entregar)

  useEffect(() => {
    if (!porConceptos || entregar) return
    setEntregar(new Set(adicionalesEntregables(pago)
      .filter(c => c.estadoItem === 'LISTO' && c.categoria !== 'digital').map(c => c.itemId)))
  }, [porConceptos, pago, entregar])

  async function aceptar() {
    setAceptando(true); setActErr('')
    try { await onAceptar(ent) }
    catch (e) { setActErr(e.message || 'Error al aceptar') }
    finally { setAceptando(false) }
  }

  async function completar() {
    setCompletando(true); setActErr('')
    // `saldoMostrado` = lo que la pantalla le pidió cobrar. Solo se usa si al
    // guardar el saldo ya está en cero: es el único registro de cuánta plata
    // recibió de verdad.
    // Por concepto: qué entregó (y qué no) y cuánto dijo que recibió. Se manda el
    // estado que tenía cada ítem al abrir la tarjeta para devolver a LISTO lo que
    // el trigger de la migr. 195 marque entregado sin que él lo haya entregado.
    const extra = porConceptos ? (() => {
      const lista = adicionalesEntregables(pago).filter(c => c.categoria !== 'digital')
      const fila  = c => ({ id: c.itemId, nombre: c.nombre, estadoPrevio: c.estadoItem })
      const sel   = new Set(cobro.conceptos || [])
      return {
        modo:          'CONCEPTOS',
        montoMostrado: cobrables.filter(c => sel.has(c.key)).reduce((s, c) => s + c.monto, 0),
        entregados:    lista.filter(c => entregar?.has(c.itemId)).map(fila),
        noEntregados:  lista.filter(c => !entregar?.has(c.itemId)).map(fila),
      }
    })() : {}
    try { await onCompletar(ent, { fotoUrl, firmaDataUrl, nombreCliente, cobro: { ...cobro, saldoMostrado: saldo, ...extra } }) }
    catch (e) { setActErr(e.message || 'Error al completar') }
    finally { setCompletando(false) }
  }

  async function soltar() {
    setSoltando(true); setActErr('')
    try { await onSoltar(ent) }
    catch (e) { setActErr(e.message || 'Error al devolver la entrega') }
    finally { setSoltando(false) }
  }

  async function descargarCertificado() {
    setGenCert(true)
    try {
      const { generarCertificadoEntrega } = await import('@/lib/certificadoEntrega')
      const { data: itemsData } = await db.from('servicio_recordatorios')
        .select('id, estado, origen, cantidad, precio_cobrado, recordatorios(nombre)')
        .eq('servicio_id', ent.servicio_id).neq('origen', 'REMOVIDO')
      const mensajero = { nombre: tecnico?.nombre || '', apellido: tecnico?.apellido || '' }
      await generarCertificadoEntrega({
        svc: { ...ent.servicios, id: ent.servicio_id },
        entrega: ent, mensajero, items: itemsData || [],
        firmaDataUrl,
      })
    } catch (e) { alert('Error al generar certificado: ' + e.message) }
    finally { setGenCert(false) }
  }

  return (
    <div className="bg-white rounded-2xl border p-4 mb-3 shadow-sm"
      style={{ borderColor: ent.estado === 'EN_CAMINO' ? '#93C5FD' : '#F0F0F0', borderWidth: ent.estado === 'EN_CAMINO' ? 2 : 1 }}>

      <MarcaCompraEntrega ent={ent} />
      {/* Header mascota */}
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-3">
          <span style={{ fontSize: 30 }}>{emoji}</span>
          <div>
            <div className="font-bold text-gray-900 text-base leading-tight">{mascota?.nombre || '—'}</div>
            <div className="text-xs text-gray-500">{especie} · {ent.servicios?.planes?.nombre || ''}</div>
          </div>
        </div>
        <span className="text-[10px] font-bold px-2.5 py-1 rounded-full flex-shrink-0"
          style={{ background: badge.bg, color: badge.color }}>{badge.label}</span>
      </div>

      {/* Cliente */}
      {cliente && (
        <div className="flex items-center gap-2.5 mb-2.5">
          <div className="w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-[11px] font-bold text-white"
            style={{ background: '#C4A87A' }}>
            {(cliente.nombre?.[0] || '').toUpperCase()}{(cliente.apellido?.[0] || '').toUpperCase()}
          </div>
          <div>
            <div className="text-sm font-semibold text-gray-800 leading-tight">{cliente.nombre} {cliente.apellido}</div>
            {cliente.whatsapp && (
              <button
                onClick={() => setContactoModal({ nombre: `${cliente.nombre} ${cliente.apellido}`.trim(), numero: cliente.whatsapp })}
                className="text-xs font-medium flex items-center gap-1" style={{ color: '#25D366' }}>
                <Phone size={10} /> {cliente.whatsapp}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dirección */}
      <div className="mb-2.5">
        <DireccionLink direccion={ent.direccion_entrega} barrio={ent.barrio} ciudad={ent.ciudad} />
      </div>

      {/* Indicaciones */}
      {ent.indicaciones && (
        <div className="rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A' }}>
          📋 {ent.indicaciones}
        </div>
      )}

      {/* Notas del coordinador */}
      {ent.notas && (
        <div className="rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#EEF2FF', color: '#3730A3', border: '1px solid #C7D2FE' }}>
          💬 {ent.notas}
        </div>
      )}


      {/* Aviso de plata antes de salir: en EN_CAMINO no va porque el panel de
          cobro ya muestra el monto y qué hacer con él. */}
      {aCobrar > 0 && ent.estado !== 'EN_CAMINO' && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold mb-3"
          style={{ background: '#FFFBEB', color: '#92400E', border: '1px solid #FDE68A' }}>
          <Wallet size={13} className="flex-shrink-0" />
          Hay que cobrarle {fmt(aCobrar)} al propietario en la entrega
        </div>
      )}
      {porConceptos && pago.saldoVeterinaria > 0 && ent.estado !== 'EN_CAMINO' && (
        <div className="rounded-xl px-3 py-2 text-[11px] mb-3"
          style={{ background: '#F0FDFA', color: '#115E59', border: '1px solid #99F6E4' }}>
          {pago.aliadoNombre || 'La veterinaria'} debe {fmt(pago.saldoVeterinaria)} a Camino al Cielo: <b>no se le cobra al propietario.</b>
        </div>
      )}

      {/* Botón certificado — el certificado es del servicio funerario; una
          compra sin servicio no lo lleva. */}
      {!ent.__compra && <button onClick={descargarCertificado} disabled={genCert}
        className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-[12px] font-bold mb-3 transition-all active:scale-98 disabled:opacity-60"
        style={{ background: '#EDE9FE', color: '#5B21B6' }}>
        {genCert ? <div className="w-3.5 h-3.5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" /> : <FileText size={13} />}
        Descargar certificado de entrega
      </button>}

      {actErr && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#FEE2E2', color: '#991B1B' }}>
          <AlertCircle size={13} /> {actErr}
        </div>
      )}

      {/* ── FASE 1: ASIGNADA → aceptar ── */}
      {ent.estado === 'ASIGNADA' && (
        <>
          <button onClick={aceptar} disabled={aceptando || soltando}
            className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-60"
            style={{ background: '#4F46E5', color: '#fff' }}>
            {aceptando ? 'Aceptando…' : '🛵 Acepto y salgo a entregar'}
          </button>
          {/* Solo si la tomé yo del pool: devolverla mientras no haya salido */}
          {onSoltar && ent.tomada_en && (
            <button onClick={soltar} disabled={aceptando || soltando}
              className="w-full mt-2 py-2.5 rounded-xl text-[13px] font-semibold transition-all active:scale-98 disabled:opacity-60"
              style={{ background: '#F3F4F6', color: '#6B7280' }}>
              {soltando ? 'Devolviendo…' : 'Devolverla — que la tome otro'}
            </button>
          )}
        </>
      )}

      {/* ── FASE 2: EN_CAMINO → completar entrega ── */}
      {ent.estado === 'EN_CAMINO' && (
        <div className="space-y-4 mt-2">
          <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold"
            style={{ background: '#DBEAFE', color: '#1E40AF' }}>
            🛵 En camino — completa la entrega al llegar
          </div>

          {/* Foto evidencia entrega */}
          <FotoEvidencia
            storagePath={`entregas/${ent.id}`}
            dbSave={{ table: 'entregas', column: 'foto_entrega_url', id: ent.id }}
            fotoUrl={fotoUrl}
            onFotoUploaded={url => setFotoUrl(url)}
            label="Foto de la entrega"
            sublabel="Evidencia de que el cliente recibió los recordatorios"
          />

          {/* Qué adicionales se entregan y qué paga el propietario, por concepto */}
          {porConceptos && entregar && (
            <PanelQueEntregas pago={pago} entregar={entregar} onChange={setEntregar} />
          )}
          {porConceptos && (
            <PanelCobroConceptos
              servicioId={ent.servicio_id}
              entregaId={ent.id}
              pago={pago}
              cobro={cobro}
              onChange={setCobro}
            />
          )}

          {/* Cobro del saldo — solo si el servicio debe plata (compras, o sin estado de pago) */}
          {!porConceptos && saldo > 0 && (
            <PanelCobroEntrega
              servicioId={ent.servicio_id || `compra-${ent.compra_id}`}
              entregaId={ent.id}
              saldo={saldo}
              adicionales={adicionales}
              conMonto={conMonto}
              cobro={cobro}
              onChange={setCobro}
            />
          )}

          {/* Firma del cliente */}
          <SignaturePad onSigned={setFirmaDataUrl} firmaDataUrl={firmaDataUrl} />

          {/* Nombre del cliente */}
          <div>
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2 flex items-center gap-1.5">
              <Pen size={11} /> Nombre del cliente (confirmar recibido)
            </div>
            <input type="text" value={nombreCliente} onChange={e => setNombreCliente(e.target.value)}
              placeholder={cliente ? `${cliente.nombre} ${cliente.apellido}` : 'Nombre completo'}
              className="w-full px-4 py-3 rounded-xl border-2 outline-none font-semibold text-sm"
              style={{ borderColor: nombreCliente ? '#1A5CD8' : '#E5E7EB' }} />
          </div>

          <button onClick={completar} disabled={!puedeCompletar || completando}
            className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-50"
            style={{ background: puedeCompletar ? '#22C55E' : '#9CA3AF', color: '#fff' }}>
            {completando ? 'Guardando…'
              : puedeCompletar ? '✅ Confirmar entrega completada'
              : `Falta: ${[
                  !fotoUrl && 'foto',
                  !firmaDataUrl && !nombreCliente.trim() && 'firma o nombre del cliente',
                  porConceptos ? faltaCobroConceptosTexto(cobrables, cobro) : faltaCobroTexto(saldo, cobro, conMonto),
                ].filter(Boolean).join(' + ')}`}
          </button>
        </div>
      )}

      {!ent.__compra && <ComentariosSection servicioId={ent.servicio_id} personalId={tecnico?.id} />}

      <ContactoSheet modal={contactoModal} onClose={() => setContactoModal(null)} />
    </div>
  )
}

// ─── REPORTE CUARTO FRÍO ────────────────────────────────────────────────
const FUNCIONAMIENTO_OPTS = [
  { value: 'SIN_FUNCIONAR', label: '🔴 Sin funcionar'    },
  { value: 'MANTENIMIENTO', label: '🟡 En mantenimiento' },
  { value: 'REFRIGERANDO',  label: '🔵 Refrigerando'     },
  { value: 'CONGELANDO',    label: '🟦 Congelando'       },
  { value: 'CAVA',          label: '🟢 Cava'             },
]
const CAPACIDAD_OPTS = [20, 40, 60, 80, 100]

function ReporteCuartoFrio({ tecnico, neverasActivas, reporteHoy, onGuardado }) {
  const [neveraData, setNeveraData] = useState(() => {
    const map = {}
    ;(reporteHoy?.estado_nevera_reporte || []).forEach(n => {
      map[n.nevera_codigo] = { capacidad_pct: n.capacidad_pct, funcionamiento: n.funcionamiento }
    })
    return map
  })
  const [checklist, setChecklist] = useState({
    ozonizadores_ok:   reporteHoy?.ozonizadores_ok   ?? false,
    control_olores_ok: reporteHoy?.control_olores_ok ?? false,
    sin_olor_novedad:  reporteHoy?.sin_olor_novedad  ?? false,
  })
  const [comentario, setComentario] = useState(reporteHoy?.comentario || '')
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState('')
  const [ok, setOk]         = useState(false)

  const today = new Date().toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })

  function setNeveraField(codigo, field, value) {
    setNeveraData(prev => ({ ...prev, [codigo]: { ...prev[codigo], [field]: value } }))
  }

  async function guardar() {
    setSaving(true); setErr('')
    try {
      let reporteId
      if (reporteHoy) {
        await db.from('estado_cuarto_frio').update({
          ...checklist, comentario: comentario || null,
        }).eq('id', reporteHoy.id)
        reporteId = reporteHoy.id
        await db.from('estado_nevera_reporte').delete().eq('reporte_id', reporteId)
      } else {
        const { data, error } = await db.from('estado_cuarto_frio').insert({
          registrado_por: tecnico?.id || null,
          ...checklist,
          comentario: comentario || null,
        }).select('id').single()
        if (error) throw error
        reporteId = data.id
      }
      const neveras = Object.entries(neveraData).filter(([, v]) => v.capacidad_pct || v.funcionamiento)
      if (neveras.length > 0) {
        const { error: nErr } = await db.from('estado_nevera_reporte').insert(
          neveras.map(([codigo, v]) => ({
            reporte_id:    reporteId,
            nevera_codigo: codigo,
            capacidad_pct: v.capacidad_pct ? parseInt(v.capacidad_pct) : null,
            funcionamiento: v.funcionamiento || null,
          }))
        )
        if (nErr) throw nErr
      }
      setOk(true)
      onGuardado()
    } catch (e) {
      setErr(e.message || 'Error al guardar')
    } finally {
      setSaving(false)
    }
  }

  const checkItems = [
    { key: 'ozonizadores_ok',   emoji: '💨', label: 'Ozonizadores en funcionamiento' },
    { key: 'control_olores_ok', emoji: '🌿', label: 'Control de olores activo'       },
    { key: 'sin_olor_novedad',  emoji: '✅', label: 'Cuarto frío sin olor ni novedad' },
  ]

  return (
    <div>
      <div className="flex items-center gap-2 mb-4">
        <Snowflake size={17} style={{ color: '#0E7490', flexShrink: 0 }} />
        <div>
          <div className="font-bold text-gray-800 text-sm">Estado del cuarto frío</div>
          <div className="text-[11px] text-gray-400 capitalize">{today}</div>
        </div>
        {reporteHoy && (
          <span className="ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: '#D1FAE5', color: '#065F46' }}>
            ✓ Reportado hoy
          </span>
        )}
      </div>

      {/* Neveras activas */}
      {neverasActivas.length > 0 ? (
        <div className="space-y-3 mb-4">
          {neverasActivas.map(nevera => {
            const d = neveraData[nevera] || {}
            return (
              <div key={nevera} className="bg-white rounded-2xl border p-3"
                style={{ borderColor: '#BAE6FD' }}>
                <div className="flex items-center gap-2 mb-2.5">
                  <Snowflake size={13} style={{ color: '#0E7490' }} />
                  <span className="font-bold text-gray-800">{nevera}</span>
                </div>
                {/* Capacidad */}
                <div className="mb-3">
                  <div className="text-[10px] font-bold text-gray-400 uppercase mb-1.5">Capacidad</div>
                  <div className="flex gap-1.5 flex-wrap">
                    {CAPACIDAD_OPTS.map(pct => (
                      <button key={pct} onClick={() => setNeveraField(nevera, 'capacidad_pct', pct)}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold transition-all active:scale-95"
                        style={{
                          background: d.capacidad_pct === pct ? '#0E7490' : '#F0F9FF',
                          color:      d.capacidad_pct === pct ? '#fff'     : '#0E7490',
                          border:     `1.5px solid ${d.capacidad_pct === pct ? '#0E7490' : '#BAE6FD'}`,
                        }}>
                        {pct}%
                      </button>
                    ))}
                  </div>
                  {d.capacidad_pct > 0 && (
                    <div className="mt-2 h-2 rounded-full bg-gray-100 overflow-hidden">
                      <div className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${d.capacidad_pct}%`,
                          background: d.capacidad_pct >= 80 ? '#DC2626' : d.capacidad_pct >= 60 ? '#D97706' : '#0E7490',
                        }} />
                    </div>
                  )}
                </div>
                {/* Funcionamiento */}
                <div>
                  <div className="text-[10px] font-bold text-gray-400 uppercase mb-1.5">Funcionamiento</div>
                  <select value={d.funcionamiento || ''}
                    onChange={e => setNeveraField(nevera, 'funcionamiento', e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border text-sm font-medium outline-none"
                    style={{ borderColor: '#BAE6FD', background: '#F0F9FF', color: '#0E7490' }}>
                    <option value="">— Selecciona estado —</option>
                    {FUNCIONAMIENTO_OPTS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-gray-100 p-4 mb-4 text-center">
          <p className="text-sm text-gray-500">No hay mascotas en neveras activas</p>
        </div>
      )}

      {/* Checklist */}
      <div className="mb-4">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Checklist del cuarto frío</div>
        <div className="space-y-2">
          {checkItems.map(item => (
            <button key={item.key}
              onClick={() => setChecklist(prev => ({ ...prev, [item.key]: !prev[item.key] }))}
              className="w-full flex items-center gap-3 p-3 rounded-xl transition-all active:scale-98 text-left"
              style={{
                background: checklist[item.key] ? '#F0FDF4' : '#FAFAFA',
                border: `1.5px solid ${checklist[item.key] ? '#86EFAC' : '#E5E7EB'}`,
              }}>
              <div className="w-6 h-6 rounded-full flex-shrink-0 flex items-center justify-center"
                style={{ background: checklist[item.key] ? '#22C55E' : '#E5E7EB' }}>
                {checklist[item.key] && <Check size={13} className="text-white" />}
              </div>
              <span className="text-sm font-medium" style={{ color: checklist[item.key] ? '#166534' : '#374151' }}>
                {item.emoji} {item.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Comentario general */}
      <div className="mb-4">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Observaciones generales</div>
        <textarea value={comentario} onChange={e => setComentario(e.target.value)}
          rows={3}
          placeholder="Ej: Se encontró manguera rota en N3, se reportó a coordinación…"
          className="w-full px-3 py-2.5 rounded-xl border text-sm outline-none resize-none"
          style={{ borderColor: '#E5E7EB', background: '#FAFAFA' }} />
      </div>

      {err && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#FEE2E2', color: '#991B1B' }}>
          <AlertCircle size={13} /> {err}
        </div>
      )}
      {ok && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
          style={{ background: '#D1FAE5', color: '#065F46', border: '1px solid #86EFAC' }}>
          <CheckCircle size={13} /> Reporte guardado correctamente
        </div>
      )}

      <button onClick={guardar} disabled={saving}
        className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98 disabled:opacity-50 mb-6"
        style={{ background: '#0E7490', color: '#fff' }}>
        {saving ? 'Guardando…' : reporteHoy ? '🔄 Actualizar reporte' : '❄️ Enviar reporte del cuarto frío'}
      </button>
    </div>
  )
}

// ─── MAIN ───────────────────────────────────────────────────────────────
export default function TecnicoApp() {
  const { personalData: tecnico, logout } = useAuth()
  // La pestaña activa sobrevive reinicios de la PWA (Android mata la pestaña
  // al abrir cámara/galería): el técnico vuelve exactamente donde estaba.
  const TABS_VALIDOS = ['recogidas', 'entregas', 'cuarto_frio', 'recibo', 'comprobantes', 'mis_cuadres']
  const [tab, setTab] = useState(() => {
    try {
      // Una bitácora sin responder gana sobre la pestaña guardada: cerrar la app
      // no sirve para saltarse la pregunta del recibo.
      if (leerBitacoraPendiente()) return 'recibo'
      const t = localStorage.getItem('tecnico_ui_tab')
      return TABS_VALIDOS.includes(t) ? t : 'recogidas'
    } catch (_) { return 'recogidas' }
  })
  useEffect(() => {
    try { localStorage.setItem('tecnico_ui_tab', tab) } catch (_) {}
  }, [tab])
  // El mensajero solo tiene Entregas y Mis pagos: si venía una pestaña guardada
  // de otro rol (o cambió de rol), la app abriría en una que ya no existe.
  useEffect(() => {
    if (tecnico?.rol === 'MENSAJERO' && !['entregas', 'mis_cuadres'].includes(tab)) setTab('entregas')
  }, [tecnico, tab])
  const [recogidas, setRecogidas] = useState([])
  // Traslados adicionales asignados (migr. 246/247): devolver la mascota a la
  // familia, reingresarla, llevarla a otra sede. Van con las recogidas.
  const [traslados, setTraslados] = useState([])
  const [entregas, setEntregas]   = useState([])
  // Pool: entregas publicadas sin dueño, que cualquiera puede tomar
  const [disponibles, setDisponibles] = useState([])
  const [tomando, setTomando]     = useState(null)   // id de la entrega que se está tomando
  // Estado de pago por concepto de los servicios de Entregas (mías + pool): qué
  // debe el propietario y qué la veterinaria (REPORTE ORBIT 23-nov). Va por
  // debajo, después de pintar, y solo cuando cambia la lista; si falla, las
  // tarjetas siguen con el saldo de siempre. Al completar se relee de la DB.
  const [pagosEntregas, setPagosEntregas] = useState({})
  const idsPagoEntregas = [...entregas, ...disponibles]
    .filter(e => !e.__compra && e.servicio_id).map(e => e.servicio_id).sort().join(',')
  useEffect(() => {
    if (!idsPagoEntregas) { setPagosEntregas({}); return }
    let vivo = true
    cargarPagoServicios(idsPagoEntregas.split(','))
      .then(m => { if (vivo) setPagosEntregas(m) })
      .catch(e => console.error('[entregas] estado de pago:', e.message))
    return () => { vivo = false }
  }, [idsPagoEntregas])
  // Filtro de fechas de las colas activas (vacío = todo; no oculta trabajo por defecto)
  const [recDesde, setRecDesde]   = useState('')
  const [recHasta, setRecHasta]   = useState('')
  const [entDesde, setEntDesde]   = useState('')
  const [entHasta, setEntHasta]   = useState('')
  const [busquedaEntrega, setBusquedaEntrega] = useState('')
  const [compPend, setCompPend]   = useState(0)   // comprobantes pendientes (badge)
  const [recibosPend, setRecibosPend] = useState(0) // recogidas sin recibo generado (badge)
  const [cuadresPend, setCuadresPend] = useState(0) // cuadres BORRADOR sin firmar (badge + aviso)
  const [sinCuadrar, setSinCuadrar] = useState(null) // servicios acumulados sin cuadrar (RPC 071)
  const [alertaCuadrar, setAlertaCuadrar] = useState(false) // modal al entrar
  const [loading, setLoading]     = useState(false)
  const [queryErr, setQueryErr]   = useState('')
  const [notif, setNotif]         = useState(null)
  const prevCountRef               = useRef(null)
  // Si la app se reinició con el picker de galería/cámara abierto (Android
  // mata la PWA por RAM), avisar al técnico: la imagen NO llegó
  const [avisoGaleria, setAvisoGaleria] = useState(false)
  useEffect(() => {
    try {
      const ts = parseInt(localStorage.getItem(PICKER_FLAG) || '0', 10)
      if (ts && Date.now() - ts < 3 * 60 * 1000) setAvisoGaleria(true)
      localStorage.removeItem(PICKER_FLAG)
    } catch (_) {}
  }, [])

  // Auto-test de almacenamiento: en teléfonos llenos Chrome rechaza escrituras
  // a localStorage/IndexedDB EN SILENCIO — toda la persistencia de Orbit
  // (borradores, fotos pendientes, pestaña, detector) muere sin síntoma. Si
  // pasa, mostrarlo en pantalla con los MB libres del sitio.
  const [storageRoto, setStorageRoto] = useState(null)
  useEffect(() => {
    ;(async () => {
      let detalle = ''
      try {
        localStorage.setItem('orbit_storage_test', '1')
        const ok = localStorage.getItem('orbit_storage_test') === '1'
        localStorage.removeItem('orbit_storage_test')
        if (!ok) detalle = 'localStorage no escribe'
      } catch (_) { detalle = 'localStorage bloqueado' }
      if (!detalle) {
        try {
          await stashPut('storage_test', new Blob(['x']))
          const r = await stashGetByPrefix('storage_test')
          await stashDelete('storage_test')
          if (!r.length) detalle = 'IndexedDB no escribe'
        } catch (_) { detalle = 'IndexedDB bloqueado' }
      }
      let libresMB = null
      if (navigator.storage?.estimate) {
        try {
          const { quota = 0, usage = 0 } = await navigator.storage.estimate()
          libresMB = Math.round((quota - usage) / 1048576)
        } catch (_) {}
      }
      if (!detalle && libresMB !== null && libresMB < 50) detalle = 'queda muy poco espacio'
      if (detalle) setStorageRoto(detalle + (libresMB !== null ? ` · libres ${libresMB} MB` : ''))
    })()
  }, [])
  const [reporteHoy,     setReporteHoy]     = useState(null)
  const [neverasActivas, setNeverasActivas] = useState([])
  const [misCF,          setMisCF]          = useState([])
  const [pendientesCF,   setPendientesCF]   = useState([])

  // ── Carga principal ─────────────────────────────────────────────────────────
  // Medido el 17-sep-2026 contra producción: la base contesta cada consulta en
  // 1–22 ms y el servidor va al 90 % libre, pero cada viaje al servidor cuesta
  // 300–600 ms desde un teléfono, y esto hacía ~14 viajes EN SERIE con el
  // spinner de pantalla completa hasta el último. Eran 4–8 s de "Cargando…"
  // para mostrar recogidas que ya estaban en mano tras el primer viaje. Y la
  // misma cadena corría después de cada acción del técnico, cada 30 s y en
  // cada evento realtime —incluido el canal de `entregas`, que no tiene filtro.
  //
  // Ahora va por fases, con las MISMAS consultas y las MISMAS reglas:
  //   A. lo que necesita la pantalla, todo en paralelo (un viaje) → se pinta.
  //   B. lo que depende de A (rezagados y gate de recibo), ya con pantalla.
  //   C. los contadores de las pestañas, en paralelo, y solo tras una acción
  //      del técnico o cada BADGES_MS: casi nunca cambian solos.
  // El spinner de pantalla completa sale SOLO en la primera carga. Después la
  // pantalla se queda montada y se refresca por debajo: mismo patrón que quitó
  // el "se reinicia" del Kanban (ref `primeraCarga`).
  const SELECT_SVC = `
      id, estado, estado_pago, metodo_pago, valor_total, valor_pagado, valor_eutanasia,
      mascota_id, fecha_ingreso,
      direccion_recogida, ciudad_recogida, barrio_recogida, indicaciones_recogida,
      mascotas:mascota_id (
        id_mascota, nombre, tamano, especie_id, peso_kg,
        especies ( nombre ),
        clientes:cliente_id ( nombre, apellido, whatsapp, email, telefono, telefono2 )
      ),
      recogidas ( id, contacto_nombre, contacto_telefono, tipo_lugar, fecha_programada, hora_programada, fecha_llegada, hora_llegada, notas, foto_recogida_url ),
      planes:plan_id ( nombre, codigo ),
      aliados:aliado_origen_id ( nombre, horario, telefono, whatsapp )
    `
  // Entregas: las mías + el pool de disponibles. El pool (DISPONIBLE, sin dueño)
  // lo ve todo mensajero/técnico y lo toma el primero que pueda; PENDIENTE es el
  // cascarón que crea el trigger al nacer el servicio y NO se muestra nunca.
  const SELECT_ENTREGA = `
    *,
    servicios:servicio_id (
      id, estado, valor_total, valor_pagado, estado_pago, valor_adicionales, entrega_parcial_en,
      mascotas:mascota_id (
        nombre, especie_id,
        especies ( nombre ),
        clientes:cliente_id ( nombre, apellido, whatsapp, telefono, telefono2 )
      ),
      planes:plan_id ( nombre )
    ),
    compra:compra_id (
      id, numero, total, valor_pagado, anulada_en,
      mascotas:mascota_id ( nombre, especie_id, especies ( nombre ) ),
      clientes:cliente_id ( nombre, apellido, whatsapp, telefono, telefono2 ),
      compra_recordatorio_items ( nombre, cantidad, estado )
    )
  `
  const CF_COLS = 'id, servicio_id, nevera_codigo, posicion, peso_kg, foto_pesaje_url'
  const primeraCarga    = useRef(true)
  const ultimoBadgesRef = useRef(0)
  const ultimoPoolRef   = useRef(0)

  const consultaEntregasMias = () => db.from('entregas').select(SELECT_ENTREGA)
    .eq('mensajero_id', tecnico.id)
    .in('estado', ['ASIGNADA', 'EN_CAMINO'])
    .order('fecha_programada', { ascending: true, nullsFirst: true })
  // 🩸 Solo entregas REALES: el servicio sigue sin entregar. Coordinación marca
  // ENTREGADO desde el Tablero sin tocar la entrega, y el 24-sep había 152
  // así en DISPONIBLE; como el pool traía las 100 más antiguas, de 94 reales
  // solo salían 25 y las recién preparadas nunca aparecían. El filtro va en la
  // consulta (`!inner`), no después: filtrar en el cliente no devuelve el cupo.
  // La migración 173 cierra esas entregas sola; esto es la segunda barrera.
  const consultaPool = () => db.from('entregas')
    .select(SELECT_ENTREGA.replace('servicios:servicio_id (', 'servicios:servicio_id!inner ('))
    .eq('estado', 'DISPONIBLE')
    .not('servicios.estado', 'in', '(ENTREGADO,CANCELADO)')
    .order('fecha_programada', { ascending: true, nullsFirst: true })
    .limit(500)
  // Entregas de COMPRAS de recordatorios sin servicio (migr. 204): no tienen
  // servicio, así que el `!inner` de arriba las deja por fuera. Van en su
  // propia consulta; la compra anulada o ya entregada se descarta al normalizar.
  const consultaPoolCompras = () => db.from('entregas')
    .select(SELECT_ENTREGA)
    .eq('estado', 'DISPONIBLE')
    .not('compra_id', 'is', null)
    .order('fecha_programada', { ascending: true, nullsFirst: true })
    .limit(200)
  const consultaPoolTodo = async () => {
    const [a, b] = await Promise.all([consultaPool(), consultaPoolCompras()])
    if (b.error) console.error('[entregas] pool de compras:', b.error.message)   // el pool de servicios sigue
    const data = [...(a.data || []), ...(b.data || [])]
      .sort((x, y) => (x.fecha_programada || '').localeCompare(y.fecha_programada || ''))
    return { data, error: a.error }
  }
  const sinCancelados = lista => (lista || []).map(entregaDeCompraComoServicio)
    .filter(e => e.servicios?.estado !== 'CANCELADO' && !e.__compraCerrada)

  // Refresco liviano de SOLO entregas (mías + pool). Lo dispara el canal de
  // `entregas` —que no tiene filtro: cualquier entrega de cualquier compañero—
  // y abrir la pestaña. Antes ese canal relanzaba la carga completa a todos
  // los técnicos a la vez.
  const cargarEntregas = useLecturaSerial(async () => {
    if (!tecnico) return
    const [{ data: entData }, { data: poolData }] = await Promise.all([consultaEntregasMias(), consultaPoolTodo()])
    ultimoPoolRef.current = Date.now()
    setEntregas(sinCancelados(entData))
    setDisponibles(sinCancelados(poolData))
  })

  const cargar = useLecturaSerial(async (silent = false) => {
    if (!tecnico) return
    if (!silent && primeraCarga.current) setLoading(true)
    setQueryErr('')
    const ahora = Date.now()
    // `silent` = sondeo o realtime. Lo que NO es silent lo disparó el técnico
    // (abrir la app o terminar una acción): ahí sí se refresca todo.
    const conBadges = !silent || (ahora - ultimoBadgesRef.current) > BADGES_MS
    const conPool   = !silent || (ahora - ultimoPoolRef.current)   > BADGES_MS
    try {
      // ── A. Lo que necesita la pantalla, TODO en paralelo ──
      const todayStr = hoyLocalISO()
      const [svcRes, cfMiosRes, cfRezagRes, entRes, poolRes, reporteRes, neverasRes, trasRes] = await Promise.all([
        // 1. Servicios asignados (sin join cuarto_frio para evitar errores)
        db.from('servicios')
          .select(SELECT_SVC)
          .eq('tecnico_id', tecnico.id)
          .in('estado', ['INGRESADO', 'EN_RECOGIDA', 'EN_CUARTO_FRIO'])
          .gte('fecha_ingreso', FECHA_CORTE)
          .order('fecha_ingreso', { ascending: false }),
        // 2. Cuarto frío de MIS servicios EN_CUARTO_FRIO. Se filtra por el
        //    servicio embebido para no depender de los ids de la consulta 1:
        //    son exactamente las filas que antes se pedían con `.in(idsCF)`,
        //    con cualquier fecha_salida, igual que entonces.
        db.from('cuarto_frio')
          .select(`${CF_COLS}, servicios!inner(id)`)
          .eq('servicios.tecnico_id', tecnico.id)
          .eq('servicios.estado', 'EN_CUARTO_FRIO'),
        // 1b. Rezagados de cuarto frío: mascotas FÍSICAMENTE en la nevera sin
        //    registro (sin nevera_codigo) cuyo servicio ya avanzó de estado por
        //    otro flujo (lote grupal completado, fotos del cliente, avance
        //    manual). El estado del servicio NO indica que la mascota salió de
        //    la nevera: el gate físico es cuarto_frio.fecha_salida (mismo
        //    principio que v_candidatos_tenjo). Sin esto, el técnico no puede
        //    registrar nevera/evidencia de esas mascotas. Medido: ~45 filas.
        //    Solo las de MIS servicios (antes traía las de todos los técnicos y
        //    esos ids iban a la URL de abajo; ver el lote de rezagados).
        db.from('cuarto_frio')
          .select(`${CF_COLS}, servicios!inner(id)`)
          .eq('servicios.tecnico_id', tecnico.id)
          .is('fecha_salida', null)
          .is('nevera_codigo', null),
        // 4. Entregas mías; el pool solo cuando toca (pesa: una fila con joins por entrega).
        consultaEntregasMias(),
        conPool ? consultaPoolTodo() : Promise.resolve({ data: null }),
        // 5. Reporte del día y neveras activas (desde tabla neveras)
        db.from('estado_cuarto_frio')
          .select('*, estado_nevera_reporte(*)')
          .eq('fecha', todayStr)
          .order('created_at', { ascending: false })
          .limit(1),
        db.from('neveras')
          .select('codigo, capacidad_kg')
          .eq('activa', true)
          .order('codigo'),
        // 6. Mis traslados pendientes (migr. 246/247). Si falla (migración aún no
        //    aplicada), la app sigue sin ellos: no se toca el resto.
        cargarTrasladosTecnico(tecnico.id),
      ])

      if (svcRes.error) { setQueryErr(svcRes.error.message); return }
      const servicios = svcRes.data || []
      const cfRezag   = cfRezagRes.data || []

      // ── 3. Fusionar cuarto_frio en cada servicio ──
      const cfMap = {}
      ;(cfMiosRes.data || []).forEach(cf => { cfMap[cf.servicio_id] = cf })
      const serviciosConCF = servicios.map(s => ({
        ...s,
        cuarto_frio_data: cfMap[s.id] || null,
      }))

      // Recogidas activas: solo INGRESADO y EN_RECOGIDA
      // EN_CUARTO_FRIO va exclusivamente al tab C. Frío
      const nuevasR = serviciosConCF.filter(s =>
        ['INGRESADO', 'EN_RECOGIDA'].includes(s.estado)
      )
      // Entregas de servicios cancelados no son tareas activas
      const nuevasE = sinCancelados(entRes.data)
      if (conPool) {
        setDisponibles(sinCancelados(poolRes.data))
        ultimoPoolRef.current = ahora
      }

      const nuevosT = trasRes || []
      const total = nuevasR.length + nuevosT.length
      if (silent && prevCountRef.current !== null && total > prevCountRef.current) {
        const diff = total - prevCountRef.current
        setNotif(`¡Nueva recogida asignada! (${diff} nueva${diff > 1 ? 's' : ''})`)
        playNotifSound()
        setTimeout(() => setNotif(null), 8000)
      }
      prevCountRef.current = total

      setReporteHoy(reporteRes.data?.[0] || null)
      // Usar neveras de la tabla; fallback a defaults si la tabla está vacía
      const codigosNeveras = (neverasRes.data || [])
        .map(n => n.codigo)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      setNeverasActivas(codigosNeveras.length > 0 ? codigosNeveras : NEVERAS_DEFAULT)

      // Mis registros en cuarto frío (ya registrados con nevera)
      setMisCF(serviciosConCF.filter(s =>
        s.estado === 'EN_CUARTO_FRIO' && s.cuarto_frio_data?.nevera_codigo
      ))
      setRecogidas(nuevasR)
      setTraslados(nuevosT)
      setEntregas(nuevasE)

      // Primer pintado: la pantalla ya tiene todo lo suyo. Lo que sigue corre
      // por debajo, con la pantalla puesta.
      if (!silent) setLoading(false)
      primeraCarga.current = false

      // ── B. Rezagados + gate de recibo (dependen de A) ──
      const idsRezag = cfRezag
        .map(cf => cf.servicio_id)
        .filter(id => !servicios.some(s => s.id === id))
      let rezagados = []
      if (idsRezag.length > 0) {
        // 🩸 En lotes de 20. Con ~30 ids + SELECT_SVC la URL pasaba de 4 KB;
        // PostgREST la devuelve entera en Content-Location y nginx respondía
        // "upstream sent too big header" → marcaba Kong como caído y por unos
        // segundos TODA petición de TODOS los usuarios salía 502 sin CORS
        // ("Failed to fetch"). Con el poll de 30 s se repetía sin parar
        // (2026-11-04: 1.231 502 en 24 h).
        const rezData = []
        for (let i = 0; i < idsRezag.length; i += 20) {
          const { data } = await db.from('servicios')
            .select(SELECT_SVC)
            .eq('tecnico_id', tecnico.id)
            .in('id', idsRezag.slice(i, i + 20))
            .in('estado', ['EN_PROCESO', 'EN_PRODUCCION'])
            .gte('fecha_ingreso', FECHA_CORTE)
          rezData.push(...(data || []))
        }
        const cfBySvc = Object.fromEntries(cfRezag.map(cf => [cf.servicio_id, cf]))
        rezagados = rezData.map(s => ({ ...s, cuarto_frio_data: cfBySvc[s.id] || null }))
      }
      // Pendientes de registro en C. Frío (seleccionaron nevera aún no) +
      // rezagados: en nevera sin registro aunque el servicio ya avanzó de estado.
      const pendientesCFArr = [
        ...serviciosConCF.filter(s =>
          s.estado === 'EN_CUARTO_FRIO' && !s.cuarto_frio_data?.nevera_codigo
        ),
        ...rezagados,
      ]
      // Gate por DB (NUNCA useState): la mascota no entra al cuarto frío sin
      // recibo generado. Basta con que exista la fila en recibos_tecnico — un
      // recibo en PAGO PENDIENTE también cuenta (el gate es "recibo generado",
      // no "pago cobrado").
      const idsPend = pendientesCFArr.map(s => s.id)
      let conRecibo = new Set()
      if (idsPend.length) {
        const { data: recsPend } = await db.from('recibos_tecnico')
          .select('servicio_id').in('servicio_id', idsPend)
        conRecibo = new Set((recsPend || []).map(r => r.servicio_id))
      }
      setPendientesCF(pendientesCFArr.map(s => ({ ...s, tiene_recibo: conRecibo.has(s.id) })))

      // ── C. Contadores de las pestañas: en paralelo y solo cuando toca ──
      if (!conBadges) return
      ultimoBadgesRef.current = ahora
      await Promise.all([
        // ── 6. Badge de comprobantes pendientes (recibos con pago digital sin comprobante) ──
        // Mismo criterio que la pestaña, o el badge manda a una pantalla que ya
        // está al día: que falte el `comprobanteUrl` en el jsonb NO significa que
        // falte la prueba —la oficina la sube colgada del SERVICIO, con
        // `recibo_id` NULL— ni que siga siendo tarea suya si el servicio ya se
        // cuadró y cerró con él.
        (async () => {
          try {
            setCompPend(await contarComprobantesPorSubir(tecnico.id))
          } catch (_) { /* badge best-effort */ }
        })(),

        // ── 6b. Badge de recibos por generar ──
        // La pestaña Recibos era la única del menú sin contador (`count: 0`): lo
        // único que de verdad exige acción del técnico —una mascota recogida sin
        // su recibo— era justo lo que no se anunciaba.
        //
        // MISMO CRITERIO Y MISMA VENTANA que la pestaña (`pisoRecibos()`), o el
        // badge manda a una pantalla que ya está al día — el error que hubo que
        // corregir en Comprobantes. Por eso tampoco descuenta los cuadrados: la
        // pestaña los sigue mostrando en "Por generar recibo", y un badge que
        // cuente distinto de lo que se ve es peor que no tener badge.
        //
        // Barato a propósito: pide SOLO ids (sin joins de mascota/plan), que es
        // lo que separa este conteo de recargar la pestaña entera. Medido el
        // 17-sep: 96-161 servicios por técnico en la ventana, 0-2 sin recibo.
        (async () => {
          try {
            // `dbTodo` y no `.select()` a secas: el servidor recorta en 1000 filas sin
            // avisar, y un badge recortado diría "al día" mintiendo. Hoy la ventana
            // deja 96-161 filas —lejísimos del tope— pero el día que alguien suba
            // DIAS_RECIBOS_RECIENTES el recorte no daría la cara.
            const svcVentana = await dbTodo(() => db.from('servicios')
              .select('id')
              .eq('tecnico_id', tecnico.id)
              .in('estado', ESTADOS_RECOGIDO)
              .gte('fecha_ingreso', pisoRecibos(''))
              .order('id'))
            const idsVentana = (svcVentana || []).map(s2 => s2.id)
            if (idsVentana.length === 0) setRecibosPend(0)
            else {
              const conRecibo = new Set(
                (await dbIn('recibos_tecnico', 'servicio_id', 'servicio_id', idsVentana))
                  .map(r => r.servicio_id)
              )
              setRecibosPend(idsVentana.filter(id => !conRecibo.has(id)).length)
            }
          } catch (_) { /* badge best-effort */ }
        })(),

        // ── 7. Cuadres BORRADOR pendientes de la firma del técnico ──
        // Pendiente = nunca confirmó, o confirmó otra versión (el monto cambió
        // después — misma regla del chip en Finanzas). Alimenta el badge de
        // "Mis pagos" y el aviso al abrir la app; sin su firma, gerencia no
        // puede cerrar el cuadre (migración 038).
        (async () => {
          try {
            const { data: cuadresBor } = await db.from('cuadres_tecnico')
              .select('id, tecnico_confirmado_en, tecnico_confirmado_monto, dinero_a_entregar')
              .eq('tecnico_id', tecnico.id).eq('estado', 'BORRADOR')
            setCuadresPend((cuadresBor || []).filter(c =>
              !c.tecnico_confirmado_en ||
              Number(c.tecnico_confirmado_monto) !== Number(c.dinero_a_entregar)
            ).length)
          } catch (_) { /* badge best-effort */ }
        })(),

        // ── 8. Servicios acumulados SIN CUADRAR (migración 071) ──
        // A partir de UMBRAL_CUADRAR se le avisa al técnico que vaya a cuadrar
        // cuentas. El conteo lo hace la DB para que sea el mismo que ve el
        // coordinador al generar el cuadre. Es la consulta más lenta de la app
        // (270 ms medidos): por eso va aquí y no en cada sondeo.
        (async () => {
          try {
            const { data: pend } = await db.rpc('servicios_sin_cuadrar_tecnico', {
              p_tecnico_id: tecnico.id,
              p_desde:      FECHA_CORTE,
            })
            if (pend) {
              setSinCuadrar(pend)
              // El modal salta UNA vez al día: insistir en cada carga (hay polling)
              // volvería la app inusable en la calle.
              if (Number(pend.total) >= UMBRAL_CUADRAR) {
                try {
                  const clave = `orbit_alerta_cuadrar_${tecnico.id}`
                  if (localStorage.getItem(clave) !== hoyLocalISO()) setAlertaCuadrar(true)
                } catch (_) { setAlertaCuadrar(true) }
              }
            }
          } catch (_) { /* aviso best-effort: nunca bloquea la operación */ }
        })(),
      ])
    } finally {
      if (!silent) setLoading(false)
      primeraCarga.current = false
    }
  })

  useEffect(() => {
    if (!tecnico) return
    cargar()
    const detener = sondearVisible(POLL, () => cargar(true), { inmediato: false })
    const serviciosCambiados = agruparRefresco(() => cargar(true), 200)
    const entregasCambiadas = agruparRefresco(cargarEntregas, 150)
    const canal = db
      .channel(`tecnico-servicios-${tecnico.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'servicios',
        filter: `tecnico_id=eq.${tecnico.id}`,
      }, serviciosCambiados)
      .subscribe()
    // El pool es compartido: si un compañero toma una entrega, debe desaparecer
    // de mi lista sin esperar al polling (si no, la toco y me sale "ya la tomaron").
    // Solo refresca entregas: este canal no tiene filtro y dispara para todos.
    const canalEnt = db
      .channel(`tecnico-entregas-${tecnico.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'entregas' },
        entregasCambiadas)
      .subscribe()
    return () => {
      detener()
      serviciosCambiados.cancelar()
      entregasCambiadas.cancelar()
      db.removeChannel(canal)
      db.removeChannel(canalEnt)
    }
  }, [tecnico, cargar, cargarEntregas])

  // El pool ya no viaja en cada sondeo: al abrir la pestaña se pide fresco.
  useEffect(() => {
    if (tab === 'entregas') cargarEntregas()
  }, [tab, cargarEntregas])

  // Al volver a C. Frío, refrescar el estado del recibo (el gate "no entra sin
  // recibo" es por DB): un recibo en PAGO PENDIENTE no toca `servicios`, así que
  // el realtime no lo detecta — esta recarga garantiza `tiene_recibo` al día.
  useEffect(() => {
    if (tab === 'cuarto_frio') cargar(true)
  }, [tab, cargar])

  // Obtener IDs de coordinadores/admins para notificarlos
  async function getCoordinadores() {
    const { data } = await db.from('personal')
      .select('id, nombre, apellido')
      .in('rol_principal_id', [1, 6]) // COORDINADOR=1, ADMIN=6
      .eq('activo', true)
    return data || []
  }

  // La UI del técnico puede estar desactualizada cuando coordinación cancela:
  // verificar contra DB antes de cualquier acción operativa sobre el servicio
  async function estaCancelado(svcId) {
    const { data } = await db.from('servicios').select('estado').eq('id', svcId).maybeSingle()
    return data?.estado === 'CANCELADO'
  }

  async function iniciarRecogida(svc, hora) {
    if (await estaCancelado(svc.id)) {
      alert('⚠️ Este servicio fue cancelado por coordinación. No realices la recogida.')
      await cargar()
      return
    }
    const { error } = await db.from('servicios').update({ estado: 'EN_RECOGIDA' }).eq('id', svc.id)
    if (error) throw new Error(error.message)
    const recogidaId = svc.recogidas?.[0]?.id
    if (recogidaId && hora) {
      await db.from('recogidas').update({ hora_programada: hora }).eq('id', recogidaId)
    }

    // ── Aviso a la veterinaria (solo recogidas EN la clínica) ──
    // Sale por la línea de veterinarias en este mismo instante: es el momento en
    // que la hora existe. Va DESPUÉS de guardarla y envuelto en try/catch a
    // propósito — la hora ya está en DB, así que un fallo de Meta o de red no
    // puede dejar al técnico sin poder salir ni pidiéndole repetir el paso.
    // El backend decide a quién y si aplica; aquí no se replica esa regla.
    let avisoVet = { enviado: false, motivo: 'no_intentado' }
    try {
      // Con tope: en red móvil un fetch se cuelga sin dar error, y el sheet se
      // quedaría en "Iniciando ruta…" para siempre por un aviso que ni siquiera
      // es el paso del técnico. El backend ya reclamó el envío, así que vencer
      // el plazo aquí no manda el mensaje dos veces.
      avisoVet = await conLimite(
        orbitApi('/recogidas/aviso-vet', { method: 'POST', body: { servicio_id: svc.id, hora } }),
        AVISO_VET_TIMEOUT_MS,
        'El aviso a la veterinaria tardó demasiado.',
      )
    } catch (e) {
      avisoVet = { enviado: false, motivo: 'error_red', error: e?.message }
      console.error('[aviso-vet] hora guardada, falló el aviso:', e?.message)
    }

    // Notificar a todos los coordinadores
    const coords = await getCoordinadores()
    const mascotaNombre = svc.mascotas?.nombre || 'la mascota'
    const recogida = svc.recogidas?.[0]
    const tipoLugar = recogida?.tipo_lugar
    const lugar = recogida?.contacto_nombre || svc.direccion_recogida || 'destino'
    const waCliente = svc.mascotas?.clientes?.whatsapp
    const waTelContacto = recogida?.contacto_telefono
    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'TECNICO_INICIO_RUTA',
      titulo:           `${tecnico?.nombre} inició ruta`,
      mensaje:          `Sale a recoger a ${mascotaNombre}. Hora estimada: ${hora}. Destino: ${lugar}`,
      servicio_id:      svc.id,
      datos: {
        hora_llegada:   hora,
        mascota:        mascotaNombre,
        lugar,
        direccion:      svc.direccion_recogida || lugar,
        tipo_lugar:     tipoLugar,
        tecnico_nombre: `${tecnico?.nombre || ''} ${tecnico?.apellido || ''}`.trim(),
        wa_cliente:     tipoLugar !== 'CLINICA_ALIADA' ? waCliente : null,
        wa_aliado:      tipoLugar === 'CLINICA_ALIADA'  ? (waTelContacto || waCliente) : null,
        // Para que el Kanban NO le ofrezca al coordinador un wa.me hacia una
        // clínica a la que Orbit acaba de escribirle: recibiría el mismo aviso
        // dos veces, una por la línea de veterinarias y otra por el celular de
        // quien esté de turno.
        aviso_vet:      avisoVet,
      },
    })))

    // Rastro en el servicio: quién avisó, a qué número y a qué hora. La novedad
    // es lo que se ve en la ficha; `recogidas.aviso_vet_*` guarda el detalle.
    if (avisoVet?.enviado) {
      await db.from('novedades_servicio').insert({
        servicio_id:    svc.id,
        tipo_novedad:   'NOTA',
        descripcion:    `📲 Se le avisó a ${avisoVet.clinica || 'la veterinaria'} (${avisoVet.destino || 'su WhatsApp'}) que ${tecnico?.nombre || 'el técnico'} recoge a ${mascotaNombre} sobre las ${hora}.`,
        registrado_por: tecnico?.id || null,
      }).then(({ error: e }) => { if (e) console.error('[aviso-vet] novedad:', e.message) })
      setNotif(`📲 Avisamos a ${avisoVet.clinica || 'la veterinaria'}: recoges a ${mascotaNombre} sobre las ${hora}.`)
      setTimeout(() => setNotif(null), 6000)
    }

    await cargar()
  }

  // Sella la hora REAL de llegada al sitio. Entre llegar y completar la recogida
  // (foto + recibo) pueden pasar 30 minutos, así que hora_realizada no sirve para
  // medir cumplimiento de la cita ni tiempo en sitio.
  async function confirmarLlegadaRecogida(svc, recogidaId) {
    if (await estaCancelado(svc.id)) {
      await cargar()
      throw new Error('Este servicio fue cancelado por coordinación. No realices la recogida — comunícate con el coordinador.')
    }
    if (!recogidaId) throw new Error('Esta recogida no tiene registro asociado. Avisa al coordinador.')

    // Idempotente: doble toque o reintento con señal mala NO debe pisar la hora
    // original de llegada. Se verifica contra DB, no contra el estado en memoria.
    const { data: rec } = await db.from('recogidas')
      .select('hora_llegada').eq('id', recogidaId).maybeSingle()
    if (rec?.hora_llegada) { await cargar(); return }

    const now   = new Date()
    const fecha = hoyLocalISO(now)
    const hora  = now.toTimeString().slice(0, 5)

    const { error } = await db.from('recogidas').update({
      fecha_llegada:          fecha,
      hora_llegada:           hora,
      llegada_registrada_por: tecnico?.id || null,
    }).eq('id', recogidaId)
    if (error) throw new Error(error.message)

    // La hora ya quedó sellada: si falla la bitácora o el aviso, no se bloquea
    // al técnico ni se le pide repetir el paso.
    try {
      const mascotaNombre = svc.mascotas?.nombre || 'la mascota'
      const recogida = svc.recogidas?.[0]
      const lugar    = recogida?.contacto_nombre || svc.direccion_recogida || 'destino'
      const estimada = recogida?.hora_programada ? String(recogida.hora_programada).slice(0, 5) : null

      await db.from('novedades_servicio').insert({
        servicio_id:    svc.id,
        tipo_novedad:   'NOTA',
        descripcion:    `📍 ${tecnico?.nombre || 'El técnico'} confirmó llegada al sitio a las ${hora}.${estimada ? ` Hora estimada al iniciar ruta: ${estimada}.` : ''}`,
        registrado_por: tecnico?.id || null,
      })

      const coords = await getCoordinadores()
      await Promise.all(coords.map(c => crearNotificacion({
        para_personal_id: c.id,
        de_personal_id:   tecnico?.id,
        tipo:             'TECNICO_LLEGADA',
        titulo:           `${tecnico?.nombre} llegó al sitio`,
        mensaje:          `Llegó a recoger a ${mascotaNombre} a las ${hora}. Lugar: ${lugar}`,
        servicio_id:      svc.id,
        datos: {
          hora_llegada:   hora,
          fecha_llegada:  fecha,
          hora_estimada:  estimada,
          mascota:        mascotaNombre,
          lugar,
          tecnico_nombre: `${tecnico?.nombre || ''} ${tecnico?.apellido || ''}`.trim(),
        },
      })))
    } catch (e) {
      console.error('[llegada] hora registrada, falló el aviso:', e?.message)
    }

    setNotif(`📍 Llegada registrada a las ${hora}.`)
    setTimeout(() => setNotif(null), 5000)
    await cargar()
  }

  // A quién hay que avisarle cuando algo se tuerce: la CLÍNICA si la recogida es
  // en una veterinaria, el PROPIETARIO si es a domicilio. Misma regla que el
  // aviso de la hora, para que el coordinador no tenga que adivinar el número ni
  // acabe escribiéndole al dueño de una mascota que está en una clínica.
  function destinatarioNovedad(svc) {
    const recogida  = svc.recogidas?.[0]
    const esClinica = recogida?.tipo_lugar === 'CLINICA_ALIADA'
    const waCliente = svc.mascotas?.clientes?.whatsapp || null
    return {
      tipo_lugar:  recogida?.tipo_lugar || null,
      es_clinica:  esClinica,
      destino:     esClinica ? 'VETERINARIA' : 'PROPIETARIO',
      nombre:      esClinica ? (recogida?.contacto_nombre || 'la veterinaria')
                             : `${svc.mascotas?.clientes?.nombre || ''} ${svc.mascotas?.clientes?.apellido || ''}`.trim(),
      wa_cliente:  esClinica ? null : waCliente,
      wa_aliado:   esClinica ? (recogida?.contacto_telefono || waCliente) : null,
    }
  }

  // Deja la novedad ANOTADA en la recogida, no solo en una notificación.
  //
  // 🩸 Las notificaciones se auto-expiran a los DIAS_EXPIRA_ALERTA y se llevan
  // consigo la única señal de que nadie avisó — la misma lección que ya costó el
  // aviso de la hora de recogida. Estas columnas (migración 165) son el pendiente
  // que el tablero puede volver a preguntar mañana.
  //
  // `novedad_avisada_*` se limpia a propósito: una novedad nueva es un aviso
  // nuevo, y heredar el "ya avisado" del problema anterior dejaría a la familia
  // sin saber lo de HOY.
  async function marcarNovedadEnRecogida(svc, tipo, motivo) {
    const { error } = await db.from('recogidas').update({
      novedad_tipo:            tipo,
      novedad_motivo:          (motivo || '').slice(0, 500) || null,
      novedad_reportada_en:    new Date().toISOString(),
      novedad_reportada_por:   tecnico?.id || null,
      novedad_avisada_en:      null,
      novedad_avisada_destino: null,
      novedad_avisada_por:     null,
      novedad_avisada_via:     null,
      novedad_avisada_nota:    null,
    }).eq('servicio_id', svc.id)
    // No bloquea el reporte: lo urgente es que coordinación se entere. Si esto
    // falla queda la notificación y la novedad, que es el lado seguro.
    if (error) console.error('[novedad-ruta] no se pudo marcar en recogidas:', error.message)
  }

  async function declinarRecogida(svc, motivo) {
    const coords = await getCoordinadores()
    const mascotaNombre = svc.mascotas?.nombre || 'la mascota'
    const dest = destinatarioNovedad(svc)

    await marcarNovedadEnRecogida(svc, 'DECLINA', motivo)

    // Hasta la migración 165 esto NO dejaba novedad: 18 declinaciones entre mayo
    // y julio de las que no queda constancia en la ficha del servicio.
    await db.from('novedades_servicio').insert({
      servicio_id:    svc.id,
      tipo_novedad:   'NOTA',
      descripcion:    `🚫 ${tecnico?.nombre || 'El técnico'} no puede aceptar la recogida de ${mascotaNombre}.${motivo ? ` Motivo: ${motivo}.` : ''} Pendiente avisarle a ${dest.destino === 'VETERINARIA' ? 'la veterinaria' : 'el propietario'} y reasignar.`,
      registrado_por: tecnico?.id || null,
    }).then(({ error: e }) => { if (e) console.error('[declina] novedad:', e.message) })

    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'TECNICO_DECLINA',
      titulo:           `${tecnico?.nombre} no puede aceptar`,
      mensaje:          `No puede recoger a ${mascotaNombre}. ${motivo ? `Motivo: ${motivo}` : ''} Reasignar técnico.`,
      servicio_id:      svc.id,
      datos:            {
        motivo,
        mascota:        mascotaNombre,
        tecnico_nombre: `${tecnico?.nombre || ''} ${tecnico?.apellido || ''}`.trim(),
        ...dest,
      },
    })))
  }

  async function reportarProblemaRuta(svc, motivo) {
    const mascotaNombre = svc.mascotas?.nombre || 'la mascota'
    // El destinatario se resuelve ANTES de limpiar el técnico de la recogida:
    // después de eso `svc` sigue en memoria, pero mejor no depender de ello.
    const dest = destinatarioNovedad(svc)

    // 1. Revertir a INGRESADO y limpiar técnico asignado
    await db.from('servicios').update({
      estado:     'INGRESADO',
      tecnico_id: null,
    }).eq('id', svc.id)
    await db.from('recogidas').update({ tecnico_id: null }).eq('servicio_id', svc.id)

    // 2. Dejar el pendiente anotado en la recogida (migración 165) y la novedad
    //    en el servicio. Lo primero es lo que el tablero vuelve a preguntar
    //    mañana; la notificación de abajo se expira sola.
    await marcarNovedadEnRecogida(svc, 'PROBLEMA_RUTA', motivo)

    await db.from('novedades_servicio').insert({
      servicio_id:    svc.id,
      tipo_novedad:   'NOTA',
      descripcion:    `⚠️ Problema en ruta reportado por ${tecnico?.nombre || 'el técnico'}. ${motivo ? `Motivo: ${motivo}` : ''} Servicio devuelto a INGRESADO para reasignación. Pendiente avisarle a ${dest.destino === 'VETERINARIA' ? 'la veterinaria' : 'el propietario'}.`,
      registrado_por: tecnico?.id || null,
    })

    // 3. Notificar coordinadores con alerta urgente
    const coords = await getCoordinadores()
    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'TECNICO_PROBLEMA_RUTA',
      titulo:           `⚠️ Problema en ruta — ${tecnico?.nombre}`,
      mensaje:          `No puede completar la recogida de ${mascotaNombre}. ${motivo ? `Motivo: ${motivo}` : ''} Reasignar urgente.`,
      servicio_id:      svc.id,
      datos:            {
        motivo,
        mascota:        mascotaNombre,
        tecnico_nombre: `${tecnico?.nombre || ''} ${tecnico?.apellido || ''}`.trim(),
        ...dest,
      },
    })))

    await cargar()
  }

  async function completarRecogida(svc, recogidaId, valorCobrado = 0) {
    if (await estaCancelado(svc.id)) {
      await cargar()
      throw new Error('Este servicio fue cancelado por coordinación. No completes la recogida — comunícate con el coordinador.')
    }
    const { error } = await db.from('servicios').update({ estado: 'EN_CUARTO_FRIO' }).eq('id', svc.id)
    if (error) throw new Error(error.message)

    if (valorCobrado > 0) {
      const nuevoPagado = (svc.valor_pagado || 0) + valorCobrado
      const total = svc.valor_total || 0
      const nuevoEstado = nuevoPagado >= total ? 'COMPLETO' : 'PARCIAL'
      await db.from('servicios').update({
        valor_pagado: nuevoPagado,
        estado_pago:  nuevoEstado,
      }).eq('id', svc.id)
      const pendienteRestante = total - nuevoPagado
      await db.from('novedades_servicio').insert({
        servicio_id:    svc.id,
        tipo_novedad:   'PAGO_RECIBIDO',
        descripcion:    nuevoEstado === 'COMPLETO'
          ? `Técnico recogió ${fmt(valorCobrado)} — pago completo`
          : `Técnico recogió ${fmt(valorCobrado)}. Queda pendiente: ${fmt(pendienteRestante)}`,
        valor_ajuste:   valorCobrado,
        registrado_por: tecnico?.id || null,
      })
    }

    if (recogidaId) {
      const now = new Date()
      await db.from('recogidas').update({
        fecha_realizada: hoyLocalISO(now),
        hora_realizada:  now.toTimeString().slice(0, 5),
      }).eq('id', recogidaId)
    }

    // Ítems que el técnico entrega/recoge en la recogida (huella mechón, cápsula,
    // amuleto, evidencias…) pasan solos a EN_PROCESO: ya no exigen el paso de
    // "iniciar" en Producción, solo el cierre. No bloquea la recogida si falla.
    try {
      const { data: itemsTec } = await db.from('servicio_recordatorios')
        .select('id, estado, recordatorios(recolecta_tecnico)')
        .eq('servicio_id', svc.id)
        .neq('origen', 'REMOVIDO')
      const idsTec = (itemsTec || [])
        .filter(i => i.estado === 'PENDIENTE' && i.recordatorios?.recolecta_tecnico)
        .map(i => i.id)
      if (idsTec.length) {
        await db.from('servicio_recordatorios')
          .update({ estado: 'EN_PROCESO' })
          .in('id', idsTec)
      }
    } catch (_) { /* no bloquea la recogida */ }

    setNotif('✅ Recogida completada. Genera el recibo para poder ingresar la mascota al cuarto frío.')
    setTimeout(() => setNotif(null), 8000)
    await cargar()
    // Flujo guiado: ir directo al recibo de ESTA mascota (ReciboTab lo auto-abre
    // vía tecnico_recibo_sel). La mascota no entra al cuarto frío sin recibo.
    try { localStorage.setItem('tecnico_recibo_sel', svc.id) } catch (_) {}
    setTab('recibo')
  }

  async function confirmarCuartoFrio(svc, { cfId, peso, nevera, fotoUrl }) {
    // Gate por DB (defensa en profundidad ante UI desactualizada): la mascota
    // no entra al cuarto frío sin recibo generado. No confía en el estado en
    // memoria — verifica contra recibos_tecnico igual que estaCancelado().
    const { data: reciboExiste } = await db.from('recibos_tecnico')
      .select('id').eq('servicio_id', svc.id).limit(1).maybeSingle()
    if (!reciboExiste) {
      await cargar()
      throw new Error('Genera el recibo antes de ingresar la mascota al cuarto frío.')
    }
    const pesoNum = parseFloat(peso) || null
    const datosCF = {
      nevera_codigo:   nevera,
      peso_kg:         pesoNum,
      estado:          'REFRIGERADO',
      foto_pesaje_url: fotoUrl || null,
    }
    let cuartoFrioId = cfId
    if (cfId) {
      const { error } = await db.from('cuarto_frio').update(datosCF).eq('id', cfId)
      if (error) throw new Error(error.message)
    } else {
      // El trigger de DB debió crear la fila al crear el servicio; si no existe
      // (servicio antiguo), crearla aquí — antes nevera/peso/foto se perdían en silencio
      const { data, error } = await db.from('cuarto_frio')
        .insert({ servicio_id: svc.id, ...datosCF }).select('id').single()
      if (error) throw new Error(error.message)
      cuartoFrioId = data?.id
    }

    // Hora REAL de ingreso a la nevera + bitácora. La nevera ya quedó guardada:
    // si esto falla no se bloquea al técnico ni se le pide repetir el paso.
    try {
      await registrarIngresoCuartoFrio(cuartoFrioId, {
        personalId:  tecnico?.id || null,
        neveraNueva: nevera,
        notas:       `Ingreso registrado por ${tecnico?.nombre || 'el técnico'}${pesoNum ? ` · ${pesoNum} kg` : ''}`,
      })
    } catch (e) {
      console.error('[cuarto frío] nevera guardada, falló el sello de hora:', e?.message)
    }
    // El peso de báscula pasa a ser el oficial para la mascota
    if (pesoNum && svc.mascotas?.id_mascota) {
      const pesoPrevio = parseFloat(svc.mascotas?.peso_kg) || 0
      await db.from('mascotas').update({ peso_kg: pesoNum }).eq('id_mascota', svc.mascotas.id_mascota)
      // Si el peso de báscula cambió de rango, el precio del servicio se actualiza
      // automáticamente (en silencio: el técnico no gestiona precios). Centralizado
      // en lib/precios.js para que el valor siga al peso oficial.
      if (Math.abs(pesoNum - pesoPrevio) > 0.01) {
        try {
          await aplicarRecalculoPorPeso(svc.mascotas.id_mascota, pesoNum, svc.mascotas?.especie_id, 'peso', {
            pesoAnterior: pesoPrevio || null, origen: 'TECNICO', registradoPor: tecnico?.id || null,
          })
        } catch (_) {}
      }
    }
    await cargar()
  }

  // Tomar una entrega del pool. El UPDATE es condicional (sigue DISPONIBLE y sin
  // dueño): si dos personas la tocan a la vez, la segunda no actualiza ninguna
  // fila y se entera de que ya se la llevaron, en vez de pisar al primero.
  async function tomarEntrega(ent) {
    setTomando(ent.id)
    try {
      const { data, error } = await db.from('entregas')
        .update({ mensajero_id: tecnico.id, estado: 'ASIGNADA', tomada_en: new Date().toISOString() })
        .eq('id', ent.id)
        .eq('estado', 'DISPONIBLE')
        .is('mensajero_id', null)
        .select('id')
      if (error) throw new Error(error.message)
      if (!data?.length) {
        setNotif('Otro compañero tomó esa entrega primero.')
        setTimeout(() => setNotif(null), 6000)
        await cargar(true)
        return
      }
      const coords = await getCoordinadores()
      const mascota = ent.servicios?.mascotas?.nombre || 'mascota'
      await Promise.all(coords.map(c => crearNotificacion({
        para_personal_id: c.id,
        de_personal_id:   tecnico?.id,
        tipo:             'ENTREGA_TOMADA',
        titulo:           `${tecnico?.nombre} tomó una entrega`,
        mensaje:          `${mascota} · ${ent.direccion_entrega || 'sin dirección'}`,
        servicio_id:      ent.servicio_id,
      })))
      await cargar()
    } catch (e) {
      setNotif(e.message || 'No se pudo tomar la entrega')
      setTimeout(() => setNotif(null), 6000)
    } finally {
      setTomando(null)
    }
  }

  // Devolver al pool una entrega que tomé y no voy a hacer. Solo antes de salir:
  // ya EN_CAMINO el servicio quedó en EN_ENTREGA y hay que resolverla.
  async function soltarEntrega(ent) {
    const { error } = await db.from('entregas')
      .update({ mensajero_id: null, estado: 'DISPONIBLE', tomada_en: null })
      .eq('id', ent.id)
      .eq('estado', 'ASIGNADA')
      .eq('mensajero_id', tecnico.id)
    if (error) throw new Error(error.message)
    await cargar()
  }

  async function marcarSalida(ent) {
    // `aceptada_en` es la hora real de salida: con ella el tablero puede decir
    // cuánto pasó entre que salió y entregó (antes solo quedaba el estado).
    // Solo desde ASIGNADA: con la pantalla vieja, una ya entregada no vuelve atrás.
    const { data, error } = await db.from('entregas')
      .update({ estado: 'EN_CAMINO', aceptada_en: new Date().toISOString() })
      .eq('id', ent.id)
      .eq('estado', 'ASIGNADA')
      .select('id')
    if (error) throw new Error(error.message)
    if (!data?.length) throw new Error('Esta entrega cambió. Actualiza la lista.')
    // Una compra sin servicio no tiene servicio que mover a EN_ENTREGA.
    if (!ent.__compra) await db.from('servicios').update({ estado: 'EN_ENTREGA' }).eq('id', ent.servicio_id)
  }

  // «Iniciar mi ruta»: pone en camino, de una vez, las entregas que ya tomó. Es lo
  // que le avisa a cada familia que van en camino (migr. 268): marcándolas una por
  // una al llegar a la puerta, ese aviso nunca alcanzaba a servir.
  async function iniciarRuta(lista) {
    const salieron = [], fallaron = []
    for (const ent of lista) {
      try { await marcarSalida(ent); salieron.push(ent) }
      catch (e) { console.error('[ruta]', ent.id, e?.message); fallaron.push(ent) }
    }
    const nombre = e => e.servicios?.mascotas?.nombre || 'mascota'
    if (salieron.length) {
      const coords = await getCoordinadores()
      await Promise.all(coords.map(c => crearNotificacion({
        para_personal_id: c.id,
        de_personal_id:   tecnico?.id,
        tipo:             'ENTREGA_EN_CAMINO',
        titulo:           `${tecnico?.nombre} inició su ruta`,
        mensaje:          `${salieron.length} entrega${salieron.length > 1 ? 's' : ''} en camino: ${salieron.map(nombre).join(', ')}`,
      }))).catch(e => console.error('[ruta] aviso a coordinación:', e?.message))
    }
    setNotif(fallaron.length
      ? `No se pudo iniciar: ${fallaron.map(nombre).join(', ')}. Revisa e intenta de nuevo.`
      : 'Ruta iniciada. ¡Buen viaje!')
    setTimeout(() => setNotif(null), 6000)
    await cargar()
  }

  async function aceptarEntrega(ent) {
    await marcarSalida(ent)
    // Notificar coordinadores
    const coords = await getCoordinadores()
    const mascota = ent.servicios?.mascotas?.nombre || 'mascota'
    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'ENTREGA_EN_CAMINO',
      titulo:           `${tecnico?.nombre} salió a entregar`,
      mensaje:          `Entrega de ${mascota} en camino. Dir: ${ent.direccion_entrega || '—'}`,
      servicio_id:      ent.servicio_id,
    })))
    await cargar()
  }

  // Entrega de un servicio con lo que se entregó y lo que se cobró, concepto por
  // concepto. Mismas reglas que el cobro por saldo (migr. 151/152/213): todo se
  // RELEE de la DB, el servicio se escribe primero y en un solo update (estado +
  // plata), la plata nunca pasa del saldo real y, si el mensajero recibió dinero
  // por algo que ya figuraba pagado, igual se le anota (él tiene el efectivo) con
  // aviso de posible doble cobro. Lo nuevo:
  //   · cada pago queda atado a SU adicional (PAGO_RECIBIDO con
  //     servicio_recordatorio_id, migr. 174): Finanzas, Producción y la carta lo
  //     ven pagado y no lo vuelven a cobrar;
  //   · el saldo de la veterinaria no se toca ni se le cobra al propietario;
  //   · lo que NO entregó sigue pendiente de entrega.
  async function completarEntregaPorConceptos(ent, patch, cobro, nombreCliente, now) {
    const svcPago   = { estado: 'ENTREGADO' }
    const novedades = []
    const quien     = [tecnico?.nombre, tecnico?.apellido].filter(Boolean).join(' ') || 'el mensajero'
    let resumenPlata = ''

    if (cobro.decision === 'COBRE') {
      const [{ data: sv, error: svErr }, pagoNow] = await Promise.all([
        db.from('servicios').select('valor_total, valor_pagado').eq('id', ent.servicio_id).maybeSingle(),
        cargarPagoServicio(ent.servicio_id),
      ])
      if (svErr) throw new Error('No se pudo leer el saldo del servicio: ' + svErr.message)
      if (!pagoNow) throw new Error('No se pudo leer el estado de pago del servicio')
      const total     = Number(sv?.valor_total  || 0)
      const pagado    = Number(sv?.valor_pagado || 0)
      const saldoReal = Math.max(0, total - pagado)
      const vigentes  = Object.fromEntries(conceptosCobrables(pagoNow).map(c => [c.key, c]))
      // Lo que eligió, con el valor que REALMENTE le falta hoy a cada concepto,
      // y entre todos nunca más que el saldo real del servicio.
      let resto = saldoReal
      const lineas = (cobro.conceptos || []).map(k => vigentes[k]).filter(Boolean)
        .map(c => { const m = Math.min(c.monto, resto); resto -= m; return { ...c, monto: m } })
        .filter(c => c.monto > 0)
      const cobrado       = lineas.reduce((s, c) => s + c.monto, 0)
      const montoRecibido = Math.max(cobrado, Number(cobro.montoMostrado) || 0)

      if (montoRecibido > 0) {
        patch.cobro_monto            = montoRecibido
        patch.cobro_metodo           = cobro.metodo
        patch.cobro_comprobante_path = cobro.comprobante?.path || null
        patch.cobro_registrado_en    = now.toISOString()
        patch.cobro_registrado_por   = tecnico?.id || null
      }
      if (cobrado > 0) {
        const nuevoPagado = pagado + cobrado
        svcPago.valor_pagado = nuevoPagado
        svcPago.estado_pago  = calcularEstadoPago(total, nuevoPagado)
        svcPago.metodo_pago  = cobro.metodo
        const quedaProp = Math.max(0, pagoNow.pendientePropietario - cobrado)
        lineas.forEach((c, i) => novedades.push({
          tipo_novedad:             'PAGO_RECIBIDO',
          servicio_recordatorio_id: c.itemId || null,
          concepto_pago:            c.nombre,
          valor_ajuste:             c.monto,
          descripcion: `Cobrado en la entrega: ${c.nombre} ${fmt(c.monto)} (${cobro.metodo})`
            + `${i === 0 && cobro.comprobante ? ', comprobante adjunto' : ''}. Recibido por ${quien}.`
            + (i === lineas.length - 1 && quedaProp > 0
              ? ` Queda pendiente del propietario ${fmt(quedaProp)}${(cobro.nota || '').trim() ? `: ${cobro.nota.trim()}` : ''}.` : ''),
        }))
        resumenPlata = ` Cobró ${fmt(cobrado)} en ${cobro.metodo} (${lineas.map(c => c.nombre).join(', ')}).`
          + (quedaProp > 0 ? ` Queda pendiente del propietario ${fmt(quedaProp)}.` : '')
      }
      if (montoRecibido > cobrado) {
        // Recibió plata por algo que ya figuraba pagado (lo pagaron por otro lado
        // mientras venía en camino, o es un reintento). No se suma al servicio
        // para no duplicarlo; el dinero queda a su cargo en el cuadre.
        novedades.push({
          tipo_novedad: 'NOTA',
          descripcion:  `⚠️ ${quien} recibió ${fmt(montoRecibido)} en la entrega (${cobro.metodo}), pero solo ${fmt(cobrado)} seguía pendiente. `
                      + 'La diferencia no se sumó al pago del servicio para no duplicarlo y quedó a cargo del mensajero en su cuadre. '
                      + 'Revisar si el propietario pagó dos veces.',
        })
        resumenPlata += ` ⚠️ Recibió ${fmt(montoRecibido - cobrado)} de más sobre lo pendiente — revisar doble cobro.`
      }
    } else if (cobro.decision === 'NO_COBRE') {
      patch.cobro_no_realizado_motivo = cobro.motivo.trim().slice(0, 500)
      novedades.push({ tipo_novedad: 'NOTA', descripcion: `Entregado SIN cobrar lo pendiente del propietario. Motivo: ${cobro.motivo.trim()}` })
      resumenPlata = ` ⚠️ Sin cobrar: ${patch.cobro_no_realizado_motivo}`
    }

    // Estado REAL de los adicionales justo antes de entregar (no el de la tarjeta:
    // producción pudo marcar uno LISTO mientras él venía en camino).
    const noEnt = cobro.noEntregados || []
    const idsAdic = [...noEnt, ...(cobro.entregados || [])].map(i => i.id)
    const estadoHoy = {}
    if (idsAdic.length) {
      const { data: actuales } = await db.from('servicio_recordatorios').select('id, estado').in('id', idsAdic)
      for (const a of actuales || []) estadoHoy[a.id] = a.estado
    }
    const previo = i => estadoHoy[i.id] || i.estadoPrevio

    // El servicio PRIMERO y en un solo update (estado + plata).
    // La base decide si esto cierra el servicio o es una entrega parcial (migr. 260).
    const { data: svcTras, error: svcErr } = await db.from('servicios').update(svcPago).eq('id', ent.servicio_id).select('estado').maybeSingle()
    if (svcErr) throw new Error('No se pudo registrar el pago: ' + svcErr.message)

    // El pago atado a cada adicional va JUSTO después de la plata y antes de cerrar
    // la entrega: si se perdiera, el adicional volvería a verse por cobrar. Si falla
    // dos veces no se tumba la entrega (reintentarla sumaría la plata otra vez):
    // se avisa a coordinación para atarlo a mano en Finanzas.
    const pagosSinAtar = []
    for (const n of novedades.filter(x => x.tipo_novedad === 'PAGO_RECIBIDO')) {
      const fila = { servicio_id: ent.servicio_id, registrado_por: tecnico?.id || null, ...n }
      let res = await insertarNovedadPago(fila).catch(e => ({ error: e }))
      if (res?.error) res = await insertarNovedadPago(fila).catch(e => ({ error: e }))
      if (res?.error) pagosSinAtar.push(n.concepto_pago)
    }
    if (pagosSinAtar.length) resumenPlata += ` ⚠️ No se pudo atar el pago a: ${pagosSinAtar.join(', ')} — atarlo en Finanzas.`

    const { error } = await db.from('entregas').update(patch).eq('id', ent.id)
    if (error) throw new Error(error.message)

    // ── Lo que de verdad se entregó ──
    // El trigger de la migr. 195 pasa a ENTREGADO todo lo LISTO del servicio al
    // entregarlo: lo que él NO marcó vuelve a LISTO (sigue pendiente de entrega,
    // Producción lo muestra), y lo que entregó sin que producción lo marcara
    // listo queda ENTREGADO. Best-effort: el servicio y la plata ya quedaron.
    const volverListo = noEnt.filter(i => previo(i) === 'LISTO').map(i => i.id)
    const adelantar   = (cobro.entregados || []).filter(i => !['LISTO', 'ENTREGADO'].includes(previo(i))).map(i => i.id)
    try {
      if (volverListo.length)
        await db.from('servicio_recordatorios').update({ estado: 'LISTO' }).in('id', volverListo).eq('estado', 'ENTREGADO')
      if (adelantar.length)
        await db.from('servicio_recordatorios').update({ estado: 'ENTREGADO' }).in('id', adelantar)
    } catch (e) { console.error('[entrega] estado de los adicionales:', e.message) }
    if (noEnt.length) novedades.push({
      tipo_novedad: 'NOTA',
      descripcion:  `No se entregó en esta visita: ${noEnt.map(i => i.nombre).join(', ')}. Sigue pendiente de entrega.`,
    })
    if ((cobro.entregados || []).length) novedades.push({
      tipo_novedad: 'NOTA',
      descripcion:  `Adicionales entregados por ${quien}: ${cobro.entregados.map(i => i.nombre).join(', ')}.`,
    })

    // Soporte del pago en la fuente formal (la que lee Finanzas). Best-effort.
    if (cobro.comprobante?.path && patch.cobro_monto != null) {
      try {
        await db.from('recibo_comprobantes').insert({
          servicio_id:  ent.servicio_id,
          bucket:       'evidencias',
          storage_path: cobro.comprobante.path,
          mime_type:    cobro.comprobante.mime || null,
          estado:       'PENDIENTE_REVISION',
          uploaded_by:  tecnico?.id || null,
        })
      } catch (_) { /* el comprobante sigue en storage y en entregas.cobro_comprobante_path */ }
    }
    for (const n of novedades.filter(x => x.tipo_novedad !== 'PAGO_RECIBIDO')) {
      try {
        await insertarNovedadPago({ servicio_id: ent.servicio_id, registrado_por: tecnico?.id || null, valor_ajuste: null, ...n })
      } catch (_) { /* la traza del cobro ya quedó en entregas y en el servicio */ }
    }

    const coords  = await getCoordinadores()
    const mascota = ent.servicios?.mascotas?.nombre || 'mascota'
    const parcial = svcTras?.estado === 'EN_PRODUCCION'
    const faltan  = noEnt.length ? ` No entregó: ${noEnt.map(i => i.nombre).join(', ')}.` : ''
    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'ENTREGA_COMPLETADA',
      titulo:           parcial ? 'Entrega parcial completada' : 'Entrega completada',
      mensaje:          `${parcial ? `Recordatorios de ${mascota} entregados` : `${mascota} entregada`} a ${nombreCliente || ent.contacto_nombre || 'el cliente'}.${parcial ? ' Falta la planta.' : ''}${resumenPlata}${faltan}`,
      servicio_id:      ent.servicio_id,
    })))
  }

  async function completarEntrega(ent, { fotoUrl, firmaDataUrl, nombreCliente, cobro = COBRO_VACIO }) {
    const now = new Date()
    const patch = {
      estado:           'ENTREGADA',
      fecha_realizada:  hoyLocalISO(now),
      hora_realizada:   now.toTimeString().slice(0, 5),
      foto_entrega_url: fotoUrl || null,
    }

    // Subir firma si existe
    if (firmaDataUrl) {
      try {
        const blob  = await (await fetch(firmaDataUrl)).blob()
        const path  = `entregas/firmas/${ent.id}_${Date.now()}.png`
        const { data: up } = await db.storage.from('evidencias').upload(path, blob, { upsert: true, contentType: 'image/png' })
        if (up) {
          const { data: { publicUrl } } = db.storage.from('evidencias').getPublicUrl(up.path)
          patch.foto_firma_url = publicUrl
        }
      } catch (_) { /* no bloquear si falla subida firma */ }
    }

    // ── Compra de recordatorios sin servicio (migr. 204) ────────────────
    // Todo lo que escribe va por el backend en UNA transacción: el cobro al
    // libro de la compra Y a `entregas.cobro_*` (su cuadre), las líneas a
    // ENTREGADO y la bitácora. El saldo lo relee el servidor, no esta tarjeta.
    if (ent.__compra) {
      const r = await completarEntregaCompra(ent.id, {
        foto_entrega_url: fotoUrl || null,
        foto_firma_url:   patch.foto_firma_url || null,
        nombre_cliente:   nombreCliente || null,
        cobro: {
          decision:         cobro?.decision || '',
          metodo:           cobro?.metodo || null,
          comprobante_path: cobro?.comprobante?.path || null,
          saldo_mostrado:   cobro?.saldoMostrado || 0,
          motivo:           cobro?.motivo || '',
        },
      })
      const coords = await getCoordinadores()
      const mascota = ent.servicios?.mascotas?.nombre || 'mascota'
      const plata = r.cobro_monto != null
        ? ` Cobró ${fmt(r.cobro_monto)} en ${r.cobro_metodo}.${r.aviso === 'SALDO_YA_EN_CERO' ? ' ⚠️ La compra ya figuraba pagada — revisar doble cobro.' : ''}`
        : cobro?.decision === 'NO_COBRE' ? ` ⚠️ Sin cobrar: ${cobro.motivo.trim()}` : ''
      await Promise.all(coords.map(c => crearNotificacion({
        para_personal_id: c.id,
        de_personal_id:   tecnico?.id,
        tipo:             'ENTREGA_COMPLETADA',
        titulo:           'Entrega completada',
        mensaje:          `Compra CR-${ent.__compra.numero} · ${mascota} entregada a ${nombreCliente || ent.contacto_nombre || 'el cliente'}.${plata}`,
        servicio_id:      null,
        datos:            { compra_id: ent.compra_id },
      })))
      await cargar()
      return
    }

    // ── Servicio con detalle por concepto (REPORTE ORBIT 23-nov) ─────────
    if (cobro?.modo === 'CONCEPTOS') {
      await completarEntregaPorConceptos(ent, patch, cobro, nombreCliente, now)
      await cargar()
      return
    }

    // ── Dinero cobrado en la puerta ──────────────────────────────────────
    // El saldo se RELEE de la DB, nunca del snapshot que traía la tarjeta: entre
    // que se cargó la app y el mensajero llegó pudieron subir el valor o cobrar
    // por otro lado, y una marca vieja de estado_pago ya escondió plata antes.
    const svcPago = { estado: 'ENTREGADO' }
    let novedadCobro = null
    if (cobro?.decision === 'COBRE') {
      const { data: sv, error: svErr } = await db.from('servicios')
        .select('valor_total, valor_pagado').eq('id', ent.servicio_id).maybeSingle()
      if (svErr) throw new Error('No se pudo leer el saldo del servicio: ' + svErr.message)
      const total     = Number(sv?.valor_total  || 0)
      const pagado    = Number(sv?.valor_pagado || 0)
      const saldoReal = Math.max(0, total - pagado)

      if (saldoReal <= 0) {
        // El servicio ya está en saldo cero: o coordinación registró el pago
        // mientras venía en camino, o es un reintento de un guardado que sí
        // alcanzó a aplicar la plata. Sumarla otra vez inflaría `valor_pagado`,
        // así que la CONTABILIDAD no se toca…
        // …pero el dinero SÍ se le anota a él. Él tiene el efectivo en la mano y
        // desde la migración 152 el cuadre se lo va a pedir; si no quedara
        // registrado, esa plata no se la reclamaría nadie. Se guarda el monto
        // que la app le mostró, que es el que le pidió al cliente.
        const montoRecibido = Number(cobro.monto) || Number(cobro.saldoMostrado) || 0
        if (montoRecibido > 0) {
          patch.cobro_monto          = montoRecibido
          patch.cobro_metodo         = cobro.metodo
          patch.cobro_comprobante_path = cobro.comprobante?.path || null
          patch.cobro_registrado_en  = now.toISOString()
          patch.cobro_registrado_por = tecnico?.id || null
        }
        novedadCobro = {
          tipo_novedad: 'NOTA',
          descripcion:  `⚠️ ${tecnico?.nombre || 'El mensajero'} recibió ${fmt(montoRecibido)} en la entrega (${cobro.metodo}), `
                      + 'pero el servicio YA estaba en saldo cero. No se sumó al pago del servicio para no duplicarlo, '
                      + 'y el dinero quedó a cargo del mensajero en su cuadre. Revisar si el cliente pagó dos veces.',
          valor_ajuste: null,
        }
      } else {
        // Lo que dijo que recibió, con tope en el saldo real (si mientras venía
        // en camino se registró otro pago, no se infla valor_pagado).
        const pedido      = Number(cobro.monto) > 0 ? Number(cobro.monto) : saldoReal
        const cobrado     = Math.min(pedido, saldoReal)
        const queda       = saldoReal - cobrado
        const nuevoPagado = pagado + cobrado
        svcPago.valor_pagado = nuevoPagado
        svcPago.estado_pago  = nuevoPagado >= total ? 'COMPLETO' : 'PARCIAL'
        svcPago.metodo_pago  = cobro.metodo
        patch.cobro_monto            = cobrado
        patch.cobro_metodo           = cobro.metodo
        patch.cobro_comprobante_path = cobro.comprobante?.path || null
        patch.cobro_registrado_en    = now.toISOString()
        patch.cobro_registrado_por   = tecnico?.id || null
        novedadCobro = {
          tipo_novedad: 'PAGO_RECIBIDO',
          descripcion:  `Cobrado en la entrega: ${fmt(cobrado)} (${cobro.metodo})`
                      + `${cobro.comprobante ? ', comprobante adjunto' : ''}. `
                      + `Recibido por ${[tecnico?.nombre, tecnico?.apellido].filter(Boolean).join(' ') || 'el mensajero'}.`
                      + (queda > 0 ? ` Queda pendiente ${fmt(queda)}${(cobro.nota || '').trim() ? `: ${cobro.nota.trim()}` : ''}.` : ''),
          valor_ajuste: cobrado,
        }
      }
    } else if (cobro?.decision === 'NO_COBRE') {
      patch.cobro_no_realizado_motivo = cobro.motivo.trim().slice(0, 500)
      novedadCobro = {
        tipo_novedad: 'NOTA',
        descripcion:  `Entregado SIN cobrar el saldo. Motivo: ${cobro.motivo.trim()}`,
        valor_ajuste: null,
      }
    }

    // El servicio va PRIMERO y en un solo update (estado + plata): si se cae la
    // señal entre las dos escrituras, lo que no puede perderse es el dinero. El
    // mensajero reintenta, el saldo se relee y ya no se vuelve a sumar.
    // La base decide si esto cierra el servicio o es una entrega parcial (migr. 260).
    const { data: svcTras, error: svcErr } = await db.from('servicios').update(svcPago).eq('id', ent.servicio_id).select('estado').maybeSingle()
    if (svcErr) throw new Error('No se pudo registrar el pago: ' + svcErr.message)

    const { error } = await db.from('entregas').update(patch).eq('id', ent.id)
    if (error) throw new Error(error.message)

    // Soporte del pago en la fuente formal (la misma que lee el clip de
    // Finanzas). Best-effort, igual que en Kanban: el cobro ya quedó.
    if (cobro?.comprobante?.path && patch.cobro_monto != null) {
      try {
        await db.from('recibo_comprobantes').insert({
          servicio_id:  ent.servicio_id,
          bucket:       'evidencias',
          storage_path: cobro.comprobante.path,
          mime_type:    cobro.comprobante.mime || null,
          // Lo subió campo, no coordinación: entra a revisión como el resto de
          // los comprobantes del técnico, no APROBADO como los de Kanban.
          estado:       'PENDIENTE_REVISION',
          uploaded_by:  tecnico?.id || null,
        })
      } catch (_) { /* el comprobante sigue en storage y en entregas.cobro_comprobante_path */ }
    }

    if (novedadCobro) {
      try {
        await db.from('novedades_servicio').insert({
          servicio_id:    ent.servicio_id,
          registrado_por: tecnico?.id || null,
          ...novedadCobro,
        })
      } catch (_) { /* la traza del cobro ya quedó en entregas y en el servicio */ }
    }

    // Notificar coordinadores
    const coords = await getCoordinadores()
    const mascota = ent.servicios?.mascotas?.nombre || 'mascota'
    const parcial = svcTras?.estado === 'EN_PRODUCCION'
    const quedaPend = svcPago.valor_pagado != null ? Math.max(0, (Number(ent.servicios?.valor_total) || 0) - svcPago.valor_pagado) : 0
    const notaPlata = patch.cobro_monto != null
      ? ` Cobró ${fmt(patch.cobro_monto)} en ${patch.cobro_metodo}.`
        + (svcPago.estado_pago === 'PARCIAL' && quedaPend > 0 ? ` Queda pendiente ${fmt(quedaPend)}.` : '')
        + (svcPago.valor_pagado == null ? ' ⚠️ El servicio ya figuraba pagado — revisar doble cobro.' : '')
      : patch.cobro_no_realizado_motivo ? ` ⚠️ Sin cobrar: ${patch.cobro_no_realizado_motivo}` : ''
    await Promise.all(coords.map(c => crearNotificacion({
      para_personal_id: c.id,
      de_personal_id:   tecnico?.id,
      tipo:             'ENTREGA_COMPLETADA',
      titulo:           parcial ? 'Entrega parcial completada' : 'Entrega completada',
      mensaje:          `${parcial ? `Recordatorios de ${mascota} entregados` : `${mascota} entregada`} a ${nombreCliente || ent.contacto_nombre || 'el cliente'}.${parcial ? ' Falta la planta.' : ''}${notaPlata}`,
      servicio_id:      ent.servicio_id,
    })))

    await cargar()
  }

  const sinReporteHoy = !reporteHoy
  // Orden = flujo real del técnico: recoger → recibo → comprobante → cuarto frío → entregar
  const TABS_TODOS = [
    { key: 'recogidas',   label: 'Recogidas', Icon: Truck,     count: recogidas.length + traslados.length, color: '#1A5CD8' },
    { key: 'recibo',      label: 'Recibos',   Icon: CreditCard, count: recibosPend,           color: '#7C3AED' },
    { key: 'comprobantes', label: 'Comprob.',  Icon: Receipt,   count: compPend,             color: '#EA580C' },
    { key: 'cuarto_frio', label: 'C. Frío',   Icon: Snowflake, count: pendientesCF.length + (sinReporteHoy ? 1 : 0), color: '#0E7490' },
    { key: 'entregas',    label: 'Entregas',  Icon: Package,   count: entregas.length + disponibles.length, color: '#1A5CD8' },
    { key: 'mis_cuadres', label: 'Mis pagos', Icon: Wallet,    count: cuadresPend,           color: '#16a34a' },
  ]
  // El MENSAJERO no recoge: nada del flujo de campo es suyo. Pero desde que
  // cobra en la puerta (migr. 151/152) ese efectivo entra a SU cuadre, y un
  // cuadre no se puede cerrar sin su confirmación (cerrar_cuadre v2, migr. 038):
  // sin "Mis pagos" gerencia quedaría trabada. No necesita Recibos ni
  // Comprobantes — el comprobante lo sube dentro de la propia entrega.
  const esMensajero = tecnico?.rol === 'MENSAJERO'
  const TABS_MENSAJERO = ['entregas', 'mis_cuadres']
  const TABS = esMensajero ? TABS_TODOS.filter(t => TABS_MENSAJERO.includes(t.key)) : TABS_TODOS

  // Filtro de fechas de las colas activas (cliente). Sin fecha no se oculta nada.
  const enRango = (f, d, h) => !f || ((!d || f >= d) && (!h || f <= h))
  const recogidasFiltradas = recogidas.filter(s => enRango(s.fecha_ingreso, recDesde, recHasta))
  const normalizarBusqueda = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const palabrasEntrega = normalizarBusqueda(busquedaEntrega).trim().split(/\s+/).filter(Boolean)
  const coincideEntrega = e => {
    const mascota = e.servicios?.mascotas
    const cliente = mascota?.clientes
    const telefonos = [cliente?.whatsapp, cliente?.telefono, cliente?.telefono2, e.telefono_adicional].filter(Boolean)
    // Los teléfonos también en solo dígitos: "3001234567" debe encontrar "+57 300 123 4567".
    const texto = normalizarBusqueda([mascota?.nombre, cliente?.nombre, cliente?.apellido, e.contacto_nombre,
      ...telefonos, ...telefonos.map(t => String(t).replace(/\D/g, '')),
      e.direccion_entrega, e.direccion].filter(Boolean).join(' '))
    return palabrasEntrega.every(p => texto.includes(p))
  }
  // Sin fecha programada, la del día en que coordinación la preparó: es la que
  // sirve para buscar "lo que se preparó ayer". El filtro antes solo tocaba las
  // propias, y las preparadas viven en el pool.
  const fechaEntrega = e => e.fecha_programada || (e.publicada_en ? hoyLocalISO(new Date(e.publicada_en)) : null)
  const entregasFiltradas = entregas.filter(e => coincideEntrega(e) && enRango(fechaEntrega(e), entDesde, entHasta))
  const disponiblesFiltradas = disponibles.filter(e => coincideEntrega(e) && enRango(fechaEntrega(e), entDesde, entHasta))

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#F3F4F6', maxWidth: 520, margin: '0 auto' }}>

      {/* ── Header ── */}
      {/* Mismo lenguaje del menú del escritorio, pero SIN backdrop-filter: aquí
          el header no tiene nada detrás que difuminar (no es sticky), así que la
          aurora se pinta y sale gratis en celulares de gama baja. */}
      <div style={{ background: '#0B1D4F' }} className="relative overflow-hidden px-5 pb-4 pt-safe pt-3">
        <div aria-hidden className="absolute inset-0 pointer-events-none" style={{
          background:
            'radial-gradient(120% 95% at 0% 0%,   rgba(26,92,216,0.55) 0%, transparent 66%),' +
            'radial-gradient(90% 85% at 100% 100%, rgba(196,168,122,0.20) 0%, transparent 70%)',
        }} />
        <div aria-hidden className="absolute bottom-0 left-0 right-0 h-px pointer-events-none" style={{
          background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.30), transparent)',
        }} />
        <div className="relative flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center text-lg font-black"
              style={{
                background: 'linear-gradient(135deg, #E8C88A, #C4A87A)', color: '#0B1D4F',
                boxShadow: '0 0 0 1px rgba(255,255,255,0.22), 0 6px 14px rgba(0,0,0,0.30)',
              }}>
              🐾
            </div>
            <div>
              <div className="text-white font-bold text-[15px] leading-tight">{tecnico.nombre} {tecnico.apellido}</div>
              <div className="text-[11px]" style={{ color: '#DCC69A' }}>
                Técnico · Camino al Cielo{tecnico.tipo_vehiculo ? ` · ${tecnico.tipo_vehiculo}` : ''}
                <span style={{ opacity: 0.6 }}> · v{typeof __ORBIT_BUILD__ !== 'undefined' ? __ORBIT_BUILD__ : 'dev'}</span>
              </div>
            </div>
          </div>
          {/* Antes gris #9CA3AF sobre azul marino: casi invisible al sol. */}
          <div className="flex items-center gap-1">
            <button onClick={() => cargar()} aria-label="Actualizar"
              className="p-2 rounded-full active:opacity-70" style={{ color: 'rgba(255,255,255,0.68)' }}>
              <RefreshCw size={16} />
            </button>
            <button onClick={logout} aria-label="Cerrar sesión"
              className="p-2 rounded-full active:opacity-70" style={{ color: 'rgba(255,255,255,0.68)' }}>
              <LogOut size={16} />
            </button>
          </div>
        </div>
        {getRoleConfig(tecnico?.rol).routes.has('/studio') && (
          <Link to="/studio" className="relative mt-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-semibold text-white no-underline active:bg-white/20">
            <Wand2 size={16} aria-hidden /> Orbit Studio
          </Link>
        )}
      </div>

      {queryErr && (
        <div className="mx-4 mt-3 flex items-start gap-2.5 px-4 py-3 rounded-xl"
          style={{ background: '#FEE2E2', border: '1px solid #FECACA' }}>
          <AlertCircle size={15} className="flex-shrink-0 mt-0.5" style={{ color: '#DC2626' }} />
          <div>
            <p className="text-sm font-semibold" style={{ color: '#991B1B' }}>Error al cargar</p>
            <p className="text-xs mt-0.5" style={{ color: '#B91C1C' }}>{queryErr}</p>
          </div>
        </div>
      )}

      {storageRoto && (
        <div className="mx-4 mt-3 flex items-start gap-2.5 px-4 py-3 rounded-xl"
          style={{ background: '#FEE2E2', border: '1px solid #FECACA' }}>
          <AlertCircle size={15} className="flex-shrink-0 mt-0.5" style={{ color: '#DC2626' }} />
          <div className="flex-1">
            <p className="text-sm font-semibold" style={{ color: '#991B1B' }}>Almacenamiento del teléfono casi lleno</p>
            <p className="text-xs mt-0.5" style={{ color: '#B91C1C' }}>
              Orbit no puede guardar datos en este teléfono ({storageRoto}). Por eso se
              pierden fotos y borradores al reiniciarse. <b>Libera espacio en el teléfono</b>
              (borra videos/apps que no uses) y vuelve a intentar.
            </p>
          </div>
        </div>
      )}

      {avisoGaleria && (
        <div className="mx-4 mt-3 flex items-start gap-2.5 px-4 py-3 rounded-xl"
          style={{ background: '#FEE2E2', border: '1px solid #FECACA' }}>
          <AlertCircle size={15} className="flex-shrink-0 mt-0.5" style={{ color: '#DC2626' }} />
          <div className="flex-1">
            <p className="text-sm font-semibold" style={{ color: '#991B1B' }}>El teléfono reinició Orbit al abrir la galería</p>
            <p className="text-xs mt-0.5" style={{ color: '#B91C1C' }}>
              La imagen no alcanzó a llegar — vuelve a seleccionarla. Si pasa seguido:
              cierra las demás apps abiertas y reintenta, o usa el botón <b>Cámara</b>.
            </p>
          </div>
          <button onClick={() => setAvisoGaleria(false)} className="p-1" style={{ color: '#DC2626' }}>
            <X size={14} />
          </button>
        </div>
      )}

      {notif && (
        <div className="mx-4 mt-3 flex items-center gap-2.5 px-4 py-3 rounded-xl"
          style={{ background: '#FEF3C7', border: '1px solid #FDE68A' }}>
          <Bell size={16} className="flex-shrink-0" style={{ color: '#D97706' }} />
          <span className="text-sm font-semibold" style={{ color: '#92400E' }}>{notif}</span>
        </div>
      )}

      {/* Aviso permanente: servicios acumulados sin cuadrar. El modal salta una
          vez al día; esta barra queda mientras el técnico no cuadre. */}
      {Number(sinCuadrar?.total) >= UMBRAL_CUADRAR && (
        <button
          onClick={() => setAlertaCuadrar(true)}
          className="mx-4 mt-3 flex items-center gap-2.5 px-4 py-3 rounded-xl text-left active:scale-[0.99] transition-transform"
          style={{ background: '#FEF3C7', border: '1px solid #FCD34D' }}>
          <Wallet size={16} className="flex-shrink-0" style={{ color: '#B45309' }} />
          <span className="text-sm font-semibold flex-1" style={{ color: '#92400E' }}>
            Ya completaste {sinCuadrar.total} servicios — ve a cuadrar cuentas
            <span className="block text-[11px] font-normal mt-0.5" style={{ color: '#B45309' }}>
              Toca aquí para escribirle a coordinación y agendar la reunión.
            </span>
          </span>
          <span className="text-[18px]" style={{ color: '#B45309' }}>›</span>
        </button>
      )}

      {/* Aviso: hay cuadre(s) esperando la firma del técnico. Sin su confirmación
          gerencia no puede cerrar el cuadre (migración 038), así que este aviso
          es la "notificación" — aparece apenas abre la app, en cualquier pestaña. */}
      {cuadresPend > 0 && tab !== 'mis_cuadres' && (
        <button
          onClick={() => {
            try { localStorage.setItem('tecnico_pagos_vista', 'cuadres') } catch (_) {}
            setTab('mis_cuadres')
          }}
          className="mx-4 mt-3 flex items-center gap-2.5 px-4 py-3 rounded-xl text-left active:scale-[0.99] transition-transform"
          style={{ background: '#DCFCE7', border: '1px solid #86EFAC' }}>
          <Wallet size={16} className="flex-shrink-0" style={{ color: '#16a34a' }} />
          <span className="text-sm font-semibold flex-1" style={{ color: '#166534' }}>
            {cuadresPend === 1 ? 'Tu cuadre está listo para que lo revises y firmes' : `Tienes ${cuadresPend} cuadres por revisar y firmar`}
            <span className="block text-[11px] font-normal mt-0.5" style={{ color: '#15803D' }}>
              Gerencia no puede cerrarlo sin tu confirmación — toca aquí para verlo.
            </span>
          </span>
          <span className="text-[18px]" style={{ color: '#16a34a' }}>›</span>
        </button>
      )}

      {/* Alerta al entrar: pasó el umbral de servicios sin cuadrar. Se cierra
          por hoy (no por siempre): mientras no cuadre, mañana vuelve a salir. */}
      {alertaCuadrar && sinCuadrar && (() => {
        const cerrarPorHoy = () => {
          try { localStorage.setItem(`orbit_alerta_cuadrar_${tecnico.id}`, hoyLocalISO()) } catch (_) {}
          setAlertaCuadrar(false)
        }
        const textoWA = `Hola, soy ${tecnico?.nombre || ''} ${tecnico?.apellido || ''}`.trim()
          + `. Ya tengo ${sinCuadrar.total} servicios sin cuadrar en Orbit. ¿Cuándo podríamos reunirnos para cuadrar cuentas?`
        return (
          <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4"
            style={{ background: 'rgba(11,29,79,0.58)' }}
            onClick={e => { if (e.target === e.currentTarget) cerrarPorHoy() }}>
            <div className="w-full max-w-sm rounded-3xl bg-white overflow-hidden shadow-2xl">
              <div className="px-5 pt-6 pb-5 text-center" style={{ background: '#FFFBEB' }}>
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full"
                  style={{ background: '#FDE68A' }}>
                  <Wallet size={26} style={{ color: '#B45309' }} />
                </div>
                <p className="text-[19px] font-extrabold leading-tight" style={{ color: '#92400E' }}>
                  Ya completaste {sinCuadrar.total} servicios
                </p>
                <p className="text-[14px] font-bold mt-1" style={{ color: '#B45309' }}>
                  Ve a cuadrar cuentas
                </p>
              </div>
              <div className="px-5 py-4 space-y-3">
                <p className="text-[12px] text-gray-500 leading-relaxed">
                  Son los servicios que llevas sin cerrar cuadre
                  {sinCuadrar.desde_fecha
                    ? ` desde el ${new Date(sinCuadrar.desde_fecha + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'long' })}`
                    : ''}.
                  Escríbele a coordinación para agendar la reunión.
                </p>
                <a href={waLink(WA_COORDINACION, textoWA)} target="_blank" rel="noopener noreferrer"
                  onClick={cerrarPorHoy}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl py-3.5 text-[15px] font-bold text-white active:scale-[0.99] transition-transform"
                  style={{ background: '#25D366' }}>
                  <MessageSquare size={18} /> Escribir a coordinación
                </a>
                <button onClick={() => { cerrarPorHoy(); setTab('mis_cuadres') }}
                  className="w-full rounded-2xl border py-3 text-[14px] font-bold text-gray-700 active:scale-[0.99] transition-transform"
                  style={{ borderColor: '#E5E7EB' }}>
                  Ver mis cuadres
                </button>
                <button onClick={cerrarPorHoy}
                  className="w-full py-1 text-[13px] font-semibold text-gray-400">
                  Ahora no
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Contenido — padding-bottom para no quedar tapado por la nav ── */}
      <div className="flex-1 p-4 pb-24">
        {/* Aviso al abrir: comprobantes que le toca subir (18-nov-2026). Antes
            solo había un numerito en la pestaña y se quedaban días sin subir. */}
        {!loading && compPend > 0 && tab !== 'comprobantes' && (
          <button onClick={() => setTab('comprobantes')}
            className="w-full text-left flex items-center gap-3 px-4 py-3 rounded-2xl mb-3 active:scale-[0.99] transition-transform"
            style={{ background: '#FEF2F2', border: '1.5px solid #FECACA' }}>
            <AlertCircle size={20} style={{ color: '#DC2626' }} className="flex-shrink-0" />
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] font-bold text-red-800">
                Tienes {compPend} comprobante{compPend !== 1 ? 's' : ''} de pago por subir
              </span>
              <span className="block text-[11px] text-red-700 leading-snug">
                Sin {compPend !== 1 ? 'ellos' : 'él'} no podrás confirmar tu cuadre. Toca aquí para subir{compPend !== 1 ? 'los' : 'lo'}.
              </span>
            </span>
          </button>
        )}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-gray-400">
            <div className="spinner" /><span className="text-sm">Cargando…</span>
          </div>
        ) : tab === 'recogidas' ? (
          <div className="space-y-3">
            <TrasladosTecnico traslados={traslados} tecnico={tecnico} onCambio={() => cargar(true)} />
            {recogidas.length > 0 && (
              <FiltroFechas desde={recDesde} hasta={recHasta} setDesde={setRecDesde} setHasta={setRecHasta} />
            )}
            {recogidasFiltradas.length === 0
              ? (traslados.length > 0 && recogidas.length === 0) ? null : <EmptyState icon="🚐"
                  texto={recogidas.length ? 'Sin recogidas en ese rango' : 'Sin recogidas asignadas'}
                  sub={recogidas.length ? 'Ajusta o quita el filtro de fechas para ver las demás.' : 'Cuando el coordinador te asigne una recogida, aparecerá aquí.'} />
              : <RecogidaList
                  recogidas={recogidasFiltradas} tecnico={tecnico}
                  neverasList={neverasActivas}
                  onIniciar={iniciarRecogida}
                  onConfirmarLlegada={confirmarLlegadaRecogida}
                  onCompletar={completarRecogida}
                  onCuartoFrio={confirmarCuartoFrio}
                  onDeclinar={declinarRecogida}
                  onReportarProblema={reportarProblemaRuta}
                />}
          </div>
        ) : tab === 'entregas' ? (
          <div className="space-y-3">
            <div className="bg-white rounded-2xl border p-3">
              <label htmlFor="buscar-entregas" className="block text-xs font-semibold text-gray-600 mb-2">Buscar entregas</label>
              <div className="flex items-center gap-2">
                <Search size={18} className="text-gray-400 shrink-0" />
                <input id="buscar-entregas" type="search" value={busquedaEntrega}
                  onChange={e => setBusquedaEntrega(e.target.value)}
                  placeholder="Mascota, cliente o teléfono"
                  className="w-full min-w-0 py-2 text-base outline-none" />
                {busquedaEntrega && <button type="button" onClick={() => setBusquedaEntrega('')}
                  aria-label="Limpiar búsqueda de entregas" className="p-2 text-gray-500"><X size={18} /></button>}
              </div>
              {palabrasEntrega.length > 0 && <p role="status" className="text-xs text-gray-500 mt-2">
                {entregasFiltradas.length} propias · {disponiblesFiltradas.length} disponibles
              </p>}
            </div>

            {/* ── Mis entregas ── */}
            {(entregas.length > 0 || disponibles.length > 0) && (
              <FiltroFechas desde={entDesde} hasta={entHasta} setDesde={setEntDesde} setHasta={setEntHasta} />
            )}
            {/* Buscando, el vacío de "propias" no se pinta: sus ~300 px empujaban
                las disponibles que sí coincidían debajo del teclado, y parecía que
                el buscador no hacía nada. El conteo de arriba ya dice "0 propias". */}
            {entregasFiltradas.length === 0
              ? palabrasEntrega.length > 0 ? null : <EmptyState icon="📦"
                  texto={entregas.length ? 'Sin entregas con estos filtros' : 'No has tomado ninguna entrega'}
                  sub={entregas.length
                    ? 'Ajusta la búsqueda o el filtro de fechas para ver las demás.'
                    : disponibles.length
                      ? 'Abajo están las disponibles: toma la que puedas hacer.'
                      : 'Cuando haya entregas listas, aparecerán aquí para tomarlas.'} />
              : <>
                <IniciarRuta entregas={entregasFiltradas.filter(e => e.estado === 'ASIGNADA')} onIniciar={iniciarRuta} />
                {entregasFiltradas.map(e => (
                <CardEntrega key={e.id} ent={e} tecnico={tecnico} pago={pagosEntregas[e.servicio_id]}
                  onAceptar={aceptarEntrega} onCompletar={completarEntrega} onSoltar={soltarEntrega} />
              ))}</>}

            {/* ── Pool: disponibles para tomar ── */}
            {disponibles.length > 0 && (
              <div className="pt-2">
                <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-3 text-sm font-semibold"
                  style={{ background: '#EEF2FF', color: '#3730A3', border: '1px solid #C7D2FE' }}>
                  <Package size={15} style={{ flexShrink: 0 }} />
                  {disponiblesFiltradas.length} de {disponibles.length} entregas disponibles — toma la que puedas hacer
                </div>
                {disponiblesFiltradas.length === 0 && <p className="text-sm text-gray-500 px-3 pb-3">No hay entregas disponibles que coincidan con la búsqueda o las fechas.</p>}
                {disponiblesFiltradas.map(e => (
                  <CardDisponible key={e.id} ent={e} pago={pagosEntregas[e.servicio_id]}
                    tomando={tomando === e.id} onTomar={tomarEntrega} />
                ))}
              </div>
            )}
          </div>
        ) : tab === 'cuarto_frio' ? (
          <div className="space-y-4">

            {/* ── Pendientes de registro en C. Frío ── */}
            {pendientesCF.length > 0 && (
              <div>
                <div className="flex items-center gap-2 rounded-xl px-3 py-2.5 mb-3 text-sm font-semibold"
                  style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #FDE68A' }}>
                  <AlertCircle size={15} style={{ flexShrink: 0 }} />
                  {pendientesCF.length} mascota{pendientesCF.length > 1 ? 's' : ''} pendiente{pendientesCF.length > 1 ? 's' : ''} de ingreso al cuarto frío
                </div>
                {pendientesCF.map(svc => {
                  const mascota = svc.mascotas
                  const emoji   = petEmoji(mascota?.especies?.nombre)
                  return (
                    <div key={svc.id} className="bg-white rounded-2xl border p-4 mb-3 shadow-sm"
                      style={{ borderColor: '#FDE68A', borderWidth: 2 }}>
                      <div className="flex items-center gap-3 mb-3">
                        <span style={{ fontSize: 28 }}>{emoji}</span>
                        <div>
                          <div className="font-bold text-gray-900 text-base">{mascota?.nombre || '—'}</div>
                          <div className="text-[11px] text-gray-500">
                            {mascota?.clientes?.nombre} {mascota?.clientes?.apellido}
                            {mascota?.peso_kg ? ` · ${mascota.peso_kg} kg` : ''}
                          </div>
                        </div>
                      </div>
                      {svc.tiene_recibo ? (
                        <RegistroCuartoFrio
                          svc={svc}
                          onCompletar={confirmarCuartoFrio}
                          neverasList={neverasActivas}
                        />
                      ) : (
                        <div className="mt-1">
                          <div className="flex items-start gap-2 rounded-xl px-3 py-2.5 mb-3"
                            style={{ background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
                            <Receipt size={15} style={{ color: '#7C3AED', flexShrink: 0, marginTop: 1 }} />
                            <span className="text-[12px] font-semibold" style={{ color: '#5B21B6' }}>
                              Genera el recibo antes de ingresar la mascota al cuarto frío.
                            </span>
                          </div>
                          <button
                            onClick={() => {
                              try { localStorage.setItem('tecnico_recibo_sel', svc.id) } catch (_) {}
                              setTab('recibo')
                            }}
                            className="w-full py-4 rounded-2xl text-base font-bold transition-all active:scale-98"
                            style={{ background: '#7C3AED', color: '#fff' }}>
                            Generar recibo →
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* ── Reporte del cuarto frío ── */}
            <ReporteCuartoFrio
              tecnico={tecnico}
              neverasActivas={neverasActivas}
              reporteHoy={reporteHoy}
              onGuardado={() => cargar(true)}
            />

            {/* ── Mascotas ya registradas con nevera ── */}
            <MisCuartoFrioSection
              misCF={misCF}
              tecnico={tecnico}
              neverasList={neverasActivas}
              onRefresh={() => cargar(true)}
            />
          </div>
        ) : tab === 'recibo' ? (
          <ReciboTab tecnico={tecnico} onCount={setRecibosPend}
            onIngresoAdicional={() => {
              try { localStorage.setItem('tecnico_pagos_vista', 'ingresos') } catch (_) {}
              setTab('mis_cuadres')
            }} />
        ) : tab === 'comprobantes' ? (
          <ComprobanteTab tecnico={tecnico} onCount={setCompPend} />
        ) : tab === 'mis_cuadres' ? (
          <MisCuadresTab tecnico={tecnico} onIrComprobantes={() => setTab('comprobantes')} />
        ) : null}
      </div>

      {/* ── Nav inferior fija ── */}
      <div className="tec-nav-glass fixed bottom-0 left-1/2 -translate-x-1/2 w-full"
        style={{ maxWidth: 520, paddingBottom: 'env(safe-area-inset-bottom, 8px)' }}>
        <div className="flex">
          {TABS.map(({ key, label, Icon, count, color }) => {
            const activo = tab === key
            return (
              <button key={key}
                onClick={() => {
                  // Bitácora sin responder: la barra no lleva a ningún lado.
                  // El técnico puede correr la pregunta para entregar el recibo,
                  // pero no dejar la mascota sin responder y seguir a lo otro.
                  if (key !== 'recibo' && leerBitacoraPendiente()) { setTab('recibo'); return }
                  setTab(key)
                }}
                aria-label={label}
                aria-current={activo ? 'page' : undefined}
                className="flex-1 py-3 flex flex-col items-center justify-center gap-0.5 relative"
                style={{ color: activo ? color : '#9CA3AF', transition: 'color .2s ease' }}>
                {/* Pastilla del tab activo — el color no es el único indicador:
                    la barrita de arriba sigue estando (regla de accesibilidad). */}
                <span aria-hidden
                  className="absolute left-1/2 rounded-2xl"
                  style={{
                    top: 6, bottom: 6, width: 46,
                    background: activo ? `${color}1F` : 'transparent',
                    transform: `translateX(-50%) scale(${activo ? 1 : 0.8})`,
                    transition: 'background-color .2s ease, transform .2s ease',
                  }} />
                <div className="relative">
                  <Icon size={22} />
                  {count > 0 && (
                    <span className="absolute -top-1.5 -right-2 text-[9px] font-bold min-w-[16px] h-[16px] rounded-full inline-flex items-center justify-center px-0.5"
                      style={{ background: color, color: '#fff', boxShadow: `0 0 8px ${color}66` }}>
                      {count}
                    </span>
                  )}
                </div>
                {activo && (
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full"
                    style={{ background: color, boxShadow: `0 0 8px ${color}99` }} />
                )}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ─── SECCIONES ORDENADAS POR FASE ─────────────────────────────────────
function SeccionHeader({ color, dot, emoji, titulo, count }) {
  return (
    <div className="flex items-center gap-2 mb-2 mt-4 first:mt-0">
      <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color }} />
      <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color }}>
        {emoji} {titulo}
      </span>
      <span className="text-[10px] font-bold min-w-[18px] h-[18px] rounded-full inline-flex items-center justify-center px-1"
        style={{ background: color, color: '#fff' }}>
        {count}
      </span>
    </div>
  )
}

function RecogidaList({ recogidas, tecnico, neverasList = NEVERAS_DEFAULT, onIniciar, onConfirmarLlegada, onCompletar, onCuartoFrio, onDeclinar, onReportarProblema }) {
  const [busqueda,    setBusqueda]    = useState('')
  const [filtroFecha, setFiltroFecha] = useState('')

  const filtradas = recogidas.filter(s => {
    if (filtroFecha && s.fecha_ingreso?.slice(0, 10) !== filtroFecha) return false
    if (busqueda) {
      const q = busqueda.toLowerCase()
      const nombre   = s.mascotas?.nombre?.toLowerCase() || ''
      const cliente  = `${s.mascotas?.clientes?.nombre || ''} ${s.mascotas?.clientes?.apellido || ''}`.toLowerCase()
      const plan     = s.planes?.nombre?.toLowerCase() || ''
      if (!nombre.includes(q) && !cliente.includes(q) && !plan.includes(q)) return false
    }
    return true
  })

  const porRecoger = filtradas.filter(s => s.estado === 'INGRESADO')
  const enCamino   = filtradas.filter(s => s.estado === 'EN_RECOGIDA' && !yaLlegoAlSitio(s))
  const enSitio    = filtradas.filter(s => s.estado === 'EN_RECOGIDA' &&  yaLlegoAlSitio(s))
  const cuartoFrio = filtradas.filter(s => s.estado === 'EN_CUARTO_FRIO')

  const cardProps = { tecnico, neverasList, onIniciar, onConfirmarLlegada, onCompletar, onCuartoFrio, onDeclinar, onReportarProblema }

  return (
    <div>
      {/* Barra de filtros */}
      <div className="flex gap-2 mb-3">
        <div className="relative flex-1">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-[13px]">🔍</span>
          <input
            type="text" value={busqueda} onChange={e => setBusqueda(e.target.value)}
            placeholder="Mascota, cliente o plan…"
            className="w-full pl-8 pr-3 py-2 rounded-xl border text-[12px] outline-none"
            style={{ borderColor: busqueda ? '#1A5CD8' : '#E5E7EB', background: '#fff' }}
          />
        </div>
        <input
          type="date" value={filtroFecha} onChange={e => setFiltroFecha(e.target.value)}
          className="px-2 py-2 rounded-xl border text-[12px] outline-none"
          style={{ borderColor: filtroFecha ? '#1A5CD8' : '#E5E7EB', background: '#fff', width: 130 }}
        />
        {(busqueda || filtroFecha) && (
          <button onClick={() => { setBusqueda(''); setFiltroFecha('') }}
            className="px-2 py-2 rounded-xl text-gray-400 hover:text-gray-600 text-[13px]">✕</button>
        )}
      </div>

      {filtradas.length === 0 && (busqueda || filtroFecha) && (
        <div className="text-center py-8 text-gray-400 text-sm">Sin resultados para el filtro aplicado</div>
      )}

      {porRecoger.length > 0 && (
        <div>
          <SeccionHeader color="#D97706" dot="#FEF3C7" emoji="🕐" titulo="Por recoger" count={porRecoger.length} />
          {porRecoger.map(r => <CardRecogida key={r.id} svc={r} {...cardProps} />)}
        </div>
      )}
      {enCamino.length > 0 && (
        <div>
          <SeccionHeader color="#1E40AF" dot="#DBEAFE" emoji="🚐" titulo="En camino" count={enCamino.length} />
          {enCamino.map(r => <CardRecogida key={r.id} svc={r} {...cardProps} />)}
        </div>
      )}
      {enSitio.length > 0 && (
        <div>
          <SeccionHeader color="#7C3AED" dot="#EDE9FE" emoji="📍" titulo="En sitio" count={enSitio.length} />
          {enSitio.map(r => <CardRecogida key={r.id} svc={r} {...cardProps} />)}
        </div>
      )}
      {cuartoFrio.length > 0 && (
        <div>
          <SeccionHeader color="#0E7490" dot="#CFFAFE" emoji="❄️" titulo="Ingresar al cuarto frío" count={cuartoFrio.length} />
          {cuartoFrio.map(r => <CardRecogida key={r.id} svc={r} {...cardProps} />)}
        </div>
      )}
    </div>
  )
}

// ─── MIS CUADRES (técnico ve sus pagos de cuadres CERRADOS) ────────────
function MisCuadresTab({ tecnico, onIrComprobantes }) {
  // 'bitacora' | 'cuadres' — el aviso de cuadre pendiente abre directo en Cuadres
  // (deja la vista en localStorage antes de cambiar de pestaña; se lee y se limpia)
  const [vista, setVista] = useState(() => {
    try {
      const v = localStorage.getItem('tecnico_pagos_vista')
      if (v) {
        localStorage.removeItem('tecnico_pagos_vista')
        if (v === 'cuadres' || v === 'bitacora' || v === 'ingresos') return v
      }
    } catch (_) { /* privado/incógnito */ }
    // Un formulario de ingreso a medio llenar (la PWA se reinició al elegir el
    // comprobante) vuelve a abrirse solo: si no, el técnico repite todo.
    if (leerBorradorIngreso(tecnico?.id)) return 'ingresos'
    return 'bitacora'
  })
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-gray-100">
        {[['bitacora', '📒 Bitácora'], ['cuadres', '💵 Cuadres'], ['ingresos', '➕ Ingresos']].map(([k, l]) => (
          <button key={k} onClick={() => setVista(k)}
            className={`py-2 rounded-xl text-[13px] font-bold transition-all ${vista === k ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400'}`}>
            {l}
          </button>
        ))}
      </div>
      {vista === 'bitacora' ? <BitacoraTab tecnico={tecnico} />
        : vista === 'ingresos' ? <IngresosAdicionalesTab tecnico={tecnico} />
        : <CuadresList tecnico={tecnico} onIrComprobantes={onIrComprobantes} />}
    </div>
  )
}

// ─── INGRESOS ADICIONALES (migración 244) ───────────────────────────────────
// Plata que el técnico recibe y que NO es del servicio que atiende: un saldo
// viejo de otro servicio, la cartera de una vet, un abono. Va aparte del recibo
// (meterla ahí inflaría ese servicio) y entra a su cuadre como línea propia.
// NUNCA toca el valor ni el estado de pago de ningún servicio: el servicio y la
// veterinaria son solo referencia. Reglas en src/lib/ingresosAdicionales.js.
//
// Pantalla LIVIANA a propósito: el formulario es un early-return sin la lista
// montada, el comprobante se sube con ComprobanteUploader (stash en IndexedDB
// antes de subir, sin decodificar la imagen) y el borrador del formulario vive
// en localStorage — si Android mata la PWA al volver del selector, el técnico
// regresa al mismo formulario con el comprobante ya subido o reanudándose.
// Nada de esto se carga al arrancar la app: solo al abrir esta vista.
const BORRADOR_INGRESO_KEY = 'tecnico_ingreso_adicional_borrador'
function leerBorradorIngreso(tecnicoId) {
  try {
    const b = JSON.parse(localStorage.getItem(BORRADOR_INGRESO_KEY) || 'null')
    // Uno de otro técnico (celular compartido) o de hace más de un día no se reabre.
    if (!b || b.tecnicoId !== tecnicoId || Date.now() - (b.ts || 0) > 24 * 3600_000) return null
    return b
  } catch (_) { return null }
}
function guardarBorradorIngreso(b) {
  try { localStorage.setItem(BORRADOR_INGRESO_KEY, JSON.stringify({ ...b, ts: Date.now() })) } catch (_) {}
}
function borrarBorradorIngreso() {
  try { localStorage.removeItem(BORRADOR_INGRESO_KEY) } catch (_) {}
}

function IngresosAdicionalesTab({ tecnico }) {
  const [lista, setLista]       = useState(null)   // null = cargando
  const [listErr, setListErr]   = useState('')
  const [form, setForm]         = useState(() => leerBorradorIngreso(tecnico?.id))
  const [subiendo, setSubiendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [err, setErr]           = useState('')
  const [okMsg, setOkMsg]       = useState('')
  const [anulando, setAnulando] = useState(null)   // ingreso con el motivo abierto
  const [motivo, setMotivo]     = useState('')

  async function cargar() {
    if (!tecnico?.id) return
    setListErr('')
    try { setLista(await listarIngresosTecnico(tecnico.id, { recientes: 10 })) }
    catch (e) {
      setLista([])
      setListErr(/tecnico_ingresos_adicionales|PGRST20[05]|42P01/.test(String(e?.message || e?.code || ''))
        ? 'Esta opción todavía no está habilitada. Avísale a coordinación.'
        : 'No se pudo cargar. Revisa la señal y toca Actualizar.')
    }
  }
  useEffect(() => { cargar() }, [tecnico?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Cada cambio del formulario queda en localStorage (no en memoria): es lo que
  // sobrevive a un reinicio de la PWA.
  function actualizar(patch) {
    setForm(prev => {
      const nuevo = { ...prev, ...patch }
      guardarBorradorIngreso(nuevo)
      return nuevo
    })
  }
  function abrirForm() {
    const nuevo = {
      tecnicoId: tecnico.id, idem: crypto.randomUUID(),
      valor: '', tipo: 'SALDO_SERVICIO', metodo: 'EFECTIVO', concepto: '', pagador: '',
      ref: null, soportePath: '', soporteUrl: '',
    }
    guardarBorradorIngreso(nuevo)
    setForm(nuevo); setErr(''); setOkMsg('')
  }
  function cerrarForm() {
    borrarBorradorIngreso()
    setForm(null); setErr('')
  }

  async function guardar() {
    const e = validarIngreso({ ...form, tecnicoId: tecnico.id, subiendoSoporte: subiendo })
    if (e) { setErr(e); return }
    const valor = valorNumerico(form.valor)
    if (!window.confirm(`¿Registrar ${fmt(valor)} en ${form.metodo}?\n\n${form.metodo === 'EFECTIVO'
      ? 'Es efectivo: lo entregas en tu próximo cuadre.'
      : 'No es efectivo: entra a la cuenta de la empresa, no a lo que entregas. Coordinación lo valida contra el comprobante.'}`)) return
    setGuardando(true); setErr('')
    try {
      const datos = {
        tecnicoId: tecnico.id,
        valor, metodo: form.metodo, tipo: form.tipo,
        concepto: form.concepto.trim(), pagador: (form.pagador || '').trim(),
        soportePath: form.soportePath || null,
        servicioId: form.ref?.servicioId || null, aliadoId: form.ref?.aliadoId || null,
        // La llave nace con el formulario y se guarda con él: si la señal se cae
        // después de que el servidor guardó, el reintento devuelve el mismo ingreso.
        idempotencyKey: form.idem,
      }
      let resp = await registrarIngresoAdicional(datos)
      // Posible doble conteo (saldo de un servicio suyo que aún no se cuadró):
      // la RPC NO guardó; se muestra la advertencia y solo con su sí se registra.
      const adv = advertenciaIngreso(resp)
      if (adv) {
        if (!window.confirm(`${adv}\n\n¿Registrarlo aquí de todas formas?`)) return
        resp = await registrarIngresoAdicional({ ...datos, confirmarAdvertencia: true })
      }
      // Aviso a coordinación (best-effort, nunca frena).
      ;(async () => {
        try {
          const { data: coords } = await db.from('personal')
            .select('id').in('rol_principal_id', [1, 6]).eq('activo', true)
          await Promise.all((coords || []).map(c => crearNotificacion({
            para_personal_id: c.id,
            de_personal_id:   tecnico.id,
            tipo:             'INGRESO_ADICIONAL',
            titulo:           `${tecnico?.nombre || 'El técnico'} registró un ingreso adicional`,
            mensaje:          `${fmt(valor)} en ${form.metodo} · ${etiquetaTipoIngreso(form.tipo)}: ${form.concepto.trim().slice(0, 120)}`,
            servicio_id:      form.ref?.servicioId || null,
            datos:            { valor, metodo: form.metodo, tipo: form.tipo },
          })))
        } catch (_) { /* best-effort */ }
      })()
      borrarBorradorIngreso()
      setForm(null)
      setOkMsg(`Ingreso de ${fmt(valor)} registrado. Entra en tu próximo cuadre.`)
      cargar()
    } catch (ex) {
      setErr(String(ex?.message || ex).replace(/^[A-Z_]+:\s*/, '').slice(0, 200))
    } finally {
      setGuardando(false)
    }
  }

  async function anular(ing) {
    if (motivo.trim().length < 5) { alert('Escribe el motivo (mínimo 5 letras).'); return }
    try {
      await anularIngresoAdicional(ing.id, motivo.trim(), tecnico.id)
      setAnulando(null); setMotivo('')
      cargar()
    } catch (ex) {
      alert('No se pudo anular: ' + String(ex?.message || ex).replace(/^[A-Z_]+:\s*/, ''))
    }
  }

  // ── Formulario (early-return: la lista no queda montada debajo) ──
  if (form) {
    const valor = valorNumerico(form.valor)
    const modoRef = form.tipo === 'CARTERA_VETERINARIA' ? 'veterinaria' : (form.tipo === 'OTRO' ? null : 'servicio')
    const pideSoporte = exigeSoporte(form.metodo)
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <button onClick={cerrarForm} className="p-2 -ml-2 rounded-lg text-gray-500"><X size={18} /></button>
          <div className="font-bold text-gray-900 text-[15px]">Registrar ingreso adicional</div>
        </div>
        <div className="rounded-xl px-3 py-2 text-[11px]" style={{ background: '#F0FDFA', color: '#115E59', border: '1px solid #99F6E4' }}>
          Para plata que <strong>no es del servicio que atendiste</strong>. No cambia el valor ni el pago de ningún servicio:
          coordinación la revisa en tu cuadre.
        </div>

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Valor recibido</label>
          <input inputMode="numeric" value={form.valor} onChange={e => actualizar({ valor: e.target.value })}
            placeholder="Ej: 150000"
            className="w-full px-3 py-3 rounded-xl border text-[18px] font-bold outline-none bg-white" style={{ borderColor: '#E5E7EB' }} />
          {valor > 0 && <div className="text-[12px] text-gray-500 mt-1">{fmt(valor)}</div>}
          {Number.isNaN(valor) && <div className="text-[12px] text-red-600 mt-1">Sin centavos: escribe 150000, no 150000,00.</div>}
        </div>

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">¿De qué es?</label>
          <div className="grid grid-cols-2 gap-1.5">
            {TIPOS_INGRESO.map(t => (
              <button key={t.key} type="button" onClick={() => actualizar({ tipo: t.key, ref: null })}
                className="px-2 py-2 rounded-xl text-[12px] font-semibold border text-left"
                style={form.tipo === t.key
                  ? { background: '#0F766E', color: '#fff', borderColor: '#0F766E' }
                  : { background: '#fff', color: '#374151', borderColor: '#E5E7EB' }}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {modoRef && (
          <div>
            <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">
              {modoRef === 'veterinaria' ? '¿Qué veterinaria?' : '¿De qué mascota?'} <span className="font-normal normal-case text-gray-400">{form.tipo === 'SALDO_SERVICIO' ? '(obligatorio)' : '(opcional)'}</span>
            </label>
            <BuscadorReferencia modo={modoRef} valor={form.ref} onElegir={r => actualizar({ ref: r })} />
          </div>
        )}

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Concepto</label>
          <textarea rows={3} value={form.concepto} onChange={e => actualizar({ concepto: e.target.value })}
            placeholder="Quién te pagó y de qué. Ej: la dueña de LUNA pagó el saldo que debía"
            className="w-full px-3 py-2 rounded-xl border text-[13px] outline-none resize-none bg-white" style={{ borderColor: '#E5E7EB' }} />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Quién pagó <span className="font-normal normal-case text-gray-400">(opcional)</span></label>
          <input value={form.pagador || ''} onChange={e => actualizar({ pagador: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl border text-[13px] outline-none bg-white" style={{ borderColor: '#E5E7EB' }} />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-1">Medio de pago</label>
          <select value={form.metodo} onChange={e => actualizar({ metodo: e.target.value })}
            className="w-full px-3 py-2.5 rounded-xl border text-[13px] outline-none bg-white" style={{ borderColor: '#E5E7EB' }}>
            {METODOS_PAGO.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-wide">
            Comprobante {pideSoporte
              ? <span className="text-red-600 normal-case">(obligatorio)</span>
              : <span className="font-normal normal-case text-gray-400">(opcional en efectivo: foto del recibo que firmaste)</span>}
          </label>
          <ComprobanteUploader
            servicioId={carpetaSoporteIngreso(tecnico.id)}
            stashId={form.idem}
            actualUrl={form.soporteUrl || ''}
            onSubiendo={setSubiendo}
            onSubido={async (publicUrl, path) => { actualizar({ soportePath: path, soporteUrl: publicUrl }) }}
          />
        </div>

        {err && (
          <div className="flex items-start gap-2 rounded-xl px-3 py-2 text-[12px]" style={{ background: '#FEF2F2', color: '#B91C1C' }}>
            <AlertCircle size={14} className="flex-shrink-0 mt-0.5" /> {err}
          </div>
        )}

        <button onClick={guardar} disabled={guardando || subiendo}
          className="w-full py-3 rounded-xl text-[14px] font-bold text-white active:scale-[0.98] transition-transform disabled:opacity-60"
          style={{ background: '#0F766E' }}>
          {guardando ? 'Guardando…' : subiendo ? 'Subiendo comprobante…' : `Registrar ${valor > 0 ? fmt(valor) : 'ingreso'}`}
        </button>
      </div>
    )
  }

  // ── Lista ──
  const pendientes = (lista || []).filter(i => !i.cuadre_id && i.estado !== 'ANULADO')
  const efectivoPend = pendientes.filter(i => i.metodo === 'EFECTIVO').reduce((a, i) => a + (Number(i.valor) || 0), 0)
  return (
    <div className="space-y-3">
      <button onClick={abrirForm}
        className="w-full py-3 rounded-2xl text-[14px] font-bold text-white flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
        style={{ background: '#0F766E' }}>
        <Plus size={16} /> Registrar ingreso adicional
      </button>
      <p className="text-[11px] text-gray-500 px-1">
        Úsalo cuando te paguen algo que <strong>no es del servicio que estás atendiendo</strong>: un saldo viejo,
        la cartera de una veterinaria, un abono. No va en el recibo de hoy.
      </p>

      {okMsg && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-[12px] font-semibold" style={{ background: '#DCFCE7', color: '#166534' }}>
          <CheckCircle size={14} /> {okMsg}
        </div>
      )}

      {pendientes.length > 0 && (
        <div className="rounded-2xl p-3 border bg-white" style={{ borderColor: '#99F6E4' }}>
          <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Por cuadrar</div>
          <div className="flex items-baseline justify-between mt-0.5">
            <span className="text-[12px] text-gray-600">{pendientes.length} ingreso{pendientes.length !== 1 ? 's' : ''}</span>
            <span className="text-[13px] text-gray-700">Efectivo a entregar: <strong className="tabular-nums">{fmt(efectivoPend)}</strong></span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">Tus ingresos adicionales</div>
        <button onClick={cargar} className="text-[11px] font-bold px-2.5 py-1 rounded-lg" style={{ background: '#CCFBF1', color: '#0F766E' }}>↻ Actualizar</button>
      </div>
      {listErr && <div className="text-[12px] rounded-xl px-3 py-2" style={{ background: '#FEF3C7', color: '#92400E' }}>{listErr}</div>}
      {lista === null ? (
        <div className="text-center py-10 text-gray-400 text-sm">Cargando…</div>
      ) : lista.length === 0 && !listErr ? (
        <EmptyState icon="➕" texto="No has registrado ingresos adicionales" sub="Cuando te paguen algo por fuera del servicio, regístralo aquí con su comprobante." />
      ) : (
        <div className="space-y-2">
          {lista.map(ing => {
            const anulado = ing.estado === 'ANULADO'
            const ref = referenciaIngreso(ing)
            return (
              <div key={ing.id} className="rounded-2xl border bg-white p-3" style={{ borderColor: '#E5E7EB', opacity: anulado ? 0.6 : 1 }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className={`text-[16px] font-extrabold tabular-nums ${anulado ? 'line-through text-gray-400' : 'text-gray-900'}`}>{fmt(ing.valor)}</div>
                    <div className="text-[11px] font-bold" style={{ color: ing.metodo === 'EFECTIVO' ? '#15803D' : '#1E40AF' }}>
                      {ing.metodo} · {etiquetaTipoIngreso(ing.tipo)}
                    </div>
                  </div>
                  <ChipEstadoIngreso ing={ing} />
                </div>
                <div className="text-[12px] text-gray-700 mt-1">{ing.concepto}</div>
                {ref && <div className="text-[11px] text-gray-500 mt-0.5">{ref}</div>}
                {ing.aplicado_en && <div className="text-[11px] font-semibold text-green-700 mt-0.5">✓ Coordinación lo aplicó al pago de ese servicio</div>}
                <div className="text-[10px] text-gray-400 mt-1">
                  {ing.registrado_en ? new Date(ing.registrado_en).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                  {ing.registrado_por && ing.registrado_por !== tecnico.id ? ' · lo registró coordinación' : ''}
                </div>
                {anulado && <div className="text-[11px] text-red-600 mt-1">Anulado: {ing.anulado_motivo}</div>}
                <div className="flex gap-2 mt-2">
                  {ing.soporte_path && (
                    <button onClick={() => abrirSoporteIngreso(ing.soporte_path)}
                      className="flex-1 py-2 rounded-xl text-[12px] font-semibold border text-[#1A5CD8]" style={{ borderColor: '#BFDBFE' }}>
                      Ver comprobante
                    </button>
                  )}
                  {puedeAnularIngreso(ing, { personalId: tecnico.id }) && anulando !== ing.id && (
                    <button onClick={() => { setAnulando(ing.id); setMotivo('') }}
                      className="flex-1 py-2 rounded-xl text-[12px] font-semibold border text-red-600" style={{ borderColor: '#FECACA' }}>
                      Me equivoqué, anular
                    </button>
                  )}
                </div>
                {anulando === ing.id && (
                  <div className="mt-2 space-y-2">
                    <textarea rows={2} value={motivo} onChange={e => setMotivo(e.target.value)} autoFocus
                      placeholder="¿Por qué lo anulas? Ej: puse mal el valor"
                      className="w-full px-3 py-2 rounded-xl border text-[13px] outline-none resize-none" style={{ borderColor: '#FECACA' }} />
                    <div className="flex gap-2">
                      <button onClick={() => anular(ing)} className="flex-1 py-2 rounded-xl text-[12px] font-bold text-white" style={{ background: '#DC2626' }}>Anular</button>
                      <button onClick={() => setAnulando(null)} className="px-4 py-2 rounded-xl text-[12px] font-semibold text-gray-500 border" style={{ borderColor: '#E5E7EB' }}>Cancelar</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── MIS CUADRES (cerrados + borradores en revisión con confirmación) ───────
function CuadresList({ tecnico, onIrComprobantes }) {
  // 🔒 Candado (18-nov-2026): con comprobantes por subir no se confirma el
  // cuadre. Es solo del front: la RPC `confirmar_cuadre_por_tecnico` no lo sabe.
  // 🩸 Vivía en MisCuadresTab y se usaba AQUÍ: ReferenceError al abrir un
  // borrador sin confirmar → la app del técnico se caía (corregido 24-nov).
  const [porSubir, setPorSubir] = useState(0)
  const [cuadres, setCuadres]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [expandido, setExpandido] = useState(null)
  const [items, setItems]       = useState({})
  const [confirmando, setConfirmando] = useState(null)  // cuadre_id en proceso
  const [obsAbierta, setObsAbierta]   = useState(null)  // cuadre_id con textarea abierta
  const [obsTexto, setObsTexto]       = useState('')

  useEffect(() => { cargar() }, [tecnico?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function cargar() {
    if (!tecnico?.id) { setLoading(false); return }
    setLoading(true)
    const { data } = await db.from('cuadres_tecnico')
      .select('*')
      .eq('tecnico_id', tecnico.id)
      .order('fecha_hasta', { ascending: false })
    setCuadres(data || [])
    setLoading(false)
    // Si el conteo falla (señal), no se le cierra el cuadre por un error de red.
    contarComprobantesPorSubir(tecnico.id).then(setPorSubir).catch(() => {})
  }

  async function toggle(c) {
    if (expandido === c.id) { setExpandido(null); return }
    setExpandido(c.id)
    if (!items[c.id]) {
      const { data } = await db.from('cuadre_items').select('*').eq('cuadre_id', c.id).order('fecha')
      setItems(prev => ({ ...prev, [c.id]: data || [] }))
    }
  }

  // Confirmación del borrador: guarda quién/cuándo + snapshot del monto. Si el
  // coordinador regenera y el monto cambia, la confirmación queda desactualizada.
  async function confirmar(c, observacion) {
    setConfirmando(c.id)
    try {
      const { data, error } = await db.rpc('confirmar_cuadre_por_tecnico', {
        p_cuadre_id:   c.id,
        p_tecnico_id:  tecnico.id,
        p_observacion: observacion || null,
      })
      if (error) throw error
      setCuadres(prev => prev.map(x => x.id === c.id ? {
        ...x,
        tecnico_confirmado_en:    data.tecnico_confirmado_en,
        tecnico_confirmado_monto: data.tecnico_confirmado_monto,
        tecnico_observacion:      data.tecnico_observacion,
      } : x))
      setObsAbierta(null); setObsTexto('')
    } catch (e) {
      alert('Error al confirmar: ' + (e.message || e))
    } finally {
      setConfirmando(null)
    }
  }

  const cerrados    = cuadres.filter(c => c.estado === 'CERRADO')
  const totalGanado = cerrados.reduce((a, c) => a + (Number(c.total_reconocido) || 0), 0)
  const fechaCorta  = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: '2-digit' }) : '—'
  const fechaHora   = ts => ts ? new Date(ts).toLocaleString('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''

  if (loading) return <div className="text-center py-16 text-gray-400 text-sm">Cargando…</div>
  if (!cuadres.length) return <EmptyState icon="💵" texto="Aún no tienes cuadres" sub="Cuando el coordinador arme tu cuadre de cuentas, aquí lo revisas y confirmas." />

  return (
    <div className="space-y-3">
      <div className="rounded-2xl p-4 text-white" style={{ background: 'linear-gradient(135deg,#15803d,#16a34a)' }}>
        <div className="text-[11px] font-semibold text-white/70 uppercase tracking-wide">Total ganado (cuadres cerrados)</div>
        <div className="text-[28px] font-extrabold tabular-nums leading-tight mt-0.5">{fmt(totalGanado)}</div>
        <div className="text-[11px] text-white/60">{cerrados.length} cuadre{cerrados.length !== 1 ? 's' : ''} cerrado{cerrados.length !== 1 ? 's' : ''}</div>
      </div>

      {cuadres.map(c => {
        const abierto  = expandido === c.id
        const borrador = c.estado === 'BORRADOR'
        const confirmado     = !!c.tecnico_confirmado_en
        const desactualizada = confirmado && Number(c.tecnico_confirmado_monto) !== Number(c.dinero_a_entregar)
        const confirmVigente = confirmado && !desactualizada
        return (
          <div key={c.id} className="rounded-2xl border bg-white overflow-hidden" style={{ borderColor: borrador ? '#FCD34D' : '#E5E7EB' }}>
            <button onClick={() => toggle(c)} className="w-full px-4 py-3 flex items-center gap-3 text-left">
              <div className="flex-1">
                <div className="font-bold text-gray-900 text-[13px] flex items-center gap-1.5 flex-wrap">
                  {fechaCorta(c.fecha_desde)} → {fechaCorta(c.fecha_hasta)}
                  {borrador && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">EN REVISIÓN</span>}
                </div>
                <div className="text-[11px] text-gray-400">{c.total_servicios} servicio{c.total_servicios !== 1 ? 's' : ''}</div>
              </div>
              <div className="text-right">
                <div className="text-[16px] font-extrabold tabular-nums text-[#16a34a]">{fmt(c.total_reconocido)}</div>
                <div className="text-[10px] text-gray-400">ganado</div>
              </div>
              {abierto ? <ChevronUp size={16} className="text-gray-400" /> : <ChevronDown size={16} className="text-gray-400" />}
            </button>

            {abierto && (
              <div className="border-t px-4 py-3" style={{ borderColor: '#F3F4F6' }}>
                {borrador && (
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 mb-2 pb-2 border-b" style={{ borderColor: '#F3F4F6' }}>
                    <MiLinea label="Recogido (clientes)" val={recogidoServiciosCuadre(c.total_cobrado, items[c.id])} />
                    <MiLinea label="Digital → empresa" val={c.digital_empresa} />
                    <MiLinea label="Efectivo en tu poder" val={c.efectivo_recibido} />
                    {/* Los ingresos adicionales ya vienen dentro de lo recogido y
                        del efectivo; aquí se ven aparte (solo con el detalle cargado). */}
                    {resumenIngresosCuadre(items[c.id]).n > 0 && (
                      <MiLinea label="Ingresos adicionales" val={resumenIngresosCuadre(items[c.id]).total} />
                    )}
                    <div className="flex justify-between text-[12px]">
                      <span className="font-bold text-gray-700">Efectivo a entregar</span>
                      <span className="font-extrabold text-gray-900 tabular-nums">{fmt(c.dinero_a_entregar)}</span>
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 mb-3">
                  <MiLinea label="Transporte" val={c.total_transporte} />
                  <MiLinea label="Pago servicios" val={c.total_pago_servicio} />
                  <MiLinea label="Recargos" val={c.total_recargos} />
                  <MiLinea label="Cancelados" val={c.total_cancelados} />
                </div>
                <div className="space-y-0.5">
                  {(items[c.id] || []).map(it => {
                    const ganado = (Number(it.transporte_reconocido) || 0) + (Number(it.recargo_aplicado) || 0) + (Number(it.pago_servicio) || 0)
                    return (
                      <div key={it.id} className="flex items-center justify-between text-[12px] py-1 border-b" style={{ borderColor: '#F3F4F6' }}>
                        <span className="text-gray-600">
                          {it.mascota_nombre || '—'}
                          {it.es_cancelado && <span className="ml-1 text-[9px] font-bold text-red-500">CANC</span>}
                          {it.sin_recibo && <span className="ml-1 text-[9px] font-bold text-rose-500">SIN RECIBO</span>}
                          {/* Un servicio puede salir dos veces: su recogida y la
                              plata que se recibió al entregarlo. Sin esta marca
                              parecerían la misma fila repetida. */}
                          {it.es_entrega && (
                            <span className="ml-1 text-[9px] font-bold text-indigo-500">
                              COBRÉ AL ENTREGAR {fmt(it.total_cobrado)}
                            </span>
                          )}
                          {/* Ingreso adicional (migr. 244): no gana nada por él, pero
                              debe ver la plata que se le cuenta. */}
                          {esFilaIngreso(it) && (
                            <span className="ml-1 text-[9px] font-bold text-teal-600">
                              INGRESO {fmt(it.total_cobrado)}{Number(it.efectivo) > 0 ? ' EN EFECTIVO' : ''}
                            </span>
                          )}
                        </span>
                        <span className="font-semibold tabular-nums text-gray-800">{fmt(ganado)}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Confirmación del técnico (solo borradores) */}
            {borrador && (
              <div className="border-t px-4 py-3 space-y-2" style={{ borderColor: '#FDE68A', background: '#FFFBEB' }}>
                {confirmVigente ? (
                  <div className="text-[12px] text-green-700 font-semibold flex items-start gap-1.5">
                    <CheckCircle size={14} className="flex-shrink-0 mt-0.5" />
                    <span>
                      Confirmaste este cuadre el {fechaHora(c.tecnico_confirmado_en)}.
                      {c.tecnico_observacion && <span className="block font-normal text-gray-600 mt-0.5">Tu observación: “{c.tecnico_observacion}”</span>}
                    </span>
                  </div>
                ) : porSubir > 0 ? (
                  <div className="space-y-2">
                    <p className="text-[12px] font-semibold text-red-700 flex items-start gap-1.5">
                      <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                      <span>
                        Tienes {porSubir} comprobante{porSubir !== 1 ? 's' : ''} de pago por subir.
                        Súbelo{porSubir !== 1 ? 's' : ''} para poder confirmar tu cuadre. Si ya no
                        lo{porSubir !== 1 ? 's' : ''} puedes conseguir, avísale a coordinación.
                      </span>
                    </p>
                    <button onClick={onIrComprobantes}
                      className="w-full py-2.5 rounded-xl text-[13px] font-bold text-white transition-all active:scale-95"
                      style={{ background: '#DC2626' }}>
                      Ir a subir comprobantes
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-[12px] text-amber-800">
                      {desactualizada
                        ? 'El cuadre cambió después de tu confirmación — revísalo y confirma de nuevo.'
                        : 'Revisa tu cuadre y confírmalo antes de que el coordinador lo cierre.'}
                    </p>
                    {obsAbierta === c.id ? (
                      <div className="space-y-2">
                        <textarea rows={3} value={obsTexto} onChange={e => setObsTexto(e.target.value)} autoFocus
                          placeholder="Ej: la recogida de LUNA fue en Chía, falta el transporte…"
                          className="w-full px-3 py-2 rounded-xl border text-[13px] outline-none resize-none bg-white"
                          style={{ borderColor: '#FCD34D' }} />
                        <div className="flex gap-2">
                          <button onClick={() => confirmar(c, obsTexto.trim())} disabled={confirmando === c.id || !obsTexto.trim()}
                            className="flex-1 py-2.5 rounded-xl text-[13px] font-bold text-white transition-all active:scale-95 disabled:opacity-60"
                            style={{ background: '#D97706' }}>
                            {confirmando === c.id ? 'Enviando…' : 'Enviar observación'}
                          </button>
                          <button onClick={() => { setObsAbierta(null); setObsTexto('') }}
                            className="px-4 py-2.5 rounded-xl text-[13px] font-semibold text-gray-500 bg-white border" style={{ borderColor: '#E5E7EB' }}>
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <button onClick={() => confirmar(c, null)} disabled={confirmando === c.id}
                          className="flex-1 py-2.5 rounded-xl text-[13px] font-bold text-white transition-all active:scale-95 disabled:opacity-60"
                          style={{ background: '#16a34a' }}>
                          {confirmando === c.id ? 'Confirmando…' : '✓ Estoy de acuerdo'}
                        </button>
                        <button onClick={() => setObsAbierta(c.id)} disabled={confirmando === c.id}
                          className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold text-amber-700 bg-white border transition-all active:scale-95"
                          style={{ borderColor: '#FCD34D' }}>
                          Tengo una observación
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── REVISIÓN DE BITÁCORA — el técnico responde por cada mascota ───────────
// Al guardar el recibo se marca el servicio como "bitácora pendiente" y esa
// marca vive en localStorage, no en memoria: si Android mata la PWA (pasa al
// abrir cámara/galería) el técnico vuelve a la misma pantalla con la pregunta
// puesta, en vez de escaparse por un reinicio.
const BITACORA_PEND_KEY = 'tecnico_bitacora_pendiente'   // servicio_id con la pregunta abierta
const BITACORA_COLA_KEY = 'tecnico_bitacora_cola'        // respuestas que no alcanzaron a subir

function leerBitacoraPendiente() {
  try { return localStorage.getItem(BITACORA_PEND_KEY) || '' } catch (_) { return '' }
}
function marcarBitacoraPendiente(servicioId) {
  try { localStorage.setItem(BITACORA_PEND_KEY, servicioId) } catch (_) { /* privado/incógnito */ }
}
function limpiarBitacoraPendiente() {
  try { localStorage.removeItem(BITACORA_PEND_KEY) } catch (_) { /* privado/incógnito */ }
}

// Si la respuesta no sube (se cayó la señal en la calle), no se pierde ni deja
// al técnico encerrado: se guarda acá y se reintenta sola al abrir la Bitácora.
function encolarRevision(payload) {
  try {
    const cola = JSON.parse(localStorage.getItem(BITACORA_COLA_KEY) || '[]')
    const sinEsta = cola.filter(x => x.p_servicio_id !== payload.p_servicio_id)
    localStorage.setItem(BITACORA_COLA_KEY, JSON.stringify([...sinEsta, payload]))
  } catch (_) { /* privado/incógnito */ }
}
async function vaciarColaRevisiones() {
  let cola = []
  try { cola = JSON.parse(localStorage.getItem(BITACORA_COLA_KEY) || '[]') } catch (_) { return 0 }
  if (!Array.isArray(cola) || !cola.length) return 0
  const quedan = []
  for (const payload of cola) {
    try {
      const { error } = await db.rpc('confirmar_bitacora_tecnico', payload)
      if (error) quedan.push(payload)
    } catch (_) { quedan.push(payload) }
  }
  try { localStorage.setItem(BITACORA_COLA_KEY, JSON.stringify(quedan)) } catch (_) {}
  return cola.length - quedan.length
}

// La pregunta en sí. `bloqueante` = salida de la pantalla del recibo cerrada:
// no se cierra con clic afuera ni tiene X, hay que responder una de las dos.
function RevisionBitacoraSheet({ datos, tecnico, bloqueante = true, onRevisado, onAjustar, onPosponer }) {
  const [saving, setSaving] = useState(false)
  const [err,    setErr]    = useState('')
  const intentosRef = useRef(0)

  const digital = datos.digital != null ? datos.digital : (Number(datos.cobrado) || 0) - (Number(datos.efectivo) || 0)

  async function confirmar() {
    setErr(''); setSaving(true)
    const payload = {
      p_servicio_id:      datos.servicioId,
      p_tecnico_id:       tecnico?.id || null,
      p_coincide:         true,
      p_recibo_id:        datos.reciboId || null,
      p_visto_cobrado:    Number(datos.cobrado) || 0,
      p_visto_efectivo:   Number(datos.efectivo) || 0,
      p_visto_digital:    Number(digital) || 0,
      p_visto_transporte: datos.transporte != null ? Number(datos.transporte) : null,
    }
    try {
      const { error } = await db.rpc('confirmar_bitacora_tecnico', payload)
      if (error) throw error
      onRevisado({ encolado: false })
    } catch (e) {
      intentosRef.current += 1
      // Segundo fallo seguido: ya no es un tropiezo, es que no hay señal. La
      // respuesta queda guardada en el teléfono y el técnico sigue trabajando.
      if (intentosRef.current >= 2) {
        encolarRevision(payload)
        onRevisado({ encolado: true })
        return
      }
      setErr(e.message || 'No se pudo guardar. Intenta de nuevo.')
      setSaving(false)
    }
  }

  const Linea = ({ label, val, fuerte }) => (
    <div className="flex justify-between items-baseline">
      <span className={`text-[12px] ${fuerte ? 'text-gray-600 font-semibold' : 'text-gray-400'}`}>{label}</span>
      <span className={`tabular-nums ${fuerte ? 'text-[15px] font-extrabold text-gray-900' : 'text-[13px] font-semibold text-gray-700'}`}>{val}</span>
    </div>
  )

  return (
    <div className="fixed inset-0 z-[85] flex flex-col justify-end" style={{ background: 'rgba(11,29,79,0.62)' }}>
      <div className="bg-white rounded-t-3xl px-6 pt-5 pb-8 max-h-[92vh] overflow-y-auto">
        {!bloqueante && <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4" />}

        <div className="text-center mb-1">
          <div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: '#D97706' }}>
            📒 Tu bitácora · falta esta mascota
          </div>
          <p className="font-extrabold text-gray-900 text-lg mt-1 leading-tight">{datos.mascota || '—'}</p>
          <p className="text-[11px] text-gray-500">{[datos.ciudad, datos.plan].filter(Boolean).join(' · ') || '—'}</p>
        </div>

        <div className="rounded-2xl px-4 py-3 my-4 space-y-1.5" style={{ background: '#F9FAFB', border: '1px solid #E5E7EB' }}>
          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Lo que quedó registrado</div>
          <Linea label="Total recibido" val={fmt(Number(datos.cobrado) || 0)} fuerte />
          <Linea label="Efectivo" val={fmt(Number(datos.efectivo) || 0)} />
          <Linea label="Digital"  val={fmt(Number(digital) || 0)} />
          {datos.transporte != null && <Linea label="Transporte" val={fmt(Number(datos.transporte) || 0)} />}
        </div>

        <p className="text-[13px] text-gray-600 text-center leading-snug mb-3">
          ¿Es exactamente lo que recibiste por <strong>{datos.mascota || 'esta mascota'}</strong>?
        </p>

        {err && (
          <div className="rounded-xl px-3 py-2 mb-3 text-[12px] font-semibold"
            style={{ background: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B' }}>
            {err}
          </div>
        )}

        <button onClick={confirmar} disabled={saving}
          className="w-full py-3.5 rounded-2xl text-base font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          style={{ background: '#16A34A', color: '#fff' }}>
          <Check size={18} /> {saving ? 'Guardando…' : 'Todo coincide'}
        </button>

        <button onClick={onAjustar} disabled={saving}
          className="w-full mt-2 py-3.5 rounded-2xl text-[15px] font-bold disabled:opacity-60"
          style={{ background: '#FEF3C7', color: '#92400E' }}>
          ✎ No coincide — ajustar
        </button>

        {/* El cliente está enfrente esperando su recibo: la pregunta se puede
            correr un momento para entregarlo, pero la pantalla no se cierra
            hasta responderla. */}
        {onPosponer && (
          <button onClick={onPosponer} disabled={saving}
            className="w-full mt-2 py-2.5 rounded-2xl text-[13px] font-semibold text-gray-500 disabled:opacity-60">
            Primero entrego el recibo →
          </button>
        )}

        <p className="text-[10px] text-gray-400 text-center mt-3 leading-snug">
          {datos.transporte == null ? 'El transporte se define en el cuadre. ' : ''}
          Queda en tu bitácora, con la fecha y lo que estabas viendo.
          {bloqueante ? ' Sin responder no puedes salir del recibo.' : ''}
        </p>
      </div>
    </div>
  )
}

// ─── MI BITÁCORA — la planilla del técnico, automática (solo lectura) ────────
// Igual a la planilla de papel: día a día qué recogió, a qué hora, cuánto
// cobró y por qué medio, qué quedó sin cobrar y qué le reconoce el cuadre.
function BitacoraTab({ tecnico }) {
  const hoyMes   = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
  const iniMes   = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}-01`                                   // m: 0-based
  const finDeMes = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}-${String(new Date(y, m + 1, 0).getDate()).padStart(2, '0')}`
  // Rango del mes actual por defecto; el técnico lo mueve con ‹ › (mes a mes) o
  // fija un rango libre con el filtro de fechas. Antes era solo un selector de
  // mes → junio quedaba a un clic pero no se podía cruzar meses.
  const [desde, setDesde] = useState(() => { const d = new Date(); return iniMes(d.getFullYear(), d.getMonth()) })
  const [hasta, setHasta] = useState(() => { const d = new Date(); return finDeMes(d.getFullYear(), d.getMonth()) })
  const [dias, setDias] = useState(null)   // null = cargando; [] = sin datos
  const [error, setError] = useState('')
  const [ajusteFila, setAjusteFila] = useState(null)   // fila abierta en el modal de ajuste
  const [modo, setModo] = useState(() => {
    try { return localStorage.getItem('orbit_bitacora_modo') || 'dias' } catch { return 'dias' }
  })
  function cambiarModo(m) {
    setModo(m)
    try { localStorage.setItem('orbit_bitacora_modo', m) } catch { /* privado/incógnito */ }
  }
  const cargaRef = useRef(0)               // descarta respuestas de un rango ya abandonado

  useEffect(() => { cargar() }, [tecnico?.id, desde, hasta]) // eslint-disable-line react-hooks/exhaustive-deps

  // PostgREST revienta con cientos de ids en la URL (414) → lotes de 80.
  async function enLotes(ids, fetchLote) {
    const out = []
    for (let i = 0; i < ids.length; i += 80) {
      const r = await fetchLote(ids.slice(i, i + 80))
      out.push(...(r || []))
    }
    return out
  }

  async function cargar() {
    if (!tecnico?.id) { setDias([]); return }
    const miCarga = ++cargaRef.current
    setDias(null); setError('')
    // Respuestas que se quedaron sin señal en la calle: este es el momento de
    // subirlas, antes de leer, para que la pantalla no las muestre como si no
    // se hubieran dado.
    await vaciarColaRevisiones()
    try {
      // Piso siempre en el corte (9-jun); "Todo" (rango vacío) baja hasta ahí.
      const dFloor = desde && desde > FECHA_CORTE ? desde : FECHA_CORTE
      const hCeil  = hasta || hoyLocalISO()

      // 1. Servicios del técnico en el rango (por servicio o por recogida suya)
      const [{ data: porServicio }, { data: porRecogida }] = await Promise.all([
        db.from('servicios').select('id').eq('tecnico_id', tecnico.id).gte('fecha_ingreso', dFloor).lte('fecha_ingreso', hCeil),
        db.from('recogidas').select('servicio_id').eq('tecnico_id', tecnico.id).gte('fecha_programada', dFloor).lte('fecha_programada', hCeil),
      ])
      const ids = [...new Set([...(porServicio || []).map(s => s.id), ...(porRecogida || []).map(r => r.servicio_id)])].filter(Boolean)
      if (miCarga !== cargaRef.current) return   // el usuario ya cambió de mes
      if (!ids.length) { setDias([]); return }

      // 2. Detalle de servicios + recibos + reconocimientos del cuadre +
      //    ajustes sugeridos por el técnico (capa sombra) + candado por cierre
      const sinError = r => { if (r.error) throw r.error; return r.data }
      const [svcs, recibos, cItems, ajustes, lockRows, revisiones] = await Promise.all([
        // El corte también recorta los ids que entraron por `recogidas` (arriba):
        // un servicio previo al corte no aparece en el cuadre aunque su recogida sí caiga en el mes.
        enLotes(ids, lote => db.from('servicios')
          .select('id, fecha_ingreso, ciudad_recogida, estado, estado_pago, mascotas(nombre), planes(nombre)')
          .in('id', lote).gte('fecha_ingreso', FECHA_CORTE).then(sinError)),
        enLotes(ids, lote => db.from('recibos_tecnico')
          .select('servicio_id, fecha_emision, hora_emision, valor_cobrado, medios_pago, created_at')
          .in('servicio_id', lote).then(sinError)),
        enLotes(ids, lote => db.from('cuadre_items')
          .select('servicio_id, transporte_reconocido, recargo_aplicado, pago_servicio, sin_recibo, es_cancelado, es_entrega')
          .in('servicio_id', lote).then(sinError)),
        enLotes(ids, lote => db.from('bitacora_ajustes_tecnico')
          .select('servicio_id, cobrado_sugerido, medios_sugeridos, reconocido_sugerido, nota')
          .eq('tecnico_id', tecnico.id).in('servicio_id', lote).then(sinError)),
        // Servicios ya cuadrados y CERRADOS → su ajuste queda congelado (ventana BORRADOR).
        enLotes(ids, lote => db.from('cuadre_items')
          .select('servicio_id, cuadre:cuadre_id(estado, tecnico_id)')
          .in('servicio_id', lote).then(sinError)),
        // Lo que el técnico ya respondió al generar el recibo (migración 164).
        // Sin `sinError` a propósito: si el frontend sale antes que la migración,
        // la planilla entera no puede dejar de verse por una marca de adorno.
        enLotes(ids, lote => db.from('bitacora_revisiones_tecnico')
          .select('servicio_id, coincide')
          .eq('tecnico_id', tecnico.id).in('servicio_id', lote).then(r => r.data || [])),
      ])
      if (miCarga !== cargaRef.current) return   // el usuario ya cambió de mes

      const ajusteMap = {}
      for (const a of (ajustes || [])) ajusteMap[a.servicio_id] = a
      const revisionMap = {}
      for (const r of (revisiones || [])) revisionMap[r.servicio_id] = r
      const lockedSet = new Set(
        (lockRows || [])
          .filter(r => r.cuadre?.estado === 'CERRADO' && r.cuadre?.tecnico_id === tecnico.id)
          .map(r => r.servicio_id)
      )

      // Conteo único por servicio (regla del cuadre): el recibo más reciente
      // CON dinero; si ninguno cobró, el más reciente.
      const reciboMap = {}
      const ordenados = [...(recibos || [])].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      for (const r of ordenados) {
        const prev = reciboMap[r.servicio_id]
        if (!prev) { reciboMap[r.servicio_id] = r; continue }
        if ((prev.valor_cobrado || 0) === 0 && (r.valor_cobrado || 0) > 0) reciboMap[r.servicio_id] = r
      }
      // Reconocimiento por servicio: preferir la fila con recibo (no sin_recibo).
      // ⚠️ Las filas de ENTREGA (migr. 152) se descartan aquí: son otra clase de
      // fila del mismo servicio, sin transporte ni recargos, y como no son
      // sin_recibo desplazarían a la de la recogida — el técnico vería en cero
      // el transporte que sí se le reconoció.
      const ganadoMap = {}
      for (const it of (cItems || [])) {
        if (it.es_entrega) continue
        if (!ganadoMap[it.servicio_id] || (ganadoMap[it.servicio_id].sin_recibo && !it.sin_recibo)) ganadoMap[it.servicio_id] = it
      }

      // 3. Armar filas y agrupar por día (fecha del cobro; si no cobró, la del ingreso)
      const filas = (svcs || []).map(s => {
        const rec = reciboMap[s.id] || null
        const gi  = ganadoMap[s.id] || null
        const medios = Array.isArray(rec?.medios_pago) ? rec.medios_pago : []
        const efectivo = medios.filter(mp => String(mp.metodo).toUpperCase() === 'EFECTIVO').reduce((a, mp) => a + (Number(mp.monto) || 0), 0)
        return {
          servicioId: s.id,
          dia:      rec?.fecha_emision || s.fecha_ingreso,
          hora:     rec?.hora_emision ? String(rec.hora_emision).slice(0, 5) : null,
          mascota:  s.mascotas?.nombre || '—',
          ciudad:   s.ciudad_recogida || null,
          plan:     s.planes?.nombre || null,
          cancelado: s.estado === 'CANCELADO',
          cobrado:  Number(rec?.valor_cobrado) || 0,
          efectivo,
          medios,
          ganado:   gi ? (Number(gi.transporte_reconocido) || 0) + (Number(gi.recargo_aplicado) || 0) + (Number(gi.pago_servicio) || 0) : null,
          ajuste:   ajusteMap[s.id] || null,   // sugerencia del técnico (capa sombra)
          locked:   lockedSet.has(s.id),        // ya cerrado → no editable
          // ¿Ya respondió por esta mascota al generar el recibo? (migración 164)
          revisada: !!revisionMap[s.id],
          coincide: revisionMap[s.id]?.coincide === true,
        }
      })
      const porDia = {}
      for (const f of filas) {
        if (!porDia[f.dia]) porDia[f.dia] = []
        porDia[f.dia].push(f)
      }
      const listaDias = Object.keys(porDia).sort().reverse().map(d => ({
        dia: d,
        filas: porDia[d].sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99')),
      }))
      setDias(listaDias)
    } catch (e) {
      if (miCarga !== cargaRef.current) return
      setError(e.message || 'Error cargando la bitácora')
      setDias([])
    }
  }

  function moverMes(delta) {
    const [y, m] = (desde || hoyLocalISO()).split('-').map(Number)
    const d = new Date(y, (m - 1) + delta, 1)
    setDesde(iniMes(d.getFullYear(), d.getMonth()))
    setHasta(finDeMes(d.getFullYear(), d.getMonth()))
  }

  // Etiqueta: nombre del mes si el rango es un mes calendario completo; si no, "d → d".
  const fCorta = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: 'short' }) : '—'
  const nombreMes = (() => {
    if (!desde && !hasta) return 'Todo el histórico'
    if (!desde) return `Hasta ${fCorta(hasta)}`
    if (!hasta) return `Desde ${fCorta(desde)}`
    const [y, m] = desde.split('-').map(Number)
    if (desde === iniMes(y, m - 1) && hasta === finDeMes(y, m - 1)) {
      return new Date(y, m - 1, 1).toLocaleDateString('es-CO', { month: 'long', year: 'numeric' })
    }
    return `${fCorta(desde)} → ${fCorta(hasta)}`
  })()
  const fechaDia = d => new Date(d + 'T12:00:00').toLocaleDateString('es-CO', { weekday: 'long', day: '2-digit', month: 'short' })
  const todas = (dias || []).flatMap(d => d.filas)
  // Valores efectivos "según el técnico": la sugerencia si existe, si no lo automático.
  const efCobrado = f => f.ajuste?.cobrado_sugerido != null ? Number(f.ajuste.cobrado_sugerido) : f.cobrado
  const efGanado  = f => f.ajuste?.reconocido_sugerido != null ? Number(f.ajuste.reconocido_sugerido) : (f.ganado || 0)
  const totMes = {
    cobrado:  todas.reduce((a, f) => a + f.cobrado, 0),
    efectivo: todas.reduce((a, f) => a + f.efectivo, 0),
    ganado:   todas.reduce((a, f) => a + (f.ganado || 0), 0),
  }
  const hayAjustes = todas.some(f => f.ajuste)
  const totSegunTecnico = {
    cobrado: todas.reduce((a, f) => a + efCobrado(f), 0),
    ganado:  todas.reduce((a, f) => a + efGanado(f), 0),
  }

  return (
    <div className="space-y-3">
      {/* Salto rápido de mes + rango libre de fechas */}
      <div className="flex items-center justify-between bg-white rounded-2xl border px-2 py-1.5" style={{ borderColor: '#E5E7EB' }}>
        <button onClick={() => moverMes(-1)} className="w-9 h-9 rounded-xl flex items-center justify-center text-gray-500 active:scale-95" style={{ background: '#F3F4F6' }}>‹</button>
        <span className="text-[13px] font-bold text-gray-800 capitalize">{nombreMes}</span>
        <button onClick={() => moverMes(1)} disabled={!desde || desde.slice(0, 7) >= hoyMes()}
          className="w-9 h-9 rounded-xl flex items-center justify-center text-gray-500 active:scale-95 disabled:opacity-30" style={{ background: '#F3F4F6' }}>›</button>
      </div>
      <FiltroFechas desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} />
      <div className="flex justify-end gap-1">
        {[['dias', 'Por días'], ['tabla', 'Tabla']].map(([k, l]) => (
          <button key={k} onClick={() => cambiarModo(k)}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${modo === k ? 'text-white' : 'text-gray-500 bg-white border'}`}
            style={modo === k ? { background: '#1A5CD8' } : { borderColor: '#E5E7EB' }}>
            {l}
          </button>
        ))}
      </div>

      {dias === null ? (
        <div className="text-center py-16 text-gray-400 text-sm">Cargando bitácora…</div>
      ) : error ? (
        <div className="text-center py-10 text-red-500 text-sm px-4">{error}</div>
      ) : !dias.length ? (
        <EmptyState icon="📒" texto="Sin servicios en el periodo" sub="Aquí verás día a día lo que recoges, lo que cobras y lo que te reconoce el cuadre — como tu planilla, pero automática. Cambia el rango de fechas para ver otros meses." />
      ) : (
        <>
          {/* Totales del mes */}
          <div className="rounded-2xl p-4 text-white" style={{ background: 'linear-gradient(135deg,#0B1D4F,#1A5CD8)' }}>
            <div className="text-[11px] font-semibold text-white/70 uppercase tracking-wide">Recogido en {nombreMes}</div>
            <div className="text-[26px] font-extrabold tabular-nums leading-tight mt-0.5">{fmt(totMes.cobrado)}</div>
            <div className="text-[11px] text-white/70 mt-1">
              Efectivo {fmt(totMes.efectivo)} · Digital {fmt(totMes.cobrado - totMes.efectivo)}
              {totMes.ganado > 0 && <> · Transporte {fmt(totMes.ganado)}</>}
            </div>
            <div className="text-[10px] text-white/50 mt-0.5">{todas.length} servicio{todas.length !== 1 ? 's' : ''}</div>
            {hayAjustes && (
              <div className="mt-2 pt-2 border-t border-white/15 text-[11px] text-white/80 flex items-center justify-between">
                <span>Según tú</span>
                <span className="tabular-nums font-bold">
                  {fmt(totSegunTecnico.cobrado)}
                  {totSegunTecnico.ganado > 0 && <span className="text-white/60 font-normal"> · reconoc. {fmt(totSegunTecnico.ganado)}</span>}
                </span>
              </div>
            )}
          </div>
          {hayAjustes && (
            <p className="text-[10px] text-gray-400 px-1 -mt-1">
              Tus ajustes son solo sugerencias para revisar con gerencia — no cambian el cuadre.
            </p>
          )}

          {/* Modo tabla: la planilla clásica, una fila por servicio en orden cronológico */}
          {modo === 'tabla' && (
            <div className="rounded-2xl border bg-white overflow-x-auto" style={{ borderColor: '#E5E7EB' }}>
              <table className="w-full min-w-[600px]">
                <thead>
                  <tr style={{ background: '#F9FAFB' }}>
                    {['Fecha', 'Hora', 'Mascota', 'Ciudad', 'Total recibido', 'Medio', 'Ganado', ''].map((h, i) => (
                      <th key={i} className="text-left text-[10px] font-bold text-gray-500 uppercase tracking-wide px-2.5 py-2 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...todas].sort((a, b) => a.dia.localeCompare(b.dia) || (a.hora || '99').localeCompare(b.hora || '99')).map(f => (
                    <tr key={f.servicioId} className="border-t text-[12px]" style={{ borderColor: '#F3F4F6' }}>
                      <td className="px-2.5 py-2 text-gray-500 whitespace-nowrap">{new Date(f.dia + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit' })}</td>
                      <td className="px-2.5 py-2 font-mono text-[11px] text-gray-400">{f.hora || '—'}</td>
                      <td className="px-2.5 py-2 font-bold text-gray-900 whitespace-nowrap">
                        {f.mascota}
                        {f.revisada && f.coincide && (
                          <span className="ml-1 text-[10px] font-bold text-green-600" title="Revisaste esta mascota: dijiste que coincide">✓</span>
                        )}
                        {f.cancelado && <span className="ml-1 text-[9px] font-bold text-red-500">CANC</span>}
                      </td>
                      <td className="px-2.5 py-2 text-gray-500 whitespace-nowrap">{f.ciudad || '—'}</td>
                      <td className={`px-2.5 py-2 font-extrabold tabular-nums whitespace-nowrap ${f.cobrado > 0 ? 'text-gray-900' : 'text-gray-300'}`}>
                        {f.cobrado > 0 ? fmt(f.cobrado) : '—'}
                        {f.ajuste?.cobrado_sugerido != null && Number(f.ajuste.cobrado_sugerido) !== f.cobrado && (
                          <div className="text-[10px] font-bold text-amber-600">tú: {fmt(Number(f.ajuste.cobrado_sugerido))}</div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {f.cobrado > 0
                          ? <span className="text-[11px] text-gray-600">{f.medios.filter(mp => Number(mp.monto) > 0).map(mp => mp.metodo).join(' + ') || '—'}</span>
                          : !f.cancelado ? <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">NO COBRADO</span> : <span className="text-gray-300">—</span>}
                      </td>
                      <td className="px-2.5 py-2 font-bold tabular-nums text-[#16a34a] whitespace-nowrap">
                        {f.ganado != null && f.ganado > 0 ? `+${fmt(f.ganado)}` : <span className="text-gray-300 font-normal">—</span>}
                        {f.ajuste?.reconocido_sugerido != null && Number(f.ajuste.reconocido_sugerido) !== (f.ganado || 0) && (
                          <div className="text-[10px] font-bold text-amber-600">tú: {fmt(Number(f.ajuste.reconocido_sugerido))}</div>
                        )}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-right">
                        <BtnAjuste f={f} onClick={() => setAjusteFila(f)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2" style={{ borderColor: '#E5E7EB', background: '#F9FAFB' }}>
                    <td colSpan={4} className="px-2.5 py-2.5 text-[11px] font-bold text-gray-700 uppercase whitespace-nowrap">
                      Total · {todas.length} servicio{todas.length !== 1 ? 's' : ''}
                    </td>
                    <td className="px-2.5 py-2.5 text-[13px] font-extrabold tabular-nums text-gray-900 whitespace-nowrap">{fmt(totMes.cobrado)}</td>
                    <td className="px-2.5 py-2.5 text-[10px] text-gray-500 whitespace-nowrap">
                      Efectivo {fmt(totMes.efectivo)}<br />Digital {fmt(totMes.cobrado - totMes.efectivo)}
                    </td>
                    <td className="px-2.5 py-2.5 text-[13px] font-extrabold tabular-nums text-[#16a34a] whitespace-nowrap">
                      {totMes.ganado > 0 ? `+${fmt(totMes.ganado)}` : '—'}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* Día a día */}
          {modo === 'dias' && dias.map(({ dia, filas }) => {
            const totDia = filas.reduce((a, f) => a + f.cobrado, 0)
            return (
              <div key={dia} className="rounded-2xl border bg-white overflow-hidden" style={{ borderColor: '#E5E7EB' }}>
                <div className="px-4 py-2 flex items-center justify-between" style={{ background: '#F9FAFB' }}>
                  <span className="text-[12px] font-bold text-gray-700 capitalize">{fechaDia(dia)}</span>
                  <span className="text-[12px] font-extrabold tabular-nums text-gray-800">{fmt(totDia)}</span>
                </div>
                <div className="divide-y" style={{ borderColor: '#F3F4F6' }}>
                  {filas.map(f => (
                    <div key={f.servicioId} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {f.hora && <span className="text-[11px] font-mono text-gray-400 flex-shrink-0">{f.hora}</span>}
                          <span className="text-[13px] font-bold text-gray-900 truncate">{f.mascota}</span>
                          {/* Respondiste que lo registrado coincide (migr. 164) */}
                          {f.revisada && f.coincide && (
                            <span className="text-[10px] font-bold text-green-600 flex-shrink-0" title="Revisaste esta mascota: dijiste que coincide">✓</span>
                          )}
                          {f.cancelado && <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-red-100 text-red-600 flex-shrink-0">CANC</span>}
                        </div>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <span className={`text-[13px] font-extrabold tabular-nums ${f.cobrado > 0 ? 'text-gray-900' : 'text-gray-300'}`}>
                            {f.cobrado > 0 ? fmt(f.cobrado) : '—'}
                          </span>
                          <BtnAjuste f={f} onClick={() => setAjusteFila(f)} />
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <span className="text-[11px] text-gray-400 truncate">
                          {[f.ciudad, f.plan].filter(Boolean).join(' · ') || '—'}
                        </span>
                        <span className="flex items-center gap-1 flex-shrink-0">
                          {f.cobrado > 0
                            ? f.medios.filter(mp => Number(mp.monto) > 0).map((mp, i) => (
                                <span key={i} className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${String(mp.metodo).toUpperCase() === 'EFECTIVO' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                                  {mp.metodo}
                                </span>
                              ))
                            : !f.cancelado && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700">NO COBRADO</span>}
                          {f.ganado != null && f.ganado > 0 && (
                            <span className="text-[10px] font-bold text-[#16a34a] tabular-nums" title="Lo que te reconoce el cuadre">+{fmt(f.ganado)}</span>
                          )}
                        </span>
                      </div>
                      {f.ajuste && (
                        <div className="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1.5">
                          <div className="flex items-center gap-2 text-[10px] font-bold text-amber-700">
                            <span>✎ Tu ajuste</span>
                            {f.ajuste.cobrado_sugerido != null && Number(f.ajuste.cobrado_sugerido) !== f.cobrado && (
                              <span className="tabular-nums">cobrado {fmt(Number(f.ajuste.cobrado_sugerido))}</span>
                            )}
                            {f.ajuste.reconocido_sugerido != null && Number(f.ajuste.reconocido_sugerido) !== (f.ganado || 0) && (
                              <span className="tabular-nums">reconoc. {fmt(Number(f.ajuste.reconocido_sugerido))}</span>
                            )}
                          </div>
                          <div className="text-[10px] text-amber-800/80 mt-0.5 leading-snug">{f.ajuste.nota}</div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </>
      )}

      {ajusteFila && (
        <AjusteModal
          fila={ajusteFila}
          tecnico={tecnico}
          onClose={() => setAjusteFila(null)}
          onSaved={() => { setAjusteFila(null); cargar() }}
        />
      )}
    </div>
  )
}

// Botón/lápiz para abrir el ajuste de una fila. Candado si el periodo ya cerró.
function BtnAjuste({ f, onClick }) {
  if (f.locked) {
    return (
      <span className="text-gray-300 text-[13px] flex-shrink-0" title="Ya cuadrado y cerrado — no editable">🔒</span>
    )
  }
  return (
    <button onClick={onClick}
      className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 active:scale-90 transition-transform ${f.ajuste ? 'bg-amber-100 text-amber-600' : 'bg-gray-100 text-gray-400'}`}
      title="Ajustar / anotar">
      ✎
    </button>
  )
}

// ─── AJUSTE DE BITÁCORA — sugerencia del técnico (capa sombra, NO toca el cuadre)
function AjusteModal({ fila, tecnico, onClose, onSaved }) {
  const aj = fila.ajuste
  // "" = no lo discuto (queda NULL). Precargar con el ajuste previo si existe.
  const [cobrado,    setCobrado]    = useState(aj?.cobrado_sugerido    != null ? String(aj.cobrado_sugerido)    : '')
  const [efectivo,   setEfectivo]   = useState(() => {
    const m = Array.isArray(aj?.medios_sugeridos) ? aj.medios_sugeridos.find(x => String(x.metodo).toUpperCase() === 'EFECTIVO') : null
    return m ? String(m.monto) : ''
  })
  const [digital,    setDigital]    = useState(() => {
    const m = Array.isArray(aj?.medios_sugeridos) ? aj.medios_sugeridos.find(x => String(x.metodo).toUpperCase() !== 'EFECTIVO') : null
    return m ? String(m.monto) : ''
  })
  const [reconocido, setReconocido] = useState(aj?.reconocido_sugerido != null ? String(aj.reconocido_sugerido) : '')
  const [nota,       setNota]       = useState(aj?.nota || '')
  const [saving,     setSaving]     = useState(false)
  const [err,        setErr]        = useState('')

  const num = v => { const n = Number(String(v).replace(/[^\d.-]/g, '')); return v === '' || Number.isNaN(n) ? null : n }
  const cambio =
    num(cobrado)    !== null ||
    num(efectivo)   !== null ||
    num(digital)    !== null ||
    num(reconocido) !== null

  async function guardar() {
    setErr('')
    if (!nota.trim()) { setErr('Escribe por qué anotas un valor distinto.'); return }
    setSaving(true)
    try {
      // Reparto de medios sugerido: solo si el técnico tocó efectivo o digital.
      let medios = null
      if (num(efectivo) !== null || num(digital) !== null) {
        medios = []
        if (num(efectivo) !== null) medios.push({ metodo: 'EFECTIVO', monto: num(efectivo) })
        if (num(digital)  !== null) medios.push({ metodo: 'DIGITAL',  monto: num(digital) })
      }
      const { error } = await db.rpc('upsert_bitacora_ajuste', {
        p_servicio_id: fila.servicioId,
        p_tecnico_id:  tecnico.id,
        p_nota:        nota.trim(),
        p_cobrado:     num(cobrado),
        p_medios:      medios,
        p_reconocido:  num(reconocido),
      })
      if (error) throw error
      onSaved()
    } catch (e) {
      setErr(e.message || 'No se pudo guardar el ajuste.')
      setSaving(false)
    }
  }

  async function quitar() {
    setSaving(true); setErr('')
    try {
      const { error } = await db.rpc('borrar_bitacora_ajuste', {
        p_servicio_id: fila.servicioId,
        p_tecnico_id:  tecnico.id,
      })
      if (error) throw error
      onSaved()
    } catch (e) {
      setErr(e.message || 'No se pudo quitar el ajuste.')
      setSaving(false)
    }
  }

  const Real = ({ label, val }) => (
    <div className="flex justify-between text-[12px]">
      <span className="text-gray-400">{label}</span>
      <span className="font-semibold text-gray-700 tabular-nums">{val}</span>
    </div>
  )

  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end" style={{ background: 'rgba(11,29,79,0.58)' }} onClick={onClose}>
      <div className="bg-white rounded-t-3xl px-6 pt-4 pb-8 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4" />
        <div className="mb-1">
          <p className="font-bold text-gray-900 text-base">{fila.mascota}</p>
          <p className="text-[11px] text-gray-500">{[fila.ciudad, fila.plan].filter(Boolean).join(' · ') || '—'}</p>
        </div>

        {/* Lo automático (referencia, no editable) */}
        <div className="rounded-xl bg-gray-50 border px-3 py-2.5 my-3 space-y-1" style={{ borderColor: '#E5E7EB' }}>
          <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">Lo que dice el sistema</div>
          <Real label="Total recibido" val={fila.cobrado > 0 ? fmt(fila.cobrado) : '—'} />
          <Real label="Efectivo" val={fmt(fila.efectivo)} />
          <Real label="Digital"  val={fmt(fila.cobrado - fila.efectivo)} />
          <Real label="Transporte" val={fila.ganado != null ? fmt(fila.ganado) : '—'} />
        </div>

        {/* Lo que dice el técnico (deja en blanco lo que no discutes) */}
        <div className="text-[10px] font-bold text-amber-600 uppercase tracking-wide mb-2">
          ¿Tú qué dices? · deja en blanco lo que esté bien
        </div>
        <div className="space-y-2.5">
          <CampoNum label="Total recibido"   value={cobrado}    onChange={setCobrado} />
          <CampoNum label="De eso, efectivo" value={efectivo}   onChange={setEfectivo} />
          <CampoNum label="De eso, digital"  value={digital}    onChange={setDigital} />
          <CampoNum label="Transporte"       value={reconocido} onChange={setReconocido} />
          <div>
            <label className="text-[11px] font-bold text-gray-500">Nota — por qué {cambio ? '(obligatoria)' : ''}</label>
            <textarea value={nota} onChange={e => setNota(e.target.value)} rows={2}
              placeholder="Ej: cobré $20.000 más que lo registrado; el cliente pagó todo en efectivo."
              className="w-full mt-1 rounded-xl border px-3 py-2 text-[13px] resize-none" style={{ borderColor: '#E5E7EB' }} />
          </div>
        </div>

        {err && <p className="text-[12px] text-red-500 mt-2">{err}</p>}

        <button onClick={guardar} disabled={saving || !nota.trim()}
          className="w-full mt-4 py-3.5 rounded-2xl text-base font-bold disabled:opacity-50" style={{ background: '#D97706', color: '#fff' }}>
          {saving ? 'Guardando…' : aj ? 'Actualizar mi ajuste' : 'Guardar mi ajuste'}
        </button>
        {aj && (
          <button onClick={quitar} disabled={saving}
            className="w-full mt-2 py-2.5 rounded-2xl text-[13px] font-bold text-gray-500 disabled:opacity-50" style={{ background: '#F3F4F6' }}>
            Quitar ajuste (volver a lo automático)
          </button>
        )}
        <p className="text-[10px] text-gray-400 text-center mt-3 leading-snug">
          Esto es solo una sugerencia tuya para revisar con gerencia. No cambia el cuadre ni el servicio.
        </p>
      </div>
    </div>
  )
}

function CampoNum({ label, value, onChange }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <label className="text-[13px] text-gray-600 flex-shrink-0">{label}</label>
      <input inputMode="numeric" value={value} onChange={e => onChange(e.target.value)} placeholder="—"
        className="w-32 rounded-xl border px-3 py-2 text-[13px] text-right tabular-nums" style={{ borderColor: '#E5E7EB' }} />
    </div>
  )
}

function MiLinea({ label, val }) {
  if (!Number(val)) return null
  return (
    <div className="flex justify-between text-[12px]">
      <span className="text-gray-400">{label}</span>
      <span className="font-semibold text-gray-700 tabular-nums">{fmt(val)}</span>
    </div>
  )
}

function EmptyState({ icon, texto, sub }) {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center px-6">
      <div style={{ fontSize: 52 }} className="mb-4">{icon}</div>
      <p className="font-semibold text-gray-700 text-base mb-1">{texto}</p>
      <p className="text-gray-400 text-xs leading-relaxed">{sub}</p>
    </div>
  )
}

// ─── Filtro de rango de fechas (compartido por todas las pestañas del técnico) ─
// Controlado: el padre guarda desde/hasta (ISO 'YYYY-MM-DD'; '' = sin límite en
// ese extremo). "Todo" limpia el rango → cada pestaña baja hasta FECHA_CORTE
// (9-jun). Nace para que los servicios de junio dejen de quedar ocultos tras el
// tope de "solo los más recientes".
function FiltroFechas({ desde, hasta, setDesde, setHasta, className = '' }) {
  const hoy = hoyLocalISO()
  const esteMes = () => {
    const d = new Date()
    setDesde(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`)
    setHasta(hoy)
  }
  const mesPasado = () => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1)
    const y = d.getFullYear(), m = d.getMonth()
    const p = `${y}-${String(m + 1).padStart(2, '0')}`
    setDesde(`${p}-01`)
    setHasta(`${p}-${String(new Date(y, m + 1, 0).getDate()).padStart(2, '0')}`)
  }
  const limpiar = () => { setDesde(''); setHasta('') }
  const activo = !!(desde || hasta)
  return (
    <div className={`bg-white rounded-2xl border px-3 py-2.5 ${className}`} style={{ borderColor: activo ? '#93C5FD' : '#E5E7EB' }}>
      <div className="flex items-center gap-2">
        <Calendar size={16} className="text-gray-400 flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Desde</div>
          <input type="date" value={desde || ''} max={hasta || hoy} onChange={e => setDesde(e.target.value)}
            className="w-full text-[12.5px] font-semibold text-gray-800 bg-transparent outline-none" />
        </div>
        <div className="w-px h-8 bg-gray-100 flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">Hasta</div>
          <input type="date" value={hasta || ''} min={desde || undefined} max={hoy} onChange={e => setHasta(e.target.value)}
            className="w-full text-[12.5px] font-semibold text-gray-800 bg-transparent outline-none" />
        </div>
        {activo && (
          <button onClick={limpiar} title="Quitar filtro"
            className="w-8 h-8 rounded-xl flex items-center justify-center text-gray-400 active:scale-95 flex-shrink-0" style={{ background: '#F3F4F6' }}>
            <X size={15} />
          </button>
        )}
      </div>
      <div className="flex gap-1.5 mt-2">
        {[['Este mes', esteMes], ['Mes pasado', mesPasado], ['Todo', limpiar]].map(([l, fn]) => (
          <button key={l} onClick={fn}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-gray-500 active:scale-95" style={{ background: '#F3F4F6' }}>
            {l}
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── MIS MASCOTAS EN CUARTO FRÍO ───────────────────────────────────────────
function MisCuartoFrioSection({ misCF, tecnico, neverasList = NEVERAS_DEFAULT, onRefresh }) {
  const [editando,    setEditando]    = useState(null)
  const [nuevaNevera, setNuevaNevera] = useState('')
  const [saving,      setSaving]      = useState(false)
  const [movLog,      setMovLog]      = useState([])
  const [logOpenId,   setLogOpenId]   = useState(null)

  if (!misCF.length) return null

  async function abrirLog(cfId) {
    if (logOpenId === cfId) { setLogOpenId(null); return }
    const { data } = await db.from('cuarto_frio_movimientos')
      .select('*, personal:personal_id(nombre,apellido)')
      .eq('cuarto_frio_id', cfId)
      .order('created_at', { ascending: false })
    setMovLog(data || [])
    setLogOpenId(cfId)
  }

  async function guardarCambioNevera() {
    if (!editando || !nuevaNevera.trim()) return
    setSaving(true)
    try {
      const cf = editando.cuarto_frio_data
      await db.from('cuarto_frio').update({ nevera_codigo: nuevaNevera.trim() }).eq('id', cf.id)
      await db.from('cuarto_frio_movimientos').insert({
        cuarto_frio_id: cf.id,
        personal_id:    tecnico?.id || null,
        tipo:           'CAMBIO_NEVERA',
        nevera_anterior: cf.nevera_codigo || null,
        nevera_nueva:    nuevaNevera.trim(),
        notas:          'Movimiento registrado por técnico',
      })
      setEditando(null)
      setNuevaNevera('')
      onRefresh()
    } catch (e) { alert('Error: ' + e.message) }
    finally { setSaving(false) }
  }

  return (
    <div>
      <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-3 flex items-center gap-2">
        <Snowflake size={13} className="text-[#0E7490]" />
        Mis mascotas registradas en C. Frío ({misCF.length})
      </div>
      <div className="space-y-2">
        {misCF.map(svc => {
          const cf      = svc.cuarto_frio_data
          const mascota = svc.mascotas
          const emoji   = petEmoji(mascota?.especies?.nombre)
          const logOpen = logOpenId === cf?.id
          return (
            <div key={svc.id} className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
              <div className="p-3">
                <div className="flex items-center gap-3">
                  <span style={{ fontSize: 26 }}>{emoji}</span>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-gray-900 text-sm">{mascota?.nombre || '—'}</div>
                    <div className="text-[11px] text-gray-500">
                      {cf?.nevera_codigo
                        ? <span className="font-mono font-bold text-[#0E7490]">Nevera {cf.nevera_codigo}</span>
                        : <span className="text-gray-400">Sin nevera asignada</span>
                      }
                      {cf?.peso_kg ? ` · ${cf.peso_kg} kg` : ''}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => { setEditando(svc); setNuevaNevera(cf?.nevera_codigo || '') }}
                      className="px-3 py-2 rounded-xl text-xs font-bold transition-all active:scale-95"
                      style={{ background: '#EEF3FB', color: '#1D4ED8' }}>
                      🔄 Mover
                    </button>
                    <button
                      onClick={() => abrirLog(cf?.id)}
                      className="px-2 py-2 rounded-xl text-xs transition-all active:scale-95"
                      style={{ background: '#F3F4F6', color: '#6B7280' }}>
                      <History size={13} />
                    </button>
                  </div>
                </div>
              </div>

              {/* Log de movimientos */}
              {logOpen && (
                <div className="border-t border-gray-100 px-3 pb-3 pt-2">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Historial de movimientos</div>
                  {movLog.length === 0 ? (
                    <p className="text-[11px] text-gray-400">Sin movimientos registrados</p>
                  ) : (
                    <div className="space-y-1.5">
                      {movLog.map(m => {
                        const quien = m.personal ? `${m.personal.nombre}` : 'Sistema'
                        const fecha = new Date(m.created_at).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                        return (
                          <div key={m.id} className="text-[11px] bg-gray-50 rounded-lg px-2.5 py-2">
                            <div className="flex justify-between mb-0.5">
                              <span className="font-semibold text-gray-700">
                                {m.tipo === 'CAMBIO_NEVERA' ? '❄️ Cambio nevera' : '📋 Cambio estado'}
                              </span>
                              <span className="text-gray-400">{fecha}</span>
                            </div>
                            {m.nevera_nueva && (
                              <span className="text-gray-600">
                                <span className="font-mono">{m.nevera_anterior || '—'}</span>
                                {' → '}
                                <span className="font-mono font-bold text-[#0E7490]">{m.nevera_nueva}</span>
                              </span>
                            )}
                            <div className="text-gray-400 mt-0.5">Por: {quien}</div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Bottom sheet cambiar nevera */}
      {editando && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end" style={{ background: 'rgba(11,29,79,0.58)' }}
          onClick={() => setEditando(null)}>
          <div className="bg-white rounded-t-3xl px-6 pt-4 pb-10" onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-5" />
            <div className="flex items-center gap-2 mb-4">
              <span style={{ fontSize: 24 }}>{petEmoji(editando.mascotas?.especies?.nombre)}</span>
              <div>
                <p className="font-bold text-gray-900 text-base">{editando.mascotas?.nombre}</p>
                <p className="text-xs text-gray-500">
                  Nevera actual: <span className="font-mono font-bold text-[#0E7490]">{editando.cuarto_frio_data?.nevera_codigo || 'Sin asignar'}</span>
                </p>
              </div>
            </div>
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide mb-2">Nueva nevera</div>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {neverasList.map(n => (
                <button key={n} onClick={() => setNuevaNevera(n)}
                  className="py-3 rounded-xl text-sm font-bold transition-all active:scale-95"
                  style={{
                    background: nuevaNevera === n ? '#1D4ED8' : '#F9FAFB',
                    color: nuevaNevera === n ? '#fff' : '#374151',
                    border: `1.5px solid ${nuevaNevera === n ? '#1D4ED8' : '#E5E7EB'}`,
                  }}>
                  {n}
                </button>
              ))}
            </div>
            <button onClick={guardarCambioNevera} disabled={!nuevaNevera.trim() || saving}
              className="w-full py-4 rounded-2xl text-base font-bold disabled:opacity-50"
              style={{ background: '#1D4ED8', color: '#fff' }}>
              {saving ? 'Guardando…' : '❄️ Confirmar cambio de nevera'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── FIRMA DIGITAL ─────────────────────────────────────────────────────────
function SignaturePad({ onSigned, firmaDataUrl }) {
  const canvasRef  = useRef(null)
  const drawing    = useRef(false)
  const lastPos    = useRef(null)

  function getPos(e, canvas) {
    const rect = canvas.getBoundingClientRect()
    const src  = e.touches?.[0] || e
    return { x: src.clientX - rect.left, y: src.clientY - rect.top }
  }

  function start(e) {
    e.preventDefault()
    drawing.current = true
    const pos = getPos(e, canvasRef.current)
    lastPos.current = pos
    const ctx = canvasRef.current.getContext('2d')
    ctx.beginPath()
    ctx.moveTo(pos.x, pos.y)
  }

  function move(e) {
    e.preventDefault()
    if (!drawing.current) return
    const pos = getPos(e, canvasRef.current)
    const ctx = canvasRef.current.getContext('2d')
    ctx.lineWidth   = 2.5
    ctx.lineCap     = 'round'
    ctx.strokeStyle = '#111827'
    ctx.lineTo(pos.x, pos.y)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(pos.x, pos.y)
    lastPos.current = pos
  }

  function end(e) {
    e.preventDefault()
    drawing.current = false
    onSigned(canvasRef.current.toDataURL('image/png'))
  }

  function limpiar() {
    const ctx = canvasRef.current.getContext('2d')
    ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height)
    onSigned(null)
  }

  return (
    <div>
      <div style={{ fontSize: '11px', fontWeight: 'bold', color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}><Pen size={11} />Firma del cliente</span>
        {firmaDataUrl && (
          <button onClick={limpiar} style={{ fontSize: '10px', color: '#EF4444', fontWeight: '600', textDecoration: 'underline', background: 'none', border: 'none', cursor: 'pointer' }}>Borrar y firmar de nuevo</button>
        )}
      </div>
      <div style={{ position: 'relative', borderRadius: '16px', overflow: 'hidden', border: '2px dashed #E5E7EB', background: '#FAFAFA' }}>
        <canvas
          ref={canvasRef}
          width={340} height={130}
          style={{ width: '100%', display: 'block', touchAction: 'none' }}
          onMouseDown={start}  onMouseMove={move}  onMouseUp={end}
          onTouchStart={start} onTouchMove={move}  onTouchEnd={end}
        />
        {!firmaDataUrl && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
            <p style={{ color: '#D1D5DB', fontSize: '14px' }}>Firmar aquí</p>
          </div>
        )}
      </div>
      <p style={{ fontSize: '10px', color: '#9CA3AF', marginTop: '4px' }}>Dibuja la firma con el dedo o el mouse</p>
    </div>
  )
}

// ─── RECIBO TAB ────────────────────────────────────────────────────────────
// Estados de servicio donde la recogida ya quedó guardada (recogido o posterior)
const ESTADOS_RECOGIDO = ['EN_CUARTO_FRIO', 'EN_PROCESO', 'EN_PRODUCCION', 'LISTO', 'EN_ENTREGA', 'ENTREGADO']

// Deriva el estado del recibo de un servicio desde sus filas en recibos_tecnico.
// La fuente de verdad es SIEMPRE la DB — nunca el estado en memoria de la recogida.
// `conPrueba` / `cuadrado` son las DOS salidas que el jsonb del recibo no ve:
// el comprobante que subió la oficina (cuelga del SERVICIO, con `recibo_id`
// NULL) y el servicio ya cuadrado y CERRADO con este técnico. Sin ellas, el
// chip naranja "Comprobante pendiente" le seguía pidiendo algo que ya estaba
// resuelto — el mismo falso pendiente que inflaba la pestaña Comprobantes.
function estadoReciboDe(recibos, { conPrueba = false, cuadrado = false } = {}) {
  if (!recibos || recibos.length === 0) return 'PENDIENTE_RECIBO'
  const comprobantePendiente = !conPrueba && !cuadrado && recibos.some(r =>
    (Array.isArray(r.medios_pago) ? r.medios_pago : []).some(m =>
      METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0 && !m.comprobanteUrl
    )
  )
  if (comprobantePendiente) return 'PENDIENTE_COMPROBANTE'
  if (recibos.some(r => r.datos_form?.pago_pendiente)) return 'PAGO_PENDIENTE'
  return 'COMPLETO'
}

const BADGE_RECIBO = {
  PENDIENTE_RECIBO:      { bg: '#FEF3C7', color: '#92400E', label: 'Por generar recibo' },
  PENDIENTE_COMPROBANTE: { bg: '#FFEDD5', color: '#9A3412', label: 'Comprobante pendiente' },
  PAGO_PENDIENTE:        { bg: '#FEF9C3', color: '#854D0E', label: 'Pago pendiente' },
  COMPLETO:              { bg: '#D1FAE5', color: '#065F46', label: 'Recibo completo' },
}

function CardServicioRecibo({ item, onSeleccionar, disabled }) {
  const { svc, estadoRecibo } = item
  const m     = svc.mascotas
  const rec   = svc.recogidas?.[0]
  const badge = BADGE_RECIBO[estadoRecibo]
  const saldo = Math.max(0, (svc.valor_total || 0) - (svc.valor_pagado || 0))
  return (
    <button onClick={() => onSeleccionar(item)} disabled={disabled}
      className="w-full flex items-center gap-3 bg-white rounded-2xl p-4 border border-gray-100 text-left transition-all active:scale-98 shadow-sm disabled:opacity-60">
      <span style={{ fontSize: 28 }}>{petEmoji(m?.especies?.nombre)}</span>
      <div className="flex-1 min-w-0">
        <div className="font-bold text-gray-900 leading-tight">{m?.nombre || '—'}</div>
        <div className="text-[11px] text-gray-500 truncate">
          {svc.planes?.nombre ? `${svc.planes.nombre} · ` : ''}{m?.clientes?.nombre} {m?.clientes?.apellido}
        </div>
        {rec?.fecha_realizada && (
          <div className="text-[10px] text-gray-400 mt-0.5">
            🚐 Recogido: {rec.fecha_realizada}{rec.hora_realizada ? ` · ${rec.hora_realizada}` : ''}
            {rec.hora_llegada ? ` · 📍 Llegada ${String(rec.hora_llegada).slice(0, 5)}` : ''}
          </div>
        )}
        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
          <span className="text-[9px] font-bold px-2 py-0.5 rounded-full"
            style={{ background: badge.bg, color: badge.color }}>{badge.label}</span>
          {svc.valor_total > 0 && (
            <span className="text-[10px] font-semibold text-gray-500">
              {saldo > 0 ? `Por cobrar: ${fmt(saldo)}` : `Cobrado: ${fmt(svc.valor_total)}`}
            </span>
          )}
        </div>
      </div>
      <span className="text-xs font-semibold flex-shrink-0 text-[#7C3AED]">
        {estadoRecibo === 'PENDIENTE_RECIBO' ? 'Generar →' : 'Abrir →'}
      </span>
    </button>
  )
}

// Búsqueda sin tildes ni mayúsculas (ej: "muñeca" encuentra "MUNECA" y viceversa)
const normalizar = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

function coincideRecibo(item, q) {
  if (!q) return true
  const m = item.svc.mascotas
  const campos = [
    m?.nombre,
    `${m?.clientes?.nombre || ''} ${m?.clientes?.apellido || ''}`,
    item.svc.planes?.nombre,
    ...item.recibos.map(r => r.numero_recibo),
  ]
  return campos.some(c => normalizar(c).includes(q))
}

// Sección colapsable por estado de recibo: header con contador + flechita
function SeccionRecibos({ color, emoji, titulo, lista, abierta, onToggle, onSeleccionar, disabled }) {
  if (lista.length === 0) return null
  return (
    <div className="mb-2">
      <button onClick={onToggle}
        className="w-full flex items-center gap-2 px-3 py-3 rounded-2xl bg-white border shadow-sm transition-all active:scale-98"
        style={{ borderColor: abierta ? color : '#F0F0F0', borderWidth: abierta ? 1.5 : 1 }}>
        <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color }} />
        <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color }}>
          {emoji} {titulo}
        </span>
        <span className="text-[10px] font-bold min-w-[18px] h-[18px] rounded-full inline-flex items-center justify-center px-1"
          style={{ background: color, color: '#fff' }}>
          {lista.length}
        </span>
        <ChevronDown size={16} className="ml-auto flex-shrink-0 transition-transform"
          style={{ color: '#9CA3AF', transform: abierta ? 'rotate(180deg)' : 'rotate(0deg)' }} />
      </button>
      {abierta && (
        <div className="space-y-2 mt-2">
          {lista.map(i => (
            <CardServicioRecibo key={i.svc.id} item={i} onSeleccionar={onSeleccionar} disabled={disabled} />
          ))}
        </div>
      )}
    </div>
  )
}

// Cuántos días atrás arranca la lista de recibos. Antes cargaba TODO desde el
// corte (9-jun): a los tres meses eran cientos de servicios, cada uno con sus
// joins, y encima tres consultas en lotes por recibos, cuadres y comprobantes.
// El técnico trabaja sobre lo de las últimas semanas; lo viejo se pide aparte
// con "Buscar en el historial", que va a la DB por el término exacto.
const DIAS_RECIBOS_RECIENTES = 45

// Piso por defecto de la lista: hace DIAS_RECIBOS_RECIENTES días, nunca antes
// del corte. Si el técnico pone su propio `desde`, manda el suyo.
function pisoRecibos(desde) {
  if (desde) return desde > FECHA_CORTE ? desde : FECHA_CORTE
  // `fecha_ingreso` es DATE: se resta en hora LOCAL. Con `toISOString()` sobre
  // un `new Date()` la cuenta se hace en UTC y después de las 7 p.m. en Bogotá
  // el piso se corre un día — justo el error de siempre con las columnas DATE.
  const d = parseDate(hoyLocalISO())
  d.setDate(d.getDate() - DIAS_RECIBOS_RECIENTES)
  const piso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return piso > FECHA_CORTE ? piso : FECHA_CORTE
}

// Toma servicios crudos y les cuelga lo que decide en qué sección caen:
// sus recibos, si ya se cuadraron y si hay prueba subida por otra vía.
// Vive fuera del componente porque lo usan los DOS caminos —la lista normal y
// la búsqueda en el historial— y tienen que clasificar con la misma regla: si
// divergen, el mismo servicio sale archivado en una y pendiente en la otra.
async function hidratarRecibos(svcs, tecnicoId) {
  const ids = (svcs || []).map(s => s.id)
  const porSvc = {}
  const cuadrados = new Set()
  const conPrueba = new Set()
  if (ids.length) {
    // Query separado + merge client-side (el join inverso falla en silencio).
    // EN LOTES: con cientos de ids la URL de .in() pasa de ~4 KB y el upstream
    // la corta sin lanzar (502) → sin recibos, TODO caería en "por generar".
    const recs = await dbIn(
      'recibos_tecnico',
      'id, servicio_id, tipo, numero_recibo, valor_cobrado, medios_pago, datos_form, created_at',
      'servicio_id', ids,
      q => q.order('created_at', { ascending: true }),
    )
    recs.forEach(r => {
      ;(porSvc[r.servicio_id] = porSvc[r.servicio_id] || []).push(r)
    })
    // Servicios ya cuadrados y CERRADOS: la plata de ese servicio ya se
    // entregó y el cuadre no se puede volver a tocar. Es la ÚNICA señal
    // honesta de "esto ya no es asunto del técnico" — misma regla que el
    // candado de la bitácora. En lotes por el 414 de .in() con cientos de
    // ids; si falla, no se archiva nada (se ve de más, nunca de menos).
    try {
      const lockRows = await dbIn(
        'cuadre_items',
        'servicio_id, cuadre:cuadre_id(estado, tecnico_id)',
        'servicio_id', ids,
      )
      lockRows
        .filter(r => r.cuadre?.estado === 'CERRADO' && r.cuadre?.tecnico_id === tecnicoId)
        .forEach(r => cuadrados.add(r.servicio_id))
    } catch (_) { /* sin candado: el servicio sigue visible */ }
    // Comprobantes que el recibo del técnico NO ve: los que sube la oficina
    // cuelgan del SERVICIO con `recibo_id` NULL. Hay prueba "por otra vía"
    // cuando el servicio tiene más comprobantes activos que los atados a
    // sus propios recibos — mismo criterio que la pestaña Comprobantes,
    // para que las dos pantallas no se contradigan.
    try {
      const porRecibo = {}, porServicio = {}
      for (const c of await dbIn('recibo_comprobantes', 'recibo_id, servicio_id', 'servicio_id', ids,
        q => q.is('eliminado_en', null).neq('estado', 'RECHAZADO'))) {
        if (c.servicio_id) porServicio[c.servicio_id] = (porServicio[c.servicio_id] || 0) + 1
        if (c.recibo_id)   porRecibo[c.recibo_id]     = (porRecibo[c.recibo_id]     || 0) + 1
      }
      for (const sid of ids) {
        const propios = (porSvc[sid] || []).reduce((n, r) => n + (porRecibo[r.id] || 0), 0)
        if ((porServicio[sid] || 0) > propios) conPrueba.add(sid)
      }
    } catch (_) { /* sin esto el chip se ve de más, nunca de menos */ }
  }
  return (svcs || []).map(svc => {
    const estadoRecibo = estadoReciboDe(porSvc[svc.id], {
      conPrueba: conPrueba.has(svc.id),
      cuadrado:  cuadrados.has(svc.id),
    })
    const saldo = Math.max(0, (svc.valor_total || 0) - (svc.valor_pagado || 0))
    return {
      svc,
      recibos: porSvc[svc.id] || [],
      estadoRecibo,
      // Archivado ≠ "recibo completo". Un recibo COMPLETO puede tener saldo
      // vivo (el valor subió después de cobrar: adicional vendido aparte,
      // recálculo por peso) o estar sin cuadrar. Se archiva solo cuando las
      // tres cosas se cumplen: recibo hecho, nada por cobrar y cuadre cerrado.
      archivado: estadoRecibo === 'COMPLETO' && saldo <= 0 && cuadrados.has(svc.id),
    }
  })
}

function ReciboTab({ tecnico, onCount, onIngresoAdicional = null }) {
  // El módulo Recibos es independiente del flujo de recogida: consulta la DB
  // directamente (servicios ya recogidos del técnico + sus recibos guardados)
  const [items, setItems]             = useState([])
  const [cargando, setCargando]       = useState(true)
  const [listErr, setListErr]         = useState('')
  const [busqueda, setBusqueda]       = useState('')
  const [abiertas, setAbiertas]       = useState({}) // secciones desplegadas, por estado
  const [servicioSel, setServicioSel] = useState(null)
  const [svcData,     setSvcData]     = useState(null)
  const [reciboExistente, setReciboExistente] = useState(null)
  const [loading,     setLoading]     = useState(false)
  const [desde,       setDesde]       = useState('')   // filtro de rango (vacío = últimos 45 días)
  const [hasta,       setHasta]       = useState('')
  // Resultados traídos del historial viejo: viven aparte de `items` para que
  // recargar la lista no los arrastre y para poder decir cuántos se trajeron.
  const [hallazgos,       setHallazgos]       = useState([])
  const [buscandoDb,      setBuscandoDb]      = useState(false)
  const [buscadoTermino,  setBuscadoTermino]  = useState('')
  const restauradoRef                 = useRef(false)

  const cargarLista = useCallback(async () => {
    if (!tecnico?.id) return
    setCargando(true); setListErr('')
    try {
      // Arranca en los últimos DIAS_RECIBOS_RECIENTES días, no en el corte: eso
      // es lo que el técnico tiene entre manos. Lo anterior sigue existiendo y
      // se alcanza por dos puertas explícitas —el filtro de fechas ("Todo"
      // vuelve al corte) y "Buscar en el historial"—, así que nada se pierde:
      // solo deja de cargarse sin que nadie lo haya pedido.
      const piso = pisoRecibos(desde)
      let q = db.from('servicios')
        .select(`
          id, estado, estado_pago, valor_total, valor_pagado, fecha_ingreso,
          mascotas:mascota_id ( nombre, especies(nombre), clientes:cliente_id(nombre, apellido) ),
          planes:plan_id ( nombre ),
          recogidas ( fecha_realizada, hora_realizada, hora_llegada )
        `)
        .eq('tecnico_id', tecnico.id)
        .in('estado', ESTADOS_RECOGIDO)
        .gte('fecha_ingreso', piso)
      if (hasta) q = q.lte('fecha_ingreso', hasta)
      const { data: svcs, error } = await q
        .order('fecha_ingreso', { ascending: false })
        .limit(500)
      if (error) throw error
      const lista = await hidratarRecibos(svcs, tecnico.id)
      setItems(lista)
      // Refrescar el badge del menú con lo que la pestaña acaba de ver — pero
      // SOLO sin filtro de fechas puesto. Con un rango propio el técnico está
      // consultando, no trabajando: dejar que ese rango reescriba el contador
      // haría que el badge saltara según lo último que alguien miró.
      if (onCount && !desde && !hasta) {
        onCount(lista.filter(i => i.estadoRecibo === 'PENDIENTE_RECIBO').length)
      }
    } catch (e) {
      setListErr(e.message || 'Error al cargar la lista de recibos')
    } finally { setCargando(false) }
  }, [tecnico?.id, desde, hasta, onCount])

  useEffect(() => { cargarLista() }, [cargarLista])

  // ── Buscar en el historial (fuera de la ventana cargada) ──────────────────
  // El buscador de arriba filtra lo que ya está en pantalla. Este botón va a la
  // DB por el término, sin piso de fecha, y trae SOLO lo que coincide. Es la
  // puerta a lo viejo: se paga una consulta cuando alguien la pide, en vez de
  // arrastrar meses de servicios en cada apertura de la pestaña.
  //
  // ⚠️ `ilike` compara con tildes; el filtro en memoria las ignora. Por eso se
  // busca por el término tal cual Y sin tildes: "MUÑECA" y "muneca" encuentran.
  async function buscarHistorial() {
    const termino = busqueda.trim()
    if (termino.length < 3 || !tecnico?.id) return
    setBuscandoDb(true); setListErr('')
    try {
      const variantes = [...new Set([termino, termino.normalize('NFD').replace(/[\u0300-\u036f]/g, '')])]
      const ids = new Set()

      // 1. Por número de recibo — cómo pregunta coordinación ("el recibo 0456").
      for (const t of variantes) {
        const { data } = await db.from('recibos_tecnico')
          .select('servicio_id')
          .eq('tecnico_id', tecnico.id)
          .ilike('numero_recibo', `%${t}%`)
          // Sin `.order()` el tope de 40 recorta filas al azar: si un término
          // ancho pega en más, que ganen los recibos más recientes.
          .order('created_at', { ascending: false })
          .limit(40)
        for (const r of (data || [])) if (r.servicio_id) ids.add(r.servicio_id)
      }

      // 2. Por nombre de mascota — cómo pregunta la familia. `!inner` es
      //    obligatorio: sin él PostgREST ignora el filtro sobre el embebido y
      //    devuelve TODOS los servicios del técnico como si todos coincidieran.
      for (const t of variantes) {
        const { data } = await db.from('servicios')
          .select('id, mascotas!inner(nombre)')
          .eq('tecnico_id', tecnico.id)
          .in('estado', ESTADOS_RECOGIDO)
          .gte('fecha_ingreso', FECHA_CORTE)
          .ilike('mascotas.nombre', `%${t}%`)
          .order('fecha_ingreso', { ascending: false })
          .limit(40)
        for (const s of (data || [])) ids.add(s.id)
      }

      // Lo que ya está en pantalla no se repite abajo.
      const yaVisibles = new Set(items.map(i => i.svc.id))
      const nuevos = [...ids].filter(id => !yaVisibles.has(id))
      if (nuevos.length === 0) { setHallazgos([]); setBuscadoTermino(termino); return }

      const svcs = await dbIn(
        'servicios',
        `id, estado, estado_pago, valor_total, valor_pagado, fecha_ingreso,
         mascotas:mascota_id ( nombre, especies(nombre), clientes:cliente_id(nombre, apellido) ),
         planes:plan_id ( nombre ),
         recogidas ( fecha_realizada, hora_realizada, hora_llegada )`,
        'id', nuevos,
        // Mismo universo que la lista. Sin esto, el camino por número de recibo
        // podía traer un servicio CANCELADO o anterior al corte, que la pantalla
        // nunca muestra: el técnico vería una tarjeta que no existe en su flujo.
        q => q.in('estado', ESTADOS_RECOGIDO).gte('fecha_ingreso', FECHA_CORTE),
      )
      const ordenados = svcs.sort((a, b) => String(b.fecha_ingreso || '').localeCompare(String(a.fecha_ingreso || '')))
      setHallazgos(await hidratarRecibos(ordenados, tecnico.id))
      setBuscadoTermino(termino)
    } catch (e) {
      setListErr('No se pudo buscar en el historial: ' + (e.message || 'error de conexión'))
    } finally { setBuscandoDb(false) }
  }

  async function seleccionar(item) {
    const svc = item.svc
    try { localStorage.setItem('tecnico_recibo_sel', svc.id) } catch (_) {}
    setServicioSel(svc)
    setLoading(true)
    try {
      const { data, error } = await db.from('servicios')
        .select(`
          id, plan_id, valor_pagado, estado_pago, tipo_acompanamiento, eutanasia_id,
          ${COLS_CONSISTENCIA_COMISION},
          mascotas:mascota_id (
            nombre, peso_kg, especie_id, sexo,
            especies(nombre),
            clientes:cliente_id(nombre,apellido,email,telefono,telefono2,whatsapp,direccion,ciudad)
          ),
          planes:plan_id(nombre,codigo,tipo_proceso),
          aliados:aliado_origen_id(nombre,vip,modalidad_comision,whatsapp,telefono,contacto_nombre)
        `)
        .eq('id', svc.id)
        .single()
      if (error) throw new Error(error.message || 'Error al cargar servicio')
      const { data: cf } = await db.from('cuarto_frio')
        .select('peso_kg').eq('servicio_id', svc.id).maybeSingle()
      // Adicionales vendidos aparte del plan. El técnico marca en el recibo
      // cuáles cobra: en una clínica, la vet paga el plan y los adicionales los
      // paga el propietario (pedido de David, 2026-09-07). Solo ADICIONAL: los
      // de origen PLAN ya van dentro del precio del plan y no se cobran sueltos.
      const { data: adics } = await db.from('servicio_recordatorios')
        .select('id, precio_cobrado, cantidad, recordatorios(nombre)')
        .eq('servicio_id', svc.id)
        .eq('origen', 'ADICIONAL')
        .gt('precio_cobrado', 0)
      // Eutanasia compasiva de este servicio (migración 159). El técnico tiene
      // que decir en el recibo si la cobra él o si ya la cobró el doctor; sin
      // esto el precio del servicio la incluye y se termina cobrando dos veces.
      let eutanasia = null
      if (data?.eutanasia_id) {
        const { data: eut } = await db.from('eutanasias')
          .select('id, valor, estado_pago, cobrada_por, veterinario_id, veterinarios(nombre)')
          .eq('id', data.eutanasia_id).maybeSingle()
        eutanasia = eut || null
      }
      // Reabrir el recibo con comprobante pendiente si lo hay; si no, el último guardado
      const conPendiente = item.recibos.filter(r =>
        (Array.isArray(r.medios_pago) ? r.medios_pago : []).some(m =>
          METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0 && !m.comprobanteUrl))
      setReciboExistente(conPendiente[conPendiente.length - 1] || item.recibos[item.recibos.length - 1] || null)
      setSvcData({ ...data, peso_confirmado: cf?.peso_kg || null, adicionales: adics || [], eutanasia })
    } catch (e) {
      setServicioSel(null); setSvcData(null)
      setListErr('No se pudo cargar el servicio: ' + (e.message || 'error de conexión'))
    } finally { setLoading(false) }
  }

  function volver() {
    try { localStorage.removeItem('tecnico_recibo_sel') } catch (_) {}
    setServicioSel(null); setSvcData(null); setReciboExistente(null)
    cargarLista()
    // El recibo pudo cambiar mientras estaba abierto (se generó el de la
    // veterinaria, se subió el comprobante). Si venía del historial, esa
    // tarjeta vive fuera de `items` y `cargarLista` no la toca: se repite la
    // consulta para que no quede mostrando el estado viejo.
    if (buscadoTermino) buscarHistorial()
  }

  // Si la PWA se reinició con un recibo abierto, volver a abrirlo solo:
  // junto con el draft (datos) y el stash (comprobante), el técnico retoma
  // exactamente donde iba sin navegar de nuevo.
  useEffect(() => {
    if (restauradoRef.current || servicioSel || cargando) return
    try {
      // Si quedó una bitácora sin responder, esa manda: es la puerta que el
      // técnico no puede saltarse cerrando la app.
      const pendiente = leerBitacoraPendiente()
      const id = pendiente || localStorage.getItem('tecnico_recibo_sel')
      if (!id) { restauradoRef.current = true; return }
      const item = [...items, ...hallazgos].find(i => i.svc.id === id)
      if (item) { restauradoRef.current = true; seleccionar(item); return }
      // No está en la ventana cargada. Si la lista ni siquiera cargó (sin señal
      // en la calle) no se concluye nada: se reintenta cuando cargue de verdad.
      // Borrar la marca acá dejaría la bitácora sin responder y sin quien la
      // pida; dejarla apuntando al vacío trabaría la barra de pestañas.
      if (listErr) return
      restauradoRef.current = true
      localStorage.removeItem('tecnico_recibo_sel')
      if (pendiente) limpiarBitacoraPendiente()
    } catch (_) { restauradoRef.current = true }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, cargando, listErr])

  if (!servicioSel || !svcData) {
    const q         = normalizar(busqueda.trim())
    const filtrados = items.filter(i => coincideRecibo(i, q))
    const termino   = busqueda.trim()
    // Los hallazgos son de un término concreto: si el técnico ya escribió otra
    // cosa, dejan de mostrarse solos en vez de quedar mintiendo debajo.
    const yaEnLista = new Set(items.map(i => i.svc.id))
    const delHistorial = buscadoTermino === termino
      ? hallazgos.filter(i => !yaEnLista.has(i.svc.id))
      : []
    // El botón aparece cuando hay término y la ventana cargada no alcanza:
    // buscar en la DB por algo que ya está en pantalla no aporta nada.
    const ofrecerHistorial = termino.length >= 3 && buscadoTermino !== termino
    const GRUPOS = [
      { key: 'PENDIENTE_COMPROBANTE', color: '#EA580C', emoji: '⏳', titulo: 'Comprobante pendiente' },
      { key: 'PENDIENTE_RECIBO',      color: '#D97706', emoji: '📄', titulo: 'Por generar recibo' },
      { key: 'PAGO_PENDIENTE',        color: '#854D0E', emoji: '💤', titulo: 'Pago pendiente' },
      { key: 'COMPLETO',              color: '#16A34A', emoji: '✅', titulo: 'Recibo completo' },
      // Cerrados: recibo hecho, sin saldo y cuadre CERRADO. Dentro de la ventana
      // siguen cargados —la búsqueda es en memoria y tiene que encontrarlos—
      // pero salen del camino: van de últimos y la sección arranca colapsada.
      { key: 'ARCHIVADO',             color: '#6B7280', emoji: '🗃️', titulo: 'Archivados · ya cuadrados' },
    ]
    const hayPendientes = items.some(i =>
      ['PENDIENTE_RECIBO', 'PENDIENTE_COMPROBANTE'].includes(i.estadoRecibo))
    return (
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">
              📄 Recibos de tus servicios recogidos
            </div>
            {/* Decir SIEMPRE qué ventana se está viendo: una lista recortada que
                no avisa se lee como "no existe" y manda a buscar por otro lado. */}
            <div className="text-[10px] text-gray-400 mt-0.5">
              {(desde || hasta)
                ? `Rango: ${desde || 'el corte'} → ${hasta || 'hoy'}`
                : `Últimos ${DIAS_RECIBOS_RECIENTES} días · lo anterior, buscándolo`}
            </div>
          </div>
          <button onClick={cargarLista} disabled={cargando}
            className="text-[11px] font-bold px-2.5 py-1 rounded-lg disabled:opacity-50"
            style={{ background: '#F3E8FF', color: '#7C3AED' }}>
            {cargando ? 'Cargando…' : '↻ Actualizar'}
          </button>
        </div>

        {/* Plata que NO es de un servicio suyo de hoy (saldo viejo, cartera de una
            vet, abono): no va en un recibo — inflaría ese servicio. Va aparte,
            a Mis pagos › Ingresos (migr. 244). */}
        {onIngresoAdicional && (
          <button onClick={onIngresoAdicional}
            className="w-full mb-3 flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left active:scale-[0.99] transition-transform"
            style={{ background: '#F0FDFA', border: '1px solid #99F6E4' }}>
            <Plus size={16} className="flex-shrink-0" style={{ color: '#0F766E' }} />
            <span className="flex-1 text-[12px] font-bold" style={{ color: '#115E59' }}>
              Registrar ingreso adicional
              <span className="block text-[11px] font-normal" style={{ color: '#0F766E' }}>
                ¿Te pagaron un saldo viejo o una cartera? Regístralo aparte, no en este recibo.
              </span>
            </span>
            <span className="text-[16px]" style={{ color: '#0F766E' }}>›</span>
          </button>
        )}

        {/* Buscador inteligente: mascota, cliente, plan o No. de recibo (sin tildes) */}
        <div className="relative mb-3">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-[13px]">🔍</span>
          <input
            type="text" value={busqueda} onChange={e => setBusqueda(e.target.value)}
            placeholder="Mascota, cliente, plan o No. de recibo…"
            className="w-full pl-8 pr-8 py-2 rounded-xl border text-[12px] outline-none"
            style={{ borderColor: busqueda ? '#7C3AED' : '#E5E7EB', background: '#fff' }}
          />
          {busqueda && (
            <button onClick={() => setBusqueda('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 px-1.5 text-gray-400 hover:text-gray-600 text-[13px]">✕</button>
          )}
        </div>

        <FiltroFechas desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} className="mb-3" />

        {/* Puerta a lo viejo. Va pegada al buscador porque es su continuación:
            "no lo encuentro arriba" → una consulta a la DB por ese término. */}
        {(ofrecerHistorial || buscandoDb) && (
          <button onClick={buscarHistorial} disabled={buscandoDb}
            className="w-full mb-3 py-2.5 rounded-xl text-[12px] font-bold flex items-center justify-center gap-2 disabled:opacity-60"
            style={{ background: '#F3E8FF', color: '#7C3AED' }}>
            {buscandoDb ? 'Buscando en el historial…' : `🔎 Buscar "${termino}" en todo el historial`}
          </button>
        )}

        {listErr && (
          <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3"
            style={{ background: '#FEE2E2', color: '#991B1B' }}>
            <AlertCircle size={13} /> {listErr}
          </div>
        )}

        {cargando && items.length === 0 ? (
          <div className="flex justify-center py-10"><div className="spinner" /></div>
        ) : (items.length === 0 && delHistorial.length === 0) ? (
          <EmptyState icon="📄"
            texto={(desde || hasta) ? 'Sin servicios en ese rango' : `Sin servicios en los últimos ${DIAS_RECIBOS_RECIENTES} días`}
            sub={(desde || hasta)
              ? 'Ajusta o quita el filtro de fechas (por ejemplo "Todo") para ver junio y meses anteriores.'
              : 'Cuando completes una recogida, el servicio aparecerá aquí. Para un recibo más viejo, escribe el nombre o el número y búscalo en el historial.'} />
        ) : (
          <>
            {!hayPendientes && !q && (
              <div className="flex items-center gap-2 px-4 py-3 rounded-2xl mb-3"
                style={{ background: '#D1FAE5', border: '1.5px solid #86EFAC' }}>
                <CheckCircle size={15} style={{ color: '#16A34A' }} />
                <span className="text-[12px] font-bold text-green-800">Al día — sin recibos pendientes</span>
              </div>
            )}
            {q && filtrados.length === 0 && delHistorial.length === 0 && (
              <div className="text-center py-8 text-gray-400 text-sm">
                Sin resultados para "{termino}"
                {ofrecerHistorial && <span className="block text-[11px] mt-1">Puede estar más atrás: búscalo en el historial 👆</span>}
                {buscadoTermino === termino && !buscandoDb && (
                  <span className="block text-[11px] mt-1">Tampoco está en el historial.</span>
                )}
              </div>
            )}
            {/* Secciones colapsables por estado; con búsqueda activa se despliegan solas */}
            {GRUPOS.map(g => (
              <SeccionRecibos key={g.key} color={g.color} emoji={g.emoji} titulo={g.titulo}
                lista={filtrados.filter(i => g.key === 'ARCHIVADO' ? i.archivado : (i.estadoRecibo === g.key && !i.archivado))}
                abierta={q ? true : !!abiertas[g.key]}
                onToggle={() => setAbiertas(prev => ({ ...prev, [g.key]: !prev[g.key] }))}
                onSeleccionar={seleccionar}
                disabled={loading}
              />
            ))}

            {/* Traído de la DB, fuera de la ventana cargada. Se muestra aparte
                —y no mezclado en las secciones de arriba— para que quede claro
                que es historia consultada, no trabajo pendiente de hoy. */}
            {delHistorial.length > 0 && (
              <div className="mt-4">
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl mb-2"
                  style={{ background: '#F5F3FF', border: '1px solid #DDD6FE' }}>
                  <span className="text-[12px] font-bold" style={{ color: '#5B21B6' }}>
                    🗂️ Del historial ({delHistorial.length})
                  </span>
                  <span className="text-[10px] flex-1" style={{ color: '#7C3AED' }}>fuera de los últimos {DIAS_RECIBOS_RECIENTES} días</span>
                </div>
                {delHistorial.map(item => (
                  <div key={item.svc.id} className="mb-2">
                    <CardServicioRecibo item={item} onSeleccionar={seleccionar} disabled={loading} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    )
  }

  return (
    <ReciboErrorBoundary>
      <ReciboForm
        svcData={svcData}
        servicioSel={servicioSel}
        tecnico={tecnico}
        reciboExistente={reciboExistente}
        onVolver={volver}
        onGuardado={() => {}}
      />
    </ReciboErrorBoundary>
  )
}

// ─── MEDIOS DE PAGO DISPONIBLES ────────────────────────────────────────────
const METODOS_PAGO = ['EFECTIVO', 'TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA', 'OTRO']
// Métodos que requieren comprobante/referencia
const METODOS_CON_COMPROBANTE = ['TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'TARJETA']

// Qué servicios dejaron de pedirle comprobante al técnico por lo que dice SU cuadre.
// - `cerrados`: ya entraron en un cuadre CERRADO con él (la plata ya se cuadró).
// - `sinDigital`: coordinación corrigió el medio en el cuadre (aunque siga en
//   BORRADOR) y no dejó ningún pago digital: era efectivo, o no se recibió nada
//   porque la veterinaria aún debe. 🩸 24-nov: el recibo seguía diciendo
//   NEQUI/TRANSFERENCIA y le trancaba el cuadre a Jorge Castillo (Bruno y Lucas),
//   aunque Iván ya lo había corregido en el cuadre el 22-oct.
// Fuente común de `contarComprobantesPorSubir` y ComprobanteTab: si divergen, el
// número del aviso manda a una pestaña que dice otra cosa.
const SEL_ITEMS_CUADRE_COMPRO = 'servicio_id, medios_pago, medios_editado_en, cuadre:cuadre_id(estado, tecnico_id)'
function resueltosPorCuadre(items, tecnicoId) {
  const cerrados = new Set(), sinDigital = new Set()
  for (const ci of items || []) {
    if (ci.cuadre?.tecnico_id !== tecnicoId) continue
    if (ci.cuadre?.estado === 'CERRADO') cerrados.add(ci.servicio_id)
    const medios = Array.isArray(ci.medios_pago) ? ci.medios_pago : []
    if (ci.medios_editado_en && !medios.some(m =>
      METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0)) sinDigital.add(ci.servicio_id)
  }
  return { cerrados, sinDigital }
}

// ── Motivos de «Pago pendiente» (18-nov-2026) ───────────────────────────────
// Antes era un interruptor sin explicación: 1 de cada 5 recibos se cerraba así
// y coordinación tenía que averiguar por qué. Se guarda en
// `recibos_tecnico.datos_form.pago_pendiente_motivo` (+ `_detalle`).
const MOTIVOS_PAGO_PENDIENTE = [
  { key: 'VET_PAGA_DESPUES',   label: 'La veterinaria paga después' },
  { key: 'CLIENTE_TRANSFIERE', label: 'El cliente transfiere más tarde' },
  { key: 'SIN_COMPROBANTE',    label: 'Ya pagaron, no pude subir el comprobante' },
  { key: 'NADIE_PAGA',         label: 'No había quién pagara' },
  { key: 'OTRO',               label: 'Otro motivo' },
]
// Con estos dos motivos el comprobante lo debe conseguir el TÉCNICO: cuentan
// como tarea suya (badge, pestaña Comprobantes y candado del cuadre). Los demás
// son cuentas por cobrar de coordinación — puede que nunca se paguen.
const MOTIVOS_PP_TAREA_TECNICO = ['CLIENTE_TRANSFIERE', 'SIN_COMPROBANTE']
const etiquetaMotivoPP = k => MOTIVOS_PAGO_PENDIENTE.find(m => m.key === k)?.label || ''

// Cuántos comprobantes le toca subir a este técnico. Fuente ÚNICA del badge,
// del aviso al abrir la app y del candado de «Mis cuadres»; mismo criterio que
// la pestaña Comprobantes (estado PENDIENTE), o el número manda a una pantalla
// que ya está al día. Deja de ser tarea suya cuando: la oficina ya subió prueba
// colgada del SERVICIO (`recibo_id` NULL), el servicio ya se cuadró y CERRÓ con
// él o —en un pago pendiente— el servicio ya quedó pagado.
async function contarComprobantesPorSubir(tecnicoId) {
  if (!tecnicoId) return 0
  const { data: recs, error } = await db.from('recibos_tecnico')
    .select('id, servicio_id, medios_pago, pp:datos_form->>pago_pendiente, pp_motivo:datos_form->>pago_pendiente_motivo, servicios!inner(fecha_ingreso, estado, estado_pago, valor_total, valor_pagado)')
    .eq('tecnico_id', tecnicoId)
    .gte('servicios.fecha_ingreso', FECHA_CORTE)
    .order('created_at', { ascending: false }).limit(300)
  if (error) throw error
  const digitales = r => (Array.isArray(r.medios_pago) ? r.medios_pago : [])
    .filter(m => METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0)
  const faltaDigital = r => digitales(r).some(m => !m.comprobanteUrl)
  // `->>` devuelve TEXTO ('true'), mismo patrón ya probado en Kanban.jsx
  const esTareaPP    = r => r.pp === 'true' && digitales(r).length === 0
    && MOTIVOS_PP_TAREA_TECNICO.includes(r.pp_motivo)
  const candidatos = (recs || []).filter(r =>
    r.servicios?.estado !== 'CANCELADO' && (faltaDigital(r) || esTareaPP(r)))
  const idsSvc = [...new Set(candidatos.map(r => r.servicio_id).filter(Boolean))]
  if (!idsSvc.length) return candidatos.length
  const porSvc = {}, porRec = {}
  const [comps, items] = await Promise.all([
    dbIn('recibo_comprobantes', 'recibo_id, servicio_id', 'servicio_id', idsSvc,
      q => q.is('eliminado_en', null).neq('estado', 'RECHAZADO')),
    dbIn('cuadre_items', SEL_ITEMS_CUADRE_COMPRO, 'servicio_id', idsSvc),
  ])
  for (const c of comps) {
    if (c.servicio_id) porSvc[c.servicio_id] = (porSvc[c.servicio_id] || 0) + 1
    if (c.recibo_id)   porRec[c.recibo_id]   = (porRec[c.recibo_id]   || 0) + 1
  }
  const { cerrados: cuadrados, sinDigital } = resueltosPorCuadre(items, tecnicoId)
  return candidatos.filter(r => {
    if (cuadrados.has(r.servicio_id)) return false
    if (faltaDigital(r) && sinDigital.has(r.servicio_id)) return false
    // 🩸 24-nov: el comprobante subido DESPUÉS y colgado del recibo (desde la ficha
    // o por coordinación) no llena `comprobanteUrl` del jsonb → seguía "por subir" y
    // trancaba el cuadre (LUCKY y Jack de Jorge Castillo). Una fila propia por cada
    // medio digital basta. Mismo criterio que `pruebaPropia` en ComprobanteTab.
    if (faltaDigital(r)) {
      if ((porRec[r.id] || 0) >= digitales(r).length) return false
      return (porSvc[r.servicio_id] || 0) <= (porRec[r.id] || 0)
    }
    const s = r.servicios || {}
    const pagado = s.estado_pago === 'COMPLETO'
      || (Number(s.valor_total) > 0 && Number(s.valor_pagado || 0) >= Number(s.valor_total))
    return !pagado && !(porSvc[r.servicio_id] > 0)
  }).length
}

// ─── COMPROBANTES (pestaña independiente) ───────────────────────────────────
// Por qué existe separado del recibo: en celulares con poca RAM, abrir el
// selector de archivos desde la pantalla PESADA del recibo (preview + firma +
// datos) hacía que Android matara la PWA al volver del selector. La foto de
// evidencia de la mascota NUNCA falla porque es un cargador simple en pantalla
// liviana que NO cambia de pantalla al elegir el archivo. Acá replicamos ESE
// patrón: lista liviana + cargador inline (sin desmontar/montar pantallas
// pesadas, sin <img> de la imagen completa). El ReciboForm pesado ni se monta.

// Comprobantes: bajo este peso se suben tal cual (un pantallazo liviano no gana
// nada); por encima se reducen a COMPROBANTE_MAX_PX de ancho, que deja legibles
// los números de una transferencia o de un voucher fotografiado.
const COMPROBANTE_SIN_COMPRIMIR_BYTES = 700 * 1024
const COMPROBANTE_MAX_PX = 1600

// Cargador inline de un comprobante — copia las mecánicas probadas de FotoEvidencia
// (stash antes de subir, compresión segura, reintentos, sin <img>, reset de inputs).
function ComprobanteUploader({ servicioId, onSubido, actualUrl = '', reemplazo = false, stashId = '', onSubiendo = null }) {
  const [uploading, setUploading] = useState(false)
  const [pasoSubida, setPasoSubida] = useState('Subiendo comprobante…')
  const subidaEnCurso             = useRef(false)
  const [err, setErr]             = useState('')
  const [okUrl, setOkUrl]         = useState('')
  const [cambiando, setCambiando] = useState(!actualUrl)
  const galeriaRef                = useRef()
  const cameraRef                 = useRef()
  const stashKey                  = `comprobante_${servicioId}_${stashId || 'nuevo'}`

  // Recovery: si la app se reinició a mitad de subida, reanudar al montar
  useEffect(() => {
    ;(async () => {
      const p = await stashGetByPrefix(stashKey)
      if (p.length > 0 && p[0].blob) {
        setCambiando(true)
        subir(p[0].blob, { recuperado: true })
      }
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function limpiar() {
    if (galeriaRef.current) galeriaRef.current.value = ''
    if (cameraRef.current)  cameraRef.current.value  = ''
  }

  async function subir(file, { recuperado = false } = {}) {
    if (subidaEnCurso.current) return   // la reanudación y un toque no suben dos veces
    const val = validarArchivo(file, { permitirPdf: true })
    if (val.error) { setErr(val.error); limpiar(); return }
    subidaEnCurso.current = true
    setUploading(true); setErr('')
    setPasoSubida('Preparando comprobante…')
    onSubiendo?.(true)   // el recibo lo usa para no guardar a mitad de la subida
    try {
      // Respaldar ANTES de tocar la imagen (sobrevive a un reinicio del teléfono)
      if (!recuperado) await stashPut(stashKey, file)
      // 🩸 9-dic-2026: el original pesaba 2-4,6 MB (las fotos de recogida, 0,2 MB)
      // y con la señal de la calle no alcanzaba a subir en 55 s: «se queda
      // cargando y se cumplió la espera». Se comprime como la recogida y el
      // cuarto frío (createImageBitmap con resizeWidth: nunca a resolución
      // completa). Si algo falla, compressImage devuelve el original.
      // La REANUDACIÓN nunca recomprime: si Android mató la app al procesar la
      // imagen, volver a procesarla la mataría otra vez (bucle de reinicios).
      let cuerpo = file
      if (!recuperado && !val.esPdf && file.size > COMPROBANTE_SIN_COMPRIMIR_BYTES) {
        cuerpo = await compressImage(file, COMPROBANTE_MAX_PX, 0.85)
        // Si quedó más liviano, ESE es el respaldo: si la señal falla, la
        // reanudación sube lo liviano sin volver a procesar la imagen.
        if (cuerpo !== file && cuerpo.size < file.size) await stashPut(stashKey, cuerpo)
        else cuerpo = file
      }
      const formato = cuerpo === file ? val : { ...val, mime: cuerpo.type || 'image/jpeg', ext: 'jpg' }
      // Con reintentos (cada uno con ruta nueva) como la foto de la recogida:
      // un corte de señal ya no obliga al técnico a empezar de cero.
      const data = await conReintentos(async intento => {
        setPasoSubida(intento ? `Reintentando subida (${intento + 1} de 3)…` : 'Subiendo comprobante…')
        const path = `comprobantes/${servicioId}/${Date.now()}.${formato.ext}`
        const { data: subido, error: upErr } = await conTimeout(
          db.storage.from('evidencias').upload(path, cuerpo, { upsert: false, contentType: formato.mime }),
          'La subida tardó demasiado — revisa la señal'
        )
        if (upErr) throw upErr
        return subido
      })
      const { data: { publicUrl } } = db.storage.from('evidencias').getPublicUrl(data.path)
      setPasoSubida('Guardando comprobante…')
      await onSubido(publicUrl, data.path, { ...formato, size: cuerpo.size || null })   // persistencia (recibo_comprobantes + jsonb)
      await stashDelete(stashKey)
      setOkUrl(publicUrl)
      setCambiando(false)
    } catch (e) {
      setErr(String(e.message || e).slice(0, 120))
    } finally {
      subidaEnCurso.current = false
      setUploading(false)
      onSubiendo?.(false)
      limpiar()
    }
  }

  function handleFile(e) {
    limpiarPickerAbierto()
    const f = e.target.files?.[0]
    if (f) subir(f)
  }

  // Inputs file SIEMPRE montados (livianos). No se renderiza <img> del comprobante.
  return (
    <div className="mt-2">
      <input type="file" accept="image/*,application/pdf" ref={galeriaRef} onChange={handleFile} className="hidden" />
      <input type="file" accept="image/*" capture="environment" ref={cameraRef} onChange={handleFile} className="hidden" />

      {okUrl ? (
        <a href={okUrl} target="_blank" rel="noreferrer"
          className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-3">
          <Check size={16} style={{ color: '#059669' }} className="flex-shrink-0" />
          <span className="text-[12px] font-bold text-green-700">{reemplazo ? 'Comprobante cambiado' : 'Comprobante subido'} - toca para ver</span>
        </a>
      ) : uploading ? (
        <div className="flex items-center gap-3 rounded-xl px-3 py-3" style={{ background: '#EFF6FF', border: '1px solid #BFDBFE' }}>
          <div className="spinner flex-shrink-0" style={{ width: 18, height: 18 }} />
          <span className="text-[12px] font-bold text-blue-800">{pasoSubida}</span>
        </div>
      ) : actualUrl && !cambiando ? (
        <div className="rounded-xl border border-green-100 bg-green-50 p-3">
          <div className="flex items-center gap-2">
            <a href={actualUrl} target="_blank" rel="noreferrer"
              className="flex-1 min-w-0 flex items-center gap-2 text-[12px] font-bold text-green-700">
              <Check size={14} className="flex-shrink-0" />
              <span className="truncate">Comprobante actual</span>
            </a>
            <button type="button" onClick={() => { setErr(''); setCambiando(true) }}
              className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-bold active:scale-98"
              style={{ background: '#FFFFFF', color: '#EA580C', border: '1px solid #FED7AA' }}>
              <RefreshCw size={12} /> Cambiar
            </button>
          </div>
        </div>
      ) : (
        <>
          {reemplazo && actualUrl && (
            <div className="flex items-start gap-2 mb-2 rounded-lg px-3 py-2 text-[11px]" style={{ background: '#FFF7ED', color: '#9A3412' }}>
              <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
              <span>El nuevo archivo reemplazara el comprobante anterior para revision.</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => { marcarPickerAbierto(); galeriaRef.current?.click() }}
              className="py-4 rounded-xl border-2 border-dashed flex flex-col items-center gap-1 active:scale-98"
              style={{ borderColor: '#FDBA74', background: '#FFF7ED' }}>
              <UploadIcon size={18} style={{ color: '#EA580C' }} />
              <span className="text-[12px] font-semibold" style={{ color: '#9A3412' }}>Galería / PDF</span>
            </button>
            <button type="button" onClick={() => { marcarPickerAbierto(); cameraRef.current?.click() }}
              className="py-4 rounded-xl border-2 border-dashed flex flex-col items-center gap-1 active:scale-98"
              style={{ borderColor: '#E5E7EB', background: '#FAFAFA' }}>
              <Camera size={18} className="text-gray-400" />
              <span className="text-[12px] font-semibold text-gray-600">Cámara</span>
            </button>
          </div>
          {actualUrl && (
            <button type="button" onClick={() => { setErr(''); setCambiando(false); limpiar() }}
              className="w-full mt-2 rounded-lg px-3 py-2 text-[11px] font-bold text-gray-500"
              style={{ background: '#F3F4F6' }}>
              Cancelar cambio
            </button>
          )}
          {err && (
            <div className="flex items-center gap-2 mt-2 rounded-lg px-3 py-2 text-[11px]" style={{ background: '#FEF2F2', color: '#B91C1C' }}>
              <AlertCircle size={12} /> {err}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// Por qué un recibo dejó de ser tarea del técnico. El chip lo dice con
// palabras suyas: "ya resuelto" sin explicar por qué obliga a preguntar.
const MOTIVO_RESUELTO = {
  SUBIDO:   { texto: 'Subido',            color: '#15803D', bg: '#DCFCE7' },
  OFICINA:  { texto: 'Lo subió la oficina', color: '#1D4ED8', bg: '#DBEAFE' },
  PAGADO:   { texto: 'Ya lo pagaron',     color: '#0F766E', bg: '#CCFBF1' },
  CUADRADO: { texto: 'Ya cuadrado',       color: '#6D28D9', bg: '#EDE9FE' },
  CORREGIDO: { texto: 'Corregido por coordinación', color: '#B45309', bg: '#FEF3C7' },
  SIN_DIGITAL: { texto: 'No se exige',    color: '#4B5563', bg: '#F3F4F6' },
}

// Tarjeta de un recibo que ya no es tarea del técnico. Tres caminos, y la
// diferencia importa: "Cambiar" REEMPLAZA (marca el viejo RECHAZADO, porque se
// subió el equivocado), "Agregar otro" SUMA una prueba más sin tocar la
// anterior — el caso de un pago en dos partes o de un segundo soporte— y, si
// salió de la lista sin que haya ninguna prueba (ya cuadrado, o el cobro lo
// registró la oficina), queda el camino normal de subir una, por si la tiene.
function TarjetaComprobanteSubido({ item, onPersistir }) {
  const [agregando, setAgregando] = useState(false)
  const motivo      = MOTIVO_RESUELTO[item.motivo] || MOTIVO_RESUELTO.SUBIDO
  // "Prueba propia" = la que esta pantalla puede reemplazar. La de la oficina
  // cuelga del servicio, no de este recibo: no se toca desde acá.
  const pruebaPropia = !!item.yaUrl || item.nComps > 0
  const hayAlguna    = pruebaPropia || item.motivo === 'OFICINA'
  return (
    <div className="bg-white rounded-2xl p-3 border border-gray-100 mb-2 shadow-sm">
      <div className="flex items-center gap-3">
        <span style={{ fontSize: 22 }}>{petEmoji(item.mascota?.especies?.nombre)}</span>
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-gray-800 text-[13px] leading-tight">{item.mascota?.nombre || '-'}</div>
          <div className="text-[10px] text-gray-400">No. {item.numero}</div>
          <div className="text-[10px] text-gray-500 truncate">
            {item.pagoPendiente
              ? 'Quedo en pagar despues'
              : item.metodos.length
                ? `${item.metodos.join(', ')} - ${fmt(item.monto)}`
                : 'Sin cobro en el recibo'}
          </div>
        </div>
        <span className="text-[10px] font-bold px-2 py-1 rounded-full flex items-center gap-1 flex-shrink-0"
          style={{ background: motivo.bg, color: motivo.color }}>
          {item.motivo === 'SUBIDO' && <Check size={11} />}
          {item.motivo === 'SUBIDO' && item.nComps > 1 ? `${item.nComps} subidos` : motivo.texto}
        </span>
      </div>

      {/* Un PAGO PENDIENTE no tiene "comprobante anterior" que reemplazar: su
          único camino es sumar otro. */}
      {pruebaPropia && !item.soloAdjunto && (
        <ComprobanteUploader
          servicioId={item.svcId}
          stashId={`${item.reciboId}_reemplazo`}
          actualUrl={item.yaUrl}
          reemplazo
          onSubido={(url, path, val) => onPersistir(item, url, path, val, { reemplazar: true })}
        />
      )}

      {!hayAlguna ? (
        // Salió de la lista sin prueba (ya cuadrado, o el cobro lo registró la
        // oficina). No se le pide nada, pero si la tiene puede dejarla.
        agregando ? (
          <div className="mt-2">
            <ComprobanteUploader
              servicioId={item.svcId}
              stashId={`${item.reciboId}_tardio`}
              onSubido={(url, path, val) => { setAgregando(false); return onPersistir(item, url, path, val) }}
            />
          </div>
        ) : (
          <button type="button" onClick={() => setAgregando(true)}
            className="mt-2 w-full py-2 rounded-xl border border-dashed text-[12px] font-semibold active:scale-98"
            style={{ borderColor: '#E5E7EB', color: '#6B7280', background: '#F9FAFB' }}>
            Subir el comprobante de todos modos
          </button>
        )
      ) : agregando ? (
        <div className="mt-2">
          <div className="flex items-start gap-2 mb-2 rounded-lg px-3 py-2 text-[11px]" style={{ background: '#EFF6FF', color: '#1E40AF' }}>
            <AlertCircle size={12} className="mt-0.5 flex-shrink-0" />
            <span>Se suma como comprobante adicional. El anterior se mantiene.</span>
          </div>
          <ComprobanteUploader
            servicioId={item.svcId}
            stashId={`${item.reciboId}_extra${item.nComps || 0}`}
            onSubido={(url, path, val) => { setAgregando(false); return onPersistir(item, url, path, val, { adicional: true }) }}
          />
        </div>
      ) : (
        <button type="button" onClick={() => setAgregando(true)}
          className="mt-2 w-full py-2 rounded-xl border border-dashed text-[12px] font-semibold active:scale-98"
          style={{ borderColor: '#BFDBFE', color: '#1E40AF', background: '#F8FAFF' }}>
          + Agregar otro comprobante
        </button>
      )}
    </div>
  )
}

function ComprobanteTab({ tecnico, onCount }) {
  const [items, setItems]       = useState([])
  const [cargando, setCargando] = useState(true)
  const [listErr, setListErr]   = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [desde,    setDesde]    = useState('')   // filtro de rango (vacío = desde el corte)
  const [hasta,    setHasta]    = useState('')
  const [abrirResueltos, setAbrirResueltos] = useState(false)

  const cargar = useCallback(async () => {
    if (!tecnico?.id) return
    setCargando(true); setListErr('')
    try {
      // ── QUÉ SE REÚNE EN ESTA PANTALLA ────────────────────────────────────
      // Los recibos de ESTE técnico, desde el corte, de dos clases: los que
      // cobró por un medio DIGITAL (necesitan comprobante) y los que cerró como
      // PAGO PENDIENTE. Pero solo son TAREA SUYA los que siguen sin resolver.
      // Un recibo se retira de sus pendientes cuando ya hay prueba o ya no hay
      // cuenta que perseguir (ver `motivo` más abajo): comprobante subido por
      // otra vía, servicio ya pagado, o servicio ya cuadrado y CERRADO con él.
      // Nada de eso se miraba: la pantalla acumulaba todo lo histórico y cada
      // técnico veía entre 170 y 231 filas, casi ninguna una tarea real.
      //
      // Los recibos son la fuente: partir de la lista de servicios (que crece sin
      // tope) con .limit() y sin .order() dejaba los servicios nuevos por fuera
      // cuando el técnico pasaba de 80 acumulados, y la pestaña decía "Al día".
      // El corte se aplica en la FUENTE (no al hidratar mascota/plan más abajo):
      // si se filtrara allí, el recibo previo al corte igual entraría a la lista
      // pero sin mascota ni plan. El rango del técnico sube el piso sobre el corte.
      // Se pagina con `dbTodo`: el `.limit(500)` de antes ya rozaba el techo
      // (363 recibos del técnico con más) y habría empezado a recortar mudo.
      const piso = desde && desde > FECHA_CORTE ? desde : FECHA_CORTE
      const recs = await dbTodo(() => {
        let q = db.from('recibos_tecnico')
          .select('id, servicio_id, numero_recibo, medios_pago, datos_form, created_at, servicios!inner(fecha_ingreso)')
          .eq('tecnico_id', tecnico.id)
          .gte('servicios.fecha_ingreso', piso)
        if (hasta) q = q.lte('servicios.fecha_ingreso', hasta)
        // El desempate por `id` es obligatorio al paginar: dos recibos con el
        // mismo `created_at` pueden repetirse o saltarse en el corte de página.
        return q.order('created_at', { ascending: false }).order('id')
      })
      // Entran TODOS los recibos del técnico, sea cual sea el medio de pago.
      // 🩸 Antes solo entraban los de medio DIGITAL y los PAGO PENDIENTE, y
      // subir un comprobante no depende del medio (David, 23-sep): los de
      // EFECTIVO quedaban fuera y PECATA —de Jeisson, 11-sep— no tenía dónde
      // recibir el suyo. Lo que es TAREA sigue siendo lo mismo (ver `motivo`):
      // los de efectivo entran como resueltos, con el botón de subir de todos
      // modos.
      // Los PAGO PENDIENTE se guardan sin medios (`medios_pago = []`,
      // `valor_cobrado = 0`). ⚠️ Subir ahí NO levanta el pendiente: solo adjunta
      // la prueba. Quien la convierte en un cobro (medio y valor) es coordinación.
      const esPagoPendiente = r => r.datos_form?.pago_pendiente === true
      const recibos = recs || []
      // Mascota/plan de esos servicios, en lotes (cientos de ids en .in() dan 414)
      const ids = [...new Set(recibos.map(r => r.servicio_id).filter(Boolean))]
      const svcById = {}
      for (let i = 0; i < ids.length; i += 80) {
        const { data: svcs } = await db.from('servicios')
          .select(`
            id, estado, estado_pago, valor_total, valor_pagado,
            mascotas:mascota_id ( nombre, especies(nombre), clientes:cliente_id(nombre, apellido) ),
            planes:plan_id ( nombre )
          `)
          .in('id', ids.slice(i, i + 80))
        for (const s of (svcs || [])) svcById[s.id] = s
      }
      // Comprobantes activos del SERVICIO, no solo del recibo.
      // 🩸 Un comprobante subido desde la oficina —ficha del servicio, Kanban o
      // el modal de Finanzas— se guarda colgado del SERVICIO con `recibo_id`
      // NULL (a propósito, migración 018). Esta pantalla solo miraba por
      // `recibo_id`, así que no lo veía NUNCA y le seguía pidiendo al técnico
      // una prueba que ya estaba en el sistema: 114 de los 222 pagos pendientes
      // estaban exactamente en ese caso.
      // Se guardan los dos conteos porque significan cosas distintas: el de
      // ESTE recibo permite reemplazar/agregar, el del servicio solo informa.
      const compsPorRecibo  = {}
      const compsPorServicio = {}
      const cps = await dbIn('recibo_comprobantes', 'recibo_id, servicio_id', 'servicio_id', ids,
        q => q.is('eliminado_en', null).neq('estado', 'RECHAZADO'))
      for (const c of cps) {
        if (c.servicio_id) compsPorServicio[c.servicio_id] = (compsPorServicio[c.servicio_id] || 0) + 1
        if (c.recibo_id)   compsPorRecibo[c.recibo_id]     = (compsPorRecibo[c.recibo_id]     || 0) + 1
      }
      // Servicios ya cuadrados y CERRADOS con este técnico: esa plata ya se
      // cuadró con él y dejó de ser tarea suya. Mismo criterio que el candado
      // de la bitácora en "Mis pagos" (`lockedSet`): exige que el cuadre sea
      // SUYO, no de otro técnico que también tocó el servicio.
      const { cerrados: cuadrados, sinDigital: corregidoEnCuadre } = resueltosPorCuadre(
        await dbIn('cuadre_items', SEL_ITEMS_CUADRE_COMPRO, 'servicio_id', ids), tecnico.id)

      const lista = []
      for (const r of recibos) {
        const svc = svcById[r.servicio_id]
        if (svc?.estado === 'CANCELADO') continue
        const medios  = Array.isArray(r.medios_pago) ? r.medios_pago : []
        const digital = medios.filter(m => METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0)
        const pendientes = digital.filter(m => !m.comprobanteUrl)
        const yaUrl      = digital.find(m => m.comprobanteUrl)?.comprobanteUrl || ''
        const nComps     = compsPorRecibo[r.id] || 0
        // Cerrado como PAGO PENDIENTE: sin medios y sin cobro. Tiene su propio
        // grupo porque no es una tarea del técnico, es una cuenta por cobrar.
        const pagoPend   = esPagoPendiente(r) && digital.length === 0
        // …salvo que el motivo diga que la prueba la consigue él («el cliente
        // transfiere más tarde», «no pude subirlo»): eso SÍ es tarea suya.
        const motivoPP   = pagoPend ? (r.datos_form?.pago_pendiente_motivo || '') : ''
        const tareaPP    = pagoPend && MOTIVOS_PP_TAREA_TECNICO.includes(motivoPP)
        // Efectivo, o sin cobro en el recibo: no hay medio digital al que
        // colgarle la prueba. Como en un pago pendiente, solo se ADJUNTA.
        const sinDigital = !pagoPend && digital.length === 0
        const soloAdjunto = pagoPend || sinDigital

        // ── Por qué deja de ser tarea suya ─────────────────────────────────
        // SUBIDO   → la prueba de ESTE recibo ya está (jsonb o fila propia).
        // OFICINA  → hay comprobante del servicio por otra vía.
        // PAGADO   → el servicio ya quedó saldado; el pendiente se cobró.
        // CUADRADO → el servicio ya entró en un cuadre CERRADO con él.
        // SIN_DIGITAL → se cobró en efectivo (o no se cobró): no se le exige.
        // Una fila propia por cada medio digital también cuenta aunque el jsonb no
        // tenga `comprobanteUrl` (subido después desde la ficha) — ver contarComprobantesPorSubir.
        const pruebaPropia = soloAdjunto ? nComps > 0
          : pendientes.length === 0 ? (!!yaUrl || nComps > 0)
          : nComps >= digital.length
        const pruebaAjena  = (compsPorServicio[r.servicio_id] || 0) > nComps
        const yaPagado     = svc?.estado_pago === 'COMPLETO'
          || (Number(svc?.valor_total) > 0 && Number(svc?.valor_pagado || 0) >= Number(svc?.valor_total))
        const motivo = pruebaPropia            ? 'SUBIDO'
          : pruebaAjena                        ? 'OFICINA'
          : (pagoPend && yaPagado)             ? 'PAGADO'
          : cuadrados.has(r.servicio_id)       ? 'CUADRADO'
          : (digital.length > 0 && corregidoEnCuadre.has(r.servicio_id)) ? 'CORREGIDO'
          : sinDigital                         ? 'SIN_DIGITAL'
          : null
        const conMonto = medios.filter(m => parseFloat(m.monto) > 0)

        lista.push({
          reciboId: r.id,
          svcId:    r.servicio_id,
          numero:   r.numero_recibo,
          mascota:  svc?.mascotas,
          plan:     svc?.planes?.nombre || '',
          metodos:  pagoPend ? []
            : sinDigital ? [...new Set(conMonto.map(m => m.metodo))]
            : (pendientes.length > 0 ? pendientes.map(m => m.metodo) : digital.map(m => m.metodo)),
          monto:    (sinDigital ? conMonto : digital).reduce((s, m) => s + (parseFloat(m.monto) || 0), 0),
          yaUrl:    soloAdjunto ? '' : yaUrl,
          nComps,
          pagoPendiente: pagoPend,
          soloAdjunto,
          motivo,
          motivoPP: etiquetaMotivoPP(motivoPP),
          estado: motivo ? 'RESUELTO' : (pagoPend && !tareaPP ? 'PAGO_PENDIENTE' : 'PENDIENTE'),
        })
      }
      setItems(lista)
      // El contador cuenta lo que el técnico tiene que resolver: pagos digitales
      // sin comprobante y pagos pendientes cuyo motivo lo deja a su cargo
      // (`MOTIVOS_PP_TAREA_TECNICO`). Los demás pagos pendientes no son tarea
      // suya —puede que el cliente nunca pague— y no encienden el badge.
      // Mismo criterio que `contarComprobantesPorSubir`.
      if (onCount) onCount(lista.filter(i => i.estado === 'PENDIENTE').length)
    } catch (e) {
      setListErr(e.message || 'Error al cargar comprobantes')
    } finally { setCargando(false) }
  }, [tecnico?.id, onCount, desde, hasta])

  useEffect(() => { cargar() }, [cargar])

  // Persistencia tras subir: jsonb (compat) + tabla formal recibo_comprobantes + novedad
  // `adicional` = segundo (o tercero) comprobante del mismo recibo. NO pisa al
  // anterior ni toca el jsonb: entra como fila suelta con `medio_pago_id` NULL,
  // que es lo que el índice único de "un comprobante activo por medio de pago"
  // permite repetir. Igual para los PAGO PENDIENTE, que no tienen medios.
  //
  // 🔒 En ninguno de los tres casos se toca `valor_cobrado`, `pago_aplicado`,
  // `estado_pago` ni los montos: el técnico adjunta la PRUEBA, nunca levanta el
  // pendiente. Convertir eso en cobro (medio y valor) es de coordinación.
  async function persistir(item, publicUrl, storagePath, val, { reemplazar = false, adicional = false } = {}) {
    const soloAdjuntar = adicional || item.soloAdjunto
    // 1. Compat: actualizar el medio digital en el jsonb.
    let idx = -1
    // Un comprobante adicional o el de un pago pendiente NO entra aquí: escribir
    // el `comprobanteUrl` pisaría el del medio que ya lo tenía, o inventaría un
    // medio de pago donde el recibo no registró ninguno.
    if (!soloAdjuntar) {
    try {
      const { data: row } = await db.from('recibos_tecnico').select('medios_pago').eq('id', item.reciboId).single()
      const arr = Array.isArray(row?.medios_pago) ? [...row.medios_pago] : []
      const esDigital = m => METODOS_CON_COMPROBANTE.includes(m.metodo) && parseFloat(m.monto) > 0
      idx = reemplazar
        ? arr.findIndex(m => esDigital(m) && m.comprobanteUrl)
        : arr.findIndex(m => esDigital(m) && !m.comprobanteUrl)
      if (idx < 0 && reemplazar) idx = arr.findIndex(esDigital)
      if (idx >= 0) {
        arr[idx] = { ...arr[idx], comprobanteUrl: publicUrl }
        await db.from('recibos_tecnico').update({ medios_pago: arr }).eq('id', item.reciboId)
      }
    } catch (_) {}
    }

    // 2. Fuente formal (asociacion por medio_pago_id; best-effort si la tabla existe).
    try {
      let medioPagoId = null
      if (!soloAdjuntar) {
        const { data: rows } = await db.from('recibo_medios_pago')
          .select('id, metodo, created_at').eq('recibo_id', item.reciboId)
          .order('created_at', { ascending: true })
        if (rows?.length) {
          medioPagoId = (idx >= 0 && rows[idx]?.id) ||
            rows.find(r => METODOS_CON_COMPROBANTE.includes(r.metodo))?.id || null
        }
      }
      if (reemplazar) {
        const marcarReemplazado = () => db.from('recibo_comprobantes')
          .update({ estado: 'RECHAZADO', error: 'Reemplazado por el tecnico' })
          .in('estado', ['PENDIENTE', 'SUBIDO', 'PENDIENTE_REVISION', 'APROBADO'])
        if (medioPagoId) await marcarReemplazado().eq('medio_pago_id', medioPagoId)
        await marcarReemplazado()
          .eq('recibo_id', item.reciboId)
          .eq('servicio_id', item.svcId)
          .is('medio_pago_id', null)
      }
      await db.from('recibo_comprobantes').insert({
        recibo_id:     item.reciboId,
        medio_pago_id: medioPagoId,
        servicio_id:   item.svcId,
        bucket:        'evidencias',
        storage_path:  storagePath,
        mime_type:     val.mime,
        size_bytes:    val.size || null,
        estado:        'PENDIENTE_REVISION',
        uploaded_by:   tecnico?.id || null,
      })
    } catch (_) {}

    // 3. Rastro para el coordinador.
    try {
      await db.from('novedades_servicio').insert({
        servicio_id:    item.svcId,
        tipo_novedad:   'NOTA',
        descripcion:    item.pagoPendiente
          ? `El tecnico subio un comprobante de pago para el recibo ${item.numero}, que se habia cerrado como PAGO PENDIENTE. `
            + 'El cobro NO se registro: sigue pendiente hasta que coordinacion revise el comprobante y le ponga el medio de pago y el valor.'
          : item.soloAdjunto
          ? `El tecnico subio un comprobante para el recibo ${item.numero}, registrado como ${item.metodos.join(', ') || 'sin cobro'}. `
            + 'Los medios de pago del recibo NO cambiaron. Pendiente de revision.'
          : `Comprobante de pago ${reemplazar ? 'reemplazado' : adicional ? 'adicional subido' : 'subido'} (recibo ${item.numero}). Pendiente de revision.`,
        registrado_por: tecnico?.id || null,
      })
    } catch (_) {}
    await cargar()
  }

  const normalizarBusqueda = v => String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const termino = normalizarBusqueda(busqueda.trim())
  const itemsFiltrados = termino
    ? items.filter(item => {
        const mascota = item.mascota || {}
        const cliente = mascota.clientes || {}
        const texto = [
          mascota.nombre,
          cliente.nombre,
          cliente.apellido,
          item.numero,
          item.plan,
          ...(item.metodos || []),
        ].join(' ')
        return normalizarBusqueda(texto).includes(termino)
      })
    : items
  const hayBusqueda = termino.length > 0
  const pendientes = itemsFiltrados.filter(i => i.estado === 'PENDIENTE')
  const porPagar   = itemsFiltrados.filter(i => i.estado === 'PAGO_PENDIENTE')
  const resueltos  = itemsFiltrados.filter(i => i.estado === 'RESUELTO')
  // Lo resuelto no se borra: se guarda plegado. Sigue siendo la mayoría de la
  // pantalla (historia de meses), pero deja de leerse como una lista de
  // pendientes. Al buscar se abre solo, o la búsqueda no encontraría nada. Al
  // filtrar por fecha, también: quien pide "el 11 de septiembre" busca algo
  // concreto, y cerrado parecía que esas mascotas no existían.
  const hayFiltroFecha = !!(desde || hasta)
  const verResueltos = abrirResueltos || hayBusqueda || hayFiltroFecha

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">
          🧾 Comprobantes de pago
        </div>
        <button onClick={cargar} disabled={cargando}
          className="text-[11px] font-bold px-2.5 py-1 rounded-lg disabled:opacity-50"
          style={{ background: '#FFEDD5', color: '#EA580C' }}>
          {cargando ? 'Cargando…' : '↻ Actualizar'}
        </button>
      </div>

      <div className="flex items-start gap-2 px-3 py-2 rounded-xl mb-3 text-[11px] leading-snug"
        style={{ background: '#FFF7ED', color: '#9A3412' }}>
        <span className="text-base leading-none mt-0.5">💡</span>
        <span>
          Arriba, lo que te toca: <strong>tus recibos con pago digital</strong> (transferencia,
          Nequi, Daviplata o tarjeta) sin comprobante y los que quedaron en <strong>pagar
          después</strong>. Todos tus demás recibos —también los de <strong>efectivo</strong>—
          quedan abajo en "Ya resueltos", y a cualquiera le puedes subir un comprobante.
        </span>
      </div>

      <FiltroFechas desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} className="mb-3" />

      {listErr && (
        <div className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs mb-3" style={{ background: '#FEE2E2', color: '#991B1B' }}>
          <AlertCircle size={13} /> {listErr}
        </div>
      )}

      {items.length > 0 && (
        <div className="relative mb-3">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-orange-400 pointer-events-none" />
          <input
            type="search"
            value={busqueda}
            onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar mascota, cliente o recibo"
            aria-label="Buscar mascota en comprobantes"
            className="w-full h-11 rounded-xl border bg-white pl-9 pr-10 text-[16px] sm:text-[13px] font-semibold text-gray-800 outline-none focus:ring-2 focus:ring-orange-200 placeholder:text-gray-400"
            style={{ borderColor: '#FED7AA', boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)' }}
          />
          {busqueda && (
            <button type="button" onClick={() => setBusqueda('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-gray-400 active:scale-95"
              style={{ background: '#F3F4F6' }}>
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {cargando && items.length === 0 ? (
        <div className="flex justify-center py-10"><div className="spinner" /></div>
      ) : items.length === 0 ? (
        <EmptyState icon="🧾" texto="Sin recibos en estas fechas"
          sub="Cuando guardes un recibo aparecerá aquí, y le podrás subir el comprobante sea cual sea el medio de pago." />
      ) : (
        <>
          {itemsFiltrados.length === 0 ? (
            <div className="rounded-2xl border border-dashed px-4 py-8 text-center" style={{ borderColor: '#FED7AA', background: '#FFFBF7' }}>
              <Search size={22} className="mx-auto mb-2 text-orange-300" />
              <div className="text-[13px] font-bold text-gray-800">Sin resultados</div>
              <div className="text-[11px] text-gray-500 mt-1">Prueba con nombre de mascota, cliente o recibo.</div>
            </div>
          ) : (
            <>
              {pendientes.length === 0 && (
                <div className="flex items-center gap-2 px-4 py-3 rounded-2xl mb-3" style={{ background: '#D1FAE5', border: '1.5px solid #86EFAC' }}>
                  <CheckCircle size={15} style={{ color: '#16A34A' }} />
                  <span className="text-[12px] font-bold text-green-800">Al día - todos los comprobantes subidos</span>
                </div>
              )}

              {hayBusqueda && (
                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
                  {itemsFiltrados.length} resultado{itemsFiltrados.length !== 1 ? 's' : ''}
                </div>
              )}

              {pendientes.map(item => (
                <div key={item.reciboId} className="bg-white rounded-2xl p-4 border mb-2 shadow-sm" style={{ borderColor: '#FED7AA' }}>
                  <div className="flex items-center gap-3">
                    <span style={{ fontSize: 26 }}>{petEmoji(item.mascota?.especies?.nombre)}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-gray-900 leading-tight">{item.mascota?.nombre || '-'}</div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {item.plan ? `${item.plan} - ` : ''}{item.mascota?.clientes?.nombre} {item.mascota?.clientes?.apellido}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: '#FFEDD5', color: '#9A3412' }}>
                          {item.pagoPendiente
                            ? `PAGO PENDIENTE${item.motivoPP ? ' · ' + item.motivoPP : ''}`
                            : `${item.metodos.join(', ')} - ${fmt(item.monto)}`}
                        </span>
                        <span className="text-[10px] text-gray-400">No. {item.numero}</span>
                      </div>
                    </div>
                  </div>
                  <ComprobanteUploader
                    servicioId={item.svcId}
                    stashId={item.reciboId}
                    onSubido={(url, path, val) => persistir(item, url, path, val)}
                  />
                </div>
              ))}

              {porPagar.length > 0 && (
                <div className="mt-4">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">
                    Quedaron en pagar despues
                  </div>
                  <div className="rounded-2xl px-3 py-2 mb-2 text-[11px] leading-snug"
                    style={{ background: '#FEF3C7', border: '1.5px solid #FDE68A', color: '#92400E' }}>
                    Si el cliente ya te envio el pago, sube aqui el comprobante. <strong>El recibo sigue
                    como pendiente</strong>: no estas registrando el cobro, solo dejando la prueba para
                    que coordinacion la revise.
                  </div>
                  {porPagar.map(item => (
                    <div key={item.reciboId} className="bg-white rounded-2xl p-4 border mb-2 shadow-sm" style={{ borderColor: '#FDE68A' }}>
                      <div className="flex items-center gap-3">
                        <span style={{ fontSize: 26 }}>{petEmoji(item.mascota?.especies?.nombre)}</span>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-gray-900 leading-tight">{item.mascota?.nombre || '-'}</div>
                          <div className="text-[11px] text-gray-500 truncate">
                            {item.plan ? `${item.plan} - ` : ''}{item.mascota?.clientes?.nombre} {item.mascota?.clientes?.apellido}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <span className="text-[9px] font-bold px-2 py-0.5 rounded-full" style={{ background: '#FEF3C7', color: '#92400E' }}>
                              PAGO PENDIENTE{item.motivoPP ? ` · ${item.motivoPP}` : ''}
                            </span>
                            <span className="text-[10px] text-gray-400">No. {item.numero}</span>
                          </div>
                        </div>
                      </div>
                      <ComprobanteUploader
                        servicioId={item.svcId}
                        stashId={`${item.reciboId}_pendiente`}
                        onSubido={(url, path, val) => persistir(item, url, path, val)}
                      />
                    </div>
                  ))}
                </div>
              )}

              {resueltos.length > 0 && (
                <div className="mt-4">
                  <button type="button" onClick={() => setAbrirResueltos(v => !v)}
                    disabled={hayBusqueda || hayFiltroFecha}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-left disabled:opacity-100"
                    style={{ borderColor: '#E5E7EB', background: '#F9FAFB' }}>
                    <span className="text-[12px] font-bold text-gray-600">
                      Ya resueltos ({resueltos.length})
                    </span>
                    <span className="text-[11px] font-semibold text-gray-400">
                      {verResueltos ? 'Ocultar' : 'Ver'}
                    </span>
                  </button>
                  {verResueltos && (
                    <div className="mt-2">
                      {resueltos.map(item => (
                        <TarjetaComprobanteSubido
                          key={`${item.reciboId}_${item.yaUrl || item.motivo}`}
                          item={item} onPersistir={persistir} />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

// ¿Son el mismo celular? Se comparan los ÚLTIMOS 10 DÍGITOS: el mismo número
// está guardado como `+573001234567`, `573001234567` y `300 123 4567` según
// quién lo haya digitado, y comparar las cadenas tal cual daría "distintos".
// Menos de 10 dígitos no alcanza a identificar a nadie: se responde que no.
function mismoCelular(a, b) {
  const soloDigitos = v => String(v || '').replace(/\D/g, '').slice(-10)
  const x = soloDigitos(a)
  return x.length === 10 && x === soloDigitos(b)
}

// ─── RECIBO FORM ────────────────────────────────────────────────────────────
function ReciboForm({ svcData, servicioSel, tecnico, reciboExistente = null, onVolver, onGuardado }) {
  const mascota = svcData.mascotas
  const cliente = mascota?.clientes
  const plan    = svcData.planes
  const aliado  = svcData.aliados

  const now          = new Date()
  const numeroRecibo = `CAC-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}-${servicioSel.id.slice(0,6).toUpperCase()}`
  const fechaHoy     = now.toLocaleDateString('es-CO', { day:'2-digit', month:'2-digit', year:'numeric' })
  const horaActual   = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`

  const saldoPendiente = Math.max(0, (svcData.valor_total || 0) - (svcData.valor_pagado || 0))

  // ── Lógica recibo veterinaria ────────────────────────────────────────────
  // Usamos `comision_descontada` como fuente de verdad:
  //   true  → la comisión YA fue restada de valor_total al registrar el servicio
  //           → precioOriginal = valor_total + comision_aliado (reconstruimos el bruto)
  //           → valorVet = precioOriginal - comision (lo que el aliado paga a Camino)
  //   false → valor_total ya es el precio completo; comisión se gestiona por separado
  //           → precioOriginal = valor_total
  //           → valorVet = precioOriginal (sin deducción en este recibo)
  const modalidad           = aliado?.modalidad_comision || ''
  const comisionGuardada    = svcData.comision_aliado || 0
  const comisionFueDescontada = svcData.comision_descontada === true
  // ¿El recibo de VETERINARIA descuenta la comisión (la vet paga el NETO)?
  // En DESCUENTO_INMEDIATO la vet SIEMPRE paga el neto: la comisión es su
  // descuento. Antes esto dependía solo de `comision_descontada`, que se fija por
  // punto de recogida al registrar (domicilio → false) — pero quien paga el
  // recibo VET es la veterinaria, así que ahí el descuento aplica igual. Sin este
  // arreglo un descuento inmediato recogido a domicilio mostraba el precio
  // completo al aliado (queja COPITO 2026-07-23). CREDITO_ACUMULADO y
  // FACTURACION_MENSUAL NO descuentan (el aliado paga completo, se cuadra aparte).
  const descuentoInmediatoVet = comisionFueDescontada
    || (modalidad === 'DESCUENTO_INMEDIATO' && comisionGuardada > 0)
  // Aliado de FACTURACIÓN MENSUAL: el técnico NO recoge plata en ningún caso
  // (el aliado paga por factura al cierre del mes), sea el recibo del cliente o
  // de la veterinaria. Se usa para NO prellenar el medio de pago con el valor
  // del servicio — ese prellenado dejaba recibos con EFECTIVO que nadie recogió
  // e inflaba el efectivo del técnico en el cuadre (migración 068).
  const aliadoFactMensual   = modalidad === 'FACTURACION_MENSUAL'

  // Red de seguridad: si `valor_total` YA es el bruto (llega al plan + extras),
  // la bandera `comision_descontada` está mintiendo y reconstruir el bruto le
  // sumaría la comisión al cliente en vez de descontársela — el técnico cobraría
  // de más sin manera de notarlo (caso BRUNO 07-08-2026, ver lib/precios.js).
  // Ante la duda NO se infla: se toma el valor guardado tal cual y se avisa.
  const valorYaEsBruto  = comisionInconsistente(svcData)
  const precioOriginal = (comisionFueDescontada && !valorYaEsBruto)
    ? (svcData.valor_total || 0) + comisionGuardada  // reconstruimos bruto
    : (svcData.valor_total || 0)                      // ya es el precio completo

  // ── Adicionales: qué se cobra en ESTE recibo ─────────────────────────────
  // En una clínica la vet paga el plan, pero los adicionales que compró la
  // familia los paga el propietario. El técnico los desmarca y dejan de sumar al
  // importe del recibo (pedido de David, 2026-09-07).
  //
  // ⚠️ Lo desmarcado NO se descuenta del servicio: sigue vivo como saldo y se
  // persigue en la cartera de Finanzas. Por eso `precioOriginal` y `valorVet` se
  // quedan como estaban —son "lo que vale el servicio", y hay una escritura de
  // `valor_total` más abajo que depende de `valorVet`: bajarlo ahí BORRARÍA el
  // pendiente— y lo cobrado vive en variables aparte.
  const adicionales = Array.isArray(svcData.adicionales) ? svcData.adicionales : []
  const [adicExcluidos, setAdicExcluidos] = useState(() => new Set())
  const montoExcluido = adicionales
    .filter(a => adicExcluidos.has(a.id))
    .reduce((s, a) => s + (parseFloat(a.precio_cobrado) || 0), 0)
  const alternarAdicional = (id) => {
    const n = new Set(adicExcluidos)
    n.has(id) ? n.delete(id) : n.add(id)
    setAdicExcluidos(n)
    // El monto a cobrar tiene que seguir a lo que quedó marcado (ver
    // sincronizarPrellenado): si no, el panel dice "no se cobra aquí" y el medio
    // de pago sigue con el valor completo — y el técnico lo cobra igual.
    sincronizarPrellenado({
      eutanasiaCobro,
      adicionalesExcluidos: adicionales
        .filter(a => n.has(a.id))
        .reduce((t, a) => t + (parseFloat(a.precio_cobrado) || 0), 0),
    })
  }
  // Traza de lo que NO se cobró y por qué el importe no cuadra con el valor del
  // servicio. Sin esto, quien mire el recibo después no tiene forma de saberlo.
  const adicionalesNoCobrados = adicionales
    .filter(a => adicExcluidos.has(a.id))
    .map(a => ({
      id: a.id,
      nombre: a.recordatorios?.nombre || 'Adicional',
      valor: parseFloat(a.precio_cobrado) || 0,
    }))

  // ── Eutanasia: ¿la cobra el técnico o ya la cobró el doctor? ──────────────
  // El valor de la eutanasia viaja DENTRO del precio del servicio, pero el
  // doctor muchas veces le cobra la suya directo a la familia. Cuando eso pasa y
  // nadie lo dice, el técnico cobra el total —doble cobro— o cobra de menos y el
  // cuadre le marca ese faltante a él (medido en producción: 6 de 15 recibos).
  // Por eso la decisión es OBLIGATORIA y sin valor por defecto: nadie cobra dos
  // veces por inercia. Solo se ofrece cuando `valor_eutanasia` confirma que el
  // monto está dentro del total (migración 159) y nadie la ha decidido aún.
  const eutanasia          = svcData.eutanasia || null
  const valorEutanasia     = Number(svcData.valor_eutanasia) || 0
  const eutanasiaDecidida  = eutanasia?.cobrada_por || null
  const eutanasiaPendiente = !!eutanasia && valorEutanasia > 0 && !eutanasiaDecidida && !reciboExistente
  const [eutanasiaCobro, setEutanasiaCobro] = useState(null)   // null | 'TECNICO' | 'VETERINARIO'

  // ── Estado: declarados ANTES de useEffects para evitar TDZ en sus dependency arrays ──
  // Una sola cuenta para todo el dinero del recibo (lib/reciboDesglose).
  const montoClienteDefault = desgloseReciboTecnico({
    precioOriginal, saldoPendiente, valorEutanasia,
    eutanasiaCobro: eutanasiaPendiente ? eutanasiaCobro : null,
    adicionalesExcluidos: montoExcluido,
    comisionFueDescontada, aliadoFactMensual,
  }).montoCliente

  // Campos del recibo que salen del SERVICIO (DB), no del teclado del técnico.
  // Si el coordinador cambia el plan o el precio DESPUÉS de que el técnico abrió
  // el recibo, estos tienen que refrescarse: el draft de localStorage los
  // congelaba y el técnico seguía viendo —y podía guardar— el plan y el valor
  // viejos (queja LUKAS 2026-08-09: Compostaje → Eco-grupal). `fecha`, `hora` y
  // `numero_recibo` quedan FUERA a propósito: marcan cuándo se empezó el recibo.
  const CAMPOS_DEL_SERVICIO = [
    'mascota_nombre', 'peso', 'especie', 'veterinaria', 'propietario',
    'email', 'telefono', 'casa', 'servicio', 'valor_servicio', 'total_recibido',
  ]
  // Declarada como función (no const) para poder llamarla desde el inicializador
  // del useState y desde los efectos del draft sin problemas de orden.
  function baseDelServicio() {
    return {
      fecha:              fechaHoy,
      hora:               horaActual,
      numero_recibo:      numeroRecibo,
      mascota_nombre:     mascota?.nombre || '',
      peso:               svcData.peso_confirmado || mascota?.peso_kg || '',
      especie:            mascota?.especies?.nombre || '',
      veterinaria:        aliado?.nombre || '',
      propietario:        `${cliente?.nombre || ''} ${cliente?.apellido || ''}`.trim(),
      email:              cliente?.email || '',
      telefono:           cliente?.telefono || cliente?.telefono2 || cliente?.whatsapp || '',
      casa:               servicioSel.direccion_recogida || '',
      servicio:           plan?.nombre || '',
      valor_servicio:     precioOriginal,
      total_recibido:     aliadoFactMensual ? 0 : saldoPendiente,
      toma_huella:        false,
      toma_mechon:        false,
      entrega_rec_basicos: false,
      nombre_recibe:      '',
      confirmacion_foto:  false,
      observaciones:      '',
    }
  }

  const [tipoRecibo, setTipoRecibo]   = useState(reciboExistente?.tipo || 'CLIENTE')
  const [form, setForm] = useState(() => {
    const base = baseDelServicio()
    // Recibo ya guardado en DB (reabierto desde Recibos): restaurar sus datos
    if (reciboExistente?.datos_form) {
      const { pago_pendiente: _pp, ...datos } = reciboExistente.datos_form
      return { ...base, ...datos }
    }
    return base
  })
  const [mediosPago, setMediosPago] = useState(() =>
    Array.isArray(reciboExistente?.medios_pago) && reciboExistente.medios_pago.length > 0
      ? reciboExistente.medios_pago.map(m => ({ referencia: '', comprobanteUrl: '', ...m, subiendoComprobante: false }))
      : [{ metodo: 'EFECTIVO', monto: montoClienteDefault, referencia: '', comprobanteUrl: '', subiendoComprobante: false }]
  )
  const [guardado, setGuardado]         = useState(!!reciboExistente)
  // Bitácora de esta mascota: al guardar el recibo queda pendiente de responder
  // y hasta que no se responda no se sale de la pantalla. Arranca leyendo la
  // marca guardada: si la PWA se reinició con la pregunta abierta, sigue abierta.
  const [bitacoraPend,     setBitacoraPend]     = useState(() => leerBitacoraPendiente() === servicioSel?.id)
  // La hoja se abre sola, pero se puede correr un momento para entregarle el
  // recibo al cliente: lo que NO se puede es salir de la pantalla sin responder.
  const [bitacoraHoja,     setBitacoraHoja]     = useState(() => leerBitacoraPendiente() === servicioSel?.id)
  const [ajusteBitacora,   setAjusteBitacora]   = useState(false)  // modal de ajuste abierto desde la pregunta
  const [ajusteExistente,  setAjusteExistente]  = useState(null)   // anotación previa de esta mascota, si la hay
  const [bitacoraEncolada, setBitacoraEncolada] = useState(false)  // se respondió sin señal: sube sola después
  const [pagoPendiente, setPagoPendiente] = useState(reciboExistente?.datos_form?.pago_pendiente || false)
  // Por qué queda pendiente (obligatorio desde el 18-nov-2026) — ver MOTIVOS_PAGO_PENDIENTE
  const [ppMotivo,  setPpMotivo]  = useState(reciboExistente?.datos_form?.pago_pendiente_motivo  || '')
  const [ppDetalle, setPpDetalle] = useState(reciboExistente?.datos_form?.pago_pendiente_detalle || '')
  const ppMotivoTxt = pagoPendiente && ppMotivo
    ? ` Motivo: ${etiquetaMotivoPP(ppMotivo)}${ppDetalle.trim() ? ' — ' + ppDetalle.trim() : ''}.`
    : ''
  // Aviso a coordinación en el momento (best-effort: nunca frena el guardado).
  // Solo en recibos NUEVOS, o editar uno viejo volvería a avisar.
  function avisarPagoPendiente() {
    if (!pagoPendiente || reciboExistente) return
    ;(async () => {
      try {
        const { data: coords } = await db.from('personal')
          .select('id').in('rol_principal_id', [1, 6]).eq('activo', true)
        const mascota = svcData?.mascotas?.nombre || 'la mascota'
        await Promise.all((coords || []).map(c => crearNotificacion({
          para_personal_id: c.id,
          de_personal_id:   tecnico?.id,
          tipo:             'RECIBO_PAGO_PENDIENTE',
          titulo:           `${tecnico?.nombre || 'El técnico'} dejó un pago pendiente`,
          mensaje:          `Recibo ${form.numero_recibo} de ${mascota} sin cobro.${ppMotivoTxt}`,
          servicio_id:      servicioSel.id,
          datos:            { recibo: form.numero_recibo, motivo: ppMotivo, detalle: ppDetalle.trim() || null },
        })))
      } catch (_) { /* best-effort */ }
    })()
  }
  // Comisiones viejas de la veterinaria marcadas para pagarle en este recibo
  // (migración 166). Los estados viven aquí arriba, con los demás: el efecto que
  // guarda el borrador los lleva en su lista de dependencias y esa lista se
  // evalúa donde está escrita — declararlos más abajo deja la pantalla en blanco
  // por TDZ, sin error de compilación que lo avise.
  const [comisPend, setComisPend] = useState(null)          // null = sin cargar
  const [comisSel,  setComisSel]  = useState(() => new Set())
  // Lo que se cruzó de verdad, congelado al guardar: después del guardado la
  // lista de pendientes ya no se consulta y el PDF/WhatsApp siguen necesitándolo.
  const [crucesAplicadas, setCrucesAplicadas] = useState(
    () => reciboExistente?.datos_form?.comisiones_cruzadas || []
  )
  // Motivo cuando el técnico cobra MÁS que el valor del recibo (obligatorio
  // para guardar en ese caso; la RPC lo exige — migración 041)
  const [sobrepagoMotivo, setSobrepagoMotivo] = useState(reciboExistente?.datos_form?.sobrepago_motivo || '')
  // Hoja de confirmación previa al guardado: el técnico tiene que leer cuánto y
  // por qué medio va a registrar el cobro ANTES de que se escriba en DB. Una vez
  // guardado él no puede corregirlo (solo coordinación), y los errores de monto
  // y de medio se estaban descubriendo en el cuadre, días después.
  const [confirmarGuardado, setConfirmarGuardado] = useState(false)

  // ── Auto-guardado en localStorage para sobrevivir cambios de pestaña / app ──
  // El draft restaura SOLO lo que escribió el técnico. Los campos que vienen del
  // servicio se recomparan contra `draft.base` (la foto del servicio en el momento
  // de guardar el draft): si el técnico no los tocó, mandan los valores frescos de
  // la DB. Así un cambio de plan hecho por coordinación se ve al reabrir el recibo.
  const DRAFT_KEY = `recibo_draft_${servicioSel.id}`
  useEffect(() => {
    if (reciboExistente) return
    try {
      const raw = localStorage.getItem(DRAFT_KEY)
      if (!raw) return
      const draft = JSON.parse(raw)
      if (draft.form) {
        const restaurar = {}
        for (const [k, v] of Object.entries(draft.form)) {
          if (!CAMPOS_DEL_SERVICIO.includes(k)) { restaurar[k] = v; continue }
          // Solo se respeta lo que el técnico editó a mano (difiere de la base
          // que tenía el servicio al guardar el draft). En drafts viejos sin
          // `base` no hay forma de saberlo → manda el servicio.
          if (draft.base && String(v) !== String(draft.base[k])) restaurar[k] = v
        }
        setForm(f => ({ ...f, ...restaurar }))
      }
      if (draft.mediosPago) {
        // Las marcas de subida en curso NO se heredan: tras un reinicio no hay
        // ninguna subida corriendo (el cargador la reanuda desde el stash).
        const medios = draft.mediosPago.map(m => ({ ...m, subiendoComprobante: false, cargandoCompro: false, cambiandoCompro: false }))
        // El monto prellenado del medio único también sale del servicio: si sigue
        // siendo el default de entonces, se re-prellena con el vigente (si no, el
        // técnico cobraría el valor del plan viejo). En drafts viejos sin
        // `montoDefault` se compara contra el valor del recibo de entonces: si
        // coinciden era el prellenado, no algo que el técnico haya escrito.
        const montoDefaultPrevio = draft.montoDefault !== undefined
          ? draft.montoDefault : draft.form?.valor_servicio
        const soloDefault = medios.length === 1 && !medios[0].referencia && !medios[0].comprobanteUrl
          && montoDefaultPrevio !== undefined
          && Number(medios[0].monto) === Number(montoDefaultPrevio)
        setMediosPago(soloDefault ? [{ ...medios[0], monto: montoClienteDefault }] : medios)
      }
      if (draft.tipoRecibo)                   setTipoRecibo(draft.tipoRecibo)
      if (draft.pagoPendiente !== undefined)  setPagoPendiente(draft.pagoPendiente)
      if (draft.ppMotivo)                     setPpMotivo(draft.ppMotivo)
      if (draft.ppDetalle)                    setPpDetalle(draft.ppDetalle)
      if (Array.isArray(draft.adicExcluidos)) setAdicExcluidos(new Set(draft.adicExcluidos))
      if (Array.isArray(draft.comisSel))      setComisSel(new Set(draft.comisSel))
      if (draft.eutanasiaCobro !== undefined)  setEutanasiaCobro(draft.eutanasiaCobro)
    } catch (_) {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (guardado) { localStorage.removeItem(DRAFT_KEY); return }
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        form, mediosPago, tipoRecibo, pagoPendiente, ppMotivo, ppDetalle,
        // Sin esto, al volver de otra pestaña el importe seguía rebajado pero
        // las casillas salían todas marcadas: el técnico no entendía por qué.
        adicExcluidos: [...adicExcluidos], eutanasiaCobro,
        // Las comisiones marcadas también: si no, al volver de otra pestaña el
        // importe seguía rebajado y las casillas salían todas sin marcar.
        comisSel: [...comisSel],
        base: baseDelServicio(), montoDefault: montoClienteDefault,
      }))
    } catch (_) {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, mediosPago, tipoRecibo, guardado, pagoPendiente, ppMotivo, ppDetalle, eutanasiaCobro, comisSel])

  // ── Reanudar comprobantes que quedaron a medias si la app se reinició ──
  // El archivo quedó en IndexedDB (stashPut antes de subir); aquí se retoma
  // la subida sin que el técnico tenga que volver a buscarlo. Aplica también
  // a recibos ya guardados: el comprobante pendiente se completa sobre la fila.
  useEffect(() => {
    ;(async () => {
      const pendientes = await stashGetByPrefix(`recibo_${servicioSel.id}_`)
      if (pendientes.some(p => p.blob)) setReanudando(true)
      for (const p of pendientes) {
        const idx = parseInt(p.key.split('_').pop(), 10)
        if (Number.isNaN(idx) || !p.blob) { stashDelete(p.key); continue }
        // Garantizar que el medio exista en la lista restaurada del draft
        setMediosPago(prev => prev.length > idx ? prev
          : [...prev, ...Array.from({ length: idx + 1 - prev.length },
              () => ({ metodo: 'TRANSFERENCIA', monto: '', referencia: '', comprobanteUrl: '', subiendoComprobante: false }))])
        subirComprobante(idx, p.blob, { recuperado: true })
      }
    })()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Porcentaje real: se consulta de config_comisiones para evitar distorsión por recargos
  const [comisionPct, setComisionPct] = useState(
    descuentoInmediatoVet && precioOriginal > 0
      ? parseFloat((comisionGuardada / precioOriginal * 100).toFixed(1))
      : 0
  )
  // BASE de la comisión = VALOR DEL PLAN (no el total). El coordinador guarda
  // comision_aliado = valor_plan × %; el total puede incluir transporte,
  // adicionales y recargos que NO son comisionables. Como el servicio no guarda
  // el valor del plan por separado, lo reconstruimos: valor_plan = comision /(%/100).
  // Init = precioOriginal: con el % diluido inicial (comision/precioOriginal) da
  // exactamente comision_aliado hasta que carga el % real de config y lo corrige.
  const [valorPlanBase, setValorPlanBase] = useState(precioOriginal)
  // Estados para FACTURACION_MENSUAL — permiten corregir monto/% cuando comision_aliado=0 en DB
  const [comisionManual,    setComisionManual]    = useState(comisionGuardada)
  const [comisionManualPct, setComisionManualPct] = useState(
    precioOriginal > 0 ? Math.round(comisionGuardada / precioOriginal * 100) : 0
  )
  useEffect(() => {
    if (!svcData.plan_id) return
    if (descuentoInmediatoVet) {
      // DESCUENTO_INMEDIATO: consultar config para % exacto sin distorsión por recargos
      if (comisionGuardada <= 0) return
      db.from('config_comisiones')
        .select('porcentaje, rango_min, rango_max')
        .eq('plan_id', svcData.plan_id)
        .eq('es_vip', aliado?.vip ?? false)
        .then(({ data: rows }) => {
          if (!rows?.length) return
          const best = rows.reduce((acc, r) => {
            const base = precioOriginal > 0 ? precioOriginal : 1
            const diffAcc = Math.abs(base * parseFloat(acc.porcentaje) / 100 - comisionGuardada)
            const diffR   = Math.abs(base * parseFloat(r.porcentaje)   / 100 - comisionGuardada)
            return diffR < diffAcc ? r : acc
          })
          const pct = parseFloat(best.porcentaje)
          setComisionPct(pct)
          // Reconstruir el valor del plan (base comisionable) desde la comisión guardada
          if (pct > 0) setValorPlanBase(Math.round(comisionGuardada * 100 / pct))
        })
    } else if (aliado?.vip && planComisiona(plan?.codigo)) {
      // FACTURACION_MENSUAL + VIP: tasas fijas por tipo de proceso (igual que Registro.jsx)
      // DESAMPARADO queda fuera: no comisiona, no hay nada que "corregir a 32 %".
      const tipo = plan?.tipo_proceso || ''
      let pct = 32 // CREMACION_GRUPAL
      if (tipo === 'COMPOSTAJE_GRUPAL') pct = 10
      else if (tipo === 'CREMACION_INDIVIDUAL' || tipo === 'COMPOSTAJE_INDIVIDUAL') pct = 27
      setComisionManualPct(pct)
      if (comisionGuardada <= 0) {
        // comision_aliado=0 en DB (servicio previo al fix) — calcularlo para mostrar y corregir al guardar
        setComisionManual(Math.round(precioOriginal * pct / 100))
      }
    }
  }, [])
  // Comisión SOLO sobre el valor del plan, no sobre el total (transporte/adicionales/recargos)
  const comisionMonto = descuentoInmediatoVet ? Math.round(valorPlanBase * comisionPct / 100) : 0
  // Todo el reparto del dinero sale de una sola cuenta, probada aparte
  // (tests/recibo-desglose.test.mjs):
  //   · precioServicio — lo que vale el servicio tras decidir la eutanasia. Si la
  //     cobró el doctor, ese monto NO es de Camino y sale del servicio.
  //   · valorRecibo    — lo que a ESTE técnico le tocaba cobrar. Va a
  //     `recibos_tecnico.valor_total` y es contra lo que el cuadre lo mide.
  //   · valorVet/valorVetCobrar — la vet de DESCUENTO_INMEDIATO paga el neto.
  // Lo desmarcado NO se le descuenta al servicio: sigue vivo como saldo y se
  // persigue en la cartera de Finanzas (misma frontera de la migración 143).
  const desglose = desgloseReciboTecnico({
    precioOriginal, saldoPendiente, valorEutanasia,
    eutanasiaCobro: eutanasiaPendiente ? eutanasiaCobro : null,
    adicionalesExcluidos: montoExcluido,
    comisionMonto, descuentoInmediatoVet, comisionFueDescontada, aliadoFactMensual,
  })
  const precioServicio = desglose.precioServicio
  const valorVet       = desglose.valorVet
  const valorVetCobrar = desglose.valorVetCobrar
  // Monto de la eutanasia que sale del servicio por haberla cobrado el doctor.
  const montoEutanasiaFuera = desglose.fueraEutanasia

  // ── Comisiones viejas de esta veterinaria (migración 166) ─────────────────
  // Algunas vets piden, al pagar el servicio del día, que de una vez se les
  // abone la comisión de un servicio ANTERIOR que quedó sin pagar. Es OPCIONAL
  // y solo aparece en el recibo de VETERINARIA: es ella la que está pagando.
  //
  // Lo marcado NO se le resta al servicio de hoy: viaja como un medio de pago
  // propio (`CRUCE_COMISION`, lo arma la RPC). Si se registrara como "recogió
  // menos", el servicio quedaría PARCIAL con un saldo que nadie debe y el cuadre
  // le marcaría al técnico un faltante por esa misma plata.
  const puedeCruzarComision = tipoRecibo === 'VETERINARIA' && !!aliado
    && !aliadoFactMensual && !pagoPendiente && !guardado && !reciboExistente

  useEffect(() => {
    if (!puedeCruzarComision || comisPend !== null) return
    let vivo = true
    ;(async () => {
      // Pendiente = comisión registrada menos lo que ya se le pagó, y solo
      // cuando NO se descontó al registrar el servicio (ahí la vet ya la cobró).
      const { data, error } = await db.from('servicios')
        .select('id, fecha_ingreso, comision_aliado, comision_pagada, mascotas(nombre)')
        .eq('aliado_origen_id', aliado.id_aliado)
        .eq('comision_descontada', false)
        .gt('comision_aliado', 0)
        .neq('estado', 'CANCELADO')
        .neq('id', servicioSel.id)
        .order('fecha_ingreso', { ascending: true })
        .limit(50)
      if (!vivo) return
      if (error) { console.warn('[recibo] comisiones pendientes:', error.message); setComisPend([]); return }
      setComisPend((data || [])
        .map(s => ({
          id:        s.id,
          mascota:   s.mascotas?.nombre || 'Mascota',
          fecha:     s.fecha_ingreso,
          pendiente: Math.max(0, Math.round((Number(s.comision_aliado) || 0) - (Number(s.comision_pagada) || 0))),
        }))
        .filter(c => c.pendiente > 0))
    })()
    return () => { vivo = false }
  }, [puedeCruzarComision]) // eslint-disable-line react-hooks/exhaustive-deps

  // Tope: nunca se cruza más de lo que la vet paga hoy. Si la comisión no cabe,
  // se cruza hasta donde alcance y el resto sigue pendiente (decisión de David).
  const cruces = []
  if (puedeCruzarComision && comisPend) {
    let resta = valorVetCobrar
    for (const c of comisPend) {
      if (!comisSel.has(c.id) || resta <= 0) continue
      const monto = Math.min(c.pendiente, resta)
      if (monto <= 0) continue
      cruces.push({ ...c, monto, parcial: monto < c.pendiente })
      resta -= monto
    }
  }
  // Lo que se muestra: en edición, lo marcado; ya guardado, lo que quedó escrito.
  const crucesVisibles = (guardado || reciboExistente) ? crucesAplicadas : cruces
  const cruceTotal = crucesVisibles.reduce((s, c) => s + (Number(c.monto) || 0), 0)
  // Lo que la veterinaria entrega de verdad hoy.
  const montoVetPrellenado = Math.max(0, valorVetCobrar - cruceTotal)

  // Cuando el técnico cambia lo que va a cobrar, el monto prellenado lo sigue.
  // Solo toca el medio ÚNICO y sin referencia ni comprobante: si ya repartió el
  // pago o adjuntó un soporte, manda lo que él escribió.
  function sincronizarPrellenado({ eutanasiaCobro: euCobro, adicionalesExcluidos: excl }) {
    if (guardado || reciboExistente) return
    const d = desgloseReciboTecnico({
      precioOriginal, saldoPendiente, valorEutanasia,
      eutanasiaCobro: eutanasiaPendiente ? euCobro : null,
      adicionalesExcluidos: excl,
      comisionMonto, descuentoInmediatoVet, comisionFueDescontada, aliadoFactMensual,
    })
    // La vet paga lo suyo MENOS las comisiones viejas que se le estén cruzando.
    const monto = tipoRecibo === 'VETERINARIA'
      ? Math.max(0, d.valorVetCobrar - cruceTotal)
      : d.montoCliente
    setMediosPago(prev => (prev.length === 1 && !prev[0].referencia && !prev[0].comprobanteUrl)
      ? [{ ...prev[0], monto }] : prev)
  }
  // Saldo que de verdad queda debiendo la familia (sin lo que pagó al doctor).
  const saldoPendienteDoc   = Math.max(0, saldoPendiente - montoEutanasiaFuera)

  const [tipoFijado, setTipoFijado]   = useState(!!reciboExistente)

  const totalMedios = mediosPago.reduce((s, m) => s + (parseFloat(m.monto) || 0), 0)

  const [firma, setFirma]           = useState(null)
  const [generando, setGenerando]   = useState(false)
  const [guardando, setGuardando]   = useState(false)
  // Con recibo existente, el pago ya quedó registrado al guardarlo la primera vez
  const [pagoRegistrado,  setPagoRegistrado]  = useState(!!reciboExistente)
  const [reciboId,        setReciboId]        = useState(reciboExistente?.id || null)
  const [err, setErr]               = useState('')
  // Guarda de privacidad: cuando el número del aliado es el MISMO que el de la
  // familia, el envío del recibo de veterinaria se detiene aquí y pregunta.
  // `null` = no hay nada que preguntar. Ver `enviarPorWA`.
  const [confirmarEnvioVet, setConfirmarEnvioVet] = useState(null)
  // Si la subida se reanuda sola tras un reinicio del teléfono, mostramos aviso
  const [reanudando, setReanudando] = useState(false)
  // Aviso flotante FIJO arriba (visible sin importar el scroll) del estado del
  // comprobante: { tipo: 'subiendo' | 'ok' | 'err', msg }
  const [comproFlash, setComproFlash] = useState(null)

  const uploadRefs    = useRef({})   // input galería / archivo (incluye PDF)
  const comproCamRefs = useRef({})   // input cámara directa
  const topRef        = useRef(null)
  // reciboId puede cambiar (al guardar) MIENTRAS un comprobante sube en segundo
  // plano; usamos un ref para anclar a la fila correcta aunque el closure sea viejo.
  const reciboIdRef = useRef(reciboId)
  useEffect(() => { reciboIdRef.current = reciboId }, [reciboId])
  // idx del medio que está abriendo el selector: mientras no sea null se muestra
  // SOLO la pantalla liviana (early-return) para que el selector no mate la PWA.
  const [comproOverlay, setComproOverlay] = useState(null)

  // Limpia el value de ambos inputs del medio idx para permitir reseleccionar
  // el MISMO archivo tras un intento (si no, onChange no vuelve a dispararse).
  const limpiarInputsComprobante = idx => {
    if (uploadRefs.current[idx])    uploadRefs.current[idx].value    = ''
    if (comproCamRefs.current[idx]) comproCamRefs.current[idx].value = ''
  }

  useEffect(() => {
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  const f = (k, v) => setForm(p => ({ ...p, [k]: v }))

  function addMedio() {
    setMediosPago(prev => [...prev, { metodo: 'EFECTIVO', monto: '', referencia: '', comprobanteUrl: '', subiendoComprobante: false }])
  }

  function removeMedio(idx) {
    setMediosPago(prev => prev.filter((_, i) => i !== idx))
  }

  function updateMedio(idx, field, value) {
    setMediosPago(prev => prev.map((m, i) => i === idx ? { ...m, [field]: value } : m))
  }

  // Al cambiar el tipo de recibo el monto por defecto es distinto: el CLIENTE paga
  // el precio del servicio; la VETERINARIA paga el neto (precio − comisión). Sin
  // esto, al pasar de cliente a veterinaria quedaba el valor del cliente en el
  // recibo de la vet. Se reajusta SOLO EL MONTO.
  // ⚠️ Antes esto reseteaba el medio a `{ metodo: 'EFECTIVO' }` y perdía método,
  // referencia y comprobante: el destinatario del DOCUMENTO cambió, no la forma en
  // que el cliente pagó. Un pago por Nequi quedaba grabado como efectivo y el
  // cuadre se lo cobraba al técnico como plata en mano que ya estaba en la cuenta
  // de la empresa (caso ZEUS GONZALEZ, 07-08-2026: NEQUI $141.750 con comprobante
  // que terminó como EFECTIVO tras alternar VET→CLIENTE→VET).
  // Pago dividido (más de un medio): no se toca, porque el monto nuevo no se puede
  // repartir solo — mismo criterio del efecto de abajo que ajusta el neto.
  function cambiarTipo(nuevoTipo) {
    if (nuevoTipo === tipoRecibo) return
    setTipoRecibo(nuevoTipo)
    const monto = nuevoTipo === 'VETERINARIA' ? montoVetPrellenado : montoClienteDefault
    setMediosPago(prev => prev.length === 1 ? [{ ...prev[0], monto }] : prev)
  }

  // En recibo de veterinaria el monto a cobrar es el neto (valorVet); si el técnico
  // ajusta la comisión %, el medio único sigue ese valor. No toca recibos ya
  // guardados ni pagos divididos (más de un medio).
  // `cruceTotal` va en las dependencias porque marcar una comisión vieja baja lo
  // que la vet entrega hoy: sin eso el panel decía "recibes 160.000" y el medio
  // de pago se quedaba en 200.000 — y el técnico lo cobraba así.
  useEffect(() => {
    if (guardado || reciboExistente || tipoRecibo !== 'VETERINARIA') return
    setMediosPago(prev => prev.length === 1 ? [{ ...prev[0], monto: montoVetPrellenado }] : prev)
  }, [valorVetCobrar, cruceTotal, tipoRecibo, guardado]) // eslint-disable-line react-hooks/exhaustive-deps

  // Clave de idempotencia estable por borrador: sobrevive a reinicios
  // (localStorage) y a doble-click (mismo valor) → la RPC no duplica el recibo
  // ni vuelve a sumar el pago. Se limpia al volver / cuando el recibo queda OK.
  const idemKeyRef = useRef(null)
  function getIdemKey() {
    if (idemKeyRef.current) return idemKeyRef.current
    const k = `recibo_idem_${servicioSel.id}`
    let v = null
    try { v = localStorage.getItem(k) } catch (_) {}
    if (!v) {
      v = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`
      try { localStorage.setItem(k, v) } catch (_) {}
    }
    idemKeyRef.current = v
    return v
  }
  function limpiarIdemKey() {
    idemKeyRef.current = null
    try { localStorage.removeItem(`recibo_idem_${servicioSel.id}`) } catch (_) {}
  }

  async function subirComprobante(idx, file, { recuperado = false } = {}) {
    if (!file) return
    const val = validarArchivo(file, { permitirPdf: true })
    if (val.error) {
      setErr(val.error)
      limpiarInputsComprobante(idx)
      return
    }
    const stashKey = `recibo_${servicioSel.id}_${idx}`
    // Guardar el archivo en IndexedDB ANTES de subir: si Android mata la
    // pestaña a mitad de camino, al volver se reanuda la subida automáticamente.
    if (!recuperado) await stashPut(stashKey, file)
    updateMedio(idx, 'subiendoComprobante', true)
    updateMedio(idx, 'comproError', '')   // limpiar error previo al reintentar
    setComproFlash({ tipo: 'subiendo', msg: 'Subiendo comprobante…' })
    try {
      // Subir el archivo ORIGINAL sin comprimir ni convertir a JPG: el PDF
      // (que nunca pasó por compresión) siempre funcionó; la rama de imagen
      // con createImageBitmap/canvas era la que fallaba desde galería Android
      const path = `comprobantes/${servicioSel.id}/${Date.now()}_${idx}.${val.ext}`
      const { data, error: upErr } = await conTimeout(
        db.storage.from('evidencias').upload(path, file, {
          upsert: false,
          contentType: val.mime,
        }),
        'La subida tardó demasiado — revisa la señal'
      )
      if (upErr) throw upErr
      // TODO Fase 3/7 (privacidad del bucket): el comprobante NO debería servirse
      // con publicUrl. `recibo_comprobantes.storage_path` ya guarda la ruta cruda
      // (no la URL pública). Plan: marcar el bucket `evidencias` como privado y que
      // admin/coordinador abran el comprobante con `createSignedUrl(storage_path)`.
      // Se mantiene publicUrl en el jsonb por compatibilidad con los visores actuales.
      const { data: { publicUrl } } = db.storage.from('evidencias').getPublicUrl(data.path)
      await anclarComprobante(idx, publicUrl, data.path, val.mime, file.size || null)
      await stashDelete(stashKey)
      setComproFlash({ tipo: 'ok', msg: '✅ Comprobante subido correctamente' })
      setTimeout(() => setComproFlash(f => (f?.tipo === 'ok' ? null : f)), 5000)
    } catch (e) {
      updateMedio(idx, 'comproError', String(e.message || e).slice(0, 90))
      setComproFlash({ tipo: 'err', msg: 'No se pudo subir el comprobante. Toca Reintentar.' })
    } finally {
      updateMedio(idx, 'subiendoComprobante', false)
      setReanudando(false)
      // Sin esto, re-seleccionar el MISMO archivo tras un fallo no dispara
      // onChange (el input conserva su value) y el comprobante "no carga"
      limpiarInputsComprobante(idx)
    }
  }

  // Deja el comprobante YA SUBIDO en el medio de pago. Lo usan las dos vías:
  // la subida vieja (`subirComprobante`, hoy solo reanudaciones) y el cargador
  // liviano `ComprobanteUploader` que vive dentro del recibo desde el
  // 19-nov-2026. Si el recibo todavía no existe basta con el estado: la RPC
  // crea la fila de `recibo_comprobantes` desde `comprobanteUrl` al guardar.
  async function anclarComprobante(idx, publicUrl, storagePath, mime, size) {
      updateMedio(idx, 'comprobanteUrl', publicUrl)
      updateMedio(idx, 'comproError', '')
      // Persistir la URL en la fila del recibo DE INMEDIATO: si la PWA muere
      // después de subir, el comprobante ya quedó en DB (no solo en useState).
      // Usamos el REF (no el closure): si el recibo se guardó mientras la subida
      // corría en segundo plano, reciboIdRef ya tiene el id y se ancla igual.
      const rid = reciboIdRef.current
      if (rid) {
        const { data: row, error: rowErr } = await db.from('recibos_tecnico')
          .select('medios_pago').eq('id', rid).single()
        if (rowErr) throw new Error('Comprobante subido pero no se pudo anclar al recibo: ' + rowErr.message)
        const arr = Array.isArray(row?.medios_pago) ? [...row.medios_pago] : []
        while (arr.length <= idx) arr.push({ metodo: 'TRANSFERENCIA', monto: '', referencia: '', comprobanteUrl: '' })
        arr[idx] = { ...arr[idx], comprobanteUrl: publicUrl }
        const { error: updErr } = await db.from('recibos_tecnico')
          .update({ medios_pago: arr }).eq('id', rid)
        if (updErr) throw new Error('Comprobante subido pero no se pudo anclar al recibo: ' + updErr.message)

        // Fuente formal: registrar el comprobante en recibo_comprobantes por
        // medio_pago_id (no por índice visual). Estrictamente ADITIVO y
        // tragado: si la tabla nueva aún no existe (despliegue gradual) o
        // falla, el flujo de arriba ya dejó el comprobante en DB (jsonb).
        // Guardamos storage_path (no publicUrl) para poder migrar a URL firmada.
        try {
          let medioPagoId = mediosPago[idx]?.medioPagoId || null
          if (!medioPagoId) {
            // El recibo pudo guardarse por la RPC (hay filas formales): mapear
            // idx → medio por orden de creación (mismo orden del array de medios).
            const { data: rows } = await db.from('recibo_medios_pago')
              .select('id').eq('recibo_id', rid)
              .order('created_at', { ascending: true })
            medioPagoId = rows?.[idx]?.id || null
          }
          await db.from('recibo_comprobantes').insert({
            recibo_id:     rid,
            medio_pago_id: medioPagoId,
            servicio_id:   servicioSel.id,
            bucket:        'evidencias',
            storage_path:  storagePath,
            mime_type:     mime,
            size_bytes:    size,
            estado:        'PENDIENTE_REVISION',
            uploaded_by:   tecnico?.id || null,
          })
        } catch (_) { /* tabla nueva opcional — no romper el flujo */ }
      }
  }

  // Reintentar la subida usando el archivo ya guardado en el teléfono (stash),
  // sin volver a abrir el selector (evita el riesgo de reinicio del selector).
  async function reintentarComprobante(idx) {
    const pendientes = await stashGetByPrefix(`recibo_${servicioSel.id}_${idx}`)
    const blob = pendientes.find(p => p.key === `recibo_${servicioSel.id}_${idx}`)?.blob
    if (blob) subirComprobante(idx, blob, { recuperado: true })
    else setComproOverlay(idx)   // ya no está el archivo: volver a elegirlo
  }

  // Aplica a los DOS tipos de recibo: si el aliado factura mensual, el técnico no
  // recibe plata ni del cliente ni de la veterinaria (regla David 2026-07-22).
  const esFacturacionMensual = aliadoFactMensual

  // Cobro superior al valor del recibo — misma condición que valida la RPC
  // (tolerancia de $1 por redondeos). Se permite solo con motivo explícito
  // (migración 041). OJO: declarado DESPUÉS de esFacturacionMensual (TDZ).
  // Base del sobrepago = lo que a este técnico le tocaba cobrar, EXACTAMENTE la
  // misma cifra que viaja a la RPC como `p_valor_total`. Si las dos se separan,
  // el técnico no ve la advertencia y el servidor le rechaza el guardado.
  const valorReciboNum = desglose.valorRecibo
  const haySobrepago   = !pagoPendiente && !esFacturacionMensual
    && valorReciboNum > 0 && totalMedios > valorReciboNum + 1
  const sobrepagoDiff  = haySobrepago ? totalMedios - valorReciboNum : 0

  // Medios digitales con cobro pero sin comprobante adjunto todavía
  const comprobantesPendientes = mediosPago.filter(m =>
    METODOS_CON_COMPROBANTE.includes(m.metodo) &&
    parseFloat(m.monto) > 0 &&
    !m.comprobanteUrl
  )

  // Arma el texto de las novedades con el formato del front (fmt, etc.) para
  // que la RPC los inserte. Centralizado para reusarlo en RPC y respaldo legacy.
  function construirNovedades(sinComprobante) {
    const detallePagos = mediosPago.filter(medioSeGuarda).map(m => {
      let txt = `${m.metodo}: ${fmt(parseFloat(m.monto)||0)}`
      if (m.referencia) txt += ` (Ref: ${m.referencia})`
      if (m.comprobanteUrl) txt += ` ✅comprobante`
      return txt
    }).join(' | ')
    // El cruce de comisiones se nombra en la novedad del cobro: quien lea la
    // ficha después tiene que entender por qué entró menos plata que el valor.
    const detalleCruce = cruces.length
      ? ` | Comisión pendiente pagada a ${aliado?.nombre || 'la veterinaria'}: `
        + cruces.map(c => `${c.mascota} ${fmt(c.monto)}`).join(', ')
      : ''
    const novedadPago = (!pagoPendiente && !esFacturacionMensual && (totalMedios > 0 || cruceTotal > 0))
      ? `Técnico recibió ${fmt(totalMedios)} — ${detallePagos}${detalleCruce}`
      : null
    let novedadNota = null
    if (pagoPendiente) {
      novedadNota = `Recibo generado con pago pendiente — ${fmt(Math.max(0, (Number(svcData.valor_total) || 0) - montoEutanasiaFuera))}. El cliente liquidará posteriormente. No. ${form.numero_recibo}.${ppMotivoTxt}`
    } else if (esFacturacionMensual) {
      const etiqueta = tipoRecibo === 'VETERINARIA' ? 'VET' : 'CLIENTE'
      novedadNota = comisionFueDescontada
        ? `Recibo ${etiqueta} generado — ${aliado?.nombre || 'aliado'} — Total neto ${fmt(valorVet)} (servicio ${fmt(precioServicio)} − comisión ${fmt(comisionMonto)}). Sin cobro al técnico: queda PENDIENTE para facturación mensual. No. ${form.numero_recibo}.`
        : `Recibo ${etiqueta} generado — ${aliado?.nombre || 'aliado'} — ${fmt(precioServicio)}. Sin cobro al técnico: comisión ${fmt(comisionManual)} pendiente de facturación mensual. No. ${form.numero_recibo}.`
    } else if (sinComprobante.length > 0) {
      novedadNota = `Recibo ${form.numero_recibo} guardado con comprobante PENDIENTE (${sinComprobante.map(m => m.metodo).join(', ')}). El técnico puede reintentarlo desde el módulo Recibos.`
    }
    return { novedadPago, novedadNota }
  }

  // La eutanasia que SÍ cobró el técnico se marca DESPUÉS de guardar: así la
  // RPC ya dejó el estado de pago del servicio y la eutanasia hereda el mismo
  // (antes se quedaba en PENDIENTE para siempre — 17 de 19 en producción).
  // Best-effort a propósito: aquí no se mueve plata, solo la etiqueta.
  function marcarEutanasiaCobradaPorTecnico() {
    if (!eutanasiaPendiente || eutanasiaCobro !== 'TECNICO') return
    db.rpc('registrar_cobro_eutanasia', {
      p_eutanasia_id: eutanasia.id,
      p_cobrada_por:  'TECNICO',
      p_actor_id:     tecnico?.id || null,
    }).then(({ error }) => { if (error) console.warn('[eutanasia] no se pudo marcar:', error.message) })
  }

  // Sube el PDF del recibo al storage SIEMPRE que se guarda (antes solo se
  // subía al enviarlo por WhatsApp) — así coordinación puede abrirlo desde
  // Orbit (Kanban/Gestión) aunque el técnico nunca lo envíe. Fire-and-forget:
  // si falla no afecta el guardado (el envío por WA lo vuelve a subir).
  function subirPdfReciboAlStorage(tipo = tipoRecibo) {
    ;(async () => {
      try {
        const pdfBlob = await descargarPDF(tipo, true, true)
        if (!pdfBlob) return
        const suffix   = tipo === 'VETERINARIA' ? '_VET' : '_CLI'
        const fileName = `recibos/${servicioSel.id}/${form.numero_recibo}${suffix}_${Date.now()}.pdf`
        await db.storage.from('evidencias')
          .upload(fileName, pdfBlob, { upsert: true, contentType: 'application/pdf' })
      } catch (_) { /* best-effort */ }
    })()
  }

  // Medios con monto en $0 (o vacío) mientras SÍ se está cobrando: casi siempre
  // es una fila que el técnico agregó y no llenó, y guardarla ensucia el cuadre.
  const mediosEnCero  = mediosPago.filter(m => !(parseFloat(m.monto) > 0))
  // Un medio en $0 no es un cobro y no se guarda (migr. 224: antes quedaba
  // «EFECTIVO $0» en recibos de servicios ya pagados). Con comprobante adjunto
  // sí: es evidencia de un pago y coordinación tiene que verla.
  function medioSeGuarda(m) {
    return (parseFloat(m.monto) || 0) > 0 || !!m.comprobanteUrl
  }
  const mediosCobrados = mediosPago.filter(m => parseFloat(m.monto) > 0)
  // Dos filas con el mismo método: no se bloquea (a veces es legítimo: dos
  // transferencias), pero se le avisa en la confirmación porque el error típico
  // es haber duplicado el monto en vez de repartirlo.
  const metodosRepetidos = [...new Set(
    mediosCobrados.map(m => m.metodo).filter((mt, i, arr) => arr.indexOf(mt) !== i)
  )]

  // Puerta previa al guardado: valida y, si todo cuadra, abre la hoja de
  // confirmación. El guardado real vive en `ejecutarGuardado`.
  function guardarRecibo() {
    const cobraAhora = !esFacturacionMensual && !pagoPendiente
    // Para FACTURACION_MENSUAL vet o pago pendiente: no se requiere cobro inmediato
    // No se cobró nada y el servicio debe plata → eso es un PAGO PENDIENTE, no
    // un recibo «pagado» en $0 (David, 25-nov-2026). Se prende el interruptor
    // y se pide el motivo. La RPC hace lo mismo para las PWA viejas (migr. 224).
    // Con saldo $0 (ya pagado o de valor $0) se guarda sin medios.
    if (cobraAhora && totalMedios <= 0 && saldoPendienteDoc > 0) {
      if (mediosPago.some(m => m.comprobanteUrl)) {
        setErr('Subiste un comprobante pero el monto está en $0. Escribe cuánto pagaron antes de guardar.')
        return
      }
      setPagoPendiente(true)
      setErr('No registraste ningún cobro, así que el recibo queda como «Pago pendiente». Elige el motivo y vuelve a guardar.')
      return
    }
    if (cobraAhora) {
      if (mediosPago.some(m => (parseFloat(m.monto) || 0) < 0)) {
        setErr('Hay un medio de pago con monto negativo. Corrígelo antes de guardar.')
        return
      }
      if (totalMedios > 0 && mediosEnCero.length > 0) {
        setErr(mediosEnCero.length === 1
          ? `El medio de pago ${mediosEnCero[0].metodo} está en $0. Escribe el monto o quítalo antes de guardar.`
          : `Hay ${mediosEnCero.length} medios de pago en $0 (${mediosEnCero.map(m => m.metodo).join(', ')}). Escribe sus montos o quítalos antes de guardar.`)
        return
      }
      // 🔒 Pago digital SIN comprobante no se guarda (David, 19-nov-2026).
      // Solo es posible porque el comprobante se sube AQUÍ MISMO con el cargador
      // liviano: el 18-nov se bloqueó mientras la única vía era la pestaña
      // Comprob. (que lista recibos YA guardados) y los técnicos quedaron en un
      // círculo sin salida (revertido en 326a27f). ⛔ Si algún día el cargador
      // sale del recibo, este bloqueo tiene que salir con él.
      // Sin señal o sin la foto del pago, la salida es «Pago pendiente › Ya
      // pagaron, no pude subir el comprobante» (queda como tarea y traba el cuadre).
      if (comprobantesPendientes.length > 0) {
        const nombres = comprobantesPendientes.map(m => m.metodo).join(', ')
        setErr(comprobantesPendientes.some(m => m.subiendoComprobante || m.cargandoCompro)
          ? `El comprobante de ${nombres} todavía se está subiendo. Espera a que termine y vuelve a guardar.`
          : `Falta el comprobante de ${nombres}. Súbelo en el recibo (Galería / PDF o Cámara). Si no tienes cómo, marca «Pago pendiente › Ya pagaron, no pude subir el comprobante».`)
        return
      }
    }
    // 🔒 «Pago pendiente» ya no es un interruptor mudo: exige el motivo.
    if (pagoPendiente && !esFacturacionMensual) {
      if (!ppMotivo) {
        setErr('Elige por qué queda el pago pendiente antes de guardar.')
        return
      }
      if (ppMotivo === 'OTRO' && !ppDetalle.trim()) {
        setErr('Escribe cuál es el motivo del pago pendiente antes de guardar.')
        return
      }
    }
    // Cobrar más que el recibo se permite, pero SIEMPRE explicando la diferencia
    if (haySobrepago && !sobrepagoMotivo.trim()) {
      setErr(`Estás cobrando ${fmt(sobrepagoDiff)} más que el valor del recibo. Indica de qué es esa diferencia antes de guardar.`)
      return
    }
    // La eutanasia no se puede dejar sin decidir: es la puerta que impide
    // cobrarla dos veces o que el cuadre le marque el faltante al técnico.
    if (eutanasiaPendiente && !eutanasiaCobro) {
      setErr('Este servicio incluye eutanasia. Dinos si la cobras tú o si ya la cobró el doctor antes de guardar.')
      return
    }
    setErr('')
    setConfirmarGuardado(true)
  }

  async function ejecutarGuardado() {
    setConfirmarGuardado(false)
    // Desde el 19-nov-2026 `guardarRecibo` no deja llegar aquí con un pago
    // digital sin comprobante; la lista queda vacía salvo en recibos viejos.
    const sinComprobante = comprobantesPendientes
    setGuardando(true); setErr('')
    try {
      const { novedadPago, novedadNota } = construirNovedades(sinComprobante)
      // Facturación mensual: no viaja NINGÚN medio de pago (el aliado paga por
      // factura). La RPC lo vuelve a forzar server-side, pero no lo mandamos
      // siquiera para que el recibo no guarde plata que nadie recogió.
      // Un medio en $0 no es un cobro: no viaja (migr. 224). `enviados` guarda
      // la posición original para anclar el medioPagoId de la respuesta.
      const enviados = (pagoPendiente || esFacturacionMensual)
        ? []
        : mediosPago.map((m, i) => ({ m, i })).filter(({ m }) => medioSeGuarda(m))
      const medios = enviados.map(({ m: { metodo, monto, referencia, comprobanteUrl } }) => ({ metodo, monto, referencia, comprobanteUrl }))
      // Corrección de comisión solo si el servicio quedó con comision_aliado=0 (previo al fix VIP)
      const comisionParaGuardar = (esFacturacionMensual && !comisionFueDescontada && comisionGuardada <= 0 && comisionManual > 0)
        ? comisionManual : null

      // ── La eutanasia, ANTES del recibo ───────────────────────────────────
      // Si la cobró el doctor, su valor sale del servicio: la RPC del recibo lee
      // `valor_total` para decidir el estado de pago, así que esto tiene que
      // estar escrito antes o el servicio quedaría PARCIAL debiendo una plata
      // que ya no es nuestra. Es idempotente (no resta dos veces) y si falla NO
      // se sigue: el monto del recibo depende de ella.
      if (eutanasiaPendiente && eutanasiaCobro === 'VETERINARIO') {
        const { error: eutErr } = await db.rpc('registrar_cobro_eutanasia', {
          p_eutanasia_id: eutanasia.id,
          p_cobrada_por:  'VETERINARIO',
          p_actor_id:     tecnico?.id || null,
        })
        if (eutErr) {
          setErr('No se pudo registrar que el doctor cobró la eutanasia: ' + (eutErr.message || 'error de conexión') + '. Intenta de nuevo.')
          setGuardando(false)
          return
        }
      }

      // Recibo de VETERINARIA con DESCUENTO_INMEDIATO registrado a domicilio
      // (comision_descontada=false, valor_total=bruto): al emitir el recibo VET la
      // veterinaria paga el NETO. Dejamos el servicio consistente ANTES de la RPC
      // (comision_descontada=true, valor_total=neto), o estado_pago saldría PARCIAL
      // al comparar el neto cobrado contra el bruto guardado, y la comisión seguiría
      // figurando PENDIENTE. Solo al crear el recibo (no al reabrir uno guardado).
      if (tipoRecibo === 'VETERINARIA' && descuentoInmediatoVet && !comisionFueDescontada
          && comisionMonto > 0 && !reciboExistente) {
        try {
          await db.from('servicios')
            .update({ comision_descontada: true, valor_total: valorVet })
            .eq('id', servicioSel.id)
        } catch (_) { /* best-effort: el recibo se guarda igual */ }
      }

      // Lo que se va a cruzar queda congelado: después de guardar, la lista de
      // comisiones pendientes ya no se consulta y el PDF/WhatsApp la necesitan.
      setCrucesAplicadas(cruces)

      // ── Camino transaccional e idempotente (RPC) ──────────────────────────
      const { data: rpcData, error: rpcErr } = await db.rpc('guardar_recibo_tecnico', {
        p_servicio_id:            servicioSel.id,
        p_idempotency_key:        getIdemKey(),
        p_tipo:                   tipoRecibo,
        p_numero_recibo:          form.numero_recibo,
        p_fecha_emision:          hoyLocalISO(now),
        p_hora_emision:           horaActual,
        p_valor_total:            desglose.valorRecibo,
        p_medios:                 medios,
        p_datos_form:             { ...form, pago_pendiente: pagoPendiente, pago_pendiente_motivo: pagoPendiente ? (ppMotivo || null) : null, pago_pendiente_detalle: pagoPendiente ? (ppDetalle.trim() || null) : null, facturacion_mensual: esFacturacionMensual, adicionales_no_cobrados: adicionalesNoCobrados, eutanasia_cobrada_por: eutanasiaCobro || eutanasiaDecidida || null, eutanasia_valor: valorEutanasia || null, comisiones_cruzadas: cruces },
        p_pago_pendiente:         pagoPendiente,
        p_es_facturacion_mensual: esFacturacionMensual,
        p_actor_id:               tecnico?.id || null,
        p_actor_rol:              tecnico?.rol || 'TECNICO',
        p_comision_aliado:        comisionParaGuardar,
        p_novedad_pago:           novedadPago,
        p_novedad_nota:           novedadNota,
        p_sobrepago_motivo:       haySobrepago ? sobrepagoMotivo.trim() : null,
        // Comisiones viejas que la vet pidió cobrar hoy (migr. 166). La RPC las
        // valida contra lo que de verdad está pendiente y arma el medio del cruce.
        //
        // 🪤 El parámetro solo VIAJA si hay algo que cruzar. Mandarlo siempre —aunque
        // fuera en null— hace que PostgREST no encuentre la función mientras la
        // migración no esté aplicada, y TODOS los recibos caerían al respaldo legacy:
        // el técnico seguiría cobrando, pero sin la RPC transaccional e idempotente
        // que impide el recibo duplicado. Así el bundle nuevo funciona contra las dos
        // versiones de la función.
        ...(cruces.length
          ? { p_comisiones_pagadas: cruces.map(c => ({ servicio_id: c.id, monto: c.monto })) }
          : {}),
      })

      if (rpcErr) {
        const msg = String(rpcErr.message || '')
        // El respaldo legacy NO sabe cruzar comisiones: guardaría el recibo con
        // lo que la vet entregó y la comisión seguiría pendiente — el servicio
        // quedaría PARCIAL y el cuadre le cobraría la diferencia al técnico. Con
        // comisiones marcadas se detiene y se dice qué hacer.
        if (cruces.length > 0) {
          const detalle =
            /CRUCE_EXCEDE_COBRO/.test(msg)     ? 'Las comisiones marcadas suman más de lo que la veterinaria paga hoy. Desmarca alguna.'
            : /CRUCE_EXCEDE_PENDIENTE/.test(msg) ? 'Una de las comisiones ya se había pagado, total o en parte. Vuelve a abrir el recibo para ver lo que queda pendiente.'
            : /CRUCE_INVALIDO|CRUCE_SIN_ALIADO/.test(msg) ? 'Esa comisión ya no está pendiente con esta veterinaria.'
            : 'Desmarca las comisiones, guarda el recibo del servicio y avísale al coordinador.'
          setErr('No se pudo pagar la comisión pendiente. ' + detalle + ' (' + (msg || 'error de conexión') + ')')
          return
        }
        // La función aún no está desplegada (despliegue gradual) → respaldo legacy
        if (rpcErr.code === 'PGRST202' || /could not find the function|does not exist|schema cache/i.test(msg)) {
          await guardarReciboLegacy(sinComprobante)
          return
        }
        // Errores de validación de la RPC → mensaje claro, sin reintentar
        if (/SERVICIO_CANCELADO/.test(msg)) { setErr('Este servicio fue cancelado. No se puede generar un recibo nuevo — comunícate con el coordinador.'); return }
        if (/SOBREPAGO/.test(msg))          { setErr('El total cobrado supera el valor del recibo. Revisa los montos o indica el motivo de la diferencia.'); return }
        if (/NO_AUTORIZADO/.test(msg))      { setErr('No estás asignado a la recogida de este servicio. Avísale al coordinador.'); return }
        if (/MONTO_NEGATIVO/.test(msg))     { setErr('Los montos de pago no pueden ser negativos.'); return }
        // Cualquier OTRO error de la RPC (bug, drift de esquema, etc.): la RPC es
        // transaccional y ya hizo rollback → NO hay duplicado. Caemos al camino
        // legacy (PostgREST castea los tipos) para no bloquear el cobro del técnico.
        console.warn('[recibo] RPC fallback a legacy:', msg)
        await guardarReciboLegacy(sinComprobante)
        return
      }

      const res = rpcData || {}
      setReciboId(res.recibo_id)
      reciboIdRef.current = res.recibo_id
      // Anclar medio_pago_id a cada medio: asocia comprobantes sin depender del índice
      if (Array.isArray(res.medios) && res.medios.length) {
        setMediosPago(prev => prev.map((m, i) => {
          const pos   = enviados.findIndex(e => e.i === i)
          const match = pos >= 0 ? res.medios.find(x => x.idx === pos) : null
          return match ? { ...m, medioPagoId: match.id } : m
        }))
      }
      if (res.pago_registrado) setPagoRegistrado(true)
      setGuardado(true)
      setTipoFijado(true)
      avisarPagoPendiente()
      limpiarIdemKey()
      abrirBitacoraDeEsteRecibo()
      marcarEutanasiaCobradaPorTecnico()
      subirPdfReciboAlStorage()
      if (onGuardado) onGuardado(res.recibo_id)
    } catch (e) {
      setErr('Error al guardar: ' + (e.message || e))
    } finally {
      setGuardando(false)
    }
  }

  // ── Respaldo legacy (sin transacción) — solo si la RPC no está desplegada ──
  // Conserva el comportamiento previo para no romper el flujo durante el
  // despliegue. NO maneja setGuardando (lo hace ejecutarGuardado).
  async function guardarReciboLegacy(sinComprobante) {
    // Un servicio cancelado no puede generar recibos nuevos
    const { data: svcActual } = await db.from('servicios')
      .select('estado').eq('id', servicioSel.id).maybeSingle()
    if (svcActual?.estado === 'CANCELADO') {
      setErr('Este servicio fue cancelado. No se puede generar un recibo nuevo — comunícate con el coordinador.')
      return
    }
    // Fix #4: valor_cobrado = suma real de medios (no el saldo asumido), igual que la RPC
    // Facturación mensual = sin cobro ahora, igual que el pago pendiente (068)
    const sinCobroAhora = pagoPendiente || esFacturacionMensual
    const valorCobrado  = sinCobroAhora ? 0 : totalMedios
    const { data, error } = await db.from('recibos_tecnico').insert({
        servicio_id:     servicioSel.id,
        tecnico_id:      tecnico?.id || null,
        numero_recibo:   form.numero_recibo,
        tipo:            tipoRecibo,
        fecha_emision:   hoyLocalISO(now),
        hora_emision:    horaActual,
        valor_total:     desglose.valorRecibo,
        valor_cobrado:   valorCobrado,
        medios_pago:     sinCobroAhora ? [] : mediosPago.filter(medioSeGuarda).map(({ metodo, monto, referencia, comprobanteUrl }) => ({ metodo, monto, referencia, comprobanteUrl })),
        datos_form:      {
          ...form, pago_pendiente: pagoPendiente, pago_pendiente_motivo: pagoPendiente ? (ppMotivo || null) : null, pago_pendiente_detalle: pagoPendiente ? (ppDetalle.trim() || null) : null, facturacion_mensual: esFacturacionMensual,
          adicionales_no_cobrados: adicionalesNoCobrados,
          eutanasia_cobrada_por: eutanasiaCobro || eutanasiaDecidida || null,
          eutanasia_valor: valorEutanasia || null,
          ...(haySobrepago ? { sobrepago_valor: sobrepagoDiff, sobrepago_motivo: sobrepagoMotivo.trim() } : {}),
        },
        estado:          'GUARDADO',
      }).select('id').single()
      if (error) throw error
      setReciboId(data.id)

      if (pagoPendiente) {
        // Pago diferido — no se registra cobro ahora
        await db.from('novedades_servicio').insert({
          servicio_id:    servicioSel.id,
          tipo_novedad:   'NOTA',
          descripcion:    `Recibo generado con pago pendiente — ${fmt(Math.max(0, (Number(svcData.valor_total) || 0) - montoEutanasiaFuera))}. El cliente liquidará posteriormente. No. ${form.numero_recibo}.${ppMotivoTxt}`,
          registrado_por: tecnico?.id || null,
        })
      } else if (esFacturacionMensual) {
        // No se registra cobro ahora — dejar estado_pago como PENDIENTE
        // Si comision_aliado=0 en DB (servicio registrado antes del fix VIP) — corregirlo ahora
        if (!comisionFueDescontada && comisionGuardada <= 0 && comisionManual > 0) {
          await db.from('servicios').update({ comision_aliado: comisionManual }).eq('id', servicioSel.id)
        }
        // Con descuento aplicado (regla Animal City): el total a facturar ya es neto
        const etiquetaRec = tipoRecibo === 'VETERINARIA' ? 'VET' : 'CLIENTE'
        const descNovedad = comisionFueDescontada
          ? `Recibo ${etiquetaRec} generado — ${aliado?.nombre || 'aliado'} — Total neto ${fmt(valorVet)} (servicio ${fmt(precioServicio)} − comisión ${fmt(comisionMonto)}). Sin cobro al técnico: queda PENDIENTE para facturación mensual. No. ${form.numero_recibo}.`
          : `Recibo ${etiquetaRec} generado — ${aliado?.nombre || 'aliado'} — ${fmt(precioServicio)}. Sin cobro al técnico: comisión ${fmt(comisionManual)} pendiente de facturación mensual. No. ${form.numero_recibo}.`
        await db.from('novedades_servicio').insert({
          servicio_id:    servicioSel.id,
          tipo_novedad:   'NOTA',
          descripcion:    descNovedad,
          registrado_por: tecnico?.id || null,
        })
      } else if (!pagoRegistrado && totalMedios > 0) {
        // Conteo único (migración 027): si otro recibo del servicio ya sumó a
        // valor_pagado (regeneración o doble documento CLIENTE+VET del mismo
        // cobro), ese aporte se resta primero — el mismo cobro no se suma dos
        // veces. Best-effort: si la columna pago_aplicado aún no existe en DB
        // (despliegue gradual), prevAplicado queda 0 y se comporta como antes.
        const { data: prevRecs } = await db.from('recibos_tecnico')
          .select('id, pago_aplicado')
          .eq('servicio_id', servicioSel.id)
          .neq('id', data.id)
          .gt('pago_aplicado', 0)
        const prevAplicado = (prevRecs || []).reduce((a, r) => a + (parseFloat(r.pago_aplicado) || 0), 0)
        const nuevoPagado = Math.max((svcData.valor_pagado || 0) - prevAplicado, 0) + totalMedios
        const nuevoEstado = nuevoPagado >= (svcData.valor_total || 0) ? 'COMPLETO' : 'PARCIAL'
        if (prevRecs?.length) {
          await db.from('recibos_tecnico').update({ pago_aplicado: 0 }).in('id', prevRecs.map(r => r.id))
        }
        await db.from('recibos_tecnico').update({ pago_aplicado: totalMedios }).eq('id', data.id)
        await db.from('servicios').update({
          valor_pagado: nuevoPagado,
          estado_pago:  nuevoEstado,
          medios_pago:  mediosPago.filter(medioSeGuarda).map(m => m.metodo).join(', '),
        }).eq('id', servicioSel.id)
        const detallePagos = mediosPago.filter(medioSeGuarda).map(m => {
          let txt = `${m.metodo}: ${fmt(parseFloat(m.monto)||0)}`
          if (m.referencia) txt += ` (Ref: ${m.referencia})`
          if (m.comprobanteUrl) txt += ` ✅comprobante`
          return txt
        }).join(' | ')
        await db.from('novedades_servicio').insert({
          servicio_id:    servicioSel.id,
          tipo_novedad:   'PAGO_RECIBIDO',
          descripcion:    `Técnico recibió ${fmt(totalMedios)} — ${detallePagos}`,
          valor_ajuste:   totalMedios,
          registrado_por: tecnico?.id || null,
        })
        setPagoRegistrado(true)
      }

      // Dejar rastro visible para el coordinador si quedó comprobante pendiente
      if (!esFacturacionMensual && !pagoPendiente && sinComprobante.length > 0) {
        await db.from('novedades_servicio').insert({
          servicio_id:    servicioSel.id,
          tipo_novedad:   'NOTA',
          descripcion:    `Recibo ${form.numero_recibo} guardado con comprobante PENDIENTE (${sinComprobante.map(m => m.metodo).join(', ')}). El técnico puede reintentarlo desde el módulo Recibos.`,
          registrado_por: tecnico?.id || null,
        })
      }

      // Rastro del cobro superior al recibo (en la RPC lo hace el servidor)
      if (haySobrepago) {
        await db.from('novedades_servicio').insert({
          servicio_id:    servicioSel.id,
          tipo_novedad:   'NOTA',
          descripcion:    `💰 Cobro SUPERIOR al recibo ${form.numero_recibo}: recibió ${fmt(totalMedios)} vs recibo ${fmt(valorReciboNum)} (diferencia +${fmt(sobrepagoDiff)}). Motivo del técnico: ${sobrepagoMotivo.trim()}`,
          valor_ajuste:   sobrepagoDiff,
          registrado_por: tecnico?.id || null,
        })
      }

    setGuardado(true)
    setTipoFijado(true)
    avisarPagoPendiente()
    limpiarIdemKey()
    abrirBitacoraDeEsteRecibo()
    marcarEutanasiaCobradaPorTecnico()
    subirPdfReciboAlStorage()
    if (onGuardado) onGuardado(data.id)
  }

  // `ignorarGuardado`: la subida automática al storage corre justo después de
  // setGuardado(true), cuando el estado `guardado` del closure aún es false
  async function descargarPDF(tipo = tipoRecibo, soloBlob = false, ignorarGuardado = false) {
    if (!guardado && !ignorarGuardado) {
      setErr('Debes guardar el recibo primero antes de descargarlo.')
      return null
    }
    if (!soloBlob) setGenerando(true)
    try {
      const valorMostrar = tipo === 'VETERINARIA' ? valorVetCobrar : precioServicio
      const totalMostrar = tipo === 'VETERINARIA' ? totalMedios : form.total_recibido
      const mediosPagoTexto = mediosPago
        .filter(m => parseFloat(m.monto) > 0)
        .map(m => {
          let txt = `${m.metodo}: ${fmt(parseFloat(m.monto)||0)}`
          if (m.referencia) txt += ` | Ref: ${m.referencia}`
          if (m.comprobanteUrl) txt += ' ✓comprobante'
          return txt
        })
        .join(' / ') || '—'

      const { default: jsPDF } = await import('jspdf')
      const pdf = new jsPDF('p', 'mm', 'a4')
      const W = 210, M = 15, CW = W - M * 2
      let y = 0

      const t     = (text, x, yy, opts = {}) => pdf.text(String(text ?? ''), x, yy, opts)
      const sec   = (label, yy) => {
        pdf.setFillColor(11, 29, 79); pdf.rect(M, yy, CW, 6, 'F')
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7.5); pdf.setTextColor(255, 255, 255)
        t(label, M + 2, yy + 4.2); return yy + 8
      }
      const field = (label, value, x, yy, w = CW / 2 - 3) => {
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(140, 140, 140)
        t(label.toUpperCase(), x, yy)
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(25, 25, 25)
        const lines = pdf.splitTextToSize(value || '—', w)
        pdf.text(lines, x, yy + 4.5)
        return yy + 4.5 + lines.length * 4.5
      }
      const hr = (yy) => {
        pdf.setDrawColor(210, 210, 225); pdf.setLineWidth(0.25)
        pdf.line(M, yy, W - M, yy); return yy + 4
      }

      // Cabecera
      pdf.setFillColor(11, 29, 79); pdf.rect(0, 0, W, 30, 'F')
      pdf.setFont('helvetica', 'bold'); pdf.setFontSize(18); pdf.setTextColor(255, 255, 255)
      t('CAMINO AL CIELO', W / 2, 12, { align: 'center' })
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(176, 196, 228)
      t('Funeraria para mascotas  ·  Bogotá, Colombia', W / 2, 18.5, { align: 'center' })
      pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8); pdf.setTextColor(196, 168, 122)
      const tipoLabel = tipo === 'VETERINARIA' ? 'RECIBO VETERINARIA / ALIADO' : 'RECIBO DE SERVICIO — CLIENTE'
      t(tipoLabel, W / 2, 26, { align: 'center' })

      pdf.setFillColor(240, 244, 250); pdf.rect(0, 30, W, 11, 'F')
      pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(11, 29, 79)
      t(`No. ${form.numero_recibo}${tipo === 'VETERINARIA' ? '-VET' : ''}`, M, 37.5)
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(80, 80, 80)
      t(`Fecha: ${form.fecha}  Hora: ${form.hora}`, W - M, 37.5, { align: 'right' })
      y = 46

      // Banner facturación mensual: el técnico no recibe plata (manda sobre el
      // de pago pendiente, que ni siquiera se ofrece en este caso)
      if (esFacturacionMensual) {
        pdf.setFillColor(239, 246, 255); pdf.setDrawColor(147, 197, 253)
        pdf.setLineWidth(0.6); pdf.rect(M, y, CW, 13, 'FD')
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.setTextColor(30, 64, 175)
        t('FACTURACION MENSUAL', W / 2, y + 5.5, { align: 'center' })
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(37, 99, 235)
        t('Sin cobro en este momento: se factura al aliado al cierre del mes', W / 2, y + 10.5, { align: 'center' })
        y += 17
      } else if (pagoPendiente) {
        pdf.setFillColor(254, 243, 199); pdf.setDrawColor(251, 191, 36)
        pdf.setLineWidth(0.6); pdf.rect(M, y, CW, 13, 'FD')
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.setTextColor(146, 64, 14)
        t('PAGO PENDIENTE', W / 2, y + 5.5, { align: 'center' })
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(180, 100, 20)
        t('El cliente liquidara el valor del servicio posteriormente', W / 2, y + 10.5, { align: 'center' })
        y += 17
      }

      y = sec('DATOS DE LA MASCOTA', y)
      const yM = y
      field('Mascota', form.mascota_nombre, M, y)
      field('Especie', form.especie, M + CW / 2, y)
      y = yM + 12
      field('Peso', form.peso ? `${form.peso} kg` : '—', M, y)
      if (tipo !== 'VETERINARIA') field('Veterinaria / Aliado', form.veterinaria, M + CW / 2, y)
      y += 13; y = hr(y)

      y = sec('DATOS DEL PROPIETARIO', y)
      const yP = y
      y = Math.max(field('Nombre completo', form.propietario, M, yP, CW), yP + 10)
      const yP2 = y
      if (tipo !== 'VETERINARIA') {
        field('Teléfono', form.telefono, M, yP2)
        y = yP2 + 12
        y = Math.max(field('Dirección de recogida', form.casa, M, y, CW), y + 10)
      } else {
        field('Teléfono', form.telefono, M, yP2)
        y = yP2 + 12
      }
      y = hr(y)

      y = sec('SERVICIO Y PAGO', y)
      y = Math.max(field('Plan / Servicio', form.servicio, M, y, CW), y + 10)
      const bw = (CW - 4) / 2
      const drawBox = (label, value, x, yy) => {
        pdf.setDrawColor(196, 168, 122); pdf.setLineWidth(0.4); pdf.setFillColor(255, 253, 248)
        pdf.rect(x, yy, bw, 14, 'FD')
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(6.5); pdf.setTextColor(140, 110, 60)
        t(label.toUpperCase(), x + bw / 2, yy + 4.5, { align: 'center' })
        pdf.setFont('helvetica', 'bold'); pdf.setFontSize(13); pdf.setTextColor(11, 29, 79)
        t(fmt(Number(value) || 0), x + bw / 2, yy + 11, { align: 'center' })
      }
      if (tipo === 'VETERINARIA') {
        const lineH = 6.5
        if (descuentoInmediatoVet) {
          // DESCUENTO_INMEDIATO: desglose completo bruto → comisión → total
          const rows = 3
          pdf.setFillColor(255, 251, 235); pdf.rect(M, y, CW, lineH * rows + 4, 'F')
          pdf.setDrawColor(253, 230, 138); pdf.setLineWidth(0.3)
          pdf.rect(M, y, CW, lineH * rows + 4, 'D')

          pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(80, 50, 0)
          t('Precio bruto del servicio:', M + 3, y + lineH)
          pdf.setFont('helvetica', 'bold')
          t(fmt(precioServicio), W - M - 3, y + lineH, { align: 'right' })

          pdf.setFont('helvetica', 'normal'); pdf.setTextColor(180, 50, 0)
          t(`Comisión aliado (${comisionPct}% del plan ${fmt(valorPlanBase)}):`, M + 3, y + lineH * 2)
          pdf.setFont('helvetica', 'bold')
          t(`– ${fmt(comisionMonto)}`, W - M - 3, y + lineH * 2, { align: 'right' })

          pdf.setFillColor(254, 240, 138); pdf.rect(M, y + lineH * 2 + 1, CW, lineH + 3, 'F')
          pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.setTextColor(120, 50, 0)
          t('TOTAL A COBRAR:', M + 3, y + lineH * 3 + 1)
          t(fmt(valorVet), W - M - 3, y + lineH * 3 + 1, { align: 'right' })
          y += lineH * 3 + 8
        } else {
          // CREDITO_ACUMULADO / FACTURACION_MENSUAL: aliado paga precio completo
          // Usa comisionManual (editable en UI) para permitir corregir servicios con comision=0 en DB
          const comisionPDF = comisionManual
          const rows = comisionPDF > 0 ? 2 : 1
          pdf.setFillColor(255, 251, 235); pdf.rect(M, y, CW, lineH * rows + 4, 'F')
          pdf.setDrawColor(253, 230, 138); pdf.setLineWidth(0.3)
          pdf.rect(M, y, CW, lineH * rows + 4, 'D')

          pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(80, 50, 0)
          t('Valor del servicio:', M + 3, y + lineH)
          pdf.setFont('helvetica', 'bold')
          t(fmt(precioServicio), W - M - 3, y + lineH, { align: 'right' })

          if (comisionPDF > 0) {
            pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(150, 80, 0)
            t(`Comisión ${comisionManualPct}% (${fmt(comisionPDF)}) — se gestiona por separado`, M + 3, y + lineH * 2)
          }

          pdf.setFillColor(254, 240, 138); pdf.rect(M, y + lineH * rows + 1, CW, lineH + 3, 'F')
          pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.setTextColor(120, 50, 0)
          t('TOTAL A COBRAR:', M + 3, y + lineH * (rows + 1) + 1)
          t(fmt(valorVet), W - M - 3, y + lineH * (rows + 1) + 1, { align: 'right' })
          y += lineH * (rows + 1) + 8
        }

        // Comisiones viejas pagadas dentro de este cobro (migr. 166). Va en el
        // PDF porque este recibo ES el comprobante de la veterinaria de que se
        // le pagó; sin esta línea solo le queda la palabra del técnico.
        if (crucesVisibles.length > 0) {
          const filas = crucesVisibles.length + 1
          pdf.setFillColor(238, 242, 255); pdf.rect(M, y, CW, lineH * filas + 4, 'F')
          pdf.setDrawColor(199, 210, 254); pdf.setLineWidth(0.3)
          pdf.rect(M, y, CW, lineH * filas + 4, 'D')

          pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8); pdf.setTextColor(55, 48, 163)
          t('Comisiones pendientes pagadas en este recibo:', M + 3, y + lineH)

          let fy = y + lineH
          for (const c of crucesVisibles) {
            fy += lineH
            pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(67, 56, 202)
            t(`${c.mascota}${c.fecha ? ` (${c.fecha})` : ''}`, M + 3, fy)
            pdf.setFont('helvetica', 'bold'); pdf.setTextColor(180, 50, 0)
            t(`– ${fmt(c.monto)}`, W - M - 3, fy, { align: 'right' })
          }
          y += lineH * filas + 6

          pdf.setFillColor(224, 231, 255); pdf.rect(M, y, CW, lineH + 3, 'F')
          pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9.5); pdf.setTextColor(49, 46, 129)
          t('RECIBIDO DE LA VETERINARIA:', M + 3, y + lineH)
          t(fmt(Math.max(0, valorVetCobrar - cruceTotal)), W - M - 3, y + lineH, { align: 'right' })
          y += lineH + 8
        }
      } else {
        /* Recibo cliente: SOLO el valor del servicio.
           ⛔ Aquí NO va la comisión del aliado. Este PDF es el que se descarga y
           el que se le adjunta al propietario por WhatsApp, así que la caja
           naranja "Comision aliado: <clínica> — <monto> (<%>)" le mostraba a la
           familia lo que Camino al Cielo le reconoce a la clínica: un acuerdo
           entre las dos empresas. La familia paga el precio completo y la
           comisión se liquida aparte.
           El 17-sep-2026 se quitó la misma caja de la PANTALLA del recibo, pero
           quedó viva aquí: el técnico ya no la veía y el cliente sí. Se quita el
           21-sep-2026 por pedido de David. El desglose de comisión vive donde
           corresponde: en el recibo de VETERINARIA (rama de arriba). */
        drawBox('Valor del servicio', valorMostrar, M, y)
        y += 18
      }
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(80, 80, 80)
      t(`Medios de pago: ${mediosPagoTexto}`, M, y); y += 6
      y = hr(y)

      y = sec('ELEMENTOS', y)
      const items = [
        { label: 'Se toma huella', checked: form.toma_huella },
        { label: 'Se toma mechón de pelo', checked: form.toma_mechon },
        { label: 'Entrega de recordatorios básicos', checked: form.entrega_rec_basicos },
        { label: 'Confirmación de foto', checked: form.confirmacion_foto },
      ]
      items.forEach(item => {
        pdf.setDrawColor(item.checked ? 11 : 180, item.checked ? 29 : 180, item.checked ? 79 : 180)
        pdf.setLineWidth(0.35); pdf.rect(M, y - 3.2, 3.8, 3.8, 'D')
        if (item.checked) {
          pdf.setDrawColor(11, 29, 79); pdf.setLineWidth(0.7)
          pdf.line(M + 0.7, y - 1.2, M + 1.7, y + 0.1); pdf.line(M + 1.7, y + 0.1, M + 3.3, y - 2.8)
        }
        pdf.setFont('helvetica', item.checked ? 'bold' : 'normal'); pdf.setFontSize(9)
        pdf.setTextColor(item.checked ? 11 : 130, item.checked ? 29 : 130, item.checked ? 79 : 130)
        t(item.label, M + 6, y); y += 6
      })
      if (form.nombre_recibe) { y += 1; field('Recibido / firmado por', form.nombre_recibe, M, y, CW); y += 11 } else { y += 3 }

      if (form.observaciones?.trim()) {
        y = hr(y); y = sec('OBSERVACIONES', y)
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(50, 50, 50)
        const lines = pdf.splitTextToSize(form.observaciones, CW)
        pdf.text(lines, M, y); y += lines.length * 4.8 + 5
      }

      y = hr(y); y = sec('FIRMA DEL CLIENTE', y)
      if (firma) {
        pdf.setDrawColor(200, 210, 225); pdf.setLineWidth(0.3); pdf.setFillColor(250, 252, 255)
        pdf.rect(M, y, CW, 28, 'FD')
        pdf.addImage(firma, 'PNG', M + 5, y + 2, CW - 10, 24); y += 32
      } else {
        pdf.setDrawColor(200, 210, 225); pdf.setLineWidth(0.3)
        pdf.rect(M, y, CW, 22, 'D')
        pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(180, 180, 180)
        t('Sin firma registrada', W / 2, y + 13, { align: 'center' }); y += 26
      }

      // Nota de recibo temporal / factura electrónica (misma que pantalla y WhatsApp)
      if (y > 272) { pdf.addPage(); y = 20 }
      pdf.setFillColor(255, 249, 237); pdf.setDrawColor(253, 230, 138)
      pdf.setLineWidth(0.3); pdf.rect(M, y, CW, 8, 'FD')
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(146, 64, 14)
      t(EMPRESA.factura, W / 2, y + 5.2, { align: 'center' }); y += 12

      pdf.setFillColor(11, 29, 79); pdf.rect(0, 285, W, 12, 'F')
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7); pdf.setTextColor(176, 196, 228)
      t(`Técnico: ${tecnico?.nombre || ''} ${tecnico?.apellido || ''}  ·  Camino al Cielo  ·  contacto@caminoalcielo.com.co  ·  ${now.getFullYear()}`, W / 2, 292, { align: 'center' })

      const suffix = tipo === 'VETERINARIA' ? '_VET' : '_CLI'
      if (soloBlob) {
        return pdf.output('blob')
      }
      pdf.save(`Recibo_${form.mascota_nombre}_${form.numero_recibo}${suffix}.pdf`)
      return null
    } catch (e) {
      if (!soloBlob) alert('Error al generar PDF: ' + e.message)
      return null
    } finally {
      if (!soloBlob) setGenerando(false)
    }
  }

  // ── Bitácora de la mascota: se abre sola al guardar el recibo ─────────────
  // Una sola vez por mascota: si además se genera el recibo de la veterinaria
  // (segundo guardado del mismo servicio), no se vuelve a preguntar lo mismo.
  const bitacoraListaRef = useRef(false)
  function abrirBitacoraDeEsteRecibo() {
    if (bitacoraListaRef.current) return
    if (!servicioSel?.id) return
    marcarBitacoraPendiente(servicioSel.id)
    setBitacoraPend(true)
    setBitacoraHoja(true)
  }
  // Si esta mascota YA tenía una anotación del técnico, el modal tiene que
  // abrirse con ella: si arrancara vacío, guardar pisaría en silencio la nota
  // que ya estaba puesta sobre esa misma plata.
  async function abrirAjusteBitacora() {
    try {
      const { data } = await db.from('bitacora_ajustes_tecnico')
        .select('servicio_id, cobrado_sugerido, medios_sugeridos, reconocido_sugerido, nota')
        .eq('servicio_id', servicioSel.id).eq('tecnico_id', tecnico?.id || '').maybeSingle()
      setAjusteExistente(data || null)
    } catch (_) { setAjusteExistente(null) }
    setAjusteBitacora(true)
  }
  function cerrarBitacora({ encolado } = {}) {
    bitacoraListaRef.current = true
    limpiarBitacoraPendiente()
    setBitacoraPend(false)
    setBitacoraHoja(false)
    setAjusteBitacora(false)
    if (encolado) setBitacoraEncolada(true)
  }
  // Lo que el técnico tiene que confirmar: lo que quedó registrado en ESTE
  // recibo. El transporte no existe todavía (lo define el cuadre) → va en null
  // y la hoja no lo muestra, en vez de enseñar un cero que no es cierto.
  const datosBitacora = {
    servicioId: servicioSel?.id,
    reciboId:   reciboId || null,
    mascota:    svcData?.mascotas?.nombre || form.mascota_nombre || '—',
    ciudad:     svcData?.aliados?.nombre || null,
    plan:       svcData?.planes?.nombre || form.servicio || null,
    cobrado:    (pagoPendiente || esFacturacionMensual) ? 0 : totalMedios,
    efectivo:   (pagoPendiente || esFacturacionMensual) ? 0 : mediosPago
      .filter(m => String(m.metodo).toUpperCase() === 'EFECTIVO')
      .reduce((a, m) => a + (parseFloat(m.monto) || 0), 0),
    transporte: null,
  }

  // Cierra el recibo (vuelve a la tarjeta de recogida). La bitácora de la
  // mascota es la única puerta: si está sin responder, vuelve a abrirse.
  function cerrar() {
    if (bitacoraPend) {
      setBitacoraHoja(true)
      setErr('Responde la bitácora de esta mascota antes de salir.')
      return
    }
    if (onVolver) onVolver()
  }

  // `saltarGuardaVet` lo pone SOLO el botón de confirmación del modal de abajo,
  // cuando el técnico ya respondió que el número es el de la clínica.
  async function enviarPorWA(saltarGuardaVet = false) {
    if (!guardado) { setErr('Guarda el recibo primero.'); return }

    // ── Número y nombre del destinatario según tipo de recibo ──────────────
    let waDestino, nombreDestino, msgTipo
    if (tipoRecibo === 'VETERINARIA') {
      waDestino     = aliado?.whatsapp || aliado?.telefono
      nombreDestino = aliado?.contacto_nombre || aliado?.nombre || ''
      msgTipo       = 'VETERINARIA'
      if (!waDestino) { setErr('La veterinaria no tiene número de WhatsApp registrado.'); return }

      // ── Guarda de privacidad ───────────────────────────────────────────
      // El recibo de veterinaria enseña la comisión y el descuento, o sea la
      // negociación con la clínica. Si el número del aliado es EL MISMO que el
      // de la familia, no hay forma de saber de quién es ese teléfono: puede
      // ser la clínica (a la familia le registraron el número de la vet, que es
      // lo normal cuando la clínica lleva la mascota) o puede ser el celular de
      // la familia mal cargado en la ficha del aliado. En el segundo caso le
      // estaríamos mandando a la familia lo que le cobramos a la clínica.
      //
      // Medido el 17-sep-2026: pasa en 174 de los 708 recibos de veterinaria de
      // los últimos 90 días (94 números distintos). Bloquearlo del todo sería
      // frenar una cuarta parte de los envíos —muchos son legítimos, la
      // "familia" ES la clínica—, así que se PREGUNTA en vez de prohibir.
      if (!saltarGuardaVet && mismoCelular(waDestino, cliente?.whatsapp || cliente?.telefono)) {
        setErr('')
        setConfirmarEnvioVet({
          destino: waDestino,
          clinica: aliado?.nombre || 'la veterinaria',
          familia: `${cliente?.nombre || ''} ${cliente?.apellido || ''}`.trim() || form.propietario || 'la familia',
        })
        return
      }
    } else {
      waDestino     = cliente?.whatsapp || cliente?.telefono
      nombreDestino = form.propietario
      msgTipo       = 'CLIENTE'
      if (!waDestino) { setErr('El cliente no tiene número de WhatsApp registrado.'); return }
    }

    // ── Mensaje según tipo ─────────────────────────────────────────────────
    let msg
    if (msgTipo === 'CLIENTE') {
      msg = [
        `*Recibo de servicio — Camino al Cielo 🐾*`,
        ``,
        `Estimado/a *${form.propietario}*, adjuntamos el recibo de servicio para *${form.mascota_nombre}*.`,
        ``,
        `📋 No. recibo: ${form.numero_recibo}`,
        `📅 Fecha: ${form.fecha}`,
        `🐾 Mascota: ${form.mascota_nombre}`,
        `📦 Plan: ${form.servicio}`,
        `💰 Valor del servicio: ${fmt(precioServicio)}`,
        ``,
        `ℹ️ ${EMPRESA.factura}`,
        ``,
        `Gracias por confiar en nosotros 🙏`,
        `_Camino al Cielo · contacto@caminoalcielo.com.co_`,
      ].join('\n')
    } else {
      const mediosTxt = mediosPago
        .filter(m => parseFloat(m.monto) > 0)
        .map(m => {
          let t = `• ${m.metodo}: ${fmt(parseFloat(m.monto)||0)}`
          if (m.referencia) t += ` (Ref: ${m.referencia})`
          return t
        }).join('\n') || '—'
      msg = [
        `*Recibo aliado — Camino al Cielo*`,
        ``,
        `Estimados, adjuntamos el recibo correspondiente al servicio de *${form.mascota_nombre}*.`,
        ``,
        `📋 No. recibo: ${form.numero_recibo}-VET`,
        `📅 Fecha: ${form.fecha}`,
        `📦 Plan: ${form.servicio}`,
        ``,
        ...(descuentoInmediatoVet ? [
          `💵 Precio bruto: ${fmt(precioServicio)}`,
          `🔄 Comisión (${comisionPct}%): -${fmt(comisionMonto)}`,
        ] : [
          `💵 Valor del servicio: ${fmt(precioServicio)}`,
          ...(comisionManual > 0 ? [`ℹ️ Comisión ${comisionManualPct}% (${fmt(comisionManual)}) — se gestiona por separado`] : []),
        ]),
        `✅ *Total a cobrar: ${fmt(valorVetCobrar)}*`,
        // Las comisiones viejas que se les pagaron en este cobro (migr. 166):
        // es la constancia que la veterinaria pidió, así que va en el mensaje.
        ...(crucesVisibles.length > 0 ? [
          ``,
          `🤝 *Comisiones pendientes pagadas en este recibo:*`,
          ...crucesVisibles.map(c => `• ${c.mascota}: -${fmt(c.monto)}`),
          `💙 *Recibido de la veterinaria: ${fmt(Math.max(0, valorVetCobrar - cruceTotal))}*`,
        ] : []),
        ``,
        `Medios de pago recibidos:\n${mediosTxt}`,
        ``,
        `ℹ️ ${EMPRESA.factura}`,
        ``,
        `_Camino al Cielo · contacto@caminoalcielo.com.co_`,
      ].join('\n')
    }

    setGenerando(true)
    setErr('')
    try {
      // 1. Generar PDF como blob
      const pdfBlob = await descargarPDF(tipoRecibo, true)
      let pdfUrl = null

      // 2. Subir a Supabase Storage para obtener URL pública
      if (pdfBlob) {
        try {
          const suffix   = tipoRecibo === 'VETERINARIA' ? '_VET' : '_CLI'
          const fileName = `recibos/${servicioSel.id}/${form.numero_recibo}${suffix}_${Date.now()}.pdf`
          const { data: up, error: upErr } = await db.storage
            .from('evidencias')
            .upload(fileName, pdfBlob, { upsert: true, contentType: 'application/pdf' })
          if (!upErr && up) {
            const { data: { publicUrl } } = db.storage.from('evidencias').getPublicUrl(up.path)
            pdfUrl = publicUrl
          }
        } catch (_) { /* si falla el upload, enviamos solo el texto */ }
      }

      // 3. Enviar por el transporte operativo de Orbit.
      // `publico` decide la LÍNEA emisora: el recibo de la clínica sale por la
      // línea de veterinarias y el del propietario por la de familias. Va el
      // público y no el número de línea — esa correspondencia la resuelve el
      // servidor contra `agente_wa`.
      await enviarWhatsApp({
        telefono:    waDestino,
        nombre:      nombreDestino,
        mensaje:     msg,
        pdfUrl,
        pdfFilename: `Recibo ${form.numero_recibo}${tipoRecibo === 'VETERINARIA' ? '-VET' : ''}.pdf`,
        tipoDocumento: 'RECIBO',
        referencia: `${form.numero_recibo}${tipoRecibo === 'VETERINARIA' ? '-VET' : ''}`,
        mascota: form.mascota_nombre,
        publico: tipoRecibo === 'VETERINARIA' ? 'VETERINARIA' : 'CLIENTE',
      })
      alert(
        `Recibo enviado por WhatsApp${pdfUrl ? ' con PDF adjunto' : ''} a ${waDestino} ` +
        `desde la línea de ${tipoRecibo === 'VETERINARIA' ? 'veterinarias' : 'familias'}.`
      )
    } catch (e) {
      setErr('Error al enviar: ' + (e.message || e))
    } finally {
      setGenerando(false)
    }
  }

  // ── Pantalla LIVIANA de carga de comprobante ──────────────────────────────
  // Mientras se sube, desmontamos el preview/firma/datos del recibo (pantalla
  // pesada). En celulares con poca RAM, abrir el selector de fotos desde la
  // pantalla pesada hacía que Android matara la PWA al cerrarse el selector
  // (OOM) y la imagen se perdía antes de llegar al código. Liviana = sobrevive,
  // igual que la pantalla de recogida. El técnico entra aquí ANTES de abrir el
  // selector, así la pantalla pesada ya está desmontada cuando se abre.
  if (comproOverlay !== null) {
    const m = mediosPago[comproOverlay] || {}
    // Al elegir el archivo: PRIMERO lo respaldamos en IndexedDB (todavía en esta
    // pantalla liviana), y SOLO DESPUÉS volvemos al recibo y subimos en segundo
    // plano. Clave anti-reinicio: en celulares con poca RAM, Android mata la PWA
    // justo al volver del selector (pasa igual con foto o PDF). Si el archivo ya
    // quedó en el stash ANTES del render pesado, al reabrir el recibo la subida
    // se reanuda sola con ese archivo — el técnico NO tiene que elegirlo de nuevo.
    const alElegir = async e => {
      const file = e.target.files?.[0]
      limpiarPickerAbierto()
      if (!file) { setComproOverlay(null); return }
      // Validación liviana (no decodifica la imagen): rechaza HEIC/tamaño antes de respaldar
      const val = validarArchivo(file, { permitirPdf: true })
      if (val.error) { setErr(val.error); setComproOverlay(null); return }
      const idx = comproOverlay
      await stashPut(`recibo_${servicioSel.id}_${idx}`, file)
      setComproOverlay(null)
      // recuperado:true → subirComprobante no vuelve a guardar en el stash (ya está)
      subirComprobante(idx, file, { recuperado: true })
    }
    return (
      <div ref={topRef} className="min-h-[55vh] flex flex-col">
        <input type="file" accept="image/*,application/pdf"
          ref={el => uploadRefs.current[comproOverlay] = el}
          className="hidden" onChange={alElegir} />
        <input type="file" accept="image/*" capture="environment"
          ref={el => comproCamRefs.current[comproOverlay] = el}
          className="hidden" onChange={alElegir} />

        <button onClick={() => setComproOverlay(null)}
          className="text-[12px] font-semibold text-gray-500 mb-4 self-start">
          ← Volver al recibo
        </button>
        <div className="text-[14px] font-bold text-gray-800 mb-1">Subir comprobante de pago</div>
        <div className="text-[11px] text-gray-400 mb-6">{m.metodo} · {fmt(parseFloat(m.monto) || 0)}</div>

        <div className="grid grid-cols-2 gap-3">
          <button onClick={() => { marcarPickerAbierto(); uploadRefs.current[comproOverlay]?.click() }}
            className="py-8 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2 active:scale-98"
            style={{ borderColor: '#FDE68A', background: '#FFFBEB' }}>
            <span className="text-3xl">🖼</span>
            <span className="text-[13px] font-semibold" style={{ color: '#92400E' }}>Galería / PDF</span>
            <span className="text-[10px] font-bold text-green-700">Recomendado</span>
          </button>
          <button onClick={() => { marcarPickerAbierto(); comproCamRefs.current[comproOverlay]?.click() }}
            className="py-8 rounded-2xl border-2 border-dashed flex flex-col items-center gap-2 active:scale-98"
            style={{ borderColor: '#E5E7EB', background: '#FAFAFA' }}>
            <Camera size={28} className="text-gray-400" />
            <span className="text-[13px] font-semibold text-gray-600">Cámara</span>
          </button>
        </div>
        <p className="text-[11px] text-gray-500 mt-4 leading-snug">
          Elige la foto o el PDF y <strong>vuelves al recibo</strong>: el comprobante se sube solo.
          Si tienes poca señal puede tardar unos segundos; no necesitas esperar aquí.
        </p>
      </div>
    )
  }

  return (
    <div ref={topRef}>
      {/* Aviso FIJO del estado del comprobante — visible sin importar el scroll */}
      {comproFlash && (
        <div className="fixed left-1/2 -translate-x-1/2 top-3 z-50 w-[92%] max-w-md px-4 py-3 rounded-2xl shadow-lg flex items-center gap-3"
          style={{
            background: comproFlash.tipo === 'ok' ? '#DCFCE7' : comproFlash.tipo === 'err' ? '#FEE2E2' : '#DBEAFE',
            border: `1.5px solid ${comproFlash.tipo === 'ok' ? '#86EFAC' : comproFlash.tipo === 'err' ? '#FECACA' : '#BFDBFE'}`,
          }}>
          {comproFlash.tipo === 'subiendo'
            ? <div className="spinner flex-shrink-0" style={{ width: 20, height: 20 }} />
            : comproFlash.tipo === 'ok'
              ? <Check size={20} style={{ color: '#16A34A' }} className="flex-shrink-0" />
              : <AlertCircle size={20} style={{ color: '#DC2626' }} className="flex-shrink-0" />}
          <span className="text-[13px] font-bold flex-1"
            style={{ color: comproFlash.tipo === 'ok' ? '#166534' : comproFlash.tipo === 'err' ? '#991B1B' : '#1E40AF' }}>
            {comproFlash.msg}
          </span>
          {comproFlash.tipo !== 'subiendo' && (
            <button onClick={() => setComproFlash(null)} className="p-0.5 flex-shrink-0"
              style={{ color: comproFlash.tipo === 'ok' ? '#166534' : '#991B1B' }}>
              <X size={16} />
            </button>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 mb-4">
        <span className="text-[13px] font-bold text-gray-800">
          📄 Recibo — {form.mascota_nombre}
        </span>
        {guardado && (
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full ml-auto"
            style={{ background: '#D1FAE5', color: '#065F46' }}>
            ✓ Guardado
          </span>
        )}
      </div>

      {/* El servicio dice "comisión ya descontada" pero trae el precio completo.
          El recibo NO infla el valor (ver precioOriginal), pero el técnico tiene
          que saber que el dato viene torcido antes de cobrar. */}
      {valorYaEsBruto && (
        <div className="mb-3 px-3 py-2.5 rounded-xl text-[11px] leading-relaxed"
          style={{ background: '#FEF3C7', border: '1.5px solid #FCD34D', color: '#78350F' }}>
          <span className="font-bold">⚠️ Revisa el valor con coordinación.</span> Este servicio
          tiene la comisión de la veterinaria marcada como ya descontada, pero el valor guardado
          ({fmt(svcData.valor_total || 0)}) es el precio completo. Se está cobrando ese valor tal
          cual, <b>sin sumarle la comisión</b>. Si el cobro no cuadra, avisa antes de guardar.
        </div>
      )}

      {/* Selector tipo de recibo — se oculta tras guardar */}
      {!tipoFijado ? (
        <div className="flex gap-2 mb-3">
          {[
            { key: 'CLIENTE',     label: '📄 Para el cliente',    desc: `Valor total: ${fmt(precioServicio)}` },
            ...(aliado ? [{ key: 'VETERINARIA', label: '🏥 Para veterinaria', desc: `Cobrar: ${fmt(valorVetCobrar)}` }] : []),
          ].map(op => (
            <button key={op.key} onClick={() => cambiarTipo(op.key)}
              className="flex-1 py-2.5 px-3 rounded-xl border-2 text-left transition-all active:scale-98"
              style={{
                borderColor: tipoRecibo === op.key ? '#1A5CD8' : '#E5E7EB',
                background:  tipoRecibo === op.key ? '#EEF3FB' : '#FAFAFA',
              }}>
              <div className="text-[12px] font-bold" style={{ color: tipoRecibo === op.key ? '#1A5CD8' : '#374151' }}>{op.label}</div>
              <div className="text-[10px] text-gray-400 mt-0.5">{op.desc}</div>
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl mb-3 text-[12px] font-semibold"
          style={{ background: '#EEF3FB', color: '#1A5CD8', border: '1.5px solid #BFDBFE' }}>
          {tipoRecibo === 'VETERINARIA' ? '🏥 Recibo veterinaria' : '📄 Recibo cliente'}
          <span className="ml-auto text-[10px] text-blue-400">Generado ✓</span>
        </div>
      )}

      {/* Eutanasia: la decisión que impide el doble cobro. Sin valor por
          defecto y sin poder guardar hasta tocarla — el doctor cobra la suya
          muy seguido y nadie se enteraba. */}
      {eutanasiaPendiente && (
        <div className="rounded-2xl mb-4 overflow-hidden"
          style={{ border: `1.5px solid ${eutanasiaCobro ? '#FECDD3' : '#FDA4AF'}` }}>
          <div className="px-4 py-2.5" style={{ background: '#FFF1F2' }}>
            <div className="text-[12px] font-bold text-[#9F1239] mb-0.5">
              🕊️ ¿Quién cobró la eutanasia? — {fmt(valorEutanasia)}
            </div>
            <div className="text-[10px] text-[#9F1239]/80 leading-snug">
              {eutanasia?.veterinarios?.nombre ? `Doctor: ${eutanasia.veterinarios.nombre}. ` : ''}
              Pregúntale a la familia. Si ya se la pagó al doctor, no la vuelvas a cobrar.
            </div>
          </div>
          <div className="px-3 py-3 bg-white flex gap-2">
            {[
              { key: 'TECNICO',     titulo: 'La cobro yo',          pie: 'Va dentro de este recibo' },
              { key: 'VETERINARIO', titulo: 'Ya la cobró el doctor', pie: 'Sale del valor a cobrar' },
            ].map(op => {
              const activo = eutanasiaCobro === op.key
              return (
                <button key={op.key} type="button"
                  onClick={() => { setEutanasiaCobro(op.key); sincronizarPrellenado({ eutanasiaCobro: op.key, adicionalesExcluidos: montoExcluido }) }}
                  className="flex-1 py-2.5 px-3 rounded-xl border-2 text-left transition-all active:scale-98"
                  style={{
                    borderColor: activo ? '#E11D48' : '#E5E7EB',
                    background:  activo ? '#FFF1F2' : '#FAFAFA',
                  }}>
                  <div className="text-[12px] font-bold" style={{ color: activo ? '#9F1239' : '#374151' }}>
                    {activo ? '✓ ' : ''}{op.titulo}
                  </div>
                  <div className="text-[10px] text-gray-400 mt-0.5">{op.pie}</div>
                </button>
              )
            })}
          </div>
          {!eutanasiaCobro && (
            <div className="px-4 py-2 text-[11px] font-semibold"
              style={{ background: '#FFE4E6', color: '#9F1239' }}>
              Elige una para poder guardar el recibo.
            </div>
          )}
          {eutanasiaCobro === 'VETERINARIO' && (
            <div className="px-4 py-2.5 flex items-center justify-between" style={{ background: '#FEF3C7' }}>
              <span className="text-[11px] font-semibold text-[#92400E] leading-snug">
                No la cobras tú<br />
                <span className="font-normal text-[10px]">Sale del valor del servicio: esa plata es del doctor</span>
              </span>
              <span className="text-[14px] font-extrabold text-[#92400E] tabular-nums">−{fmt(valorEutanasia)}</span>
            </div>
          )}
        </div>
      )}

      {/* Recibo reabierto o eutanasia ya resuelta: se muestra, no se re-decide. */}
      {!eutanasiaPendiente && eutanasiaDecidida && valorEutanasia >= 0 && eutanasia && (
        <div className="mb-4 px-4 py-2.5 rounded-xl text-[11px] font-semibold"
          style={{ background: '#FFF1F2', border: '1.5px solid #FECDD3', color: '#9F1239' }}>
          🕊️ Eutanasia {eutanasia.valor != null ? `(${fmt(eutanasia.valor)}) ` : ''}
          {eutanasiaDecidida === 'VETERINARIO'
            ? '— la cobró el doctor, ya salió del valor del servicio.'
            : '— la cobró el técnico dentro de este servicio.'}
        </div>
      )}

      {/* Qué se cobra en ESTE recibo. Solo aparece si el servicio lleva
          adicionales vendidos aparte del plan: si no, no hay nada que marcar. */}
      {adicionales.length > 0 && (
        <div className="rounded-2xl mb-4 overflow-hidden" style={{ border: '1.5px solid #BFDBFE' }}>
          <div className="px-4 py-2.5" style={{ background: '#EFF6FF' }}>
            <div className="text-[11px] font-bold text-[#1E40AF] mb-0.5">¿Qué vas a cobrar en este recibo?</div>
            <div className="text-[10px] text-[#1E40AF]/70 leading-snug">
              Desmarca lo que no cobras aquí — por ejemplo, adicionales que paga el propietario
              y no la veterinaria. Lo desmarcado no se pierde: queda pendiente de cobro.
            </div>
          </div>
          <div className="px-4 py-2 bg-white">
            <div className="flex items-center justify-between py-2 border-b" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
              <span className="text-[12px] font-semibold text-gray-700">
                Plan{plan?.nombre ? ` · ${plan.nombre}` : ''}
                <span className="block text-[10px] font-normal text-gray-400">Siempre va en el recibo</span>
              </span>
              <span className="text-[12px] font-bold text-gray-900 tabular-nums">
                {fmt(Math.max(0, precioServicio - adicionales.reduce((s, a) => s + (parseFloat(a.precio_cobrado) || 0), 0)))}
              </span>
            </div>
            {adicionales.map(a => {
              const marcado = !adicExcluidos.has(a.id)
              return (
                <button key={a.id} type="button" onClick={() => alternarAdicional(a.id)}
                  className="w-full flex items-center gap-3 py-2.5 border-b last:border-0 text-left active:scale-[0.99]"
                  style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
                  <span className="w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 transition-colors"
                    style={{ background: marcado ? '#1A5CD8' : '#fff', border: `1.5px solid ${marcado ? '#1A5CD8' : '#CBD5E1'}` }}>
                    {marcado && <Check size={13} color="#fff" />}
                  </span>
                  <span className={`flex-1 text-[12px] ${marcado ? 'text-gray-800' : 'text-gray-400 line-through'}`}>
                    {a.recordatorios?.nombre || 'Adicional'}
                    {a.cantidad > 1 ? ` ×${a.cantidad}` : ''}
                  </span>
                  <span className={`text-[12px] font-bold tabular-nums ${marcado ? 'text-gray-900' : 'text-gray-300 line-through'}`}>
                    {fmt(parseFloat(a.precio_cobrado) || 0)}
                  </span>
                </button>
              )
            })}
          </div>
          {montoExcluido > 0 && (
            <div className="px-4 py-2.5 flex items-center justify-between" style={{ background: '#FEF3C7' }}>
              <span className="text-[11px] font-semibold text-[#92400E] leading-snug">
                No se cobra aquí — lo paga el propietario<br />
                <span className="font-normal text-[10px]">Queda pendiente en la cartera</span>
              </span>
              <span className="text-[14px] font-extrabold text-[#92400E] tabular-nums">{fmt(montoExcluido)}</span>
            </div>
          )}
        </div>
      )}

      {/* Configurar comisión — solo visible para vet */}
      {tipoRecibo === 'VETERINARIA' && aliado && (
        <div className="rounded-2xl mb-4 overflow-hidden"
          style={{ border: '1.5px solid #FDE68A' }}>
          {descuentoInmediatoVet ? (
            /* DESCUENTO_INMEDIATO: desglose completo con deducción */
            <>
              <div className="px-4 py-2.5" style={{ background: '#FFF3DC' }}>
                <div className="text-[11px] font-bold text-amber-800 mb-2">Desglose comisión del aliado</div>
                <div className="flex justify-between text-[12px] mb-1">
                  <span className="text-amber-700">Precio bruto del servicio</span>
                  <span className="font-bold text-gray-900">{fmt(precioServicio)}</span>
                </div>
                <div className="flex items-center justify-between text-[12px] mb-1">
                  <span className="text-amber-700">Comisión aliado <span className="text-amber-500">(sobre plan {fmt(valorPlanBase)})</span></span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-red-600 font-bold">– {fmt(comisionMonto)}</span>
                    <div className="flex items-center gap-1 ml-2">
                      <input
                        type="number" min={0} max={100} step={0.5}
                        value={comisionPct}
                        onChange={e => setComisionPct(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
                        className="w-14 text-center px-1 py-0.5 rounded-lg border text-[12px] font-bold outline-none"
                        style={{ borderColor: '#F59E0B', color: '#92400E' }}
                      />
                      <span className="text-[11px] font-bold text-amber-700">%</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex justify-between px-4 py-2.5" style={{ background: '#FEF08A' }}>
                <span className="text-[13px] font-bold text-amber-900">Total a cobrar</span>
                <span className="text-[16px] font-extrabold text-amber-900">{fmt(valorVetCobrar)}</span>
              </div>
            </>
          ) : (
            /* CREDITO_ACUMULADO / FACTURACION_MENSUAL: aliado paga precio completo */
            <>
              <div className="px-4 py-2.5" style={{ background: '#FFF3DC' }}>
                <div className="text-[11px] font-bold text-amber-800 mb-1">Recibo veterinaria / aliado</div>
                <div className="flex justify-between text-[12px]">
                  <span className="text-amber-700">Valor del servicio</span>
                  <span className="font-bold text-gray-900">{fmt(precioServicio)}</span>
                </div>
                {comisionManual > 0 && (
                  <div className="text-[10px] text-amber-600 mt-1">
                    Comisión {comisionManualPct}% ({fmt(comisionManual)}) — se gestiona por separado
                  </div>
                )}
              </div>
              <div className="flex justify-between px-4 py-2.5" style={{ background: '#FEF08A' }}>
                <span className="text-[13px] font-bold text-amber-900">Total a cobrar</span>
                <span className="text-[16px] font-extrabold text-amber-900">{fmt(valorVetCobrar)}</span>
              </div>
              <div className="px-4 py-2 text-[10px] text-amber-700" style={{ background: '#FFFBEB' }}>
                Modalidad <strong>{modalidad.replace(/_/g, ' ')}</strong> — la comisión se liquida aparte, el aliado paga el precio completo aquí.
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Comisiones viejas que la vet pide que le paguen hoy (migr. 166) ──
          Opcional: solo se marca si la veterinaria lo pide. Lo marcado se le
          descuenta de lo que paga hoy y queda pagado en el sistema — no es una
          nota suelta: baja la comisión pendiente de esa mascota. */}
      {tipoRecibo === 'VETERINARIA' && aliado
        && (crucesVisibles.length > 0 || (puedeCruzarComision && (comisPend || []).length > 0)) && (
        <div className="rounded-2xl mb-4 overflow-hidden" style={{ border: '1.5px solid #C7D2FE' }}>
          <div className="px-4 py-2.5" style={{ background: '#EEF2FF' }}>
            <div className="text-[12px] font-bold text-[#3730A3]">
              🤝 Comisiones pendientes de {aliado.nombre}
            </div>
            <div className="text-[10px] text-[#4338CA] opacity-80 leading-snug mt-0.5">
              {puedeCruzarComision
                ? 'Opcional. Márcalas SOLO si la veterinaria pide que se le paguen ahora: se le descuentan de lo que paga hoy.'
                : 'Se le pagaron dentro de este recibo.'}
            </div>
          </div>

          <div className="bg-white divide-y" style={{ borderColor: '#EEF2FF' }}>
            {(puedeCruzarComision ? (comisPend || []) : crucesVisibles).map(c => {
              const marcada = puedeCruzarComision ? comisSel.has(c.id) : true
              const cruce   = crucesVisibles.find(x => x.id === c.id)
              const fechaTxt = c.fecha
                ? parseDate(c.fecha).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })
                : ''
              return (
                <button key={c.id} type="button"
                  disabled={!puedeCruzarComision}
                  onClick={() => setComisSel(prev => {
                    const n = new Set(prev)
                    n.has(c.id) ? n.delete(c.id) : n.add(c.id)
                    return n
                  })}
                  className="w-full flex items-center gap-2.5 px-4 py-2.5 text-left active:bg-[#F8FAFF] disabled:opacity-100">
                  <span className="w-4 h-4 rounded-[5px] border-2 flex items-center justify-center flex-shrink-0"
                    style={{
                      borderColor: marcada ? '#4F46E5' : '#CBD5E1',
                      background:  marcada ? '#4F46E5' : '#fff',
                    }}>
                    {marcada && <Check size={11} color="#fff" strokeWidth={3} />}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[12px] font-semibold text-gray-900 truncate">{c.mascota}</span>
                    <span className="block text-[10px] text-gray-400">{fechaTxt}</span>
                  </span>
                  <span className="text-[13px] font-bold tabular-nums flex-shrink-0"
                    style={{ color: marcada ? '#3730A3' : '#6B7280' }}>
                    {fmt(cruce ? cruce.monto : (c.pendiente ?? c.monto))}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Una comisión más grande que el cobro del día se cruza a medias: el
              resto sigue pendiente y hay que decirlo aquí, no en el cuadre. */}
          {crucesVisibles.filter(c => c.parcial).map(c => (
            <div key={`p-${c.id}`} className="px-4 py-2 text-[10px] leading-snug"
              style={{ background: '#FEF3C7', color: '#92400E' }}>
              De {c.mascota} solo alcanza a cruzarse {fmt(c.monto)}: quedan{' '}
              <b>{fmt(Math.max(0, (c.pendiente || 0) - c.monto))}</b> pendientes para la próxima vez.
            </div>
          ))}

          {cruceTotal > 0 && (
            <div className="px-4 py-2.5" style={{ background: '#E0E7FF' }}>
              <div className="flex justify-between text-[12px] mb-1">
                <span className="text-[#3730A3]">Total a cobrar</span>
                <span className="font-bold text-gray-900 tabular-nums">{fmt(valorVetCobrar)}</span>
              </div>
              <div className="flex justify-between text-[12px] mb-1">
                <span className="text-[#3730A3]">Comisiones pendientes pagadas</span>
                <span className="font-bold text-red-600 tabular-nums">– {fmt(cruceTotal)}</span>
              </div>
              <div className="flex justify-between text-[13px] pt-1 border-t" style={{ borderColor: '#C7D2FE' }}>
                <span className="font-bold text-[#312E81]">Recibes de la veterinaria</span>
                <span className="font-extrabold text-[#312E81] tabular-nums">{fmt(Math.max(0, valorVetCobrar - cruceTotal))}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Datos recibo preview */}
      <div style={{
        background: '#ffffff', padding: '16px', borderRadius: '16px',
        border: '1px solid #F3F4F6', boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
        marginBottom: '14px', fontFamily: 'system-ui, sans-serif',
      }}>
        {/* Encabezado */}
        <div style={{ textAlign: 'center', marginBottom: '12px', paddingBottom: '10px', borderBottom: '2px solid #0B1D4F' }}>
          <div style={{ fontWeight: 'bold', fontSize: '15px', color: '#0B1D4F' }}>CAMINO AL CIELO</div>
          <div style={{ fontSize: '10px', color: '#6B7280' }}>Funeraria para mascotas · Bogotá</div>
          <div style={{ fontSize: '9px', fontWeight: '700', color: '#C4A87A', marginTop: '2px' }}>
            {tipoRecibo === 'VETERINARIA' ? 'RECIBO VETERINARIA / ALIADO' : 'RECIBO DE SERVICIO — CLIENTE'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '6px', fontSize: '10px', color: '#6B7280' }}>
            <span>No. <strong style={{ color: '#0B1D4F' }}>{form.numero_recibo}{tipoRecibo === 'VETERINARIA' ? '-VET' : ''}</strong></span>
            <span>{form.fecha} · {form.hora}</span>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: '12px', rowGap: '6px', marginBottom: '10px', fontSize: '11px' }}>
          {/* Datos de la mascota, del propietario y del plan: se MUESTRAN, no se
              editan. Salen del servicio (CAMPOS_DEL_SERVICIO) y el recibo es el
              documento que ve la familia: si el técnico los reescribe aquí, el
              PDF y el WhatsApp dicen algo distinto de lo que hay en Orbit y no
              queda rastro del cambio. Si están mal, los corrige el coordinador
              en el servicio y el recibo los toma al reabrirlo. */}
          <RField label="Mascota" value={form.mascota_nombre} soloLectura />
          <RField label="Especie" value={form.especie} soloLectura />
          <RField label="Propietario" value={form.propietario} soloLectura span2 />
          {tipoRecibo !== 'VETERINARIA' && <RField label="Teléfono" value={form.telefono} soloLectura />}
          <RField label="Plan" value={form.servicio} soloLectura span2 />
        </div>

        {/* Cajas de valor */}
        {tipoRecibo === 'VETERINARIA' ? (
          /* Desglose comisión para vet */
          <div style={{ marginBottom: '10px', border: '1.5px solid #FDE68A', borderRadius: '10px', overflow: 'hidden', background: '#FFFBEB' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 10px', borderBottom: '1px solid #FDE68A' }}>
              <span style={{ fontSize: '11px', color: '#92400E' }}>Precio del servicio</span>
              <span style={{ fontSize: '13px', fontWeight: '700', color: '#0B1D4F' }}>{fmt(precioServicio)}</span>
            </div>
            {/* DESCUENTO_INMEDIATO: muestra deducción; CREDITO/FACTURACION: muestra comisión informativa */}
            {descuentoInmediatoVet ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 10px', borderBottom: '1px solid #FDE68A' }}>
                  <span style={{ fontSize: '11px', color: '#92400E' }}>Comisión aliado ({comisionPct}% del plan {fmt(valorPlanBase)})</span>
                  <span style={{ fontSize: '13px', fontWeight: '700', color: '#DC2626' }}>– {fmt(comisionMonto)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: '#FEF08A' }}>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#92400E' }}>Total a cobrar</span>
                  <span style={{ fontSize: '16px', fontWeight: '800', color: '#92400E' }}>{fmt(valorVet)}</span>
                </div>
              </>
            ) : (
              <>
                {comisionManual > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 10px', borderBottom: '1px solid #FDE68A' }}>
                    <span style={{ fontSize: '11px', color: '#92400E' }}>Comisión aliado ({comisionManualPct}%) — se factura aparte</span>
                    <span style={{ fontSize: '12px', fontWeight: '700', color: '#92400E' }}>{fmt(comisionManual)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: '#FEF08A' }}>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#92400E' }}>Total a cobrar al aliado</span>
                  <span style={{ fontSize: '16px', fontWeight: '800', color: '#92400E' }}>{fmt(precioServicio)}</span>
                </div>
              </>
            )}
            {/* La constancia de que se le pagó su comisión vieja va en el recibo
                que se queda la veterinaria: es su comprobante (migr. 166). */}
            {crucesVisibles.map(c => (
              <div key={`pv-${c.id}`} style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 10px', borderTop: '1px solid #FDE68A', background: '#EEF2FF' }}>
                <span style={{ fontSize: '10px', color: '#3730A3' }}>Comisión pendiente pagada — {c.mascota}</span>
                <span style={{ fontSize: '12px', fontWeight: '700', color: '#DC2626' }}>– {fmt(c.monto)}</span>
              </div>
            ))}
            {cruceTotal > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', background: '#E0E7FF' }}>
                <span style={{ fontSize: '12px', fontWeight: '700', color: '#312E81' }}>Recibido de la veterinaria</span>
                <span style={{ fontSize: '16px', fontWeight: '800', color: '#312E81' }}>{fmt(Math.max(0, valorVetCobrar - cruceTotal))}</span>
              </div>
            )}
          </div>
        ) : (
          /* Recibo cliente: SOLO el valor del servicio.
             ⛔ Aquí NO va la comisión del aliado. Esta pantalla es el recibo que
             el técnico tiene abierto FRENTE A LA FAMILIA mientras cobra, y lo que
             Camino al Cielo le reconoce a la clínica es un acuerdo entre las dos
             empresas: el cliente paga el precio completo y la comisión se liquida
             aparte. Había una caja naranja "Comision aliado registrada" con el
             monto y el porcentaje; se quitó el 17-sep-2026 por pedido de David
             (aparecía en 23 servicios). El desglose de comisión vive donde
             corresponde: en el recibo de VETERINARIA, arriba. */
          <div style={{ marginBottom: '10px' }}>
            <div style={{ border: '1.5px solid #C4A87A', borderRadius: '8px', padding: '8px 12px', textAlign: 'center', background: '#FFFDF8' }}>
              <div style={{ fontSize: '8px', fontWeight: '700', color: '#8C6C3C', textTransform: 'uppercase', marginBottom: '2px' }}>Valor del servicio</div>
              <div style={{ fontSize: '18px', fontWeight: '800', color: '#0B1D4F' }}>{fmt(precioServicio)}</div>
            </div>
          </div>
        )}

        <div style={{ marginBottom: '10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <RCheck label="Se toma huella" checked={form.toma_huella} onChange={v => f('toma_huella',v)} />
          <RCheck label="Se toma mechón de pelo" checked={form.toma_mechon} onChange={v => f('toma_mechon',v)} />
          <RCheck label="Entrega de recordatorios básicos" checked={form.entrega_rec_basicos} onChange={v => f('entrega_rec_basicos',v)} />
          <RCheck label="Confirmación de foto" checked={form.confirmacion_foto} onChange={v => f('confirmacion_foto',v)} />
        </div>
        {(form.toma_huella || form.toma_mechon || form.entrega_rec_basicos) && (
          <div style={{ marginBottom: '10px' }}>
            <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#9CA3AF', textTransform: 'uppercase', marginBottom: '4px' }}>Recibido por</div>
            <input type="text" value={form.nombre_recibe} onChange={e => f('nombre_recibe', e.target.value)}
              placeholder="Nombre completo…"
              style={{ width: '100%', padding: '6px 10px', borderRadius: '8px', border: '1px solid #E5E7EB', background: '#FAFAFA', fontSize: '11px', outline: 'none', boxSizing: 'border-box' }} />
          </div>
        )}
        <div style={{ marginBottom: '10px' }}>
          <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#9CA3AF', textTransform: 'uppercase', marginBottom: '4px' }}>Observaciones</div>
          <textarea value={form.observaciones} onChange={e => f('observaciones', e.target.value)}
            placeholder="Observaciones, novedades…" rows={2}
            style={{ width: '100%', padding: '6px 10px', borderRadius: '8px', border: '1px solid #E5E7EB', background: '#FAFAFA', fontSize: '11px', outline: 'none', resize: 'none', boxSizing: 'border-box' }} />
        </div>
        <SignaturePad onSigned={setFirma} firmaDataUrl={firma} />
        {/* Misma nota en las tres superficies: pantalla, PDF y WhatsApp */}
        <div style={{ marginTop: '10px', padding: '6px 10px', borderRadius: '8px', background: '#FFF9ED', border: '1px solid #FDE68A', fontSize: '10px', color: '#92400E', textAlign: 'center' }}>
          {EMPRESA.factura}
        </div>
        <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid #E5E7EB', fontSize: '9px', color: '#9CA3AF', textAlign: 'center' }}>
          Técnico: {tecnico?.nombre} {tecnico?.apellido} · Camino al Cielo
        </div>
      </div>

      {/* ── Medios de pago ── */}
      <div className="mb-4">
        {/* Toggle pago pendiente */}
        {!esFacturacionMensual && !guardado && (
          <button
            onClick={() => setPagoPendiente(p => !p)}
            className="w-full flex items-center justify-between px-4 py-3 rounded-2xl mb-3 transition-all active:scale-98"
            style={{
              background:   pagoPendiente ? '#FEF3C7' : '#F9FAFB',
              border:       `1.5px solid ${pagoPendiente ? '#F59E0B' : '#E5E7EB'}`,
            }}>
            <div className="text-left">
              <div className="text-[12px] font-bold" style={{ color: pagoPendiente ? '#92400E' : '#374151' }}>
                Pago pendiente
              </div>
              <div className="text-[10px] mt-0.5" style={{ color: pagoPendiente ? '#B45309' : '#9CA3AF' }}>
                {pagoPendiente ? 'El cliente pagará después — sin cobro ahora' : 'El cliente paga ahora'}
              </div>
            </div>
            <div className="w-9 h-5 rounded-full relative flex-shrink-0 transition-all"
              style={{ background: pagoPendiente ? '#F59E0B' : '#D1D5DB' }}>
              <div className="absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-all"
                style={{ left: pagoPendiente ? '19px' : '2px' }} />
            </div>
          </button>
        )}

        {esFacturacionMensual ? (
          /* FACTURACION_MENSUAL: no se cobra ahora */
          <div className="rounded-2xl px-4 py-3 flex items-start gap-3"
            style={{ background: '#EFF6FF', border: '1.5px solid #BFDBFE' }}>
            <span className="text-xl flex-shrink-0">📋</span>
            <div>
              <p className="text-[12px] font-bold text-blue-800">Facturación mensual — sin cobro en este momento</p>
              <p className="text-[11px] text-blue-600 mt-0.5">El pago de {fmt(saldoPendiente)} quedará pendiente y se facturará al aliado al cierre del mes. El recibo se guarda como constancia del servicio.</p>
            </div>
          </div>
        ) : pagoPendiente ? (
          /* Pago diferido — sin cobro ahora */
          <div className="rounded-2xl px-4 py-3 flex items-start gap-3"
            style={{ background: '#FFFBEB', border: '1.5px solid #FDE68A' }}>
            <span className="text-xl flex-shrink-0">⏳</span>
            <div className="flex-1 min-w-0">
              {/* Motivo obligatorio (18-nov-2026) */}
              {!guardado && (
                <div className="mb-3">
                  <p className="text-[11px] font-bold text-amber-900 uppercase tracking-wide mb-1.5">
                    ¿Por qué queda pendiente? <span style={{ color: '#DC2626' }}>(obligatorio)</span>
                  </p>
                  <div className="space-y-1.5">
                    {MOTIVOS_PAGO_PENDIENTE.map(mt => {
                      const sel = ppMotivo === mt.key
                      return (
                        <button key={mt.key} type="button" onClick={() => setPpMotivo(mt.key)}
                          className="w-full text-left px-3 py-2.5 rounded-xl text-[12px] font-semibold flex items-center gap-2 active:scale-[0.99] transition-transform"
                          style={{
                            background: sel ? '#F59E0B' : '#fff',
                            color:      sel ? '#fff' : '#92400E',
                            border:     `1.5px solid ${sel ? '#F59E0B' : '#FDE68A'}`,
                          }}>
                          <span className="w-4 h-4 rounded-full flex-shrink-0 flex items-center justify-center"
                            style={{ border: `2px solid ${sel ? '#fff' : '#FCD34D'}` }}>
                            {sel && <span className="w-2 h-2 rounded-full bg-white" />}
                          </span>
                          {mt.label}
                        </button>
                      )
                    })}
                  </div>
                  {ppMotivo && (
                    <textarea rows={2} value={ppDetalle} onChange={e => setPpDetalle(e.target.value)}
                      placeholder={ppMotivo === 'OTRO' ? 'Escribe el motivo (obligatorio)' : 'Detalle (opcional): quién paga, cuándo…'}
                      className="w-full mt-2 px-3 py-2 rounded-xl border text-[12px] outline-none resize-none bg-white"
                      style={{ borderColor: '#FCD34D' }} />
                  )}
                  {MOTIVOS_PP_TAREA_TECNICO.includes(ppMotivo) && (
                    <p className="text-[11px] text-red-700 font-semibold mt-1.5 leading-snug">
                      Te queda a ti subir el comprobante (pestaña Comprob.). Mientras no lo subas no podrás confirmar tu cuadre.
                    </p>
                  )}
                </div>
              )}
              <p className="text-[12px] font-bold text-amber-800">Pago pendiente — sin cobro en este momento</p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                El valor de <strong>{fmt(tipoRecibo === 'CLIENTE' && comisionFueDescontada ? precioServicio : saldoPendienteDoc)}</strong> quedará pendiente. El recibo se guarda como constancia del servicio.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center justify-between mb-1">
              <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide flex items-center gap-1">
                <CreditCard size={11} /> Medios de pago recibidos
              </div>
              <span className="text-[10px] text-gray-400">
                Pendiente: <strong style={{ color: '#92400E' }}>{fmt(tipoRecibo === 'CLIENTE' && comisionFueDescontada ? precioServicio : saldoPendienteDoc)}</strong>
              </span>
            </div>
            {/* Tip pago mixto */}
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl mb-3 text-[11px]"
              style={{ background: '#EEF3FB', color: '#1E40AF' }}>
              <span className="text-base">💡</span>
              <span><strong>Pago mixto:</strong> podés combinar efectivo + transferencia + Nequi, etc. Agregá un medio por cada forma recibida.</span>
            </div>
          </>
        )}

        {!esFacturacionMensual && !pagoPendiente && (<><div className="space-y-3">
          {mediosPago.map((m, idx) => {
            const necesitaComprobante = METODOS_CON_COMPROBANTE.includes(m.metodo)
            const tieneComprobante    = !!m.comprobanteUrl
            return (
              <div key={idx} className="rounded-2xl border overflow-hidden"
                style={{ borderColor: necesitaComprobante && !tieneComprobante ? '#FDE68A' : '#E5E7EB' }}>

                {/* Fila principal: método + monto + eliminar */}
                <div className="flex gap-2 items-center p-3">
                  <select value={m.metodo}
                    onChange={e => updateMedio(idx, 'metodo', e.target.value)}
                    className="px-2 py-2 rounded-xl border text-[12px] font-semibold outline-none flex-shrink-0"
                    style={{ borderColor: '#E5E7EB', minWidth: 120 }}>
                    {METODOS_PAGO.map(mp => <option key={mp} value={mp}>{mp}</option>)}
                  </select>
                  <input type="number" inputMode="numeric" step="1000"
                    value={m.monto}
                    onChange={e => updateMedio(idx, 'monto', e.target.value)}
                    placeholder="Monto $"
                    className="flex-1 px-3 py-2 rounded-xl border text-[13px] font-bold outline-none"
                    style={{ borderColor: m.monto ? '#1A5CD8' : '#E5E7EB' }} />
                  {/* Sin quitar medios con una subida en curso: la subida termina
                      anclada por índice y caería en el medio equivocado. */}
                  {mediosPago.length > 1 && !mediosPago.some(x => x.cargandoCompro || x.subiendoComprobante) && (
                    <button onClick={() => removeMedio(idx)}
                      className="p-2 rounded-xl text-red-400 hover:bg-red-50 flex-shrink-0">
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>

                {/* Sección comprobante — solo para pagos electrónicos */}
                {necesitaComprobante && (
                  <div className="px-3 pb-3 border-t"
                    style={{ borderColor: '#F3F4F6', background: '#FAFAFA' }}>

                    {/* Número de referencia */}
                    <div className="mt-2 mb-2">
                      <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wide mb-1">
                        No. de referencia / transacción
                      </div>
                      <input
                        type="text"
                        value={m.referencia || ''}
                        onChange={e => updateMedio(idx, 'referencia', e.target.value)}
                        placeholder={`Ej: ${m.metodo === 'NEQUI' || m.metodo === 'DAVIPLATA' ? '123456789' : m.metodo === 'TARJETA' ? 'Últimos 4 dígitos o ref.' : 'Número de transacción'}`}
                        className="w-full px-3 py-2 rounded-xl border text-[12px] font-mono outline-none"
                        style={{ borderColor: m.referencia ? '#1A5CD8' : '#E5E7EB', background: '#fff' }}
                      />
                    </div>

                    {/* Upload comprobante */}
                    <div className="text-[10px] font-bold text-gray-500 uppercase tracking-wide mb-1.5">
                      Comprobante de pago {!tieneComprobante && <span className="font-bold" style={{ color: '#DC2626' }}>(obligatorio para guardar)</span>}
                    </div>
                    {/* La subida va con `ComprobanteUploader`, el MISMO cargador liviano de
                        la entrega del mensajero y de la pestaña Comprob. (stash en IndexedDB
                        antes de subir, archivo original, sin <img>). Si Android reinicia la
                        app, el borrador del recibo se restaura y la subida se reanuda sola.
                        Volvió aquí el 19-nov-2026: con el comprobante obligatorio para
                        guardar, mandarlo a Comprob. (que solo lista recibos guardados) era
                        un círculo sin salida. */}
                    {tieneComprobante && !m.cambiandoCompro ? (
                      /* Confirmación del comprobante como ENLACE (toca para ver), igual
                         que el PDF. NO se renderiza <img src={url}> con la imagen completa:
                         decodificar una captura/foto de varios MP a resolución completa
                         dispara OOM en Android y reinicia la PWA (ver feedback_mobile_image_oom).
                         El archivo se abre en pestaña nueva, donde el visor del navegador
                         decodifica fuera del contexto de la app. */
                      <div className="rounded-xl border border-green-200 flex items-center gap-2 px-3 py-4 bg-green-50">
                        <a href={m.comprobanteUrl} target="_blank" rel="noreferrer"
                          className="flex items-center gap-2 min-w-0 flex-1">
                          {m.comprobanteUrl.toLowerCase().includes('.pdf')
                            ? <FileText size={22} style={{ color: '#DC2626' }} className="flex-shrink-0" />
                            : <Receipt size={22} style={{ color: '#059669' }} className="flex-shrink-0" />}
                          <div className="min-w-0">
                            <span className="text-[12px] font-bold text-green-700 flex items-center gap-1">
                              <Check size={12} /> Comprobante guardado · pendiente de revisión
                            </span>
                            <span className="text-[11px] text-gray-500">
                              Toca para ver{m.comprobanteUrl.toLowerCase().includes('.pdf') ? ' (PDF)' : ''}
                            </span>
                          </div>
                        </a>
                        <button
                          onClick={e => { e.stopPropagation(); e.preventDefault(); updateMedio(idx, 'cambiandoCompro', true) }}
                          className="ml-auto text-[10px] font-semibold px-2.5 py-1 rounded-full flex-shrink-0"
                          style={{ background: '#D1FAE5', color: '#065F46' }}>
                          Cambiar
                        </button>
                      </div>
                    ) : m.subiendoComprobante ? (
                      <div className="w-full px-3 py-3 rounded-xl flex items-center gap-3"
                        style={{ background: '#EFF6FF', border: '1px solid #BFDBFE' }}>
                        <div className="spinner flex-shrink-0" style={{ width: 20, height: 20 }} />
                        <div className="min-w-0">
                          <p className="text-[12px] font-bold text-blue-800">
                            {reanudando ? 'Reanudando la subida…' : 'Subiendo comprobante…'}
                          </p>
                          <p className="text-[11px] text-blue-600">
                            Puedes seguir llenando el recibo — para guardarlo debe terminar de subir.
                          </p>
                        </div>
                      </div>
                    ) : m.comproError ? (
                      <div className="w-full px-3 py-3 rounded-xl flex items-center gap-3"
                        style={{ background: '#FEF2F2', border: '1px solid #FECACA' }}>
                        <AlertCircle size={18} style={{ color: '#DC2626' }} className="flex-shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-bold text-red-700">No se pudo subir</p>
                          <p className="text-[10px] text-red-500 truncate">{m.comproError}</p>
                        </div>
                        <button
                          onClick={e => { e.stopPropagation(); e.preventDefault(); reintentarComprobante(idx) }}
                          className="text-[11px] font-bold px-3 py-1.5 rounded-lg text-white flex-shrink-0"
                          style={{ background: '#DC2626' }}>
                          Reintentar
                        </button>
                      </div>
                    ) : (
                      <>
                        {/* key con el largo de la lista: si se quita un medio, los
                            cargadores se rearman y ninguno muestra el de otro. */}
                        <ComprobanteUploader
                          key={`${idx}-${mediosPago.length}`}
                          servicioId={servicioSel.id}
                          stashId={`rec_${idx}`}
                          onSubiendo={v => updateMedio(idx, 'cargandoCompro', v)}
                          onSubido={async (publicUrl, path, val) => {
                            await anclarComprobante(idx, publicUrl, path, val?.mime || null, val?.size || null)
                            updateMedio(idx, 'cambiandoCompro', false)
                          }}
                        />
                        {m.cambiandoCompro && !m.cargandoCompro && (
                          <button type="button" onClick={() => updateMedio(idx, 'cambiandoCompro', false)}
                            className="w-full mt-2 rounded-lg px-3 py-2 text-[11px] font-bold text-gray-500"
                            style={{ background: '#F3F4F6' }}>
                            Cancelar cambio — dejar el comprobante que ya estaba
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {/* Botón agregar medio — prominente, debajo de la lista */}
        <button onClick={addMedio}
          className="w-full py-3 rounded-2xl border-2 border-dashed flex items-center justify-center gap-2 mt-2 transition-all active:scale-98 text-[13px] font-bold"
          style={{ borderColor: '#BFDBFE', color: '#1A5CD8', background: '#F0F7FF' }}>
          <Plus size={15} /> Agregar otro medio de pago
        </button>

        {/* Resumen totales */}
        <div className="mt-3 rounded-2xl overflow-hidden border"
          style={{ borderColor: totalMedios >= saldoPendiente ? '#86EFAC' : '#FDE68A' }}>
          <div className="flex items-center justify-between px-4 py-2.5"
            style={{ background: '#FAFAFA', borderBottom: '1px solid #F3F4F6' }}>
            <span className="text-[12px] font-semibold text-gray-600">Pendiente a cobrar</span>
            <span className="font-semibold text-[13px]" style={{ color: '#92400E' }}>{fmt(saldoPendiente)}</span>
          </div>
          <div className="flex items-center justify-between px-4 py-2.5"
            style={{ background: totalMedios > 0 ? '#F0FDF4' : '#FFFBEB' }}>
            <span className="text-[12px] font-semibold text-gray-600">Total cobrado</span>
            <span className="font-extrabold text-[18px]" style={{ color: totalMedios >= saldoPendiente ? '#15803D' : '#D97706' }}>
              {fmt(totalMedios)}
            </span>
          </div>
          {totalMedios > 0 && totalMedios < saldoPendiente && (
            <div className="flex items-center justify-between px-4 py-2"
              style={{ background: '#FEF3C7', borderTop: '1px solid #FDE68A' }}>
              <span className="text-[11px] font-semibold text-amber-700">Queda pendiente</span>
              <span className="font-bold text-[13px] text-amber-800">{fmt(saldoPendiente - totalMedios)}</span>
            </div>
          )}
          {totalMedios >= saldoPendiente && saldoPendiente > 0 && (
            <div className="flex items-center gap-2 px-4 py-2"
              style={{ background: '#D1FAE5', borderTop: '1px solid #86EFAC' }}>
              <CheckCircle size={13} style={{ color: '#16A34A' }} />
              <span className="text-[11px] font-bold text-green-800">Pago completo cubierto</span>
            </div>
          )}
          {haySobrepago && (
            <div className="px-4 py-3 space-y-2" style={{ background: '#FFF7ED', borderTop: '1px solid #FED7AA' }}>
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold" style={{ color: '#9A3412' }}>Estás cobrando de más</span>
                <span className="font-extrabold text-[15px]" style={{ color: '#9A3412' }}>+{fmt(sobrepagoDiff)}</span>
              </div>
              <p className="text-[11px] leading-snug" style={{ color: '#C2410C' }}>
                Se puede guardar así, pero indica de qué es esa diferencia — queda registrada en el historial del servicio y en el cuadre.
              </p>
              <input
                value={sobrepagoMotivo}
                onChange={e => setSobrepagoMotivo(e.target.value)}
                placeholder="Ej: adicional huella tomado en sitio, transporte extra…"
                className="w-full px-3 py-2.5 text-[13px] rounded-xl border outline-none bg-white"
                style={{ borderColor: sobrepagoMotivo.trim() ? '#86EFAC' : '#FDBA74' }}
              />
            </div>
          )}
        </div>
        </>)}
      </div>

      {err && (
        <div className="flex items-center gap-2 bg-red-50 text-red-700 rounded-xl px-3 py-2 text-[12px] mb-3">
          <AlertCircle size={13} /> {err}
        </div>
      )}

      {/* Botones de acción */}
      <div className="space-y-2">
        {/* Guardar */}
        {!guardado ? (
          <button onClick={guardarRecibo} disabled={guardando}
            className="w-full py-4 rounded-2xl text-base font-bold flex items-center justify-center gap-2 disabled:opacity-60"
            style={{ background: '#0B1D4F', color: '#fff' }}>
            <Receipt size={18} />
            {guardando ? 'Guardando recibo…' : '💾 Guardar recibo'}
          </button>
        ) : (
          <div className="flex items-center gap-2 px-4 py-3 rounded-2xl mb-1"
            style={{ background: '#D1FAE5', border: '1.5px solid #86EFAC' }}>
            <CheckCircle size={16} style={{ color: '#16A34A' }} />
            <span className="text-[12px] font-bold text-green-800 flex-1">Recibo guardado correctamente</span>
          </div>
        )}

        {/* Bitácora corrida para entregar el recibo: queda a la vista y con el
            botón para responderla — la salida sigue cerrada hasta entonces. */}
        {bitacoraPend && !bitacoraHoja && (
          <button onClick={() => setBitacoraHoja(true)}
            className="w-full flex items-center gap-2 px-4 py-3 rounded-2xl text-left active:scale-[0.99] transition-transform"
            style={{ background: '#FEF3C7', border: '1.5px solid #FCD34D' }}>
            <span className="text-base flex-shrink-0">📒</span>
            <span className="flex-1">
              <span className="block text-[12px] font-bold" style={{ color: '#92400E' }}>
                Falta tu bitácora de {datosBitacora.mascota}
              </span>
              <span className="block text-[11px]" style={{ color: '#B45309' }}>
                Responde si lo cobrado coincide — sin eso no puedes salir del recibo.
              </span>
            </span>
            <span className="text-[12px] font-bold flex-shrink-0" style={{ color: '#92400E' }}>Responder →</span>
          </button>
        )}

        {/* La respuesta de la bitácora no alcanzó a subir (sin señal): quedó
            guardada en el teléfono y sube sola al abrir la pestaña Bitácora. */}
        {bitacoraEncolada && (
          <div className="flex items-start gap-2 px-4 py-3 rounded-2xl"
            style={{ background: '#FEF3C7', border: '1.5px solid #FDE68A' }}>
            <span className="text-base flex-shrink-0">📶</span>
            <p className="text-[11px] leading-snug" style={{ color: '#92400E' }}>
              <b>Tu respuesta quedó guardada en el teléfono.</b> Se sube sola cuando
              vuelva la señal — ábrele la pestaña 📒 Bitácora más tarde para confirmarlo.
            </p>
          </div>
        )}

        {/* El recibo existe en DB aunque falte el comprobante — se puede reintentar */}
        {guardado && !esFacturacionMensual && !pagoPendiente && comprobantesPendientes.length > 0 && (
          <div className="flex items-start gap-2 px-4 py-3 rounded-2xl"
            style={{ background: '#FFEDD5', border: '1.5px solid #FED7AA' }}>
            <span className="text-base flex-shrink-0">⏳</span>
            <div>
              <p className="text-[12px] font-bold" style={{ color: '#9A3412' }}>Comprobante pendiente. Puedes reintentarlo.</p>
              <p className="text-[11px] mt-0.5" style={{ color: '#C2410C' }}>
                El recibo ya quedó guardado. Sube el comprobante de {comprobantesPendientes.map(m => m.metodo).join(', ')} arriba, ahora o más tarde desde el módulo Recibos.
              </p>
            </div>
          </div>
        )}

        {/* Descargar PDF — solo el del tipo actual */}
        <button onClick={async () => { await descargarPDF(tipoRecibo) }} disabled={generando || !guardado}
          className="w-full py-3.5 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
          style={{ background: tipoRecibo === 'VETERINARIA' ? '#0B1D4F' : '#7C3AED', color: '#fff' }}>
          <Download size={16} />
          {generando ? 'Generando…' : tipoRecibo === 'VETERINARIA'
            ? `🏥 Descargar recibo veterinaria (${fmt(valorVetCobrar)})`
            : '📄 Descargar recibo cliente'}
        </button>

        {/* Enviar por WA */}
        <button onClick={async () => { await enviarPorWA() }} disabled={generando || !guardado}
          className="w-full py-3.5 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
          style={{ background: '#25D366', color: '#fff' }}>
          <MessageSquare size={16} /> Enviar por WhatsApp (línea oficial)
        </button>

        {/* Generar el otro tipo (solo disponible tras guardar + si aplica) */}
        {guardado && aliado && (
          <button
            onClick={() => {
              const otroTipo = tipoRecibo === 'CLIENTE' ? 'VETERINARIA' : 'CLIENTE'
              cambiarTipo(otroTipo)
              setTipoFijado(false)
              setGuardado(false)
            }}
            className="w-full py-3 rounded-2xl text-sm font-bold flex items-center justify-center gap-2"
            style={{ background: '#F3F4F6', color: '#374151' }}>
            {tipoRecibo === 'CLIENTE' ? '🏥 También generar recibo veterinaria' : '📄 También generar recibo cliente'}
          </button>
        )}

        {/* Volver sin cerrar — para cuando solo quieran guardar y volver después */}
        <button onClick={cerrar}
          className="w-full py-3 rounded-2xl text-sm font-semibold text-gray-500 hover:text-gray-700 transition-colors">
          ← Volver a la lista de recibos
        </button>
      </div>

      {/* ── ¿De quién es este número? ────────────────────────────────────────
          El recibo de veterinaria lleva la comisión. Si el teléfono del aliado
          es el mismo que el de la familia, esto frena el envío y le pregunta al
          técnico de quién es, en vez de mandarlo y averiguarlo después.
          No se cierra con clic afuera: la pregunta hay que responderla. */}
      {confirmarEnvioVet && (
        <div className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center"
          style={{ background: 'rgba(11,29,79,0.62)' }}>
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] overflow-y-auto">

            <div className="px-5 pt-5 pb-4 text-center" style={{ background: '#FEF2F2' }}>
              <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4 sm:hidden" />
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full"
                style={{ background: '#FECACA' }}>
                <AlertCircle size={24} style={{ color: '#B91C1C' }} />
              </div>
              <p className="text-[18px] font-extrabold leading-tight" style={{ color: '#991B1B' }}>
                ¿De quién es este número?
              </p>
              <p className="text-[12px] mt-1.5 leading-snug" style={{ color: '#B91C1C' }}>
                Este recibo muestra <b>la comisión que le cobramos a la clínica</b>.
                Si el número es de la familia, no puede recibirlo.
              </p>
            </div>

            <div className="px-5 py-4 space-y-3">
              <div className="px-4 py-3 rounded-2xl text-center" style={{ background: '#F9FAFB' }}>
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">
                  El recibo saldría a
                </p>
                <p className="text-[22px] font-extrabold text-gray-900 leading-tight mt-0.5">
                  {confirmarEnvioVet.destino}
                </p>
              </div>

              <p className="text-[12px] leading-snug text-gray-600">
                Ese mismo número está guardado en las dos fichas:
              </p>
              <div className="rounded-2xl overflow-hidden" style={{ border: '1.5px solid #E5E7EB' }}>
                <div className="px-4 py-2.5 flex items-center justify-between gap-3"
                  style={{ background: '#F0FDF4' }}>
                  <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#15803D' }}>
                    🏥 Veterinaria
                  </span>
                  <span className="text-[13px] font-bold text-gray-800 truncate">{confirmarEnvioVet.clinica}</span>
                </div>
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 border-t"
                  style={{ background: '#FEF2F2', borderColor: '#E5E7EB' }}>
                  <span className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#B91C1C' }}>
                    👤 Familia
                  </span>
                  <span className="text-[13px] font-bold text-gray-800 truncate">{confirmarEnvioVet.familia}</span>
                </div>
              </div>

              <p className="px-3 py-2 rounded-xl text-[11px] leading-snug"
                style={{ background: '#FFFBEB', color: '#92400E' }}>
                Si no estás seguro, <b>cancela y avisa a coordinación</b>. El recibo ya quedó
                guardado — no se pierde nada por no enviarlo ahora.
              </p>
            </div>

            <div className="px-5 pb-6 pt-1 space-y-2">
              <button
                onClick={() => { setConfirmarEnvioVet(null); enviarPorWA(true) }}
                disabled={generando}
                className="w-full py-4 rounded-2xl text-[15px] font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60 active:scale-[0.99] transition-transform"
                style={{ background: '#15803D' }}>
                <CheckCircle size={18} />
                Es de {confirmarEnvioVet.clinica} — enviar
              </button>
              <button
                onClick={() => setConfirmarEnvioVet(null)}
                disabled={generando}
                className="w-full py-3.5 rounded-2xl text-[14px] font-bold text-gray-700 border disabled:opacity-60"
                style={{ borderColor: '#E5E7EB' }}>
                Cancelar — no enviar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirmación del cobro antes de guardar ──────────────────────────
          Última pantalla donde el técnico puede corregir: apenas guarda, el
          monto y el medio quedan escritos en el servicio y en su cuadre, y él
          ya no los puede cambiar (tiene que pedírselo a coordinación). Por eso
          repite en grande CUÁNTO y POR QUÉ MEDIO, no un "¿seguro?" genérico. */}
      {confirmarGuardado && (() => {
        const sinCobroAhora = pagoPendiente || esFacturacionMensual
        const faltaPorCobrar = !sinCobroAhora && totalMedios > 0 && totalMedios < saldoPendiente
          ? saldoPendiente - totalMedios : 0
        return (
          <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center"
            style={{ background: 'rgba(11,29,79,0.62)' }}
            onClick={e => { if (e.target === e.currentTarget) setConfirmarGuardado(false) }}>
            <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] overflow-y-auto">

              <div className="px-5 pt-5 pb-4 text-center" style={{ background: '#FFFBEB' }}>
                <div className="w-10 h-1 bg-gray-300 rounded-full mx-auto mb-4 sm:hidden" />
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full"
                  style={{ background: '#FDE68A' }}>
                  <AlertCircle size={24} style={{ color: '#B45309' }} />
                </div>
                <p className="text-[18px] font-extrabold leading-tight" style={{ color: '#92400E' }}>
                  Verifica antes de guardar
                </p>
                <p className="text-[12px] mt-1.5 leading-snug" style={{ color: '#B45309' }}>
                  Una vez guardes, <b>tú no puedes corregir</b> el monto ni el medio de pago —
                  tendrías que pedírselo a coordinación.
                </p>
              </div>

              <div className="px-5 py-4 space-y-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-gray-500">
                    {tipoRecibo === 'VETERINARIA' ? '🏥 Recibo veterinaria' : '📄 Recibo cliente'}
                  </span>
                  <span className="font-semibold text-gray-700 truncate ml-2">
                    {form.mascota_nombre} · {tipoRecibo === 'VETERINARIA' ? (aliado?.nombre || 'aliado') : (form.propietario || 'cliente')}
                  </span>
                </div>

                <div className="flex items-center justify-between px-3 py-2 rounded-xl text-[12px]"
                  style={{ background: '#F9FAFB' }}>
                  <span className="text-gray-500">Valor del servicio</span>
                  <span className="font-bold text-gray-700">
                    {fmt(tipoRecibo === 'VETERINARIA' ? valorVetCobrar : precioServicio)}
                  </span>
                </div>

                {/* El cruce de comisiones cambia lo que la vet entrega hoy: tiene
                    que leerse ANTES de guardar, que es cuando todavía se corrige. */}
                {cruceTotal > 0 && (
                  <div className="px-3 py-2.5 rounded-xl text-[12px]"
                    style={{ background: '#EEF2FF', border: '1.5px solid #C7D2FE' }}>
                    <div className="font-bold text-[#3730A3] mb-1">
                      Le pagas comisiones pendientes a {aliado?.nombre || 'la veterinaria'}
                    </div>
                    {crucesVisibles.map(c => (
                      <div key={`cf-${c.id}`} className="flex justify-between text-[11px] text-[#4338CA]">
                        <span className="truncate mr-2">{c.mascota}</span>
                        <span className="font-semibold tabular-nums">– {fmt(c.monto)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between text-[12px] font-extrabold text-[#312E81] mt-1 pt-1 border-t"
                      style={{ borderColor: '#C7D2FE' }}>
                      <span>Recibes de la veterinaria</span>
                      <span className="tabular-nums">{fmt(Math.max(0, valorVetCobrar - cruceTotal))}</span>
                    </div>
                  </div>
                )}

                {sinCobroAhora ? (
                  <div className="px-4 py-4 rounded-2xl text-center"
                    style={{ background: '#EEF3FB', border: '1.5px solid #C5D8F5' }}>
                    <p className="text-[13px] font-extrabold" style={{ color: '#0B1D4F' }}>
                      NO vas a recibir dinero por este servicio
                    </p>
                    <p className="text-[11px] mt-1 leading-snug" style={{ color: '#1A5CD8' }}>
                      {pagoPendiente
                        ? 'Queda marcado como pago pendiente: el cliente liquida después. No se registra ningún cobro a tu nombre.'
                        : `${aliado?.nombre || 'La veterinaria'} paga por facturación mensual. No se registra ningún cobro a tu nombre.`}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl overflow-hidden" style={{ border: '1.5px solid #86EFAC' }}>
                      <div className="px-4 py-3 text-center" style={{ background: '#F0FDF4' }}>
                        <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: '#15803D' }}>
                          Vas a registrar que cobraste
                        </p>
                        <p className="text-[30px] font-extrabold leading-tight mt-0.5" style={{ color: '#15803D' }}>
                          {fmt(totalMedios)}
                        </p>
                      </div>
                      <div className="divide-y" style={{ borderColor: '#E5E7EB' }}>
                        {mediosCobrados.length === 0 ? (
                          <p className="px-4 py-3 text-[12px] text-gray-500 text-center">
                            Sin medios de pago — el servicio ya estaba pagado.
                          </p>
                        ) : mediosCobrados.map((m, i) => (
                          <div key={i} className="px-4 py-2.5 flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-[13px] font-bold text-gray-800">{m.metodo}</p>
                              {m.referencia && (
                                <p className="text-[10px] text-gray-400 truncate">Ref: {m.referencia}</p>
                              )}
                              {METODOS_CON_COMPROBANTE.includes(m.metodo) && (
                                <p className="text-[10px] font-semibold"
                                  style={{ color: m.comprobanteUrl ? '#15803D' : '#C2410C' }}>
                                  {m.comprobanteUrl ? '✓ con comprobante' : '⏳ sin comprobante todavía'}
                                </p>
                              )}
                            </div>
                            <span className="text-[15px] font-extrabold text-gray-900 flex-shrink-0">
                              {fmt(parseFloat(m.monto) || 0)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {metodosRepetidos.length > 0 && (
                      <p className="px-3 py-2 rounded-xl text-[11px] leading-snug"
                        style={{ background: '#FEF3C7', color: '#92400E' }}>
                        ⚠️ Registraste <b>{metodosRepetidos.join(', ')}</b> más de una vez. Si el
                        cobro fue uno solo, cancela y déjalo en una sola línea.
                      </p>
                    )}

                    {faltaPorCobrar > 0 && (
                      <p className="px-3 py-2 rounded-xl text-[11px] leading-snug"
                        style={{ background: '#FEF3C7', color: '#92400E' }}>
                        ⚠️ Queda un saldo pendiente de <b>{fmt(faltaPorCobrar)}</b>. Guarda así solo
                        si el cliente pagó una parte.
                      </p>
                    )}

                    {haySobrepago && (
                      <p className="px-3 py-2 rounded-xl text-[11px] leading-snug"
                        style={{ background: '#FFF7ED', color: '#9A3412' }}>
                        ⚠️ Estás cobrando <b>{fmt(sobrepagoDiff)} de más</b> sobre el valor del
                        recibo. Motivo que registraste: “{sobrepagoMotivo.trim()}”.
                      </p>
                    )}

                  </>
                )}
              </div>

              <div className="px-5 pb-6 pt-1 space-y-2">
                <button onClick={ejecutarGuardado} disabled={guardando}
                  className="w-full py-4 rounded-2xl text-[15px] font-bold text-white flex items-center justify-center gap-2 disabled:opacity-60 active:scale-[0.99] transition-transform"
                  style={{ background: '#15803D' }}>
                  <CheckCircle size={18} />
                  {guardando ? 'Guardando recibo…' : sinCobroAhora ? 'Sí, guardar sin cobro' : `Sí, cobré ${fmt(totalMedios)} — guardar`}
                </button>
                <button onClick={() => setConfirmarGuardado(false)} disabled={guardando}
                  className="w-full py-3.5 rounded-2xl text-[14px] font-bold text-gray-700 border disabled:opacity-60"
                  style={{ borderColor: '#E5E7EB' }}>
                  Cancelar y revisar
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Bitácora de la mascota — obligatoria al generar el recibo ────────
          Se abre sola apenas el recibo queda guardado y tapa la pantalla
          entera (incluida la barra de pestañas): el técnico responde acá
          mismo, con la plata todavía en la mano, y no días después cuando ya
          no se acuerda. Si dice que no coincide, cae en el mismo modal de
          ajuste de la pestaña Bitácora — no hay dos formas de anotar lo mismo. */}
      {bitacoraPend && bitacoraHoja && !ajusteBitacora && (
        <RevisionBitacoraSheet
          datos={datosBitacora}
          tecnico={tecnico}
          onRevisado={cerrarBitacora}
          onAjustar={abrirAjusteBitacora}
          onPosponer={() => setBitacoraHoja(false)}
        />
      )}
      {bitacoraPend && ajusteBitacora && (
        <AjusteModal
          fila={{
            servicioId: datosBitacora.servicioId,
            mascota:    datosBitacora.mascota,
            ciudad:     datosBitacora.ciudad,
            plan:       datosBitacora.plan,
            cobrado:    datosBitacora.cobrado,
            efectivo:   datosBitacora.efectivo,
            ganado:     datosBitacora.transporte,
            ajuste:     ajusteExistente,
            locked:     false,
          }}
          tecnico={tecnico}
          onClose={() => setAjusteBitacora(false)}
          onSaved={() => cerrarBitacora({ encolado: false })}
        />
      )}
    </div>
  )
}

// ─── RECIBO FIELD — solo inline styles para html2canvas (sin Tailwind/oklch) ─
// `soloLectura` no pinta <input>: el dato no se puede tocar ni con el teclado
// del celular ni con autocompletado, y no hay onChange que pueda dispararse.
function RField({ label, value, onChange, type = 'text', highlight, span2, soloLectura }) {
  return (
    <div style={span2 ? { gridColumn: 'span 2' } : {}}>
      <div style={{ fontSize: '9px', fontWeight: 'bold', color: '#9CA3AF', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '2px' }}>{label}</div>
      {soloLectura ? (
        <div
          style={{
            width: '100%', padding: '6px 8px', borderRadius: '8px',
            border: '1px solid #EEF0F3', background: '#F3F4F6',
            fontSize: '12px', fontWeight: '600', color: '#374151',
            boxSizing: 'border-box', minHeight: '28px',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}
          title={value || ''}
        >
          {value || '—'}
        </div>
      ) : (
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{
          width: '100%', padding: '6px 8px', borderRadius: '8px',
          border: `1px solid ${highlight ? '#1A5CD8' : '#E5E7EB'}`,
          background: highlight ? '#F0FDF4' : '#FAFAFA',
          fontSize: '12px', fontWeight: '600', color: '#111827',
          outline: 'none', boxSizing: 'border-box',
        }}
      />
      )}
    </div>
  )
}

// ─── RECIBO CHECK ROW — solo inline styles ──────────────────────────────────
function RCheck({ label, checked, onChange }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', userSelect: 'none' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)}
        style={{ width: '16px', height: '16px', flexShrink: 0, accentColor: '#1A5CD8' }} />
      <span style={{ fontSize: '12px', color: '#374151' }}>{label}</span>
    </label>
  )
}
