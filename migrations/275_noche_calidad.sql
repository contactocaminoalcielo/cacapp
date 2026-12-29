-- El motor de calidad no barre clientes ni maneja la cola principal.
-- Tiene un único encargo por pieza, supeditado al turno activo y a flock.
BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE TABLE IF NOT EXISTS public.studio_noche_control (
  tarea_id uuid PRIMARY KEY REFERENCES public.studio_noche_piezas(id),
  servicio_id uuid NOT NULL,
  item_id uuid NOT NULL,
  tipo text NOT NULL CHECK(tipo IN ('VIDEO','MEMORIAL','SHORT')),
  motor text,
  estado text NOT NULL CHECK(estado IN ('SOLICITADO','EN_CURSO','GENERADO','APROBADO','PUBLICADO','REVISION','ERROR','PENDIENTE')),
  fase text NOT NULL CHECK(fase IN ('COMPROBAR','PUBLICAR')),
  motivo text NOT NULL,
  solicitado_en timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.studio_noche_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_noche_control FROM PUBLIC, anon, authenticated, orbit_backend;
GRANT SELECT, INSERT, UPDATE ON public.studio_noche_control TO orbit_backend;
DROP POLICY IF EXISTS noche_control_backend ON public.studio_noche_control;
CREATE POLICY noche_control_backend ON public.studio_noche_control TO orbit_backend USING (true) WITH CHECK (true);
CREATE INDEX IF NOT EXISTS noche_control_espera ON public.studio_noche_control(solicitado_en) WHERE estado='SOLICITADO';
COMMIT;
