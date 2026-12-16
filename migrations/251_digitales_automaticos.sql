-- 251 · Digitales automáticos: memorial y short se generan solos al llegar las
-- fotos, un agente los revisa y redacta la descripción, y una persona aprueba.
-- Idempotente. Todo nace APAGADO: se enciende desde config_operativa.

-- ── 1. Lo que el equipo de agentes deja en cada pieza ───────────────────────
ALTER TABLE public.piezas_digitales
  ADD COLUMN IF NOT EXISTS descripcion     text,
  ADD COLUMN IF NOT EXISTS revision_ia     jsonb,
  ADD COLUMN IF NOT EXISTS revision_ia_en  timestamptz,
  ADD COLUMN IF NOT EXISTS alerta          text,
  ADD COLUMN IF NOT EXISTS generado_auto   boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.piezas_digitales.descripcion IS
  'Texto con el que se publica la pieza en la red (caption de Instagram / descripción de YouTube). Lo redacta el agente y la persona que aprueba puede corregirlo.';
COMMENT ON COLUMN public.piezas_digitales.revision_ia IS
  'Dictamen del agente Director: {veredicto: APROBAR|REVISAR, observaciones: [..], personas: bool, modelo}. Es una opinión: quien aprueba es una persona.';
COMMENT ON COLUMN public.piezas_digitales.alerta IS
  'Aviso visible al aprobar (p. ej. aparecen personas). No bloquea la publicación.';

-- ── 2. Interruptores ────────────────────────────────────────────────────────
INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('DIGITALES', 'auto_generar_activo', 'false'::jsonb,
   'Genera solos el memorial y el short cuando llegan las fotos de la familia. Apagado por defecto.'),
  ('DIGITALES', 'auto_generar_desde', to_jsonb(now()),
   'Solo se generan solos los servicios cuyas fotos llegaron desde esta fecha (no se reprocesa lo anterior).'),
  ('DIGITALES', 'auto_generar_max_por_corrida', '2'::jsonb,
   'Cuántos servicios se ponen a generar en cada corrida del job (cada 10 min). Un render ocupa el servidor.'),
  ('DIGITALES', 'revision_ia_activa', 'false'::jsonb,
   'El agente Director mira fotogramas de cada memorial y short generado, deja observaciones y redacta la descripción. Envía imágenes a Claude y tiene costo.'),
  ('DIGITALES', 'short_frase', '"Siempre en nuestro corazón"'::jsonb,
   'Frase de cierre del short cuando la familia no escribió una.')
ON CONFLICT (modulo, clave) DO NOTHING;
