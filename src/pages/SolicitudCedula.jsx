// /cedula — formulario de cédulas (migr. 229). Reemplaza los dos Google Forms
// «Diseña tu cédula»:
//   /#/cedula          → familias: mascotas → sus datos y la entrega → confirmar y pagar
//   /#/cedula?c=TOKEN  → veterinaria aliada (el token de su enlace de siempre):
//                        mascotas (cada una con su dueño) → confirmar. Precio de
//                        aliado y entrega en el establecimiento; sin paso de pago.
//
// Lo que mejora frente al formulario viejo:
//   · La cédula se ve armada mientras se llena, y hay que confirmarla antes de
//     enviar («confirmaban sin saber qué habían enviado»).
//   · La foto se sube aquí mismo, con aviso si es muy pequeña para imprimir.
//   · Varias mascotas en un solo pedido.
//   · Especie, género, tamaño y fecha se escogen; las mayúsculas las pone Orbit.
//
// Cada mascota cae como una compra en Compras de recordatorios. El precio que
// se ve aquí es informativo: el backend lo vuelve a sacar de la base.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  cedulasVer, cedulasBorrador, cedulasEnviar, subirArchivoCompra, recortarFotoCedula, medirImagen,
  LADO_MINIMO_FOTO, fechaLegible, hoyISO,
} from '@/lib/cedulasPortal'
import { fmt } from '@/lib/utils'
import { Ilustracion, PAPEL, PAPEL2, TINTA, APAGADO, HONDO, VERDE, BORDE, ORO, ESTILOS } from '@/components/portal/Botanica'
import CasillaDatos from '@/components/CasillaDatos'
import VistaCedula from '@/components/cedulas/VistaCedula'
import { carasDe, DEPARTAMENTOS, FUERA_DE_COLOMBIA, lugarNacimiento } from '@/lib/cedulaArte'
import { VERSION as POLITICA_VERSION } from '@/lib/privacidad'
import {
  Camera, Check, ChevronLeft, ChevronRight, Loader2, Minus, Plus, Send, X, AlertCircle,
  FileText, Pencil, Trash2, Store, RefreshCw,
} from 'lucide-react'

const METODO_LABEL = { TRANSFERENCIA: 'Transferencia', NEQUI: 'Nequi', DAVIPLATA: 'Daviplata', TARJETA: 'Tarjeta', OTRO: 'Otro' }
const INPUT = 'w-full px-3.5 py-2.5 rounded-xl border text-[14px] outline-none cac-foco bg-white'
const LABEL = 'block text-[12px] font-semibold mb-1'
const CLARO = '#E4EFE7'

const nuevaCedula = () => ({
  k: crypto.randomUUID(), recordatorio_id: '', tamano_mini: '', cantidad: 1, foto_url: '', foto_recorte_url: '', recortando: false, aviso_foto: '',
  // Fotos opcionales (David, 30-nov): huella, QR y otra foto para la mini del combo.
  foto_huella_url: '', foto_huella_recorte_url: '', foto_qr_url: '', foto_mini_url: '', foto_mini_recorte_url: '', pendientes: 0,
  mascota: { nombre: '', especie_id: '', sexo: '', raza: '', color: '', ciudad_nacimiento: '', departamento_nacimiento: '', fecha_nacimiento: '', chip: '' },
  responsable: { nombre: '', whatsapp: '', telefono2: '' },
})

const digitos = v => String(v || '').replace(/\D/g, '')
const nombreCompleto = p => [p.nombre, p.apellido].map(s => String(s || '').trim()).filter(Boolean).join(' ')

/** Lo que le falta a una cédula para poder enviarse, en palabras del formulario. */
function faltantes(c, productos, esAliado, hoy) {
  const f = []
  const p = productos.find(x => x.id === c.recordatorio_id)
  if (!p) f.push('el tipo de cédula')
  if (p?.lleva_mini && !c.tamano_mini) f.push('el tamaño de la mini')
  const m = c.mascota
  if (!m.nombre.trim()) f.push('el nombre')
  if (!m.especie_id) f.push('la especie')
  if (!m.sexo) f.push('el género')
  if (!m.raza.trim()) f.push('la raza')
  if (!m.color.trim()) f.push('el color')
  if (!m.fecha_nacimiento || m.fecha_nacimiento > hoy) f.push('la fecha de nacimiento')
  if (!m.departamento_nacimiento) f.push('el departamento de nacimiento')
  if (!m.ciudad_nacimiento.trim()) f.push('la ciudad de nacimiento')
  if (!c.foto_url) f.push('la foto')
  if (esAliado) {
    if (!c.responsable.nombre.trim()) f.push('el adulto responsable')
    if (digitos(c.responsable.whatsapp).length < 10) f.push('el número de contacto (10 dígitos)')
  }
  return f
}

function Campo({ label, opcional, children, error, ayuda }) {
  return (
    <div>
      <label className={LABEL} style={{ color: TINTA }}>
        {label}{opcional ? <span className="font-normal" style={{ color: APAGADO }}> (opcional)</span> : ' *'}
      </label>
      {children}
      {ayuda && !error && <p className="text-[11.5px] mt-1" style={{ color: APAGADO }}>{ayuda}</p>}
      {error && <p className="text-[11.5px] mt-1 text-red-600">{error}</p>}
    </div>
  )
}

function Tarjeta({ children, className = '' }) {
  return <div className={`rounded-2xl border p-4 sm:p-5 ${className}`} style={{ background: 'white', borderColor: BORDE }}>{children}</div>
}

function Opcion({ activo, onClick, children, className = '' }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={activo}
      className={`cac-foco px-3.5 py-2 rounded-xl border text-[13px] font-semibold ${className}`}
      style={activo ? { borderColor: VERDE, background: CLARO, color: VERDE } : { borderColor: BORDE, color: APAGADO }}>
      {children}
    </button>
  )
}

function Marco({ children }) {
  return (
    <div className="min-h-screen flex flex-col" style={{ background: PAPEL }}>
      <style>{ESTILOS}</style>
      {children}
    </div>
  )
}

// Una foto opcional (huella, QR, otra para la mini): mismo botón que la principal, en pequeño.
function FotoOpcional({ label, ayuda, url, subiendo, onArchivo, onQuitar }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold" style={{ color: TINTA }}>{label} <span className="font-normal" style={{ color: APAGADO }}>(opcional)</span></span>
        {url && !subiendo && (
          <button type="button" onClick={onQuitar} className="cac-foco text-[11.5px] font-semibold underline" style={{ color: APAGADO }}>Quitar</button>
        )}
      </div>
      <label className="cac-foco mt-1 flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-dashed cursor-pointer text-[12.5px]"
        style={{ borderColor: url ? VERDE : BORDE, color: url ? VERDE : APAGADO, background: PAPEL }}>
        {subiendo ? <Loader2 size={16} className="animate-spin" /> : url ? <Check size={16} /> : <Camera size={16} />}
        <span className="font-semibold">{subiendo ? 'Subiendo…' : url ? 'Lista — toca para cambiarla' : 'Subir foto'}</span>
        <input type="file" accept="image/*" className="sr-only" disabled={subiendo}
          onChange={e => { onArchivo(e.target.files?.[0]); e.target.value = '' }} />
      </label>
      {!url && <p className="text-[11px] mt-1 leading-snug" style={{ color: APAGADO }}>{ayuda}</p>}
    </div>
  )
}

export default function SolicitudCedula({ token = '', vet = false }) {
  const [fase, setFase]       = useState('cargando')   // cargando | form | exito | cerrado | error | enlace
  const [cfg, setCfg]         = useState(null)
  // Enlace único de veterinarias: la que escogió de la lista, y lo que va buscando.
  const [vetElegida, setVetElegida] = useState(null)
  const [buscaVet, setBuscaVet]     = useState('')
  const [paso, setPaso]       = useState(0)
  const [cedulas, setCedulas] = useState(() => [nuevaCedula()])
  const [abierta, setAbierta] = useState(0)
  const [prop, setProp]       = useState({ nombre: '', apellido: '', whatsapp: '', telefono: '', email: '' })
  const [entrega, setEntrega] = useState({ direccion: '', ciudad: 'Bogotá', barrio: '', recibe: '', telefono: '', indicaciones: '' })
  const [pago, setPago]       = useState({ modo: '', metodo: '', comprobante_url: '' })
  const [obs, setObs]         = useState('')
  const [reviso, setReviso]   = useState(false)
  const [autorizo, setAutorizo] = useState(false)
  const [errAutorizo, setErrAutorizo] = useState(null)
  const [borrador, setBorrador] = useState(null)
  const [subiendo, setSubiendo] = useState({})
  const [error, setError]     = useState('')
  const [errores, setErrores] = useState({})
  const [marcar, setMarcar]   = useState(false)        // tras un «Continuar» fallido, señalar lo que falta
  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState(null)
  const arriba = useRef(null)
  const hoy = useMemo(() => hoyISO(), [])

  useEffect(() => {
    cedulasVer(token, vet).then(r => {
      if (r.status === 404) { setFase('enlace'); return }
      if (r.status !== 200 || !r.ok) { setFase('error'); return }
      setCfg(r)
      setFase(r.activo ? 'form' : 'cerrado')
    }).catch(() => setFase('error'))
  }, [token, vet])

  const productos = cfg?.productos || []
  const especies  = cfg?.especies || []
  // La veterinaria: la del token de su enlace, o la que escogió de la lista.
  const deLista   = !!cfg?.de_veterinarias
  const aliado    = cfg?.aliado || (deLista && vetElegida ? { ...vetElegida, descuento_pct: cfg.descuento_pct } : null)
  const esAliado  = !!cfg?.aliado || deLista
  const PASOS     = esAliado ? ['Mascotas', 'Confirmar'] : ['Mascotas', 'Tus datos', 'Confirmar']
  const nombrePaso = PASOS[paso]
  const maxCant   = cfg?.max_cantidad || 4

  const producto = id => productos.find(p => p.id === id)
  const subtotal = cedulas.reduce((a, c) => a + (producto(c.recordatorio_id)?.precio || 0) * c.cantidad, 0)
  // Lo que la veterinaria le cobra a la familia (solo se muestra; no se envía ni se cobra).
  const publicoDe = c => { const p = producto(c.recordatorio_id); return (p?.precio_publico || p?.precio || 0) * c.cantidad }
  const totalPublico = cedulas.reduce((a, c) => a + publicoDe(c), 0)
  const envio    = cfg?.valor_envio || 0
  const total    = subtotal + envio
  const ocupado  = Object.keys(subiendo).length > 0

  function irA(i) { setPaso(i); setError(''); arriba.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }
  function cambiar(k, patch) { setCedulas(l => l.map(c => (c.k === k ? { ...c, ...patch } : c))) }
  function cambiarMascota(k, patch) { setCedulas(l => l.map(c => (c.k === k ? { ...c, mascota: { ...c.mascota, ...patch } } : c))) }
  function cambiarResp(k, patch) { setCedulas(l => l.map(c => (c.k === k ? { ...c, responsable: { ...c.responsable, ...patch } } : c))) }

  function agregar() {
    if (cedulas.length >= (cfg?.max_cedulas || 20)) { setError('Este pedido ya tiene el máximo de cédulas. Envíalo y arma otro.'); return }
    const actual = cedulas[abierta] || cedulas[0]
    const falta = faltantes(actual, productos, esAliado, hoy)
    if (falta.length) { setMarcar(true); setError(`Antes de agregar otra, completa esta: falta ${falta.join(', ')}.`); return }
    setMarcar(false); setError('')
    setCedulas(l => [...l, nuevaCedula()])
    setAbierta(cedulas.length)
  }
  function quitar(k) {
    setCedulas(l => {
      const out = l.filter(c => c.k !== k)
      return out.length ? out : [nuevaCedula()]
    })
    setAbierta(0); setError('')
  }

  async function asegurarBorrador() {
    if (borrador) return borrador
    const r = await cedulasBorrador(token)
    if (r.status !== 200 || !r.borrador) throw new Error(r.error || 'No se pudo preparar el pedido. Intenta de nuevo.')
    setBorrador(r.borrador)
    return r.borrador
  }

  async function subirFoto(k, file) {
    if (!file) return
    setSubiendo(s => ({ ...s, [k]: true })); setError('')
    try {
      const medida = await medirImagen(file)
      const aviso = medida && Math.min(medida.ancho, medida.alto) < LADO_MINIMO_FOTO
        ? 'Esta foto es pequeña y puede salir borrosa impresa. Si tienes una más nítida, cámbiala.' : ''
      const b = await asegurarBorrador()
      const url = await subirArchivoCompra(b, file)
      cambiar(k, { foto_url: url, foto_recorte_url: '', recortando: true, aviso_foto: aviso })
      // El recorte va aparte y sin bloquear: tarda unos segundos y puede fallar.
      // Solo se aplica si la foto sigue siendo ESTA (pudieron cambiarla mientras tanto).
      recortarFotoCedula(b, file).then(rec => setCedulas(l => l.map(c => (
        c.k === k && c.foto_url === url ? { ...c, foto_recorte_url: rec || '', recortando: false } : c))))
    } catch (e) { setError(e.message) }
    finally { setSubiendo(s => { const o = { ...s }; delete o[k]; return o }) }
  }

  /**
   * Una de las fotos opcionales. `ranura`: 'huella' | 'qr' | 'mini'.
   * La huella se recorta sin cortar el cuerpo (solo se le quita el fondo); la de
   * la mini, como la principal (la carita); el QR va tal cual. Sin bloquear.
   */
  async function subirExtra(k, ranura, file) {
    if (!file) return
    const llave = `${k}:${ranura}`, campo = `foto_${ranura}_url`, campoRec = `foto_${ranura}_recorte_url`
    setSubiendo(s => ({ ...s, [llave]: true })); setError('')
    try {
      const b = await asegurarBorrador()
      const url = await subirArchivoCompra(b, file)
      if (ranura === 'qr') { cambiar(k, { [campo]: url }); return }
      setCedulas(l => l.map(c => (c.k === k ? { ...c, [campo]: url, [campoRec]: '', pendientes: c.pendientes + 1 } : c)))
      recortarFotoCedula(b, file, ranura === 'huella' ? 'completo' : '').then(rec => setCedulas(l => l.map(c => (
        c.k !== k ? c : { ...c, pendientes: Math.max(0, c.pendientes - 1), ...(c[campo] === url ? { [campoRec]: rec || '' } : {}) }))))
    } catch (e) { setError(e.message) }
    finally { setSubiendo(s => { const o = { ...s }; delete o[llave]; return o }) }
  }
  const quitarExtra = (k, ranura) => cambiar(k, { [`foto_${ranura}_url`]: '', ...(ranura === 'qr' ? {} : { [`foto_${ranura}_recorte_url`]: '' }) })

  async function subirComprobante(file) {
    if (!file) return
    setSubiendo(s => ({ ...s, comprobante: true })); setError('')
    try {
      const b = await asegurarBorrador()
      const url = await subirArchivoCompra(b, file, { permitirPdf: true })
      setPago(p => ({ ...p, comprobante_url: url }))
    } catch (e) { setError(e.message) }
    finally { setSubiendo(s => { const o = { ...s }; delete o.comprobante; return o }) }
  }

  function validarPaso() {
    if (nombrePaso === 'Mascotas') {
      const i = cedulas.findIndex(c => faltantes(c, productos, esAliado, hoy).length > 0)
      if (i >= 0) {
        setAbierta(i); setMarcar(true)
        const quien = cedulas[i].mascota.nombre.trim() || (cedulas.length > 1 ? `la cédula ${i + 1}` : 'la cédula')
        return `Falta completar ${quien}: ${faltantes(cedulas[i], productos, esAliado, hoy).join(', ')}.`
      }
      setMarcar(false)
      return ''
    }
    if (nombrePaso === 'Tus datos') {
      // Quien recibe suele ser quien pide: si lo dejó vacío, es la misma persona.
      const lleno = {
        ...entrega,
        recibe: entrega.recibe.trim() || nombreCompleto(prop),
        telefono: digitos(entrega.telefono) ? entrega.telefono : prop.whatsapp,
      }
      setEntrega(lleno)
      const e = {}
      if (!prop.nombre.trim()) e.nombre = 'Escribe tu nombre'
      if (digitos(prop.whatsapp).length < 10) e.whatsapp = 'Escribe un WhatsApp válido (10 dígitos)'
      if (!lleno.direccion.trim()) e.direccion = 'Escribe la dirección'
      if (!lleno.ciudad.trim()) e.ciudad = 'Escribe la ciudad'
      if (!lleno.recibe.trim()) e.recibe = 'Escribe quién recibe'
      if (digitos(lleno.telefono).length < 7) e.telefono = 'Escribe un teléfono de contacto'
      setErrores(e)
      return Object.keys(e).length ? 'Revisa los campos marcados.' : ''
    }
    return ''
  }

  function siguiente() {
    const msg = validarPaso()
    if (msg) { setError(msg); return }
    irA(paso + 1)
  }

  async function enviar() {
    if (cedulas.some(c => c.recortando || c.pendientes > 0)) { setError('Danos unos segundos: estamos terminando de recortar la foto.'); return }
    if (deLista && !vetElegida) { setError('Escoge tu veterinaria.'); return }
    if (!reviso) { setError('Revisa cada cédula y marca que los datos están bien: así quedarán impresos.'); return }
    if (!esAliado) {
      if (!pago.modo) { setError('Escoge cómo vas a pagar.'); return }
      if (pago.modo === 'COMPROBANTE' && (!pago.metodo || !pago.comprobante_url)) { setError('Escoge el medio de pago y adjunta el comprobante.'); return }
    }
    if (!autorizo) {
      setErrAutorizo(esAliado ? 'Necesitamos esta declaración para recibir los datos de los dueños.' : 'Necesitamos tu autorización para tratar tus datos y atender el pedido.')
      return
    }
    setEnviando(true); setError('')
    try {
      const b = await asegurarBorrador()
      const r = await cedulasEnviar({
        borrador: b, token: token || null,
        // Enlace único de veterinarias: la que escogió de la lista.
        aliado_id: deLista ? vetElegida.id : null,
        autorizacion: { aceptada: true, politica_version: POLITICA_VERSION },
        confirmo_datos: true,
        cedulas: cedulas.map(c => ({
          recordatorio_id: c.recordatorio_id, cantidad: c.cantidad,
          tamano_mini: producto(c.recordatorio_id)?.lleva_mini ? c.tamano_mini : null,
          foto_url: c.foto_url, foto_recorte_url: c.foto_recorte_url || null, mascota: c.mascota,
          // Opcionales; el backend ignora las que no aplican al producto.
          foto_huella_url: c.foto_huella_url || null, foto_huella_recorte_url: c.foto_huella_recorte_url || null,
          foto_qr_url: c.foto_qr_url || null,
          foto_mini_url: c.foto_mini_url || null, foto_mini_recorte_url: c.foto_mini_recorte_url || null,
          responsable: esAliado ? c.responsable : null,
        })),
        propietario: esAliado ? null : prop,
        entrega: esAliado ? null : entrega,
        pago: esAliado ? null : (pago.modo === 'DESPUES' ? { modo: 'DESPUES' } : pago),
        observaciones: obs,
      })
      if ((r.status === 200 || r.status === 201) && r.ok) {
        setResultado(r); setFase('exito'); window.scrollTo({ top: 0 })
        return
      }
      setError(r.error === 'falta_autorizacion' ? r.mensaje : (r.error || 'No se pudo enviar el pedido. Intenta de nuevo.'))
    } catch {
      setError('Hubo un problema de conexión. Revisa tu internet e intenta de nuevo.')
    } finally { setEnviando(false) }
  }

  /** Los datos de una cédula tal como los pinta la tarjeta. */
  function vista(c) {
    const p = producto(c.recordatorio_id)
    const resp = esAliado ? c.responsable : { nombre: nombreCompleto(prop), whatsapp: prop.whatsapp, telefono2: prop.telefono }
    return {
      nombre: c.mascota.nombre, raza: c.mascota.raza, sexo: c.mascota.sexo, color: c.mascota.color,
      especie: especies.find(e => String(e.id) === String(c.mascota.especie_id))?.nombre || '',
      ciudad: lugarNacimiento(c.mascota.ciudad_nacimiento, c.mascota.departamento_nacimiento), nacimiento: fechaLegible(c.mascota.fecha_nacimiento),
      chip: c.mascota.chip, foto: c.foto_url, recorte: c.foto_recorte_url, recortando: c.recortando,
      responsable: resp.nombre, contacto: digitos(resp.whatsapp), adicional: digitos(resp.telefono2),
      producto: p?.nombre || '', tamano: p?.lleva_mini ? c.tamano_mini : '',
      tipo: p?.tipo || 'GRANDE', nacimientoISO: c.mascota.fecha_nacimiento, hoyISO: hoy,
    }
  }
  /** Las fotos opcionales de una cédula, como las espera `VistaCedula`. */
  function imagenesDe(c) {
    const una = (o, r) => (r ? { url: r, recortada: true } : o ? { url: o, recortada: false } : null)
    return {
      mini: una(c.foto_mini_url, c.foto_mini_recorte_url),
      huella: una(c.foto_huella_url, c.foto_huella_recorte_url),
      qr: una(c.foto_qr_url, ''),
    }
  }

  // ── Pantallas de estado ──────────────────────────────────────────────────
  if (fase === 'cargando') return <Marco><div className="flex-1 flex items-center justify-center py-32"><Loader2 className="animate-spin" style={{ color: VERDE }} /></div></Marco>
  if (fase === 'error' || fase === 'cerrado' || fase === 'enlace') return (
    <Marco>
      <div className="text-center py-24 px-6">
        <div className="mx-auto w-fit mb-4"><Ilustracion nombre="rama" tam={64} /></div>
        <h1 className="text-[20px] font-bold" style={{ color: HONDO }}>
          {fase === 'cerrado' ? 'No estamos recibiendo pedidos de cédulas por ahora'
            : fase === 'enlace' ? 'Este enlace de veterinaria no es válido'
            : 'No pudimos cargar el formulario'}
        </h1>
        <p className="text-[14px] mt-2 max-w-sm mx-auto" style={{ color: APAGADO }}>
          {fase === 'cerrado' ? 'Escríbenos por WhatsApp y con gusto te ayudamos.'
            : fase === 'enlace' ? 'Pídenos de nuevo tu enlace por WhatsApp y te lo enviamos.'
            : 'Revisa tu conexión y vuelve a intentarlo.'}
        </p>
        {fase === 'error' && (
          <button type="button" onClick={() => window.location.reload()}
            className="cac-foco mt-5 px-4 py-2.5 rounded-xl text-[13px] font-bold text-white inline-flex items-center gap-1.5" style={{ background: VERDE }}>
            <RefreshCw size={14} /> Reintentar
          </button>
        )}
      </div>
    </Marco>
  )
  if (fase === 'exito') return (
    <Marco>
      <div className="text-center py-14 px-6 max-w-md mx-auto">
        <div className="mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-5" style={{ background: CLARO }}>
          <Check size={30} style={{ color: VERDE }} />
        </div>
        <h1 className="text-[22px] font-bold" style={{ color: HONDO }}>¡Recibimos tu pedido!</h1>
        <div className="mt-4 rounded-2xl border text-left" style={{ background: 'white', borderColor: BORDE }}>
          {(resultado?.pedidos || []).map(p => (
            <div key={p.numero} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13.5px] border-b" style={{ color: TINTA, borderColor: BORDE }}>
              <span><strong>CR-{p.numero}</strong> · {p.mascota}</span>
              <span className="font-semibold">{fmt(p.total)}</span>
            </div>
          ))}
          <div className="px-4 py-2.5 flex items-center justify-between text-[15px] font-bold" style={{ color: TINTA }}>
            <span>{esAliado ? 'A ti te queda en' : 'Total'}</span><span style={{ color: ORO }}>{fmt(resultado?.total)}</span>
          </div>
        </div>
        <p className="text-[14px] mt-4 leading-relaxed" style={{ color: APAGADO }}>
          {esAliado
            ? `Vamos a elaborar ${(resultado?.pedidos || []).length > 1 ? 'las cédulas' : 'la cédula'} y la entregamos en ${aliado.nombre}. Te avisaremos por WhatsApp cuando esté lista.`
            : pago.modo === 'DESPUES'
              ? 'Te escribiremos por WhatsApp para coordinar el pago y empezar a elaborar tu cédula.'
              : 'Vamos a verificar tu pago y empezamos a elaborar tu cédula. Te escribiremos por WhatsApp.'}
        </p>
        <p className="text-[12.5px] mt-3" style={{ color: APAGADO }}>Guarda el número del pedido: con él te ayudamos más rápido.</p>
        {esAliado && (
          <button type="button" onClick={() => window.location.reload()}
            className="cac-foco mt-6 px-4 py-2.5 rounded-xl text-[13px] font-bold text-white" style={{ background: VERDE }}>
            Hacer otro pedido
          </button>
        )}
        <p className="mt-8 text-[13px]" style={{ color: APAGADO }}>Camino al Cielo 🌿</p>
      </div>
    </Marco>
  )

  // ── Formulario ───────────────────────────────────────────────────────────
  const esUltimo = paso === PASOS.length - 1
  // ── Enlace único de veterinarias: primero, cuál es la suya ────────────────
  // David (30-nov-2026): «uno solo para todas las veterinarias, lista
  // desplegable; si no sale, le da la opción de registrarse».
  if (deLista && !vetElegida) {
    const sinTildes = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    const q = sinTildes(buscaVet).trim()
    const lista = (cfg.veterinarias || []).filter(v => !q || sinTildes(`${v.nombre} ${v.barrio || ''} ${v.localidad || ''} ${v.ciudad || ''}`).includes(q))
    return (
      <Marco>
        <div className="px-4 pt-8 pb-10 max-w-xl mx-auto w-full">
          <div className="text-center">
            <div className="text-[12px] font-bold tracking-[0.18em] uppercase" style={{ color: VERDE }}>Camino al Cielo · Veterinarias aliadas</div>
            <h1 className="text-[23px] font-bold leading-tight mt-1" style={{ color: HONDO }}>Cédulas para tus pacientes</h1>
            <p className="text-[13.5px] mt-1.5" style={{ color: APAGADO }}>
              Escoge tu veterinaria. Verás el precio al público (el que paga la familia) y, debajo, en cuánto te queda a ti como aliado. Las cédulas se entregan en tu establecimiento.
            </p>
          </div>
          <Tarjeta className="mt-5">
            <label htmlFor="busca-vet" className={LABEL} style={{ color: TINTA }}>¿De qué veterinaria nos escribes?</label>
            <input id="busca-vet" className={INPUT} style={{ borderColor: BORDE }} placeholder="Escribe el nombre o el barrio…" autoComplete="off"
              value={buscaVet} onChange={e => setBuscaVet(e.target.value)} />
            <div className="mt-2 max-h-[46vh] overflow-y-auto rounded-xl border" style={{ borderColor: BORDE }} role="listbox" aria-label="Veterinarias aliadas">
              {lista.slice(0, 60).map(v => (
                <button key={v.id} type="button" role="option" aria-selected="false"
                  onClick={() => { setVetElegida(v); setBuscaVet(''); window.scrollTo({ top: 0 }) }}
                  className="cac-foco w-full text-left px-3.5 py-3 border-b last:border-b-0 flex items-center gap-3 hover:bg-[#F3F7F4]" style={{ borderColor: BORDE }}>
                  <Store size={16} className="shrink-0" style={{ color: VERDE }} />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold truncate" style={{ color: HONDO }}>{v.nombre}</span>
                    <span className="block text-[12px] truncate" style={{ color: APAGADO }}>{[v.barrio || v.localidad, v.ciudad].filter(Boolean).join(' · ') || 'Aliada'}</span>
                  </span>
                  <ChevronRight size={15} className="ml-auto shrink-0" style={{ color: APAGADO }} />
                </button>
              ))}
              {lista.length === 0 && (
                <p className="px-3.5 py-5 text-[13px] text-center" style={{ color: APAGADO }}>
                  {q ? 'No encontramos una veterinaria con ese nombre.' : 'Todavía no hay veterinarias en la lista.'}
                </p>
              )}
              {lista.length > 60 && <p className="px-3.5 py-2 text-[11.5px] text-center" style={{ color: APAGADO }}>Hay más: escribe el nombre para encontrarla.</p>}
            </div>
            <div className="mt-4 rounded-xl px-3.5 py-3 text-[13px]" style={{ background: PAPEL2, color: TINTA }}>
              ¿Tu veterinaria no aparece?{' '}
              <a href="#/aliado" className="cac-foco font-bold underline" style={{ color: VERDE }}>Regístrala como aliada</a>
              {' '}y te activamos el precio de aliado. Mientras tanto puedes pedir la cédula con el{' '}
              <a href="#/cedula" className="cac-foco font-semibold underline" style={{ color: VERDE }}>formulario de familias</a>.
            </div>
          </Tarjeta>
        </div>
      </Marco>
    )
  }

  return (
    <Marco>
      <div ref={arriba} className="px-4 pt-7 pb-3 text-center">
        <div className="text-[12px] font-bold tracking-[0.18em] uppercase" style={{ color: VERDE }}>Camino al Cielo</div>
        <h1 className="text-[24px] font-bold leading-tight mt-1" style={{ color: HONDO }}>Diseña la cédula de tu mascota</h1>
        <p className="text-[13.5px] mt-1.5 max-w-md mx-auto" style={{ color: APAGADO }}>
          Llena sus datos, sube su foto y mira cómo va quedando. Como los registres, así quedarán impresos.
        </p>
      </div>

      {esAliado && aliado && (
        <div className="px-4 max-w-3xl mx-auto w-full mb-4">
          <div className="rounded-2xl border px-4 py-3 flex items-start gap-3 text-[13px]" style={{ background: CLARO, borderColor: '#C9DDCF', color: HONDO }}>
            <Store size={18} className="shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">{aliado.nombre}</div>
              <div style={{ color: TINTA }}>
                El precio grande es el <strong>precio al público</strong>, el que paga la familia; debajo está en cuánto te queda a ti como aliado. Las cédulas se entregan en el establecimiento
                {aliado.direccion ? `: ${aliado.direccion}${aliado.barrio ? `, ${aliado.barrio}` : ''}` : ''}.
                {deLista && (
                  <button type="button" onClick={() => setVetElegida(null)} className="cac-foco ml-1 font-semibold underline">Cambiar veterinaria</button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pasos */}
      <div className="flex items-center justify-center gap-1.5 px-4 mb-5 flex-wrap">
        {PASOS.map((nombre, i) => (
          <span key={nombre} className="text-[11px] font-semibold px-2.5 py-1 rounded-full"
            style={paso === i ? { background: HONDO, color: 'white' }
              : paso > i ? { background: CLARO, color: VERDE } : { background: PAPEL2, color: APAGADO }}>
            {i + 1}. {nombre}
          </span>
        ))}
      </div>

      <div className="px-4 pb-40 max-w-3xl mx-auto w-full space-y-4">
        {/* ── Mascotas: una cédula abierta a la vez, las demás resumidas ── */}
        {nombrePaso === 'Mascotas' && (
          <>
            {cedulas.map((c, i) => {
              const p = producto(c.recordatorio_id)
              const falta = faltantes(c, productos, esAliado, hoy)
              if (i !== abierta) {
                return (
                  <div key={c.k} className="rounded-2xl border px-4 py-3 flex items-center gap-3" style={{ background: 'white', borderColor: BORDE }}>
                    <div className="w-11 h-11 rounded-xl overflow-hidden shrink-0 flex items-center justify-center" style={{ background: PAPEL2 }}>
                      {c.foto_url ? <img src={c.foto_url} alt="" className="w-full h-full object-cover" /> : <Camera size={16} style={{ color: APAGADO }} />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-bold truncate uppercase" style={{ color: TINTA }}>{c.mascota.nombre || `Cédula ${i + 1}`}</div>
                      <div className="text-[12px] truncate" style={{ color: falta.length ? ORO : APAGADO }}>
                        {falta.length ? 'Falta completar' : `${p?.nombre || ''}${c.cantidad > 1 ? ` ×${c.cantidad}` : ''} · ${esAliado ? `Público ${fmt(publicoDe(c))} · a ti ${fmt((p?.precio || 0) * c.cantidad)}` : fmt((p?.precio || 0) * c.cantidad)}`}
                      </div>
                    </div>
                    <button type="button" onClick={() => { setAbierta(i); setError('') }} aria-label="Editar"
                      className="cac-foco w-9 h-9 rounded-xl border flex items-center justify-center" style={{ borderColor: BORDE, color: TINTA }}><Pencil size={14} /></button>
                    <button type="button" onClick={() => quitar(c.k)} aria-label="Quitar"
                      className="cac-foco w-9 h-9 rounded-xl border flex items-center justify-center text-red-600" style={{ borderColor: BORDE }}><Trash2 size={14} /></button>
                  </div>
                )
              }
              const err = campo => (marcar && falta.includes(campo) ? 'Falta este dato' : null)
              return (
                <Tarjeta key={c.k} className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[15px] font-bold" style={{ color: HONDO }}>
                      {cedulas.length > 1 ? `Cédula ${i + 1} de ${cedulas.length}` : 'La cédula'}
                    </p>
                    {cedulas.length > 1 && (
                      <button type="button" onClick={() => quitar(c.k)} className="cac-foco text-[12px] font-semibold text-red-600 flex items-center gap-1">
                        <Trash2 size={12} /> Quitar
                      </button>
                    )}
                  </div>

                  {/* Tipo de cédula */}
                  <Campo label="Tipo de cédula" error={err('el tipo de cédula')}>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {productos.map(pr => {
                        const on = c.recordatorio_id === pr.id
                        return (
                          <button key={pr.id} type="button" aria-pressed={on}
                            onClick={() => cambiar(c.k, { recordatorio_id: pr.id, tamano_mini: pr.lleva_mini ? c.tamano_mini : '' })}
                            className="cac-foco text-left rounded-xl border-2 p-3 transition-colors"
                            style={on ? { borderColor: VERDE, background: CLARO } : { borderColor: BORDE, background: 'white' }}>
                            <div className="text-[13.5px] font-bold leading-snug" style={{ color: TINTA }}>{pr.nombre}</div>
                            {/* A la veterinaria se le muestra primero el precio al público (el que
                                debe cobrar) y debajo el suyo, para que no venda al precio de aliado. */}
                            {esAliado && pr.precio_publico > pr.precio ? (
                              <>
                                <div className="text-[10.5px] font-semibold uppercase tracking-wide mt-1" style={{ color: APAGADO }}>Precio al público</div>
                                <div className="text-[15px] font-bold leading-tight" style={{ color: ORO }}>{fmt(pr.precio_publico)}</div>
                                <div className="text-[12px] font-semibold mt-0.5" style={{ color: VERDE }}>A ti te queda en {fmt(pr.precio)}</div>
                              </>
                            ) : (
                              <div className="text-[14px] font-bold mt-0.5" style={{ color: ORO }}>{fmt(pr.precio)}</div>
                            )}
                            {pr.descripcion && <div className="text-[11.5px] mt-1 leading-snug" style={{ color: APAGADO }}>{pr.descripcion}</div>}
                          </button>
                        )
                      })}
                    </div>
                  </Campo>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {p?.lleva_mini && (
                      <Campo label="Tamaño de la mini cédula" error={err('el tamaño de la mini')} ayuda="Solo cambia el tamaño; el precio es el mismo.">
                        <div className="flex gap-2">
                          {(cfg?.tamanos_mini || []).map(tm => (
                            <Opcion key={tm} activo={c.tamano_mini === tm} onClick={() => cambiar(c.k, { tamano_mini: tm })} className="flex-1">{tm}</Opcion>
                          ))}
                        </div>
                      </Campo>
                    )}
                    <Campo label="¿Cuántas de esta misma mascota?">
                      <div className="flex items-center gap-2">
                        <button type="button" aria-label="Una menos" disabled={c.cantidad <= 1} onClick={() => cambiar(c.k, { cantidad: Math.max(1, c.cantidad - 1) })}
                          className="cac-foco w-10 h-10 rounded-xl border flex items-center justify-center disabled:opacity-40" style={{ borderColor: BORDE }}><Minus size={15} /></button>
                        <span className="w-8 text-center text-[16px] font-bold" style={{ color: TINTA }}>{c.cantidad}</span>
                        <button type="button" aria-label="Una más" disabled={c.cantidad >= maxCant} onClick={() => cambiar(c.k, { cantidad: Math.min(maxCant, c.cantidad + 1) })}
                          className="cac-foco w-10 h-10 rounded-xl border flex items-center justify-center disabled:opacity-40" style={{ borderColor: BORDE }}><Plus size={15} /></button>
                      </div>
                    </Campo>
                  </div>

                  {/* Datos + vista previa: en el computador, lado a lado */}
                  <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-4">
                    <div className="space-y-3">
                      <Campo label="Nombre de la mascota" error={err('el nombre')}>
                        <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={60} value={c.mascota.nombre}
                          onChange={e => cambiarMascota(c.k, { nombre: e.target.value })} />
                      </Campo>
                      <Campo label="Especie" error={err('la especie')}>
                        <div className="flex flex-wrap gap-2">
                          {especies.map(es => (
                            <Opcion key={es.id} activo={String(c.mascota.especie_id) === String(es.id)} onClick={() => cambiarMascota(c.k, { especie_id: String(es.id) })}>{es.nombre}</Opcion>
                          ))}
                        </div>
                      </Campo>
                      <div className="grid grid-cols-2 gap-3">
                        <Campo label="Género" error={err('el género')}>
                          <div className="flex gap-2">
                            {['Macho', 'Hembra'].map(s => (
                              <Opcion key={s} activo={c.mascota.sexo === s} onClick={() => cambiarMascota(c.k, { sexo: s })} className="flex-1">{s}</Opcion>
                            ))}
                          </div>
                        </Campo>
                        <Campo label="Raza" error={err('la raza')}>
                          <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={60} value={c.mascota.raza}
                            onChange={e => cambiarMascota(c.k, { raza: e.target.value })} />
                        </Campo>
                      </div>
                      <Campo label="Color" error={err('el color')}>
                        <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={60} placeholder="Negro con blanco" value={c.mascota.color}
                          onChange={e => cambiarMascota(c.k, { color: e.target.value })} />
                      </Campo>
                      <div className="grid grid-cols-2 gap-3">
                        <Campo label="Fecha de nacimiento" error={err('la fecha de nacimiento')}>
                          <input type="date" max={hoy} className={INPUT} style={{ borderColor: BORDE }} value={c.mascota.fecha_nacimiento}
                            onChange={e => cambiarMascota(c.k, { fecha_nacimiento: e.target.value })} />
                        </Campo>
                        <Campo label="Departamento de nacimiento" error={err('el departamento de nacimiento')}>
                          <select className={INPUT} style={{ borderColor: BORDE }} value={c.mascota.departamento_nacimiento || ''}
                            onChange={e => cambiarMascota(c.k, { departamento_nacimiento: e.target.value })}>
                            <option value="">Escoge…</option>
                            {DEPARTAMENTOS.map(d => <option key={d} value={d}>{d}</option>)}
                            <option value={FUERA_DE_COLOMBIA}>{FUERA_DE_COLOMBIA}</option>
                          </select>
                        </Campo>
                      </div>
                      <Campo label="Ciudad de nacimiento" error={err('la ciudad de nacimiento')}
                        ayuda={c.mascota.ciudad_nacimiento.trim()
                          ? `En la cédula sale: ${lugarNacimiento(c.mascota.ciudad_nacimiento, c.mascota.departamento_nacimiento)}`
                          : 'Si nació en Bogotá, el departamento es Cundinamarca.'}>
                        <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={60} value={c.mascota.ciudad_nacimiento}
                          placeholder="Medellín" onChange={e => cambiarMascota(c.k, { ciudad_nacimiento: e.target.value })} />
                      </Campo>
                      <Campo label="Número de chip" opcional>
                        <input className={INPUT} style={{ borderColor: BORDE }} maxLength={40} value={c.mascota.chip}
                          onChange={e => cambiarMascota(c.k, { chip: e.target.value })} />
                      </Campo>

                      {esAliado && (
                        <div className="rounded-xl p-3 space-y-3" style={{ background: PAPEL }}>
                          <p className="text-[13px] font-bold" style={{ color: HONDO }}>Dueño de la mascota</p>
                          <Campo label="Adulto responsable" error={err('el adulto responsable')}>
                            <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={80} value={c.responsable.nombre}
                              onChange={e => cambiarResp(c.k, { nombre: e.target.value })} />
                          </Campo>
                          <div className="grid grid-cols-2 gap-3">
                            <Campo label="Número de contacto" error={err('el número de contacto (10 dígitos)')}>
                              <input className={INPUT} style={{ borderColor: BORDE }} inputMode="tel" placeholder="3001234567" value={c.responsable.whatsapp}
                                onChange={e => cambiarResp(c.k, { whatsapp: e.target.value })} />
                            </Campo>
                            <Campo label="Número adicional" opcional>
                              <input className={INPUT} style={{ borderColor: BORDE }} inputMode="tel" value={c.responsable.telefono2}
                                onChange={e => cambiarResp(c.k, { telefono2: e.target.value })} />
                            </Campo>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
                      <Campo label="Foto de la mascota" error={err('la foto')}>
                        <label className="cac-foco flex items-center gap-3 px-3.5 py-3 rounded-xl border-2 border-dashed cursor-pointer text-[13px]"
                          style={{ borderColor: c.foto_url ? VERDE : BORDE, color: c.foto_url ? VERDE : APAGADO, background: PAPEL }}>
                          {subiendo[c.k] ? <Loader2 size={18} className="animate-spin" /> : c.foto_url ? <Check size={18} /> : <Camera size={18} />}
                          <span className="font-semibold">{subiendo[c.k] ? 'Subiendo…' : c.foto_url ? 'Foto lista — toca para cambiarla' : 'Subir foto'}</span>
                          <input type="file" accept="image/*" className="sr-only" disabled={!!subiendo[c.k]}
                            onChange={e => { subirFoto(c.k, e.target.files?.[0]); e.target.value = '' }} />
                        </label>
                        {!c.foto_url && <p className="text-[11.5px] mt-1" style={{ color: APAGADO }}>De frente, con buena luz y que se le vea bien la carita.</p>}
                        {c.aviso_foto && <p className="text-[11.5px] mt-1" style={{ color: ORO }}>{c.aviso_foto}</p>}
                      </Campo>
                      {/* Fotos opcionales, según el producto. Ninguna frena el pedido. */}
                      {(() => {
                        const tipo = producto(c.recordatorio_id)?.tipo
                        if (!tipo) return null
                        const extra = (ranura, label, ayuda) => (
                          <FotoOpcional key={ranura} label={label} ayuda={ayuda} url={c[`foto_${ranura}_url`]}
                            subiendo={!!subiendo[`${c.k}:${ranura}`]}
                            onArchivo={f => subirExtra(c.k, ranura, f)} onQuitar={() => quitarExtra(c.k, ranura)} />
                        )
                        return (
                          <div className="space-y-2.5">
                            {tipo !== 'MINI' && extra('huella', 'Foto de su huella o patica', 'Va en el reverso de la cédula grande. Si no la tienes, ponemos una huella de nuestro diseño.')}
                            {tipo !== 'GRANDE' && extra('qr', 'Foto del código QR de tu WhatsApp', 'Va en el reverso de la mini. Si no la subes, hacemos el QR con tu número de contacto.')}
                            {tipo === 'COMBO' && extra('mini', 'Otra foto para la mini cédula', 'Si quieres una foto distinta en la mini. Si no, usamos la misma.')}
                          </div>
                        )
                      })()}
                      <div>
                        <p className="text-[12px] font-semibold mb-1.5" style={{ color: TINTA }}>Así va quedando</p>
                        <div className="space-y-2.5">
                          {carasDe(vista(c).tipo, c.tamano_mini).map(cara => <VistaCedula key={cara} datos={vista(c)} cara={cara} imagenes={imagenesDe(c)} />)}
                        </div>
                        <p className="text-[11px] mt-1.5 leading-snug" style={{ color: APAGADO }}>
                          {c.recortando ? 'Estamos recortando su carita… puedes seguir llenando los datos.'
                            : c.foto_recorte_url ? 'Así queda su carita recortada. Si no te gusta, prueba con otra foto; igual la revisamos antes de imprimir.'
                            : 'En la cédula impresa recortamos la foto para que quede solo su carita.'}
                        </p>
                      </div>
                    </div>
                  </div>
                </Tarjeta>
              )
            })}
            <button type="button" onClick={agregar}
              className="cac-foco w-full py-3 rounded-2xl border-2 border-dashed text-[13.5px] font-bold flex items-center justify-center gap-1.5"
              style={{ borderColor: VERDE, color: VERDE, background: 'white' }}>
              <Plus size={15} /> Agregar otra mascota
            </button>
          </>
        )}

        {/* ── Tus datos (solo familias) ── */}
        {nombrePaso === 'Tus datos' && (
          <>
            <Tarjeta className="space-y-3">
              <p className="text-[14px] font-bold" style={{ color: HONDO }}>Adulto responsable</p>
              <p className="text-[12.5px] -mt-1" style={{ color: APAGADO }}>Tu nombre y tus números van impresos en la cédula, para que te avisen si tu mascota se pierde.</p>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Nombre" error={errores.nombre}>
                  <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={80} value={prop.nombre} onChange={e => setProp(p => ({ ...p, nombre: e.target.value }))} />
                </Campo>
                <Campo label="Apellido" opcional>
                  <input className={`${INPUT} uppercase`} style={{ borderColor: BORDE }} maxLength={80} value={prop.apellido} onChange={e => setProp(p => ({ ...p, apellido: e.target.value }))} />
                </Campo>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Número de contacto (WhatsApp)" error={errores.whatsapp}>
                  <input className={INPUT} style={{ borderColor: BORDE }} inputMode="tel" placeholder="3001234567" value={prop.whatsapp} onChange={e => setProp(p => ({ ...p, whatsapp: e.target.value }))} />
                </Campo>
                <Campo label="Número adicional" opcional>
                  <input className={INPUT} style={{ borderColor: BORDE }} inputMode="tel" value={prop.telefono} onChange={e => setProp(p => ({ ...p, telefono: e.target.value }))} />
                </Campo>
              </div>
              <Campo label="Correo" opcional>
                <input className={INPUT} style={{ borderColor: BORDE }} type="email" value={prop.email} onChange={e => setProp(p => ({ ...p, email: e.target.value }))} />
              </Campo>
            </Tarjeta>
            <Tarjeta className="space-y-3">
              <p className="text-[14px] font-bold" style={{ color: HONDO }}>¿A dónde te la enviamos?</p>
              <Campo label="Dirección de entrega" error={errores.direccion}>
                <input className={INPUT} style={{ borderColor: BORDE }} placeholder="Calle 45 # 12-34, apto 301" value={entrega.direccion} onChange={e => setEntrega(x => ({ ...x, direccion: e.target.value }))} />
              </Campo>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Ciudad" error={errores.ciudad}>
                  <input className={INPUT} style={{ borderColor: BORDE }} value={entrega.ciudad} onChange={e => setEntrega(x => ({ ...x, ciudad: e.target.value }))} />
                </Campo>
                <Campo label="Barrio" opcional>
                  <input className={INPUT} style={{ borderColor: BORDE }} value={entrega.barrio} onChange={e => setEntrega(x => ({ ...x, barrio: e.target.value }))} />
                </Campo>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Nombre de quien recibe" opcional error={errores.recibe} ayuda="Si lo dejas vacío, recibes tú.">
                  <input className={INPUT} style={{ borderColor: BORDE }} placeholder={nombreCompleto(prop)} value={entrega.recibe} onChange={e => setEntrega(x => ({ ...x, recibe: e.target.value }))} />
                </Campo>
                <Campo label="Teléfono de quien recibe" opcional error={errores.telefono} ayuda="Si lo dejas vacío, usamos tu número.">
                  <input className={INPUT} style={{ borderColor: BORDE }} inputMode="tel" placeholder={prop.whatsapp} value={entrega.telefono} onChange={e => setEntrega(x => ({ ...x, telefono: e.target.value }))} />
                </Campo>
              </div>
              <Campo label="Indicaciones para la entrega" opcional>
                <input className={INPUT} style={{ borderColor: BORDE }} placeholder="Portería, horario, punto de referencia…" value={entrega.indicaciones} onChange={e => setEntrega(x => ({ ...x, indicaciones: e.target.value }))} />
              </Campo>
            </Tarjeta>
          </>
        )}

        {/* ── Confirmar: cada cédula por los dos lados ── */}
        {nombrePaso === 'Confirmar' && (
          <>
            <Tarjeta className="space-y-4">
              <div>
                <p className="text-[15px] font-bold" style={{ color: HONDO }}>Revisa cada cédula</p>
                <p className="text-[12.5px] mt-0.5" style={{ color: APAGADO }}>Así quedarán impresos los datos. Si algo está mal, corrígelo ahora: después de imprimir no se puede cambiar.</p>
              </div>
              {cedulas.map((c, i) => {
                const p = producto(c.recordatorio_id)
                const v = vista(c)
                return (
                  <div key={c.k} className="rounded-xl border p-3 space-y-2.5" style={{ borderColor: BORDE, background: PAPEL }}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[13px] font-bold" style={{ color: TINTA }}>
                        {p?.nombre}{v.tamano ? ` · ${v.tamano}` : ''}{c.cantidad > 1 ? ` ×${c.cantidad}` : ''}
                        <span className="font-semibold" style={{ color: ORO }}> · {fmt(esAliado ? publicoDe(c) : (p?.precio || 0) * c.cantidad)}</span>
                      </div>
                      <button type="button" onClick={() => { setAbierta(i); setReviso(false); irA(0) }}
                        className="cac-foco text-[12px] font-bold flex items-center gap-1 px-2.5 py-1.5 rounded-lg border bg-white" style={{ borderColor: BORDE, color: VERDE }}>
                        <Pencil size={12} /> Corregir
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {carasDe(v.tipo, v.tamano).map(cara => <VistaCedula key={cara} datos={v} cara={cara} />)}
                    </div>
                  </div>
                )
              })}
              <label className="cac-foco flex items-start gap-2.5 rounded-xl border-2 p-3 cursor-pointer text-[13.5px] font-semibold"
                style={reviso ? { borderColor: VERDE, background: CLARO, color: HONDO } : { borderColor: ORO, background: '#FDF6E3', color: TINTA }}>
                <input type="checkbox" className="mt-0.5 w-4 h-4 accent-[#2F6B49]" checked={reviso} onChange={e => { setReviso(e.target.checked); if (e.target.checked) setError('') }} />
                <span>Revisé {cedulas.length > 1 ? 'cada cédula' : 'la cédula'}: los nombres, las fechas, los números y {cedulas.length > 1 ? 'las fotos' : 'la foto'} están bien y así deben imprimirse.</span>
              </label>
            </Tarjeta>

            <Tarjeta>
              <p className="text-[14px] font-bold mb-3" style={{ color: HONDO }}>Tu pedido</p>
              <div className="space-y-1.5 text-[13.5px]" style={{ color: TINTA }}>
                {cedulas.map(c => {
                  const p = producto(c.recordatorio_id)
                  return (
                    <div key={c.k} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate">{p?.nombre}{c.cantidad > 1 ? ` ×${c.cantidad}` : ''} · <span className="uppercase">{c.mascota.nombre}</span></span>
                      <span>{fmt(esAliado ? publicoDe(c) : (p?.precio || 0) * c.cantidad)}</span>
                    </div>
                  )
                })}
                {!esAliado && envio > 0 && <div className="flex justify-between gap-3" style={{ color: APAGADO }}><span>Envío</span><span>{fmt(envio)}</span></div>}
                <div className="flex justify-between gap-3 pt-2 mt-1 border-t text-[15px] font-bold" style={{ borderColor: BORDE }}>
                  <span>{esAliado ? 'Precio al público' : 'Total'}</span><span style={{ color: ORO }}>{fmt(esAliado ? totalPublico : total)}</span>
                </div>
                {esAliado && (
                  <div className="flex justify-between gap-3 text-[14px] font-bold" style={{ color: VERDE }}>
                    <span>A ti te queda en</span><span>{fmt(total)}</span>
                  </div>
                )}
              </div>
              {esAliado
                ? <p className="text-[12.5px] mt-3" style={{ color: APAGADO }}>Se entrega en {aliado.nombre}. A la familia se le cobra el precio al público; a nosotros nos pagas tu precio de aliado, que coordinamos contigo.</p>
                : <p className="text-[12.5px] mt-3" style={{ color: APAGADO }}>Entrega en {entrega.direccion}{entrega.barrio ? `, ${entrega.barrio}` : ''}, {entrega.ciudad} · recibe {entrega.recibe}.</p>}
            </Tarjeta>

            {!esAliado && (
              <Tarjeta className="space-y-3">
                <p className="text-[14px] font-bold" style={{ color: HONDO }}>¿Cómo quieres pagar?</p>
                {[{ v: 'COMPROBANTE', l: 'Ya pagué — adjunto el comprobante' }, { v: 'DESPUES', l: 'Prefiero pagar después — que me contacten' }].map(o => (
                  <button key={o.v} type="button" onClick={() => setPago(p => ({ ...p, modo: o.v }))} aria-pressed={pago.modo === o.v}
                    className="cac-foco w-full text-left px-4 py-3 rounded-xl border-2 text-[13.5px] font-semibold flex items-center gap-2"
                    style={pago.modo === o.v ? { borderColor: VERDE, background: CLARO, color: HONDO } : { borderColor: BORDE, color: TINTA }}>
                    <span className="w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0" style={{ borderColor: pago.modo === o.v ? VERDE : BORDE }}>
                      {pago.modo === o.v && <span className="w-2 h-2 rounded-full" style={{ background: VERDE }} />}
                    </span>
                    {o.l}
                  </button>
                ))}
                {cfg?.datos_pago && pago.modo !== 'DESPUES' && (
                  <div className="rounded-xl p-3 text-[13px] whitespace-pre-wrap" style={{ background: PAPEL, color: TINTA }}>
                    <p className="font-bold mb-1" style={{ color: HONDO }}>Datos para el pago</p>{cfg.datos_pago}
                  </div>
                )}
                {pago.modo === 'COMPROBANTE' && (
                  <div className="space-y-3">
                    <Campo label="Medio de pago">
                      <div className="flex flex-wrap gap-2">
                        {(cfg?.metodos_pago || []).map(m => (
                          <Opcion key={m} activo={pago.metodo === m} onClick={() => setPago(p => ({ ...p, metodo: m }))}>{METODO_LABEL[m] || m}</Opcion>
                        ))}
                      </div>
                    </Campo>
                    <Campo label="Comprobante">
                      <label className="cac-foco flex items-center gap-2 px-4 py-3 rounded-xl border-2 border-dashed cursor-pointer text-[13px]"
                        style={{ borderColor: pago.comprobante_url ? VERDE : BORDE, color: pago.comprobante_url ? VERDE : APAGADO }}>
                        {subiendo.comprobante ? <Loader2 size={16} className="animate-spin" />
                          : pago.comprobante_url ? <Check size={16} /> : <FileText size={16} />}
                        {pago.comprobante_url ? 'Comprobante adjunto — toca para cambiarlo' : 'Adjuntar foto o PDF del comprobante'}
                        <input type="file" accept="image/*,application/pdf" className="sr-only"
                          onChange={e => { subirComprobante(e.target.files?.[0]); e.target.value = '' }} />
                      </label>
                    </Campo>
                  </div>
                )}
                {pago.modo === 'DESPUES' && <p className="text-[13px]" style={{ color: APAGADO }}>Te escribiremos por WhatsApp para coordinar el pago.</p>}
              </Tarjeta>
            )}

            <Tarjeta>
              <Campo label="Observaciones" opcional>
                <textarea className={`${INPUT} resize-none`} rows={2} style={{ borderColor: BORDE }} value={obs} onChange={e => setObs(e.target.value)} />
              </Campo>
            </Tarjeta>
            <CasillaDatos variante={esAliado ? 'tercero' : 'titular'} tono="portal" checked={autorizo}
              onChange={v => { setAutorizo(v); if (v) setErrAutorizo(null) }} error={errAutorizo} />
          </>
        )}

        {error && (
          <div role="alert" className="flex items-start gap-2 px-4 py-3 rounded-xl text-[13px] border bg-red-50 border-red-200 text-red-700">
            <AlertCircle size={15} className="shrink-0 mt-0.5" /><span className="flex-1">{error}</span>
            <button type="button" aria-label="Cerrar" onClick={() => setError('')}><X size={14} /></button>
          </div>
        )}
      </div>

      {/* Barra fija: total + navegación */}
      <div className="fixed bottom-0 inset-x-0 border-t z-20" style={{ background: 'rgba(255,255,255,0.97)', borderColor: BORDE }}>
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="flex-1 min-w-0 text-[12px] leading-tight" style={{ color: APAGADO }}>
            <div>{cedulas.length} cédula{cedulas.length === 1 ? '' : 's'}{!esAliado && envio > 0 ? ` · Envío ${fmt(envio)}` : ''}</div>
            {esAliado ? (
              <>
                <div className="text-[15px] font-bold mt-0.5" style={{ color: TINTA }}>Al público {fmt(totalPublico)}</div>
                <div className="font-semibold" style={{ color: VERDE }}>A ti te queda en {fmt(total)}</div>
              </>
            ) : (
              <div className="text-[16px] font-bold mt-0.5" style={{ color: TINTA }}>Total {fmt(total)}</div>
            )}
          </div>
          {paso > 0 && (
            <button type="button" onClick={() => irA(paso - 1)} aria-label="Atrás" className="cac-foco px-3 py-2.5 rounded-xl border text-[13px] font-semibold flex items-center gap-1" style={{ borderColor: BORDE, color: TINTA }}>
              <ChevronLeft size={15} /> <span className="hidden sm:inline">Atrás</span>
            </button>
          )}
          {esUltimo ? (
            <button type="button" onClick={enviar} disabled={enviando || ocupado}
              className="cac-foco px-5 py-2.5 rounded-xl text-[13.5px] font-bold text-white flex items-center gap-1.5 disabled:opacity-60" style={{ background: HONDO }}>
              {enviando ? <><Loader2 size={15} className="animate-spin" /> Enviando…</> : <><Send size={15} /> Enviar pedido</>}
            </button>
          ) : (
            <button type="button" onClick={siguiente} disabled={ocupado}
              className="cac-foco px-5 py-2.5 rounded-xl text-[13.5px] font-bold text-white flex items-center gap-1 disabled:opacity-60" style={{ background: VERDE }}>
              Continuar <ChevronRight size={15} />
            </button>
          )}
        </div>
      </div>
    </Marco>
  )
}
