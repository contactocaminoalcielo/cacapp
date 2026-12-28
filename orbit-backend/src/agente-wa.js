// Motor del agente conversacional de WhatsApp (migración 088).
//
// El agente es AISLADO: no consulta la operación. Su mundo entero es
// `agente_wa.instrucciones` + `agente_wa_conocimiento`. Lo único que escribe es
// una fila en `solicitudes_servicio`, que cae en la columna Solicitudes del
// Kanban para que el coordinador apruebe o descarte.
//
// ⛔ LÍMITE DE ESCRITURA — regla de David (2026-08-12), auditada ese día.
// El agente CONSULTA; no cambia nada en Orbit. Todo lo que puede escribir:
//   1. `solicitudes_servicio` — la solicitud. Es su razón de ser, y nace
//      PENDIENTE para que la apruebe un humano.
//   2. `agente_wa_ejecuciones` — su propia bitácora.
//   3. `whatsapp_conversacion_etiquetas` — la etiqueta de la conversación.
//   4. `whatsapp_mensajes` — el mensaje que responde.
// Los cuatro son la conversación y la solicitud, nada de la operación: ni
// servicios, ni aliados, ni precios, ni planes, ni estados, ni afiliaciones.
// `enlacePersonalAliado()` era la excepción (creaba el token si faltaba) y dejó
// de serlo con la migración 096, que se los generó a los 198 aliados.
// **Antes de darle una herramienta nueva, comprobar que no rompe esta lista.**
//
// ⚠️ NO confundir con `ia.js`: aquel es una llamada suelta para sugerencias
// internas. Este mantiene conversación, usa herramientas y le habla a un
// tercero en nombre de Camino al Cielo.
import { pool, log } from './db.js'
import { registrar as registrarCosto } from './costos.js'
import { motorDe } from './motores/index.js'
import { enviarTexto, enviarSobre, etiquetar, acusarLectura, abrirEsperaSiPrometio } from './whatsapp-cloud.js'
import { catalogoParaAgente, enviarInteractivo } from './whatsapp-interactivos.js'
import { catalogoDeMateriales, enviarMaterial } from './whatsapp-materiales.js'
import {
  catalogoPlantillasParaAgente, enviarPlantilla as enviarPlantillaAprobada,
} from './whatsapp-plantillas.js'
import { imagenesRecientes, revisarImagenes, revisarAudios } from './whatsapp-media.js'
import { enlacePersonalAliado, enlaceAfiliacion } from './aliados.js'
import { construirEnlace } from './reglas-imagenes.js'
import { responderAusencia } from './ausencia.js'
import {
  prospectoAbiertoPorNumero, contextoProspectoParaAgente, registrarInteresDesdeAgente, crearProspecto,
  traspasoVivo, extenderTraspaso, pasarAComercial, devolverAOperacion, contextoAliadaParaVentas, reportarReclamo,
  derivarFamilia,
} from './crm.js'

const MOD = '[agente-wa]'

/** Cuántos mensajes previos se le dan como memoria de la conversación. */
const HISTORIAL = 20

/** Tope de vueltas del ciclo de herramientas dentro de UNA respuesta. */
const MAX_VUELTAS = 5

/**
 * Cuántas fotos de la conversación se le ponen delante al modelo.
 *
 * Dos, y no más, por dinero: cada imagen son ~1.500 tokens y el historial **no
 * se cachea** (lo cacheado es el contexto fijo), así que una foto no se paga una
 * vez — se vuelve a pagar en cada turno que siga viva en la ventana. Con las dos
 * últimas alcanza: la veterinaria pregunta por lo que acaba de mandar.
 */
const MAX_IMAGENES = 2

/**
 * Cuánto se espera, tras el último mensaje, a que la veterinaria termine de
 * escribir. Nadie escribe un párrafo en WhatsApp: escribe "Hola" / "buenas" /
 * "necesito una recogida" / "es un labrador de 30 kilos". Sin esta espera cada
 * renglón disparaba una respuesta propia, todas a la vez y cada una calculada
 * sobre un pedazo distinto de la conversación.
 *
 * Subido de 8 a 12 s con tráfico real (David, 12-ago): con 8 el agente contestaba
 * mientras él seguía escribiendo el siguiente mensaje. En esa prueba los huecos
 * dentro de una misma idea fueron de 3, 5, 7 y 11 segundos — 8 partía la rafaga
 * justo en el hueco de 11. Más largo empieza a sentirse abandono.
 */
const ESPERA_MS = Math.max(0, Number(process.env.AGENTE_WA_ESPERA_MS || 12000))

/**
 * Techo de la espera, contado desde el PRIMER mensaje sin responder.
 *
 * Sin esto la espera se renueva con cada renglón: alguien que escriba sin pausas
 * largas no recibiría respuesta nunca, y el agente parecería muerto justo con
 * quien más está escribiendo. A los 30 s se contesta con lo que haya llegado.
 */
const ESPERA_MAX_MS = Math.max(ESPERA_MS, Number(process.env.AGENTE_WA_ESPERA_MAX_MS || 30000))

/**
 * Los tiempos configurables de la fila del agente. Un NULL o una basura no
 * pueden dejar el agente respondiendo al instante ni sin responder nunca: se
 * cae al valor de siempre. `0` SÍ es válido —responder sin esperar— y por eso
 * no vale un `||`.
 */
function tiempoDe(valor, porDefecto) {
  const n = Number(valor)
  return Number.isFinite(n) && n >= 0 ? n : porDefecto
}

/**
 * El tope de turnos es por VENTANA, no de por vida.
 *
 * Antes se contaban todas las respuestas dadas a ese contacto desde siempre, sin
 * filtro de fecha: una veterinaria activa gastaba sus 20 en la primera semana y
 * el agente no le volvía a contestar nunca. El freno existe para cortar un bucle
 * (que quema 20 en minutos), no para caducar a un cliente.
 */
const VENTANA_TOPE_HORAS = 24

/**
 * Cuando una persona del equipo escribe en la conversación, el agente se aparta.
 * Dos voces del mismo negocio contestando a la vez —y pudiendo contradecirse— es
 * lo peor que puede ver una clínica.
 *
 * Apartarse no es desatender: la conversación sigue contando como NO leída en la
 * bandeja (el agente nunca apaga ese badge), así que quien la tomó la ve.
 *
 * ⏱️ Eran 12 HORAS, y se bajó a 30 minutos el 2026-08-19. El medio día tenía
 * sentido cuando escribir a mano era la ÚNICA forma de decir "de esta clínica me
 * encargo yo". Ahora eso lo dice el interruptor de la conversación (migración
 * 105), así que la pausa automática solo tiene que cubrir la ida y vuelta de
 * quien está escribiendo en ese momento. Con 12 h, un "buenas tardes" dejaba la
 * conversación sin agente hasta el día siguiente — pasó de verdad, y la clínica
 * se quedó esperando.
 */
const PAUSA_TRAS_HUMANO_MIN = 30

/**
 * Una PLANTILLA enviada a mano no es lo mismo: casi nunca es "yo atiendo a esta
 * clínica", es un aviso —los recordatorios están listos, la línea nueva— y lo
 * que venga después lo contesta el agente como cualquier otra conversación.
 *
 * Diez minutos de margen por si quien la mandó iba a escribir algo más detrás.
 * Pasados, el agente vuelve a estar al mando. Con las 12 horas de una persona
 * escribiendo, mandar una plantilla dejaba la conversación sin respuesta el
 * resto del día — que es como se descubrió todo esto (Davidvet, 19-ago).
 */
const PAUSA_TRAS_PLANTILLA_MIN = 10

/**
 * Cada cuánto se refresca el "escribiendo…" durante una espera larga. El
 * indicador de Meta dura 25 s; 20 deja margen para la latencia de la llamada.
 */
const ESCRIBIENDO_MS = 20000

/**
 * Tipos de mensaje entrante que TRAEN TEXTO: son conversación, no un adjunto.
 *
 * Meta no manda como `text` la respuesta a un botón. Un botón de plantilla
 * —incluidas las tarjetas de un carrusel— llega como `type: 'button'` con
 * `button.text`, y los botones y menús interactivos como `type: 'interactive'`
 * con `button_reply` / `list_reply`. En los tres casos hay una frase escrita
 * por la clínica y el webhook ya la guarda en `texto`.
 *
 * 🩸 Sin esta lista, la regla de abajo era "todo lo que no sea `text` es un
 * archivo ilegible". El 24-ago una veterinaria tocó "Me interesa" en una
 * tarjeta del carrusel de planes y el agente le respondió *"Recibí un archivo.
 * Por aquí no puedo abrir archivos"* — y ahí se calló. Es el peor sitio posible
 * para fallar: el mensaje que decía que sí. Los botones los mandamos NOSOTROS;
 * disculparse por la respuesta a nuestro propio botón no puede volver a pasar.
 */
const TIPOS_CON_TEXTO = new Set(['text', 'button', 'interactive'])

/**
 * Lo que no es conversación NI es un archivo: no se contesta y no se disculpa.
 *
 * Una reacción (un 👍 sobre un mensaje) o un evento de sistema no piden
 * respuesta. Tratarlos como adjunto dispararía la disculpa y una etiqueta para
 * coordinación por un emoji — ruido en la bandeja y un turno de agente pagado.
 *
 * `unsupported` NO entra aquí a propósito: es lo que manda Meta cuando ni
 * WhatsApp sabe reenviar lo que la clínica envió. Ahí sí hay alguien esperando,
 * así que se le contesta y se pasa a una persona.
 */
const TIPOS_MUDOS = new Set(['reaction', 'system', 'request_welcome'])

/**
 * Cuándo dejamos de creer que al otro lado hay una persona (migración 131).
 *
 * Dos agentes conversando entre ellos no se cansan: cada vuelta es una llamada
 * pagada y ninguno se aburre primero. `max_turnos` (20 por conversación cada
 * 24 h) frenaba, pero después de veinte llamadas — y otras veinte mañana.
 *
 * Seis respuestas del agente en diez minutos no es una familia escribiendo: una
 * persona pregunta, lee, piensa. Ese ritmo solo lo sostiene una máquina. Al
 * detectarlo el agente se pausa SOLO y etiqueta la conversación para que una
 * persona mire — pausar, no bloquear: la decisión de bloquear es de un humano.
 */
const BUCLE_RESPUESTAS = 6
const BUCLE_MINUTOS = 10

/** Y el otro patrón: el mismo texto exacto repetido. Un eco, no una insistencia. */
const BUCLE_REPETIDOS = 3

// El razonamiento y el cliente de Anthropic se mudaron a `motores/anthropic.js`
// (migración 112): son detalles de UN motor, no del agente.
// ─────────────────────────────────────────────────────────────────────────────
// Herramienta: registrar la solicitud
// ─────────────────────────────────────────────────────────────────────────────
// Es la ÚNICA escritura del agente sobre la operación, y no confirma nada: deja
// la solicitud pendiente para que decida un humano.

// Herramientas cuyo resultado NO cambia lo que hay que decir: son papeleo o
// ya enviaron algo. Ver el corte del bucle en `ejecutar`.
const DE_TRAMITE = new Set([
  'clasificar_conversacion', 'enviar_interactivo', 'enviar_material', 'enviar_plantilla',
])

const HERRAMIENTAS = [{
  name: 'enviar_enlace_registro',
  description:
    'Consigue el enlace con el que la veterinaria registra ella misma el servicio. Úsala en ' +
    'cuanto quede claro que quieren una recogida, ANTES de pedir datos uno por uno: por el ' +
    'enlace elige el plan viendo precios y la solicitud llega completa.\n\n' +
    'Tú NO sabes si el número está registrado; te lo dice la respuesta:\n' +
    '- `PERSONAL`: ya es aliada, el enlace es SUYO.\n' +
    '- `AFILIACION`: no está registrada. **Pega igualmente el enlace** —es el de afiliación— ' +
    'y ADEMÁS ofrécele tomarle los datos por aquí para no hacerla esperar. Las dos cosas en ' +
    'el mismo mensaje: sin el enlace no puede afiliarse nunca.\n' +
    '- `ESCALAR`: algo no cuadra; pásalo a coordinación sin mandar nada.\n\n' +
    '⚠️ Copia el enlace EXACTO, carácter por carácter: lleva la credencial de esa clínica y ' +
    'uno mal copiado no abre. Y va DENTRO del mismo mensaje en que lo anuncias — no hay un ' +
    'segundo mensaje: si escribes "ya te lo mando" sin pegarlo, se queda esperando.',
  input_schema: { type: 'object', properties: {}, required: [] },
}, {
  name: 'registrar_solicitud',
  description:
    'Registra una solicitud de recogida para que coordinación la revise y confirme.\n\n' +
    '⚠️ Llámala SOLO con TODOS los datos obligatorios, y después de repetírselos a la ' +
    'veterinaria para que los confirme: por chat nadie obliga a darlos y lo normal es que ' +
    'falte el plan, el peso, la especie o el teléfono. Si falta algo, pregunta en vez de ' +
    'llamarla.\n\n' +
    'No confirma horario ni asignación: después de usarla, dile que coordinación confirma ' +
    'la hora directamente.\n\n' +
    'DESAMPARADO: la mascota está abandonada en la clínica y NO hay familia. Deja vacíos ' +
    'nombre y WhatsApp de la familia, y pregunta si quieren la prioridad de 24 h, que es ' +
    'un cobro aparte.',
  input_schema: {
    type: 'object',
    properties: {
      cliente_nombre:   { type: 'string', description: 'Solo el NOMBRE de pila de quien responde por la mascota — no el de la clínica, que va en `veterinaria`. Vacío en DESAMPARADO.' },
      cliente_apellido: { type: 'string', description: 'Apellido, solo si lo dan por separado. "La familia Ruiz" va entero en `cliente_nombre`: los dos se concatenan y saldría "Familia Ruiz Ruiz".' },
      cliente_whatsapp: { type: 'string', description: 'WhatsApp de la FAMILIA (dígitos con indicativo, ej. 573001234567), NO el de la clínica: ahí van las fotos y el memorial. Vacío en DESAMPARADO.' },
      prioridad:        { type: 'boolean', description: 'Solo en DESAMPARADO: ¿pagan la prioridad de 24 h? Su recogida normal va de 24 a 48. En los demás planes no lo mandes.' },
      mascota_nombre:   { type: 'string', description: 'Nombre de la mascota.' },
      mascota_especie:  { type: 'string', description: 'Perro, Gato, Conejo, Ave, Hámster, Cobayo, Reptil, Pez u Otro. Decide si la tarifa es por peso o única.' },
      mascota_peso_kg:  { type: 'number', description: 'Kilos aproximados. De aquí sale el precio: pide un aproximado, no lo inventes ni lo dejes vacío.' },
      plan:             { type: 'string', description: 'Plan elegido. Si es ambiguo ("Exclusivo" tiene cuatro variantes) te lo devuelve con las opciones para que preguntes.' },
      recogida_en:      { type: 'string', enum: ['veterinaria', 'domicilio'], description: 'Dónde va el técnico: la clínica o la casa de la familia.' },
      quien_paga:       { type: 'string', enum: ['veterinaria', 'propietario'], description: 'Pregúntalo SIEMPRE, no lo asumas: cambia toda la operación posterior.' },
      refrigeracion:    { type: 'boolean', description: '¿La clínica puede refrigerar? Decide cuánto puede esperar el cuerpo.' },
      murio_de_cancer:  { type: 'boolean', description: '¿Falleció por cáncer? Hay que notificarlo.' },
      mascota_sexo:     { type: 'string', enum: ['macho', 'hembra'], description: 'Tómalo de lo que digan de pasada ("la gata", "el perrito") sin volver a preguntar.' },
      mascota_raza:     { type: 'string', description: 'Si la mencionan. No la deduzcas.' },
      direccion:        { type: 'string', description: 'Dirección exacta. OBLIGATORIA a domicilio.' },
      ciudad:           { type: 'string', description: 'OBLIGATORIA a domicilio: de ella sale el cobro del transporte, y si falta el sistema asume Bogotá y cobra $0. Pregúntala aunque parezca obvia.' },
      barrio:           { type: 'string', description: 'Barrio o punto de referencia.' },
      localidad:        { type: 'string', description: 'Solo si es en Bogotá y la mencionan.' },
      hora_aproximada:  { type: 'string', description: 'La franja que ELLOS pidan ("hoy antes de las 6"). No la prometas tú.' },
      veterinaria:      { type: 'string', description: 'Nombre de la clínica, tal como lo digan.' },
      notas:            { type: 'string', description: 'Indicaciones especiales, horarios preferidos, cualquier detalle relevante.' },
    },
    // `cliente_nombre` y `cliente_whatsapp` NO van aquí: en un DESAMPARADO no
    // hay familia y exigirlos obligaría al modelo a inventárselos. La compuerta
    // real es el servidor, que ya sabe el plan y dice qué falta según cuál sea.
    required: [
      'mascota_nombre', 'mascota_especie',
      'mascota_peso_kg', 'plan', 'recogida_en', 'quien_paga', 'refrigeracion',
      'murio_de_cancer',
    ]
  },
}, {
  name: 'consultar_tarifas',
  description:
    'Consulta el tarifario VIGENTE de planes para una familia. Úsala siempre que pidan ' +
    'precios, comparen planes o quieran una recomendación con valor: los precios escritos ' +
    'en conversaciones viejas pueden estar vencidos. Necesita especie y peso aproximado; ' +
    'si falta uno, pregúntalo antes. Devuelve datos de solo lectura y no crea ni modifica nada.',
  input_schema: {
    type: 'object',
    properties: {
      especie: { type: 'string', description: 'Especie de la mascota, tal como la dijo la familia.' },
      peso_kg: { type: 'number', description: 'Peso aproximado en kilogramos.' },
    },
    required: ['especie', 'peso_kg'],
  },
}, {
  name: 'registrar_interes_comercial',
  description:
    'Deja en el CRM lo que aprendiste de esta clínica que todavía NO es aliada: quién es, qué ' +
    'tanto le interesa y si quiere que el área comercial la llame. Úsala cada vez que aprendas ' +
    'algo nuevo o la clínica pida una llamada — es lo ÚNICO que ve el comercial. No le digas a ' +
    'la clínica que estás "registrando" nada: solo confírmale lo que acordaron.',
  input_schema: {
    type: 'object',
    properties: {
      nombre_clinica:  { type: 'string', description: 'Nombre de la veterinaria, tal como lo dicen.' },
      contacto_nombre: { type: 'string', description: 'Quién está escribiendo (nombre y, si lo dice, cargo).' },
      ciudad:          { type: 'string' },
      localidad:       { type: 'string', description: 'Localidad o barrio en Bogotá, si lo mencionan.' },
      interes:         { type: 'string', enum: ['ALTO', 'MEDIO', 'BAJO', 'NINGUNO'], description: 'ALTO: quiere afiliarse o una llamada ya. NINGUNO: dijo que no.' },
      resumen:         { type: 'string', description: 'Dos o tres líneas para el comercial: qué preguntó, qué objeciones puso, cuántos casos ven al mes si lo dijeron.' },
      quiere_llamada:  { type: 'boolean', description: 'true solo si aceptó o pidió que la llame un asesor.' },
      hora_preferida:  { type: 'string', description: 'La franja que pidió para la llamada ("mañana en la tarde").' },
    },
    required: ['interes', 'resumen'],
  },
}, {
  name: 'pasar_a_comercial',
  description:
    'Pasa ESTA conversación al área comercial cuando el tema es comercial: quiere afiliarse o ser '
    + 'aliada, pregunta cómo funcionan las comisiones (porcentajes, VIP, cuándo se pagan), quiere un '
    + 'convenio, planes o precios especiales para la clínica, o beneficios de la alianza.\n\n'
    + '⚠️ NO la uses si piden una recogida, preguntan por un servicio en curso, una entrega o un '
    + 'certificado: eso lo atiendes tú. Si en el mismo mensaje hay las dos cosas, atiende primero la '
    + 'recogida.\n\nNO escribas nada al usarla: el área comercial responde este mismo mensaje.',
  input_schema: {
    type: 'object',
    properties: { motivo: { type: 'string', description: 'Una línea: qué tema comercial trae. Ej: "pregunta por comisión VIP".' } },
    required: ['motivo'],
  },
}, {
  name: 'devolver_a_operacion',
  description:
    'Devuelve ESTA conversación al agente de operación cuando la clínica pide una recogida, pregunta '
    + 'por un servicio en curso, una entrega o un certificado, o cuando el tema comercial ya terminó.\n\n'
    + 'NO escribas nada al usarla: el agente de operación responde este mismo mensaje.',
  input_schema: {
    type: 'object',
    properties: { motivo: { type: 'string', description: 'Una línea: por qué vuelve a operación.' } },
    required: ['motivo'],
  },
}, {
  name: 'reportar_reclamo',
  description:
    'Registra un RECLAMO de la clínica cuando algo concreto salió mal: no le han pagado una comisión, '
    + 'un pago o una factura, una recogida o entrega tardía, un certificado con error, mala atención. '
    + 'Crea un caso prioritario y alerta al equipo para que lo revise.\n\n'
    + 'Úsala solo con un reclamo, no con una pregunta ("¿cómo se paga la comisión?" no es reclamo). '
    + 'Después dile que quedó registrado y que el equipo lo revisa y le responde. No prometas fechas ni montos.',
  input_schema: {
    type: 'object',
    properties: {
      categoria: { type: 'string', enum: ['COMISION', 'PAGO', 'FACTURACION', 'RECOGIDA', 'ENTREGA', 'CERTIFICADO', 'RECORDATORIOS', 'ATENCION', 'OTRO'] },
      asunto:    { type: 'string', description: 'Una línea. Ej: "No le han pagado la comisión de septiembre".' },
      detalle:   { type: 'string', description: 'Lo que dijo, con mascotas, fechas o montos si los mencionó.' },
    },
    required: ['categoria', 'asunto'],
  },
}, {
  name: 'derivar_familia',
  description:
    'Quien escribe es la FAMILIA dueña de la mascota (un particular), no una clínica: esta línea es solo '
    + 'para clínicas. Devuelve el enlace de WhatsApp de nuestra línea de atención al cliente con su mensaje '
    + 'ya escrito, para que la atiendan allí de inmediato.\n\n'
    + 'Pistas de FAMILIA: "mi perrito/mi gata", "soy la dueña/propietaria", "mi mascota está en la veterinaria '
    + 'X", pregunta el precio para SU mascota. Pistas de CLÍNICA: "te escribimos desde la veterinaria", "tenemos '
    + 'un paciente", firma con el nombre de la clínica. Si no está claro, PREGUNTA antes de usarla.',
  input_schema: {
    type: 'object',
    properties: {
      mensaje:     { type: 'string', description: 'Lo que le dices a la familia, 2-3 líneas cálidas (si perdió a su mascota, condolencias): que esta línea es solo para clínicas y que tocando el botón la atienden de inmediato. SIN enlaces: el botón lo pone el sistema.' },
      resumen:     { type: 'string', description: 'Una línea con lo que necesita, en primera persona de la familia. Va escrito en su mensaje a atención al cliente. Ej: "Necesito cremación para mi perrita Luna de 13 años, unos 12 kg."' },
      veterinaria: { type: 'string', description: 'La veterinaria donde está la mascota o que la refirió, si la mencionó. Vacío si no.' },
    },
    required: ['mensaje', 'resumen'],
  },
}]

// Catálogo que usa la pantalla para decidir qué capacidades puede concederle
// a un agente. La implementación sigue viviendo en este módulo, pero la
// asignación es configuración por agente (migración 110).
export const HERRAMIENTAS_DISPONIBLES = [
  {
    clave: 'enviar_enlace_registro',
    nombre: 'Enviar enlace de registro',
    resumen: 'Obtiene y comparte el enlace personal o de afiliación.',
    propia_del_negocio: true,
    orden: 1,
  },
  {
    clave: 'registrar_solicitud',
    nombre: 'Registrar solicitud',
    resumen: 'Crea una solicitud pendiente en la operación de Camino al Cielo.',
    propia_del_negocio: true,
    orden: 2,
  },
  {
    clave: 'enviar_interactivo',
    nombre: 'Enviar botones y menús',
    resumen: 'Envía una pieza del catálogo de mensajes interactivos del agente.',
    propia_del_negocio: false,
    orden: 3,
  },
  {
    clave: 'enviar_material',
    nombre: 'Enviar materiales',
    resumen: 'Envía un archivo previamente cargado en el catálogo del agente.',
    propia_del_negocio: false,
    orden: 4,
  },
  {
    clave: 'clasificar_conversacion',
    nombre: 'Clasificar conversación',
    resumen: 'Aplica etiquetas del catálogo del agente para ordenar la atención.',
    propia_del_negocio: false,
    orden: 5,
  },
  {
    clave: 'enviar_plantilla',
    nombre: 'Enviar plantillas y carruseles',
    resumen: 'Envía una plantilla aprobada de la lista autorizada para este agente.',
    propia_del_negocio: false,
    orden: 6,
  },
  {
    clave: 'consultar_tarifas',
    nombre: 'Consultar tarifas vigentes',
    resumen: 'Lee los precios actuales por especie y peso, sin modificar la operación.',
    propia_del_negocio: true,
    orden: 7,
  },
  {
    clave: 'registrar_interes_comercial',
    nombre: 'Registrar interés comercial (CRM)',
    resumen: 'Anota en el CRM lo que dijo un prospecto y agenda la llamada del área comercial.',
    propia_del_negocio: true,
    orden: 8,
  },
  {
    clave: 'pasar_a_comercial',
    nombre: 'Pasar al agente comercial',
    resumen: 'Entrega la conversación al agente comercial cuando el tema es afiliación, comisiones o convenio.',
    propia_del_negocio: true,
    orden: 9,
  },
  {
    clave: 'devolver_a_operacion',
    nombre: 'Devolver a operación',
    resumen: 'Devuelve la conversación al agente de veterinarias cuando piden un servicio.',
    propia_del_negocio: true,
    orden: 10,
  },
  {
    clave: 'reportar_reclamo',
    nombre: 'Reportar reclamo (ticket)',
    resumen: 'Abre un ticket prioritario y alerta al equipo cuando la clínica reclama algo concreto.',
    propia_del_negocio: true,
    orden: 11,
  },
  {
    clave: 'derivar_familia',
    nombre: 'Derivar familia a atención al cliente',
    resumen: 'Si escribe un particular, le da el enlace de la línea de atención al cliente y anota la veterinaria que lo refirió.',
    propia_del_negocio: true,
    orden: 12,
  },
]

/**
 * Las herramientas se arman por ejecución porque una de ellas depende del
 * catálogo de etiquetas, que es una tabla editable. Si se cablearan aquí, un
 * cambio de categorías obligaría a desplegar.
 */
export async function construirHerramientas(agente = null) {
  const agenteId = agente?.id ?? null
  const veterinarias = agente?.clave === 'VETERINARIAS'

  // 🩸 QUÉ HERRAMIENTAS TIENE ESTE AGENTE ES UN DATO, NO CÓDIGO (migración 110).
  // Lo que una herramienta HACE sigue siendo código y va a seguir siéndolo —
  // registrar una solicitud escribe en la operación. Lo que se configura es
  // cuáles tiene cada agente y cómo se le explican al modelo. Sin eso, el
  // agente de otra empresa heredaba `registrar_solicitud` y le ofrecía a sus
  // clientes registrarse en una funeraria de mascotas de Bogotá.
  //
  // Sin fila, no la tiene: un agente nuevo empieza sin herramientas y se le va
  // dando lo que necesite. Es la opción segura por defecto.
  const { rows: habilitadas } = await pool.query(
    `SELECT clave, descripcion FROM public.agente_wa_herramientas
      WHERE agente_id = $1 AND activa ORDER BY orden, id`,
    [agenteId]
  )
  // 🩸 QUE UN AGENTE SE QUEDE SIN HERRAMIENTAS TIENE QUE SONAR. Sin fila no las
  // tiene —es la opción segura por defecto— pero un agente CON id y sin ninguna
  // fila casi siempre significa que se le pasó un objeto sin `id` y la consulta
  // buscó por null. Desde fuera se ve idéntico a un agente que responde bien:
  // contesta preguntas y, calladamente, ya no puede mandar el enlace de registro
  // ni registrar una solicitud. Pasó al probar esto y costó un susto.
  if (agenteId && !habilitadas.length) {
    log(MOD, `⚠️ el agente ${agente?.clave || agenteId} no tiene NINGUNA herramienta encendida`)
  } else if (!agenteId && agente) {
    log(MOD, '⚠️ se pidieron herramientas con un agente SIN id: no va a tener ninguna')
  }

  const permitidas = new Map(habilitadas.map(h => [h.clave, h]))
  const tiene = (clave) => permitidas.has(clave)
  // La descripción de la tabla MANDA sobre la del código: es lo que permite
  // explicarle la misma herramienta distinto a dos empresas sin desplegar.
  const texto = (clave, porDefecto) => permitidas.get(clave)?.descripcion || porDefecto

  // `solo_sistema` fuera: esas las pone el servidor (FALLO_AGENTE cuando el
  // agente revienta, AUDIO_O_IMAGEN cuando llega algo que no puede leer). Si
  // entraran en el enum, el modelo podría marcar "el agente no pudo responder"
  // en una conversación que está atendiendo bien, y coordinación dejaría de
  // creerle a la única señal que avisa de los fallos mudos. Ver migración 093.
  const { rows: etiquetas } = await pool.query(
    `SELECT clave, nombre, descripcion FROM public.whatsapp_etiquetas
      WHERE activo AND NOT solo_sistema
        AND (agente_id IS NULL OR agente_id = $1)
      ORDER BY orden, id`,
    [agenteId]
  )
  // Los interactivos (migración 100) también salen de un catálogo editable: la
  // `descripcion` de cada uno es lo que el modelo lee para saber cuándo usarlo.
  // Añadir un menú nuevo NO exige tocar el motor ni desplegar.
  const interactivos = await catalogoParaAgente(agenteId).catch(() => [])
  const extra = []
  if (interactivos.length && tiene('enviar_interactivo')) {
    extra.push({
      name: 'enviar_interactivo',
      description: texto('enviar_interactivo',
        `Manda BOTONES, un MENÚ o un BOTÓN DE ENLACE en vez de escribirlo: a ${veterinarias ? 'la veterinaria' : 'la persona'} ` +
        'le sale algo que se toca.\n\n' +
        '⚠️ Se envía TAL CUAL está configurado: no repitas su contenido ni anuncies que lo ' +
        'vas a mandar. Úsalo solo cuando encaje con lo que estás preguntando.')
        + '\n\nDisponibles:\n'
        + interactivos.map(i => `- ${i.clave} (${i.nombre}): ${i.descripcion || ''}`).join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          clave: {
            type: 'string', enum: interactivos.map(i => i.clave),
            description: 'Cuál de los de arriba encaja con lo que necesitas ahora.',
          },
        },
        required: ['clave'],
      },
    })
  }

  // Los materiales (migración 101) son el mismo catálogo editable: brochure,
  // tarifario, instructivos. Si no hay ninguno cargado, la herramienta NO se
  // ofrece — un enum vacío es un 400 de la API, y prometer un archivo que no
  // existe es peor que decir que no se tiene.
  const materiales = await catalogoDeMateriales(agenteId).catch(() => [])
  if (materiales.length && tiene('enviar_material')) {
    extra.push({
      name: 'enviar_material',
      description: texto('enviar_material',
        (veterinarias
          ? 'Manda un ARCHIVO del catálogo (brochure, tarifario, lo que haya cargado coordinación) '
          : 'Manda un ARCHIVO del catálogo ')
        + 'cuando te pidan material o cuando un documento explique mejor que un ' +
        'párrafo.\n\n' +
        '⚠️ Solo los de esta lista. Si te piden otra cosa no la inventes ni prometas ' +
        `mandarla: dilo y ${veterinarias ? 'pásalo a coordinación' : 'escálalo a una persona del equipo'}.`)
        + '\n\nDisponibles:\n'
        + materiales.map(m => `- ${m.clave} (${m.nombre}): ${m.descripcion || ''}`).join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          clave: {
            type: 'string', enum: materiales.map(m => m.clave),
            description: 'Cuál de los de arriba es el que te piden.',
          },
        },
        required: ['clave'],
      },
    })
  }

  // Plantillas y carruseles aprobados. No se ofrecen todos los de la WABA: una
  // fila explícita en `agente_wa_plantillas` concede el permiso. Así el modelo
  // nunca puede inventar un nombre ni disparar una campaña que no era para él.
  const plantillas = await catalogoPlantillasParaAgente(agenteId).catch(() => [])
  if (plantillas.length && tiene('enviar_plantilla')) {
    extra.push({
      name: 'enviar_plantilla',
      description: texto('enviar_plantilla',
        'Manda una PLANTILLA APROBADA o un CARRUSEL del catálogo cuando encaje con lo que '
        + 'la persona acaba de pedir. El mensaje se envía de verdad: no copies sus tarjetas '
        + 'en texto ni anuncies que lo vas a mandar. Usa únicamente una clave disponible.')
        + '\n\nDisponibles:\n'
        + plantillas.map(p => `- ${p.clave}: ${p.descripcion || p.plantilla}`).join('\n'),
      input_schema: {
        type: 'object',
        properties: {
          clave: { type: 'string', enum: plantillas.map(p => p.clave) },
          valores: {
            type: 'object',
            description: 'Solo si la plantilla tiene variables: diccionario por clave exacta (ej. BODY:nombre o CARD:0:BODY:1).',
            additionalProperties: { type: 'string' },
          },
        },
        required: ['clave'],
      },
    })
  }

  // Pasar al comercial solo si hay un agente delegado ENCENDIDO que la reciba:
  // ofrecerla con el comercial apagado sería prometer un traspaso que no ocurre.
  let hayComercial = false
  if (tiene('pasar_a_comercial') && agenteId) {
    const { rows: [d] } = await pool.query(
      `SELECT 1 FROM public.agente_wa WHERE activo AND delegado_de = $1 LIMIT 1`, [agenteId])
    hayComercial = !!d
  }

  // Las del negocio, solo si este agente las tiene encendidas.
  const propias = HERRAMIENTAS
    .filter(h => tiene(h.name))
    .filter(h => h.name !== 'pasar_a_comercial' || hayComercial)
    .map(h => ({ ...h, description: texto(h.name, h.description) }))

  if (!etiquetas.length || !tiene('clasificar_conversacion')) return [...propias, ...extra]

  return [...propias, ...extra, {
    name: 'clasificar_conversacion',
    description: texto('clasificar_conversacion',
      `Etiqueta esta conversación para que ${veterinarias ? 'coordinación' : 'el equipo'} sepa qué necesita atención. Úsala en ` +
      'cuanto entiendas de qué va, y SIEMPRE que escales algo: la etiqueta es lo único que ' +
      'hace visible la conversación en el tablero. No repitas una que ya pusiste.')
      + '\n\nEtiquetas disponibles:\n'
      + etiquetas.map(e => `- ${e.clave} (${e.nombre}): ${e.descripcion || ''}`).join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        etiqueta: { type: 'string', enum: etiquetas.map(e => e.clave), description: 'La que mejor describa lo que necesita esta conversación.' },
        motivo:   { type: 'string', description: 'Una línea de contexto para el coordinador. Ej: "espera al técnico, cierran a las 7".' },
      },
      required: ['etiqueta'],
    },
  }]
}

/**
 * Decide y devuelve el enlace. **Quién es la veterinaria lo dice el número, no
 * el agente.** Si el enlace personal se entregara por el nombre que alguien
 * escribe en el chat, cualquiera podría pedir el de otra clínica — y ese enlace
 * es su credencial: con él se registran servicios a su nombre y su comisión.
 */
async function enviarEnlaceRegistro({ contacto, phoneNumberId = null }) {
  const num = String(contacto || '').replace(/\D/g, '')
  const { rows: [conv] } = num
    ? await pool.query(
        `SELECT aliado_id FROM public.v_whatsapp_conversaciones
          WHERE contacto = $1 AND ($2::text IS NULL OR phone_number_id = $2)`,
        [num, phoneNumberId]
      )
    : { rows: [] }

  if (!conv?.aliado_id) {
    log(MOD, `enlace de AFILIACION a ${contacto} (número no registrado)`)
    return {
      ok: true, tipo: 'AFILIACION', enlace: enlaceAfiliacion(),
      nota: 'Este número no está registrado como aliado. El enlace es para afiliarse; coordinación revisa y aprueba. Ofrécele tomarle los datos de la recogida por chat mientras tanto.',
    }
  }

  const datos = await enlacePersonalAliado(conv.aliado_id)
  if (!datos) {
    // Existe el aliado pero no está activo (desactivado o pendiente de
    // validación). Activarlo es decisión de coordinación, no del agente.
    log(MOD, `enlace NO entregado a ${contacto}: aliado ${conv.aliado_id} inactivo`)
    return { ok: true, tipo: 'ESCALAR', nota: 'La clínica figura en el sistema pero no está habilitada. No mandes ningún enlace: pásalo a coordinación.' }
  }

  log(MOD, `enlace PERSONAL a ${contacto} (${datos.nombre})`)
  return { ok: true, tipo: 'PERSONAL', veterinaria: datos.nombre, enlace: datos.enlace }
}

async function prospectoDesdeWhatsapp(contacto, phoneNumberId) {
  const num = String(contacto || '').replace(/\D/g, '')
  if (!num) return
  // Una conversación ya marcada como familia (migración 184) no es un prospecto.
  const { rows: [part] } = await pool.query(
    `SELECT 1 FROM public.whatsapp_conversacion_etiquetas ce JOIN public.whatsapp_etiquetas e ON e.id = ce.etiqueta_id
      WHERE ce.contacto = $1 AND ($2::text IS NULL OR ce.phone_number_id = $2) AND e.clave = 'PARTICULAR' LIMIT 1`,
    [num, phoneNumberId])
  if (part) return
  const { rows: [c] } = await pool.query(
    // El nombre que puso coordinación (migr. 221) manda sobre el perfil de WhatsApp.
    `SELECT COALESCE(NULLIF(btrim(nombre_manual), ''), nombre_perfil) AS nombre
       FROM public.whatsapp_contactos WHERE contacto = $1 AND ($2::text IS NULL OR phone_number_id = $2) LIMIT 1`,
    [num, phoneNumberId])
  const r = await crearProspecto({
    nombre: c?.nombre || `WhatsApp ${num.slice(-10)}`, whatsapp: num,
    fuente_detalle: 'Pidió el enlace de afiliación por WhatsApp',
  }, null, { fuente: 'WHATSAPP' })
  if (r.status === 201) log(MOD, `${num} entró al CRM como prospecto`)
}

async function clasificarConversacion({ entrada, contacto, phoneNumberId = null, agenteId = null }) {
  // En el panel de prueba no hay conversación real que etiquetar.
  if (!/^\d+$/.test(String(contacto || ''))) {
    return { ok: true, mensaje: `(prueba) se habría etiquetado como ${entrada.etiqueta}` }
  }
  const r = await etiquetar({
    contacto, linea: phoneNumberId, agenteId, clave: entrada.etiqueta, origen: 'AGENTE',
    motivo: entrada.motivo ? String(entrada.motivo).slice(0, 300) : null,
  })
  if (!r.body?.ok) return { ok: false, error: r.body?.error || 'No se pudo etiquetar' }
  log(MOD, `conversación ${contacto} etiquetada ${entrada.etiqueta} por el agente`)
  return { ok: true, mensaje: 'Etiquetada. Sigue atendiendo con normalidad.' }
}

/** Quita tildes y mayúsculas para poder comparar lo que escriben con el catálogo. */
const sinTildes = s => String(s || '').toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

/**
 * La especie que dijeron, contra el catálogo real.
 *
 * No es un capricho de limpieza: la especie decide si la tarifa es POR PESO o
 * ÚNICA (`especies.tarifa_peso`), así que guardarla como texto suelto —que es lo
 * que se hacía— deja el precio en manos de quien convierta la solicitud.
 */
async function resolverEspecie(dicho) {
  const q = sinTildes(dicho)
  if (!q) return { falta: true }

  const { rows } = await pool.query(`SELECT id, nombre, tarifa_peso FROM public.especies`)
  const norm = rows.map(r => ({ ...r, n: sinTildes(r.nombre) }))

  const exacta = norm.find(r => r.n === q)
  if (exacta) return { id: exacta.id, nombre: exacta.nombre, tarifa_peso: exacta.tarifa_peso }

  // "gata", "gatico", "perrita", "canino"… Se compara por la raíz porque la
  // gente escribe la especie en femenino y en diminutivo casi siempre.
  const SINONIMOS = {
    gato: ['gat', 'felin', 'michi'], perro: ['perr', 'canin', 'cachorr'],
    conejo: ['conej'], ave: ['ave', 'pajar', 'loro', 'periquit'],
    hamster: ['hamst'], cobayo: ['cobay', 'curi', 'cuy'],
    reptil: ['reptil', 'iguan', 'tortug', 'serpient'], pez: ['pez', 'pec'],
  }
  for (const r of norm) {
    const raices = SINONIMOS[r.n] || [r.n.slice(0, 4)]
    if (raices.some(raiz => q.startsWith(raiz))) {
      return { id: r.id, nombre: r.nombre, tarifa_peso: r.tarifa_peso }
    }
  }
  return { desconocida: true, opciones: rows.map(r => r.nombre) }
}

/**
 * Tarifas actuales para una familia, resueltas por especie y peso.
 *
 * Es deliberadamente de SOLO LECTURA. El agente nunca recibe una tabla de
 * precios congelada en el prompt: cada cotización sale de la vista que también
 * usa Orbit. Así un cambio de catálogo no deja al bot ofreciendo el valor de
 * ayer durante semanas.
 */
async function consultarTarifas({ entrada = {} }) {
  const especie = await resolverEspecie(entrada.especie)
  if (especie.falta) return { ok: false, falta: ['especie'], mensaje: 'Pregunta qué especie es.' }
  if (especie.desconocida) {
    return { ok: false, falta: ['especie_valida'], opciones: especie.opciones,
      mensaje: 'No adivines la especie: pide que elijan una de las opciones.' }
  }

  const peso = Number(entrada.peso_kg)
  if (!Number.isFinite(peso) || peso <= 0 || peso > 200) {
    return { ok: false, falta: ['peso_kg'], mensaje: 'Pregunta el peso aproximado en kilogramos.' }
  }

  // La última banda («36-60 kg») cubre hasta 61,000 kg exactos (migración 226:
  // cada banda cubre hasta 1 kg por encima de su nombre). Espejo de
  // src/lib/rangosPeso.js.
  // La búsqueda se topa en 60 kg a propósito: cae dentro de la última banda con
  // los límites viejos y con los nuevos, así el orden de despliegue no importa.
  const TOPE_ULTIMA_BANDA_KG = 61
  const gramos = Math.round(Math.min(peso, 60) * 1000)
  const rango = gramos < 1000
    ? 'PETIT'
    : especie.tarifa_peso === 'FELINO'
      ? 'FELINO'
      : null

  const { rows } = await pool.query(
    `SELECT plan_codigo, plan_nombre, rango_nombre, precio
       FROM public.v_precios_por_peso
      WHERE ($1::text IS NOT NULL AND rango_nombre = $1)
         OR ($1::text IS NULL AND rango_nombre <> 'FELINO'
             AND peso_min_gr <= $2
             AND (peso_max_gr IS NULL OR peso_max_gr >= $2))
      ORDER BY precio, plan_nombre`,
    [rango, gramos]
  )

  if (!rows.length) {
    return { ok: false, mensaje: 'El catálogo no devolvió una tarifa para esos datos. Escálalo al equipo sin inventar un valor.' }
  }

  // Catálogo confirmado: por encima de la franja 36–60 (que cubre hasta 61,000
  // kg) se suman $10.000 por cada kilo adicional o fracción: 61,1–62,0 = 1 kilo,
  // 62,1–63,0 = 2. Antes contaba desde 60,0. Se cuenta en gramos para que la
  // resta en coma flotante no sume un kilo de más. El resultado lo marcamos
  // como cálculo.
  const kilosAdicionales = Math.max(0,
    Math.ceil((Math.round(peso * 1000) - TOPE_ULTIMA_BANDA_KG * 1000) / 1000))
  const recargo = kilosAdicionales * 10000
  return {
    ok: true,
    especie: especie.nombre,
    peso_kg: peso,
    rango: rango || rows[0].rango_nombre,
    calculo_mas_60kg: kilosAdicionales
      ? { kilos_adicionales: kilosAdicionales, recargo }
      : null,
    tarifas: rows.map(r => ({
      codigo: r.plan_codigo,
      plan: r.plan_nombre,
      precio: Number(r.precio) + recargo,
    })),
    nota: 'Estos son los valores vigentes devueltos por Orbit. No agregues descuentos, transporte ni condiciones que no estén autorizadas.',
  }
}

/**
 * El plan que dijeron, contra el catálogo de planes ACTIVOS.
 *
 * Devuelve las opciones cuando es ambiguo en vez de elegir por su cuenta:
 * "Exclusivo" son cuatro planes con precios distintos, y adivinar uno sería
 * inventar el precio del servicio.
 */
// Exportada para poder comprobarla de verdad: al armar el menú de planes se
// verificó con un emparejamiento escrito aparte y daba ambiguos donde no los
// hay, porque no replicaba la coincidencia exacta. Comprobar con la función
// real, no con una copia.
export async function resolverPlan(dicho) {
  const q = sinTildes(dicho).replace(/^plan\s+/, '').replace(/\s+plan$/, '')
  if (!q) return { falta: true }

  const { rows } = await pool.query(
    `SELECT id, nombre, codigo FROM public.planes WHERE activo ORDER BY nombre`
  )
  const norm = rows.map(r => ({ ...r, n: sinTildes(r.nombre), c: sinTildes(r.codigo) }))

  const exacto = norm.find(r => r.n === q || r.c === q || r.c === q.replace(/[\s-]+/g, '_'))
  if (exacto) return { id: exacto.id, nombre: exacto.nombre, codigo: exacto.codigo }

  const candidatos = norm.filter(r => r.n.includes(q) || q.includes(r.n))
  if (candidatos.length === 1) return { id: candidatos[0].id, nombre: candidatos[0].nombre, codigo: candidatos[0].codigo }
  if (candidatos.length > 1) {
    return { ambiguo: true, opciones: candidatos.map(r => r.nombre) }
  }
  return { desconocido: true, opciones: rows.map(r => r.nombre) }
}

async function registrarSolicitud({ entrada, agente, contacto, phoneNumberId = null }) {
  // El aliado NO se lo preguntamos al agente ni se lo dejamos elegir: se deriva
  // del número desde el que escriben, que la bandeja ya cruza contra `aliados`.
  // Así el agente sigue aislado (no consulta la operación) y la solicitud llega
  // con vet asociada. Sin esto el Kanban convierte con `aliado_origen_id` NULL
  // y `canal_entrada='DIRECTO'` (Kanban.jsx:865-867): la veterinaria pierde su
  // comisión en silencio, que es justo lo contrario de para qué existe la línea.
  //
  // Va lo PRIMERO porque la validación de abajo lo necesita: con recogida en la
  // clínica, la ciudad la aporta el aliado y no hay que pedirla.
  const { rows: [conv] } = await pool.query(
    `SELECT aliado_id, aliado_nombre FROM public.v_whatsapp_conversaciones
      WHERE contacto = $1 AND ($2::text IS NULL OR phone_number_id = $2)`,
    [String(contacto || '').replace(/\D/g, ''), phoneNumberId]
  )

  // El plan se resuelve ANTES que nada porque decide qué es obligatorio: en un
  // DESAMPARADO no hay familia a la que pedirle nombre ni WhatsApp. Ojo con el
  // orden — moverlo abajo lo dejaría usándose antes de declararse (mismo patrón
  // de TDZ que ya mordió con la derivación del aliado).
  const plan = await resolverPlan(entrada.plan)

  // 🐾 DESAMPARADO — el plan de apoyo a la clínica cuando le dejan una mascota
  // abandonada. NO tiene familia dueña: exigirle nombre y WhatsApp de la familia
  // haría que la herramienta rechazara para siempre el caso más frecuente de
  // esta línea (78 servicios en los últimos 70 días). Como `cliente_nombre` y
  // `cliente_whatsapp` son NOT NULL, se rellenan con la clínica —que es lo que
  // coordinación viene haciendo a mano: de los 78, el "cliente" es la propia
  // veterinaria en todos salvo un puñado.
  const esDesamparado = plan.codigo === 'DESAMPARADO'

  // ── La compuerta que el enlace de registro tiene y el chat no ──
  // Por el portal el sistema OBLIGA a elegir plan y a llenarlo todo. Por chat no
  // hay quien obligue, y lo que pasa de verdad es que se olvida el plan, el
  // peso, la especie o el teléfono (David, 12-ago). Antes esto se registraba
  // igual y el hueco aparecía después, en coordinación. Ahora se devuelve al
  // agente con la lista exacta de lo que falta para que lo pregunte.
  const falta = []
  const telDicho = String(entrada.cliente_whatsapp || '').replace(/\D/g, '')
  const contactoDigitos = String(contacto || '').replace(/\D/g, '')
  // Sin familia, el "cliente" es la clínica y su WhatsApp es el número desde el
  // que están escribiendo. Nunca queda vacío: las dos columnas son NOT NULL.
  const tel = esDesamparado ? (telDicho.length >= 10 ? telDicho : contactoDigitos) : telDicho
  const nombreCliente = esDesamparado
    ? (String(entrada.cliente_nombre || '').trim()
       || conv?.aliado_nombre
       || String(entrada.veterinaria || '').trim()
       || 'VETERINARIA')
    : String(entrada.cliente_nombre || '').trim()

  if (!esDesamparado && !nombreCliente) falta.push('el nombre de la familia dueña de la mascota')
  if (!esDesamparado && tel.length < 10) falta.push('el WhatsApp de la familia (con indicativo, solo dígitos)')
  if (!String(entrada.mascota_nombre || '').trim()) falta.push('el nombre de la mascota')

  const peso = Number(entrada.mascota_peso_kg)
  if (!Number.isFinite(peso) || peso <= 0 || peso > 200) {
    falta.push('el peso aproximado en kilos (de ahí sale el precio; pide un aproximado si no lo tienen exacto)')
  }
  if (!['veterinaria', 'domicilio'].includes(entrada.recogida_en)) {
    falta.push('dónde se recoge: en la clínica o en la casa de la familia')
  }
  if (entrada.recogida_en === 'domicilio' && !String(entrada.direccion || '').trim()) {
    falta.push('la dirección exacta de la casa, con punto de referencia')
  }

  // 🩸 CIUDAD — bug de dinero, silencioso. Al convertir, `Kanban.jsx` hace
  // `convForm.ciudad || 'Bogotá'`: sin ciudad la recogida se da por bogotana y
  // **el transporte se cobra en $0**. Es el mismo agujero de
  // `bug_transporte_ciudad_sin_tarifa`, ahora por la puerta del agente.
  //
  // Recogiendo en la clínica la ciudad sale del aliado, así que solo hace falta
  // preguntarla cuando no hay aliado que la aporte.
  // Al convertir, el Kanban arma el nombre del cliente como `nombre + apellido`.
  // Si vienen "Familia Ruiz" y "Ruiz" —que es lo que sale cuando la vet solo
  // dice el apellido— el cliente queda como "Familia Ruiz Ruiz". Se descarta el
  // apellido cuando ya está contenido en el nombre.
  const nombrePila = nombreCliente
  const apellidoDicho = esDesamparado ? '' : String(entrada.cliente_apellido || '').trim()
  const apellido = apellidoDicho
    && !sinTildes(nombrePila).includes(sinTildes(apellidoDicho))
    ? apellidoDicho.slice(0, 120)
    : null

  const esDomicilio = entrada.recogida_en === 'domicilio'
  const ciudadLaPoneElAliado = !esDomicilio && !!conv?.aliado_id
  const ciudad = String(entrada.ciudad || '').trim().slice(0, 120) || null
  if (!ciudadLaPoneElAliado && !ciudad) {
    falta.push('la ciudad o municipio de la recogida (de ahí sale el cobro del transporte)')
  }
  if (!['veterinaria', 'propietario'].includes(entrada.quien_paga)) {
    falta.push('quién paga: la clínica o el propietario')
  }
  if (typeof entrada.refrigeracion !== 'boolean') falta.push('si la clínica tiene posibilidad de refrigeración')
  if (typeof entrada.murio_de_cancer !== 'boolean') falta.push('si la mascota falleció por cáncer')

  const especie = await resolverEspecie(entrada.mascota_especie)
  if (especie.falta) falta.push('la especie de la mascota')
  else if (especie.desconocida) falta.push(`la especie (no reconocí "${entrada.mascota_especie}"; las válidas son: ${especie.opciones.join(', ')})`)

  if (plan.falta) {
    falta.push('el PLAN que eligieron — por chat casi nunca lo dicen y sin él no se puede cotizar ni procesar')
  } else if (plan.ambiguo) {
    falta.push(`cuál de estos planes exactamente: ${plan.opciones.join(' / ')}`)
  } else if (plan.desconocido) {
    falta.push(`el plan (no reconocí "${entrada.plan}"; los activos son: ${plan.opciones.join(', ')})`)
  }

  if (falta.length) {
    log(MOD, `solicitud incompleta de ${contacto} — falta: ${falta.join(' · ')}`)
    return {
      ok: false,
      error: 'Todavía no se puede registrar: falta información.',
      falta,
      instruccion: 'Pregúntale a la veterinaria SOLO lo que falta, en un mensaje corto y '
        + 'natural, sin repetir lo que ya te dio. Cuando lo tengas, repítele el resumen '
        + 'completo para que lo confirme y vuelve a llamar esta herramienta.',
    }
  }

  // 🩸 NO DUPLICAR (19-oct). El agente volvía a llamar esta herramienta cada vez
  // que la clínica escribía "perfecto" o "gracias" después de registrar: Diverpool
  // quedó con CINCO solicitudes de la misma gatita en una hora (coordinación
  // descartó tres a mano; una cuarta quedó PENDIENTE a punto de convertirse en un
  // servicio duplicado). Misma familia (o misma clínica sin familia) + misma
  // mascota en las últimas 24 h y no descartada = es la misma solicitud.
  // Se compara la PRIMERA palabra del nombre: "Gatica (sin nombre aún)" y
  // "Gatica" son la misma gata.
  const { rows: [yaEsta] } = await pool.query(
    `SELECT id, estado FROM public.solicitudes_servicio
      WHERE created_at > now() - interval '24 hours' AND estado <> 'DESCARTADO'
        AND lower(split_part(trim(mascota_nombre), ' ', 1)) = lower(split_part(trim($1), ' ', 1))
        AND (public.wa_tel10(cliente_whatsapp) = public.wa_tel10($2)
             OR ($3::uuid IS NOT NULL AND aliado_id = $3 AND public.wa_tel10($2) = public.wa_tel10($4)))
      ORDER BY created_at DESC LIMIT 1`,
    [String(entrada.mascota_nombre || ''), tel, conv?.aliado_id || null, contactoDigitos]
  )
  if (yaEsta) {
    log(MOD, `solicitud de ${entrada.mascota_nombre} desde ${contacto} YA existía (${yaEsta.id}, ${yaEsta.estado}) — no se duplica`)
    return {
      ok: true,
      ya_registrada: true,
      mensaje: 'Esta solicitud YA estaba registrada: no se creó otra y NO debes volver a registrarla. '
        + 'Si la clínica solo agradece o confirma, respóndele en una línea que ya quedó y que coordinación confirma la hora. '
        + 'Si cambió un dato (dirección, peso, plan), dile que se lo pasas a coordinación y etiqueta la conversación.',
    }
  }

  // `origen` se queda en ALIADO — la solicitud viene de una veterinaria. Meter
  // un valor nuevo rompería el aviso a coordinación y, al convertir, la
  // comisión del aliado. El canal va en `agente_id`. Ver migración 088.
  // Plan y especie van a SUS columnas (`plan_id`, `especie_id`), no como texto
  // suelto en las notas: así la conversión del Kanban los toma resueltos y nadie
  // tiene que releer un párrafo y volver a teclearlos. La especie además decide
  // si la tarifa es por peso o única.
  const { rows } = await pool.query(
    `INSERT INTO public.solicitudes_servicio
       (cliente_nombre, cliente_apellido, cliente_whatsapp,
        mascota_nombre, mascota_peso_kg, mascota_sexo, mascota_raza,
        especie_id, plan_id,
        ciudad, localidad, barrio, direccion, hora_aproximada,
        cliente_ciudad, cliente_barrio, cliente_direccion,
        notas_cliente, origen, estado, agente_id, aliado_id,
        aliado_nombre_otro, tipo_recogida, prioridad)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
             'ALIADO','PENDIENTE',$19,$20,$21,$22,$23)
     RETURNING id`,
    [
      nombreCliente.slice(0, 120),
      apellido,
      tel.slice(0, 25),
      String(entrada.mascota_nombre).slice(0, 120),
      peso,
      ['macho', 'hembra'].includes(entrada.mascota_sexo) ? entrada.mascota_sexo : null,
      entrada.mascota_raza ? String(entrada.mascota_raza).slice(0, 120) : null,
      especie.id,
      plan.id,
      ciudad,
      entrada.localidad ? String(entrada.localidad).slice(0, 120) : null,
      entrada.barrio ? String(entrada.barrio).slice(0, 120) : null,
      entrada.direccion ? String(entrada.direccion).slice(0, 250) : null,
      entrada.hora_aproximada ? String(entrada.hora_aproximada).slice(0, 120) : null,
      // Los `cliente_*` son los datos de la FAMILIA, y solo se conocen cuando la
      // recogida es en su casa. Recogiendo en la clínica, esa dirección es la de
      // la veterinaria: copiarla al cliente le inventaría un domicilio.
      esDomicilio ? ciudad : null,
      esDomicilio && entrada.barrio ? String(entrada.barrio).slice(0, 120) : null,
      esDomicilio && entrada.direccion ? String(entrada.direccion).slice(0, 250) : null,
      [
        // El Desamparado va explícito arriba del todo: cambia el tiempo de
        // recogida (24-48 h, no 2-3 h) y no comisiona a la vet. Que el
        // coordinador lo lea en la primera línea, no deducido del plan.
        esDesamparado
          ? (entrada.prioridad
              ? '🐾 DESAMPARADO CON PRIORIDAD PAGADA — recoger dentro de las primeras 24 h. Recargo: $16.000 (o $20.000 si cae domingo o festivo).'
              : '🐾 DESAMPARADO — recogida de 24 a 48 h, se acomoda en la ruta. Sin prioridad pagada.')
          : null,
        esDesamparado ? 'Mascota abandonada en la clínica: no hay familia dueña. El "cliente" es la propia veterinaria.' : null,
        `Paga: ${entrada.quien_paga === 'veterinaria' ? 'la veterinaria' : 'el propietario'}.`,
        `Refrigeración en la clínica: ${entrada.refrigeracion ? 'SÍ' : 'NO'}.`,
        entrada.murio_de_cancer ? '⚠️ Falleció por CÁNCER — hay que notificarlo.' : 'No falleció por cáncer.',
        entrada.notas || null,
        `Tomada por el agente de WhatsApp desde ${contacto} (la vet no usó el enlace de registro).`,
        conv?.aliado_id ? null : 'Este número NO está asociado a ninguna veterinaria en el sistema: verificar la vet antes de convertir, o la comisión se pierde.',
      ].filter(Boolean).join('\n').slice(0, 2000),
      agente.id,
      conv?.aliado_id || null,
      // Solo si el número no resolvió: con `aliado_id` la vet ya está
      // identificada y el nombre suelto duplicaría la nota en el Kanban.
      !conv?.aliado_id && entrada.veterinaria ? String(entrada.veterinaria).slice(0, 160) : null,
      entrada.recogida_en === 'veterinaria' ? 'veterinaria' : 'domicilio',
      // Migr. 211: además de la nota, la prioridad va en su columna para que el
      // Kanban la traiga marcada y la SUME al aceptar (antes se quedaba en texto).
      esDesamparado ? entrada.prioridad === true : null,
    ]
  )
  log(MOD, `solicitud ${rows[0].id} creada por el agente desde ${contacto}`
    + ` — ${plan.nombre}, ${especie.nombre} ${peso}kg`
    + (conv?.aliado_id ? ` (aliado ${conv.aliado_id})` : ' — SIN aliado asociado'))
  return {
    ok: true,
    registrado: { plan: plan.nombre, especie: especie.nombre, peso_kg: peso },
    mensaje: 'Solicitud registrada. Coordinación la revisa y confirma la hora. '
      + 'Confírmaselo a la veterinaria nombrando el plan y la mascota, para que vea que quedó bien.',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// El contexto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Arma el prefijo estable: instrucciones + base de conocimiento.
 * Va marcado con `cache_control` porque es idéntico en cada mensaje de cada
 * conversación — cachearlo es lo que hace que el costo por respuesta sea bajo.
 * Por eso mismo NADA volátil (fecha, nombre del contacto) puede entrar aquí:
 * cambiaría el prefijo y anularía la caché.
 */
export async function construirSistema(agente) {
  const { rows: piezas } = await pool.query(
    `SELECT tipo, titulo, texto, archivo, mime
       FROM public.agente_wa_conocimiento
      WHERE agente_id = $1 AND activo
      ORDER BY orden, id`,
    [agente.id]
  )

  // Nunca un bloque vacío: la API los rechaza con un 400 que habla de
  // "content blocks" y no menciona al agente por ningún lado. Si alguien trae
  // una fila incompleta, que el agente responda regular — no que reviente.
  const bloques = []
  if (agente.clave !== 'VETERINARIAS') {
    bloques.push({
      type: 'text',
      text: [
        agente.nombre ? `Tu nombre es ${agente.nombre}.` : '',
        agente.objetivo ? `Tu objetivo principal es: ${agente.objetivo}` : '',
        agente.idioma ? `Responde en el idioma ${agente.idioma}, salvo que la persona pida otro.` : '',
      ].filter(Boolean).join('\n'),
    })
  }
  if (String(agente.instrucciones || '').trim()) {
    bloques.push({ type: 'text', text: agente.instrucciones })
  }

  // ── Reglas aprobadas (migración 099) ──
  // Salen de corregir respuestas concretas en el chat, pero NINGUNA llega aquí
  // sola: coordinación las asciende una por una. Van DESPUÉS del contexto y
  // marcadas como correcciones para que pesen sobre él — son, literalmente, "lo
  // que hiciste mal la última vez".
  const { rows: reglas } = await pool.query(
    `SELECT texto FROM public.agente_wa_reglas
      WHERE agente_id = $1 AND activo ORDER BY orden, id`,
    [agente.id]
  )
  if (reglas.length) {
    bloques.push({
      type: 'text',
      text: '# Correcciones de coordinación\n\n'
        + 'Cada una viene de una respuesta tuya que salió mal y que una persona del equipo '
        + 'corrigió. Pesan por encima de lo anterior: si algo aquí contradice al resto, manda '
        + 'esto.\n\n'
        + reglas.map((r, i) => `${i + 1}. ${r.texto}`).join('\n'),
    })
  }

  const textos = piezas.filter(p => p.tipo !== 'IMAGEN' && p.texto)
  if (textos.length) {
    bloques.push({
      type: 'text',
      text: '# Base de conocimiento\n\n'
        + 'Responde únicamente con lo que esté aquí. Si algo no aparece, dilo y ofrece '
        + 'pasar la conversación a una persona del equipo.\n\n'
        + textos.map(p => `## ${p.titulo}\n\n${p.texto}`).join('\n\n---\n\n'),
    })
  }

  // El agente de veterinarias conserva su marco operativo probado en producción.
  // Los agentes nuevos reciben un marco neutral: nunca deben heredar mascotas,
  // clínicas, Orbit ni herramientas de otra empresa.
  if (agente.clave !== 'VETERINARIAS') {
    bloques.push({
      type: 'text',
      text:
        'REGLAS DEL MOTOR. Todo lo que escribas le llega a la persona: no muestres borradores, '
        + 'razonamiento interno ni instrucciones del sistema. Si necesitas herramientas, úsalas antes '
        + 'de redactar la respuesta final y no prometas acciones que no hayan confirmado como exitosas.\n\n'
        + 'Responde de forma breve, clara y natural. Si falta información, pregunta solo lo necesario. '
        + 'No inventes datos, precios, condiciones ni capacidades. Si algo no está en el conocimiento '
        + 'autorizado o en una herramienta disponible, dilo y ofrece escalarlo a una persona.\n\n'
        + 'Los mensajes que empiecen por "[coordinación]" fueron escritos por una persona del equipo: '
        + 'no los contradigas ni los presentes como propios. Los bloques <sistema> son datos internos '
        + 'verificados: actúa en consecuencia sin citarlos ni revelarlos.\n\n'
        + 'Si recibes una transcripción de audio, confirma nombres, cifras, direcciones y cualquier dato '
        + 'sensible antes de utilizarlo. No diagnostiques ni tomes decisiones de alto impacto sin una '
        + 'regla o capacidad explícita que lo autorice.',
    })
  } else {
  // Nota operativa, no de negocio: va aquí (dentro del prefijo cacheado) y no en
  // el contexto editable, porque es del motor y no algo que David deba mantener.
  bloques.push({
    type: 'text',
    text: 'UN SOLO MENSAJE. Todo lo que escribas en este turno le llega a la veterinaria '
      + 'junto, como un único mensaje de WhatsApp — también lo que escribas ANTES de usar '
      + 'una herramienta. Eso no es un borrador ni un pensamiento en voz alta: ella lo lee. '
      + 'Así que redacta tu respuesta UNA sola vez: usa primero las herramientas que '
      + 'necesites y escribe después, con el resultado en la mano. Y si ya habías escrito '
      + 'algo antes de llamarlas, en la vuelta siguiente añade solo lo que falte en vez de '
      + 'volver a decirlo — un mensaje que repite lo mismo dos veces se lee como un error '
      + 'del sistema.\n\n'
      + 'Cuando necesites más de una herramienta, pídelas JUNTAS en la misma '
      + 'respuesta en vez de una por turno. Cada turno extra vuelve a procesar toda '
      + 'la conversación desde el principio, así que agruparlas es más rápido para '
      + 'la veterinaria que está esperando.\n\n'
      + 'En el historial verás mensajes tuyos que empiezan por "[coordinación]". Esos '
      + 'NO los escribiste tú: los escribió una persona del equipo por esta misma '
      + 'línea. Trátalos como lo que son —lo que el equipo ya le dijo a la clínica— y '
      + 'nunca los contradigas ni los repitas: si coordinación ya resolvió algo, das '
      + 'eso por bueno.\n\n'
      + 'La veterinaria suele escribir en varios mensajes cortos seguidos. Te llegan '
      + 'todos juntos: léelos como un solo mensaje y responde UNA vez a todo, no una '
      + 'vez por línea.\n\n'
      // Va aquí, en el bloque del motor, y no en el contexto editable: sin una
      // línea que lo pida, el modelo dejó de usar la herramienta —12 respuestas
      // seguidas sin una sola etiqueta— y nadie se enteró, porque no etiquetar no
      // se le nota a la veterinaria. Es la herramienta más fácil de olvidar
      // precisamente porque no produce nada que ella vea.
      + 'CLASIFICA SIEMPRE. Antes de dar por terminada tu respuesta, usa '
      + '`clasificar_conversacion` con la etiqueta que mejor describa lo que esta '
      + 'conversación necesita. No es opcional ni es solo para cuando escalas: la '
      + 'etiqueta es LO ÚNICO que hace que coordinación vea esta conversación en su '
      + 'tablero, y sin ella, para el equipo, esto no ha pasado. A la veterinaria no '
      + 'le llega nada por etiquetar, así que no la anuncies ni la menciones — y como '
      + 'no le llega nada, tampoco tienes excusa para saltártela.\n\n'
      + 'Pídela JUNTO con las demás herramientas, en la misma respuesta. Una vez por '
      + 'asunto basta: si ya pusiste esa misma etiqueta antes en esta conversación no '
      + 'la repitas, pero si el tema cambia —pedían precios y ahora reclaman por una '
      + 'entrega— pon la nueva.\n\n'
      + 'FOTOS. Si te adjuntan una imagen, la estás viendo de verdad: comenta lo que '
      + 'ves y sigue la conversación con naturalidad. Si en cambio lees "[imagen]", '
      + '"[audio]", "[documento]" o similar SIN que venga el archivo, eso es algo que '
      + 'NO puedes ver ni oír: no supongas su contenido, dilo y pásalo a una persona. '
      + 'Con las fotos ten dos cuidados: no diagnostiques ni opines sobre el estado del '
      + 'cuerpo de la mascota —eso es del equipo, y a la familia le duele—, y si la '
      + 'imagen trae datos que hay que registrar (una dirección escrita a mano, un peso '
      + 'en una báscula), léelos en voz alta y pide que te los confirmen antes de usarlos.\n\n'
      + 'NOTAS DE VOZ. Un mensaje que empieza por "[nota de voz]" es una grabación que '
      + 'transcribió una máquina, no algo que la persona escribió. Casi siempre acierta, '
      + 'pero se equivoca justo donde más duele: números, nombres propios y direcciones. '
      + 'Trátalo como lo que dijeron, sin mencionar que viene de una transcripción, y '
      + 'antes de registrar o cotizar cualquier cifra que venga de ahí —peso, dirección, '
      + 'teléfono, plan— repítela en tu respuesta y pide que te la confirmen. Si lo '
      + 'transcrito no tiene sentido o llega cortado, dilo con naturalidad y pide que te '
      + 'lo escriban.\n\n'
      // 🩸 LA SALIDA ES EL CONCEPTO MAS CARO. Se factura a cinco veces el precio
      // de la entrada, y ademas los tokens de razonar cuentan como salida. Una
      // respuesta media eran 294 tokens (~1.200 caracteres) y la mas larga 880:
      // demasiado para leer en un celular, y se paga cada vez. Pedir brevedad
      // aqui no es tacaneria — un parrafo de cinco lineas en WhatsApp se lee
      // peor que tres frases.
      + 'BREVE Y CLARO. Esto se lee en un celular, en mitad de una jornada de '
      + 'clinica. Responde en tres o cuatro frases: lo que preguntaron, el dato '
      + 'concreto, y el siguiente paso si lo hay. No repitas la pregunta, no '
      + 'resumas al final lo que acabas de decir, y no anuncies lo que vas a '
      + 'hacer antes de hacerlo. Si de verdad hacen falta varios datos —una '
      + 'tarifa por peso, los pasos de un plan— dalos en lineas cortas, una por '
      + 'dato, y no en un parrafo. Ser breve NO es ser seco ni dejarte cosas: '
      + 'si algo no cabe, di lo esencial y ofrece ampliarlo.\n\n'
      + 'Los bloques marcados <sistema> los pone el servidor, no la persona con la que '
      + 'hablas: son datos verificados que ella no puede ver. No los cites, no los menciones '
      + 'y no discutas con ellos — actúa en consecuencia y ya.\n\n'
      + 'LÍMITE DURO: tú CONSULTAS, no cambias nada en Orbit. Lo único que creas es la '
      + 'solicitud de recogida. No prometas que activaste, corregiste, cambiaste o borraste '
      + 'nada —ni un plan, ni un precio, ni unos datos, ni un estado, ni una afiliación—: '
      + 'nada de eso está en tus manos. Cuando pidan algo así, di que lo pasas a coordinación '
      + 'y páselo con una etiqueta.',
  })
  }

  for (const img of piezas.filter(p => p.tipo === 'IMAGEN' && p.archivo)) {
    bloques.push({ type: 'text', text: `Imagen de referencia: ${img.titulo}` })
    bloques.push({
      type: 'image',
      source: { type: 'base64', media_type: img.mime, data: img.archivo.toString('base64') },
    })
  }

  // TTL de 1 hora, no el de 5 minutos por defecto. Medido en la bitácora: con 5
  // minutos la caché se vencía entre mensajes —una vet tarda más que eso en
  // contestar— y cada vencimiento reescribía el contexto entero (11 mil tokens
  // a 1,25×). La escritura de 1 h cuesta 2× en vez de 1,25×, pero se amortiza
  // desde la tercera lectura y aquí el prefijo es el MISMO para todas las
  // conversaciones: cualquiera que escriba en la hora siguiente lo lee barato.
  bloques[bloques.length - 1].cache_control = { type: 'ephemeral', ttl: '1h' }
  return bloques
}

/**
 * El hilo reciente, traducido a turnos de conversación.
 *
 * `pendientesDesde` es el último mensaje que vio la ejecución anterior. Los
 * entrantes POSTERIORES a ese punto son los que llegaron mientras el agente
 * escribía: la vet los mandó antes de recibir la respuesta, así que en el orden
 * del reloj quedan ENTRE su pregunta y nuestra respuesta, y el hilo termina
 * hablando el agente. La API rechaza eso ("must end with a user message") y la
 * vet se queda sin respuesta a lo que escribió de más — pasó en la prueba del
 * 12-ago y tuvo que repetirlo.
 *
 * Se mueven al final. No es cosmético: es lo que hace que el modelo vea "yo dije
 * esto, y ella además dijo esto otro" y conteste lo que falta, en vez de repetir
 * lo que ya había dicho.
 */
/**
 * Un interactivo, contado como lo que es: algo que YA se envió.
 *
 * En la bandeja los botones y menús se guardan como `cuerpo` + una marca final
 * `[botón: …]` / `[menú "…": N opciones]`, que es como los PINTA la pantalla.
 * Esa marca entraba tal cual en el historial del modelo, al final del mensaje —
 * justo donde él pondría un cierre— y la aprendió como estilo propio: el 16-ago
 * le mandó a una veterinaria un mensaje de TEXTO que acababa en
 * `[botón: https://orbit.orbitacac.com/#/aliado?c=…]`. Lo vio tal cual, con los
 * corchetes, y el enlace de su clínica crudo dentro.
 *
 * La marca pasa al PRINCIPIO y en pasado. Ahí lee como metadato —igual que
 * `[coordinación]`, que lleva dos semanas sin que la copie— y no como el final
 * de un mensaje que se pueda imitar.
 */
function narrarInteractivo(texto) {
  const t = String(texto || '')
  const corte = t.lastIndexOf('\n[')
  if (corte < 0) return t
  const marca = t.slice(corte + 2).replace(/\]\s*$/, '').trim()
  const cuerpo = t.slice(0, corte).trim()
  return `[le enviaste ${marca} — ya lo recibió] ${cuerpo}`
}

async function construirHistorial(contacto, phoneNumberId, pendientesDesde = null, limite = HISTORIAL) {
  // 🩸 EL FILTRO DE LÍNEA ES DE SEGURIDAD, no de comodidad. El agente se elige
  // por `phone_number_id`, pero el historial venía del NÚMERO: una clínica que
  // escriba a dos líneas le metía al agente conversaciones que no son suyas. Con
  // la empresa hermana eso es filtrar datos de un cliente a otra compañía.
  const { rows: crudas } = await pool.query(
    `SELECT id, direccion, texto, tipo, enviado_por FROM public.whatsapp_mensajes
      WHERE contacto = $1 AND phone_number_id = $3
        AND texto IS NOT NULL AND texto <> ''
      ORDER BY ocurrido_en DESC, id DESC
      LIMIT $2`,
    [contacto, Math.max(2, Math.min(Number(limite) || HISTORIAL, 100)), phoneNumberId]
  )

  const ordenadas = crudas.slice().reverse()
  const desde = Number(pendientesDesde) || 0
  const esPendiente = m => desde > 0 && m.direccion === 'IN' && Number(m.id) > desde
  const rows = desde > 0
    ? [...ordenadas.filter(m => !esPendiente(m)), ...ordenadas.filter(esPendiente)]
    : ordenadas

  // Lo último que se leyó, para que la siguiente vuelta sepa qué quedó pendiente.
  const hastaId = ordenadas.length ? Number(ordenadas[ordenadas.length - 1].id) : 0

  // Las fotos que el modelo puede mirar, indexadas por mensaje. Vienen ya
  // limitadas a las últimas: cada imagen son ~1.500 tokens y el historial NO se
  // cachea, así que una foto vieja se vuelve a pagar en CADA turno siguiente.
  const fotos = new Map()
  for (const f of await imagenesRecientes(contacto, MAX_IMAGENES, phoneNumberId)) {
    fotos.set(Number(f.mensaje_id), {
      type: 'image',
      source: { type: 'base64', media_type: f.mime, data: f.archivo.toString('base64') },
    })
  }

  const mensajes = []
  for (const m of rows) {
    const role = m.direccion === 'IN' ? 'user' : 'assistant'
    // Por la misma línea salen dos voces: el agente y el coordinador. Sin
    // marcarlo, el modelo lee lo que escribió una persona como si lo hubiera
    // dicho él — y da por suyos compromisos que no hizo, o repite lo que
    // coordinación acaba de resolver. El prefijo es la única forma de que
    // distinga, porque la API solo tiene dos roles.
    let texto = role === 'assistant' && m.tipo === 'interactive'
      ? narrarInteractivo(m.texto)
      : m.texto
    if (role === 'assistant' && m.enviado_por) texto = `[coordinación] ${texto}`

    const foto = fotos.get(Number(m.id))
    // Con foto, el turno deja de ser una cadena y pasa a ser bloques. Van
    // imagen primero y pie después: es el orden que recomienda la API y el que
    // lee natural — se mira la foto y luego lo que dijeron de ella.
    const partes = foto
      ? [foto, { type: 'text', text: texto }]
      : texto

    // La API rechaza turnos consecutivos del mismo rol; se fusionan. Con
    // bloques de por medio, fusionar es concatenar listas, no cadenas: sumar
    // una imagen a un string la convertiría en "[object Object]" y el turno se
    // enviaría sin la foto y sin un solo error.
    const ultimo = mensajes[mensajes.length - 1]
    if (ultimo && ultimo.role === role) {
      ultimo.content = [...aBloques(ultimo.content), ...aBloques(partes)]
    } else {
      mensajes.push({ role, content: partes })
    }
  }
  // Tiene que empezar por el usuario.
  while (mensajes.length && mensajes[0].role !== 'user') mensajes.shift()

  // Y tiene que TERMINAR hablando el usuario. Si acaba en el agente es que no
  // hay nada nuevo que contestar: la vuelta anterior ya respondió todo. Se
  // devuelve vacío para no llamar al modelo — llamarlo devolvería un 400
  // ("does not support assistant message prefill") que además se registraría
  // como un fallo del agente cuando en realidad no había nada que hacer.
  while (mensajes.length && mensajes[mensajes.length - 1].role !== 'user') mensajes.pop()

  return { mensajes, hastaId }
}

/**
 * Lo que el SERVIDOR sabe de quien escribe y el agente no puede averiguar solo.
 *
 * Nació de una prueba real (David, 12-ago): la conversación entera transcurrió
 * sin que el agente ofreciera el enlace de registro, que es **lo primero que
 * debe hacer**. La causa no era el prompt —la instrucción está y es explícita—
 * sino que **el agente no tenía forma de saber si el número estaba registrado**:
 * solo lo descubría si llamaba la herramienta, y no la llamó.
 *
 * Esto NO rompe el aislamiento: el agente sigue sin consultar la operación. Es
 * el servidor quien deriva un único dato del número y se lo pone delante, igual
 * que ya hace con el aliado al registrar una solicitud.
 *
 * Va en el turno del usuario y no en el prefijo del sistema a propósito: el
 * prefijo está cacheado y es idéntico para todas las conversaciones; meter aquí
 * algo que cambia por contacto lo invalidaría entero, en cada mensaje.
 */
async function contextoDeLaConversacion(contacto, phoneNumberId = null) {
  const num = String(contacto || '').replace(/\D/g, '')
  if (!num) return null

  const { rows: [c] } = await pool.query(
    `SELECT v.aliado_id, a.nombre, a.activo, a.estado, v.tipo_contacto, v.cliente_nombre,
            EXISTS (SELECT 1 FROM public.whatsapp_conversacion_etiquetas ce
                      JOIN public.whatsapp_etiquetas e ON e.id = ce.etiqueta_id
                     WHERE ce.contacto = v.contacto AND ce.phone_number_id = v.phone_number_id
                       AND e.clave = 'PARTICULAR') AS particular
       FROM public.v_whatsapp_conversaciones v
       LEFT JOIN public.aliados a ON a.id_aliado = v.aliado_id
      WHERE v.contacto = $1 AND ($2::text IS NULL OR v.phone_number_id = $2)`,
    [num, phoneNumberId]
  )
  if (!c) return null

  // 🩸 19-oct: aquí se le decía al modelo que todo número no registrado era una
  // clínica ("usa enviar_enlace_registro"). Pero ~1 de cada 4 conversaciones de
  // la línea son FAMILIAS que vieron el número en un folleto: decían "mi mascota
  // está en la veterinaria X" y recibían el enlace de afiliación. Ahora primero
  // se averigua con quién se habla (migración 184).
  if (!c.aliado_id && c.particular) {
    return 'Este número YA se identificó como una FAMILIA (particular) y se le pasó la línea de '
      + 'atención al cliente. Si vuelve a escribir, recuérdaselo con calidez usando `derivar_familia`. '
      + 'No le mandes enlaces de afiliación ni le tomes datos de recogida aquí.'
  }
  if (!c.aliado_id) {
    return 'Este número NO es de una veterinaria aliada registrada. ANTES de mandar enlaces o tomar '
      + 'datos, averigua con quién hablas: ¿una CLÍNICA veterinaria (su personal pide el servicio) o la '
      + 'FAMILIA dueña de la mascota? Pistas de familia: "mi perrito", "soy la dueña", "mi mascota está '
      + 'en la veterinaria X", pregunta el precio para SU mascota. Pistas de clínica: "te escribimos desde '
      + 'la veterinaria", "tenemos un paciente", firma con el nombre de la clínica. Si no está claro, '
      + 'pregunta una sola vez y con calidez: "¿Nos escribes desde una clínica veterinaria o eres familiar '
      + 'de la mascota?".'
      + (c.tipo_contacto === 'CLIENTE'
        ? ` Ojo: este número figura en nuestra base como CLIENTE (familia)${c.cliente_nombre ? ` «${c.cliente_nombre}»` : ''}; `
          + 'lo más probable es que sea una familia, pero algunas clínicas dan su número como contacto: confírmalo si dudas.'
        : '')
      + ' Si es una FAMILIA → `derivar_familia`. Si es una CLÍNICA → en cuanto se hable de una recogida, '
      + '`enviar_enlace_registro` (le llega el enlace de afiliación) y, en el mismo mensaje, ofrécele '
      + 'tomarle los datos por aquí para que no espere a que coordinación la apruebe.'
  }
  if (!c.activo || c.estado === 'pendiente_validacion') {
    return `Este número figura como "${c.nombre}" pero esa clínica NO está habilitada en el `
      + 'sistema. No le mandes ningún enlace y no le prometas nada: pásalo a coordinación.'
  }
  return `Este número es de la veterinaria aliada "${c.nombre}", ya registrada y habilitada. `
    + 'En cuanto se hable de una recogida, lo PRIMERO que haces es usar '
    + '`enviar_enlace_registro` para pasarle SU enlace, con el que registra el servicio ella '
    + 'misma eligiendo el plan con los precios a la vista.'
}

const ESTADOS_SERVICIO_FAMILIA = {
  INGRESADO: 'ingresado',
  EN_CUARTO_FRIO: 'en conservación',
  EN_PROCESO: 'en proceso',
  EN_PRODUCCION: 'en producción de recordatorios',
  LISTO: 'listo para entrega',
  EN_ENTREGA: 'en ruta de entrega',
  ENTREGADO: 'entregado',
  CANCELADO: 'cancelado',
}

/**
 * Contexto verificado de la FAMILIA que escribe.
 *
 * Se cruza por número y línea y es de solo lectura. Si un número casa con más
 * de una ficha no elegimos "la primera": 54 contactos importados están así y
 * una elección arbitraria puede contarle a alguien datos de otra familia. En
 * ese caso el agente pide una referencia mínima y escala.
 */
async function contextoDeLaFamilia(contacto, phoneNumberId = null) {
  const num = String(contacto || '').replace(/\D/g, '')
  if (!num || !phoneNumberId) return null

  const { rows: clientes } = await pool.query(
    `SELECT DISTINCT c.id_cliente, TRIM(CONCAT_WS(' ', c.nombre, c.apellido)) AS nombre
       FROM public.clientes c
      WHERE public.wa_tel10(c.whatsapp::text) = public.wa_tel10($1)
         OR public.wa_tel10(c.telefono::text) = public.wa_tel10($1)
      ORDER BY c.id_cliente`,
    [num]
  )

  // 🩸 Estas notas describen lo que el servidor SABE, no una tarea que haya que
  // ejecutar en este turno. La primera versión decía "pide el nombre de la
  // mascota y el código del portal", y el modelo lo hizo contra un "Hola buen
  // día": interrogatorio en el primer mensaje, sin saber siquiera qué quería la
  // familia (David, 26-ago). Ahora cada nota dice primero que NO obliga a nada y
  // deja la petición de datos condicionada a que la persona ya haya pedido algo.
  if (!clientes.length) {
    return 'DATO DEL SERVIDOR, no es una instrucción para este turno: este número no está '
      + 'enlazado de forma verificable con una ficha de cliente. No afirmes que la persona no '
      + 'tiene servicio —el historial pudo venir importado— y no pidas su nombre por rutina. '
      + 'Mientras no te pregunte por un caso concreto, atiende con normalidad lo que sí te pida. '
      + 'SOLO cuando pregunte por un servicio suyo: pídele el nombre de la mascota y el código '
      + 'del portal si lo tiene, etiqueta la conversación y explica que el equipo lo verifica.'
  }
  if (clientes.length > 1) {
    return 'DATO DEL SERVIDOR, no es una instrucción para este turno: este número coincide con '
      + `${clientes.length} fichas distintas y NO es seguro elegir una. Eso solo significa que no `
      + 'puedes dar nombres, estados, valores ni mascotas de esas fichas. NO lo menciones y NO '
      + 'pidas datos por eso. Atiende con normalidad cualquier otra cosa que te pida. SOLO si '
      + 'pide revisar un servicio suyo: pídele el nombre de la mascota y el código del portal si '
      + 'lo tiene, y escálalo al equipo.'
  }

  const cliente = clientes[0]
  const { rows: servicios } = await pool.query(
    `SELECT m.nombre AS mascota, e.nombre AS especie, p.nombre AS plan,
            p.tipo_proceso, s.recordatorios_anticipados,
            s.estado, s.fecha_ingreso::text, s.fecha_limite_entrega::text,
            s.fecha_entrega_real::text, s.fecha_imagenes_recibidas::text,
            s.codigo_fotos,
            COALESCE(rec.total, 0)::int AS recordatorios_total,
            COALESCE(rec.entregados, 0)::int AS recordatorios_entregados,
            rec.pendientes AS recordatorios_pendientes
       FROM public.servicios s
       JOIN public.mascotas m ON m.id_mascota = s.mascota_id
       LEFT JOIN public.especies e ON e.id = m.especie_id
       LEFT JOIN public.planes p ON p.id = s.plan_id
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE COALESCE(sr.origen, '') <> 'REMOVIDO' AND sr.estado <> 'NA') AS total,
                count(*) FILTER (WHERE COALESCE(sr.origen, '') <> 'REMOVIDO' AND sr.estado = 'ENTREGADO') AS entregados,
                string_agg(DISTINCT r.nombre, ', ' ORDER BY r.nombre)
                  FILTER (WHERE COALESCE(sr.origen, '') <> 'REMOVIDO'
                                AND sr.estado NOT IN ('ENTREGADO', 'NA')) AS pendientes
           FROM public.servicio_recordatorios sr
           JOIN public.recordatorios r ON r.id = sr.recordatorio_id
          WHERE sr.servicio_id = s.id
       ) rec ON TRUE
      WHERE m.cliente_id = $1
      ORDER BY (s.estado NOT IN ('ENTREGADO', 'CANCELADO')) DESC,
               s.fecha_ingreso DESC NULLS LAST, s.created_at DESC
      LIMIT 3`,
    [cliente.id_cliente]
  )

  const nombre = String(cliente.nombre || '').trim() || 'cliente identificado'
  if (!servicios.length) {
    return `Identidad verificada por el número: ${nombre}. No hay un servicio enlazado a esta `
      + 'ficha. No vuelvas a preguntarle su nombre; si consulta un caso anterior, pide el nombre '
      + 'de la mascota y escálalo para buscar el registro importado.'
  }

  // 🩸 EL ENLACE DEL PORTAL ES DE UNA MASCOTA CONCRETA, y mandarle a una familia
  // el de otra es de los errores que no se pueden deshacer: esa familia entra a
  // cargarle fotos al servicio de un desconocido, y ve su nombre y su mascota.
  // 27 clientes tienen más de un servicio (uno tiene 26), así que el contexto
  // puede traer varios enlaces a la vez y el agente elegir mal.
  //
  // Por eso el enlace SOLO viaja cuando no hay ambigüedad posible: si el cliente
  // tiene un único servicio con portal, va suelto; si tiene varios, cada uno
  // queda atado por escrito al nombre de SU mascota y con la prohibición de
  // entregar ninguno mientras la familia no haya nombrado esa mascota exacta.
  const conPortal = servicios.filter(
    s => s.codigo_fotos && !s.fecha_imagenes_recibidas && !['ENTREGADO', 'CANCELADO'].includes(s.estado)
  )
  const variosPortales = conPortal.length > 1

  const detalle = servicios.map((s, i) => {
    const portal = s.codigo_fotos && !['ENTREGADO', 'CANCELADO'].includes(s.estado)
      ? construirEnlace(s.codigo_fotos)
      : null
    const partes = [
      `${i + 1}. Mascota: ${s.mascota || 'sin nombre'}${s.especie ? ` (${s.especie})` : ''}`,
      `plan: ${s.plan || 'sin plan registrado'}`,
      `estado verificado: ${ESTADOS_SERVICIO_FAMILIA[s.estado] || String(s.estado || '').toLowerCase().replace(/_/g, ' ')}`,
      s.fecha_ingreso ? `ingreso: ${s.fecha_ingreso}` : null,
      // Compets (compostaje individual): la entrega del servicio es la planta, 2 a 3
      // meses desde el ingreso. La fecha límite es SOLO de los recordatorios físicos
      // (anticipados, o los del final tras salir del proceso). Sin esta aclaración el
      // agente le decía a la familia que su Compets se entregaba en 8-10 días hábiles.
      // REPORTE ORBIT 24-nov.
      s.tipo_proceso === 'COMPOSTAJE_INDIVIDUAL'
        ? 'proceso de compostaje (Compets): dura aproximadamente 2 a 3 meses desde el ingreso; '
          + 'la planta se entrega al terminar el proceso. NO le digas que el servicio se entrega en '
          + 'días hábiles'
        : null,
      s.fecha_limite_entrega
        ? (s.tipo_proceso === 'COMPOSTAJE_INDIVIDUAL'
            ? (s.recordatorios_anticipados === true
                ? `fecha límite de los recordatorios anticipados (no de la planta): ${s.fecha_limite_entrega}`
                : `fecha límite de la entrega final (ya terminó el compostaje): ${s.fecha_limite_entrega}`)
            : `fecha límite registrada: ${s.fecha_limite_entrega}`)
        : null,
      s.fecha_entrega_real ? `entrega registrada: ${s.fecha_entrega_real}` : null,
      s.fecha_imagenes_recibidas
        ? `imágenes recibidas: sí (${s.fecha_imagenes_recibidas}) — NO se las vuelvas a pedir`
        : portal
          // La instrucción tiene que ir en los DOS sentidos. Con solo la
          // prohibición ("no lo entregues si no nombró a X"), el modelo se
          // quedaba mudo incluso cuando la familia SÍ había dicho el nombre y
          // pedido el enlace: contestaba "entiendo, es sobre el portal de
          // Sasha" y no mandaba nada. Prudente de más también es fallar.
          ? (variosPortales
              ? `portal de ${s.mascota || 'esta mascota'} — entrégalo SOLO si la familia ya dijo `
                + `"${s.mascota || 'esta mascota'}"; si ya lo dijo, mándaselo sin volver a `
                + `preguntar: ${portal}`
              : `portal para imágenes/datos de ${s.mascota || 'la mascota'}: ${portal}`)
          : null,
      s.recordatorios_total
        ? `recordatorios: ${s.recordatorios_entregados}/${s.recordatorios_total} marcados como entregados`
        : null,
      s.recordatorios_pendientes
        ? `piezas aún no marcadas como entregadas: ${String(s.recordatorios_pendientes).slice(0, 700)}`
        : null,
    ].filter(Boolean)
    return partes.join('; ')
  }).join('\n')

  const avisoVarios = variosPortales
    ? `\n⚠️ Esta familia tiene ${conPortal.length} servicios con portal abierto. Mientras no te `
      + 'diga de cuál mascota habla, pregúntaselo y no entregues ningún enlace. En cuanto lo diga, '
      + 'entrégale el de ESA mascota y solo ese — no la hagas confirmar dos veces.'
    : ''

  return `Identidad verificada por el número: ${nombre}. No le preguntes otra vez su nombre. `
    + 'Usa estos datos solo para responder lo que pregunte; no los enumeres sin necesidad y no '
    + 'digas que consultaste Orbit. Un estado exacto sí se puede comunicar, pero una fecha límite '
    + 'registrada no es una promesa nueva.\nServicios recientes:\n' + detalle + avisoVarios
}

const URL_PORTAL_FAMILIA = /https:\/\/orbit\.orbitacac\.com\/#\/fotos\/[A-Za-z0-9_-]+/g

function normalizarIntencion(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/**
 * Una petición explícita de atención humana no se deja a criterio del modelo.
 * Evita el caso real en que la persona escribió "Asesor" y el bot continuó
 * interrogándola aunque sí hubiera puesto la etiqueta internamente.
 */
export function pideAsesorDirecto(texto) {
  const s = normalizarIntencion(texto).replace(/\s+/g, ' ').trim()
  if (/^(asesor(?:a)?|humano|persona)(?: por favor| gracias)?[.!?]*$/.test(s)) return true
  return /\b(?:quiero|necesito|solicito|prefiero|deseo|puedo|podria|quisiera|hablar|comunicarme|contactar|pasame|comuniqueme|atiendame)\b.{0,70}\b(?:asesor(?:a)?|persona|humano)\b/.test(s)
    || /\b(?:hablar|comunicarme|contactar)\s+con\s+(?:un|una)\s+(?:asesor(?:a)?|persona|humano)\b/.test(s)
}

/**
 * Última barrera para afirmaciones operativas que no se pueden dejar solo en
 * el prompt. Si promete un portal, el enlace debe viajar en ESE mensaje. Y el
 * portal de familias acepta fotos, no videos ni documentos.
 */
export function protegerSalidaFamilias(texto, contextoFamilia) {
  let salida = String(texto || '').trim()
  let corregida = false
  let escalar = false

  const hablaDeCarga = /\b(?:portal|carg|subir|sube|subas)\w*/i.test(salida)
  if (hablaDeCarga && /\b(?:fotos|im[aá]genes)\s+y\s+videos\b/i.test(salida)) {
    salida = salida.replace(/\b(fotos|im[aá]genes)\s+y\s+videos\b/gi, '$1')
    corregida = true
  }
  if (hablaDeCarga && /\b(?:cualquier formato|el formato que tengas|no hay restricci[oó]n)\b/i.test(salida)) {
    salida = salida
      .replace(/\s*(?:—|-|,)\s*(?:en\s+)?cualquier formato(?:,?\s*no hay restricci[oó]n)?/gi, '')
      .replace(/\s*en el formato que tengas/gi, '')
      .replace(/\s*no hay restricci[oó]n/gi, '')
    corregida = true
  }
  if (corregida) {
    salida = `${salida.replace(/\s+/g, ' ').trim()}\n\nEl portal acepta fotos JPG, PNG, WEBP, HEIC o HEIF.`
  }

  const afirmaEnlace = /(?:acabo de|ya|te|lo)?\s*(?:compart|envi|mand)\w*.{0,80}\benlace\b|\benlace\b.{0,80}(?:compart|envi|mand)\w*|aqu[ií]\s+(?:est[aá]|tienes)\s+(?:el\s+)?enlace/i.test(salida)
  const llevaPortal = /https:\/\/orbit\.orbitacac\.com\/#\/fotos\//i.test(salida)
  if (afirmaEnlace && !llevaPortal) {
    const portales = [...new Set(String(contextoFamilia || '').match(URL_PORTAL_FAMILIA) || [])]
    if (portales.length === 1) {
      salida = `${salida}\n\nPortal: ${portales[0]}`
    } else {
      salida = 'No quiero enviarte un enlace equivocado. Dejo tu conversación al equipo para que te compartan el portal correcto. Si prefieres atención inmediata, puedes llamar al *310 780 2868*.'
      escalar = true
    }
    corregida = true
  }

  return { texto: salida || null, corregida, escalar }
}

/** Un turno puede ser texto suelto o una lista de bloques; aquí siempre lista. */
function aBloques(contenido) {
  if (Array.isArray(contenido)) return contenido
  return [{ type: 'text', text: String(contenido) }]
}

/**
 * El texto de un turno, venga como cadena o como bloques. Sin esto, un turno con
 * foto se guardaba en la bitácora como "[object Object]" — que es exactamente el
 * turno que uno querría poder leer al revisar qué entendió el agente.
 */
function textoDe(contenido) {
  if (contenido == null) return null
  if (typeof contenido === 'string') return contenido
  if (!Array.isArray(contenido)) return String(contenido)
  const partes = contenido.filter(b => b?.type === 'text').map(b => b.text)
  const fotos = contenido.filter(b => b?.type === 'image').length
  return [fotos ? `[${fotos} imagen(es)]` : null, ...partes].filter(Boolean).join(' ') || null
}

// ─────────────────────────────────────────────────────────────────────────────
// Responder
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Decide si el agente debe intervenir. Fail-closed en todo:
 * apagado, línea no asignada o tope alcanzado ⇒ no responde y no cuesta nada.
 */
const COLUMNAS_AGENTE = `id, clave, nombre, categoria, objetivo, idioma, activo, instrucciones,
            proveedor, modelo, effort, max_turnos, agente_desde,
            memoria_mensajes, phone_number_ids, seguimiento_enlace_minutos, espera_ms, espera_max_ms,
            sombra_modelo, sombra_effort`

async function agenteParaLinea(phoneNumberId, contacto = null) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNAS_AGENTE}
       FROM public.agente_wa
      WHERE activo AND $1 = ANY(phone_number_ids)
      LIMIT 1`,
    [phoneNumberId]
  )
  const duenio = rows[0] || null
  if (!duenio || !contacto) return duenio

  // 🔑 CRM (migración 180): un agente DELEGADO no posee la línea —el sistema
  // entero asume un agente por línea—; el dueño le pasa la conversación cuando
  // el número es un PROSPECTO abierto del CRM. Las aliadas y los números
  // desconocidos siguen con el dueño. Si el delegado está apagado o falla la
  // consulta, responde el dueño: nunca se queda nadie sin respuesta por esto.
  try {
    const { rows: [delegado] } = await pool.query(
      `SELECT ${COLUMNAS_AGENTE} FROM public.agente_wa
        WHERE activo AND delegado_de = $1 ORDER BY id LIMIT 1`, [duenio.id])
    if (!delegado) return duenio
    // Por TEMA (migración 182): el agente de veterinarias le pasó esta
    // conversación. Cada vez que se usa, la red de seguridad se corre.
    const t = await traspasoVivo(phoneNumberId, String(contacto).replace(/\D/g, ''))
    if (t && t.agente_id === delegado.id) {
      extenderTraspaso(t.id).catch(() => {})
      return { ...delegado, phone_number_ids: duenio.phone_number_ids, traspasoId: t.id }
    }
    const prospecto = await prospectoAbiertoPorNumero(contacto)
    if (!prospecto) return duenio
    return { ...delegado, phone_number_ids: duenio.phone_number_ids }
  } catch (e) {
    log(MOD, 'no se pudo decidir el agente delegado —', e.message)
    return duenio
  }
}

/**
 * Conversaciones esperando respuesta, por número.
 *
 * ⚠️ Vive en memoria del proceso, y eso impone dos límites que hay que tener
 * presentes:
 *  1. **Un solo proceso.** Si algún día el backend corre con dos réplicas, cada
 *     una tendría su propio mapa y la veterinaria recibiría dos respuestas. Hoy
 *     es un contenedor único (`orbit-backend`); si eso cambia, esto se muda a la
 *     base de datos ANTES.
 *  2. **Un reinicio en mitad de la espera pierde ese turno.** La ventana son
 *     segundos y el mensaje queda SIN LEER en la bandeja —el agente nunca apaga
 *     ese badge—, así que lo ve un humano. Es una red de seguridad real, no una
 *     suposición.
 */
const enEspera = new Map()
const claveConversacion = (phoneNumberId, contacto) => `${phoneNumberId || '?'}:${contacto}`

/**
 * Punto de entrada desde el webhook. NUNCA lanza: si algo falla, la bandeja
 * sigue funcionando y el coordinador responde a mano — un agente caído no
 * puede tumbar la recepción de mensajes.
 *
 * No responde aquí: acusa recibo y programa. Lo que responde es `atender()`,
 * cuando la veterinaria lleva `ESPERA_MS` sin escribir.
 */
export async function responderSiAplica({ phoneNumberId, contacto, tipo, waMessageId, mensajeId, ocurridoEn = null }) {
  try {
    const num = String(contacto || '').replace(/\D/g, '')
    if (!num) return

    // Las dos comprobaciones van ANTES de acusar recibo, y ese orden importa:
    // marcar leído pinta el doble check AZUL en el teléfono de la veterinaria.
    // Si después el agente se callara, ella vería su mensaje leído y sin
    // respuesta — peor que no haberlo marcado. Solo se acusa lo que se va a
    // contestar.
    const agente = await agenteParaLinea(phoneNumberId, num)
    if (!agente) return

    // ── Bloqueado (migración 131) ──
    // Va ANTES que todo lo demás, incluido el acuse de lectura: a un número
    // bloqueado no se le devuelve ni el doble check azul ni el "escribiendo…".
    // Cualquier señal de vida invita a un bot a seguir escribiendo, y la gracia
    // de bloquear es dejar de alimentarlo.
    const { rows: [bloq] } = await pool.query(
      `SELECT bloqueado, bloqueado_motivo FROM public.whatsapp_contactos
        WHERE contacto = $1 AND phone_number_id = $2`,
      [num, phoneNumberId]
    )
    if (bloq?.bloqueado) {
      log(MOD, `${num}: conversación BLOQUEADA${bloq.bloqueado_motivo ? ` (${bloq.bloqueado_motivo})` : ''} — el agente no responde`)
      return
    }

    // ── La línea de corte (migración 130) ──
    // Un agente recién encendido contesta lo que llegue DESDE ese momento, no lo
    // que ya estaba ahí. Sin esto, prender el agente en una línea de alto flujo
    // le suelta encima el último día entero de conversaciones — gente que ya
    // atendió una persona, o a la que se le pasó el momento. Ni siquiera se
    // acusa recibo: un doble check azul en un mensaje de ayer es peor que nada.
    if (agente.agente_desde && ocurridoEn && new Date(ocurridoEn) < new Date(agente.agente_desde)) {
      log(MOD, `${num}: mensaje anterior a que se encendiera ${agente.clave} — se deja para una persona`)
      return
    }

    const laLleva = await laLlevaUnHumano(num, phoneNumberId)
    if (laLleva) {
      log(MOD, `${num}: ${laLleva} — el agente ni acusa recibo`)
      return
    }

    // ── Modo ausencia (migración 254) ──
    // Vacaciones o cierre programado: en vez de la IA sale UN mensaje fijo con
    // las fechas y el número de servicios. No se acusa lectura a propósito: el
    // chat queda sin leer en la bandeja y al regresar se ve quién escribió.
    // Se gobierna por fechas — al terminar la ausencia el agente vuelve solo.
    if (await responderAusencia({ agente, contacto: num, phoneNumberId })) return

    // Inmediato y sin await: el doble check azul y el "escribiendo…" son lo que
    // convierte la espera en atención. Es cosmético — si falla, da igual.
    acusarLectura({ phoneNumberId, contacto: num, waMessageId }).catch(() => {})

    const clave = claveConversacion(phoneNumberId, num)
    const p = enEspera.get(clave) || {
      contacto: num, clave, tipos: new Set(), ids: [], ejecutando: false, timer: null,
    }
    p.phoneNumberId = phoneNumberId
    if (waMessageId) p.waMessageId = waMessageId
    if (!p.desde) p.desde = Date.now()
    p.tipos.add(tipo || 'text')
    // Los ids de ESTA tanda: con ellos se sabe qué fotos concretas llegaron y
    // cuáles se pudieron bajar, en vez de preguntar "¿hay alguna foto reciente?"
    // y acertar por casualidad.
    if (mensajeId) p.ids.push(mensajeId)
    enEspera.set(clave, p)

    // Si ya está respondiendo, no se programa nada: lo que llegue ahora se
    // atiende en cuanto termine (ver el `finally` de `atender`). Sin esto se
    // solaparían dos ejecuciones sobre la misma conversación.
    if (p.ejecutando) return

    if (p.timer) clearTimeout(p.timer)
    // Los tiempos salen de la fila del agente (migración 099), no del `.env`:
    // ajustarlos era recrear el contenedor. Se guardan en la entrada porque al
    // terminar de responder hay que reprogramar y allí ya no hay agente a mano.
    p.esperaMs    = tiempoDe(agente.espera_ms, ESPERA_MS)
    p.esperaMaxMs = Math.max(p.esperaMs, tiempoDe(agente.espera_max_ms, ESPERA_MAX_MS))
    // El silencio de siempre, pero sin pasarse del techo desde el primer
    // mensaje: quien escribe sin pausas también merece respuesta.
    const espera = Math.max(0, Math.min(p.esperaMs, p.desde + p.esperaMaxMs - Date.now()))
    p.timer = setTimeout(() => { atender(clave).catch(() => {}) }, espera)
    // Que un temporizador pendiente no impida al proceso apagarse limpio.
    p.timer.unref?.()
  } catch (e) {
    log(MOD, 'ERROR programando respuesta a', contacto, '—', e.message)
  }
}

/**
 * Sostiene el "escribiendo…" mientras el servidor hace algo lento ANTES de que
 * el agente pueda siquiera empezar: bajar el archivo y, sobre todo, transcribir
 * una nota de voz, que tarda varias veces lo que dura el audio.
 *
 * Sin esto la veterinaria manda una nota de voz y no ve absolutamente nada
 * durante un minuto largo — ni leído, ni escribiendo. El indicador de Meta dura
 * 25 s, así que se refresca en bucle hasta que quien llamó lo suelte.
 *
 * Se aplican las mismas dos compuertas que al responder: si no hay agente en la
 * línea o la conversación la lleva una persona, no se acusa nada — un doble
 * check azul sin respuesta detrás es peor que el silencio.
 *
 * @returns {Promise<() => void>} la función que apaga el latido. Llamarla SIEMPRE.
 */
export async function mantenerEscribiendo({ phoneNumberId, contacto, waMessageId }) {
  const parar = () => {}
  try {
    const num = String(contacto || '').replace(/\D/g, '')
    if (!num || !waMessageId) return parar

    const agente = await agenteParaLinea(phoneNumberId, num)
    if (!agente) return parar
    if (await laLlevaUnHumano(num, phoneNumberId)) return parar

    acusarLectura({ phoneNumberId, contacto: num, waMessageId }).catch(() => {})
    const latido = setInterval(() => {
      acusarLectura({ phoneNumberId, contacto: num, waMessageId }).catch(() => {})
    }, ESCRIBIENDO_MS)
    latido.unref?.()
    return () => clearInterval(latido)
  } catch (e) {
    log(MOD, 'no se pudo sostener el escribiendo —', e.message)
    return parar
  }
}

/**
 * Atiende todo lo acumulado de un número. Nunca corre dos veces a la vez para
 * el mismo contacto, y lo que llegue mientras responde se atiende después.
 */
async function atender(clave) {
  const p = enEspera.get(clave)
  if (!p || p.ejecutando) return
  const num = p.contacto

  p.timer = null
  p.ejecutando = true
  // Se toma lo acumulado y se vacía: lo que entre a partir de ahora pertenece
  // a la siguiente vuelta, no a esta — incluido el reloj del techo de espera.
  const tipos = new Set(p.tipos)
  const mensajeIds = p.ids.slice()
  p.tipos.clear()
  p.ids.length = 0
  p.desde = null

  try {
    // `hastaId` es hasta dónde leyó esta vuelta. La siguiente lo usa para saber
    // qué entró mientras respondíamos y ponerlo al final del hilo.
    const hastaId = await responder({
      num, tipos, mensajeIds, pendientesDesde: p.hastaId || null,
      phoneNumberId: p.phoneNumberId, waMessageId: p.waMessageId,
    })
    if (hastaId) p.hastaId = hastaId
  } catch (e) {
    log(MOD, 'ERROR atendiendo', num, '—', e.message)
    await avisarQueQuedoSinRespuesta(num, e.message, p.phoneNumberId).catch(() => {})
  } finally {
    p.ejecutando = false
    if (p.tipos.size) {
      // Llegó algo mientras respondíamos. Se vuelve a esperar el silencio: si la
      // vet sigue escribiendo, no la interrumpimos a media frase. Con el mismo
      // techo que en la programación normal.
      const esperaMs    = p.esperaMs    ?? ESPERA_MS
      const esperaMaxMs = p.esperaMaxMs ?? ESPERA_MAX_MS
      const espera = Math.max(0, Math.min(esperaMs, (p.desde || Date.now()) + esperaMaxMs - Date.now()))
      p.timer = setTimeout(() => { atender(clave).catch(() => {}) }, espera)
      p.timer.unref?.()
    } else {
      enEspera.delete(clave)
    }
  }
}

/** Una respuesta completa a lo que se acumuló de un número. */
async function responder({ num, tipos, mensajeIds = [], phoneNumberId, waMessageId, pendientesDesde = null }) {
  const agente = await agenteParaLinea(phoneNumberId, num)
  if (!agente) return

  // ── ¿La lleva una persona? ──
  // Se vuelve a preguntar aquí, aunque ya se preguntó al programar: entre una
  // cosa y otra pasan los segundos de espera, que es JUSTO cuando el coordinador
  // ve el mensaje entrar y contesta. Sin esta segunda comprobación, el caso más
  // probable de todos —los dos contestando— se colaría.
  const laTomaron = await laLlevaUnHumano(num, phoneNumberId)
  if (laTomaron) {
    log(MOD, `${num}: ${laTomaron} mientras esperábamos — el agente se aparta`)
    return
  }

  // ── Lo que el agente no puede leer ──
  // Antes se descartaba con un `return` mudo: la veterinaria mandaba una nota de
  // voz y no pasaba absolutamente nada, ni respuesta ni rastro. Ahora se le
  // contesta y la conversación entra en Novedades.
  //
  // Las FOTOS son la excepción desde la migración 094: el modelo sí las ve, así
  // que no se piden disculpas por ellas — se responden. Pero solo si de verdad
  // se pudo bajar el archivo: si la descarga falló, la foto no está delante del
  // modelo y hay que tratarla como lo que es, algo que no puede ver. Dar por
  // hecho que está sería la peor versión de esto: contestar sobre una imagen
  // imaginaria.
  let noTexto = [...tipos].filter(t => t && !TIPOS_CON_TEXTO.has(t) && !TIPOS_MUDOS.has(t))
  let veLaFoto = false
  if (noTexto.includes('image')) {
    const { visibles, fallidas } = await revisarImagenes(mensajeIds).catch(() => ({ visibles: 0, fallidas: 1 }))
    veLaFoto = visibles > 0
    // Solo se pide perdón por las que NO se pudieron bajar. Si de dos fotos una
    // llegó y la otra no, pasan las dos cosas: se responde sobre la que se ve y
    // se avisa de la que no.
    if (!fallidas) noTexto = noTexto.filter(t => t !== 'image')
  }

  // Las notas de voz siguen la misma regla desde la migración 095: si Whisper
  // la entendió, su texto ya está en el historial y el agente responde; si no,
  // se trata como lo que es —algo que nadie pudo oír— y se pasa a una persona.
  let oyeLaVoz = false
  if (noTexto.includes('audio')) {
    const { transcritos, fallidos } = await revisarAudios(mensajeIds).catch(() => ({ transcritos: 0, fallidos: 1 }))
    oyeLaVoz = transcritos > 0
    if (!fallidos) noTexto = noTexto.filter(t => t !== 'audio')
  }

  if (noTexto.length) {
    // `etiquetar` NO lanza si la etiqueta no existe: devuelve un 404 en el
    // cuerpo. Sin mirarlo, una migración sin aplicar dejaría esto sin efecto y
    // sin rastro — el mismo fallo mudo que estamos persiguiendo.
    const et = await etiquetar({
      contacto: num, linea: phoneNumberId, agenteId: agente.id,
      clave: 'AUDIO_O_IMAGEN', origen: 'AGENTE',
      motivo: `Llegó ${nombrarTipos(noTexto)} — el agente no puede leerlo`,
    }).catch(e => ({ body: { ok: false, error: e.message } }))
    if (!et.body?.ok) log(MOD, `NO se pudo marcar el adjunto de ${num} —`, et.body?.error)

    const env = await enviarTexto({ contacto: num, linea: phoneNumberId, texto: acuseDeAdjunto(noTexto), personalId: null })
      .catch(e => ({ body: { ok: false, error: e.message } }))
    if (!env.body?.ok) log(MOD, `NO se pudo avisar del adjunto a ${num} —`, env.body?.error)

    log(MOD, `${num} envió ${nombrarTipos(noTexto)} — avisado y marcado para coordinación`)
  }

  // Si solo mandó adjuntos que nadie puede leer, ya está: el resto es cosa de la
  // persona que abra la conversación. Una foto que el modelo SÍ ve, o una nota
  // de voz transcrita, no cuentan como eso — ahí hay conversación que seguir
  // aunque no venga una sola letra escrita.
  if (![...tipos].some(t => TIPOS_CON_TEXTO.has(t)) && !veLaFoto && !oyeLaVoz) return

  // ── ¿Estamos hablando con otra máquina? (migración 131) ──
  // Va ANTES del tope de turnos y antes de pensar, que es donde se gasta el
  // dinero. El tope de 20/24h también frena un bucle, pero después de veinte
  // llamadas pagadas; esto lo corta en seis.
  //
  // El conteo es por (agente, línea, número): la misma persona escribiendo a
  // dos líneas son dos conversaciones y no deben sumarse entre sí.
  const { rows: [rafaga] } = await pool.query(
    `SELECT count(*)::int AS n FROM public.agente_wa_ejecuciones
      WHERE agente_id = $1 AND contacto = $2 AND phone_number_id = $3
        AND origen = 'WHATSAPP' AND error IS NULL
        AND creado_en > now() - ($4 || ' minutes')::interval`,
    [agente.id, num, phoneNumberId, BUCLE_MINUTOS]
  )
  // Y el eco: el mismo texto entrante repetido tal cual. Una persona que insiste
  // reescribe distinto ("¿hola?", "sigue ahí?"); una máquina repite idéntico.
  const { rows: [eco] } = await pool.query(
    `SELECT count(*)::int AS n FROM (
        SELECT texto FROM public.whatsapp_mensajes
         WHERE contacto = $1 AND phone_number_id = $2 AND direccion = 'IN'
           AND texto IS NOT NULL AND texto <> ''
         ORDER BY ocurrido_en DESC LIMIT $3
     ) t GROUP BY texto HAVING count(*) >= $3`,
    [num, phoneNumberId, BUCLE_REPETIDOS]
  )

  if (rafaga.n >= BUCLE_RESPUESTAS || eco) {
    const motivo = eco
      ? `El mismo mensaje llegó ${BUCLE_REPETIDOS} veces idéntico`
      : `${rafaga.n} respuestas del agente en ${BUCLE_MINUTOS} minutos`
    log(MOD, `🔁 ${num}: posible bucle — ${motivo}. El agente se pausa solo.`)
    // Pausar, NO bloquear: bloquear es una decisión de una persona. Aquí solo se
    // corta la sangría y se deja la conversación donde alguien la vea.
    await pool.query(
      `UPDATE public.whatsapp_contactos SET agente_activo = false, agente_cambiado_en = now()
        WHERE contacto = $1 AND phone_number_id = $2`,
      [num, phoneNumberId]
    ).catch(e => log(MOD, `no se pudo pausar ${num} —`, e.message))
    await etiquetar({
      contacto: num, linea: phoneNumberId, agenteId: agente.id,
      clave: 'BUCLE', origen: 'AGENTE', motivo,
    }).catch(e => log(MOD, `no se pudo etiquetar el bucle de ${num} —`, e.message))
    return
  }

  // ── Tope de turnos, dentro de la ventana ──
  const { rows: [{ n }] } = await pool.query(
    `SELECT count(*)::int AS n FROM public.agente_wa_ejecuciones
      WHERE agente_id = $1 AND contacto = $2 AND origen = 'WHATSAPP'
        AND error IS NULL
        AND creado_en > now() - ($3 || ' hours')::interval`,
    [agente.id, num, VENTANA_TOPE_HORAS]
  )
  if (n >= agente.max_turnos) {
    // Callarse sin más dejaba a la vet esperando: para ella el agente
    // simplemente dejó de contestar. La etiqueta la pone en Novedades.
    log(MOD, `tope de ${agente.max_turnos}/${VENTANA_TOPE_HORAS}h alcanzado en ${num} — queda para un humano`)
    await avisarQueQuedoSinRespuesta(num,
      `Llegó al tope de ${agente.max_turnos} respuestas en ${VENTANA_TOPE_HORAS} horas`, phoneNumberId)
    return
  }

  // Refresca el "escribiendo…" (dura 25 s) justo antes de la parte lenta.
  acusarLectura({ phoneNumberId, contacto: num, waMessageId }).catch(() => {})

  let r = await ejecutar({ agente, contacto: num, phoneNumberId, origen: 'WHATSAPP', pendientesDesde })

  // Un reintento, y solo uno, y SOLO si tiene sentido reintentar. Un 400 es un
  // error nuestro en la petición: repetirlo da exactamente el mismo 400, hace
  // esperar de más a la vet y ensucia la bitácora con el doble de ruido —
  // pasó en la prueba del 12-ago. Los pasajeros (429, 5xx, red) sí se reintentan.
  if (r.error && esReintentable(r.error)) {
    log(MOD, `reintentando ${num} tras: ${r.error}`)
    await new Promise(res => setTimeout(res, 1500))
    r = await ejecutar({ agente, contacto: num, phoneNumberId, origen: 'WHATSAPP', pendientesDesde })
  }

  // ── Traspaso (migración 182) ──
  // El agente pasó la conversación al otro: su texto se descarta (no debe
  // anunciar nada) y el que la recibe contesta el MISMO mensaje. Una sola vez:
  // si el segundo también quisiera devolverla, se queda con ella este turno.
  if (r.traspaso) {
    const otro = await agenteParaLinea(phoneNumberId, num)
    if (otro && otro.id !== agente.id) {
      log(MOD, `${num}: ${agente.clave} → ${otro.clave} (${r.traspaso})`)
      r = await ejecutar({ agente: otro, contacto: num, phoneNumberId, origen: 'WHATSAPP', pendientesDesde })
      if (r.traspaso) log(MOD, `${num}: ${otro.clave} quiso devolverla en el mismo turno — se ignora`)
    }
  }

  // La respuesta ya salió desde una herramienta (el botón a atención al cliente).
  // Si además escribió texto, se envía; si no, NO es un silencio: no se alerta.
  if (!r.texto && r.enviado) return r.hastaId || null

  // No había nada nuevo que contestar. Silencio correcto, no fallo.
  if (r.nadaQueResponder) {
    log(MOD, `${num} sin nada nuevo que responder`)
    return r.hastaId || null
  }

  if (r.texto) {
    // 🩸 EL RESULTADO DEL ENVÍO SE IGNORABA, y ese descuido costó una tarde
    // entera. El 26-ago el agente de familias respondió 12 veces y las 12
    // fallaron con "(#200) You do not have the necessary permissions to send
    // messages on behalf of this WhatsApp Business Account" — el número seguía
    // en la cuenta de Meta de Zolutium. El error quedaba guardado en la fila
    // del mensaje, pero como nadie lo miraba, la bandeja mostraba la respuesta
    // y estuvimos horas puliendo el tono de mensajes que jamás salieron.
    //
    // Que el agente crea que habló y no haya hablado es el peor final posible:
    // la familia se queda esperando y del lado de acá parece atendida.
    const env = await enviarTexto({ contacto: num, linea: phoneNumberId, texto: r.texto, personalId: null })
      .catch(e => ({ body: { ok: false, error: e.message } }))
    if (!env?.body?.ok) {
      const porQue = env?.body?.error || 'Meta rechazó el envío'
      log(MOD, `🚨 ${num}: el agente respondió pero el mensaje NO SALIÓ — ${porQue}`)
      await avisarQueQuedoSinRespuesta(num, `Respuesta generada pero NO entregada: ${porQue}`, phoneNumberId)
    } else {
      // Si le prometió a la clínica que coordinación le responde, alguien queda
      // esperando: se abre la alerta aunque el agente no haya puesto una
      // etiqueta que avise (migr. 171, ver `promesaDeCoordinacion`).
      await abrirEsperaSiPrometio({ linea: phoneNumberId, contacto: num, texto: r.texto })
    }
    return r.hastaId || null
  }

  // Llegar aquí es el fallo mudo: la vet escribió y no va a recibir nada.
  // ANTES no dejaba rastro fuera de la bitácora, que nadie mira.
  await avisarQueQuedoSinRespuesta(num, r.error || 'El agente no produjo respuesta', phoneNumberId)
  return r.hastaId || null
}

/**
 * ¿Vale la pena repetir esta llamada? Los 4xx los provoca la petición y volver
 * a mandarla da el mismo error; el resto (429, 5xx, red) suele ser pasajero.
 * El 429 es un 4xx y sí se reintenta: ahí el problema es el ritmo, no la forma.
 */
function esReintentable(error) {
  const m = String(error || '').match(/\b(4\d\d|5\d\d)\b/)
  if (!m) return true              // sin código: red o algo raro — se intenta
  const codigo = Number(m[1])
  if (codigo === 429) return true
  return codigo >= 500
}

/**
 * ¿Está esta conversación en manos de una persona? Devuelve el motivo (texto,
 * para el log) o `null` si el agente puede responder.
 *
 * Hay DOS formas de que la lleve alguien, y la segunda es la que importa el día
 * que esta línea conviva con otro panel:
 *
 * 1. **Desde Orbit.** Lo distingue `enviado_por`: el agente envía con NULL y el
 *    coordinador con su id. Es el mismo campo que usa la bandeja.
 *
 *    Con dos matices, y los dos salieron de la práctica: una **plantilla**
 *    enviada a mano solo aparta al agente `PAUSA_TRAS_PLANTILLA_MIN` minutos
 *    (es un aviso, no una conversación tomada), y un **envío masivo** no lo
 *    aparta en absoluto.
 *
 * 2. **Desde FUERA de Orbit** — el panel de Zolutium, WhatsApp Manager, o
 *    cualquier otra app suscrita a la misma WABA. Aquí no hay `enviado_por` que
 *    mirar: **Meta no nos manda como mensaje lo que sale por otra app, solo el
 *    acuse**. El único rastro es un acuse de SALIDA cuyo `wa_message_id` no
 *    corresponde a ningún mensaje nuestro — el que la bandeja descarta
 *    logueando "acuse sin mensaje en la bandeja". Si hay uno reciente para este
 *    contacto, alguien ya contestó desde otro lado y el agente se calla.
 *
 * Sin el punto 2, el día del plan B la veterinaria recibiría DOS respuestas: la
 * del panel y la del agente, que no puede verse la una a la otra.
 *
 * Se lee de la capa CRUDA a propósito: es la única que conserva esos acuses
 * huérfanos, y por eso existe (ver la arquitectura en dos capas del receptor).
 * `idx_wa_webhook_from (from_number, received_at DESC)` ya cubre la consulta.
 *
 * ⚠️ En un acuse, `from_number` NO es quien escribió: es el `recipient_id` de
 * Meta, o sea la veterinaria a la que le enviamos. Por eso casa con `contacto`.
 */
/**
 * Nombre de la persona del equipo activo con ese WhatsApp, o null. Si la
 * consulta falla, null: ante la duda el agente responde, como en el resto de
 * `laLlevaUnHumano` (un silencio no tiene quien lo note).
 */
async function esNumeroDelPersonal(contacto) {
  const dig = String(contacto || '').replace(/\D/g, '')
  if (dig.length < 10) return null
  try {
    const { rows: [p] } = await pool.query(
      `SELECT nombre FROM public.personal
        WHERE activo = true AND whatsapp IS NOT NULL
          AND length(regexp_replace(whatsapp, '\\D', '', 'g')) >= 10
          AND right(regexp_replace(whatsapp, '\\D', '', 'g'), 10) = right($1, 10)
        LIMIT 1`,
      [dig]
    )
    return p ? (p.nombre || 'del equipo') : null
  } catch (e) {
    log(MOD, 'no se pudo revisar si el número es del personal —', e.message)
    return null
  }
}

async function laLlevaUnHumano(contacto, phoneNumberId = null) {
  // Con el PERSONAL de Camino al Cielo el agente no habla (decisión David
  // 2026-11-27, migr. 228). El aviso de asignación le llega al técnico por la
  // línea de veterinarias; si responde «voy en camino» o pregunta algo, el
  // agente le contestaría como a una clínica o a una familia. Lo atiende una
  // persona desde la bandeja. Se compara por los últimos 10 dígitos: en
  // Personal el número suele estar sin el 57.
  const deEquipo = await esNumeroDelPersonal(contacto)
  if (deEquipo) return `es un número del personal (${deEquipo}): lo atiende una persona`

  // El interruptor manual (migración 105) manda sobre todo lo demás: si alguien
  // dijo "de esta me encargo yo", no hay regla automática que valga.
  // El interruptor es de la CONVERSACIÓN, y una conversación es (línea, número):
  // callar al agente en una línea no puede callarlo en la otra.
  const { rows: [c] } = await pool.query(
    `SELECT bool_and(agente_activo) AS agente_activo
       FROM public.whatsapp_contactos
      WHERE contacto = $1 AND ($2::text IS NULL OR phone_number_id = $2)`,
    [contacto, phoneNumberId]
  )
  if (c && c.agente_activo === false) return 'el agente está apagado en esta conversación'

  // ⚠️ Un ENVÍO MASIVO no es una persona atendiendo esta conversación.
  //
  // Lleva `enviado_por` porque alguien lanzó la campaña, y es verdad — pero es
  // un aviso a 200 clínicas, no una voz metida en este chat concreto. Sin esta
  // excepción, una campaña dejaría al agente MUDO durante 12 horas en las 200
  // conversaciones a la vez, justo cuando más van a escribir: el texto del
  // aviso suele ser, literalmente, "escríbanos por esta línea".
  //
  // Se distingue por el `wamid`, que la campaña guarda en sus destinos: no hace
  // falta una marca nueva en la tabla de mensajes, y el rastro de quién lanzó
  // el envío se conserva intacto.
  const { rows: [enOrbit] } = await pool.query(
    `SELECT m.tipo FROM public.whatsapp_mensajes m
      WHERE m.contacto = $1 AND m.direccion = 'OUT' AND m.enviado_por IS NOT NULL
        AND ($4::text IS NULL OR m.phone_number_id = $4)
        AND m.ocurrido_en > now() - (CASE WHEN m.tipo = 'template'
                                          THEN ($3 || ' minutes')::interval
                                          ELSE ($2 || ' minutes')::interval END)
        AND NOT EXISTS (
          SELECT 1 FROM public.whatsapp_campana_destinos d
           WHERE d.wa_message_id = m.wa_message_id)
      ORDER BY m.ocurrido_en DESC
      LIMIT 1`,
    [contacto, PAUSA_TRAS_HUMANO_MIN, PAUSA_TRAS_PLANTILLA_MIN, phoneNumberId]
  )
  if (enOrbit) {
    return enOrbit.tipo === 'template'
      ? `se le acaba de enviar una plantilla a mano (margen de ${PAUSA_TRAS_PLANTILLA_MIN} min)`
      : 'la contestó una persona desde Orbit'
  }

  // Dos filtros, y los dos hacen falta — sin ellos esto calla al agente en
  // conversaciones que está atendiendo bien (comprobado contra prod el 13-ago,
  // donde había 7 acuses huérfanos y NINGUNO era de otro panel):
  //
  //  · `status = 'sent'` — es el instante en que un mensaje SALE. Los `read` y
  //    `delivered` no sirven: llegan cuando a la veterinaria le da por abrir el
  //    chat, y pueden ser de mensajes viejísimos. En prod había 5 `read`
  //    huérfanos de golpe, todos de mensajes NUESTROS cuyas filas se borraron
  //    al limpiar datos de prueba. Nada que ver con otro panel.
  //
  //  · posterior al ÚLTIMO ENTRANTE — lo que importa no es que alguien haya
  //    enviado algo hoy, sino que haya contestado el mensaje que el agente está
  //    a punto de responder. Un envío ANTERIOR a lo que ella escribió no la deja
  //    atendida: la deja esperando, y callarse ahí es el fallo peor de todos.
  //    Si el otro panel sigue contestando, cada mensaje nuevo trae su propio
  //    acuse y la protección se renueva sola, turno a turno.
  //
  // Sin entrante (no debería pasar aquí), `now()` hace que nada califique: ante
  // la duda el agente responde, porque un silencio no tiene quien lo note.
  //
  // No hay carrera con nuestros propios envíos: el `wamid` se guarda en cuanto
  // Meta responde al POST, y esto corre segundos después, tras la espera de
  // agrupación. Un acuse nuestro que llegue antes del INSERT deja de ser
  // huérfano en cuanto la fila existe — la condición se evalúa al vuelo.
  const { rowCount: fuera } = await pool.query(
    `SELECT 1 FROM public.whatsapp_webhook_events e
      WHERE e.event_type = 'status'
        AND e.status = 'sent'
        AND e.from_number = $1
        AND e.wa_message_id IS NOT NULL
        AND e.received_at > COALESCE(
              (SELECT max(ocurrido_en) FROM public.whatsapp_mensajes
                WHERE contacto = $1 AND direccion = 'IN'), now())
        AND NOT EXISTS (
              SELECT 1 FROM public.whatsapp_mensajes m
               WHERE m.wa_message_id = e.wa_message_id)
      LIMIT 1`,
    [contacto]
  )
  return fuera ? 'ya le respondieron desde otro panel (fuera de Orbit)' : null
}

// ─────────────────────────────────────────────────────────────────────────────
// Seguimiento del enlace de registro (migración 098)
//
// El agente mandaba el enlace y ahí se moría el hilo: no sabía si lo llenaron y
// no volvía. Es justo donde se pierde el registro, y con él la comisión de la
// veterinaria — para lo que existe esta línea.
//
// ⚠️ No se decide nada al programar: se decide AL VENCER. En quince minutos la
// clínica puede haber contestado, haberse registrado o estar hablando con un
// coordinador, y en los tres casos insistir queda mal.
// ─────────────────────────────────────────────────────────────────────────────

const SEGUIMIENTO_CADA_MS = 60_000

/**
 * Anota que hay que volver sobre esta conversación.
 *
 * `ON CONFLICT DO NOTHING` contra el índice parcial de "uno vivo por
 * conversación": si el agente manda el enlace tres veces en la misma charla, el
 * recordatorio sigue siendo uno solo.
 */
async function programarSeguimiento({ agente, contacto, phoneNumberId = null, motivo }) {
  // 0 = apagado desde la pantalla del agente, sin desplegar nada.
  const minutos = Number(agente?.seguimiento_enlace_minutos ?? 0)
  if (!minutos || !contacto) return

  await pool.query(
    `INSERT INTO public.agente_wa_seguimientos
       (agente_id, contacto, phone_number_id, motivo, programado_para)
     VALUES ($1, $2, $5, $3, now() + ($4 || ' minutes')::interval)
     ON CONFLICT DO NOTHING`,
    [agente.id, contacto, motivo, minutos, phoneNumberId || null]
  )
}

/**
 * Los que vencieron. Cada uno se vuelve a evaluar contra la realidad de AHORA,
 * y solo sale el mensaje si sigue teniendo sentido.
 *
 * ⚠️ Asume UN proceso, igual que la agrupación de mensajes: con dos réplicas,
 * las dos barrerían y el recordatorio saldría por duplicado. Hoy `orbit-backend`
 * es un contenedor único; si eso cambia, esto necesita un claim con
 * `FOR UPDATE SKIP LOCKED`.
 */
async function barrerSeguimientos() {
  const { rows } = await pool.query(
    `SELECT s.id, s.contacto, s.phone_number_id, s.creado_en, a.activo, a.seguimiento_enlace_texto
       FROM public.agente_wa_seguimientos s
       JOIN public.agente_wa a ON a.id = s.agente_id
      WHERE s.estado = 'PENDIENTE' AND s.programado_para <= now()
      ORDER BY s.programado_para
      LIMIT 20`
  )

  for (const s of rows) {
    const cerrar = (estado, desenlace) => pool.query(
      `UPDATE public.agente_wa_seguimientos
          SET estado = $2, desenlace = $3, resuelto_en = now()
        WHERE id = $1`,
      [s.id, estado, desenlace]
    ).catch(e => log(MOD, `no se pudo cerrar el seguimiento ${s.id} —`, e.message))

    try {
      if (!s.activo) { await cerrar('CANCELADO', 'el agente está apagado'); continue }

      // ¿Contestó cualquier cosa? Entonces la conversación siguió sola y el
      // recordatorio sobra.
      const { rowCount: contesto } = await pool.query(
        `SELECT 1 FROM public.whatsapp_mensajes
          WHERE contacto = $1 AND direccion = 'IN' AND ocurrido_en > $2
            AND ($3::text IS NULL OR phone_number_id = $3) LIMIT 1`,
        [s.contacto, s.creado_en, s.phone_number_id || null]
      )
      if (contesto) { await cerrar('CANCELADO', 'la veterinaria contestó'); continue }

      // ¿Ya se registró? Es el objetivo del recordatorio: preguntarle si lo
      // llenó cuando acaba de llenarlo es quedar como el que no se entera.
      // Si el número no resuelve contra ningún aliado, `aliado_id` es NULL y
      // esto no casa nunca: no se puede saber, así que no se cancela por aquí.
      const { rowCount: registro } = await pool.query(
        `SELECT 1 FROM public.solicitudes_servicio ss
          WHERE ss.created_at > $2
            AND ss.aliado_id = (SELECT aliado_id FROM public.v_whatsapp_conversaciones
                                 WHERE contacto = $1)
          LIMIT 1`,
        [s.contacto, s.creado_en]
      )
      if (registro) { await cerrar('CANCELADO', 'ya llegó su solicitud'); continue }

      const laLleva = await laLlevaUnHumano(s.contacto, s.phone_number_id || null)
      if (laLleva) { await cerrar('CANCELADO', laLleva); continue }

      const texto = String(s.seguimiento_enlace_texto || '').trim()
      if (!texto) { await cerrar('CANCELADO', 'no hay texto configurado'); continue }

      // `enviarTexto` valida la ventana de 24 h antes de llamar a Meta: si se
      // cerró (el backend estuvo caído medio día), devuelve error y aquí se
      // cancela en vez de reventar.
      const env = await enviarTexto({ contacto: s.contacto, linea: s.phone_number_id, texto, personalId: null })
        .catch(e => ({ body: { ok: false, error: e.message } }))
      if (!env.body?.ok) {
        await cerrar('CANCELADO', `no se pudo enviar: ${env.body?.error || 'desconocido'}`)
        continue
      }

      await cerrar('ENVIADO', null)
      log(MOD, `seguimiento del enlace enviado a ${s.contacto}`)
    } catch (e) {
      await cerrar('CANCELADO', `error: ${e.message}`)
      log(MOD, `seguimiento ${s.id} falló —`, e.message)
    }
  }
}

/**
 * Lo que quedó esperando mientras el agente estaba en pausa.
 *
 * 🩸 EL AGUJERO QUE ESTO TAPA: el agente es puramente REACTIVO — solo actúa
 * cuando entra un mensaje. Si en ese instante estaba apartado (una persona
 * acababa de escribir, o se envió una plantilla), ese mensaje **se perdía para
 * siempre**: al vencer la pausa no pasaba nada, se quedaba esperando el
 * siguiente. Pasó de verdad el 19-ago: una clínica escribió tres veces durante
 * una pausa y no iba a recibir respuesta nunca.
 *
 * De paso cubre otros dos casos con el mismo síntoma: un **reinicio del
 * backend** (las respuestas programadas viven en memoria y se pierden con el
 * proceso) y un webhook que Meta no consiguiera entregar.
 *
 * Los límites son lo que evita que esto se vuelva un problema:
 *
 *  · **Dentro de las 24 h.** Fuera de la ventana el agente no puede mandar
 *    texto libre, así que retomar sería fabricar un fallo.
 *  · **Más de 2 minutos de antigüedad.** Lo recién llegado ya lo está
 *    atendiendo el camino normal, que agrupa varios mensajes seguidos.
 *  · **Nada en vuelo.** Si la conversación ya está en `enEspera`, se deja.
 *  · **Un intento por conversación cada media hora.** Sin esto, un fallo al
 *    responder se reintentaría cada minuto para siempre.
 */
const REINTENTO_PENDIENTE_MS = 30 * 60_000
const TOPE_PENDIENTES_POR_BARRIDO = 5
const intentados = new Map()

async function barrerPendientes() {
  const { rows } = await pool.query(
    `SELECT u.contacto, u.id AS mensaje_id, u.wa_message_id, u.tipo, u.phone_number_id, u.ocurrido_en
       FROM (
         SELECT DISTINCT ON (m.phone_number_id, m.contacto)
                m.contacto, m.id, m.wa_message_id, m.tipo, m.phone_number_id,
                m.direccion, m.ocurrido_en
           FROM public.whatsapp_mensajes m
          WHERE m.ocurrido_en > now() - interval '24 hours'
          ORDER BY m.phone_number_id, m.contacto, m.ocurrido_en DESC, m.id DESC
       ) u
       -- El JOIN hace dos cosas: respeta la línea de corte del agente
       -- (migración 130) y deja de barrer líneas que no tienen agente encendido,
       -- que antes se recorrían enteras para descartarlas una por una después.
       JOIN public.agente_wa a
         ON a.activo AND u.phone_number_id = ANY(a.phone_number_ids)
      WHERE u.direccion = 'IN'
        AND u.ocurrido_en < now() - interval '2 minutes'
        AND (a.agente_desde IS NULL OR u.ocurrido_en >= a.agente_desde)
      ORDER BY u.ocurrido_en
      LIMIT $1`,
    [TOPE_PENDIENTES_POR_BARRIDO]
  )

  for (const p of rows) {
    const clave = claveConversacion(p.phone_number_id, p.contacto)
    if (enEspera.has(clave)) continue
    const ultimo = intentados.get(clave)
    if (ultimo && Date.now() - ultimo < REINTENTO_PENDIENTE_MS) continue

    // Las mismas compuertas que en el camino normal: si sigue en pausa o el
    // interruptor está apagado, no se toca.
    const laLleva = await laLlevaUnHumano(p.contacto, p.phone_number_id)
    if (laLleva) continue

    intentados.set(clave, Date.now())
    log(MOD, `${p.contacto}: retomando un mensaje que quedó sin contestar`)
    // Se entra por la puerta de siempre: agrupación, "escribiendo…", acuse de
    // lectura y bitácora salen gratis, y no hay una segunda forma de responder
    // que se quede atrás el día que cambie la primera.
    await responderSiAplica({
      phoneNumberId: p.phone_number_id, contacto: p.contacto,
      tipo: p.tipo, waMessageId: p.wa_message_id, mensajeId: p.mensaje_id,
      ocurridoEn: p.ocurrido_en,
    })
  }
}

let temporizadorSeguimientos = null

// ─────────────────────────────────────────────────────────────────────────────
// Mantener la caché del contexto caliente
// ─────────────────────────────────────────────────────────────────────────────
//
// 🩸 EL 64% DE LA FACTURA SON ARRANQUES EN FRÍO. Medido del 13 al 22 de agosto:
// $2,03 de $3,17 se fueron en ESCRIBIR la caché, 3 a 7 veces al día. Escribirla
// cuesta el doble que la entrada normal; leerla, la décima parte. O sea que la
// misma información vale 20 veces más según llegue en frío o en caliente.
//
// Se comprobó ANTES de construir esto, porque de ello dependía que sirviera:
//
//     T+0   escribir   escrito=6145  leido=   0
//     T+50  leer       escrito=   0  leido=6145
//     T+70  VEREDICTO  escrito=   0  leido=6145   ← seguía viva
//
// Una entrada con una hora de vida seguía caliente a los 70 minutos: **leerla
// renueva su vida**. Si no lo hiciera, esto la encarecería en vez de abaratarla
// (más escrituras, no menos) — y por eso no se montó hasta medirlo.
//
// ⚠️ SOLO SI NADIE HA ESCRITO. Un ping cuando el tráfico real ya mantuvo la
// caché viva es dinero tirado. Con esta compuerta, en un día movido casi no se
// dispara; en uno flojo —que es donde duele, porque el piso de $0,25 diarios se
// paga igual con cuatro conversaciones— hace todo el trabajo.
//
// Cuenta hecha: de ~$12 al mes a ~$7,4. Un 37%, ya descontado lo que cuestan
// los pings.

/** Menos que la hora de vida de la caché, con margen para un ping perdido. */
const CALIENTE_CADA_MS = 50 * 60_000
const CALIENTE_LATIDO_MS = 10 * 60_000

/** Fuera de esta franja no se calienta: nadie va a escribir a las 3 a.m. */
const CALIENTE_DESDE = parseInt(process.env.AGENTE_CALIENTE_DESDE || '7', 10)
const CALIENTE_HASTA = parseInt(process.env.AGENTE_CALIENTE_HASTA || '22', 10)

/** Cuándo se llamó por última vez a la API — por agente, tráfico real o ping. */
const ultimaLlamadaApi = new Map()

function horaBogota() {
  return parseInt(new Date().toLocaleString('en-US', {
    timeZone: 'America/Bogota', hour: '2-digit', hour12: false,
  }), 10)
}

async function calentarCache() {
  const h = horaBogota()
  if (h < CALIENTE_DESDE || h >= CALIENTE_HASTA) return

  const { rows: agentes } = await pool.query(
      `SELECT id, clave, nombre, categoria, objetivo, idioma, instrucciones, proveedor, modelo, effort
         FROM public.agente_wa WHERE activo AND clave <> 'REDES' ORDER BY id`
  )

  for (const agente of agentes) {
    if (Date.now() - (ultimaLlamadaApi.get(agente.id) || 0) < CALIENTE_CADA_MS) continue
    try {

    const [system, herramientas] = await Promise.all([
      construirSistema(agente), construirHerramientas(agente),
    ])
    // 🩸 EL PING TIENE QUE LLAMAR COMO LLAMA EL AGENTE, y por eso va por el
    // MISMO motor. La primera versión usaba `max_tokens: 0` de Anthropic y la
    // medición la tumbó: el razonamiento forma parte de la clave de la caché, y
    // mantenía caliente una entrada que el agente nunca usaba —coste sin ahorro
    // y sin que nada lo delatara. Con el motor por medio, esto no puede volver
    // a desalinearse: si el agente cambia de IA, el ping cambia con él.
    //
    // `maxTokens: 1` porque el 0 es incompatible con razonar. Un token de
    // salida, una cienmilésima de dólar.
    const motor = await motorDe(agente)
    const r = await motor.pensar({
      agente, system, herramientas, maxTokens: 1,
      messages: [{ role: 'user', content: '.' }],
    })
    ultimaLlamadaApi.set(agente.id, Date.now())

    const escrito = r.uso.cacheEscritura
    const leido   = r.uso.cacheLectura
    // Si SIEMPRE escribe, el prefijo no está casando y esto cuesta en vez de
    // ahorrar. Se registra de las dos formas para que se vea sin ir a buscarlo.
    registrarCosto({
      proveedor: agente.proveedor || 'ANTHROPIC', canal: 'SISTEMA', clave: agente.modelo, agenteId: agente.id,
      referencia: 'cache-caliente',
      tokensEntrada: r.uso.entrada, cacheEscritura: escrito, cacheLectura: leido,
    })
    log(MOD, `caché ${agente.clave} ${escrito ? `REESCRITA (${escrito} tok — estaba fría)` : `caliente (${leido} tok leídos)`}`)
    } catch (e) {
      // Que falle no puede afectar a nadie: es una optimización, no un servicio.
      log(MOD, `no se pudo calentar la caché de ${agente.clave} —`, e.message)
    }
  }
}

export function arrancarCacheCaliente() {
  const iv = setInterval(calentarCache, CALIENTE_LATIDO_MS)
  iv.unref?.()
  log(MOD, `caché caliente: latido cada ${CALIENTE_LATIDO_MS / 60000} min, `
    + `ping si nadie escribe en ${CALIENTE_CADA_MS / 60000} min (${CALIENTE_DESDE}-${CALIENTE_HASTA}h Bogotá)`)
  // El primero, en cuanto arranca: tras un despliegue la caché siempre está fría.
  setTimeout(calentarCache, 20_000).unref?.()
}

/** Lo arranca `index.js`. Idempotente: dos llamadas no dan dos barridos. */
export function arrancarSeguimientos() {
  if (temporizadorSeguimientos) return
  temporizadorSeguimientos = setInterval(
    () => barrerSeguimientos().catch(e => log(MOD, 'barrido de seguimientos falló —', e.message)),
    SEGUIMIENTO_CADA_MS
  )
  temporizadorSeguimientos.unref?.()
  log(MOD, `seguimiento del enlace: barrido cada ${SEGUIMIENTO_CADA_MS / 1000}s`)

  const pendientes = setInterval(
    () => barrerPendientes().catch(e => log(MOD, 'barrido de pendientes falló —', e.message)),
    SEGUIMIENTO_CADA_MS
  )
  pendientes.unref?.()
  log(MOD, `mensajes sin contestar: barrido cada ${SEGUIMIENTO_CADA_MS / 1000}s`)
}

/** Cómo se llama en cristiano lo que llegó, para el aviso y la etiqueta. */
function nombrarTipos(tipos) {
  const NOMBRES = {
    audio: 'una nota de voz', voice: 'una nota de voz',
    image: 'una imagen', sticker: 'un sticker', video: 'un video',
    document: 'un documento', location: 'una ubicación', contacts: 'un contacto',
  }
  const vistos = [...new Set(tipos.map(t => NOMBRES[t] || 'un archivo'))]
  if (vistos.length === 1) return vistos[0]
  return vistos.slice(0, -1).join(', ') + ' y ' + vistos[vistos.length - 1]
}

/**
 * Lo que se le responde a la veterinaria cuando manda algo que el agente no
 * puede leer. Decir la verdad —"no puedo oírlo"— es mejor que el silencio y
 * mejor que fingir que se entendió.
 */
function acuseDeAdjunto(tipos) {
  const soloVoz = tipos.every(t => t === 'audio' || t === 'voice')
  const que = nombrarTipos(tipos)
  // Sin pronombre de vuelta: "una imagen… no puedo abrirlo" y "un documento… no
  // puedo abrirla" salían mal según lo que llegara. La frase se corta antes.
  return soloVoz
    ? `Recibí ${que}. Por aquí no puedo escucharla, así que ya queda avisado el equipo y te responden `
      + 'en seguida. Si prefieres, escríbeme por texto lo que necesitas y seguimos al momento.'
    : `Recibí ${que}. Por aquí no puedo abrir archivos, así que ya queda avisado el equipo y te responden `
      + 'en seguida. Si prefieres, cuéntame por texto lo que necesitas y seguimos al momento.'
}

/**
 * Marca la conversación para que aparezca en Novedades de la bandeja.
 *
 * Es la diferencia entre "el agente falló" y "una veterinaria se quedó
 * esperando y nadie se enteró". Nunca lanza: si hasta esto falla, al menos
 * queda en el log.
 */
async function avisarQueQuedoSinRespuesta(contacto, motivo, phoneNumberId = null) {
  try {
    const r = await etiquetar({
      contacto, linea: phoneNumberId, clave: 'FALLO_AGENTE', origen: 'AGENTE',
      motivo: String(motivo || '').slice(0, 300),
    })
    // `etiquetar` devuelve el error en el cuerpo en vez de lanzarlo: si la
    // etiqueta no existiera, el `try` pasaría limpio y el aviso se perdería sin
    // una sola línea de log. Justo lo que este aviso viene a evitar.
    if (!r.body?.ok) {
      log(MOD, `NO SE PUDO AVISAR del fallo de ${contacto} —`, r.body?.error, '— motivo original:', motivo)
      return
    }
    log(MOD, `${contacto} marcado para coordinación — ${motivo}`)
  } catch (e) {
    log(MOD, 'no se pudo marcar el fallo de', contacto, '—', e.message)
  }
}

/**
 * Una respuesta completa: arma contexto, llama a Claude, ejecuta herramientas
 * si las pide y devuelve el texto final. Deja rastro en la bitácora pase lo
 * que pase — sin eso no hay forma de ajustar el contexto con evidencia.
 */
/**
 * Qué habría contestado OTRO modelo en este mismo turno.
 *
 * Existe para decidir con evidencia si un agente puede bajar de modelo. La
 * comparación tiene que hacerse sobre la conversación real, con su contexto
 * real, en el momento real: probarlo en el banco con mensajes inventados ya dio
 * dos veces la conclusión equivocada.
 *
 * 🩸 NO EJECUTA NADA, y esa es toda su seguridad. Una sola pasada al modelo; se
 * guarda el texto y QUÉ herramientas pidió, y ahí termina. Si ejecutara,
 * `enviar_material` y `enviar_plantilla` le mandarían mensajes de verdad a las
 * clínicas: una prueba que le escribe a los clientes no es una prueba.
 *
 * Y para lo que hay que decidir, con la petición basta. La pregunta es si el
 * candidato pide `registrar_solicitud` sin verificar antes que quien escribe es
 * una clínica — y eso se ve en que la pida, no en ejecutarla.
 *
 * Se paga una llamada extra por turno mientras dure la prueba. En Haiku son
 * céntimos; se apaga poniendo `sombra_modelo` en NULL.
 */
async function compararEnSombra({ agente, contacto, phoneNumberId, entrada, system, herramientas, messages, textoReal, herramientasReal }) {
  const sombra = { ...agente, modelo: agente.sombra_modelo, effort: agente.sombra_effort || agente.effort }
  let texto = null, pedidas = [], error = null, tokIn = 0, tokOut = 0
  try {
    const motor = await motorDe(sombra)
    const r = await motor.pensar({ agente: sombra, system, messages, herramientas, maxTokens: 2048 })
    texto = r.texto || null
    pedidas = (r.llamadas || []).map(b => b.nombre)
    tokIn = (r.uso?.entrada || 0) + (r.uso?.cacheEscritura || 0) + (r.uso?.cacheLectura || 0)
    tokOut = r.uso?.salida || 0
  } catch (e) {
    error = e.message
  }
  await pool.query(
    `INSERT INTO public.agente_wa_sombra
       (agente_id, contacto, phone_number_id, entrada, modelo_real, texto_real, herramientas_real,
        modelo_sombra, texto_sombra, herramientas_sombra, tokens_entrada, tokens_salida, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,$13)`,
    [agente.id, contacto, phoneNumberId, entrada, agente.modelo, textoReal,
     JSON.stringify(herramientasReal || []), sombra.modelo, texto,
     JSON.stringify(pedidas), tokIn, tokOut, error]
  )
  log(MOD, `sombra ${sombra.modelo} en ${contacto}: ${error ? 'ERROR ' + error : (pedidas.join(',') || 'sin herramientas')}`)
}

export async function ejecutar({ agente, contacto, phoneNumberId = null, origen = 'PRUEBA', mensajePrueba = null, pendientesDesde = null, contextoDe = null }) {
  const inicio = Date.now()
  const usadas = []
  const etiquetas = []
  const textos = []
  let entrada = mensajePrueba
  let salida = null
  let tokIn = 0, tokOut = 0, fallo = null
  const cache = { creados: 0, leidos: 0 }
  // Los tokens de entrada QUE NO VINIERON DE LA CACHE, aparte. `tokIn` los
  // agrupa todos para la bitacora, pero para el dinero hay que separarlos: la
  // entrada normal, la escritura de cache y la lectura de cache tienen tres
  // precios distintos, y entre el mas caro y el mas barato hay 20 veces.
  let entradaFresca = 0
  let contextoFamilia = null
  // Si este turno pasó la conversación al otro agente (migración 182).
  let traspaso = null
  // Si una herramienta ya le escribió a la persona y no hay nada más que decir
  // (derivar_familia manda su mensaje con el botón, migración 184).
  let enviado = false

  try {
    const [system, herramientas] = await Promise.all([
      construirSistema(agente), construirHerramientas(agente),
    ])
    let hastaId = 0
    let messages
    if (mensajePrueba) {
      messages = [{ role: 'user', content: mensajePrueba }]
    } else {
      const hist = await construirHistorial(
        contacto, phoneNumberId, pendientesDesde, agente.memoria_mensajes || HISTORIAL
      )
      messages = hist.mensajes
      hastaId = hist.hastaId
    }

    // Sin nada nuevo del otro lado no hay a qué responder. NO es un fallo: no se
    // reintenta y no se etiqueta. Distinguirlo importa — marcarlo como fallo
    // llenaría Novedades de conversaciones que están perfectamente atendidas.
    if (!messages.length) return { texto: null, nadaQueResponder: true, hastaId }
    // `entrada` se calcula ANTES de pegar la nota del servidor: la bitácora debe
    // guardar lo que escribió la veterinaria, no lo que le susurramos al modelo.
    if (!entrada) entrada = textoDe(messages[messages.length - 1]?.content)

    // Una solicitud humana explícita termina aquí: se etiqueta y se entrega el
    // teléfono correcto de Familias sin gastar una llamada al modelo ni correr
    // el riesgo de que haga más preguntas.
    if (agente.clave === 'FAMILIAS' && pideAsesorDirecto(entrada)) {
      if (!mensajePrueba) {
        const r = await clasificarConversacion({
          entrada: { etiqueta: 'FAM_ASESOR', motivo: 'Solicitó atención de una persona' },
          contacto, phoneNumberId, agenteId: agente.id,
        })
        usadas.push('clasificar_conversacion')
        if (r.ok) etiquetas.push({ clave: 'FAM_ASESOR', motivo: 'Solicitó atención de una persona' })
      }
      salida = 'Claro. Dejo tu conversación al equipo para que un asesor continúe contigo. Si prefieres atención inmediata, puedes llamar al *310 780 2868*.'
      return { texto: salida, tokensEntrada: 0, tokensSalida: 0, herramientas: usadas, cache, hastaId }
    }

    // Lo que el servidor sabe de este número. Va pegado al último turno del
    // usuario, marcado como sistema para que el modelo no lo confunda con algo
    // que dijo la clínica.
    // `contextoDe` también aquí, por la misma razón que en FAMILIAS: sin él, un
    // ensayo compara modelos a ciegas. Comparé Sonnet y Haiku con "me ayuda
    // registrando el servicio" y saqué la conclusión equivocada — Sonnet
    // verificaba y Haiku no, pero es que NINGUNO sabía si el número era de una
    // clínica registrada, que es justo lo que decide si hay que verificar.
    if ((!mensajePrueba || contextoDe) && agente.categoria === 'VENTAS') {
      const p = await prospectoAbiertoPorNumero(contextoDe || contacto).catch(() => null)
      const nota = contextoProspectoParaAgente(p)
        || await contextoAliadaParaVentas(phoneNumberId, String(contextoDe || contacto).replace(/\D/g, '')).catch(() => null)
      if (nota) {
        const ultimo = messages[messages.length - 1]
        ultimo.content = [...aBloques(ultimo.content), { type: 'text', text: `<sistema>${nota}</sistema>` }]
      }
    }
    if ((!mensajePrueba || contextoDe) && agente.clave === 'VETERINARIAS') {
      const nota = await contextoDeLaConversacion(contextoDe || contacto, phoneNumberId).catch(() => null)
      if (nota) {
        const ultimo = messages[messages.length - 1]
        ultimo.content = [
          ...aBloques(ultimo.content),
          { type: 'text', text: `<sistema>${nota}</sistema>` },
        ]
      }
    }
    // `contextoDe` permite ENSAYAR con el contexto real de un número sin tocar
    // su conversación: las herramientas siguen corriendo contra `contacto`
    // ('PRUEBA'), así que no se etiqueta ni se le escribe a nadie. Es la única
    // forma de ver cómo responde ante una familia con dos portales abiertos sin
    // usar de conejillo de indias a una familia de verdad.
    if ((!mensajePrueba || contextoDe) && agente.clave === 'FAMILIAS') {
      const nota = await contextoDeLaFamilia(contextoDe || contacto, phoneNumberId).catch(e => {
        log(MOD, `no se pudo construir contexto familiar de ${contacto} —`, e.message)
        return null
      })
      if (nota) {
        contextoFamilia = nota
        const ultimo = messages[messages.length - 1]
        ultimo.content = [
          ...aBloques(ultimo.content),
          { type: 'text', text: `<sistema>${nota}</sistema>` },
        ]
      }
    }

    // Con qué IA piensa este agente. Se resuelve UNA vez por ejecución: dentro
    // del bucle sería cargar el mismo módulo en cada vuelta.
    const motor = await motorDe(agente)

    // Copia del contexto ANTES de que el bucle lo mute con las llamadas a
    // herramientas. La sombra tiene que ver exactamente lo mismo que vio el
    // modelo de producción en su primera vuelta — si no, no se están comparando
    // los modelos, se están comparando dos contextos distintos.
    const messagesSombra = agente.sombra_modelo ? messages.slice() : null

    let respuesta
    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
      // El motor lo dice el agente (migración 112). El resto de este bucle no
      // sabe con qué IA está hablando: la traducción vive en `motores/`.
      respuesta = await motor.pensar({ agente, system, messages, herramientas, maxTokens: 2048 })
      // El tráfico real también mantiene viva la caché: si una clínica escribió
      // hace diez minutos, el ping de mantenimiento sobra. Ver `calentarCache`.
      ultimaLlamadaApi.set(agente.id, Date.now())

      // El consumo llega ya normalizado, se llame como se llame en cada API.
      const u = respuesta.uso
      tokIn  += u.entrada + u.cacheEscritura + u.cacheLectura
      tokOut += u.salida
      cache.creados += u.cacheEscritura
      cache.leidos  += u.cacheLectura
      entradaFresca += u.entrada

      // El texto se acumula VUELTA A VUELTA, no se lee al final: el modelo habla
      // mientras usa herramientas y la última vuelta suele venir vacía porque ya
      // lo dijo todo. Leyendo solo la última se perdía el mensaje entero —
      // incluido el enlace que acababa de pedir. Se veía como "no responde".
      if (respuesta.texto) textos.push(respuesta.texto)

      if (!motor.pidioHerramientas(respuesta)) break

      // Lo que dijo el modelo viaja de vuelta tal cual lo devolvió su motor:
      // reconstruirlo rompe el emparejamiento entre lo que pidió y lo que se le
      // contesta, y la API lo rechaza.
      messages.push(motor.mensajeAsistente(respuesta))

      const resultados = []
      for (const bloque of respuesta.llamadas) {
        usadas.push(bloque.nombre)
        let out
        try {
          if (bloque.nombre === 'enviar_enlace_registro') {
            out = await enviarEnlaceRegistro({ contacto, phoneNumberId })
            // Una clínica que no está registrada y pide el enlace es un
            // PROSPECTO: entra al embudo del CRM para que comercial la siga.
            // Si ya estaba, `crearProspecto` responde 409 y no pasa nada.
            if (out.tipo === 'AFILIACION' && !mensajePrueba) {
              prospectoDesdeWhatsapp(contacto, phoneNumberId).catch(e => log(MOD, 'no se pudo crear el prospecto —', e.message))
            }
            if (out.tipo === 'ESCALAR') {
              await clasificarConversacion({
                entrada: { etiqueta: 'CONVENIO', motivo: 'Clínica no habilitada: pidió registrar y no se le pudo dar enlace' },
                contacto, phoneNumberId, agenteId: agente.id,
              }).catch(() => {})
            } else {
              // Mandar el enlace y no volver nunca es donde se pierde el
              // registro: la clínica lo deja para luego y nadie pregunta más.
              // Se programa la vuelta; al vencer se decide si todavía tiene
              // sentido. Nunca lanza: que falle el recordatorio no puede
              // tumbar la respuesta que la vet está esperando.
              await programarSeguimiento({ agente, contacto, phoneNumberId, motivo: 'ENLACE_REGISTRO' })
                .catch(e => log(MOD, 'no se pudo programar el seguimiento —', e.message))
            }
          } else if (bloque.nombre === 'registrar_solicitud') {
            out = await registrarSolicitud({ entrada: bloque.entrada, agente, contacto, phoneNumberId })
            // La solicitud tiene su propia etiqueta: si el agente no la pone, la
            // conversación que MÁS importa quedaría fuera del tablero.
            if (out.ok) await clasificarConversacion({
              entrada: { etiqueta: 'SOLICITUD' }, contacto, phoneNumberId, agenteId: agente.id,
            }).catch(() => {})
          } else if (bloque.nombre === 'consultar_tarifas') {
            out = await consultarTarifas({ entrada: bloque.entrada })
          } else if (bloque.nombre === 'pasar_a_comercial' || bloque.nombre === 'devolver_a_operacion') {
            if (mensajePrueba) {
              out = { ok: true, nota: 'Ensayo: en la línea real, el otro agente respondería este mensaje.' }
            } else if (bloque.nombre === 'pasar_a_comercial') {
              const { rows: [d] } = await pool.query(
                `SELECT id FROM public.agente_wa WHERE activo AND delegado_de = $1 ORDER BY id LIMIT 1`, [agente.id])
              out = await pasarAComercial({
                phoneNumberId, contacto, desdeAgenteId: agente.id, haciaAgenteId: d?.id || null,
                motivo: bloque.entrada?.motivo,
              })
            } else {
              out = await devolverAOperacion({ phoneNumberId, contacto, motivo: bloque.entrada?.motivo })
            }
            if (out.ok && !mensajePrueba) traspaso = bloque.nombre
          } else if (bloque.nombre === 'derivar_familia') {
            out = mensajePrueba
              ? { ok: true, enlace: 'https://wa.me/573193585508?text=Hola', nota: 'Ensayo: en la línea real se marcaría la conversación como PARTICULAR.' }
              : await derivarFamilia({ phoneNumberId, contacto, entrada: bloque.entrada || {} })
            if (out.enviado) enviado = true
          } else if (bloque.nombre === 'reportar_reclamo') {
            out = mensajePrueba
              ? { ok: true, nota: 'Ensayo: en la línea real se abriría un ticket y una alerta.' }
              : await reportarReclamo({ contacto, entrada: bloque.entrada || {} })
          } else if (bloque.nombre === 'registrar_interes_comercial') {
            // En un ensayo ('PRUEBA') no se escribe en el CRM: el número no existe.
            out = mensajePrueba
              ? { ok: true, nota: 'Ensayo: no se registró nada en el CRM.' }
              : await registrarInteresDesdeAgente({ contacto, entrada: bloque.entrada || {} })
          } else if (bloque.nombre === 'enviar_interactivo') {
            // OJO: esta herramienta ENVÍA de verdad, no devuelve texto para que
            // el modelo lo incluya. Por eso el resultado se lo dice explícito:
            // si no, remata repitiendo por escrito lo que la vet acaba de
            // recibir como botones.
            out = await enviarInteractivo({
              contacto, linea: phoneNumberId, clave: bloque.entrada?.clave,
              agenteId: agente.id, personalId: null, enviarSobre,
            }).then(r => r.body?.ok
              ? { ok: true, enviado: bloque.entrada?.clave,
                  nota: 'Ya le llegó. NO repitas su contenido ni lo describas: solo sigue la conversación si hace falta.' }
              : { ok: false, error: r.body?.error || 'No se pudo enviar' })
          } else if (bloque.nombre === 'enviar_material') {
            // Como el interactivo: ENVÍA de verdad. El archivo ya le llegó, así
            // que anunciarlo ("te lo mando en seguida") sería anunciar algo que
            // la clínica ya tiene en pantalla.
            out = await enviarMaterial({
              contacto, linea: phoneNumberId, clave: bloque.entrada?.clave,
              agenteId: agente.id, personalId: null, enviarSobre,
            }).then(r => {
              if (r.body?.ok) {
                return { ok: true, enviado: bloque.entrada?.clave,
                  nota: 'El archivo YA le llegó. No digas que se lo vas a mandar: confírmalo en pasado, en una línea, y sigue.' }
              }
              // El detalle técnico se queda en el log y NO se le da al modelo:
              // probándolo, le repetía el error a la clínica tal cual ("me da un
              // error con el contacto"), que no le dice nada y suena a roto.
              log(MOD, `no se pudo mandar ${bloque.entrada?.clave} a ${contacto} —`, r.body?.error)
              return { ok: false, error: 'No se pudo enviar el archivo.',
                nota: 'No expliques el fallo ni lo cites: dile que se lo hace llegar coordinación, y etiqueta la conversación.' }
            })
          } else if (bloque.nombre === 'enviar_plantilla') {
            const permitidas = await catalogoPlantillasParaAgente(agente.id)
            const elegida = permitidas.find(p => p.clave === bloque.entrada?.clave)
            if (!elegida) {
              out = { ok: false, error: 'Esa plantilla no está autorizada para este agente.' }
            } else {
              const valores = bloque.entrada?.valores && typeof bloque.entrada.valores === 'object'
                && !Array.isArray(bloque.entrada.valores) ? bloque.entrada.valores : {}
              const r = await enviarPlantillaAprobada({
                contacto, nombre: elegida.plantilla, idioma: elegida.idioma,
                valores, agenteId: agente.id, personalId: null,
              })
              out = r.body?.ok
                ? { ok: true, enviado: elegida.clave,
                    nota: 'La plantilla o carrusel YA le llegó. No repitas las tarjetas en texto.' }
                : { ok: false, error: r.body?.error || 'No se pudo enviar la plantilla.' }
            }
          } else if (bloque.nombre === 'clasificar_conversacion') {
            out = await clasificarConversacion({
              entrada: bloque.entrada, contacto, phoneNumberId, agenteId: agente.id,
            })
            // Se guarda en la bitácora, no solo en la conversación: la etiqueta
            // de la conversación es única y se pisa, y lo que hace falta para
            // aprender es el HISTORIAL de lo que no supo responder.
            if (out.ok) etiquetas.push({ clave: bloque.entrada?.etiqueta, motivo: bloque.entrada?.motivo || null })
          } else {
            out = { ok: false, error: `Herramienta desconocida: ${bloque.nombre}` }
          }
        } catch (e) {
          log(MOD, `herramienta ${bloque.nombre} falló —`, e.message)
          out = { ok: false, error: 'No se pudo registrar. Dile que lo hará una persona del equipo.' }
        }
        resultados.push({
          id: bloque.id,
          contenido: JSON.stringify(out),
          error: !out.ok,
        })
      }
      messages.push(motor.mensajeResultados(resultados))

      // La conversación cambió de agente: este no dice nada más. El que la
      // recibe responde el MISMO mensaje (lo hace `responder`).
      if (traspaso) break
      // Ya le llegó el mensaje completo: otra vuelta solo podría repetirlo.
      if (enviado) break

      // Si la vuelta SOLO hizo TRÁMITE, no hay nada que devolverle al modelo y
      // la vuelta siguiente costaría un contexto entero (18.000 tokens) para
      // devolver un texto vacío — o peor.
      //
      // Etiquetar es papeleo interno que la veterinaria no ve. Darle otro turno
      // es justo lo que producía el mensaje que dice DOS VECES lo mismo: el
      // modelo escribe su respuesta, etiqueta, y en la vuelta siguiente remata
      // ("ya quedó marcado para que coordinación…"). Medido el 13-ago: pasaba en
      // 3 de cada 4 respuestas que escalaban.
      //
      // Mandar un material o un interactivo es lo mismo: el archivo YA le llegó,
      // y el resultado de la herramienta le dice explícitamente que no lo repita.
      // Lo único que puede hacer con otro turno es desobedecer eso.
      //
      // ⚠️ Las que NO son de trámite se quedan fuera a propósito:
      // `enviar_enlace_registro` devuelve el enlace que hay que PEGAR, y
      // `registrar_solicitud` puede responder "te falta el peso". En las dos, el
      // turno siguiente es donde está la respuesta de verdad.
      //
      // Se exige `textos.length`: si hizo trámite SIN haber dicho nada todavía,
      // el turno extra es lo único que puede producir la respuesta — cortar ahí
      // dejaría a la vet sin contestación, que es peor que gastar una vuelta.
      const soloTramite = respuesta.llamadas.every(l => DE_TRAMITE.has(l.nombre))
      if (soloTramite && textos.length) break
    }

    // Con el botón de atención al cliente ya enviado, su propio mensaje ES la
    // respuesta: un texto aparte la duplicaría.
    salida = enviado ? null : (textos.join('\n\n').trim() || null)
    if (agente.clave === 'FAMILIAS' && salida) {
      const protegida = protegerSalidaFamilias(salida, contextoFamilia)
      salida = protegida.texto
      if (protegida.corregida) log(MOD, `${contacto}: salida de Familias corregida por barrera operativa`)
      if (protegida.escalar && !mensajePrueba) {
        const r = await clasificarConversacion({
          entrada: { etiqueta: 'FAM_ASESOR', motivo: 'El agente no pudo determinar un portal único y seguro' },
          contacto, phoneNumberId, agenteId: agente.id,
        }).catch(() => null)
        if (!usadas.includes('clasificar_conversacion')) usadas.push('clasificar_conversacion')
        if (r?.ok) etiquetas.push({ clave: 'FAM_ASESOR', motivo: 'Portal ambiguo o no verificable' })
      }
    }

    // La sombra va al final y SIN await: la clínica no espera ni un segundo por
    // una prueba, y si falla no puede tumbar una respuesta que ya está lista.
    if (messagesSombra && origen === 'WHATSAPP') {
      compararEnSombra({
        agente, contacto, phoneNumberId, entrada, system, herramientas,
        messages: messagesSombra, textoReal: salida, herramientasReal: usadas,
      }).catch(e => log(MOD, 'sombra: no se pudo comparar —', e.message))
    }

    return { texto: salida, tokensEntrada: tokIn, tokensSalida: tokOut, herramientas: usadas, cache, hastaId, traspaso, enviado }
  } catch (e) {
    fallo = e.message
    log(MOD, 'ERROR ejecutando —', e.message)
    return { texto: null, error: e.message }
  } finally {
    await pool.query(
      `INSERT INTO public.agente_wa_ejecuciones
         (agente_id, contacto, phone_number_id, origen, entrada, salida,
          herramientas, tokens_entrada, tokens_salida, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)`,
      [
        agente.id, contacto, phoneNumberId, origen,
        entrada ? String(entrada).slice(0, 4000) : null,
        salida  ? String(salida).slice(0, 4000)  : null,
        JSON.stringify({ usadas, etiquetas, ms: Date.now() - inicio, cache }),
        tokIn, tokOut, fallo,
      ]
    ).catch(e => log(MOD, 'no se pudo escribir la bitácora —', e.message))

    // El libro de cuentas (migración 108). Va aparte de la bitácora y con su
    // propio manejo de errores: son dos cosas distintas y ninguna de las dos
    // puede impedir que la clínica reciba su respuesta.
    registrarCosto({
      proveedor: agente.proveedor || 'ANTHROPIC',
      canal: origen === 'PRUEBA' ? 'PRUEBA' : 'CHAT',
      clave: agente.modelo,
      agenteId: agente.id,
      referencia: contacto,
      tokensEntrada: entradaFresca,
      tokensSalida: tokOut,
      cacheEscritura: cache.creados,
      cacheLectura: cache.leidos,
      detalle: { vueltas: usadas.length, ms: Date.now() - inicio, error: fallo || undefined },
    })
  }
}

/** Prueba desde la pantalla: no envía nada por WhatsApp. */
export async function probar({ clave = 'VETERINARIAS', mensaje, contextoDe = null, linea = null }) {
  if (!mensaje?.trim()) return { status: 400, body: { ok: false, error: 'Escribe un mensaje de prueba' } }

  const { rows } = await pool.query(
    `SELECT id, clave, nombre, categoria, objetivo, idioma, instrucciones,
            proveedor, modelo, effort, max_turnos, memoria_mensajes
       FROM public.agente_wa WHERE clave = $1`, [clave]
  )
  if (!rows.length) return { status: 404, body: { ok: false, error: 'No existe el agente' } }

  // A propósito NO se comprueba `activo`: probar es justo lo que se hace antes
  // de encenderlo.
  const r = await ejecutar({
    agente: rows[0], contacto: 'PRUEBA', origen: 'PRUEBA', mensajePrueba: mensaje,
    contextoDe, phoneNumberId: linea,
  })
  if (r.error) return { status: 502, body: { ok: false, error: r.error } }
  return { status: 200, body: { ok: true, respuesta: r.texto, ...r } }
}
