-- 263_contacto1_imagenes_automatico.sql
--
-- PRIMER CONTACTO DE IMÁGENES AUTOMÁTICO (David, 22-dic-2026): el enlace para
-- subir las fotos sale solo, y se ve si se envió, si no, o si quedó en error.
--   · /jobs/contactos-imagenes (7:00) sigue preparando las solicitudes.
--   · /jobs/contacto1-imagenes (cada 10 min) las envía desde `hora_desde`, en día
--     hábil. Entre las 7:00 y esa hora se puede cancelar la que no deba salir.
-- Arranca APAGADO; se enciende en /automatizaciones y ahí `arranque_desde` = hoy.
--
-- Módulo propio, NO dentro de SOLICITUDES_IMAGENES: allá `arranque_desde` ya es
-- el del 2º y 3er contacto, y encender esto lo pisaría.
-- Solo siembra configuración: no toca tablas ni datos existentes.

BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('IMAGENES_CONTACTO_1', 'activo', 'false'::jsonb,
   'Envío automático del primer contacto de imágenes (migr. 263). Encender en /automatizaciones.'),
  ('IMAGENES_CONTACTO_1', 'arranque_desde', 'null'::jsonb,
   'Solo solicitudes creadas desde esta fecha. Se fija sola al encender.'),
  ('IMAGENES_CONTACTO_1', 'hora_desde', '9'::jsonb,
   'Hora de Bogotá desde la que salen (hasta las 18:00): antes se puede cancelar la que no deba salir.'),
  ('IMAGENES_CONTACTO_1', 'max_envios_por_corrida', '20'::jsonb, 'Tope de envíos por corrida (cada 10 min).')
ON CONFLICT (modulo, clave) DO NOTHING;

COMMIT;

-- ORDEN: migración → backend → frontend → cron → encender.
-- REVERSA: DELETE FROM public.config_operativa WHERE modulo = 'IMAGENES_CONTACTO_1';
