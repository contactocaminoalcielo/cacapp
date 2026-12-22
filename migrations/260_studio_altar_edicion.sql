-- El ajuste, la referencia y el PDF pertenecen a una versión privada del altar.
BEGIN;
SET LOCAL lock_timeout='4s';
ALTER TABLE public.studio_altares
  ADD COLUMN IF NOT EXISTS generado_en timestamptz,
  ADD COLUMN IF NOT EXISTS original bytea,
  ADD COLUMN IF NOT EXISTS foto_clave text,
  ADD COLUMN IF NOT EXISTS ajustes jsonb,
  ADD COLUMN IF NOT EXISTS encuadre jsonb;
UPDATE public.studio_altares SET generado_en=actualizado
  WHERE generado_en IS NULL AND estado IN ('APROBADO','REVISION','ERROR','BLOQUEADO');
-- Una única lectura reciente de los límites del contenedor, sin datos de los pedidos.
CREATE TABLE IF NOT EXISTS public.studio_altar_pulso (
  unico boolean PRIMARY KEY DEFAULT true CHECK (unico),
  actualizado timestamptz NOT NULL DEFAULT now(),
  memoria_mb real,
  cpu_porcentaje real
);
ALTER TABLE public.studio_altar_pulso ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_altar_pulso FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.studio_altar_pulso TO orbit_backend;
DROP POLICY IF EXISTS motor ON public.studio_altar_pulso;
CREATE POLICY motor ON public.studio_altar_pulso FOR ALL TO orbit_backend USING(true) WITH CHECK(true);
COMMIT;
