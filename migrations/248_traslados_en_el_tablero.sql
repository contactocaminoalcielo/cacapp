-- 248_traslados_en_el_tablero.sql
--
-- David, 11-dic-2026 (sobre la 246/247): «la idea es que salga en el tablero los
-- transportes para poder enviarle al técnico la notificación y tener el
-- seguimiento visualmente».
--
-- El tablero gana una franja «Traslados en curso». Para que el seguimiento no
-- viva solo en la memoria de quien avisó, la base guarda dos cosas nuevas:
--   1. servicio_traslados.avisado_en / avisado_por — coordinación le mandó el
--      WhatsApp al técnico. Registra «se mandó», no «se recibió» (es wa.me).
--   2. asignar_tecnico_traslado(p_traslado_id, p_tecnico_id): asignar o cambiar
--      el técnico de un traslado PROGRAMADO que nadie ha recogido. Hasta hoy el
--      técnico solo se podía elegir al registrarlo. Cambiar de técnico borra el
--      «avisado»: al nuevo nadie le ha dicho nada.
--   3. marcar_traslado_avisado(p_traslado_id): sella el aviso.
--
-- Sin cambios de dinero, de cuadre ni de cuarto frío.
--
-- ⚠️ ORDEN: esta migración ANTES del frontend. Si el frontend llega primero, la
-- franja se ve igual pero no recuerda a quién se avisó ni deja asignar técnico.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. Columnas ─────────────────────────────────────────────────────────────
ALTER TABLE public.servicio_traslados
  ADD COLUMN IF NOT EXISTS avisado_en  timestamptz,
  ADD COLUMN IF NOT EXISTS avisado_por uuid REFERENCES public.personal(id);
COMMENT ON COLUMN public.servicio_traslados.avisado_en IS
  'Migr. 248: coordinación le mandó al técnico el WhatsApp del traslado (wa.me: se mandó, no hay acuse). Se borra al cambiar de técnico.';

-- La franja del tablero lee los PROGRAMADOS de todos los técnicos.
CREATE INDEX IF NOT EXISTS idx_servicio_traslados_programados
  ON public.servicio_traslados (fecha_programada) WHERE estado = 'PROGRAMADO';

-- ── 2. RPC: asignar o cambiar el técnico ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.asignar_tecnico_traslado(
  p_traslado_id uuid,
  p_tecnico_id  uuid,
  p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor  uuid := p_actor_id;
  v_t      public.servicio_traslados%ROWTYPE;
  v_nuevo  text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación asigna traslados' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;

  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
  END IF;
  IF v_t.estado <> 'PROGRAMADO' THEN
    RAISE EXCEPTION 'TRASLADO_CERRADO: este traslado ya está realizado o anulado; no se le cambia el técnico';
  END IF;
  IF v_t.recogido_en IS NOT NULL THEN
    RAISE EXCEPTION 'TRASLADO_EN_CURSO: el técnico ya recogió la mascota para este traslado; no se puede reasignar';
  END IF;
  IF p_tecnico_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.personal WHERE id = p_tecnico_id AND activo) THEN
    RAISE EXCEPTION 'TECNICO_INVALIDO: el técnico elegido no existe o está inactivo';
  END IF;
  IF v_t.tecnico_id IS NOT DISTINCT FROM p_tecnico_id THEN
    RETURN jsonb_build_object('traslado_id', v_t.id, 'sin_cambio', true);
  END IF;

  UPDATE public.servicio_traslados SET
    tecnico_id  = p_tecnico_id,
    avisado_en  = NULL,
    avisado_por = NULL
  WHERE id = p_traslado_id;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_nuevo
    FROM public.personal WHERE id = p_tecnico_id;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id)
  VALUES (v_t.servicio_id, 'NOTA',
          CASE WHEN p_tecnico_id IS NULL
               THEN '🚐 Traslado → ' || v_t.destino || ': quedó sin técnico asignado.'
               ELSE '🚐 Traslado → ' || v_t.destino || ': asignado a ' || COALESCE(NULLIF(v_nuevo, ''), 'un técnico') || '.' END,
          v_actor, v_t.id);

  RETURN jsonb_build_object('traslado_id', v_t.id, 'sin_cambio', false, 'tecnico_id', p_tecnico_id);
END;
$function$;

-- ── 3. RPC: coordinación ya le avisó al técnico ─────────────────────────────
CREATE OR REPLACE FUNCTION public.marcar_traslado_avisado(
  p_traslado_id uuid,
  p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor  uuid := p_actor_id;
  v_t      public.servicio_traslados%ROWTYPE;
  v_tec    text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación avisa los traslados' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;

  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
  END IF;
  IF v_t.estado <> 'PROGRAMADO' THEN
    RETURN jsonb_build_object('traslado_id', v_t.id, 'avisado', false);
  END IF;
  IF v_t.tecnico_id IS NULL THEN
    RAISE EXCEPTION 'SIN_TECNICO: asígnale un técnico al traslado antes de avisar';
  END IF;

  UPDATE public.servicio_traslados SET avisado_en = now(), avisado_por = v_actor
   WHERE id = p_traslado_id;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_tec
    FROM public.personal WHERE id = v_t.tecnico_id;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id)
  VALUES (v_t.servicio_id, 'NOTA',
          '📲 Se le avisó a ' || COALESCE(NULLIF(v_tec, ''), 'el técnico') || ' por WhatsApp del traslado → ' || v_t.destino
          || CASE WHEN v_t.avisado_en IS NOT NULL THEN ' (se le volvió a avisar)' ELSE '' END || '.',
          v_actor, v_t.id);

  RETURN jsonb_build_object('traslado_id', v_t.id, 'avisado', true);
END;
$function$;

-- ── 4. Permisos ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.asignar_tecnico_traslado(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_tecnico_traslado(uuid, uuid, uuid) TO authenticated, service_role, orbit_backend;
REVOKE ALL ON FUNCTION public.marcar_traslado_avisado(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marcar_traslado_avisado(uuid, uuid) TO authenticated, service_role, orbit_backend;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── Verificación ────────────────────────────────────────────────────────────
--   SELECT count(*) FROM information_schema.columns
--    WHERE table_name = 'servicio_traslados' AND column_name IN ('avisado_en','avisado_por');   -- 2
--   SELECT has_function_privilege('authenticated', 'public.asignar_tecnico_traslado(uuid, uuid, uuid)', 'EXECUTE');  -- t
--   SELECT has_function_privilege('anon', 'public.marcar_traslado_avisado(uuid, uuid)', 'EXECUTE');                  -- f
--
-- ── Reversa ─────────────────────────────────────────────────────────────────
--   DROP FUNCTION public.asignar_tecnico_traslado(uuid, uuid, uuid);
--   DROP FUNCTION public.marcar_traslado_avisado(uuid, uuid);
--   DROP INDEX IF EXISTS public.idx_servicio_traslados_programados;
--   ALTER TABLE public.servicio_traslados DROP COLUMN avisado_en, DROP COLUMN avisado_por;
