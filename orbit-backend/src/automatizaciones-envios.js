// Seguimiento REAL de las automatizaciones: contacto por contacto.
//
// Pedido de David el 2026-09-18: el tablero de /automatizaciones contaba, pero
// no dejaba ver a QUIÉN le llegó, a quién no, y a quién le falló — ni hacer
// nada al respecto. Esto es la segunda mitad: la lista de contactos de cada
// flujo, con el acuse de Meta cruzado, y el botón de relanzar.
//
// Tres decisiones que conviene tener claras antes de tocar esto:
//
// 1. "Le llegó" NO es "se envió". Cada flujo guarda el wamid del mensaje y
//    `whatsapp_mensajes` recibe los acuses del webhook (sent → delivered →
//    read, o failed). Aquí se cruzan: un ENVIADO con acuse `failed` es un
//    contacto que NO recibió nada aunque la tabla del flujo diga que sí.
//    Cuando el wamid no existe (envío por GHL, registro manual, wa.me) el acuse
//    queda en NULL y la pantalla lo dice: "sin acuse".
//
// 2. Relanzar reutiliza la función de envío de CADA flujo, nunca manda por su
//    cuenta: así respeta las mismas reglas (plantilla, número vigente, candados
//    anti-duplicado). Lo único que hace aparte es DESTRABAR la fila cuando el
//    candado se quedó cerrado por un fallo (una reclama sin soltar, un ENVIANDO
//    huérfano, un ENVIADO cuyo acuse dice `failed`).
//
// 3. Un ENVIADO con acuse bueno (delivered/read) NO se relanza desde aquí: eso
//    sería mandarle dos veces lo mismo a una familia en duelo. Si de verdad hace
//    falta, cada módulo tiene su propio reenvío con motivo.
//
// Todo el filtrado va en SQL con LIMIT: estas tablas pasan de mil filas.
import { pool, log } from './db.js'
import { forzarContacto } from './seguimiento-imagenes.js'
import { enviarSolicitud } from './imagenes.js'
import { avisarVetRecogida } from './recogidas-aviso.js'
import { avisarTecnicoAsignado } from './aviso-tecnico.js'
import { enviarAvisoPlanta } from './plantas.js'
import { enviarAvisoMitad } from './mitad-compostaje.js'
import { enviarEncuesta } from './encuesta-entrega.js'
import { enviarCondolencia } from './condolencias.js'
import { enviarOferta } from './oferta-posterior.js'
import { enviarAvisoTiempos } from './aviso-tiempos.js'
import { enviarAvisoCapsula, revisarRelanzamiento } from './aviso-capsula.js'
import { relanzarAvisoSeguimiento } from './seguimiento-recordatorios.js'
import { enviarAutomatico } from './digitales.js'
import { enviarReporte } from './grupales.js'
import { enviarCertificadoIndividual } from './certificados-auto.js'
import { explicarErrorWa } from './errores-wa.js'

const TOPE_FILAS = 400

/** Nombre a mostrar del dueño, una sola vez para todos los flujos. */
const PROPIETARIO = `TRIM(COALESCE(c.nombre,'') || ' ' || COALESCE(c.apellido,''))`

/**
 * Cada flujo se traduce a la MISMA forma de fila:
 *   id, servicio_id, fecha, estado (ENVIADO|ERROR|PENDIENTE|ENVIANDO|CANCELADO),
 *   error, intentos, mascota, destinatario, destino, wamid, detalle, extra (jsonb)
 * `extra` lleva lo que el relanzamiento necesita (solicitud_id + numero, etc.).
 *
 * Son constantes del código: nada del usuario se interpola aquí.
 */
const FUENTES = {
  // Primer contacto (migr. 263). `cerrado`: ya no hay nada que repetir — la familia
  // respondió, se canceló, o la cadena de contacto ya va por otro número.
  imagenes_contacto1: `
    SELECT ct.id, ct.servicio_id,
           COALESCE(ct.enviado_en, ct.updated_at) AS fecha,
           ct.estado, ct.ultimo_error AS error, sol.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(ct.whatsapp_destino, c.whatsapp) AS destino,
           ct.message_id AS wamid, ct.estado_meta AS acuse_propio,
           (CASE WHEN ct.automatico THEN 'Automático' ELSE 'Enviado por una persona' END) AS detalle,
           jsonb_build_object('solicitud_id', ct.solicitud_id, 'updated_at', ct.updated_at,
             'cerrado', sol.estado NOT IN ('POR_VALIDAR', 'ENVIADO', 'ERROR')
               OR s.fecha_imagenes_recibidas IS NOT NULL
               OR EXISTS (SELECT 1 FROM public.solicitud_imagenes_cadena k
                           WHERE k.solicitud_id = ct.solicitud_id AND k.estado IN ('ENVIANDO', 'ENVIADO', 'LLEGO'))) AS extra
      FROM public.solicitud_imagenes_contactos ct
      JOIN public.solicitudes_imagenes sol ON sol.id = ct.solicitud_id
      JOIN public.servicios s     ON s.id = ct.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE ct.numero = 1`,

  imagenes: `
    SELECT ct.id, ct.servicio_id,
           COALESCE(ct.enviado_en, ct.updated_at) AS fecha,
           ct.estado, ct.ultimo_error AS error, NULL::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(ct.whatsapp_destino, c.whatsapp) AS destino,
           ct.message_id AS wamid, ct.estado_meta AS acuse_propio,
           (ct.numero::text || 'º contacto' || CASE WHEN ct.automatico THEN '' ELSE ' · forzado' END) AS detalle,
           jsonb_build_object('solicitud_id', ct.solicitud_id, 'numero', ct.numero, 'updated_at', ct.updated_at) AS extra
      FROM public.solicitud_imagenes_contactos ct
      JOIN public.servicios s     ON s.id = ct.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE ct.numero >= 2`,

  // Cadena de contacto (migr. 186): cada paso es una fila. El PRINCIPAL es el
  // fallo que la arrancó; COORDINACION y SIN_PLANTILLA quedan en manos de una
  // persona (PENDIENTE).
  cadena_imagenes: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.enviado_en, k.created_at) AS fecha,
           CASE WHEN k.canal = 'PRINCIPAL' THEN 'ERROR'
                WHEN k.estado IN ('ENVIADO', 'LLEGO') THEN 'ENVIADO'
                WHEN k.estado = 'ERROR' THEN 'ERROR'
                WHEN k.estado = 'ENVIANDO' THEN 'ENVIANDO'
                ELSE 'PENDIENTE' END AS estado,
           COALESCE(k.ultimo_error, k.disparo_error) AS error, NULL::int AS intentos,
           m.nombre AS mascota,
           CASE k.canal WHEN 'VETERINARIA' THEN a.nombre ELSE ${PROPIETARIO} END AS destinatario,
           NULLIF(k.destino, '') AS destino,
           COALESCE(k.message_id, k.disparo_message_id) AS wamid, NULL::text AS acuse_propio,
           CASE k.canal WHEN 'PRINCIPAL' THEN 'No llegó al número principal'
                        WHEN 'CLIENTE_ALTERNO' THEN 'Otro número del cliente'
                        WHEN 'VETERINARIA' THEN CASE WHEN k.estado = 'SIN_PLANTILLA'
                             THEN 'Veterinaria · falta plantilla: escribirle a mano' ELSE 'Apoyo de la veterinaria' END
                        ELSE 'Coordinación: llamar a la familia' END AS detalle,
           jsonb_build_object('solicitud_id', k.solicitud_id, 'canal', k.canal) AS extra
      FROM public.solicitud_imagenes_cadena k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
      LEFT JOIN public.aliados a  ON a.id_aliado = s.aliado_origen_id`,

  // No hay tabla propia: el estado se deduce de dos columnas de `recogidas`.
  // PENDIENTE = el técnico ya está en ruta hacia una clínica y no hay aviso ni error.
  aviso_vet: `
    SELECT r.id, r.servicio_id,
           COALESCE(r.aviso_vet_enviado_en, r.created_at) AS fecha,
           CASE WHEN r.aviso_vet_enviado_en IS NOT NULL THEN 'ENVIADO'
                WHEN r.aviso_vet_error IS NOT NULL THEN 'ERROR'
                ELSE 'PENDIENTE' END AS estado,
           r.aviso_vet_error AS error, NULL::int AS intentos,
           m.nombre AS mascota, a.nombre AS destinatario,
           COALESCE(r.aviso_vet_destino, a.whatsapp) AS destino,
           r.aviso_vet_mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Técnico: ' || COALESCE(t.nombre, '—')
             || CASE WHEN r.hora_programada IS NOT NULL THEN ' · ' || LEFT(r.hora_programada::text, 5) ELSE '' END) AS detalle,
           jsonb_build_object('enviado_en', r.aviso_vet_enviado_en) AS extra
      FROM public.recogidas r
      JOIN public.servicios s     ON s.id = r.servicio_id
      LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
      LEFT JOIN public.aliados a  ON a.id_aliado = s.aliado_origen_id
      LEFT JOIN public.personal t ON t.id = s.tecnico_id
     WHERE r.tipo_lugar = 'CLINICA_ALIADA'
       AND (r.aviso_vet_enviado_en IS NOT NULL OR r.aviso_vet_error IS NOT NULL
            OR (s.estado = 'EN_RECOGIDA' AND r.hora_programada IS NOT NULL))`,

  // Una fila por intento (migr. 228). `resuelto` = después hubo un envío bueno
  // al MISMO técnico por el mismo servicio: ese ERROR viejo ya no se relanza.
  aviso_tecnico: `
    SELECT a.id, a.servicio_id,
           COALESCE(a.enviado_en, a.created_at) AS fecha,
           a.estado, a.error, NULL::int AS intentos,
           m.nombre AS mascota,
           TRIM(COALESCE(t.nombre, '') || ' ' || COALESCE(t.apellido, '')) AS destinatario,
           COALESCE(a.destino, t.whatsapp) AS destino,
           a.mensaje_id AS wamid, NULL::text AS acuse_propio,
           (COALESCE(p.nombre, '—')
             || CASE WHEN a.origen IS NOT NULL THEN ' · ' || a.origen ELSE '' END) AS detalle,
           jsonb_build_object(
             'updated_at', a.updated_at,
             'resuelto', EXISTS (SELECT 1 FROM public.avisos_tecnico b
                                  WHERE b.servicio_id = a.servicio_id
                                    AND b.tecnico_id IS NOT DISTINCT FROM a.tecnico_id
                                    AND b.estado = 'ENVIADO' AND b.created_at > a.created_at)) AS extra
      FROM public.avisos_tecnico a
      JOIN public.servicios s     ON s.id = a.servicio_id
      LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
      LEFT JOIN public.planes p   ON p.id = s.plan_id
      LEFT JOIN public.personal t ON t.id = a.tecnico_id`,

  // Lo manda una persona por wa.me: no hay acuse ni error posibles, solo el registro.
  aviso_cliente: `
    SELECT r.id, r.servicio_id, r.aviso_cliente_enviado_en AS fecha,
           'ENVIADO'::text AS estado, NULL::text AS error, NULL::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(r.aviso_cliente_destino, c.whatsapp) AS destino,
           NULL::text AS wamid, NULL::text AS acuse_propio,
           ('Avisó: ' || COALESCE(p.nombre, '—')) AS detalle,
           '{}'::jsonb AS extra
      FROM public.recogidas r
      JOIN public.servicios s     ON s.id = r.servicio_id
      LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
      LEFT JOIN public.personal p ON p.id = r.aviso_cliente_por
     WHERE r.aviso_cliente_enviado_en IS NOT NULL`,

  plantas: `
    SELECT pe.id, pe.servicio_id,
           COALESCE(pe.fecha_envio, pe.created_at) AS fecha,
           CASE pe.estado WHEN 'ELEGIDA' THEN 'ENVIADO' WHEN 'CANCELADA' THEN 'CANCELADO' ELSE pe.estado END AS estado,
           pe.error, pe.intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(pe.whatsapp_destino, c.whatsapp) AS destino,
           pe.mensaje_id AS wamid, NULL::text AS acuse_propio,
           (CASE WHEN pe.estado = 'ELEGIDA' THEN 'Eligió ' || COALESCE(pe.planta_nombre, 'planta')
                 ELSE 'Cumplido el ' || to_char(pe.fecha_cumplida, 'DD/MM') END) AS detalle,
           jsonb_build_object('estado_real', pe.estado) AS extra
      FROM public.planta_elecciones pe
      JOIN public.servicios s     ON s.id = pe.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     -- RESERVADA (migración 176) es una elección del portal de fotos, no un
     -- envío: el aviso todavía no existe.
     WHERE pe.estado <> 'RESERVADA'`,

  // Migración 178. POR_REVISAR no es un envío fallido: espera a una persona.
  evidencia_inicio: `
    SELECT e.id, e.servicio_id,
           COALESCE(e.fecha_envio, e.created_at) AS fecha,
           CASE e.estado WHEN 'POR_REVISAR' THEN 'PENDIENTE' WHEN 'DESCARTADA' THEN 'CANCELADO' ELSE e.estado END AS estado,
           e.error, e.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(e.whatsapp_destino, c.whatsapp) AS destino,
           e.mensaje_id AS wamid, NULL::text AS acuse_propio,
           (CASE WHEN e.medio_envio = 'MANUAL' THEN 'Enviada a mano' ELSE 'Inicio del compostaje' END) AS detalle,
           jsonb_build_object('estado_real', e.estado) AS extra
      FROM public.evidencias_familia e
      JOIN public.servicios s     ON s.id = e.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id`,

  mitad_compostaje: `
    SELECT av.id, av.servicio_id,
           COALESCE(av.fecha_envio, av.created_at) AS fecha,
           av.estado, av.error, av.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(av.whatsapp_destino, c.whatsapp) AS destino,
           av.mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Mitad el ' || to_char(av.fecha_mitad, 'DD/MM')
             || CASE WHEN EXISTS (SELECT 1 FROM public.visitas_tenjo v
                                   WHERE v.servicio_id = av.servicio_id AND v.estado IN ('SOLICITADA','PROGRAMADA'))
                     THEN ' · pidió visita' ELSE '' END) AS detalle,
           '{}'::jsonb AS extra
      FROM public.avisos_mitad_compostaje av
      JOIN public.servicios s     ON s.id = av.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id`,

  // Encuesta post-entrega (migr. 206): solo filas que tocó la automatización.
  encuesta_entrega: `
    SELECT n.id, n.servicio_id,
           COALESCE(n.envio_en, n.created_at) AS fecha,
           n.envio_estado AS estado, n.envio_error AS error, n.envio_intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(n.whatsapp_destino, c.whatsapp) AS destino,
           n.mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Entregado el ' || to_char(n.fecha_programada, 'DD/MM')
             || CASE n.satisfaccion WHEN 'BUENA' THEN ' · 😊 Bueno'
                                    WHEN 'REGULAR' THEN ' · 😐 Regular'
                                    WHEN 'MALA' THEN ' · ☹️ Malo'
                                    ELSE ' · sin respuesta' END
             || CASE WHEN n.comentario_en IS NOT NULL THEN ' · dejó comentario' ELSE '' END) AS detalle,
           '{}'::jsonb AS extra
      FROM public.nps_seguimiento n
      JOIN public.servicios s     ON s.id = n.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE n.tipo = 'POST_ENTREGA' AND n.envio_estado IS NOT NULL`,

  // Condolencias al mes (migr. 209). EXCLUIDO se pinta como CANCELADO: no se relanza
  // desde aquí — se reincluye en /condolencias, donde se ve el motivo.
  condolencias: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.fecha_envio, k.fecha_programada::timestamptz) AS fecha,
           (CASE k.estado WHEN 'EXCLUIDO' THEN 'CANCELADO' ELSE k.estado END) AS estado,
           COALESCE(k.error, k.motivo_exclusion) AS error, k.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.whatsapp_destino, c.whatsapp) AS destino,
           k.mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Falleció el ' || to_char(k.fecha_fallecimiento, 'DD/MM')
             || ' · entregado el ' || to_char(k.fecha_entrega, 'DD/MM')
             || CASE WHEN k.estado = 'EXCLUIDO' THEN ' · excluida' ELSE '' END) AS detalle,
           jsonb_build_object('updated_at', k.updated_at) AS extra
      FROM public.condolencias k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     -- Solo lo que ya tocaba: una PENDIENTE de la otra semana no se «relanza» antes de tiempo.
     WHERE k.fecha_programada <= public.fn_hoy_bogota() OR k.fecha_envio IS NOT NULL`,

  // Oferta posterior al servicio (migr. 210). EXCLUIDO se pinta como CANCELADO: no se
  // relanza desde aquí — se reincluye en /ventas-posteriores, donde se ve el motivo.
  oferta_posterior: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.fecha_envio, k.fecha_programada::timestamptz) AS fecha,
           (CASE k.estado WHEN 'EXCLUIDO' THEN 'CANCELADO' ELSE k.estado END) AS estado,
           COALESCE(k.error, k.motivo_exclusion) AS error, k.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.whatsapp_destino, c.whatsapp) AS destino,
           k.mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Falleció el ' || to_char(k.fecha_fallecimiento, 'DD/MM')
             || CASE k.respuesta WHEN 'RECORDATORIOS' THEN ' · le interesan recordatorios'
                                 WHEN 'PREEXEQUIALES' THEN ' · le interesa un plan pre-exequial'
                                 WHEN 'CEDULAS' THEN ' · le interesa una cédula'
                                 WHEN 'NO_DESEA' THEN ' · no desea información'
                                 ELSE CASE WHEN k.estado = 'ENVIADO' THEN ' · sin respuesta' ELSE '' END END
             || CASE WHEN k.estado = 'EXCLUIDO' THEN ' · excluida' ELSE '' END) AS detalle,
           jsonb_build_object('updated_at', k.updated_at) AS extra
      FROM public.ofertas_posteriores k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE k.fecha_programada <= public.fn_hoy_bogota() OR k.fecha_envio IS NOT NULL`,

  // Aviso de tiempos al ingresar al cuarto frío (migr. 214). EXCLUIDO (sin
  // WhatsApp, cancelado) se pinta como CANCELADO: no hay nada que relanzar.
  aviso_tiempos: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.fecha_envio, k.updated_at) AS fecha,
           (CASE k.estado WHEN 'EXCLUIDO' THEN 'CANCELADO' ELSE k.estado END) AS estado,
           COALESCE(k.error, k.motivo_exclusion) AS error, k.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.whatsapp_destino, c.whatsapp) AS destino,
           k.mensaje_id AS wamid, NULL::text AS acuse_propio,
           (COALESCE(pl.nombre, k.plan_codigo, '')
             || COALESCE(' · ingresó el ' || to_char(k.fecha_ingreso AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'), '')) AS detalle,
           jsonb_build_object('updated_at', k.updated_at) AS extra
      FROM public.avisos_tiempos_ingreso k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.planes pl  ON pl.id = s.plan_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id`,

  // Línea de tiempo de los recordatorios (migr. 268): una fila por etapa. Las que
  // se saltaron porque ya iba en una posterior no son envíos y no se listan.
  seguimiento_recordatorios: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.fecha_envio, k.updated_at) AS fecha,
           (CASE k.estado WHEN 'OMITIDO' THEN 'CANCELADO' ELSE k.estado END) AS estado,
           COALESCE(k.error, k.motivo) AS error, k.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.whatsapp_destino, c.whatsapp) AS destino,
           k.mensaje_id AS wamid, NULL::text AS acuse_propio,
           ('Etapa ' || k.etapa || ' · ' || (ARRAY['Fotos recibidas','Inicio del diseño','Pronto a finalizar',
             'Listos','Con el mensajero','En camino','Entregados'])[k.etapa]) AS detalle,
           jsonb_build_object('updated_at', k.updated_at, 'etapa', k.etapa) AS extra
      FROM public.seguimiento_avisos k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
     WHERE k.estado <> 'OMITIDO' OR k.motivo = 'Sin WhatsApp válido'`,

  // Cápsula de los Recuerdos entregada (migr. 245). EXCLUIDO (número del
  // personal o de una vet, sin WhatsApp, cancelado) se pinta como CANCELADO:
  // no hay nada que relanzar.
  aviso_capsula: `
    SELECT k.id, k.servicio_id,
           COALESCE(k.fecha_envio, k.updated_at) AS fecha,
           (CASE k.estado WHEN 'EXCLUIDO' THEN 'CANCELADO' ELSE k.estado END) AS estado,
           COALESCE(k.error, k.motivo_exclusion) AS error, k.intentos::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.whatsapp_destino, c.whatsapp) AS destino,
           k.mensaje_id AS wamid, NULL::text AS acuse_propio,
           -- La clínica que se nombró al enviar (la de la recogida, migr. 177), guardada en la fila.
           (CASE k.tipo_lugar WHEN 'CLINICA_ALIADA' THEN 'En veterinaria' || COALESCE(' · ' || k.clinica, '')
                              WHEN 'DOMICILIO' THEN 'En domicilio'
                              ELSE 'Otro lugar' END
             || COALESCE(' · 1er recibo del ' || to_char(k.fecha_entrega AT TIME ZONE 'America/Bogota', 'DD/MM HH24:MI'), '')) AS detalle,
           jsonb_build_object('updated_at', k.updated_at) AS extra
      FROM public.avisos_capsula k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id`,

  // Una fila por INTENTO. `resuelto` = ese servicio ya tiene un envío bueno
  // (aunque este intento haya fallado), para no ofrecer relanzar lo ya entregado.
  digitales: `
    SELECT e.id, e.servicio_id, e.enviado_en AS fecha, e.estado, e.error, NULL::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(e.telefono, c.whatsapp) AS destino,
           e.message_id AS wamid, NULL::text AS acuse_propio,
           (CASE e.canal WHEN 'WHATSAPP_MANUAL' THEN 'Registro manual' WHEN 'ZOLUTIUM' THEN 'Por Zolutium' ELSE 'Por Meta' END
             || COALESCE(' · ' || e.plantilla, '')
             || COALESCE(' · ' || p.nombre, '')) AS detalle,
           jsonb_build_object('resuelto', EXISTS (
             SELECT 1 FROM public.digitales_envios e2
              WHERE e2.servicio_id = e.servicio_id AND e2.estado = 'ENVIADO' AND e2.id <> e.id)) AS extra
      FROM public.digitales_envios e
      JOIN public.servicios s     ON s.id = e.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id
      LEFT JOIN public.personal p ON p.id = e.enviado_por`,

  // Certificados individuales (migr. 261): una fila por intento.
  certificados_individuales: `
    SELECT k.id, k.servicio_id, k.created_at AS fecha, k.estado, k.error, NULL::int AS intentos,
           m.nombre AS mascota, ${PROPIETARIO} AS destinatario,
           COALESCE(k.destino, c.whatsapp) AS destino,
           k.message_id AS wamid, NULL::text AS acuse_propio,
           (CASE WHEN k.automatico THEN 'Automático' ELSE 'Enviado por una persona' END
             || CASE WHEN k.es_reenvio THEN ' · reenvío' ELSE '' END) AS detalle,
           jsonb_build_object('updated_at', k.updated_at, 'resuelto', k.estado <> 'ENVIADO' AND EXISTS (
             SELECT 1 FROM public.certificados_individuales_envios k2
              WHERE k2.servicio_id = k.servicio_id AND k2.estado = 'ENVIADO' AND k2.created_at > k.created_at)) AS extra
      FROM public.certificados_individuales_envios k
      JOIN public.servicios s     ON s.id = k.servicio_id
      JOIN public.mascotas m      ON m.id_mascota = s.mascota_id
      LEFT JOIN public.clientes c ON c.id_cliente = m.cliente_id`,

  grupales: `
    SELECT e.id, e.servicio_id, e.created_at AS fecha, e.estado, e.error, NULL::int AS intentos,
           i.mascota_nombre AS mascota, i.propietario_nombre AS destinatario,
           COALESCE(e.destino, i.canal_destino) AS destino,
           e.message_id AS wamid, NULL::text AS acuse_propio,
           ('Lote ' || COALESCE(lg.numero_lote, '?')
             || CASE WHEN e.automatico THEN ' · automático' ELSE '' END
             || CASE WHEN e.es_reenvio THEN ' · reenvío' ELSE '' END) AS detalle,
           jsonb_build_object('reporte_id', e.reporte_id, 'item_id', e.item_id,
             'resuelto', i.estado IN ('ENVIADO','REENVIADO') AND e.estado <> 'ENVIADO') AS extra
      FROM public.reportes_grupales_envios e
      JOIN public.reportes_grupales_items i ON i.id = e.item_id
      JOIN public.reportes_grupales rg      ON rg.id = e.reporte_id
      LEFT JOIN public.lotes_grupales lg    ON lg.id = rg.lote_id`,
}

/** Los filtros que la pantalla puede pedir, sobre las columnas normalizadas. */
const FILTROS = {
  todos:     'TRUE',
  llego:     "f.acuse IN ('delivered','read')",
  enviado:   "f.estado = 'ENVIADO'",
  // GHL dejaba `pending`/`queued` en el acuse propio: tampoco dicen que llegó.
  sin_acuse: "f.estado = 'ENVIADO' AND (f.acuse IS NULL OR f.acuse NOT IN ('delivered','read','failed'))",
  error:     "f.estado = 'ERROR' OR f.acuse = 'failed'",
  pendiente: "f.estado IN ('PENDIENTE','ENVIANDO')",
}

/**
 * Lista los contactos de un flujo con el acuse de Meta cruzado.
 *
 * @param clave   flujo del catálogo
 * @param estado  llave de FILTROS
 * @param q       texto libre: mascota, dueño/clínica o número
 * @param dias    ventana hacia atrás (0 = todo el histórico)
 */
export async function listarEnvios({ clave, estado = 'todos', q = null, dias = 30 }) {
  const fuente = FUENTES[clave]
  if (!fuente) return { status: 404, body: { ok: false, error: 'flujo_desconocido' } }
  const filtro = FILTROS[estado] || FILTROS.todos
  const ventana = Math.max(0, Math.min(parseInt(dias) || 0, 3650))
  const texto = String(q || '').trim().slice(0, 80) || null

  // El acuse del webhook manda; `acuse_propio` (imágenes consulta a los 5 s)
  // es el respaldo cuando el mensaje salió por un transporte sin bandeja.
  const base = `
    WITH x AS (${fuente}),
    f AS (
      SELECT x.*,
             COALESCE(wm.estado, x.acuse_propio) AS acuse,
             wm.estado_en AS acuse_en,
             wm.error     AS acuse_error
        FROM x
        LEFT JOIN public.whatsapp_mensajes wm
               ON x.wamid IS NOT NULL AND wm.wa_message_id = x.wamid
       WHERE ($1::int = 0 OR x.fecha >= now() - make_interval(days => $1::int))
         AND ($2::text IS NULL
              OR x.mascota ILIKE '%' || $2 || '%'
              OR x.destinatario ILIKE '%' || $2 || '%'
              OR x.destino ILIKE '%' || $2 || '%')
    )`

  const client = await pool.connect()
  try {
    // Conteos de la ventana completa (sin el filtro de estado ni el LIMIT):
    // son los números de las pestañas y tienen que cuadrar con lo que se ve.
    const { rows: [conteos] } = await client.query(`${base}
      SELECT count(*)::int AS todos,
             count(*) FILTER (WHERE ${FILTROS.llego})::int     AS llego,
             count(*) FILTER (WHERE ${FILTROS.enviado})::int   AS enviado,
             count(*) FILTER (WHERE ${FILTROS.sin_acuse})::int AS sin_acuse,
             count(*) FILTER (WHERE ${FILTROS.error})::int     AS error,
             count(*) FILTER (WHERE ${FILTROS.pendiente})::int AS pendiente
        FROM f`, [ventana, texto])

    const { rows } = await client.query(`${base}
      SELECT f.id, f.servicio_id, f.fecha, f.estado, f.error, f.intentos,
             f.mascota, f.destinatario, f.destino, f.wamid, f.detalle, f.extra,
             f.acuse, f.acuse_en, f.acuse_error
        FROM f
       WHERE ${filtro}
       ORDER BY f.fecha DESC NULLS LAST
       LIMIT ${TOPE_FILAS}`, [ventana, texto])

    // El error que importa es el último que pasó: si Meta dijo `failed` después
    // de que el flujo marcara ENVIADO, manda el motivo del acuse.
    const filas = rows.map(r => ({
      ...r, ...relanzable(clave, r),
      explicacion: explicarErrorWa(r.acuse === 'failed' && r.acuse_error ? r.acuse_error : (r.error || r.acuse_error)),
    }))
    return { status: 200, body: { ok: true, filas, conteos, tope: TOPE_FILAS, dias: ventana } }
  } finally {
    client.release()
  }
}

/**
 * ¿Se puede relanzar esta fila desde aquí, y si no, por qué?
 * La regla de fondo: nunca duplicar un mensaje que sí llegó.
 */
function relanzable(clave, r) {
  const no = motivo => ({ relanzable: false, no_relanzable: motivo })
  if (clave === 'aviso_cliente') return no('Lo manda una persona por wa.me')
  // Necesita que una persona mire el marco: se reenvía desde Tenjo → Evidencias.
  if (clave === 'evidencia_inicio') return no('Se revisa y envía desde Tenjo → Evidencias')
  // La cadena avanza sola con cada fallo; lo que queda es corregir el número del cliente.
  if (clave === 'cadena_imagenes') return no('La cadena sigue sola · corrige el WhatsApp del cliente')
  // Va antes del acuse `failed`: aunque ese mensaje no llegara, el caso ya siguió.
  if (clave === 'imagenes_contacto1' && r.extra?.cerrado) return no('Ya respondió, se cerró o se está intentando por otro número')
  if (r.estado === 'CANCELADO')  return no('Cancelado')
  if (r.acuse === 'failed')      return { relanzable: true }
  if (r.estado === 'ENVIADO') {
    return no(r.acuse === 'delivered' || r.acuse === 'read' ? 'Ya le llegó'
            : r.wamid ? 'Enviado, esperando acuse' : 'Enviado sin acuse')
  }
  if (r.extra?.resuelto) return no('Ya tiene un envío bueno')
  if (r.estado === 'ENVIANDO') {
    const hace = Date.now() - new Date(r.extra?.updated_at || r.fecha).getTime()
    return hace > 60 * 60 * 1000 ? { relanzable: true } : no('En curso')
  }
  return { relanzable: true }   // ERROR o PENDIENTE
}

// ─────────────────────────────────────────────────────────────────────────────
// Relanzar
// ─────────────────────────────────────────────────────────────────────────────

const MOTIVOS = {
  apagado:        'El flujo está apagado: enciéndelo primero.',
  sin_plantilla:  'No hay plantilla aprobada configurada para este flujo.',
  sin_whatsapp:   'No hay un WhatsApp válido para este contacto.',
  ya_enviado:     'Ya se había enviado.',
  ya_eligio:      'La familia ya eligió su planta.',
  ya_contactado:  'Este contacto ya se envió o está en curso.',
  cancelada:      'La elección está cancelada.',
  cancelado:      'El aviso está cancelado.',
  sin_linea:      'La línea de veterinarias no está configurada.',
  sin_hora:       'La recogida no tiene hora programada.',
  no_es_clinica:  'La recogida no es en una clínica aliada.',
  sin_recogida:   'El servicio no tiene recogida.',
  no_entregado:   'El servicio ya no está ENTREGADO: sale cuando se vuelva a entregar.',
  espera_condolencia: 'Todavía no ha pasado el tiempo mínimo desde su condolencia: se reprogramó sola.',
  excluida:       'No se envía: la familia quedó excluida de la oferta.',
  error_envio:    'Meta rechazó el envío.',
  error_interno:  'Error interno al enviar.',
  sin_servicio:   'El servicio ya no existe.',
  etapa_superada: 'El pedido ya va en otra etapa: este aviso llegaría a destiempo.',
  sin_tecnico:    'El servicio ya no tiene técnico asignado.',
  ya_recogido:    'La recogida ya se hizo: el aviso de asignación ya no aplica.',
  tecnico_inactivo: 'El técnico asignado está inactivo en Personal.',
  sin_meta:       'El transporte de WhatsApp no es META: una plantilla con imagen no sale por GHL.',
  sin_imagen:     'Falta la foto de la cabecera: AVISO_CAPSULA.imagen_url o el archivo en Plantillas → Datos.',
  sin_linea_familias: 'La línea de familias no está configurada (agente FAMILIAS sin línea).',
  sin_entrega:    'El recibo ya no registra la entrega de la cápsula.',
  excluido:       'No se envía: el número no es de la familia.',
  fuera_de_ventana: 'La recogida ya quedó fuera de la ventana del aviso: decir «se dejó el mismo día» ahora confundiría a la familia.',
}

/**
 * Relanza UN contacto reutilizando la función de envío de su flujo.
 * `personal` = { id, rol } de quien pulsa el botón.
 */
export async function relanzarEnvio({ clave, id, personal }) {
  if (!FUENTES[clave]) return { status: 404, body: { ok: false, error: 'flujo_desconocido' } }
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return { status: 400, body: { ok: false, error: 'id inválido' } }

  // La fila tal como la ve la lista, para aplicar la MISMA regla de relanzable.
  const { rows } = await pool.query(`
    WITH x AS (${FUENTES[clave]})
    SELECT x.*, COALESCE(wm.estado, x.acuse_propio) AS acuse
      FROM x LEFT JOIN public.whatsapp_mensajes wm
        ON x.wamid IS NOT NULL AND wm.wa_message_id = x.wamid
     WHERE x.id = $1`, [id])
  const fila = rows[0]
  if (!fila) return { status: 404, body: { ok: false, error: 'No se encontró el contacto' } }
  const regla = relanzable(clave, fila)
  if (!regla.relanzable) return { status: 409, body: { ok: false, error: regla.no_relanzable } }

  log('[automatizaciones] relanzar', clave, id, 'por', personal?.id, `(estado=${fila.estado}, acuse=${fila.acuse || '-'})`)
  const r = await RELANZAR[clave](fila, personal)
  if (r.ok) log('[automatizaciones] relanzado OK', clave, id)
  else      log('[automatizaciones] relanzar FALLÓ', clave, id, '—', r.error)
  // El texto crudo va en `explicacion.tecnico`; `error` es lo que se enseña.
  const explicacion = r.ok ? null : explicarErrorWa(r.error)
  return {
    status: r.ok ? 200 : (r.status || 409),
    body: r.ok ? r : { ...r, error: explicacion?.titulo || r.error, explicacion },
  }
}

/** Traduce el `{enviado, motivo, error}` de plantas/mitad/vet a `{ok, error}`. */
function desdeMotivo(r) {
  if (r?.enviado) return { ok: true }
  return { ok: false, error: r?.error || MOTIVOS[r?.motivo] || r?.motivo || 'No se pudo enviar' }
}

/**
 * Un ENVIADO cuyo acuse dice `failed` tiene el candado del flujo cerrado
 * ("ya se envió"). Se destraba devolviendo la fila a ERROR con el motivo de
 * Meta, y la función de envío la retoma como cualquier otro error.
 */
async function destrabar(sql, params) {
  await pool.query(sql, params)
}

const RELANZAR = {
  // `reintentar`: la solicitud puede estar en ENVIADO con un acuse `failed`.
  async imagenes_contacto1(f, personal) {
    const r = await enviarSolicitud({
      solicitudId: f.extra?.solicitud_id, personalId: personal.id, body: { reintentar: true },
    })
    return r.body?.ok ? { ok: true } : { ok: false, status: r.status, error: r.body?.error }
  },

  async imagenes(f, personal) {
    const { solicitud_id, numero } = f.extra || {}
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.solicitud_imagenes_contactos
                          SET estado = 'ERROR', ultimo_error = COALESCE(ultimo_error, $2)
                        WHERE id = $1 AND estado IN ('ENVIANDO','ENVIADO')`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega'])
    }
    const r = await forzarContacto({ solicitudId: solicitud_id, numero, personalId: personal.id })
    return r.body?.ok ? { ok: true } : { ok: false, status: r.status, error: r.body?.error }
  },

  // Se le avisa al técnico que tiene el servicio AHORA: si coordinación lo
  // cambió desde el fallo, el relanzamiento le llega al nuevo.
  async aviso_tecnico(f, personal) {
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.avisos_tecnico
                          SET estado = 'ERROR', error = COALESCE(error, $2)
                        WHERE id = $1 AND estado IN ('ENVIANDO','ENVIADO')`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega'])
    }
    return desdeMotivo(await avisarTecnicoAsignado({
      servicioId: f.servicio_id, origen: 'RELANZAR', actor: { id: personal.id, rol: personal.rol },
    }))
  },

  async aviso_vet(f, personal) {
    if (f.estado === 'ENVIADO' && f.acuse === 'failed') {
      await destrabar(`UPDATE public.recogidas
                          SET aviso_vet_enviado_en = NULL, aviso_vet_error = 'Meta reportó fallo de entrega'
                        WHERE id = $1`, [f.id])
    }
    return desdeMotivo(await avisarVetRecogida({
      servicioId: f.servicio_id, actor: { id: personal.id, rol: personal.rol },
    }))
  },

  async plantas(f, personal) {
    if (f.estado === 'ENVIADO' && f.acuse === 'failed') {
      await destrabar(`UPDATE public.planta_elecciones SET estado = 'ERROR', error = 'Meta reportó fallo de entrega'
                        WHERE id = $1 AND estado = 'ENVIADO'`, [f.id])
    }
    return desdeMotivo(await enviarAvisoPlanta({ eleccionId: f.id, personalId: personal.id }))
  },

  async mitad_compostaje(f, personal) {
    if (f.estado === 'ENVIADO' && f.acuse === 'failed') {
      await destrabar(`UPDATE public.avisos_mitad_compostaje SET estado = 'ERROR', error = 'Meta reportó fallo de entrega'
                        WHERE id = $1 AND estado = 'ENVIADO'`, [f.id])
    }
    return desdeMotivo(await enviarAvisoMitad({ avisoId: f.id, personalId: personal.id }))
  },

  async encuesta_entrega(f, personal) {
    // ENVIANDO huérfano (se cayó a mitad) o ENVIADO que Meta no entregó → ERROR,
    // y `enviarEncuesta` lo retoma. Una encuesta ya respondida no se relanza.
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.nps_seguimiento
                          SET envio_estado = 'ERROR', envio_error = COALESCE(envio_error, $2)
                        WHERE id = $1 AND envio_estado IN ('ENVIANDO', 'ENVIADO') AND satisfaccion IS NULL`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega'])
    }
    return desdeMotivo(await enviarEncuesta({ npsId: f.id, personalId: personal.id }))
  },

  async condolencias(f, personal) {
    // ENVIANDO huérfano o ENVIADO que Meta no entregó → ERROR, y se retoma.
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.condolencias
                          SET estado = 'ERROR', error = COALESCE(error, $2), updated_at = now()
                        WHERE id = $1 AND estado IN ('ENVIANDO', 'ENVIADO')`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega'])
    }
    return desdeMotivo(await enviarCondolencia({ id: f.id, personalId: personal.id }))
  },

  async oferta_posterior(f, personal) {
    // 🔒 Un ENVIADO que Meta SÍ entregó no se relanza: es una oferta comercial y
    // mandarla dos veces es justo lo que el reporte pide evitar. Solo se retoma
    // el ENVIANDO huérfano o el ENVIADO que Meta no entregó. `enviarOferta`
    // vuelve a mirar todas las exclusiones antes de escribir.
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      // `AND estado = $3` (el que se VIO en la lista): si entre la lista y el
      // clic el job terminó de enviarla, ya no está en ese estado y no se toca.
      await destrabar(`UPDATE public.ofertas_posteriores
                          SET estado = 'ERROR', error = COALESCE(error, $2), updated_at = now()
                        WHERE id = $1 AND estado = $3`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega', f.estado])
    }
    return desdeMotivo(await enviarOferta({ id: f.id, personalId: personal.id }))
  },

  async aviso_tiempos(f, personal) {
    // ENVIANDO huérfano (se cayó a mitad) o ENVIADO que Meta no entregó → ERROR,
    // y `enviarAvisoTiempos` lo retoma con el número vigente de la ficha.
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.avisos_tiempos_ingreso
                          SET estado = 'ERROR', error = COALESCE(error, $2), updated_at = now()
                        WHERE id = $1 AND estado = $3`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega', f.estado])
    }
    return desdeMotivo(await enviarAvisoTiempos({ servicioId: f.servicio_id, personalId: personal.id }))
  },

  async seguimiento_recordatorios(f, personal) {
    return desdeMotivo(await relanzarAvisoSeguimiento({
      servicioId: f.servicio_id, etapa: f.extra?.etapa, personalId: personal.id }))
  },

  async aviso_capsula(f, personal) {
    // ANTES de destrabar nada: con el flujo apagado no se relanza, y fuera de
    // la ventana (la recogida ya es vieja) tampoco — «se dejó el mismo día»
    // dicho tarde confunde. El motivo se devuelve tal cual a la pantalla.
    const puede = await revisarRelanzamiento({ servicioId: f.servicio_id })
    if (!puede.ok) {
      return { ok: false, status: 409, error: MOTIVOS[puede.motivo] + (puede.error ? ` (${puede.error})` : '') }
    }
    // Igual que el aviso de tiempos: ENVIANDO huérfano o ENVIADO que Meta no
    // entregó → ERROR, y `enviarAvisoCapsula` lo retoma con el número vigente
    // de la ficha (y vuelve a mirar que no sea del personal ni de una vet).
    if (f.estado === 'ENVIANDO' || (f.estado === 'ENVIADO' && f.acuse === 'failed')) {
      await destrabar(`UPDATE public.avisos_capsula
                          SET estado = 'ERROR', error = COALESCE(error, $2), updated_at = now()
                        WHERE id = $1 AND estado = $3`,
                      [f.id, f.estado === 'ENVIANDO' ? 'Envío interrumpido (quedó en ENVIANDO)' : 'Meta reportó fallo de entrega', f.estado])
    }
    return desdeMotivo(await enviarAvisoCapsula({ servicioId: f.servicio_id, personalId: personal.id }))
  },

  async digitales(f, personal) {
    if (f.estado === 'ENVIADO' && f.acuse === 'failed') {
      // Sin esto `enviarAutomatico` ve "ya hay un envío exitoso" y se niega.
      await destrabar(`UPDATE public.digitales_envios SET estado = 'ERROR', error = 'Meta reportó fallo de entrega'
                        WHERE id = $1 AND estado = 'ENVIADO'`, [f.id])
    }
    const r = await enviarAutomatico({ servicioId: f.servicio_id, personalId: personal.id })
    return r.status === 200 ? { ok: true } : { ok: false, status: r.status, error: r.body?.error || 'No se pudo enviar' }
  },

  async certificados_individuales(f, personal) {
    // Solo es «reenvío» si el anterior salió y Meta no lo entregó.
    const r = await enviarCertificadoIndividual({
      servicioId: f.servicio_id, personalId: personal.id,
      reenvio: f.estado === 'ENVIADO' && f.acuse === 'failed',
    })
    return r.body.ok ? { ok: true } : { ok: false, status: r.status, error: r.body.error }
  },

  async grupales(f, personal) {
    const { reporte_id, item_id } = f.extra || {}
    const r = await enviarReporte({
      reporteId: reporte_id, personalId: personal.id,
      body: { items: [item_id], reenvio: true, motivo: 'Relanzado desde Automatizaciones' },
    })
    if (r.status !== 200) return { ok: false, status: r.status, error: r.body?.error || 'No se pudo enviar' }
    const res = r.body?.resumen || r.body || {}
    if (res.enviados > 0) return { ok: true }
    const detalle = res.errores?.[0]?.error || res.errores?.[0]?.motivo
                 || res.omitidos?.[0]?.motivo || 'No se envió'
    return { ok: false, error: detalle }
  },
}
