-- 268_seguimiento_recordatorios.sql
--
-- LÍNEA DE TIEMPO de los recordatorios para la familia (pedido de David,
-- 23-dic-2026): una página pública «como la guía de un envío» y un WhatsApp en
-- cada una de sus siete etapas. Reglas en
-- orbit-backend/src/seguimiento-recordatorios-reglas.js.
--
--   seguimiento_recordatorios  una fila por servicio: el código del enlace y la
--                              hora de cada etapa.
--   seguimiento_avisos         una fila por (servicio, etapa): es el candado que
--                              impide avisar dos veces lo mismo.
--
-- No toca ninguna tabla existente ni agrega disparadores: el estado se LEE de
-- servicios, servicio_recordatorios y entregas. Arranca APAGADO y sin plantillas.

BEGIN;

CREATE TABLE IF NOT EXISTS public.seguimiento_recordatorios (
  servicio_id       uuid PRIMARY KEY REFERENCES public.servicios(id) ON DELETE CASCADE,
  -- Secreto PROPIO del enlace (122 bits). No es `codigo_fotos`: aquel abre el
  -- portal donde se cargan fotos y datos de entrega.
  codigo            text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '')
                    CHECK (codigo ~ '^[0-9a-f]{32}$'),
  plazo             text,
  recibidas_en      timestamptz NOT NULL DEFAULT now(),
  diseno_en         timestamptz,
  casi_listos_en    timestamptz,
  listos_en         timestamptz,
  con_mensajero_en  timestamptz,
  en_ruta_en        timestamptz,
  entregados_en     timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.seguimiento_recordatorios IS
  'Línea de tiempo pública de los recordatorios (migr. 268). La escribe solo orbit-backend; si una etapa deja de cumplirse, su hora vuelve a NULL.';

CREATE TABLE IF NOT EXISTS public.seguimiento_avisos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_id       uuid NOT NULL REFERENCES public.seguimiento_recordatorios(servicio_id) ON DELETE CASCADE,
  etapa             smallint NOT NULL CHECK (etapa BETWEEN 1 AND 7),
  estado            text NOT NULL DEFAULT 'ENVIANDO'
                    CHECK (estado IN ('ENVIANDO', 'ENVIADO', 'ERROR', 'OMITIDO')),
  motivo            text,
  mensaje           text,
  whatsapp_destino  text,
  linea_wa          text,
  mensaje_id        text,
  fecha_envio       timestamptz,
  enviado_por       uuid REFERENCES public.personal(id),
  intentos          integer NOT NULL DEFAULT 0,
  error             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (servicio_id, etapa)
);

COMMENT ON TABLE public.seguimiento_avisos IS
  'WhatsApp de cada etapa de la línea de tiempo (migr. 268). UNIQUE(servicio_id, etapa): una etapa se avisa una sola vez. OMITIDO = no salió porque ya iba en una posterior.';

CREATE INDEX IF NOT EXISTS idx_seguimiento_avisos_estado ON public.seguimiento_avisos (estado);
CREATE INDEX IF NOT EXISTS idx_seguimiento_avisos_envio  ON public.seguimiento_avisos (fecha_envio);

INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('SEGUIMIENTO_RECORDATORIOS', 'activo', 'false'::jsonb,
   'Interruptor de la línea de tiempo y sus avisos. Encender en /automatizaciones cuando Meta apruebe las siete plantillas.'),
  ('SEGUIMIENTO_RECORDATORIOS', 'arranque_desde', 'null'::jsonb,
   'Solo servicios cuyas fotos llegaron desde esta fecha. Se fija sola al encender en /automatizaciones.'),
  ('SEGUIMIENTO_RECORDATORIOS', 'plantilla', 'null'::jsonb,
   'Las siete plantillas aprobadas. Las siembra scripts/crear-plantillas-seguimiento.mjs estado.'),
  ('SEGUIMIENTO_RECORDATORIOS', 'porcentaje_casi_listos', '70'::jsonb,
   'Porcentaje de piezas terminadas para «pronto a finalizar».'),
  ('SEGUIMIENTO_RECORDATORIOS', 'hora_desde', '8'::jsonb, 'Los avisos salen desde esta hora (Bogotá).'),
  ('SEGUIMIENTO_RECORDATORIOS', 'hora_hasta', '19'::jsonb, 'Los avisos salen hasta esta hora (Bogotá).'),
  ('SEGUIMIENTO_RECORDATORIOS', 'minutos_entre_avisos', '60'::jsonb,
   'Respiro mínimo entre dos avisos a la misma familia (no aplica a «en camino» ni «entregados»).'),
  ('SEGUIMIENTO_RECORDATORIOS', 'max_envios_por_corrida', '30'::jsonb,
   'Tope de envíos por corrida del job (corre cada 5 minutos).')
ON CONFLICT (modulo, clave) DO NOTHING;

-- Nada para `anon`: la página pública pasa por el backend, que valida el código.
-- `authenticated` solo lee. ⚠️ Sin el GRANT a orbit_backend el job falla MUDO.
REVOKE ALL ON TABLE public.seguimiento_recordatorios, public.seguimiento_avisos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.seguimiento_recordatorios, public.seguimiento_avisos TO authenticated;
GRANT ALL    ON TABLE public.seguimiento_recordatorios, public.seguimiento_avisos TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.seguimiento_recordatorios, public.seguimiento_avisos TO orbit_backend;

ALTER TABLE public.seguimiento_recordatorios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seguimiento_avisos        ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS seguimiento_rec_auth_select ON public.seguimiento_recordatorios;
CREATE POLICY seguimiento_rec_auth_select ON public.seguimiento_recordatorios
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS seguimiento_avisos_auth_select ON public.seguimiento_avisos;
CREATE POLICY seguimiento_avisos_auth_select ON public.seguimiento_avisos
  FOR SELECT TO authenticated USING (true);

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ============================================================================
-- VERIFICACIÓN (tras aplicar):
--   SELECT clave, valor FROM config_operativa WHERE modulo='SEGUIMIENTO_RECORDATORIOS' ORDER BY 1; -- 8, activo=false
--   SELECT has_table_privilege('orbit_backend','public.seguimiento_avisos','INSERT'),              -- t
--          has_table_privilege('anon','public.seguimiento_recordatorios','SELECT');                -- f
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE relname IN ('seguimiento_recordatorios','seguimiento_avisos');                          -- t, t
--
-- REVERSA:
--   BEGIN;
--     DROP TABLE IF EXISTS public.seguimiento_avisos, public.seguimiento_recordatorios;
--     DELETE FROM public.config_operativa WHERE modulo = 'SEGUIMIENTO_RECORDATORIOS';
--   COMMIT;
-- ============================================================================
