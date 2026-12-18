-- Una fila por intervención externa. La reserva y el resultado viven junto
-- al mensaje para que nunca haya dos respuestas al mismo evento.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS public.redes_categorias (
  clave text PRIMARY KEY,
  automatica boolean NOT NULL DEFAULT false,
  actualizado_por uuid,
  actualizado_en timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT automatica OR clave IN ('SALUDO','GRACIAS','POSITIVA','INFORMACION','PRECIO','URGENCIA','SEGUIMIENTO'))
);
INSERT INTO public.redes_categorias (clave,automatica) VALUES
  ('SALUDO',true), ('GRACIAS',true), ('POSITIVA',true), ('INFORMACION',true),
  ('PRECIO',true), ('URGENCIA',true), ('SEGUIMIENTO',true),
  ('QUEJA',false), ('OTRO',false)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.redes_mensajes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cuenta text NOT NULL,
  canal text NOT NULL CHECK (canal IN ('FACEBOOK','INSTAGRAM','GOOGLE')),
  tipo text NOT NULL CHECK (tipo IN ('COMENTARIO','DM','RESENA')),
  externo text NOT NULL,
  autor text,
  texto text NOT NULL,
  adjunto boolean NOT NULL DEFAULT false,
  estrellas smallint CHECK (estrellas BETWEEN 1 AND 5),
  fecha timestamptz NOT NULL,
  creado timestamptz NOT NULL DEFAULT now(),
  estado text NOT NULL DEFAULT 'PENDIENTE' CHECK (estado IN
    ('PENDIENTE','PROCESANDO','REVISION','LISTO','ENVIANDO','ENVIADO','DESCARTADO','FALLIDO','VERIFICAR')),
  categoria text REFERENCES public.redes_categorias,
  motivo text,
  borrador text,
  respuesta text,
  revisado_por uuid,
  revisado_en timestamptz,
  actualizado timestamptz NOT NULL DEFAULT now(),
  publicado timestamptz,
  id_respuesta text,
  error text,
  UNIQUE (cuenta,tipo,externo),
  CHECK ((tipo='RESENA')=(canal='GOOGLE')),
  CHECK (tipo <> 'DM' OR autor IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS redes_cola ON public.redes_mensajes (estado, id);
CREATE INDEX IF NOT EXISTS redes_dm ON public.redes_mensajes (cuenta,autor,fecha DESC) WHERE tipo='DM';
CREATE TABLE IF NOT EXISTS public.redes_control (
  cuenta text PRIMARY KEY,
  consulta timestamptz,
  ultimo_evento timestamptz,
  error text
);
ALTER TABLE public.redes_categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redes_mensajes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.redes_control ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.redes_mensajes, public.redes_categorias, public.redes_control FROM PUBLIC, anon, authenticated;
COMMIT;
