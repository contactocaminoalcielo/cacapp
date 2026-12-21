-- La clave del hilo puede diferir del identificador del comentario principal.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.redes_mensajes
  ADD COLUMN IF NOT EXISTS hilo_youtube text,
  DROP CONSTRAINT IF EXISTS redes_mensajes_canal_check;
ALTER TABLE public.redes_mensajes ADD CONSTRAINT redes_mensajes_canal_check CHECK (
  (canal IN ('FACEBOOK','INSTAGRAM','GOOGLE') AND hilo_youtube IS NULL)
  OR (canal='YOUTUBE' AND tipo='COMENTARIO' AND hilo_youtube IS NOT NULL)
);
COMMIT;
