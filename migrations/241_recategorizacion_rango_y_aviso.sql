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
--  · `novedades_servicio` tiene `auth_full FOR ALL TO authenticated USING (true)`
--    (supabase/security/02_hardening.sql): sin guardia, un técnico o un
--    comercial podría hacer PATCH de `revisado_en` o insertar una novedad que
--    nazca validada. La guardia (§2b) lo cierra con el patrón de la 188.
--  · Una RECATEGORIZACION_PESO que llega SIN `recategorizacion` (bundle viejo
--    de la PWA del técnico que aún no se actualizó) avisaría por la campana sin
--    poder validarse: la guardia la marca `{"sin_detalle": true}` y queda
--    validable. Las de solo comisión no (no son recategorización).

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
  v_ra      text;
  v_rd      text;
  v_rc      text;
  v_pa      text;
  v_pd      text;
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

  -- Dentro del BEGIN (no en el DECLARE) para que un fallo quede cubierto por el
  -- EXCEPTION de abajo y nunca tumbe el INSERT de la novedad.
  v_ra := public.fn_etiqueta_rango_peso(v_rec ->> 'rango_antes');
  v_rd := public.fn_etiqueta_rango_peso(v_rec ->> 'rango_despues');
  v_rc := public.fn_etiqueta_rango_peso(v_rec ->> 'rango_antes_cobrado');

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
    v_partes := v_partes || (CASE WHEN v_ra = v_rd THEN v_rd || ' (mismo rango)' ELSE v_ra || ' → ' || v_rd END
      || CASE WHEN v_rc IS NOT NULL AND v_rc <> v_ra THEN ' (cobrado como ' || v_rc || ')' ELSE '' END);
  ELSIF v_rd IS NOT NULL THEN
    v_partes := v_partes || ('→ ' || v_rd);
  END IF;
  IF v_rec ? 'peso_despues_kg' THEN
    -- 12.30 → '12,3'. Si el peso no cambió (recategorización por especie) no
    -- se repite «2 → 2 kg», igual que textoCambioPeso() del frontend.
    v_pa := replace(rtrim(rtrim(to_char((v_rec ->> 'peso_antes_kg')::numeric,   'FM99990.00'), '0'), '.'), '.', ',');
    v_pd := replace(rtrim(rtrim(to_char((v_rec ->> 'peso_despues_kg')::numeric, 'FM99990.00'), '0'), '.'), '.', ',');
    v_partes := v_partes || (CASE WHEN v_pa IS NOT NULL AND v_pa <> v_pd THEN v_pa || ' → ' ELSE '' END || v_pd || ' kg');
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

-- ── 2b. Guardia de la validación ────────────────────────────────────────────
-- Mismo patrón que fn_personal_guardia (migr. 188), y por la misma razón SIN
-- `SECURITY DEFINER`: dentro de una función así current_user sería el dueño
-- (postgres) y la guardia nunca se activaría. Solo frena al NAVEGADOR (rol
-- authenticated) que no es coordinación. No frena a:
--   · la RPC validar_recategorizacion (SECURITY DEFINER → aquí current_user es
--     su dueño, no 'authenticated'), que es el camino normal;
--   · el backend (orbit_backend), postgres ni service_role.
-- Además rellena `{"sin_detalle": true}` en las recategorizaciones de precio
-- que llegan sin detalle (ver encabezado), para que se puedan validar.
CREATE OR REPLACE FUNCTION public.fn_novedad_revision_guardia()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT'
     AND NEW.tipo_novedad = 'RECATEGORIZACION_PESO'
     AND NEW.recategorizacion IS NULL
     AND NOT (COALESCE(NEW.descripcion, '') ILIKE '%comisi%'
              AND COALESCE(NEW.descripcion, '') NOT ILIKE '%valor%') THEN
    NEW.recategorizacion := '{"sin_detalle": true}'::jsonb;
  END IF;

  -- IF anidado a propósito: es_coordinacion() solo se consulta cuando de verdad
  -- se tocan las columnas de validación (no en cada novedad que se inserta).
  IF current_user = 'authenticated'
     AND (   (TG_OP = 'INSERT' AND (NEW.revisado_en IS NOT NULL OR NEW.revisado_por IS NOT NULL))
          OR (TG_OP = 'UPDATE' AND (NEW.revisado_en  IS DISTINCT FROM OLD.revisado_en
                                 OR NEW.revisado_por IS DISTINCT FROM OLD.revisado_por))) THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede validar una recategorización (usa «Validar» en el historial de valor del servicio)'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.fn_novedad_revision_guardia() FROM PUBLIC, anon;

-- `UPDATE OF` las dos columnas: un UPDATE que no las nombra (p. ej. corregir una
-- descripción) ni siquiera entra a la función.
DROP TRIGGER IF EXISTS trg_novedad_revision_guardia ON public.novedades_servicio;
CREATE TRIGGER trg_novedad_revision_guardia
  BEFORE INSERT OR UPDATE OF revisado_en, revisado_por ON public.novedades_servicio
  FOR EACH ROW EXECUTE FUNCTION public.fn_novedad_revision_guardia();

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
-- SELECT tgname FROM pg_trigger
--  WHERE tgname IN ('trg_avisar_recategorizacion', 'trg_novedad_revision_guardia');  -- 2 filas
-- SELECT has_function_privilege('anon', 'public.validar_recategorizacion(text, uuid)', 'EXECUTE');  -- f
-- -- ¿Hay CHECK sobre notificaciones.tipo? (si lo hubiera, el aviso fallaría con WARNING y sin avisar)
-- SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
--  WHERE conrelid = 'public.notificaciones'::regclass AND contype = 'c';
-- -- Guardia: un NO coordinador (rol authenticated) no puede validar a mano.
-- -- Con un correo que NO sea de coordinación (o inexistente) → ERROR 42501:
--   BEGIN;
--     SET LOCAL ROLE authenticated;
--     SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000","email":"nadie@ejemplo.invalid","role":"authenticated"}', true);
--     UPDATE public.novedades_servicio SET revisado_en = now()
--      WHERE id = (SELECT id FROM public.novedades_servicio WHERE tipo_novedad = 'RECATEGORIZACION_PESO' LIMIT 1);
--   ROLLBACK;   -- debe haber fallado con «Solo coordinación puede validar…»
-- -- Y la RPC, con el correo de un ADMIN/COORDINADOR activo, SÍ pasa (la guardia
-- -- ve current_user = dueño de la función, no 'authenticated'):
--   BEGIN;
--     SET LOCAL ROLE authenticated;
--     SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000","email":"<correo de coordinación>","role":"authenticated"}', true);
--     SELECT public.validar_recategorizacion(n.id::text, n.servicio_id)
--       FROM public.novedades_servicio n
--      WHERE n.tipo_novedad = 'RECATEGORIZACION_PESO' AND n.recategorizacion IS NOT NULL LIMIT 1;
--   ROLLBACK;   -- debe devolver {revisado_en, revisado_por, quien}
-- -- Relleno sin_detalle (bundle viejo): dentro de BEGIN … ROLLBACK, insertar una
-- -- RECATEGORIZACION_PESO con «valor» en el texto y SIN recategorizacion →
-- -- RETURNING recategorizacion debe dar {"sin_detalle": true}.
--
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
--     DROP TRIGGER IF EXISTS trg_novedad_revision_guardia ON public.novedades_servicio;
--     DROP FUNCTION IF EXISTS public.fn_avisar_recategorizacion();
--     DROP FUNCTION IF EXISTS public.fn_novedad_revision_guardia();
--     DROP FUNCTION IF EXISTS public.validar_recategorizacion(text, uuid);
--     DROP FUNCTION IF EXISTS public.fn_etiqueta_rango_peso(text);
--     DROP INDEX IF EXISTS public.idx_novedades_recat_por_validar;
--     ALTER TABLE public.novedades_servicio
--       DROP COLUMN IF EXISTS recategorizacion,
--       DROP COLUMN IF EXISTS revisado_por,
--       DROP COLUMN IF EXISTS revisado_en;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
