-- Una fila por versión. El nombre, el contacto y la foto quedan en el PDF
-- privado y en la ficha original, fuera de las tablas públicas de consulta.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.studio_memopets (
  item uuid NOT NULL REFERENCES public.servicio_recordatorios(id) ON DELETE CASCADE,
  numero integer NOT NULL,
  PRIMARY KEY (item, numero),
  version uuid NOT NULL UNIQUE,
  fuente text NOT NULL,
  foto_clave text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('EN_COLA','GENERANDO','REVISION','APROBADO','ERROR','BLOQUEADO')),
  intentos integer NOT NULL DEFAULT 1,
  actualizado timestamptz NOT NULL DEFAULT now(),
  duracion_ms integer,
  ajustes jsonb,
  encuadre jsonb,
  informe jsonb NOT NULL DEFAULT '[]'::jsonb,
  motivo text,
  original bytea,
  pdf bytea,
  aprobado_por uuid,
  aprobado_en timestamptz,
  CHECK ((estado IN ('REVISION','APROBADO')) = (pdf IS NOT NULL)),
  CHECK ((estado IN ('REVISION','APROBADO')) = (original IS NOT NULL)),
  CHECK ((estado = 'APROBADO') = (aprobado_en IS NOT NULL))
);

ALTER TABLE public.studio_memopets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_memopets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.studio_memopets TO orbit_backend;
DROP POLICY IF EXISTS motor ON public.studio_memopets;
CREATE POLICY motor ON public.studio_memopets FOR ALL TO orbit_backend USING (true) WITH CHECK (true);
COMMIT;
