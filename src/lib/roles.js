// Configuración de rutas y permisos por rol
// isTecnico: true → ve TecnicoApp (vista móvil de campo)
// routes: rutas permitidas. El mensajero abre el mismo Studio desde la aplicación de campo.
// gestionaStudio: permite guardar, generar y aprobar. La impresión requiere /produccion.

// ADMIN y COORDINADOR comparten exactamente la misma configuración:
// el coordinador tiene los mismos permisos que el admin (sigue llamándose
// COORDINADOR). Cualquier ruta nueva que se agregue aquí aplica a ambos.
const ACCESO_TOTAL = {
  isTecnico:  false,
  gestionaStudio: true,
  redirectTo: '/',
  routes: new Set([
    '/', '/kanban', '/registro', '/calendario', '/cuarto-frio',
    '/tenjo', '/produccion', '/imagenes', '/gestion', '/nps', '/pqr',
    // Condolencias al mes del fallecimiento (migr. 209): ver y excluir lo programado.
    '/condolencias',
    // Oferta posterior al servicio (migr. 210): oportunidades, envíos y «no contactar».
    '/ventas-posteriores',
    '/presequiales', '/reportes', '/configuracion', '/lotes-grupales', '/recibos', '/finanzas', '/certificados',
    '/inventario', '/redes',
    '/eutanasias', '/digitales', '/ofertas', '/whatsapp', '/agentes', '/costos-ia', '/plantillas-whatsapp',
    // Compra de recordatorios sin servicio (cédula de mascota): vender, cobrar, anular.
    '/compras-recordatorios',
    // Cédulas (migr. 229): tablero propio, ajustes de cada cédula y su pago.
    '/cedulas',
    // Enciende y apaga los envíos automáticos: ADMIN/COORDINADOR y nadie más.
    '/automatizaciones',
    // Orbit Studio: agentes que diseñan los recordatorios con foto. Lo
    // gestionan administración, coordinación y los productores.
    '/studio',
    // CRM comercial de veterinarias (migr. 180). Se abre como sistema aparte.
    '/crm',
  ]),
}

export const ROLE_CONFIG = {
  ADMIN:       ACCESO_TOTAL,
  COORDINADOR: ACCESO_TOTAL,
  // Sin Studio a propósito (David, 23-dic-2026): al técnico no le sirve en campo.
  TECNICO: {
    isTecnico:  true,
    redirectTo: '/tecnico',
    routes:     new Set([]),
  },
  MENSAJERO: {
    isTecnico:  true,
    redirectTo: '/tecnico',
    routes:     new Set(['/studio']),
  },
  PRODUCTOR: {
    isTecnico:  false,
    // Studio es de todos los productores (David, 28-dic-2026): ajustan, generan y aprueban.
    gestionaStudio: true,
    redirectTo: '/',
    // En Tenjo el PRODUCTOR solo ve Jornada y Operación (gating de pestañas en Tenjo.jsx)
    // El PRODUCTOR entra a Inventario para mirar existencias y reportar merma:
    // es quien tiene el material en la mano. El backend le cierra el resto.
    // Y ve las compras de recordatorios sin servicio para producir la cédula:
    // mueve el estado de cada línea; vender, cobrar y anular es de coordinación.
    // Bandeja de WhatsApp (pedido de David, 21-oct): SOLO la línea de familias,
    // para atender. El backend le fija la línea y le cierra plantillas en Meta,
    // materiales, bloqueo y campañas (BANDEJA_ACOTADA en orbit-backend/src/index.js).
    routes:     new Set(['/', '/kanban', '/calendario', '/tenjo', '/produccion', '/studio', '/imagenes', '/nps', '/digitales', '/inventario', '/compras-recordatorios', '/cedulas', '/whatsapp', '/redes']),
  },
  OPERARIO: {
    isTecnico:  false,
    redirectTo: '/tenjo',
    routes:     new Set(['/tenjo', '/studio']),
  },
  // Área comercial (migr. 180): vive en el CRM. Gestión solo para CONSULTAR
  // (allí no tiene permisos de edición: `canEdit` es de coordinación/admin).
  // El Tablero NO: es operativo y casi todo en él escribe; los servicios de
  // las aliadas los consulta desde el CRM (Servicios y la ficha de cada vet).
  COMERCIAL: {
    isTecnico:  false,
    redirectTo: '/crm',
    routes:     new Set(['/crm', '/gestion', '/studio']),
  },
}

// Config cerrada para roles desconocidos: sin acceso a nada (fail-closed).
// Antes caía a COORDINADOR, lo que daba acceso operativo a un rol no reconocido.
const SIN_ACCESO = { isTecnico: false, redirectTo: '/', routes: new Set() }

export function getRoleConfig(rol) {
  return esRolValido(rol) ? ROLE_CONFIG[rol] : SIN_ACCESO
}

// True solo si el rol está explícitamente configurado
export function esRolValido(rol) {
  return typeof rol === 'string' && Object.prototype.hasOwnProperty.call(ROLE_CONFIG, rol)
}

// Filtra los grupos del sidebar según el rol del usuario
export function filterNavGroups(groups, rol) {
  const { routes } = getRoleConfig(rol)
  return groups
    .map(g => ({ ...g, items: g.items.filter(item => routes.has(item.path)) }))
    .filter(g => g.items.length > 0)
}
