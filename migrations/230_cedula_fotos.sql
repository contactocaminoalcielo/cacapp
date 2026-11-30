-- ════════════════════════════════════════════════════════════════════════════
-- 230 — Cédulas: las demás fotos de la cédula (huella, QR y otra foto para la
--       mini) — pedido de David del 30-nov-2026, tras el primer pedido de prueba
-- ════════════════════════════════════════════════════════════════════════════
-- «El enlace solo me pide foto de la cara de la mascota; falta la foto del QR y
-- de la huella o patica; si se pide combo debe permitirme generar o cargar otra
-- foto para la mini cédula.»
--
-- Hasta aquí la línea guardaba UNA foto (`imagenes_urls` = [original, carita]).
-- Ahora cada cédula tiene «ranuras» de fotos con nombre:
--
--   cedula_fotos = {
--     "cara":   { "original": "...", "recorte": "..." },   -- la de la mascota
--     "mini":   { "original": "...", "recorte": "..." },   -- otra, solo para la mini (opcional)
--     "huella": { "original": "...", "recorte": "..." },   -- la patica (opcional: si falta, la del diseño)
--     "qr":     { "original": "..." }                      -- foto del QR (opcional: si falta, lo genera Orbit)
--   }
--
-- Cada valor es una URL pública de `fotos-clientes` (lo que sube el formulario)
-- o una ruta del bucket `evidencias` (lo que carga coordinación desde Ajustar).
-- NULL = cédula de antes: se sigue leyendo `imagenes_urls`. La forma la valida
-- el backend (`limpiarFotos` en cedula-arte.js).
--
-- Aditiva e idempotente. ⚠️ ORDEN: esta migración → orbit-recorte → backend → frontend.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.compra_recordatorio_items
  ADD COLUMN IF NOT EXISTS cedula_fotos jsonb;

COMMIT;

-- VERIFICAR:
--   SELECT count(*) FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'compra_recordatorio_items'
--      AND column_name = 'cedula_fotos';                                   -- 1
--
-- REVERTIR:
--   ALTER TABLE public.compra_recordatorio_items DROP COLUMN cedula_fotos;
