-- ════════════════════════════════════════════════════════════════════════════
-- 229 — Módulo de cédulas: el formulario propio que reemplaza los dos Google
--       Forms («Diseña tu cédula», familias y veterinarias) — pedido de David
--       del 27-nov-2026
-- ════════════════════════════════════════════════════════════════════════════
-- Hoy la cédula se pide por WhatsApp y los datos llegan por dos Google Forms a
-- dos hojas de cálculo; la foto y el pago van aparte y nadie le sigue el rastro.
-- Desde aquí el pedido se llena en /#/cedula (familias) o /#/cedula?c=TOKEN
-- (veterinaria aliada, con su enlace de siempre) y cae en Compras de
-- recordatorios, que ya tiene Producción, Finanzas, entrega con mensajero y el
-- PDF de la cédula.
--
-- Decisiones:
--   · TRES productos, precios de David (27-nov): Cédula grande $32.000, Mini
--     cédula $21.000, Combo (grande + mini) $43.000. La mini «raza pequeña» y
--     «raza grande» es SOLO tamaño: mismo precio, va como dato de la línea.
--   · Se reconocen por `recordatorios.cedula_tipo`, no por el nombre: el
--     formulario necesita saber cuál es cuál (la mini pide el tamaño).
--   · La «Cédula de mascota» que sembró la 168 con precio $0 pasa a ser la
--     Cédula grande: se renombra y queda en $32.000 (precio público en NULL =
--     el de siempre). Las compras viejas no cambian: guardan nombre y precio
--     como snapshot.
--   · Veterinarias: 50 % del precio (config CEDULAS.descuento_aliado_pct). La
--     compra queda con `aliado_id` y se entrega en el establecimiento.
--   · UNA compra por mascota. Una veterinaria pide cédulas de mascotas de
--     dueños distintos, y cada compra de este módulo es cliente + mascota. Lo
--     que se envió junto se ata con `pedido_grupo`.
--   · Las fotos usan la carpeta del borrador de la 200 (compra-web/<borrador>/):
--     no hay política de storage nueva.
--
-- Aditiva e idempotente. ⚠️ ORDEN: esta migración → backend → frontend.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. Catálogo: qué producto es qué cédula ────────────────────────────────
ALTER TABLE public.recordatorios
  ADD COLUMN IF NOT EXISTS cedula_tipo text
    CHECK (cedula_tipo IS NULL OR cedula_tipo IN ('GRANDE', 'MINI', 'COMBO'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_recordatorios_cedula_tipo
  ON public.recordatorios (cedula_tipo) WHERE cedula_tipo IS NOT NULL;

-- La «Cédula de mascota» de la 168 pasa a ser la grande (si aún no hay una).
UPDATE public.recordatorios r
   SET cedula_tipo    = 'GRANDE',
       nombre         = 'Cédula grande',
       descripcion    = 'Documento de identidad de tu mascota, tamaño cédula, con su foto y sus datos.',
       precio_base    = 32000,
       precio_publico = NULL,
       campos_texto   = '[{"label":"Fecha de nacimiento","cantidad":1},{"label":"Ciudad de nacimiento","cantidad":1},{"label":"Color","cantidad":1}]'::jsonb,
       activo         = true
 WHERE r.id = (SELECT id FROM public.recordatorios
                WHERE nombre ILIKE 'c_dula de mascota%' ORDER BY id LIMIT 1)
   AND NOT EXISTS (SELECT 1 FROM public.recordatorios WHERE cedula_tipo = 'GRANDE');

INSERT INTO public.recordatorios
  (nombre, descripcion, categoria, requiere_imagen, solo_nombre, precio_base,
   max_fotos, campos_texto, tiempo_produccion_dias, recolecta_tecnico, activo, cedula_tipo)
SELECT v.nombre, v.descripcion, 'fisico', true, false, v.precio, 1, v.campos::jsonb, 3, false, true, v.tipo
  FROM (VALUES
    ('GRANDE', 'Cédula grande', 32000,
     'Documento de identidad de tu mascota, tamaño cédula, con su foto y sus datos.',
     '[{"label":"Fecha de nacimiento","cantidad":1},{"label":"Ciudad de nacimiento","cantidad":1},{"label":"Color","cantidad":1}]'),
    ('MINI', 'Mini cédula', 21000,
     'La cédula en pequeño, para llevar en el collar. Viene en tamaño raza pequeña o raza grande.',
     '[{"label":"Fecha de nacimiento","cantidad":1},{"label":"Ciudad de nacimiento","cantidad":1},{"label":"Color","cantidad":1},{"label":"Tamaño de la mini cédula","cantidad":1}]'),
    ('COMBO', 'Combo cédula grande + mini', 43000,
     'La cédula grande y la mini cédula para el collar, juntas.',
     '[{"label":"Fecha de nacimiento","cantidad":1},{"label":"Ciudad de nacimiento","cantidad":1},{"label":"Color","cantidad":1},{"label":"Tamaño de la mini cédula","cantidad":1}]')
  ) AS v(tipo, nombre, precio, descripcion, campos)
 WHERE NOT EXISTS (SELECT 1 FROM public.recordatorios r WHERE r.cedula_tipo = v.tipo);

-- ─── 2. Compra: de qué veterinaria vino y con qué otras se pidió ────────────
ALTER TABLE public.compras_recordatorios
  ADD COLUMN IF NOT EXISTS aliado_id    uuid REFERENCES public.aliados(id_aliado),
  ADD COLUMN IF NOT EXISTS pedido_grupo uuid;

CREATE INDEX IF NOT EXISTS idx_compras_rec_aliado
  ON public.compras_recordatorios (aliado_id) WHERE aliado_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_compras_rec_pedido_grupo
  ON public.compras_recordatorios (pedido_grupo) WHERE pedido_grupo IS NOT NULL;

ALTER TABLE public.compras_recordatorios DROP CONSTRAINT IF EXISTS compras_rec_origen_check;
ALTER TABLE public.compras_recordatorios
  ADD CONSTRAINT compras_rec_origen_check
  CHECK (origen IN ('INTERNO', 'CATALOGO_WEB', 'OFERTA_POSTERIOR', 'CEDULA_WEB', 'CEDULA_ALIADO'));

-- ─── 3. Autorización de datos: origen nuevo ─────────────────────────────────
ALTER TABLE public.autorizaciones_datos DROP CONSTRAINT IF EXISTS autorizaciones_datos_origen_check;
ALTER TABLE public.autorizaciones_datos ADD CONSTRAINT autorizaciones_datos_origen_check
  CHECK (origen = ANY (ARRAY['SOLICITUD_CLIENTE','SOLICITUD_ALIADO','AFILIACION_ALIADO','PORTAL_FOTOS',
    'PORTAL_PLANTA','PORTAL_VISITA','REGISTRO_INTERNO','REVOCACION','COMPRA_RECORDATORIOS',
    'CATALOGO_RECORDATORIOS','OFERTA_POSTERIOR','FORMULARIO_CEDULAS']));

-- ─── 4. Configuración del formulario ────────────────────────────────────────
INSERT INTO public.config_operativa (modulo, clave, valor, descripcion) VALUES
  ('CEDULAS', 'activo',               'true'::jsonb, 'El formulario /#/cedula recibe pedidos'),
  ('CEDULAS', 'descuento_aliado_pct', '50'::jsonb,   'Descuento de la cédula para veterinarias aliadas (%)'),
  ('CEDULAS', 'valor_envio',          '0'::jsonb,    'Valor fijo del envío de un pedido de cédulas de una familia'),
  ('CEDULAS', 'datos_pago',           '""'::jsonb,   'Cómo pagar las cédulas; vacío = los datos de pago del catálogo')
ON CONFLICT (modulo, clave) DO NOTHING;

-- ─── 5. Ajustes a mano de una cédula (David, 30-nov-2026) ───────────────────
-- «Desde Orbit pueda hacer ajustes de ubicación o si requiero modificar un
-- texto.» Por línea: qué se movió o se agrandó y qué texto se cambió. NULL = la
-- cédula sale tal como la arma Orbit. La forma la valida el backend
-- (`limpiarAjustes` en cedula-arte.js); el diseño no se guarda aquí.
ALTER TABLE public.compra_recordatorio_items
  ADD COLUMN IF NOT EXISTS cedula_ajustes jsonb;

COMMIT;

-- VERIFICAR:
--   SELECT cedula_tipo, nombre, precio_base, precio_publico, activo, venta_publica
--     FROM public.recordatorios WHERE cedula_tipo IS NOT NULL ORDER BY precio_base;   -- 3 filas: 21000, 32000, 43000
--   SELECT clave, valor FROM public.config_operativa WHERE modulo = 'CEDULAS';        -- 4 filas
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'compras_rec_origen_check';
--
-- REVERTIR (solo si no hay compras con origen CEDULA_*):
--   ALTER TABLE public.compras_recordatorios DROP CONSTRAINT compras_rec_origen_check;
--   ALTER TABLE public.compras_recordatorios ADD CONSTRAINT compras_rec_origen_check
--     CHECK (origen IN ('INTERNO', 'CATALOGO_WEB', 'OFERTA_POSTERIOR'));
--   ALTER TABLE public.compras_recordatorios DROP COLUMN aliado_id, DROP COLUMN pedido_grupo;
--   ALTER TABLE public.compra_recordatorio_items DROP COLUMN cedula_ajustes;
--   DELETE FROM public.config_operativa WHERE modulo = 'CEDULAS';
--   (los productos se desactivan desde Configuración › Recordatorios; no se borran)
