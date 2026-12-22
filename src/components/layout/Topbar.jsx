import { useLocation, useNavigate } from 'react-router-dom'
import { useState, useEffect, useRef } from 'react'
import { Bell } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { obtenerNoLeidas, marcarLeida, marcarTodasLeidas } from '@/lib/notificaciones'
import { sondearVisible } from '@/lib/sondeos'

const PAGE_META = {
  '/redes':        { title: 'Redes sociales', sub: 'Instagram, Facebook y reseñas de Google' },
  '/':             { title: 'Dashboard',              sub: 'Resumen operacional' },
  '/kanban':       { title: 'Tablero de servicios',   sub: 'Seguimiento en tiempo real' },
  '/registro':     { title: 'Nuevo servicio',         sub: 'Registro paso a paso' },
  '/eutanasias':   { title: 'Eutanasia compasiva',    sub: 'Servicio, agenda, veterinario y cierre' },
  '/calendario':   { title: 'Calendario',             sub: 'Fechas límite por servicio' },
  '/cuarto-frio':  { title: 'Cuarto frío',            sub: 'Control de ingreso y ubicación' },
  '/tenjo':        { title: 'Planta Tenjo',           sub: 'Traslados y procesos individuales' },
  '/produccion':   { title: 'Producción',             sub: 'Cola de recordatorios' },
  '/studio':       { title: 'Orbit Studio',           sub: 'Los agentes diseñan los recordatorios; el equipo imprime y arma' },
  '/inventario':   { title: 'Inventario',           sub: 'Insumos, kardex y costo de cada material' },
  '/imagenes':     { title: 'Imágenes',               sub: 'Solicitudes y recepción de fotos' },
  '/gestion':      { title: 'Gestión',                sub: 'Clientes, mascotas, aliados y personal' },
  '/nps':          { title: 'NPS & Postventa',        sub: 'Seguimiento post-entrega' },
  '/condolencias': { title: 'Condolencias',           sub: 'El mensaje de cariño al mes del fallecimiento' },
  '/ventas-posteriores': { title: 'Ventas posteriores', sub: 'Recordatorios, planes y cédulas que la familia pidió después del servicio' },
  '/pqr':          { title: 'PQR',                    sub: 'Lo que la familia nos dijo de cada servicio' },
  '/digitales':    { title: 'Digitales',              sub: 'Memorial, video y short — publicación y envío al cliente' },
  '/ofertas':      { title: 'Ofertas',                sub: 'Anuncios que ve el cliente en el portal de fotos' },
  '/compras-recordatorios': { title: 'Compras de recordatorios', sub: 'Cédula de mascota y recuerdos vendidos sin servicio funerario' },
  '/cedulas':      { title: 'Cédulas de mascota',     sub: 'Cómo va cada cédula, su pago y los ajustes antes de imprimir' },
  '/whatsapp':     { title: 'Bandeja de WhatsApp',   sub: 'Una bandeja por línea — lo que dijo el agente y lo que respondes tú' },
  '/agentes':      { title: 'Agentes IA',             sub: 'Una línea, un agente: su contexto, sus reglas y su voz' },
  '/costos-ia':    { title: 'Costos de la IA',        sub: 'Lo que se ha gastado de verdad, por proveedor y por canal' },
  '/plantillas-whatsapp': { title: 'Plantillas de WhatsApp', sub: 'Mensajes aprobados por Meta — los únicos que salen fuera de las 24 horas' },
  '/reportes':     { title: 'Reportes',               sub: 'Análisis operacional y financiero' },
  '/presequiales': { title: 'Pre-Exequiales', sub: 'Anuales y vitalicias · contratos y renovaciones' },
  '/configuracion':  { title: 'Configuración',        sub: 'Planes, recordatorios y catálogos' },
  '/lotes-grupales': { title: 'Lotes Grupales',       sub: 'Cremación y compostaje grupal' },
  '/finanzas':       { title: 'Finanzas',             sub: 'Cartera, comisiones y pagos' },
  '/recibos':        { title: 'Recibos',              sub: 'Lo que cobró cada técnico en la calle' },
  '/certificados':   { title: 'Certificados',         sub: 'Cremación, compostaje y su envío' },
}

const TIPO_ICON = {
  TECNICO_INICIO_RUTA:   '🚗',
  TECNICO_LLEGADA:       '📍',
  TECNICO_DECLINA:       '❌',
  REASIGNACION_TECNICO:  '🔄',
  REASIGNACION_REMOVIDO: '📋',
  CENIZAS_LISTAS:        '⚱️',
  COMPOSTAJE_LISTO:      '🌿',
  RESTOS_CALCICOS:       '⚠️',
  EVIDENCIAS_POR_REVISAR: '📸',
  PLANTAS_PENDIENTES:    '🌱',
  VENTA_POSTERIOR:       '🛍️',
  RECATEGORIZACION_PESO: '⚖️',   // trigger de la migr. 241: cada recategorización por peso/especie
  TRASLADO_AVANCE:       '🚐',   // el técnico recogió / entregó un traslado adicional (migr. 247)
  INGRESO_ADICIONAL:     '💵',   // el técnico registró plata por fuera del servicio (migr. 244)
}

/**
 * El título de la pantalla en la que estás.
 *
 * 🩸 Antes era `PAGE_META[pathname] ?? PAGE_META['/']`, así que CUALQUIER ruta
 * que no estuviera en el mapa anunciaba "Dashboard · Resumen operacional".
 * Pasaba en las tres que faltaban y, sobre todo, en todas las dinámicas:
 * configurando el agente de veterinarias la cabecera decía Dashboard.
 * Se busca el prefijo más largo que coincida, para que `/agentes/VETERINARIAS`
 * herede el de `/agentes` sin tener que enumerar cada agente.
 */
function metaDeRuta(pathname) {
  if (PAGE_META[pathname]) return PAGE_META[pathname]
  const prefijo = Object.keys(PAGE_META)
    .filter(k => k !== '/' && pathname.startsWith(k + '/'))
    .sort((a, b) => b.length - a.length)[0]
  return prefijo ? PAGE_META[prefijo] : PAGE_META['/']
}

export default function Topbar({ actions }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { personalData } = useAuth()
  const { title, sub } = metaDeRuta(pathname)

  const [notifs, setNotifs]     = useState([])
  const [abierto, setAbierto]   = useState(false)
  const dropRef                 = useRef(null)
  const lecturasMarcadas = useRef(0)

  const dateStr = new Date().toLocaleDateString('es-CO', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  })

  // Descartar respuestas anteriores a una marca de lectura o cambio de sesión.
  useEffect(() => {
    setNotifs([])
    setAbierto(false)
    if (!personalData?.id) return
    return sondearVisible(30_000, async vigente => {
      const version = lecturasMarcadas.current
      const lista = await obtenerNoLeidas(personalData.id)
      if (vigente() && version === lecturasMarcadas.current) setNotifs(lista)
    })
  }, [personalData?.id])

  // Cerrar al hacer click fuera
  useEffect(() => {
    const fn = e => { if (dropRef.current && !dropRef.current.contains(e.target)) setAbierto(false) }
    document.addEventListener('mousedown', fn)
    return () => document.removeEventListener('mousedown', fn)
  }, [])

  async function onClickNotif(n) {
    await marcarLeida(n.id)
    lecturasMarcadas.current++
    if (n.tipo === 'REDES') { setAbierto(false); navigate('/redes') }
    setNotifs(prev => prev.filter(x => x.id !== n.id))
  }

  async function leerTodas() {
    if (!personalData?.id) return
    await marcarTodasLeidas(personalData.id)
    lecturasMarcadas.current++
    setNotifs([])
  }

  return (
    <header
      className="bar-glass sticky top-14 z-30 flex items-center px-4 sm:px-6 gap-4"
      style={{ height: 56 }}
    >
      <div className="flex flex-col justify-center">
        <span className="text-[15px] font-semibold text-gray-900 leading-tight">{title}</span>
        {sub && <span className="text-[11px] text-gray-400 leading-tight font-medium">{sub}</span>}
      </div>

      <div className="ml-auto flex items-center gap-3">
        {actions}
        <span className="text-[11px] text-gray-400 font-medium hidden lg:block capitalize">{dateStr}</span>

        {/* Campana de notificaciones */}
        <div className="relative" ref={dropRef}>
          <button
            onClick={() => setAbierto(o => !o)}
            className="relative p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
          >
            <Bell size={18} className="text-gray-500" />
            {notifs.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold flex items-center justify-center"
                style={{ background: '#C03030', color: '#fff' }}>
                {notifs.length > 9 ? '9+' : notifs.length}
              </span>
            )}
          </button>

          {abierto && (
            <div className="absolute right-0 top-full mt-2 w-80 bg-white rounded-2xl shadow-lg border overflow-hidden z-50"
              style={{ borderColor: 'rgba(30,80,40,0.1)' }}>

              <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'rgba(30,80,40,0.08)' }}>
                <span className="text-[13px] font-bold text-gray-900">Notificaciones</span>
                {notifs.length > 0 && (
                  <button onClick={leerTodas} className="text-[11px] text-[#1A5CD8] font-semibold hover:underline">
                    Marcar todas leídas
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-y-auto">
                {notifs.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[12px] text-gray-400">Sin notificaciones nuevas</div>
                ) : (
                  notifs.map(n => {
                    const mascota = n.servicios?.mascotas?.nombre
                    return (
                      <button key={n.id}
                        onClick={() => onClickNotif(n)}
                        className="w-full text-left px-4 py-3 hover:bg-gray-50 border-b flex items-start gap-3 transition-colors"
                        style={{ borderColor: 'rgba(30,80,40,0.06)' }}>
                        <span className="text-base flex-shrink-0 mt-0.5">{TIPO_ICON[n.tipo] || '🔔'}</span>
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-semibold text-gray-900 leading-tight">{n.titulo}</p>
                          {n.mensaje && <p className="text-[11px] text-gray-500 mt-0.5 leading-tight">{n.mensaje}</p>}
                          {mascota && <p className="text-[10px] text-[#1A5CD8] font-semibold mt-1">🐾 {mascota}</p>}
                          <p className="text-[10px] text-gray-400 mt-0.5">
                            {new Date(n.created_at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </button>
                    )
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
