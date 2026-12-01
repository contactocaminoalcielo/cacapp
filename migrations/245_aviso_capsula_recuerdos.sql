-- 245_aviso_capsula_recuerdos.sql
--
-- AVISO DE LA CÁPSULA DE LOS RECUERDOS al propietario (REPORTE ORBIT
-- 2026-12-01, urgencia alta): cuando el técnico registra la recogida e indica
-- que ENTREGÓ la Cápsula de los Recuerdos, Orbit le manda a la familia por
-- WhatsApp qué contiene (Soporte Lazos de Amor, mechón, huella impresa, amuleto
-- Huella Corazón), con una foto informativa, y que se dejó el mismo día en el
-- lugar de la recolección; si fue en una veterinaria, que la pida allí.
--
-- La señal (no hay otra que persista): el recibo del técnico GUARDADO con
-- `datos_form.entrega_rec_basicos = true` Y la «Cápsula de recuerdos» del plan
-- en ENTREGADO (la pone el trigger de la migr. 147 con esa misma casilla). El
-- checklist de la recogida en TecnicoApp NO se guarda.
--
-- La envía el job /jobs/aviso-capsula (cada 10 min, 8:00 a 20:00) por la línea
-- de FAMILIAS, con la plantilla `capsula_recuerdos_entregada` (UTILITY, cabecera
-- de IMAGEN) que hay que crear y aprobar en Meta. Se ve en /automatizaciones.
--
-- Arranca APAGADO y sin plantilla: nada sale hasta que David la apruebe, ponga
-- la foto y la encienda. Al encender, `arranque_desde` pasa a ser hoy.
-- No toca datos existentes.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- `avisos_capsula` es la traza Y el candado: UNA fila por servicio (UNIQUE),
-- creada YA en ENVIANDO antes de ir a Meta. Dos corridas a la vez no mandan dos.
CREATE TABLE IF NOT EXISTS public.avisos_capsula (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_id       uuid NOT NULL UNIQUE REFERENCES public.servicios(id) ON DELETE CASCADE,
  -- El recibo que declaró la entrega. SET NULL: si se borra el recibo, la traza queda.
  recibo_id         uuid REFERENCES public.recibos_tecnico(id) ON DELETE SET NULL,
  -- El lugar al enviar, con las reglas de `localidad_servicio` (migr. 177):
  -- COALESCE(NULLIF(recogidas.tipo_lugar,''), servicios.punto_recogida, 'DOMICILIO').
  tipo_lugar        text,
  -- La clínica que se nombró: COALESCE(recogidas.aliado_id, servicios.aliado_origen_id).
  clinica           text,
  -- El PRIMER recibo GUARDADO del servicio: el ancla de la ventana (no el
  -- recibo con la casilla, que puede ser uno regenerado semanas después).
  fecha_entrega     timestamptz,
  estado            text NOT NULL DEFAULT 'ENVIANDO'
                    CHECK (estado IN ('ENVIANDO', 'ENVIADO', 'ERROR', 'EXCLUIDO')),
  motivo_exclusion  text,
  mensaje           text,
  whatsapp_destino  text,
  linea_wa          text,
  mensaje_id        text,
  fecha_envio       timestamptz,
  enviado_por       uuid REFERENCES public.personal(id) ON DELETE SET NULL,
  intentos          integer NOT NULL DEFAULT 0,
  error             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.avisos_capsula IS
  'Aviso a la familia de la Cápsula de los Recuerdos entregada en la recogida (migr. 245). Uno por servicio; ENVIANDO se reserva ANTES de ir a Meta (candado). Lo envía el job /jobs/aviso-capsula; se ve en /automatizaciones.';
COMMENT ON COLUMN public.avisos_capsula.mensaje IS
  'El texto completo tal como lo recibió la familia (plantilla con sus dos variables resueltas).';
COMMENT ON COLUMN public.avisos_capsula.mensaje_id IS
  'wa_message_id de Meta: la llave para cruzar con whatsapp_mensajes y saber si le llegó.';
COMMENT ON COLUMN public.avisos_capsula.motivo_exclusion IS
  'Por qué NO se envió (EXCLUIDO): sin WhatsApp, número del personal o de una veterinaria, servicio cancelado…';

-- Por si la tabla ya existiera de un ensayo anterior a esta columna.
ALTER TABLE public.avisos_capsula ADD COLUMN IF NOT EXISTS clinica text;

CREATE INDEX IF NOT EXISTS idx_avisos_capsula_estado ON public.avisos_capsula (estado);
CREATE INDEX IF NOT EXISTS idx_avisos_capsula_envio  ON public.avisos_capsula (fecha_envio);

DROP TRIGGER IF EXISTS trg_avisos_capsula_updated ON public.avisos_capsula;
CREATE TRIGGER trg_avisos_capsula_updated BEFORE UPDATE ON public.avisos_capsula
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Lee y escribe el backend (rol orbit_backend); el frontend solo lee.
-- ⚠️ Sin el GRANT a orbit_backend el job falla MUDO.
-- anon no ve nada (teléfonos y textos a familias): REVOKE explícito, no solo RLS.
REVOKE ALL ON TABLE public.avisos_capsula FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.avisos_capsula TO orbit_backend;
GRANT SELECT ON TABLE public.avisos_capsula TO authenticated, service_role;
ALTER TABLE public.avisos_capsula ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_read ON public.avisos_capsula;
CREATE POLICY auth_read ON public.avisos_capsula
  FOR SELECT TO authenticated USING (true);

-- ── Configuración ───────────────────────────────────────────────────────────
-- `plantilla` en NULL a propósito: la siembra `scripts/crear-plantilla-aviso-capsula.mjs
-- estado` cuando Meta la aprueba. Encendido sin plantilla = no sale nada.
INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('AVISO_CAPSULA', 'activo', 'false'::jsonb,
   'Interruptor del aviso de la Cápsula de los Recuerdos (migr. 245). Encender en /automatizaciones cuando Meta apruebe la plantilla y haya foto.'),
  ('AVISO_CAPSULA', 'plantilla', 'null'::jsonb,
   'Plantilla aprobada en la WABA de FAMILIAS (capsula_recuerdos_entregada, UTILITY, cabecera de IMAGEN, {{1}} mascota, {{2}} frase del lugar). La siembra scripts/crear-plantilla-aviso-capsula.mjs estado. NULL → no se envía nada.'),
  ('AVISO_CAPSULA', 'arranque_desde', 'null'::jsonb,
   'Solo recogidas (y primer recibo del servicio) desde esta fecha. Se fija sola al encender en /automatizaciones.'),
  ('AVISO_CAPSULA', 'imagen_url', 'null'::jsonb,
   'Foto informativa de la cápsula: URL https PÚBLICA (Meta la baja en cada envío). Si es NULL se usa el archivo asignado a la cabecera de la plantilla en Plantillas → Datos.'),
  ('AVISO_CAPSULA', 'horas_max_atraso', '24'::jsonb,
   'Si el PRIMER recibo del servicio (o la recogida) es de hace más de estas horas, no hay aviso; un recibo regenerado después no reabre la ventana («se dejó el mismo día» dicho días después confunde).'),
  ('AVISO_CAPSULA', 'max_envios_por_corrida', '20'::jsonb,
   'Tope de envíos por corrida del job (corre cada 10 minutos).')
ON CONFLICT (modulo, clave) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- 🪤 ORDEN: migración → backend (scp + docker compose build) → cron.
-- Sin la migración, la tarjeta de /automatizaciones sale «no disponible» y el
-- job falla (tabla inexistente) sin tocar nada más.
--
-- ============================================================================
-- VERIFICACIÓN (tras aplicar):
--   SELECT count(*) FROM avisos_capsula;                                                  -- 0
--   SELECT clave, valor FROM config_operativa WHERE modulo='AVISO_CAPSULA' ORDER BY clave; -- 6 filas, activo=false
--   SELECT has_table_privilege('orbit_backend','public.avisos_capsula','INSERT');          -- t
--   SELECT relrowsecurity FROM pg_class WHERE relname = 'avisos_capsula';                  -- t
--   SELECT has_table_privilege('anon','public.avisos_capsula','SELECT');                   -- f
--   -- La señal existe: el trigger de la 147 sigue en pie.
--   SELECT tgname FROM pg_trigger WHERE tgname = 'trg_recibo_entrega_basicos';             -- 1 fila
--   -- Cuántas habría al día (ensayo de volumen, solo lectura):
--   SELECT (rt.created_at AT TIME ZONE 'America/Bogota')::date AS dia, count(DISTINCT rt.servicio_id)
--     FROM recibos_tecnico rt
--    WHERE rt.estado = 'GUARDADO' AND rt.datos_form->>'entrega_rec_basicos' = 'true'
--      AND rt.created_at >= now() - interval '14 days'
--      AND EXISTS (SELECT 1 FROM servicio_recordatorios sr JOIN recordatorios r ON r.id = sr.recordatorio_id
--                   WHERE sr.servicio_id = rt.servicio_id AND sr.origen IN ('PLAN','VIP')
--                     AND sr.estado = 'ENTREGADO'
--                     AND lower(translate(r.nombre,'áéíóúÁÉÍÓÚ','aeiouAEIOU')) LIKE '%capsula%')
--    GROUP BY 1 ORDER BY 1;
--
-- REVERSA:
--   BEGIN;
--     DROP TABLE IF EXISTS public.avisos_capsula;
--     DELETE FROM public.config_operativa WHERE modulo = 'AVISO_CAPSULA';
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
-- ============================================================================
