-- El planificador de envíos lee url_publica. Un Reel manual no debe dispararlo.
BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE public.piezas_digitales ADD COLUMN IF NOT EXISTS ig_permalink text;
COMMENT ON COLUMN public.piezas_digitales.ig_permalink IS
  'Enlace de Instagram para publicación manual desde Digitales. No habilita envío automático.';
COMMIT;
