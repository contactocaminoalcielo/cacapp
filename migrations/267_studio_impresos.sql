-- Postales y afiches. Las fotos originales se mantienen en sus líneas.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.studio_impresos (
  item uuid NOT NULL REFERENCES public.servicio_recordatorios(id) ON DELETE CASCADE,
  numero integer NOT NULL,
  PRIMARY KEY (item,numero),
  version uuid NOT NULL UNIQUE,
  fuente text NOT NULL,
  foto_clave text NOT NULL,
  estado text NOT NULL CHECK (estado IN ('EN_COLA','GENERANDO','REVISION','APROBADO','ERROR','BLOQUEADO')),
  intentos integer NOT NULL DEFAULT 1,
  actualizado timestamptz NOT NULL DEFAULT now(),
  duracion_ms integer,
  ajustes jsonb,
  encuadres jsonb,
  informe jsonb NOT NULL DEFAULT '[]'::jsonb,
  motivo text,
  prueba bytea,
  pdf bytea,
  aprobado_por uuid,
  aprobado_en timestamptz,
  CHECK ((estado IN ('REVISION','APROBADO')) = (pdf IS NOT NULL)),
  CHECK ((estado IN ('REVISION','APROBADO')) = (prueba IS NOT NULL)),
  CHECK ((estado = 'APROBADO') = (aprobado_en IS NOT NULL))
);

ALTER TABLE public.studio_impresos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_impresos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.studio_impresos TO orbit_backend;
DROP POLICY IF EXISTS motor ON public.studio_impresos;
CREATE POLICY motor ON public.studio_impresos FOR ALL TO orbit_backend USING (true) WITH CHECK (true);
COMMIT;
