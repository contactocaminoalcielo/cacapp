-- 261_certificados_automaticos.sql
--
-- ENVÍO AUTOMÁTICO DE CERTIFICADOS (David, 22-dic-2026): cuando corresponde, el
-- certificado sale solo por la línea de FAMILIAS y queda el registro.
--   · Grupales: el reporte ya se arma solo el 3er día hábil (/jobs/grupales).
--     Ahora además se envía ese mismo día desde `hora_desde`.
--   · Individuales: `gracia_minutos` después de finalizar el proceso en Tenjo.
-- Lo hace /jobs/certificados cada 10 min. Se enciende en /automatizaciones, cada
-- uno con su interruptor. Arranca APAGADO; al encender, `arranque_desde` = hoy.
-- No toca datos existentes.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- El PDF exacto que recibió la familia. El backend no escribe en Storage; se
-- sirve por /certificados/pdf/:id (uuid imposible de adivinar, como el bucket).
CREATE TABLE IF NOT EXISTS public.certificados_pdf (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre      text NOT NULL,
  archivo     bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Un intento de envío de un certificado INDIVIDUAL por fila. ENVIANDO se reserva
-- ANTES de ir a Meta y es el candado: nunca dos envíos a la vez del mismo servicio.
CREATE TABLE IF NOT EXISTS public.certificados_individuales_envios (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_id     uuid NOT NULL REFERENCES public.servicios(id) ON DELETE CASCADE,
  estado          text NOT NULL DEFAULT 'ENVIANDO' CHECK (estado IN ('ENVIANDO','ENVIADO','ERROR')),
  automatico      boolean NOT NULL DEFAULT false,
  es_reenvio      boolean NOT NULL DEFAULT false,
  enviado_por     uuid REFERENCES public.personal(id) ON DELETE SET NULL,
  destino         text,
  linea_wa        text,
  pdf_url         text,
  message_id      text,
  error           text,
  -- Se cayó a mitad: no se sabe si salió. Solo lo retoma una persona.
  interrumpido    boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_cert_ind_enviando
  ON public.certificados_individuales_envios (servicio_id) WHERE estado = 'ENVIANDO';
CREATE INDEX IF NOT EXISTS idx_cert_ind_envios_servicio
  ON public.certificados_individuales_envios (servicio_id, created_at DESC);

-- Grupales: quién lo mandó (Orbit o una persona) y el candado por destinatario.
ALTER TABLE public.reportes_grupales_envios
  ADD COLUMN IF NOT EXISTS automatico boolean NOT NULL DEFAULT false;
ALTER TABLE public.reportes_grupales_items
  ADD COLUMN IF NOT EXISTS reclamado_en timestamptz;
COMMENT ON COLUMN public.reportes_grupales_items.reclamado_en IS
  'Se pone antes de ir a Meta y se quita al guardar el resultado (migr. 261). Si queda puesto, el envío se interrumpió: el automático no lo repite.';

REVOKE ALL ON TABLE public.certificados_pdf, public.certificados_individuales_envios FROM anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.certificados_pdf TO orbit_backend;
GRANT SELECT, INSERT, UPDATE ON TABLE public.certificados_individuales_envios TO orbit_backend;
GRANT SELECT ON TABLE public.certificados_individuales_envios TO authenticated, service_role;
ALTER TABLE public.certificados_pdf ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificados_individuales_envios ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_read ON public.certificados_individuales_envios;
CREATE POLICY auth_read ON public.certificados_individuales_envios
  FOR SELECT TO authenticated USING (true);

INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('CERT_GRUPALES_AUTO', 'activo', 'false'::jsonb,
   'Envío automático de los certificados grupales (migr. 261). Encender en /automatizaciones.'),
  ('CERT_GRUPALES_AUTO', 'arranque_desde', 'null'::jsonb,
   'Solo lotes completados desde esta fecha. Se fija sola al encender.'),
  ('CERT_GRUPALES_AUTO', 'hora_desde', '14'::jsonb,
   'Hora de Bogotá desde la que salen: la mañana queda para corregir el lote.'),
  ('CERT_GRUPALES_AUTO', 'max_envios_por_corrida', '40'::jsonb, 'Tope de destinatarios por corrida (cada 10 min).'),
  ('CERT_INDIVIDUALES_AUTO', 'activo', 'false'::jsonb,
   'Envío automático de los certificados individuales (migr. 261). Encender en /automatizaciones.'),
  ('CERT_INDIVIDUALES_AUTO', 'arranque_desde', 'null'::jsonb,
   'Solo procesos finalizados desde esta fecha. Se fija sola al encender.'),
  ('CERT_INDIVIDUALES_AUTO', 'gracia_minutos', '60'::jsonb,
   'Espera tras finalizar el proceso en Tenjo, por si hay que corregirlo.'),
  ('CERT_INDIVIDUALES_AUTO', 'max_envios_por_corrida', '20'::jsonb, 'Tope de envíos por corrida (cada 10 min).')
ON CONFLICT (modulo, clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ORDEN: migración → backend → frontend → cron.
-- REVERSA:
--   DROP TABLE public.certificados_individuales_envios, public.certificados_pdf;
--     (⚠️ los enlaces de los PDF ya enviados dejan de abrir)
--   ALTER TABLE public.reportes_grupales_envios DROP COLUMN automatico;
--   ALTER TABLE public.reportes_grupales_items DROP COLUMN reclamado_en;
--   DELETE FROM public.config_operativa WHERE modulo IN ('CERT_GRUPALES_AUTO','CERT_INDIVIDUALES_AUTO');
