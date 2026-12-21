-- La prueba y el PDF son privados. Solo se sirven desde la API con rol y
-- comprobación de vigencia. Se conserva el historial de cada ítem.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.studio_altares (
  item uuid NOT NULL REFERENCES public.servicio_recordatorios(id) ON DELETE CASCADE,
  numero integer NOT NULL,
  PRIMARY KEY (item,numero),
  fuente text NOT NULL,
  version uuid NOT NULL,
  estado text NOT NULL CHECK (estado IN ('EN_COLA','GENERANDO','REVISION','APROBADO','ERROR','BLOQUEADO')),
  duracion_ms integer,
  informe jsonb NOT NULL DEFAULT '[]'::jsonb,
  motivo text,
  prueba bytea,
  pdf bytea,
  intentos integer NOT NULL DEFAULT 1,
  actualizado timestamptz NOT NULL DEFAULT now(),
  aprobado_por uuid,
  aprobado_en timestamptz,
  CHECK ((estado IN ('REVISION','APROBADO')) = (pdf IS NOT NULL AND prueba IS NOT NULL))
);
ALTER TABLE public.studio_altares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_altares FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.studio_altares TO orbit_backend;
DROP POLICY IF EXISTS motor ON public.studio_altares;
CREATE POLICY motor ON public.studio_altares FOR ALL TO orbit_backend USING (true) WITH CHECK (true);

-- Ahora la aprobación humana tiene efecto real. Solo los roles de Studio
-- pueden cambiarla (misma función de coordinación de la migración 188).
DROP POLICY IF EXISTS auth_full ON public.studio_config;
DROP POLICY IF EXISTS studio_coordinacion ON public.studio_config;
CREATE POLICY studio_coordinacion ON public.studio_config FOR ALL TO authenticated
  USING (public.es_coordinacion()) WITH CHECK (public.es_coordinacion());
GRANT SELECT ON public.studio_config, public.oferta_respuestas TO orbit_backend;
DROP POLICY IF EXISTS studio_motor ON public.studio_config;
CREATE POLICY studio_motor ON public.studio_config FOR SELECT TO orbit_backend USING (true);

-- Solo se fija el diseño del altar. Los ajustes del photobook no cambian.
INSERT INTO public.studio_config (clave, valor) VALUES ('disenos','{"altar":{"estilo":"azahar"}}')
ON CONFLICT (clave) DO UPDATE SET valor = jsonb_set(studio_config.valor,'{altar}',
  coalesce(studio_config.valor->'altar','{}') || '{"estilo":"azahar"}'), updated_at = now()
WHERE studio_config.valor #>> '{altar,estilo}' IS NULL;
NOTIFY pgrst, 'reload schema';
COMMIT;
