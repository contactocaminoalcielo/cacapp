// orbit-backend — servicio backend propio de ORBIT en Contabo (Fase 2).
// Jobs programados (cron del VPS → /jobs/*) + API con permisos en backend.
import express from 'express'
import { rutasRedes } from './redes/index.js'
import { arrancarRedes } from './redes/cola.js'
import { pool, log } from './db.js'
import { rutasArte } from './arte/rutas.js'
import { requireJob, requireAuth, requireRol, tokenIgual } from './auth.js'
import { generarPropuesta } from './jobs/propuesta.js'
import { limpiezaTenjo } from './jobs/limpieza-tenjo.js'
import { motorAlertas } from './jobs/alertas.js'
import { confirmarLote, cerrarLote } from './lotes.js'
import { jobReportesGrupales } from './jobs/grupales.js'
import { marcarGenerado, enviarReporte, desvincularServicioDeGrupal, agregarServicioAReporteGrupal, historialEnvios } from './grupales.js'
import { resumenPendientes, redactarMensaje, alertaVencimientos } from './grupales-ia.js'
import { jobContactosImagenes } from './jobs/imagenes.js'
import { jobContacto1Imagenes, cargarReglasContacto1 } from './jobs/contacto1-imagenes.js'
import { enviarSolicitud, cancelarSolicitud, datosPortal, recibirImagenesPortal } from './imagenes.js'
import { jobSeguimientoImagenes } from './jobs/seguimiento-imagenes.js'
import { jobCadenaContactoImagenes } from './cadena-contacto-imagenes.js'
import { jobCierreSinFotos } from './cierre-sin-fotos.js'
import { jobEleccionPlanta } from './jobs/plantas.js'
import { jobMitadCompostaje } from './jobs/mitad-compostaje.js'
import { datosPortalVisita, guardarSolicitudVisita } from './visitas.js'
import { resumenAutomatizaciones, cambiarInterruptor } from './automatizaciones.js'
import { listarEnvios, relanzarEnvio } from './automatizaciones-envios.js'
import { jobEncuestaEntrega } from './jobs/encuesta-entrega.js'
import { datosPortalOpinion, guardarComentarioOpinion, marcarAtendido } from './encuesta-entrega.js'
import { jobCondolencias } from './jobs/condolencias.js'
import { jobCertificados, enviarCertificadoIndividual, leerPdf as leerCertificadoPdf } from './certificados-auto.js'
import { listarCondolencias, excluirCondolencia, reincluirCondolencia } from './condolencias.js'
import { jobOfertaPosterior } from './jobs/oferta-posterior.js'
import { jobAvisoTiempos } from './aviso-tiempos.js'
import { jobAvisoCapsula } from './aviso-capsula.js'
import { jobSeguimientoRecordatorios, datosSeguimiento, fotoSeguimiento, fotoEntregaSeguimiento, destinoSeguimiento } from './seguimiento-recordatorios.js'
import {
  listarOfertas, excluirOferta, reincluirOferta,
  listarExclusiones, crearExclusion, retirarExclusion, destinoDeEnlace,
} from './oferta-posterior.js'
import {
  verOferta, eventoOferta, borradorOferta, comprarOferta,
  solicitarAfiliacion, reportarPagoAfiliacion, bajaOferta,
} from './oferta-portal.js'
import {
  listarVentas, detalleVenta, cambiarEstadoVenta, validarPagoVenta, notaVenta, vincularAfiliacion,
  contarPendientes,
} from './ventas-posteriores.js'
import { estadoPdf } from './pdf.js'
import { despertarAltares, rutasAltares } from './studio-altares.js'
import { rutasMemopets } from './studio-memopets.js'
import { rutasImpresos } from './studio-impresos.js'
import { informeNoche } from './studio-informe.js'
import { rutasNoche } from './noche/rutas.js'
import { iniciarNoche } from './noche/turno.js'
import { nocturna } from './noche/cola.js'
import { GESTION_STUDIO, LECTURA_STUDIO, permisoArchivoPhotobook } from './studio-permisos.js'
import { certificadoEntregaPdf } from './pdf-plantillas/certificado-entrega.js'
import { cedulaMascotaPdf } from './pdf-plantillas/cedula-mascota.js'
import { datosPortalPlanta, guardarEleccionPlanta, enviarAvisoPlanta, responderRestosVisita,
  cenizariosRestos, marcarCenizarioRestos, cancelarRestos } from './plantas.js'
import { prepararEvidencias, listarEvidencias, guardarAjustes, imagenEvidencia, enviarEvidencia,
         marcarEnviadaManual, descartarEvidencia, puedeGestionarEvidencias } from './evidencia-inicio.js'
import { avisarVetRecogida } from './recogidas-aviso.js'
import { avisarTecnicoAsignado } from './aviso-tecnico.js'
import { jobAfiliaciones } from './jobs/afiliaciones.js'
import { enviarContratoEmail } from './afiliaciones-envio.js'
import { leerContratoPdf } from './afiliaciones-ia.js'
import { forzarContacto, pausarSeguimiento, resumenSeguimiento } from './seguimiento-imagenes.js'
import { validarTokenPortal, crearSolicitudAliado, registrarAfiliacion, aprobarAliado } from './aliados.js'
import { contextoPeticion } from './autorizaciones.js'
import {
  listarCandidatos, listarServicios, generarMemorial, aprobarMemorial,
  publicarManual, registrarEnlace, registrarEnvio, enviarAutomatico, previsualizarEnvio, confirmarWhatsApp,
  descartarPieza, servirArchivo, servirCorto, recuperarRendersHuerfanos, jobEnviosDigitales,
} from './digitales.js'
import { supervisor, canales } from './supervisor-digital.js'
import { controlDigitales, ultimoCierre } from './control-digitales.js'
import { publicarInstagram, revocarInstagram, publicarRevisados, verificarInstagram } from './digitales-ig.js'
import { analizarCuadre } from './cuadres-ia.js'
import { verificarWebhook, recibirWebhook, listarEventos } from './whatsapp-cloud-webhook.js'
import {
  listarConversaciones, hilo, marcarLeido, enviarTexto, enviarSobre,
  listarEtiquetas, etiquetar, desetiquetar, cambiarAgente, bloquearConversacion,
  listarEsperas, cerrarEspera, nombrarContacto,
} from './whatsapp-cloud.js'
import { leerMedia, enviarArchivo } from './whatsapp-media.js'
import { listarInteractivos, enviarInteractivo, guardarInteractivo, borrarInteractivo } from './whatsapp-interactivos.js'
import {
  listarMateriales, leerMaterial, enviarMaterial, guardarMaterial, borrarMaterial,
} from './whatsapp-materiales.js'
import {
  listarPlantillas, crearPlantilla, editarPlantilla, borrarPlantilla, enviarPlantilla,
  camposDisponibles, variablesDe, guardarVariables, valoresPara,
  subirCabecera, asignarCabecera, buscarServicios,
  guardarTarjetas, guardarPlantillaDeAgente,
} from './whatsapp-plantillas.js'
import {
  listarAgentes, obtenerAgente, guardarAgente, agregarConocimiento, actualizarConocimiento,
  borrarConocimiento, archivoConocimiento, listarEjecuciones,
  valorarRespuesta, listarValoraciones, aplicarValoracion, descartarValoracion,
  listarReglas, crearRegla, guardarRegla, borrarRegla,
} from './agente-config.js'
import {
  listarMotores, guardarMotor, borrarMotor, herramientasDeAgente,
  guardarHerramientasDeAgente, crearAgente, borrarAgente,
  exportarAgente, importarAgente,
} from './agente-marco.js'
import { probar as probarAgente, arrancarSeguimientos, arrancarCacheCaliente } from './agente-wa.js'
import {
  resumen as resumenCostos, listaPrecios, guardarPrecio,
  saldoElevenLabs, sincronizarMeta, trm as trmActual, refrescarMetaSiHaceFalta,
} from './costos.js'
import { turno as turnoDeVoz, rellenos as rellenosDeVoz } from './voz-conversacion.js'
import { paginaDePrueba } from './voz-pagina.js'
import {
  listarAudiencias, previsualizar, crearCampana, listarCampanas,
  detalleCampana, accionCampana, borrarCampana, arrancarCampanas,
} from './whatsapp-campanas.js'
import { enviarDocumentoOperativo, transporteWhatsAppOperativo } from './whatsapp.js'
import { lineaDePublico, PUBLICOS_WA } from './linea-wa.js'
import { crearRouterCrm, recibirLead, evaluarHitos, ROLES_CRM } from './crm.js'
import {
  listarStock, listarMovimientos, verificarSaldos,
  registrarMovimiento, revertirMovimiento, importarCatalogo,
} from './inventario.js'
import {
  listarCompras, detalleCompra, crearCompra, registrarPago, actualizarItem, anularCompra, certificadoEntregaCompra,
  programarEntrega, completarEntregaCompra,
} from './compras-recordatorios.js'
import { verCatalogo, abrirBorrador, crearCompraPublica } from './catalogo-publico.js'
import { verFormularioCedulas, abrirBorradorCedulas, crearPedidoCedulas, recortarFotoCedula, recortarInterno } from './cedulas-portal.js'
// 🪤 `guardarAjustes` a secas ya es de evidencias (arriba): este entra con otro nombre.
import { listarCedulas, datosCedula, guardarAjustes as guardarAjustesCedula, guardarFotos as guardarFotosCedula, imprimirTanda as imprimirTandaCedulas } from './cedulas-orbit.js'
import { generarPhotobook, archivoPhotobook, elegirPhotobook, recuperarPhotobooks, iniciarPhotobooksUrgentes } from './photobook/index.js'

const app = express()

// Las cargas grandes deben comprobar identidad y rol ANTES de que Express lea
// decenas de MB en memoria. Si se autentica solo en el handler final, cualquier
// visitante anónimo puede obligar al proceso a parsear el cuerpo completo.
// OPTIONS se deja pasar para que el middleware CORS de abajo responda el
// preflight; no lleva cuerpo ni ejecuta el handler protegido.
const protegerCarga = (rol) => (req, res, next) => {
  if (req.method === 'OPTIONS') return next()
  requireAuth(req, res, () => rol(req, res, next))
}
// COMERCIAL entra a estas cargas (adjuntos y materiales desde el CRM); la ruta
// final vuelve a mirar el rol y lo encierra en la línea de veterinarias.
const cargaBandeja = protegerCarga(requireRol('COORDINADOR', 'ADMIN', 'COMERCIAL'))
const cargaAgente  = protegerCarga(requireRol('COORDINADOR', 'ADMIN'))

// ⚠️ ORDEN CRÍTICO — va ANTES del express.json() global.
// El webhook de WhatsApp Cloud API firma el cuerpo CRUDO de la petición; si
// express.json() lo parsea primero, el buffer original se pierde y la firma solo
// podría validarse contra un JSON reserializado (que no coincide byte a byte).
// express.raw() marca el body como leído, así que el express.json() de abajo lo
// salta solo y el resto de Orbit no se entera.
app.use('/webhook/whatsapp', express.raw({ type: '*/*', limit: '1mb' }))
app.use('/webhook/meta-redes', express.raw({ type: '*/*', limit: '1mb' }))

// La base de conocimiento del agente admite imágenes de hasta 5 MB, que viajan
// en base64 (≈ +33 %). Con el límite por defecto de express.json() (100 kB) la
// subida fallaría con un 413 sin mensaje útil. Va ANTES del json global, igual
// que el webhook: el primer parser que coincide gana y el global lo salta.
app.use('/agente/conocimiento', cargaAgente, express.json({ limit: '12mb' }))
// Una definición portable puede incluir las imágenes de conocimiento en
// base64. El límite se aplica solo al importador, nunca al resto de la API.
app.use('/agente/marco/importar', cargaAgente, express.json({ limit: '60mb' }))

// Las imágenes que se envían viajan en base64 (≈ +33 %) y no caben en el
// límite por defecto. Ruta PLANA con el contacto en el cuerpo a propósito: con
// el contacto en la URL, el prefijo no se podría acotar y este límite acabaría
// aplicándose a todo /whatsapp/conversaciones.
// 90 MB porque el tope de un documento son 64 MB y en base64 pesa un tercio
// más: con 30 MB, un PDF de 25 MB se caía con un 413 que no dice nada.
app.use('/whatsapp/imagen',  cargaBandeja, express.json({ limit: '90mb' }))
app.use('/whatsapp/archivo', cargaBandeja, express.json({ limit: '90mb' }))
// Los materiales del catálogo (101) se suben por aquí, también en base64.
app.use('/whatsapp/materiales', cargaBandeja, express.json({ limit: '90mb' }))
// La imagen/PDF de la cabecera de una plantilla se sube a Meta antes de crearla
// (Resumable Upload API) y viaja en base64, igual que lo anterior. 90 MB por lo
// mismo que los materiales: con 30 MB, un PDF de 25 MB se caía con un 413 que
// no dice nada — y desde que la cabecera se guarda además como material, es
// exactamente el mismo archivo por el mismo camino.
app.use('/whatsapp/plantillas-cabecera', cargaBandeja, express.json({ limit: '90mb' }))
// Los PDFs de marca reciben los datos del documento y, a veces, la firma
// dibujada en base64 (≈ 100-300 kB): no cabe en el límite por defecto.
// Con sesión ANTES de leer 8 MB: sin esto cualquiera, sin cuenta, hacía que
// el backend leyera cuerpos grandes (auditoría 2026-10, SEC-107).
app.use('/pdf', requireAuth, express.json({ limit: '8mb' }))
// El banco de voz valida su token ANTES de leer hasta 25 MB de audio (SEC-105).
app.use('/voz/turno', (req, res, next) => (tokenVoz(req) ? next() : res.status(403).json({ error: 'Sin token' })),
  express.json({ limit: '25mb' }))
// CRM: las fotos del establecimiento y la importación de bases de datos.
const cargaCrm = protegerCarga(requireRol(...ROLES_CRM))
app.use('/crm/fotos', cargaCrm, express.json({ limit: '12mb' }))
app.use('/crm/prospectos/importar', cargaCrm, express.json({ limit: '25mb' }))
// Contratos antiguos en PDF (Pre-Exequiales): hasta 20 MB, en base64 ≈ 27 MB.
app.use('/afiliaciones/ia/leer-contrato', cargaAgente, express.json({ limit: '30mb' }))

app.use(express.json())

// CORS para el frontend (mismo criterio que las funciones existentes)
// localhost solo fuera de producción (auditoría 2026-10, SEC-111).
const ALLOWED = ['https://orbit.orbitacac.com',
  ...(process.env.NODE_ENV === 'production' ? [] : ['https://localhost:5173'])]
app.use((req, res, next) => {
  const origin = req.headers.origin || ''
  res.set('Access-Control-Allow-Origin', ALLOWED.includes(origin) ? origin : ALLOWED[0])
  res.set('Access-Control-Allow-Headers', 'authorization, content-type')
  res.set('Vary', 'Origin')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

// En los portales públicos el cliente NO debe ver el error real (filtra esquema
// de la DB), pero "Error interno" a secas es indiagnosticable: hubo 3 días de
// fallos silenciosos en el portal de fotos sin que nadie supiera la causa.
// Solución: un `ref` corto que se imprime en el log JUNTO al error real y viaja
// al navegador. El cliente lo lee por WhatsApp y `docker logs | grep <ref>` da
// la causa exacta.
function errorInterno(res, tag, e) {
  const ref = Math.random().toString(36).slice(2, 8).toUpperCase()
  log(`[${tag}] ERROR ref=${ref}`, e?.message, e?.stack?.split('\n')[1]?.trim() || '')
  res.status(500).json({ ok: false, error: 'Error interno', ref })
}

// ── Salud ──
rutasRedes(app)

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ ok: true, ts: new Date().toISOString(), tz: process.env.TZ || 'UTC' })
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Inventario (migración 120) ──
// El CATÁLOGO lo edita la pantalla por PostgREST; todo MOVIMIENTO pasa por aquí,
// porque cambia el saldo y el costo promedio y de ahí salen los números de
// Finanzas. El PRODUCTOR puede mirar y reportar merma: es quien tiene el
// material en la mano y ve cuando algo se rompe.
const rolInventario  = requireRol('COORDINADOR', 'ADMIN')
const rolInventarioL = requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR')

app.get('/inventario/stock',        requireAuth, rolInventarioL, listarStock)
app.get('/inventario/movimientos',  requireAuth, rolInventarioL, listarMovimientos)
app.get('/inventario/verificar',    requireAuth, rolInventario,  verificarSaldos)
// El propio handler decide qué tipos admite cada rol: el PRODUCTOR solo merma.
app.post('/inventario/movimientos', requireAuth, rolInventarioL, registrarMovimiento)
app.post('/inventario/movimientos/:id/revertir', requireAuth, rolInventario, revertirMovimiento)
app.post('/inventario/importar',    requireAuth, rolInventario,  importarCatalogo)

// ── Compras de recordatorios sin servicio (migración 168) ──
// Toda escritura pasa por aquí (transacción + eventos). El PRODUCTOR ve la
// lista y mueve el estado de las líneas: es quien hace la cédula; vender,
// cobrar y anular es de coordinación.
const rolCompras  = requireRol('COORDINADOR', 'ADMIN')
const rolComprasL = requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR')

app.get('/compras-recordatorios',                    requireAuth, rolComprasL, listarCompras)
app.get('/compras-recordatorios/:id',                requireAuth, rolComprasL, detalleCompra)
app.get('/compras-recordatorios/:id/certificado-entrega', requireAuth, rolComprasL, certificadoEntregaCompra)
app.post('/compras-recordatorios',                   requireAuth, rolCompras,  crearCompra)
app.post('/compras-recordatorios/:id/pagos',         requireAuth, rolCompras,  registrarPago)
// POST y no PATCH: el CORS de arriba no anuncia métodos extra y en desarrollo
// (localhost → prod) el preflight de un PATCH se cae mudo.
app.post('/compras-recordatorios/:id/items/:itemId', requireAuth, rolComprasL, actualizarItem)
app.post('/compras-recordatorios/:id/anular',        requireAuth, rolCompras,  anularCompra)
// Entrega con mensajero (migr. 204): coordinación la programa; la completa el
// mensajero dueño de la entrega (el handler lo verifica) o coordinación.
app.post('/compras-recordatorios/:id/entrega',       requireAuth, rolCompras,  programarEntrega)
app.post('/compras-recordatorios/entregas/:entregaId/completar', requireAuth,
  requireRol('COORDINADOR', 'ADMIN', 'TECNICO', 'MENSAJERO'), completarEntregaCompra)

// Orbit Studio (migr. 258, 266 y 267). Aprobación en Studio, descarga en Producción.
rutasAltares(app, requireAuth, requireRol)
rutasMemopets(app, requireAuth, requireRol)
rutasImpresos(app, requireAuth, requireRol)

// ── Cédulas dentro de Orbit (migr. 229): tablero propio y ajustes de una cédula ──
// Leen y ajustan los mismos que producen la cédula; cobrar sigue siendo
// /compras-recordatorios/:id/pagos (solo coordinación).
app.get('/cedulas',                                   requireAuth, rolComprasL, listarCedulas)
app.get('/cedulas/:compraId/items/:itemId',           requireAuth, rolComprasL, datosCedula)
app.post('/cedulas/:compraId/items/:itemId/ajustes',  requireAuth, rolComprasL, guardarAjustesCedula)
// Varias cédulas en un PDF (hojas llenas); las Pendiente pasan a En proceso.
app.post('/cedulas/tanda', requireAuth, requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR'), imprimirTandaCedulas)

// Orbit Studio comparte el informe y las vistas previas con el equipo.
const leerStudio = requireRol(...LECTURA_STUDIO)
const rolStudio = requireRol(...GESTION_STUDIO)
rutasNoche(app,pool,requireAuth,leerStudio,rolStudio)
app.get('/studio/informe-noche', requireAuth, leerStudio, async (_req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try { res.json(await informeNoche(pool)) }
  catch (e) { errorInterno(res, 'studio/informe-noche', e) }
})
app.post('/studio/photobook/generar',              requireAuth, rolStudio, generarPhotobook)
app.get('/studio/photobook/:id/archivo/:nombre',   requireAuth, permisoArchivoPhotobook(leerStudio, rolStudio), archivoPhotobook)
app.post('/studio/photobook/:id/elegir',           requireAuth, rolStudio, elegirPhotobook)
// Fotos de la cédula desde Ajustar (migr. 230): cambiar una ranura y «recortar de
// nuevo». El recorte recibe la foto en crudo y devuelve el PNG; lo sube el navegador.
app.post('/cedulas/:compraId/items/:itemId/fotos',    requireAuth, rolComprasL, guardarFotosCedula)
app.post('/cedulas/recorte', requireAuth, rolComprasL,
  express.raw({ type: ['image/*', 'application/octet-stream'], limit: '6mb' }), async (req, res) => {
    try {
      const r = await recortarInterno({ imagen: req.body, modo: String(req.query.modo || ''), marco: req.query.marco === '1' })
      if (r.status !== 200) return res.status(r.status).json(r.body)
      res.set('Content-Type', 'image/png').set('Cache-Control', 'no-store').set('X-Recorte', r.tipo).send(r.png)
    } catch (e) {
      errorInterno(res, 'cedulas recorte', e)
    }
  })

// ── Catálogo público de recordatorios (migración 200) ──
// Público a propósito: el enlace /#/catalogo se le comparte a cualquier cliente
// sin servicio funerario. La compra cae en el módulo de arriba con
// origen CATALOGO_WEB; el precio sale de la base, nunca del navegador.
app.get('/portal/catalogo', async (_req, res) => {
  try {
    const r = await verCatalogo()
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/catalogo GET', e)
  }
})
app.post('/portal/catalogo/borrador', async (req, res) => {
  try {
    const r = await abrirBorrador({ contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/catalogo borrador', e)
  }
})
app.post('/portal/catalogo/compra', async (req, res) => {
  try {
    const r = await crearCompraPublica({ payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/catalogo compra', e)
  }
})

// ── Formulario de cédulas (migración 229) ──
// Público: /#/cedula para familias y /#/cedula?c=TOKEN para la veterinaria
// aliada (el token de su enlace de siempre). Reemplaza los dos Google Forms.
// El precio sale de la base y el aliado del token, nunca del navegador.
app.get('/portal/cedulas', async (req, res) => {
  try {
    // `?vet=1`: el enlace único de veterinarias (lista para escoger la suya).
    const r = await verFormularioCedulas({ token: req.query.c, vet: req.query.vet === '1' })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/cedulas GET', e)
  }
})
app.post('/portal/cedulas/borrador', async (req, res) => {
  try {
    const r = await abrirBorradorCedulas({ token: req.body?.token, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/cedulas borrador', e)
  }
})
// La foto llega en crudo (ya reducida por el navegador) y vuelve el PNG de la
// carita. `express.raw` solo en esta ruta: el express.json() global no toca imágenes.
app.post('/portal/cedulas/recorte', express.raw({ type: ['image/*', 'application/octet-stream'], limit: '6mb' }), async (req, res) => {
  try {
    const r = await recortarFotoCedula({ borrador: String(req.query.b || ''), imagen: req.body, modo: String(req.query.modo || '') })
    if (r.status !== 200) return res.status(r.status).json(r.body)
    res.set('Content-Type', 'image/png').set('Cache-Control', 'no-store').send(r.png)
  } catch (e) {
    errorInterno(res, 'portal/cedulas recorte', e)
  }
})
app.post('/portal/cedulas/pedido', async (req, res) => {
  try {
    const r = await crearPedidoCedulas({ payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/cedulas pedido', e)
  }
})

// ── WhatsApp Cloud API — receptor de webhooks (línea de veterinarias) ──
// Público a propósito: lo llama Meta, no un usuario. La autenticación es la
// firma HMAC del cuerpo (POST) y el verify token (GET). Ver migración 086.
// Lo que ya opera en Zolutium NO se toca: el filtro por phone_number_id
// descarta en silencio cualquier número que no esté en WHATSAPP_ALLOWED_PHONE_IDS.
app.get('/webhook/whatsapp', verificarWebhook)
app.post('/webhook/whatsapp', recibirWebhook)

// Ventana de diagnóstico mientras se conecta el número: ver qué está llegando
// sin entrar a la base de datos. Solo lectura.
app.get('/webhook/whatsapp/eventos', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    res.json(await listarEventos({ limite: req.query.limite, numero: req.query.numero || null }))
  } catch (e) {
    log('[wa-webhook/eventos] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Bandeja de WhatsApp (migración 087) ──
// La línea de vets es de coordinación: mismo rol que el resto de la operación.
const rolBandeja = requireRol('COORDINADOR', 'ADMIN')

/**
 * La bandeja para el área COMERCIAL (CRM, migración 180): entra, pero SOLO a la
 * línea de veterinarias. Las conversaciones de familias no son de su trabajo y
 * son datos personales de gente en duelo.
 *
 * No se confía en lo que mande el navegador: si pide otra línea u otro agente
 * es un 403, y si no pide ninguna se le FIJA la de veterinarias — sin eso,
 * "listar conversaciones" sin filtro le devolvería las de todas las líneas.
 * Coordinación y admin pasan como siempre.
 *
 * PRODUCTOR (pedido de David, 21-oct): atiende la línea de FAMILIAS, y solo
 * lo de atender — leer, responder, etiquetar, mandar plantillas y adjuntos.
 * Crear o editar plantillas en Meta, materiales, bloquear y campañas siguen
 * siendo de coordinación: esas rutas no llevan `atender` y le dan 403.
 */
const BANDEJA_ACOTADA = {
  COMERCIAL: { principal: 'VETERINARIAS', claves: ['VETERINARIAS', 'VENTAS'], nombre: 'veterinarias' },
  PRODUCTOR: { principal: 'FAMILIAS', claves: ['FAMILIAS'], nombre: 'familias', soloAtender: true },
}
const cacheLineaAcotada = {}
async function lineaParaRol(rol) {
  const c = cacheLineaAcotada[rol]
  if (c && Date.now() < c.hasta) return c
  const { claves, principal } = BANDEJA_ACOTADA[rol]
  const { rows } = await pool.query(
    `SELECT id, clave, phone_number_ids FROM public.agente_wa WHERE clave = ANY($1)`, [claves])
  const p = rows.find(r => r.clave === principal)
  cacheLineaAcotada[rol] = {
    hasta: Date.now() + 60000, linea: p?.phone_number_ids?.[0] || null,
    agentes: rows.map(r => String(r.id)), principal: p ? String(p.id) : null,
  }
  return cacheLineaAcotada[rol]
}
const rolBandejaCom = (opciones = {}) => async (req, res, next) => {
  const rol = req.personal?.rol
  if (rol === 'COORDINADOR' || rol === 'ADMIN') return next()
  const acotada = BANDEJA_ACOTADA[rol]
  if (!acotada || (acotada.soloAtender && !opciones.atender)) {
    return res.status(403).json({ error: 'Requiere rol: COORDINADOR o ADMIN' })
  }
  try {
    const { linea, agentes, principal } = await lineaParaRol(rol)
    if (!linea) return res.status(503).json({ ok: false, error: `La línea de ${acotada.nombre} no está configurada` })
    const cuerpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null
    for (const f of [req.query, cuerpo]) {
      if (!f) continue
      if (f.linea && String(f.linea) !== linea) return res.status(403).json({ ok: false, error: `Solo la línea de ${acotada.nombre}` })
      for (const k of ['agenteId', 'agente_id']) {
        if (f[k] != null && f[k] !== '' && !agentes.includes(String(f[k]))) {
          return res.status(403).json({ ok: false, error: `Solo los agentes de ${acotada.nombre}` })
        }
      }
    }
    req.query.linea = linea
    if (cuerpo) cuerpo.linea = linea
    // Listas por agente (materiales, interactivos): sin agente, las del agente principal.
    if (opciones.agente && !req.query.agenteId) req.query.agenteId = principal
    if (opciones.material) {
      if (req.params.id) {
        const { rows: [m] } = await pool.query(`SELECT agente_id FROM public.whatsapp_materiales WHERE id = $1`, [Number(req.params.id) || 0])
        if (m && !agentes.includes(String(m.agente_id))) return res.status(403).json({ ok: false, error: 'Ese material es de otro agente' })
      }
      if (cuerpo && req.method === 'POST' && (cuerpo.agente_id == null || cuerpo.agente_id === '')) cuerpo.agente_id = principal
    }
    if (opciones.media) {
      const { rows: [m] } = await pool.query(`SELECT phone_number_id FROM public.whatsapp_mensajes WHERE id = $1`, [Number(req.params.mensajeId) || 0])
      if (m && m.phone_number_id !== linea) return res.status(403).json({ ok: false, error: 'Ese archivo es de otra línea' })
    }
    next()
  } catch (e) {
    log('[wa-bandeja/acotada] ERROR', e.message)
    res.status(500).json({ ok: false, error: 'No se pudo validar la línea' })
  }
}
const bandejaCom = rolBandejaCom()
// Lo de atender una conversación: también entra el PRODUCTOR (a familias).
const bandejaAtender = rolBandejaCom({ atender: true })

app.get('/whatsapp/conversaciones', requireAuth, bandejaAtender, async (req, res) => {
  try {
    // `linea` filtra la bandeja: con varias líneas, verlas mezcladas es
    // exactamente lo que no se quiere. Sin ella se ven todas.
    res.set('Cache-Control', 'private, no-store')
    res.json(await listarConversaciones({
      q: req.query.q || null, linea: req.query.linea || null, resumen: req.query.modo === 'resumen',
    }))
  } catch (e) {
    log('[wa-bandeja/conversaciones] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/whatsapp/conversaciones/:contacto', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await hilo({
      contacto: req.params.contacto, linea: req.query.linea || null, limite: req.query.limite,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/hilo] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/whatsapp/conversaciones/:contacto/leido', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await marcarLeido({ contacto: req.params.contacto, linea: req.body?.linea || null })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/leido] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/whatsapp/conversaciones/:contacto/enviar', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await enviarTexto({
      contacto: req.params.contacto, linea: req.body?.linea || null,
      texto: req.body?.texto, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/enviar] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// Recibos y certificados individuales. Reemplaza la Edge Function histórica
// de GHL y usa el mismo interruptor seguro que el resto de automatizaciones.
// El técnico y el mensajero también envían recibos (TecnicoApp).
//
// 🔒 Auditoría 2026-10 (RBAC-008): con solo tener sesión, cualquier rol —el
// comercial, el operario— mandaba desde la línea oficial un PDF de CUALQUIER
// dirección con texto libre a CUALQUIER número: suplantación con la marca.
// Ahora: solo los roles que envían documentos; fuera de coordinación, solo
// RECIBO (sale en plantilla, sin texto libre); y el PDF tiene que vivir en
// nuestro Storage.
const STORAGE_DOCS = (process.env.STORAGE_PUBLIC_BASE || 'https://db.orbitacac.com/storage/v1/') + 'object/'
app.post('/whatsapp/operativo/documento', requireAuth, requireRol('TECNICO', 'MENSAJERO', 'COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const tipoDocumento = String(req.body?.tipoDocumento || 'DOCUMENTO').toUpperCase()
    if (!['RECIBO', 'CERTIFICADO', 'DOCUMENTO'].includes(tipoDocumento)) {
      return res.status(400).json({ ok: false, error: 'Tipo de documento inválido' })
    }
    const esCoordinacion = ['COORDINADOR', 'ADMIN'].includes(req.personal.rol)
    if (!esCoordinacion && tipoDocumento !== 'RECIBO') {
      return res.status(403).json({ ok: false, error: 'Tu rol solo puede enviar recibos' })
    }
    const pdfUrl = req.body?.pdfUrl
    if (pdfUrl && (typeof pdfUrl !== 'string' || !pdfUrl.startsWith(STORAGE_DOCS) || pdfUrl.includes('..'))) {
      return res.status(400).json({ ok: false, error: 'El PDF debe estar en el almacenamiento de Orbit' })
    }

    // A QUIÉN se le manda decide POR DÓNDE sale. Un recibo de veterinaria va a
    // la clínica y tiene que salir por la línea de veterinarias; el del
    // propietario, por la de familias. Hasta hoy TODO salía por la de familias
    // (medido el 17-sep: 97 recibos -VET en 30 días, los 97 por la 315).
    //
    // El navegador manda el PÚBLICO, no la línea: qué número le corresponde a
    // cada público es cosa del servidor, y así un cliente viejo —o manipulado—
    // no puede escoger emisor. Sin `publico` se asume CLIENTE, que es lo que
    // hacían todos los llamadores hasta ahora (certificados incluidos).
    const publico = String(req.body?.publico || 'CLIENTE').toUpperCase()
    if (!PUBLICOS_WA.includes(publico)) {
      return res.status(400).json({ ok: false, error: `Público inválido: ${publico}` })
    }
    const fromNumberId = await lineaDePublico(pool, publico)

    const envio = await enviarDocumentoOperativo({
      telefono: req.body?.telefono,
      nombre: req.body?.nombre,
      mensaje: req.body?.mensaje,
      pdfUrl: req.body?.pdfUrl,
      pdfFilename: req.body?.pdfFilename,
      tipoDocumento,
      referencia: req.body?.referencia,
      mascota: req.body?.mascota,
      fromNumberId,
      personalId: req.personal.id,
    })
    res.json({ ok: true, transporte: transporteWhatsAppOperativo(), ...envio })
  } catch (e) {
    log('[whatsapp/documento] ERROR', e.message)
    res.status(502).json({ ok: false, error: e.message })
  }
})

// ── Etiquetas de conversación (migración 090) ──
// Son las listas de trabajo de la bandeja: con el agente respondiendo solo, el
// badge de no leídos no basta para saber qué necesita a una persona.
// Esperas de coordinación (migración 171): lo que alimenta la alerta que sale
// en cualquier pantalla cuando el agente le dijo a alguien "coordinación te
// responde". Se sondea cada pocos segundos desde cada Orbit abierto.
app.get('/whatsapp/esperas', requireAuth, rolBandeja, async (_req, res) => {
  try {
    res.json(await listarEsperas())
  } catch (e) {
    log('[wa-bandeja/esperas] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/whatsapp/esperas/:id/cerrar', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await cerrarEspera({ id: req.params.id, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/esperas/cerrar] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/whatsapp/etiquetas', requireAuth, bandejaAtender, async (_req, res) => {
  try {
    res.json(await listarEtiquetas())
  } catch (e) {
    log('[wa-bandeja/etiquetas] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/whatsapp/conversaciones/:contacto/etiquetas', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await etiquetar({
      contacto: req.params.contacto, linea: req.body?.linea || null, clave: req.body?.clave,
      origen: 'MANUAL', motivo: req.body?.motivo || null, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/etiquetar] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.delete('/whatsapp/conversaciones/:contacto/etiquetas/:clave', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await desetiquetar({
      contacto: req.params.contacto, linea: req.query.linea || null, clave: req.params.clave,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[wa-bandeja/desetiquetar] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// Encender o apagar el agente en UNA conversación (migración 105). Manda sobre
// las reglas automáticas: "de esta clínica me encargo yo" no dura doce horas.
app.post('/whatsapp/conversaciones/:contacto/agente', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await cambiarAgente({
      contacto: req.params.contacto, linea: req.body?.linea || null,
      activo: req.body?.activo === true, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-bandeja/agente', e) }
})

// Bloquear o desbloquear UNA conversación (migración 131). Es más fuerte que
// pausar: el agente no vuelve por su cuenta y ni siquiera acusa recibo. Para un
// bot al otro lado, un spammer, o un número que nunca debe recibir automáticos.
app.post('/whatsapp/conversaciones/:contacto/bloqueo', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await bloquearConversacion({
      contacto: req.params.contacto, linea: req.body?.linea || null,
      bloqueado: req.body?.bloqueado === true, motivo: req.body?.motivo || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-bandeja/bloqueo', e) }
})

// Nombre del contacto, puesto a mano desde la bandeja (migración 221). Es de
// ATENDER: quien puede abrirle chat a un número nuevo puede decir quién es.
// `bandejaAtender` le fija la línea a COMERCIAL/PRODUCTOR y les rebota otra.
app.post('/whatsapp/conversaciones/:contacto/nombre', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await nombrarContacto({
      contacto: req.params.contacto, linea: req.body?.linea || null,
      nombre: req.body?.nombre, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-bandeja/nombre', e) }
})

// ── Banco de pruebas de voz ──
// Herramienta temporal para afinar el bucle de conversación (oír → pensar →
// hablar) sin encender el botón de llamar para 203 clínicas cada vez. NO es una
// pantalla de Orbit: se protege con el token de trabajos, porque detrás hay un
// micrófono y una llave de pago.
const tokenVoz = (req) => {
  const t = req.query?.t || req.headers['x-job-token']
  return tokenIgual(t, process.env.JOB_TOKEN)
}

app.get('/voz/prueba', (req, res) => {
  if (!tokenVoz(req)) return res.status(403).send('Sin token')
  res.type('html').send(paginaDePrueba(req.query.t))
})

// Las muletillas, pregeneradas. La página las carga UNA vez al abrirse y las
// suena al instante mientras el servidor trabaja.
app.get('/voz/relleno', async (req, res) => {
  if (!tokenVoz(req)) return res.status(403).json({ error: 'Sin token' })
  try {
    const { rows: [agente] } = await pool.query(
      `SELECT voz_id, voz_modelo FROM public.agente_wa WHERE clave = 'VETERINARIAS' AND activo`
    )
    res.json({ frases: agente ? await rellenosDeVoz(agente) : [] })
  } catch (e) { errorInterno(res, 'voz/relleno', e) }
})

app.post('/voz/turno', async (req, res) => {
  if (!tokenVoz(req)) return res.status(403).json({ error: 'Sin token' })
  try {
    const { rows: [agente] } = await pool.query(
      `SELECT id, clave, modelo, instrucciones, voz_id, voz_modelo
         FROM public.agente_wa WHERE clave = $1 AND activo`,
      [req.body?.agente || 'VETERINARIAS']
    )
    if (!agente) return res.status(404).json({ error: 'No hay agente activo' })

    const audio = Buffer.from(String(req.body?.audio || ''), 'base64')
    if (!audio.length) return res.status(400).json({ error: 'No llegó audio' })

    const r = await turnoDeVoz({
      agente, audio,
      historial: Array.isArray(req.body?.historial) ? req.body.historial.slice(-10) : [],
    })
    res.json(r)
  } catch (e) { errorInterno(res, 'voz/turno', e) }
})

// ── Plantillas de WhatsApp ──
// Son el único modo de escribirle a alguien fuera de la ventana de 24h. Viven
// en la WABA (`WHATSAPP_WABA_ID`), no en Orbit: la lista siempre viene de Meta,
// que es quien manda sobre el estado de aprobación.
app.get('/whatsapp/plantillas', requireAuth, bandejaAtender, async (req, res) => {
  try {
    // La bandeja pregunta por LÍNEA (que es lo que tiene a mano) y no por
    // agente: con la línea se sabe la WABA, y con la WABA sus plantillas.
    const r = await listarPlantillas({
      agenteId: req.query.agenteId || null,
      linea: req.query.linea || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/listar', e) }
})

app.post('/whatsapp/plantillas', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await crearPlantilla({
      nombre: req.body?.nombre, idioma: req.body?.idioma,
      categoria: req.body?.categoria, componentes: req.body?.componentes,
      formato: req.body?.formato, agenteId: req.body?.agenteId || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/crear', e) }
})

// Cambiar el texto de una que ya existe. Se creía imposible —"Meta no deja
// editar una aprobada"— y por eso el módulo solo sabía borrar y recrear.
// Comprobado el 2026-08-19: se puede. Vuelve a revisión, pero conserva el
// nombre, y con él el mapeo de datos.
app.post('/whatsapp/plantillas/:nombre/editar', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await editarPlantilla({
      id: req.body?.id, nombre: req.params.nombre, categoria: req.body?.categoria,
      componentes: req.body?.componentes, formato: req.body?.formato,
      agenteId: req.body?.agenteId || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/editar', e) }
})

app.delete('/whatsapp/plantillas/:nombre', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await borrarPlantilla({ nombre: req.params.nombre, agenteId: req.query.agenteId || null })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/borrar', e) }
})

// Qué dato de Orbit va en cada {{n}} (migración 097). El catálogo es cerrado:
// se guarda una clave, nunca una expresión escrita desde la pantalla.
app.get('/whatsapp/plantillas-campos', requireAuth, bandejaAtender, (_req, res) => {
  const r = camposDisponibles()
  res.status(r.status).json(r.body)
})

// El archivo de una cabecera de imagen/video/PDF. Meta NO acepta una URL al dar
// de alta la plantilla (`error_subcode 2388273`): hay que subirlo antes y pasar
// el `handle` que devuelve.
app.post('/whatsapp/plantillas-cabecera', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await subirCabecera({
      base64: req.body?.base64, mime: req.body?.mime, nombre: req.body?.nombre,
      // Con el agente, el archivo queda en SU catálogo; con la plantilla, con un
      // nombre por el que se pueda reconocer dentro de un año.
      agenteId: req.body?.agenteId || null, plantilla: req.body?.plantilla || null,
      // Una plantilla que ya existe solo necesita el archivo del envío, no otro
      // `handle`: subirlo a Meta otra vez sería una llamada que solo puede fallar.
      aMeta: req.body?.soloGuardar !== true,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/cabecera', e) }
})

// Buscar el servicio del que salen los datos, por mascota/familia/código. Sin
// esto, enviar empieza por pegar un UUID y acaba escribiéndose todo a mano.
app.get('/whatsapp/plantillas-servicios', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await buscarServicios({ q: req.query.q })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/servicios', e) }
})

app.get('/whatsapp/plantillas/:nombre/variables', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await variablesDe({
      plantilla: req.params.nombre, idioma: req.query.idioma,
      agenteId: req.query.agenteId || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/variables', e) }
})

app.put('/whatsapp/plantillas/:nombre/variables', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await guardarVariables({
      plantilla: req.params.nombre, idioma: req.body?.idioma,
      variables: Array.isArray(req.body?.variables) ? req.body.variables : [],
      // `undefined` = no se habla de la cabecera y no se toca; `null` = se quita.
      cabecera: 'cabecera' in (req.body || {}) ? req.body.cabecera : undefined,
      agenteId: req.body?.agenteId || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/guardar-variables', e) }
})

// Qué archivo lleva la cabecera AL ENVIAR. Aparte del mapeo de variables: son
// dos decisiones distintas y juntarlas hacía que guardar una borrara la otra.
app.put('/whatsapp/plantillas/:nombre/cabecera', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await asignarCabecera({
      plantilla: req.params.nombre, idioma: req.body?.idioma,
      materialId: req.body?.materialId || null, url: req.body?.url || null,
      agenteId: req.body?.agenteId || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/cabecera-asignar', e) }
})

// Medios de cada tarjeta AL ENVIAR. Los handles usados al crear la plantilla
// no se pueden reutilizar para mandar el mensaje real.
app.put('/whatsapp/plantillas/:nombre/tarjetas', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await guardarTarjetas({
      agenteId: req.body?.agenteId || null,
      plantilla: req.params.nombre, idioma: req.body?.idioma,
      tarjetas: Array.isArray(req.body?.tarjetas) ? req.body.tarjetas : [],
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/tarjetas', e) }
})

// Lista blanca del agente: existir en la WABA no concede permiso al modelo.
app.put('/whatsapp/plantillas/:nombre/agente', requireAuth, bandejaCom, async (req, res) => {
  try {
    const r = await guardarPlantillaDeAgente({
      agenteId: req.body?.agenteId, plantilla: req.params.nombre,
      idioma: req.body?.idioma, clave: req.body?.clave,
      descripcion: req.body?.descripcion, activa: req.body?.activa !== false,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/agente', e) }
})

app.get('/whatsapp/plantillas/:nombre/valores/:servicioId', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await valoresPara({
      plantilla: req.params.nombre, idioma: req.query.idioma, servicioId: req.params.servicioId,
      agenteId: req.query.agenteId || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/valores', e) }
})

app.post('/whatsapp/plantillas/:nombre/enviar', requireAuth, bandejaAtender, async (req, res) => {
  try {
    const r = await enviarPlantilla({
      nombre: req.params.nombre,
      contacto: req.body?.contacto,
      idioma: req.body?.idioma,
      // Diccionario por hueco ("BODY:1", "HEADER:mascota"). Los arrays son la
      // forma vieja y siguen valiendo.
      valores: req.body?.valores && typeof req.body.valores === 'object' ? req.body.valores : {},
      servicioId: req.body?.servicioId || null,
      variables: Array.isArray(req.body?.variables) ? req.body.variables : null,
      variablesBoton: Array.isArray(req.body?.variablesBoton) ? req.body.variablesBoton : null,
      // Por qué línea sale. Sin esto salía por la primera del `.env`, que con un
      // segundo agente es la línea de la otra empresa (migración 115).
      agenteId: req.body?.agenteId || null,
      // Y `linea` afina un paso más: la bandeja abre un hilo de una línea
      // concreta y la respuesta tiene que salir por esa, no por la primera del
      // agente. Se valida contra las líneas del agente en `contexto`.
      linea: req.body?.linea || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-plantillas/enviar', e) }
})

// ── Envíos masivos: campañas (migración 104) ──
// Mandar una plantilla a 203 clínicas no es un bucle: no se puede deshacer,
// Meta tiene cupo, y el backend se reinicia. Ver whatsapp-campanas.js.
app.get('/whatsapp/audiencias', requireAuth, rolBandeja, (_req, res) => {
  const r = listarAudiencias()
  res.status(r.status).json(r.body)
})

// A cuántos iría y qué huecos quedarían en blanco — SIN mandar nada. Es lo
// único que se mira antes de apretar el botón, así que tiene que ser exacto.
app.post('/whatsapp/campanas/previsualizar', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await previsualizar({
      audiencia: req.body?.audiencia, filtros: req.body?.filtros,
      plantilla: req.body?.plantilla, idioma: req.body?.idioma,
      agenteId: req.body?.agenteId || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/previsualizar', e) }
})

app.get('/whatsapp/campanas', requireAuth, rolBandeja, async (_req, res) => {
  try {
    const r = await listarCampanas()
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/listar', e) }
})

// Crear NO envía: deja la campaña en BORRADOR con su lista armada, para poder
// mirarla antes.
app.post('/whatsapp/campanas', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await crearCampana({
      nombre: req.body?.nombre, plantilla: req.body?.plantilla, idioma: req.body?.idioma,
      audiencia: req.body?.audiencia, filtros: req.body?.filtros,
      // Los números marcados en la tabla. Solo pueden QUITAR gente: la lista se
      // recalcula en el servidor.
      seleccion: Array.isArray(req.body?.seleccion) ? req.body.seleccion : null,
      valoresFijos: req.body?.valoresFijos, porHora: req.body?.porHora,
      // Por qué línea sale, guardado con la campaña: se crea un día y se envía
      // otro (migración 115).
      agenteId: req.body?.agenteId || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/crear', e) }
})

app.get('/whatsapp/campanas/:id', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await detalleCampana({ id: req.params.id, estado: req.query.estado || null })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/detalle', e) }
})

app.post('/whatsapp/campanas/:id/:accion', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await accionCampana({
      id: req.params.id, accion: req.params.accion, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/accion', e) }
})

app.delete('/whatsapp/campanas/:id', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await borrarCampana({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa-campanas/borrar', e) }
})

// ── Archivos recibidos por WhatsApp (migración 094) ──
// Los bytes NO salen por PostgREST ni por una URL pública: son fotos de
// conversaciones con clínicas y familias. Se sirven aquí, con sesión y rol, y
// por eso la bandeja los pide con fetch + Bearer y los pinta desde un blob (un
// <img src> no puede mandar cabeceras).
app.get('/whatsapp/media/:mensajeId', requireAuth, rolBandejaCom({ media: true, atender: true }), async (req, res) => {
  try {
    const m = await leerMedia(req.params.mensajeId)
    if (!m) return res.status(404).json({ ok: false, error: 'No hay archivo para ese mensaje' })
    if (!m.archivo) {
      // Se intentó y no se pudo. El motivo viaja para que la bandeja lo muestre
      // en vez de dejar un hueco que parece un error de la pantalla.
      return res.status(410).json({ ok: false, error: m.error || 'El archivo no se pudo descargar' })
    }
    res.set('Content-Type', m.mime || 'application/octet-stream')
    // Privado: es contenido de una conversación, no debe quedar en caches
    // intermedias. En el navegador sí se puede reusar mientras dure la sesión.
    res.set('Cache-Control', 'private, max-age=3600')
    res.send(m.archivo)
  } catch (e) {
    log('[wa-bandeja/media] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Mensajes interactivos: botones, menus y boton de enlace (migracion 100) ──
// El catalogo lo edita David; aqui solo se lista y se envia.

app.get('/whatsapp/interactivos', requireAuth, rolBandejaCom({ agente: true }), async (req, res) => {
  try {
    const r = await listarInteractivos(req.query.agenteId ? Number(req.query.agenteId) : null)
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/interactivos', e) }
})

// Imagen, audio, video o documento: el tipo lo decide el MIME del archivo.
// `/whatsapp/imagen` se mantiene porque la PWA cacheada sigue llamándolo.
async function rutaArchivo(req, res) {
  try {
    const r = await enviarArchivo({
      contacto: req.body?.contacto, linea: req.body?.linea || null,
      base64: req.body?.base64, mime: req.body?.mime,
      nombre: req.body?.nombre, pie: req.body?.pie,
      notaDeVoz: req.body?.notaDeVoz === true,
      personalId: req.personal.id, enviarSobre,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/archivo', e) }
}
app.post('/whatsapp/archivo', requireAuth, bandejaAtender, rutaArchivo)
app.post('/whatsapp/imagen',  requireAuth, bandejaAtender, rutaArchivo)

app.post('/whatsapp/interactivos', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await guardarInteractivo({ id: req.body?.id || null, datos: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/interactivo-guardar', e) }
})

app.delete('/whatsapp/interactivos/:id', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await borrarInteractivo({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/interactivo-borrar', e) }
})

app.post('/whatsapp/conversaciones/:contacto/interactivo', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await enviarInteractivo({
      contacto: req.params.contacto, clave: req.body?.clave,
      personalId: req.personal.id, enviarSobre,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/interactivo-enviar', e) }
})

// ── Materiales: brochure, tarifario, instructivos (migración 101) ──
// El catálogo lo edita David y el agente manda de él. Salió de una vet pidiendo
// el brochure, que hubo que mandarle a mano por la otra línea.

app.get('/whatsapp/materiales', requireAuth, rolBandejaCom({ agente: true }), async (req, res) => {
  try {
    const r = await listarMateriales(req.query.agenteId ? Number(req.query.agenteId) : null)
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/materiales', e) }
})

// Los bytes, para poder ver el archivo antes de mandárselo a una clínica. Con
// sesión y rol, igual que los adjuntos: no hay URL pública de nada que salga
// por esta línea.
app.get('/whatsapp/materiales/:id/archivo', requireAuth, rolBandejaCom({ material: true }), async (req, res) => {
  try {
    const m = await leerMaterial(req.params.id)
    if (!m) return res.status(404).json({ ok: false, error: 'Ese material ya no existe' })
    res.set('Content-Type', m.mime || 'application/octet-stream')
    res.set('Content-Disposition', `inline; filename="${encodeURIComponent(m.nombre_archivo)}"`)
    res.set('Cache-Control', 'private, max-age=3600')
    res.send(m.archivo)
  } catch (e) { errorInterno(res, 'wa/material-archivo', e) }
})

app.post('/whatsapp/materiales', requireAuth, rolBandejaCom({ material: true }), async (req, res) => {
  try {
    const r = await guardarMaterial({ id: req.body?.id || null, datos: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/material-guardar', e) }
})

app.delete('/whatsapp/materiales/:id', requireAuth, rolBandejaCom({ material: true }), async (req, res) => {
  try {
    const r = await borrarMaterial({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/material-borrar', e) }
})

app.post('/whatsapp/conversaciones/:contacto/material', requireAuth, rolBandeja, async (req, res) => {
  try {
    const r = await enviarMaterial({
      contacto: req.params.contacto, clave: req.body?.clave,
      personalId: req.personal.id, enviarSobre,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'wa/material-enviar', e) }
})

// ── Configuración del agente de WhatsApp (migración 088) ──
// Las tablas del agente NO están expuestas por PostgREST: esta es la única
// puerta. Mismo rol que la bandeja — quien atiende la línea es quien la ajusta.
const rolAgente = requireRol('COORDINADOR', 'ADMIN')

// Marco configurable y portable. Todas estas rutas tienen dos o más segmentos
// para no chocar con `/agente/:clave`.
app.get('/agente/marco/motores', requireAuth, rolAgente, async (_req, res) => {
  try {
    const r = await listarMotores()
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/motores', e) }
})

app.post('/agente/marco/motores', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await guardarMotor({ id: req.body?.id || null, datos: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/motor-guardar', e) }
})

app.delete('/agente/marco/motores/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await borrarMotor(req.params.id)
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/motor-borrar', e) }
})

app.get('/agente/marco/herramientas/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await herramientasDeAgente(Number(req.params.agenteId))
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/herramientas', e) }
})

app.put('/agente/marco/herramientas/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await guardarHerramientasDeAgente({
      agenteId: Number(req.params.agenteId), herramientas: req.body?.herramientas || [],
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/herramientas-guardar', e) }
})

app.post('/agente/marco/crear', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await crearAgente({ datos: req.body || {}, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/crear', e) }
})

app.delete('/agente/marco/:clave', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await borrarAgente({ clave: req.params.clave, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/borrar', e) }
})

app.get('/agente/marco/exportar/:clave', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await exportarAgente(req.params.clave)
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/exportar', e) }
})

app.post('/agente/marco/importar', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await importarAgente({
      definicion: req.body?.definicion, clave: req.body?.clave || null,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/importar', e) }
})

app.get('/agente/:clave', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await obtenerAgente({ clave: req.params.clave })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/obtener', e) }
})

app.post('/agente/:clave', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await guardarAgente({
      clave: req.params.clave, datos: req.body || {}, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/guardar', e) }
})

// Dos segmentos, por lo mismo que todo lo que cuelga de `/agente`.
app.get('/agente/lista/todos', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await listarAgentes()
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/lista', e) }
})

// ── Control de costos (migración 108) ──
// ⚠️ Dos segmentos SIEMPRE, por lo que se explica justo debajo: `/agente/costos`
// a secas lo leería `GET /agente/:clave` como si "costos" fuera un agente.

app.get('/agente/costos/resumen', requireAuth, rolAgente, async (req, res) => {
  try {
    // Por defecto, el mes en curso en hora de Bogotá: es el periodo con el que
    // factura Anthropic y el que David va a comparar contra su Console.
    // Lo de Meta se pone al día por detrás: el panel no espera por ello.
    refrescarMetaSiHaceFalta()
    const hoy = new Date()
    const desde = req.query.desde || new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1)).toISOString()
    const hasta = req.query.hasta || new Date(Date.now() + 86400_000).toISOString()
    // Por horas cuando el rango es corto: un solo día en un gráfico "por día"
    // es una barra sola, que no dice nada. Con horas se ve el ritmo real.
    const granularidad = req.query.granularidad === 'HORA' ? 'HORA' : 'DIA'
    const [datos, eleven, tasa] = await Promise.all([
      resumenCostos({ desde, hasta, granularidad }),
      saldoElevenLabs(),
      trmActual(),
    ])
    res.json({ ok: true, desde, hasta, trm: tasa, elevenlabs: eleven, ...datos })
  } catch (e) { errorInterno(res, 'agente/costos', e) }
})

app.get('/agente/costos/precios', requireAuth, rolAgente, async (req, res) => {
  try {
    res.json({ ok: true, precios: await listaPrecios() })
  } catch (e) { errorInterno(res, 'agente/costos/precios', e) }
})

app.patch('/agente/costos/precio/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const usd = Number(req.body?.usd)
    if (!Number.isFinite(usd) || usd < 0) {
      return res.status(400).json({ ok: false, error: 'El precio tiene que ser un número positivo' })
    }
    await guardarPrecio({ id: parseInt(req.params.id, 10), usd, nota: req.body?.nota })
    res.json({ ok: true })
  } catch (e) { errorInterno(res, 'agente/costos/precio', e) }
})

// Traer de Meta lo que de verdad cobró. Se hace a petición y también por cron:
// el día en curso sigue creciendo, así que se vuelve a pedir sin duplicar.
app.post('/agente/costos/meta', requireAuth, rolAgente, async (req, res) => {
  try {
    res.json(await sincronizarMeta({ dias: parseInt(req.body?.dias, 10) || 30 }))
  } catch (e) { errorInterno(res, 'agente/costos/meta', e) }
})

// ── Valoraciones y reglas (migración 099) ──
// ⚠️ TODAS cuelgan de dos segmentos a propósito: `GET /agente/:clave` y
// `POST /agente/:clave` son de un solo segmento y se comerían cualquier ruta
// nueva tipo `/agente/valoraciones` — Express resuelve por orden de registro y
// el fallo sería mudo (leería "valoraciones" como el nombre del agente).

app.post('/agente/valoraciones/nueva', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await valorarRespuesta({
      mensajeId: req.body?.mensaje_id, buena: req.body?.buena,
      correccion: req.body?.correccion, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/valorar', e) }
})

app.get('/agente/valoraciones/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await listarValoraciones({
      agenteId: Number(req.params.agenteId), estado: req.query.estado || 'NUEVA',
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/valoraciones', e) }
})

app.post('/agente/valoraciones/:id/aplicar', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await aplicarValoracion({
      id: req.params.id, texto: req.body?.texto, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/valoracion-aplicar', e) }
})

app.post('/agente/valoraciones/:id/descartar', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await descartarValoracion({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/valoracion-descartar', e) }
})

app.get('/agente/reglas/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await listarReglas({ agenteId: Number(req.params.agenteId) })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/reglas', e) }
})

app.post('/agente/reglas/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await crearRegla({
      agenteId: Number(req.params.agenteId), texto: req.body?.texto, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/regla-crear', e) }
})

app.patch('/agente/reglas/regla/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await guardarRegla({ id: req.params.id, datos: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/regla-guardar', e) }
})

app.delete('/agente/reglas/regla/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await borrarRegla({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/regla-borrar', e) }
})

app.post('/agente/conocimiento/:agenteId', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await agregarConocimiento({
      agenteId: Number(req.params.agenteId), datos: req.body || {}, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/kb-agregar', e) }
})

app.patch('/agente/conocimiento/pieza/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await actualizarConocimiento({ id: Number(req.params.id), datos: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/kb-actualizar', e) }
})

app.delete('/agente/conocimiento/pieza/:id', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await borrarConocimiento({ id: Number(req.params.id) })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/kb-borrar', e) }
})

app.get('/agente/conocimiento/pieza/:id/archivo', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await archivoConocimiento({ id: Number(req.params.id) })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/kb-archivo', e) }
})

// Probar sin enviar nada por WhatsApp. No comprueba si el agente está activo:
// probar es justo lo que se hace ANTES de encenderlo.
app.post('/agente/:clave/probar', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await probarAgente({ clave: req.params.clave, mensaje: req.body?.mensaje })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/probar', e) }
})

app.get('/agente/:agenteId/ejecuciones', requireAuth, rolAgente, async (req, res) => {
  try {
    const r = await listarEjecuciones({
      agenteId: Number(req.params.agenteId), limite: req.query.limite,
    })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'agente/ejecuciones', e) }
})

// ── Jobs (los dispara el cron del VPS a diario; cada job decide si aplica) ──
app.post('/jobs/generar-propuesta', requireJob, async (req, res) => {
  // Primero libera lo colgado (borradores/traslados vencidos) para que entre en
  // la propuesta del día. Si la limpieza falla, la propuesta igual sale.
  let limpieza
  try { limpieza = await limpiezaTenjo() }
  catch (e) { log('[limpieza-tenjo] ERROR', e.message); limpieza = { error: e.message } }
  try {
    res.json({ limpieza, ...(await generarPropuesta({ force: req.query.force === '1' })) })
  } catch (e) {
    log('[propuesta] ERROR', e.message)
    res.status(500).json({ error: e.message, limpieza })
  }
})

// Manual / verificación: ?dry=1 dice qué limpiaría sin tocar nada
app.post('/jobs/limpieza-tenjo', requireJob, async (req, res) => {
  try {
    res.json(await limpiezaTenjo({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[limpieza-tenjo] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/jobs/alertas', requireJob, async (_req, res) => {
  try {
    res.json(await motorAlertas())
  } catch (e) {
    log('[alertas] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/jobs/grupales', requireJob, async (_req, res) => {
  try {
    res.json(await jobReportesGrupales())
  } catch (e) {
    log('[grupales] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: preparar contactos de solicitud de imágenes (NO envía) ──
app.post('/jobs/contactos-imagenes', requireJob, async (_req, res) => {
  try {
    res.json(await jobContactosImagenes())
  } catch (e) {
    log('[imagenes/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: envío automático del primer contacto (migr. 263) ──
// ?dry=1 → cuenta a quién le tocaría, sin enviar ni escribir.
app.post('/jobs/contacto1-imagenes', requireJob, async (req, res) => {
  try {
    res.json(await jobContacto1Imagenes({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[contacto1-imagenes/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: cadencia automática del 2º y 3er contacto (migración 044) ──
// ?dry=1 → simula (no envía, no cierra): sirve para ver a quién le tocaría hoy.
app.post('/jobs/seguimiento-imagenes', requireJob, async (req, res) => {
  try {
    res.json(await jobSeguimientoImagenes({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[seguimiento-imagenes/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: cadena de contacto de imágenes (migración 186), cada 10 min ──
// Si el 1er contacto no le llegó al cliente por su número: otro celular → vet.
// ?dry=1 → dice qué cadenas arrancaría, sin enviar ni escribir.
app.post('/jobs/cadena-contacto-imagenes', requireJob, async (req, res) => {
  try {
    res.json(await jobCadenaContactoImagenes({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[cadena-imagenes/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Ecogrupal y Básico sin fotos (migr. 227): a los 15 días del 3er aviso manda
// los digitales sin memorial y cierra el servicio. ?dry=1 → lista los casos
// que tomaría (y si alguno quedaría omitido), sin enviar ni escribir.
app.post('/jobs/cierre-sin-fotos', requireJob, async (req, res) => {
  try {
    res.json(await jobCierreSinFotos({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[cierre-sin-fotos/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Digitales nuevos: la fecha de activación en config_operativa deja por fuera
// todo lo publicado antes del corte. `dry=1` permite comprobar sin enviar.
app.post('/jobs/digitales', requireJob, async (req, res) => {
  try {
    res.json(await jobEnviosDigitales({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[digitales/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: elección de planta al cumplirse el compostaje (migración 149) ──
// Prepara el aviso de los compostajes cumplidos (ingreso al cubículo +
// meses_compostaje) y manda la plantilla. ?dry=1 → solo dice a quién le tocaría.
app.post('/jobs/eleccion-planta', requireJob, async (req, res) => {
  try {
    res.json(await jobEleccionPlanta({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[plantas/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: aviso de mitad de compostaje (migración 159) ──────────────────
// «va con normalidad» + invitación a visitar el cubículo, a la mitad del proceso
// de CADA mascota (inicio + meses_compostaje/2, que no es "un mes": hay de 2,
// 2.5 y 3 meses). ?dry=1 → solo dice a quién le tocaría, sin escribir ni enviar.
app.post('/jobs/mitad-compostaje', requireJob, async (req, res) => {
  try {
    res.json(await jobMitadCompostaje({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[mitad/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: encuesta de satisfacción post-entrega (migración 206) ─────────
// Al día siguiente de la entrega (10:00; domingo y festivo no). Exige
// `arranque_desde`: hay 1384 POST_ENTREGA viejos que NO se deben encuestar.
// ?dry=1 → solo cuenta a quién le tocaría, sin enviar.
app.post('/jobs/encuesta-entrega', requireJob, async (req, res) => {
  try {
    res.json(await jobEncuestaEntrega({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[encuesta/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Certificados automáticos, grupales e individuales (migración 261) ──
// Job cada 10 min de 8:00 a 20:00. ?dry=1 → solo cuenta, sin escribir ni enviar.
app.post('/jobs/certificados', requireJob, async (req, res) => {
  try {
    res.json(await jobCertificados({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[certificados/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// El botón «Enviar» / «Reenviar» de Certificados › Individuales.
app.post('/certificados/individual/:servicioId/enviar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarCertificadoIndividual({
      servicioId: req.params.servicioId, personalId: req.personal.id, reenvio: req.body?.reenvio === true,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[certificados/individual] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Sin sesión a propósito: de aquí baja Meta el PDF. El uuid no se puede adivinar.
app.get('/certificados/pdf/:id', async (req, res) => {
  try {
    const pdf = await leerCertificadoPdf(req.params.id)
    if (!pdf) return res.status(404).json({ error: 'No encontrado' })
    res.set('Content-Type', 'application/pdf').set('X-Robots-Tag', 'noindex')
      .set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(pdf.nombre)}`)
      .send(pdf.archivo)
  } catch (e) {
    log('[certificados/pdf] ERROR', e.message)
    res.status(500).json({ error: 'No se pudo leer el certificado' })
  }
})

// ── Condolencias al mes del fallecimiento (migración 209) ──────────────
// Job 11:00 L-V: prepara siempre; envía solo encendido y con plantilla.
// ?dry=1 → solo cuenta, sin escribir ni enviar.
app.post('/jobs/condolencias', requireJob, async (req, res) => {
  try {
    res.json(await jobCondolencias({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[condolencias/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Módulo /condolencias: lo de un día (?fecha=YYYY-MM-DD, por defecto hoy).
app.get('/condolencias', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    res.json({ ok: true, ...(await listarCondolencias({ fecha: req.query.fecha || null })) })
  } catch (e) {
    log('[condolencias] ERROR listar', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/condolencias/:id/excluir', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await excluirCondolencia({ id: req.params.id, motivo: req.body?.motivo, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[condolencias] ERROR excluir', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/condolencias/:id/reincluir', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await reincluirCondolencia({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[condolencias] ERROR reincluir', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Aviso de tiempos al ingresar al cuarto frío (migración 214) ─────────
// Job cada 10 min, 7:00 a 20:00: envía solo encendido y con plantilla.
// ?dry=1 → no escribe ni envía; devuelve el mensaje que recibiría cada familia
// (corre aunque esté apagado: sirve para revisar los textos antes de encender).
app.post('/jobs/aviso-tiempos', requireJob, async (req, res) => {
  try {
    res.json(await jobAvisoTiempos({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[aviso-tiempos/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Línea de tiempo de los recordatorios (migración 268) ────────────────
// Job cada 5 min, 8:00 a 19:00: sella las etapas y avisa; solo encendido.
// ?dry=1 → no escribe ni envía; dice en qué etapa va cada servicio reciente y
// qué mensaje le correspondería (corre aunque esté apagado).
app.post('/jobs/seguimiento-recordatorios', requireJob, async (req, res) => {
  try {
    res.json(await jobSeguimientoRecordatorios({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[seguimiento/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Cápsula de los Recuerdos entregada (migración 245) ──────────────────
// Job cada 10 min, 7:00 a 20:00: envía solo encendido, con plantilla y con foto.
// ?dry=1 → no escribe ni envía; devuelve el mensaje y el destino de cada familia
// (corre aunque esté apagado: sirve para revisar los textos antes de encender).
app.post('/jobs/aviso-capsula', requireJob, async (req, res) => {
  try {
    res.json(await jobAvisoCapsula({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[aviso-capsula/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Oferta posterior al servicio + Ventas posteriores (migración 210) ──
// Job 14:00 L-V: prepara y revisa siempre; envía solo encendido y con plantilla.
// ?dry=1 → solo cuenta, sin escribir ni enviar.
app.post('/jobs/oferta-posterior', requireJob, async (req, res) => {
  try {
    res.json(await jobOfertaPosterior({ dryRun: req.query.dry === '1' }))
  } catch (e) {
    log('[oferta-posterior/job] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Todo /ventas-posteriores es de coordinación: las solicitudes traen cédula,
// dirección y teléfono de la familia.
const rolVentasPost = requireRol('COORDINADOR', 'ADMIN')
const rutaVentasPost = (tag, fn) => async (req, res) => {
  try {
    const r = await fn(req)
    res.status(r.status).json(r.body)
  } catch (e) {
    log(`[ventas-posteriores] ERROR ${tag}`, e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
}

// Pestaña «Envíos»: lo de un día (?fecha=YYYY-MM-DD, por defecto hoy).
app.get('/oferta-posterior', requireAuth, rolVentasPost, rutaVentasPost('envios', async req =>
  ({ status: 200, body: { ok: true, ...(await listarOfertas({ fecha: req.query.fecha || null })) } })))
app.post('/oferta-posterior/:id/excluir', requireAuth, rolVentasPost, rutaVentasPost('excluir', req =>
  excluirOferta({ id: req.params.id, motivo: req.body?.motivo, noVolver: req.body?.no_volver === true, personalId: req.personal.id })))
app.post('/oferta-posterior/:id/reincluir', requireAuth, rolVentasPost, rutaVentasPost('reincluir', req =>
  reincluirOferta({ id: req.params.id })))

// Pestaña «No contactar».
app.get('/oferta-posterior-exclusiones', requireAuth, rolVentasPost, rutaVentasPost('exclusiones', async () =>
  ({ status: 200, body: { ok: true, exclusiones: await listarExclusiones() } })))
app.post('/oferta-posterior-exclusiones', requireAuth, rolVentasPost, rutaVentasPost('excluir familia', req =>
  crearExclusion({ telefono: req.body?.telefono, motivo: req.body?.motivo, personalId: req.personal.id })))
app.post('/oferta-posterior-exclusiones/:id/retirar', requireAuth, rolVentasPost, rutaVentasPost('retirar exclusion', req =>
  retirarExclusion({ id: req.params.id, personalId: req.personal.id })))

// La burbuja del menú (cada minuto). Ruta aparte: bajo /ventas-posteriores/
// la tomaría /:id.
app.get('/ventas-posteriores-pendientes', requireAuth, rolVentasPost, rutaVentasPost('pendientes', async () =>
  ({ status: 200, body: { ok: true, ...(await contarPendientes()) } })))

// Las oportunidades. Todo cambio va por POST (el CORS no anuncia PATCH).
app.get('/ventas-posteriores', requireAuth, rolVentasPost, rutaVentasPost('listar', async req =>
  ({ status: 200, body: { ok: true, ...(await listarVentas({ categoria: req.query.categoria, estado: req.query.estado, q: req.query.q, grupo: req.query.grupo })) } })))
app.get('/ventas-posteriores/:id', requireAuth, rolVentasPost, rutaVentasPost('detalle', req =>
  detalleVenta({ id: req.params.id })))
app.post('/ventas-posteriores/:id/estado', requireAuth, rolVentasPost, rutaVentasPost('estado', req =>
  cambiarEstadoVenta({ id: req.params.id, estado: req.body?.estado, nota: req.body?.nota, personalId: req.personal.id })))
app.post('/ventas-posteriores/:id/validar-pago', requireAuth, rolVentasPost, rutaVentasPost('validar pago', req =>
  validarPagoVenta({ id: req.params.id, nota: req.body?.nota, personalId: req.personal.id })))
app.post('/ventas-posteriores/:id/nota', requireAuth, rolVentasPost, rutaVentasPost('nota', req =>
  notaVenta({ id: req.params.id, texto: req.body?.texto, personalId: req.personal.id })))
app.post('/ventas-posteriores/:id/afiliacion', requireAuth, rolVentasPost, rutaVentasPost('afiliacion', req =>
  vincularAfiliacion({ id: req.params.id, afiliacionId: req.body?.afiliacion_id, personalId: req.personal.id })))

// ── Portal público /#/oferta/CODIGO (migración 210) ──
// Sin sesión: la llave es el código de la oferta. El precio lo pone el backend.
const rutaPortalOferta = (tag, fn) => async (req, res) => {
  try {
    const r = await fn(req)
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, `portal/oferta ${tag}`, e)
  }
}
app.get('/portal/oferta/:codigo', rutaPortalOferta('GET', req =>
  verOferta({ codigo: req.params.codigo })))
app.post('/portal/oferta/:codigo/evento', rutaPortalOferta('evento', req =>
  eventoOferta({ codigo: req.params.codigo, payload: req.body || {} })))
app.post('/portal/oferta/:codigo/borrador', rutaPortalOferta('borrador', req =>
  borradorOferta({ codigo: req.params.codigo, contexto: contextoPeticion(req) })))
app.post('/portal/oferta/:codigo/compra', rutaPortalOferta('compra', req =>
  comprarOferta({ codigo: req.params.codigo, payload: req.body || {}, contexto: contextoPeticion(req) })))
app.post('/portal/oferta/:codigo/afiliacion', rutaPortalOferta('afiliacion', req =>
  solicitarAfiliacion({ codigo: req.params.codigo, payload: req.body || {}, contexto: contextoPeticion(req) })))
app.post('/portal/oferta/:codigo/afiliacion/pago', rutaPortalOferta('pago', req =>
  reportarPagoAfiliacion({ codigo: req.params.codigo, payload: req.body || {} })))
app.post('/portal/oferta/:codigo/baja', rutaPortalOferta('baja', req =>
  bajaOferta({ codigo: req.params.codigo })))
// Botones de ENLACE de la plantilla (27-nov): Meta no acepta el «#» del portal
// en el enlace del botón, así que el botón llega aquí y se redirige. Pase lo
// que pase, la familia termina en el portal (nunca una página de error).
app.get('/portal/oferta-ir/:seccion/:codigo', async (req, res) => {
  let url
  try {
    url = await destinoDeEnlace({ seccion: req.params.seccion, codigo: req.params.codigo, userAgent: req.get('user-agent') })
  } catch (e) {
    log('[portal/oferta-ir] ERROR', e.message)
  }
  res.set('Cache-Control', 'no-store')
  res.redirect(302, url || `${(process.env.APP_URL || 'https://orbit.orbitacac.com').replace(/\/+$/, '')}/`)
})

// ── Portal público /#/recordatorios/CODIGO: la línea de tiempo ──
// El código es propio del seguimiento (no el del portal de fotos) y solo lee.
app.get('/portal/seguimiento-ir/:codigo', (req, res) => {
  res.set('Cache-Control', 'no-store')
  res.redirect(302, destinoSeguimiento(req.params.codigo))
})
app.get('/portal/seguimiento/:codigo', async (req, res) => {
  try {
    const r = await datosSeguimiento({ codigo: req.params.codigo })
    res.set('Cache-Control', 'no-store')
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/seguimiento GET', e)
  }
})
app.get(['/portal/seguimiento/:codigo/foto', '/portal/seguimiento/:codigo/entrega'], async (req, res) => {
  try {
    const leer = req.path.endsWith('/entrega') ? fotoEntregaSeguimiento : fotoSeguimiento
    const r = await leer({ codigo: req.params.codigo })
    if (!r.imagen) return res.status(r.status).end()
    res.set('Cache-Control', 'private, max-age=3600').type('image/webp').send(r.imagen)
  } catch (e) {
    errorInterno(res, 'portal/seguimiento foto', e)
  }
})

// ── Portal público /#/opinion/CODIGO: el comentario de Regular / Malo ──
// El código es propio de la encuesta (no el del portal de fotos).
app.get('/portal/opinion/:codigo', async (req, res) => {
  try {
    const r = await datosPortalOpinion({ codigo: req.params.codigo })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/opinion GET', e)
  }
})

app.post('/portal/opinion/:codigo', async (req, res) => {
  try {
    const r = await guardarComentarioOpinion({ codigo: req.params.codigo, payload: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/opinion POST', e)
  }
})

// Coordinación cierra el seguimiento de un Regular / Malo desde /nps.
app.post('/nps/:id/atender', requireAuth, requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR'), async (req, res) => {
  try {
    const r = await marcarAtendido({
      npsId: req.params.id, nota: req.body?.nota, personalId: req.personal.id,
      tipo: req.body?.tipo || null, tema: req.body?.tema || null,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'nps/atender', e)
  }
})

// ── CRM comercial de veterinarias (migración 180) ──
// Prospectos que llegan solos (formularios, anuncios vía Make/Zapier). Sin
// sesión: autentica con CRM_LEADS_TOKEN, por cabecera o por ?token=.
app.post('/crm-leads', async (req, res) => {
  try {
    const r = await recibirLead(req.body || {}, String(req.headers['x-crm-token'] || req.query.token || ''))
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'crm/leads', e) }
})
app.use('/crm', crearRouterCrm({ requireAuth, requireRol, errorInterno }))

// Hitos de veterinarias: propone (y envía los de modo AUTOMÁTICO). Cron diario.
app.post('/jobs/crm-hitos', requireJob, async (_req, res) => {
  try {
    res.json(await evaluarHitos({ enviarAutomaticos: true }))
  } catch (e) {
    log('[crm/hitos] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Job: vencimientos de afiliaciones pre-exequiales (VENCIDA / CANCELADA) ──
app.post('/jobs/afiliaciones', requireJob, async (_req, res) => {
  try {
    res.json(await jobAfiliaciones())
  } catch (e) {
    log('[afiliaciones] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Afiliaciones: leer con IA un contrato antiguo en PDF (solo lee; el humano revisa y crea) ──
app.post('/afiliaciones/ia/leer-contrato', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await leerContratoPdf({ pdfBase64: req.body?.pdf_base64 })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[afiliaciones/ia/leer-contrato] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Afiliaciones: enviar el contrato PDF por correo (SMTP del hosting) ──
app.post('/afiliaciones/contratos/:id/enviar-email', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarContratoEmail({
      contratoId: req.params.id,
      email: req.body?.email,
      signedUrl: req.body?.signed_url,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[afiliaciones/enviar-email] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── API Solicitud de imágenes — el coordinador valida y autoriza el envío ──
app.post('/imagenes/preparar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await jobContactosImagenes())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/imagenes/enviar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarSolicitud({ solicitudId: req.body.solicitud_id, personalId: req.personal.id, body: { fromNumber: req.body.fromNumber } })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[imagenes/enviar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/imagenes/reintentar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarSolicitud({ solicitudId: req.body.solicitud_id, personalId: req.personal.id, body: { fromNumber: req.body.fromNumber, reintentar: true } })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[imagenes/reintentar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/imagenes/cancelar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await cancelarSolicitud({ solicitudId: req.body.solicitud_id, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[imagenes/cancelar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Bitácora de contactos + fecha del próximo (días hábiles calculados en la DB).
app.get('/imagenes/seguimiento', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    const [seguimiento, auto] = await Promise.all([resumenSeguimiento(), cargarReglasContacto1()])
    res.json({ ok: true, seguimiento, auto })
  } catch (e) {
    log('[imagenes/seguimiento] ERROR', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// Adelantar el 2º/3er contacto sin esperar al cron (lo decide una persona).
app.post('/imagenes/forzar-contacto', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await forzarContacto({
      solicitudId: req.body.solicitud_id, numero: req.body.numero, personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[imagenes/forzar-contacto] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Sacar un caso de la cadencia automática (cliente sensible, ya se habló por teléfono).
app.post('/imagenes/pausar-seguimiento', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await pausarSeguimiento({ solicitudId: req.body.solicitud_id, pausado: req.body.pausado })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[imagenes/pausar-seguimiento] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Portal público de imágenes (el código de acceso es el secreto; sin JWT) ──
app.get('/portal/imagenes/:codigo', async (req, res) => {
  try {
    const r = await datosPortal({ codigo: req.params.codigo })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/imagenes GET', e)
  }
})

app.post('/portal/imagenes/:codigo/permiso', async (req, res) => {
  try {
    const r = await recibirImagenesPortal({codigo:req.params.codigo, payload:req.body || {}, preparar:true})
    res.set('Cache-Control','no-store').status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'portal/imagenes/permiso', e) }
})

app.post('/portal/imagenes/:codigo', async (req, res) => {
  try {
    const r = await recibirImagenesPortal({ codigo: req.params.codigo, payload: req.body || {}, contexto: contextoPeticion(req) })
    // Tras el COMMIT, un solo aviso despierta todos los talleres de impresión.
    if (r.body?.recibido && !nocturna()) void despertarAltares()
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/imagenes POST', e)
  }
})

// ── Portal público de la planta (mismo código que el portal de fotos) ──
app.get('/portal/planta/:codigo', async (req, res) => {
  try {
    const r = await datosPortalPlanta({ codigo: req.params.codigo })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/planta GET', e)
  }
})

app.post('/portal/planta/:codigo', async (req, res) => {
  try {
    const r = await guardarEleccionPlanta({ codigo: req.params.codigo, payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/planta POST', e)
  }
})

// ── Tablero de automatizaciones (qué manda Orbit solo) ──────────────────────
// Solo lectura agregada: los conteos se hacen en SQL porque las tablas de envío
// pasan de mil filas y traerlas sería contar mal.
app.get('/automatizaciones/resumen', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await resumenAutomatizaciones())
  } catch (e) {
    log('[automatizaciones] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Encender/apagar un flujo. Escribe en config_operativa, que es de donde comen
// los jobs: por eso va con rol y con lista blanca de llaves.
app.post('/automatizaciones/:clave/activo', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await cambiarInterruptor({ clave: req.params.clave, activo: req.body?.activo === true })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[automatizaciones] ERROR interruptor', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Seguimiento real, contacto por contacto: a quién le llegó (acuse de Meta),
// a quién no, y qué falló. Filtros y tope en SQL: las tablas pasan de mil filas.
app.get('/automatizaciones/:clave/envios', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await listarEnvios({
      clave: req.params.clave, estado: req.query.estado || 'todos',
      q: req.query.q || null, dias: req.query.dias ?? 30,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[automatizaciones] ERROR envios', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// Relanzar un contacto con la función de envío de su propio flujo. Nunca
// duplica un mensaje que sí llegó: esa regla vive en el módulo.
app.post('/automatizaciones/:clave/envios/:id/relanzar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await relanzarEnvio({
      clave: req.params.clave, id: req.params.id,
      personal: { id: req.personal.id, rol: req.personal.rol },
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[automatizaciones] ERROR relanzar', e.message)
    res.status(500).json({ ok: false, error: e.message })
  }
})

// ── PDFs de marca (HTML → PDF con el Chromium del contenedor) ───────────────
// El frontend manda los mismos datos que antes armaba para jsPDF y recibe los
// bytes. Cualquier persona activa del equipo puede pedirlos: el certificado lo
// genera el mensajero en la puerta, el coordinador desde el tablero y la ficha.
app.post('/pdf/certificado-entrega', requireAuth, requireRol('TECNICO', 'MENSAJERO', 'PRODUCTOR', 'COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const { svc, entrega, mensajero, items, firma, cobro } = req.body || {}
    if (!svc?.id) return res.status(400).json({ ok: false, error: 'Falta el servicio' })
    const { pdf, archivo } = await certificadoEntregaPdf({ svc, entrega, mensajero, items, firma, cobro })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${archivo}"`)
    res.setHeader('X-Archivo', archivo)
    res.send(pdf)
  } catch (e) {
    log('[pdf/certificado-entrega] ERROR', e.message)
    res.status(500).json({ ok: false, error: 'No se pudo generar el PDF: ' + e.message })
  }
})

// Cédula de mascota (compras de recordatorios, migr. 168). Los datos salen de
// la base por los ids; el navegador solo manda la URL firmada de la foto, que
// el backend no puede firmar solo. La pide quien produce la cédula.
app.post('/pdf/cedula-mascota', requireAuth, requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR'), async (req, res) => {
  try {
    // `firmadas`: { ruta: URL firmada } de las fotos que viven en el bucket privado.
    const { compra_id, item_id, foto, firmadas } = req.body || {}
    const { pdf, archivo } = await cedulaMascotaPdf({ compraId: compra_id, itemId: item_id, foto, firmadas })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `inline; filename="${archivo}"`)
    res.setHeader('X-Archivo', archivo)
    res.send(pdf)
  } catch (e) {
    if (e.status) return res.status(e.status).json({ ok: false, error: e.message })
    log('[pdf/cedula-mascota] ERROR', e.message)
    res.status(500).json({ ok: false, error: 'No se pudo generar la cédula: ' + e.message })
  }
})

// ¿Hay Chromium y arranca? Para comprobar el despliegue sin generar un documento.
app.get('/pdf/estado', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  res.json(await estadoPdf())
})

// ── Portal público de la visita a planta (mismo código que el portal de fotos) ──
// Se abre desde el aviso de mitad de compostaje. GET muestra el avance del
// proceso y los días que la planta puede recibir; POST registra la SOLICITUD
// — no programa la visita, eso lo valida la casa contra la jornada.
app.get('/portal/visita/:codigo', async (req, res) => {
  try {
    const r = await datosPortalVisita({ codigo: req.params.codigo })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/visita GET', e)
  }
})

app.post('/portal/visita/:codigo', async (req, res) => {
  try {
    const r = await guardarSolicitudVisita({ codigo: req.params.codigo, payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/visita POST', e)
  }
})

// Restos cálcicos desde el mismo enlace (migración 205): Sí con foto obligatoria
// o No. Aparte de la visita: se pueden pedir sin pedir visita.
app.post('/portal/visita/:codigo/restos', async (req, res) => {
  try {
    const r = await responderRestosVisita({ codigo: req.params.codigo, payload: req.body || {} })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/visita/restos POST', e)
  }
})

app.use('/produccion/arte', requireAuth, rutasArte({ pool }))

// ── Tablero Producción–Diseño: cenizarios de restos cálcicos (migración 205) ──
// Seguimiento aparte de los recordatorios: no mueve el estado del servicio.
const rolCenizarios = requireRol('PRODUCTOR', 'COORDINADOR', 'ADMIN')
app.get('/produccion/restos-calcicos', requireAuth, rolCenizarios, async (_req, res) => {
  try {
    const r = await cenizariosRestos()
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[produccion/restos-calcicos] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})
app.post('/produccion/restos-calcicos/:id/listo', requireAuth, rolCenizarios, async (req, res) => {
  try {
    const r = await marcarCenizarioRestos({ eleccionId: req.params.id, listo: req.body?.listo !== false, personalId: req.personal?.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[produccion/restos-calcicos/listo] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})
// La familia se retractó de los restos cálcicos (migración 208): coordinación
// los cancela desde el Kanban y se resta su valor del servicio.
app.post('/servicios/:id/restos-calcicos/cancelar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await cancelarRestos({ servicioId: req.params.id, motivo: req.body?.motivo, personalId: req.personal?.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[servicios/restos-calcicos/cancelar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Evidencias del inicio del compostaje (migración 178) ──
// Coordinación revisa, ajusta el marco y envía. Nada sale solo.
// También quien esté en EVIDENCIA_INICIO.personal_autorizado (config_operativa).
const rolEvidencias = async (req, res, next) => {
  try {
    if (await puedeGestionarEvidencias(req.personal)) return next()
    res.status(403).json({ error: 'Requiere rol: COORDINADOR o ADMIN' })
  } catch (e) { errorInterno(res, 'evidencias permiso', e) }
}

app.get('/evidencias', requireAuth, rolEvidencias, async (req, res) => {
  try { res.json(await listarEvidencias({ estado: req.query.estado || 'PENDIENTES' })) }
  catch (e) { errorInterno(res, 'evidencias GET', e) }
})

// La Jornada lo llama al iniciar el proceso (cualquier rol de planta): solo
// PREPARA la fila para revisión, no le escribe a la familia.
app.post('/evidencias/preparar', requireAuth, requireRol('OPERARIO', 'PRODUCTOR', 'COORDINADOR', 'ADMIN'), async (req, res) => {
  try { res.json(await prepararEvidencias({ servicioId: req.body?.servicio_id || null })) }
  catch (e) { errorInterno(res, 'evidencias/preparar', e) }
})

// Vista previa (con ajustes sin guardar) o la imagen final para descargar.
app.post('/evidencias/:id/imagen', requireAuth, rolEvidencias, async (req, res) => {
  try {
    const r = await imagenEvidencia({ id: req.params.id, ajustes: req.body?.ajustes || null })
    if (r.status !== 200) return res.status(r.status).json(r.body)
    res.set('Content-Type', 'image/jpeg')
    res.set('Content-Disposition', `inline; filename="${encodeURIComponent(r.nombre)}"`)
    res.send(r.buffer)
  } catch (e) { errorInterno(res, 'evidencias/imagen', e) }
})

app.put('/evidencias/:id', requireAuth, rolEvidencias, async (req, res) => {
  try { const r = await guardarAjustes({ id: req.params.id, ajustes: req.body || {} }); res.status(r.status).json(r.body) }
  catch (e) { errorInterno(res, 'evidencias PUT', e) }
})

app.post('/evidencias/:id/enviar', requireAuth, rolEvidencias, async (req, res) => {
  try {
    const r = await enviarEvidencia({ id: req.params.id, ajustes: req.body?.ajustes || null, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) { errorInterno(res, 'evidencias/enviar', e) }
})

app.post('/evidencias/:id/manual', requireAuth, rolEvidencias, async (req, res) => {
  try { const r = await marcarEnviadaManual({ id: req.params.id, personalId: req.personal.id }); res.status(r.status).json(r.body) }
  catch (e) { errorInterno(res, 'evidencias/manual', e) }
})

app.post('/evidencias/:id/descartar', requireAuth, rolEvidencias, async (req, res) => {
  try { const r = await descartarEvidencia({ id: req.params.id, personalId: req.personal.id }); res.status(r.status).json(r.body) }
  catch (e) { errorInterno(res, 'evidencias/descartar', e) }
})

// Reenviar/forzar el aviso de una elección sin esperar al cron (lo decide una persona).
app.post('/plantas/:id/enviar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarAvisoPlanta({ eleccionId: req.params.id, personalId: req.personal.id })
    res.status(r.enviado ? 200 : 409).json(r)
  } catch (e) {
    log('[plantas/enviar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Aviso de hora estimada a la veterinaria, al iniciar ruta el técnico.
// Lo dispara `iniciarRecogida` en TecnicoApp. Responde 200 SIEMPRE que la
// petición sea legítima —incluso cuando no se envía nada— porque el técnico ya
// guardó su hora y ya salió: un 4xx aquí solo serviría para pintarle un error
// por algo que no es suyo. El detalle viaja en `motivo`.
app.post('/recogidas/aviso-vet', requireAuth, requireRol('TECNICO', 'COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const servicioId = String(req.body?.servicio_id || '').trim()
    if (!servicioId) return res.status(400).json({ error: 'Falta servicio_id' })
    const r = await avisarVetRecogida({
      servicioId,
      hora:  req.body?.hora || null,
      actor: { id: req.personal.id, rol: req.personal.rol },
    })
    res.json(r)
  } catch (e) {
    log('[recogidas/aviso-vet] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// WhatsApp automático al técnico al asignarle un servicio (migr. 228). Lo
// llaman el registro, la conversión de una solicitud y la ficha del Kanban
// DESPUÉS de guardar el técnico. Igual que el aviso a la vet, responde 200
// aunque no se envíe nada: el técnico ya quedó asignado, y el detalle viaja en
// `motivo` para que la pantalla diga si le llegó o hay que avisarle a mano.
app.post('/servicios/:id/aviso-tecnico', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const servicioId = String(req.params.id || '').trim()
    if (!/^[0-9a-f-]{36}$/i.test(servicioId)) return res.status(400).json({ error: 'servicio_id inválido' })
    const r = await avisarTecnicoAsignado({
      servicioId,
      origen: req.body?.origen || null,
      actor:  { id: req.personal.id, rol: req.personal.rol },
    })
    res.json(r)
  } catch (e) {
    log('[servicios/aviso-tecnico] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Portal de aliados (público; el token del enlace es el secreto, sin JWT) ──
// Flujo A: el aliado validado confirma su vet y envía la solicitud de servicio.
app.post('/portal/aliado/validar', async (req, res) => {
  try {
    const r = await validarTokenPortal({ token: req.body?.token })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/aliado/validar', e)
  }
})

app.post('/portal/aliado/solicitud', async (req, res) => {
  try {
    const r = await crearSolicitudAliado({ token: req.body?.token, payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/aliado/solicitud', e)
  }
})

// Flujo B: una veterinaria NO aliada solicita afiliación (queda pendiente_validacion).
app.post('/portal/aliado/afiliacion', async (req, res) => {
  try {
    const r = await registrarAfiliacion({ payload: req.body || {}, contexto: contextoPeticion(req) })
    res.status(r.status).json(r.body)
  } catch (e) {
    errorInterno(res, 'portal/aliado/afiliacion', e)
  }
})

// Coordinador/Admin aprueba una vet pendiente: genera token y devuelve el enlace.
app.post('/aliados/:id/aprobar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await aprobarAliado({ aliadoId: req.params.id, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[aliados/aprobar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── API Reportes Grupales — escrituras críticas, transaccionales (solo backend) ──
app.post('/grupales/sincronizar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await jobReportesGrupales())
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/agregar-a-lote', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await agregarServicioAReporteGrupal({
      servicioId: req.body.servicio_id,
      personalId: req.personal.id,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[grupales/agregar-a-lote] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/reportes/:id/generar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await marcarGenerado({ reporteId: req.params.id, personalId: req.personal.id, body: req.body })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[grupales/generar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/reportes/:id/enviar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await enviarReporte({ reporteId: req.params.id, personalId: req.personal.id, body: req.body })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[grupales/enviar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Historial de envíos con el acuse de Meta (Certificados › Historial). ?alcaldia=1 filtra.
app.get('/grupales/historial', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const envios = await historialEnvios({ soloAlcaldia: req.query.alcaldia === '1', limite: req.query.limite })
    res.json({ envios })
  } catch (e) {
    log('[grupales/historial] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/desvincular', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await desvincularServicioDeGrupal({
      servicioId: req.body.servicio_id, personalId: req.personal.id,
      motivo: req.body.motivo, manual: req.body.manual === true,
    })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[grupales/desvincular] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Asistente IA (solo sugiere; el humano confirma) ──
app.post('/grupales/ia/resumen', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await resumenPendientes())
  } catch (e) {
    log('[grupales/ia/resumen] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/ia/redactar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    res.json(await redactarMensaje({ itemId: req.body.item_id }))
  } catch (e) {
    log('[grupales/ia/redactar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/grupales/ia/control', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    res.json(await alertaVencimientos())
  } catch (e) {
    log('[grupales/ia/control] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── Asistente IA del cuadre de técnicos (Finanzas; solo sugiere, no escribe) ──
app.post('/cuadres/ia/analizar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await analizarCuadre({ cuadreId: req.body?.cuadre_id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[cuadres/ia/analizar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── API Tenjo (primeros endpoints; la migración desde PostgREST será gradual) ──
app.get('/tenjo/candidatos', requireAuth, requireRol('OPERARIO', 'PRODUCTOR', 'COORDINADOR', 'ADMIN'), async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT * FROM public.v_candidatos_tenjo ORDER BY fecha_ingreso ASC`
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/tenjo/generar-propuesta', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    res.json(await generarPropuesta({ force: true }))
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

// Escrituras críticas — transaccionales, solo vía backend (Fase 3)
app.post('/tenjo/lotes/:id/confirmar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await confirmarLote({ loteId: req.params.id, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[confirmar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/tenjo/lotes/:id/cerrar', requireAuth, requireRol('COORDINADOR', 'ADMIN'), async (req, res) => {
  try {
    const r = await cerrarLote({ loteId: req.params.id, personalId: req.personal.id, body: req.body })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[cerrar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// ── API Digitales (memorial + video + short: publicación y envío al cliente) ──
// El PRODUCTOR gestiona las piezas digitales igual que coordinación.
const rolDigitales = requireRol('COORDINADOR', 'ADMIN', 'PRODUCTOR')

app.get('/digitales/candidatos', requireAuth, rolDigitales, async (_req, res) => {
  try {
    res.json(await listarCandidatos())
  } catch (e) {
    log('[digitales/candidatos] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.get('/digitales/supervisor', requireAuth, rolDigitales, async (_req, res) => {
  res.set('Cache-Control','private, no-store')
  try {
    const [ultimo,estado]=await Promise.all([ultimoCierre(pool),canales(pool)])
    res.json({ultimo,canales:estado,now:Date.now()})
  } catch {res.status(503).json({error:'No se pudo consultar al supervisor.'})}
})

app.get('/digitales/control', requireAuth, rolDigitales, async (_req, res) => {
  res.set('Cache-Control', 'private, no-store')
  try {
    res.json(await controlDigitales(pool))
  } catch (e) {
    log('[digitales/control] ERROR', e.code || e.name)
    res.status(500).json({ error: 'No se pudo consultar el centro de control.' })
  }
})

app.get('/digitales/servicios', requireAuth, rolDigitales, async (_req, res) => {
  try {
    res.json(await listarServicios())
  } catch (e) {
    log('[digitales/servicios] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/digitales/generar', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await generarMemorial({ servicioId: req.body.servicio_id, personalId: req.personal.id, formato: req.body.formato, ajuste: req.body.ajuste, fallido:req.body.fallido===true })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/generar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// VIDEO/SHORT hechos en Canva: registrar el enlace de YouTube.
app.post('/digitales/enlace', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await registrarEnlace({ servicioId: req.body.servicio_id, tipo: req.body.tipo, url: req.body.url, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/enlace] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Envío de enlaces al cliente: registro + marca ENTREGADO en servicio_recordatorios.
app.post(['/digitales/:servicioId/envio','/digitales/:servicioId/validar-entrega'], requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await registrarEnvio({ servicioId: req.params.servicioId, personalId: req.personal.id,
      telefono: req.body.telefono, mensaje: req.body.mensaje, canal: req.body.canal,
      enlaceMemorial: req.body.enlace_memorial, validar: !/\/envio\/?$/i.test(req.path) })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/envio] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Vista previa del envío automático: el cuerpo exacto de la plantilla con los
// enlaces ya resueltos. No envía ni registra nada.
app.get('/digitales/:servicioId/preview-envio', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await previsualizarEnvio({ servicioId: req.params.servicioId, telefono: req.query.telefono, personalId:req.personal.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/preview-envio] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Envío automático con plantilla aprobada. La ruta antigua queda como alias
// durante la transición para no romper un frontend que aún esté en caché.
app.post(['/digitales/:servicioId/enviar-whatsapp', '/digitales/:servicioId/enviar-zolutium'], requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await confirmarWhatsApp({ servicioId: req.params.servicioId, personalId: req.personal.id,
      telefono: req.body.telefono, vista:req.body.vista, firma:req.body.firma })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/enviar-whatsapp] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/digitales/:id/aprobar', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await aprobarMemorial({ id: req.params.id, personalId: req.personal.id, generadoEn: req.body?.generado_en })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/aprobar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Registro manual del enlace (fallback del memorial / corrección).
app.post('/digitales/:id/publicar', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await publicarManual({ id: req.params.id, personalId: req.personal.id, url: req.body.url ?? req.body.instagram_url })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/publicar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Publicación automática en Instagram (Meta Graph API, Reels).
app.post('/digitales/:id/publicar-instagram', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await publicarInstagram({ id: req.params.id, personalId: req.personal.id, revision: req.body })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/publicar-instagram] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

app.post('/digitales/:id/revocar-instagram', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await revocarInstagram({ id: req.params.id, personalId: req.personal.id })
    res.status(r.status).json(r.body)
  } catch {
    res.status(500).json({error: 'No se pudo registrar el retiro. Verifica el permiso antes de continuar.'})
  }
})

app.post('/digitales/:id/descartar', requireAuth, rolDigitales, async (req, res) => {
  try {
    const r = await descartarPieza({ id: req.params.id })
    res.status(r.status).json(r.body)
  } catch (e) {
    log('[digitales/descartar] ERROR', e.message)
    res.status(500).json({ error: e.message })
  }
})

// Archivo del memorial — enlace firmado (sin JWT) para <video>, descarga y Meta.
// Se mantiene el alias /memoriales/:id/archivo por enlaces firmados aún vigentes.
app.get('/m/:codigo',async(req,res)=>{
  try{await servirCorto(req,res)}catch{if(!res.headersSent)res.status(503).end()}
})
app.get(['/digitales/:id/archivo', '/memoriales/:id/archivo'], async (req, res) => {
  try {
    await servirArchivo(req, res)
  } catch (e) {
    log('[digitales/archivo] ERROR', e.message)
    if (!res.headersSent) res.status(500).end('Error interno')
  }
})

// ── Red de seguridad: una promesa sin recoger NO puede tumbar el backend ──
//
// 🩸 EL 21-AGO ESTO NOS COSTÓ EL SERVICIO ENTERO. Un 400 de la API de Claude
// ("saldo agotado") ocurrió dentro del callback de una llamada de voz. Ese
// callback se lanza sin esperarlo, así que el error quedó como promesa sin
// recoger — y desde Node 15 eso no es un aviso, es `process.exit`. Se murió el
// backend completo: el agente de WhatsApp de 203 clínicas, los jobs y el portal
// de fotos, por un error de una llamada telefónica.
//
// Cada sitio debe seguir capturando lo suyo; esto es el último cortafuegos, no
// una excusa para no hacerlo. Lo que NO se hace aquí es silenciarlo: se registra
// entero, porque un fallo que no tumba nada y tampoco se ve es peor.
process.on('unhandledRejection', (razon) => {
  const detalle = razon instanceof Error ? `${razon.message}
${razon.stack}` : String(razon)
  log('[proceso] PROMESA SIN RECOGER —', detalle.slice(0, 1000))
})

const PORT = parseInt(process.env.PORT) || 8787
app.listen(PORT, () => {
  arrancarRedes(pool)
  log(`orbit-backend escuchando en :${PORT} (TZ=${process.env.TZ || 'UTC'})`)
  // Se arranca DESPUÉS de escuchar: si el barrido tuviera un problema, que no
  // impida levantar el servidor. Ver migración 098.
  arrancarSeguimientos()
  // Los envíos masivos también: el estado vive en la tabla, así que retomar
  // una campaña a medias tras un reinicio es justo lo que tiene que pasar.
  arrancarCampanas()
  // Mantener caliente la caché del contexto: el 64% de la factura del agente
  // son arranques en frío. Ver `calentarCache` en agente-wa.js.
  arrancarCacheCaliente()
  // La cola de renders del memorial vive en memoria: lo que estuviera
  // "Generando…" cuando murió el proceso anterior no lo va a terminar nadie.
  recuperarRendersHuerfanos()
  // Igual con la cola del photobook (Orbit Studio): lo que quedó a medias se marca.
  recuperarPhotobooks().then(iniciarPhotobooksUrgentes).catch(e => log('[studio/photobook] inicio',e.code || e.name))
  if (nocturna()) iniciarNoche()
  else setInterval(publicarRevisados,30000).unref()
  const probarInstagram=supervisor(pool,'INSTAGRAM',async()=>{
    const r=await verificarInstagram()
    return r.ig_configurado?'OK':'INACTIVO'
  })
  const comprobarIG=()=>probarInstagram()?.catch(()=>log('[digitales] Comprobación de Instagram pendiente.'))
  comprobarIG()
  setInterval(comprobarIG,60000).unref()
})
