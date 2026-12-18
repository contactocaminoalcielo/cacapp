BEGIN;
SET LOCAL lock_timeout='4s';
ALTER TABLE public.piezas_digitales ADD COLUMN IF NOT EXISTS control_auto jsonb;
CREATE TABLE IF NOT EXISTS public.calidad_digital(
  servicio_id uuid NOT NULL REFERENCES public.servicios(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK(tipo IN ('VIDEO','SHORT','MEMORIAL')),
  corte text NOT NULL, estado text NOT NULL CHECK(estado IN ('REVISION','PRIVADO','APROBADO','SUBIENDO','VERIFICAR','PUBLICADO')),
  detalle text NOT NULL, externo text, actualizado timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(servicio_id,tipo)
);
ALTER TABLE public.calidad_digital ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calidad_digital FROM PUBLIC,anon,authenticated;
UPDATE public.config_operativa SET valor='false'::jsonb WHERE modulo='DIGITALES'
 AND clave IN ('envio_automatico_activo','envio_estudio_activo') AND valor='true'::jsonb;
COMMIT;
