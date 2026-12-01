-- 241_recategorizacion_rango_y_aviso.sql
-- Recategorización por peso VISIBLE y AVISADA a coordinación.
--
-- REPORTE ORBIT 1-dic-2026 (Gestión / Tablero, urgencia alta): «identificar y
-- verificar los cambios de peso hechos en los servicios».
--   1. Mostrar el rango de peso ANTERIOR y el NUEVO («1-10 kg → 11-20 kg»), los
--      kilos y el valor antes/después donde hoy se ve la recategorización.
--   2. Alerta automática al equipo (coordinación/admin) CADA vez que se hace
--      una, sin importar por dónde (Gestión, botón del Kanban, báscula del
--      técnico), y que se pueda marcar como VALIDADA.
--
-- Lo que había: la novedad RECATEGORIZACION_PESO (migr. 075) con una frase
-- libre «⚖️ Precio recategorizado por nuevo peso (Básico, 12.5 kg): valor X →
-- Y» y la traza numérica del valor (089). El rango anterior NO se guardaba en
-- ninguna parte, y nadie se enteraba: la etiqueta aparecía y ya.
--
-- Decisiones:
--  · NO hay tabla nueva: la novedad sigue siendo la ÚNICA fuente de la
--    recategorización (la escribe solo `aplicarRecalculoPorPeso`, que usan los
--    tres caminos). Se le agrega el detalle estructurado (`recategorizacion`
--    jsonb) y la validación (`revisado_por` / `revisado_en`).
--  · El aviso lo da un TRIGGER sobre esa novedad, así que no depende del
--    frontend ni del camino: cualquier INSERT de una RECATEGORIZACION_PESO que
--    movió el precio (incluida una hecha a mano por SQL) avisa por la campana.
--  · Una recalculación de SOLO comisión no avisa: no es una recategorización
--    (mismo criterio de texto que `esRecatSoloComision` en el frontend).
--  · La validación va por RPC (`validar_recategorizacion`) que exige
--    coordinación y, al validar, apaga el aviso de la campana de TODOS: uno
--    valida y a los demás se les quita de encima.
--  · Las notificaciones se pueden vencer o marcar leídas; la validación vive
--    en la novedad, que no se borra. Mismo patrón que la 165 (`*_en`, `*_por`).
--  · Sin backfill: las recategorizaciones viejas no tienen el rango anterior y
--    no se inventa. El frontend muestra de ellas lo que haya (kilos nuevos y
--    valor antes/después) y no ofrece validarlas.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Detalle y validación en la novedad ───────────────────────────────────
ALTER TABLE public.novedades_servicio
  ADD COLUMN IF NOT EXISTS recategorizacion jsonb,
  ADD COLUMN IF NOT EXISTS revisado_por     uuid REFERENCES public.personal(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS revisado_en      timestamptz;

COMMENT ON COLUMN public.novedades_servicio.recategorizacion IS
  'Solo RECATEGORIZACION_PESO (migr. 241): {peso_antes_kg, peso_despues_kg, rango_antes, rango_despues, valor_plan_antes, valor_plan_despues, motivo: peso|especie, origen: GESTION|KANBAN|TECNICO}. Lo que no se sabe NO se escribe.';
COMMENT ON COLUMN public.novedades_servicio.revisado_por IS
  'Quién de coordinación validó la novedad (hoy: recategorizaciones por peso, RPC validar_recategorizacion).';
COMMENT ON COLUMN public.novedades_servicio.revisado_en IS
  'Cuándo se validó. NULL = pendiente de validar.';

-- Las pendientes de validar son pocas frente al total de novedades.
CREATE INDEX IF NOT EXISTS idx_novedades_recat_por_validar
  ON public.novedades_servicio (created_at DESC)
  WHERE tipo_novedad = 'RECATEGORIZACION_PESO' AND revisado_en IS NULL;

-- ── 2. Aviso automático a coordinación ──────────────────────────────────────
-- '11-20KG' → '11-20 kg' (mismo texto que etiquetaRango() del frontend).
CREATE OR REPLACE FUNCTION public.fn_etiqueta_rango_peso(p_rango text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_rango IS NULL OR p_rango = '' THEN NULL
    WHEN upper(p_rango) = 'PETIT'  THEN 'Petit (<1 kg)'
    WHEN upper(p_rango) = 'FELINO' THEN 'Felino (tarifa fija)'
    WHEN upper(p_rango) ~ '^[0-9]+-[0-9]+KG$' THEN regexp_replace(upper(p_rango), 'KG$', ' kg')
    ELSE p_rango
  END
$$;
REVOKE ALL ON FUNCTION public.fn_etiqueta_rango_peso(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_etiqueta_rango_peso(text) TO authenticated, service_role, orbit_backend;

-- SECURITY DEFINER a propósito: la novedad la inserta también el TÉCNICO (app
-- de campo, rol authenticated) y él no puede leer a todo el personal ni
-- escribir notificaciones de otros por RLS. El aviso no puede depender de quién
-- recategorizó. Nunca bloquea: si algo falla, la novedad se guarda igual.
CREATE OR REPLACE FUNCTION public.fn_avisar_recategorizacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rec     jsonb := COALESCE(NEW.recategorizacion, '{}'::jsonb);
  v_autor   uuid;
  v_quien   text;
  v_mascota text;
  v_plan    text;
  v_ra      text := public.fn_etiqueta_rango_peso(v_rec ->> 'rango_antes');
  v_rd      text := public.fn_etiqueta_rango_peso(v_rec ->> 'rango_despues');
  v_partes  text[] := ARRAY[]::text[];
  v_titulo  text;
  v_mensaje text;
  v_origen  text;
BEGIN
  -- Solo comisión (texto con «comisi…» y sin «valor»): no es recategorización.
  IF COALESCE(NEW.descripcion, '') ILIKE '%comisi%'
     AND COALESCE(NEW.descripcion, '') NOT ILIKE '%valor%' THEN
    RETURN NEW;
  END IF;

  v_autor := COALESCE(NEW.registrado_por, public.mi_personal_id());

  SELECT m.nombre, pl.nombre INTO v_mascota, v_plan
    FROM public.servicios s
    LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
    LEFT JOIN public.planes  pl ON pl.id = s.plan_id
   WHERE s.id = NEW.servicio_id;

  IF v_autor IS NOT NULL THEN
    SELECT NULLIF(trim(concat_ws(' ', p.nombre, p.apellido)), '') INTO v_quien
      FROM public.personal p WHERE p.id = v_autor;
  END IF;

  v_origen := CASE v_rec ->> 'origen'
    WHEN 'GESTION' THEN 'Gestión'
    WHEN 'KANBAN'  THEN 'el tablero'
    WHEN 'TECNICO' THEN 'la app del técnico'
    ELSE NULL END;

  v_titulo := CASE WHEN v_rec ->> 'motivo' = 'especie' OR COALESCE(NEW.descripcion, '') ILIKE '%especie%'
    THEN '🐾 Recategorización por especie' ELSE '⚖️ Recategorización por peso' END;

  v_partes := v_partes || (COALESCE(v_mascota, 'Mascota') || COALESCE(' (' || v_plan || ')', ''));
  IF v_ra IS NOT NULL AND v_rd IS NOT NULL THEN
    v_partes := v_partes || CASE WHEN v_ra = v_rd THEN v_rd || ' (mismo rango)' ELSE v_ra || ' → ' || v_rd END;
  ELSIF v_rd IS NOT NULL THEN
    v_partes := v_partes || ('→ ' || v_rd);
  END IF;
  IF v_rec ? 'peso_despues_kg' THEN
    v_partes := v_partes || (
      COALESCE(replace(rtrim(rtrim(to_char((v_rec ->> 'peso_antes_kg')::numeric, 'FM99990.00'), '0'), '.'), '.', ',') || ' → ', '')
      || replace(rtrim(rtrim(to_char((v_rec ->> 'peso_despues_kg')::numeric, 'FM99990.00'), '0'), '.'), '.', ',') || ' kg');
  END IF;
  IF NEW.valor_antes IS NOT NULL AND NEW.valor_despues IS NOT NULL THEN
    v_partes := v_partes || ('valor $' || replace(to_char(round(NEW.valor_antes), 'FM999,999,999,990'), ',', '.')
      || ' → $' || replace(to_char(round(NEW.valor_despues), 'FM999,999,999,990'), ',', '.'));
  END IF;
  IF v_quien IS NOT NULL OR v_origen IS NOT NULL THEN
    v_partes := v_partes || trim(COALESCE('por ' || v_quien, '') || COALESCE(' desde ' || v_origen, ''));
  END IF;
  -- Sin detalle estructurado (frontend viejo): al menos la frase de la novedad.
  IF v_rd IS NULL AND NOT (v_rec ? 'peso_despues_kg') THEN
    v_partes := v_partes || left(COALESCE(NEW.descripcion, ''), 220);
  END IF;
  v_mensaje := left(array_to_string(v_partes, ' · ') || '. Validar en el detalle del servicio.', 500);

  -- A todo ADMIN/COORDINADOR activo, menos a quien la hizo.
  INSERT INTO public.notificaciones (para_personal_id, de_personal_id, tipo, titulo, mensaje, servicio_id, datos)
  SELECT p.id, v_autor, 'RECATEGORIZACION_PESO', v_titulo, v_mensaje, NEW.servicio_id,
         jsonb_build_object(
           'novedad_id',      NEW.id::text,
           'servicio_id',     NEW.servicio_id,
           'mascota',         v_mascota,
           'rango_antes',     v_rec ->> 'rango_antes',
           'rango_despues',   v_rec ->> 'rango_despues',
           'peso_antes_kg',   v_rec -> 'peso_antes_kg',
           'peso_despues_kg', v_rec -> 'peso_despues_kg',
           'valor_antes',     NEW.valor_antes,
           'valor_despues',   NEW.valor_despues,
           'origen',          v_rec ->> 'origen')
    FROM public.personal p
    JOIN public.roles_personal r ON r.id = p.rol_principal_id
   WHERE r.nombre IN ('COORDINADOR', 'ADMIN') AND p.activo
     AND p.id IS DISTINCT FROM v_autor;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- El aviso es secundario: la recategorización ya quedó escrita.
  RAISE WARNING 'fn_avisar_recategorizacion: aviso no creado (%)', SQLERRM;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_avisar_recategorizacion() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_avisar_recategorizacion ON public.novedades_servicio;
CREATE TRIGGER trg_avisar_recategorizacion
  AFTER INSERT ON public.novedades_servicio
  FOR EACH ROW
  WHEN (NEW.tipo_novedad = 'RECATEGORIZACION_PESO')
  EXECUTE FUNCTION public.fn_avisar_recategorizacion();

-- ── 3. Validar (coordinación) ───────────────────────────────────────────────
-- `p_novedad_id` va como TEXTO y se compara con `id::text`: así no depende del
-- tipo de la PK de novedades_servicio. `p_servicio_id` acota la búsqueda al
-- índice por servicio (y evita validar una novedad de otro servicio por error).
-- Idempotente: validar dos veces deja la primera validación (quién y cuándo).
CREATE OR REPLACE FUNCTION public.validar_recategorizacion(p_novedad_id text, p_servicio_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_en    timestamptz;
  v_por   uuid;
  v_quien text;
BEGIN
  IF NOT public.es_coordinacion() THEN
    RAISE EXCEPTION 'Solo coordinación puede validar una recategorización' USING ERRCODE = '42501';
  END IF;

  UPDATE public.novedades_servicio
     SET revisado_por = public.mi_personal_id(),
         revisado_en  = now()
   WHERE servicio_id  = p_servicio_id
     AND id::text     = p_novedad_id
     AND tipo_novedad = 'RECATEGORIZACION_PESO'
     AND revisado_en IS NULL;

  SELECT n.revisado_en, n.revisado_por, NULLIF(trim(concat_ws(' ', p.nombre, p.apellido)), '')
    INTO v_en, v_por, v_quien
    FROM public.novedades_servicio n
    LEFT JOIN public.personal p ON p.id = n.revisado_por
   WHERE n.servicio_id  = p_servicio_id
     AND n.id::text     = p_novedad_id
     AND n.tipo_novedad = 'RECATEGORIZACION_PESO';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe esa recategorización en el servicio' USING ERRCODE = 'P0002';
  END IF;

  -- Ya validada: el aviso deja de hacer falta para todos.
  UPDATE public.notificaciones
     SET leido = true
   WHERE tipo = 'RECATEGORIZACION_PESO'
     AND servicio_id = p_servicio_id
     AND datos ->> 'novedad_id' = p_novedad_id
     AND leido = false;

  RETURN jsonb_build_object('revisado_en', v_en, 'revisado_por', v_por, 'quien', v_quien);
END $$;
REVOKE ALL ON FUNCTION public.validar_recategorizacion(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validar_recategorizacion(text, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- 🪤 ORDEN: esta migración → frontend (git push). El frontend aguanta llegar
-- antes (reintenta sin la columna nueva y la etiqueta vuelve a la de siempre),
-- pero sin la 241 no hay aviso ni validación. No toca el backend.
--
-- ── Ensayo sin dejar rastro (a mano en psql, DESPUÉS de aplicar) ─────────────
-- Este archivo trae COMMIT: un ROLLBACK después no deshace nada. Para ver el
-- trigger funcionando sin ensuciar:
--   BEGIN;
--     INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_antes, valor_despues, motivo_valor, recategorizacion)
--     SELECT id, 'RECATEGORIZACION_PESO', '⚖️ Precio recategorizado por nuevo peso (Prueba, 12.3 kg): rango 1-10 kg → 11-20 kg · valor $ 1 → $ 2.',
--            1, 2, 'PESO', '{"rango_antes":"1-10KG","rango_despues":"11-20KG","peso_antes_kg":10.5,"peso_despues_kg":12.3,"origen":"GESTION"}'
--       FROM public.servicios ORDER BY created_at DESC LIMIT 1;
--     SELECT para_personal_id, titulo, mensaje FROM public.notificaciones
--      WHERE tipo = 'RECATEGORIZACION_PESO' ORDER BY created_at DESC LIMIT 5;
--   ROLLBACK;
--
-- ── Verificación ────────────────────────────────────────────────────────────
-- SELECT column_name FROM information_schema.columns
--  WHERE table_name = 'novedades_servicio'
--    AND column_name IN ('recategorizacion','revisado_por','revisado_en');           -- 3 filas
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_avisar_recategorizacion';       -- 1 fila
-- SELECT has_function_privilege('anon', 'public.validar_recategorizacion(text, uuid)', 'EXECUTE');  -- f
-- -- ¿Hay CHECK sobre notificaciones.tipo? (si lo hubiera, el aviso fallaría con WARNING y sin avisar)
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--  WHERE conrelid = 'public.notificaciones'::regclass AND contype = 'c';
-- -- Pendientes de validar:
-- SELECT n.created_at, m.nombre, n.recategorizacion ->> 'rango_antes' AS antes,
--        n.recategorizacion ->> 'rango_despues' AS despues, n.descripcion
--   FROM public.novedades_servicio n
--   JOIN public.servicios s ON s.id = n.servicio_id
--   JOIN public.mascotas  m ON m.id_mascota = s.mascota_id
--  WHERE n.tipo_novedad = 'RECATEGORIZACION_PESO' AND n.recategorizacion IS NOT NULL AND n.revisado_en IS NULL
--  ORDER BY n.created_at DESC;
--
-- ── Reversa ─────────────────────────────────────────────────────────────────
--   BEGIN;
--     DROP TRIGGER IF EXISTS trg_avisar_recategorizacion ON public.novedades_servicio;
--     DROP FUNCTION IF EXISTS public.fn_avisar_recategorizacion();
--     DROP FUNCTION IF EXISTS public.validar_recategorizacion(text, uuid);
--     DROP FUNCTION IF EXISTS public.fn_etiqueta_rango_peso(text);
--     DROP INDEX IF EXISTS public.idx_novedades_recat_por_validar;
--     ALTER TABLE public.novedades_servicio
--       DROP COLUMN IF EXISTS recategorizacion,
--       DROP COLUMN IF EXISTS revisado_por,
--       DROP COLUMN IF EXISTS revisado_en;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
