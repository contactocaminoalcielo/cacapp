-- Cola privada del backend. Solo contiene autorizaciones nuevas del Estudio.
BEGIN;
CREATE TABLE IF NOT EXISTS public.estudio_entregas (
  servicio_id uuid PRIMARY KEY REFERENCES public.servicios(id),
  item_id uuid NOT NULL,
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{64}$'),
  video_url text NOT NULL UNIQUE,
  aprobado_por uuid NOT NULL,
  aprobado_en timestamptz NOT NULL DEFAULT now(),
  estado text NOT NULL DEFAULT 'ESPERA' CHECK (estado IN ('ESPERA','ENVIANDO','ENVIADO','REVISAR')),
  actualizado timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.estudio_entregas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.estudio_entregas FROM PUBLIC, anon, authenticated;
INSERT INTO public.config_operativa (modulo,clave,valor,descripcion)
VALUES ('DIGITALES','envio_estudio_activo','false'::jsonb,'Envío exclusivo de pedidos aprobados en Estudio. Mantener apagado el envío general en este modo.')
ON CONFLICT (modulo,clave) DO NOTHING;
COMMIT;
