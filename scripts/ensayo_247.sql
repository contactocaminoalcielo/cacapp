-- scripts/ensayo_247.sql — ENSAYO de la migración 247 (traslados en la app del técnico).
-- Todo dentro de una transacción que termina en ROLLBACK: no deja nada.
-- El cuerpo de la 247 va SIN su BEGIN/COMMIT. Generado desde la migración.
--
-- Prueba con la identidad REAL de dos técnicos (rol authenticated + su JWT):
--   · el técnico asignado VE su traslado, con la mascota y la familia;
--   · otro técnico NO puede marcarlo;
--   · «recogido» saca la mascota del cuarto frío (devolución);
--   · el técnico no puede anular; coordinación tampoco con la mascota recogida;
--   · «realizado» lo deja a nombre del técnico y con la hora de ahora.

\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'servicio_traslados') THEN
    RAISE EXCEPTION 'PRECHECK: falta la 246';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'servicio_traslados' AND column_name = 'recogido_en') THEN
    RAISE EXCEPTION 'PRECHECK: la 247 ya parece aplicada';
  END IF;
  RAISE NOTICE 'Precheck OK';
END $$;

-- ── La migración 247 (sin BEGIN/COMMIT) ─────────────────────────────────────
SET LOCAL lock_timeout = '5s';

-- ── 1. Columnas ─────────────────────────────────────────────────────────────
ALTER TABLE public.servicio_traslados
  ADD COLUMN IF NOT EXISTS recogido_en  timestamptz,
  ADD COLUMN IF NOT EXISTS recogido_por uuid REFERENCES public.personal(id);
COMMENT ON COLUMN public.servicio_traslados.recogido_en IS
  'Migr. 247: el técnico recogió la mascota y va hacia el destino. En una DEVOLUCIÓN, aquí sale del cuarto frío.';

CREATE INDEX IF NOT EXISTS idx_servicio_traslados_tecnico_programados
  ON public.servicio_traslados (tecnico_id) WHERE estado = 'PROGRAMADO';

-- ── 2. Helper: mover el cuarto frío según el tipo de traslado ───────────────
-- DEVOLUCIÓN: sale (como una salida a Tenjo, pero a la familia).
-- REINGRESO: vuelve a entrar SOLO si su última salida fue una devolución.
-- Devuelve cuántas filas de cuarto frío movió. Sin GRANT: solo la usan las RPC.
CREATE OR REPLACE FUNCTION public.traslado_mover_cuarto_frio(
  p_traslado_id uuid,
  p_actor       uuid,
  p_en          timestamptz
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_t   public.servicio_traslados%ROWTYPE;
  v_cf  record;
  v_mov int := 0;
BEGIN
  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  IF v_t.tipo = 'DEVOLUCION' THEN
    FOR v_cf IN
      SELECT id, estado::text AS estado, nevera_codigo
        FROM public.cuarto_frio
       WHERE servicio_id = v_t.servicio_id AND fecha_salida IS NULL
       FOR UPDATE
    LOOP
      UPDATE public.cuarto_frio SET estado = 'TRASLADADO', fecha_salida = p_en WHERE id = v_cf.id;
      INSERT INTO public.cuarto_frio_movimientos
        (cuarto_frio_id, personal_id, tipo, nevera_anterior, nevera_nueva, estado_anterior, estado_nuevo, notas)
      VALUES (v_cf.id, p_actor, 'SALIDA_DEVOLUCION', v_cf.nevera_codigo, NULL, v_cf.estado, 'TRASLADADO',
              left('Devolución a la familia → ' || v_t.destino || ' · ' || v_t.motivo, 500));
      v_mov := v_mov + 1;
    END LOOP;
  ELSIF v_t.tipo = 'REINGRESO' THEN
    FOR v_cf IN
      SELECT cf.id, cf.estado::text AS estado, cf.nevera_codigo
        FROM public.cuarto_frio cf
       WHERE cf.servicio_id = v_t.servicio_id
         AND cf.fecha_salida IS NOT NULL
         AND (SELECT mv.tipo FROM public.cuarto_frio_movimientos mv
               WHERE mv.cuarto_frio_id = cf.id
               ORDER BY mv.created_at DESC NULLS LAST LIMIT 1) = 'SALIDA_DEVOLUCION'
       FOR UPDATE
    LOOP
      UPDATE public.cuarto_frio SET estado = 'REFRIGERADO', fecha_salida = NULL WHERE id = v_cf.id;
      INSERT INTO public.cuarto_frio_movimientos
        (cuarto_frio_id, personal_id, tipo, nevera_anterior, nevera_nueva, estado_anterior, estado_nuevo, notas)
      VALUES (v_cf.id, p_actor, 'REINGRESO', v_cf.nevera_codigo, v_cf.nevera_codigo, v_cf.estado, 'REFRIGERADO',
              left('Reingreso tras devolución · ' || v_t.motivo, 500));
      v_mov := v_mov + 1;
    END LOOP;
  END IF;
  RETURN v_mov;
END;
$function$;
REVOKE ALL ON FUNCTION public.traslado_mover_cuarto_frio(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- ── 3. RPC: el técnico recogió la mascota ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.marcar_traslado_recogido(
  p_traslado_id uuid,
  p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor uuid := p_actor_id;
  v_t     public.servicio_traslados%ROWTYPE;
  v_mov   int := 0;
  v_quien text;
BEGIN
  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
  END IF;

  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    v_actor := public.mi_personal_id();
    IF NOT public.es_coordinacion() AND v_t.tecnico_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'NO_ES_TUYO: este traslado está asignado a otra persona' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_t.estado = 'ANULADO' THEN
    RAISE EXCEPTION 'TRASLADO_ANULADO: coordinación anuló este traslado. No lo realices.';
  END IF;
  IF v_t.estado = 'REALIZADO' OR v_t.recogido_en IS NOT NULL THEN
    RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_recogido', true);
  END IF;

  UPDATE public.servicio_traslados SET
    recogido_en  = now(),
    recogido_por = v_actor,
    tecnico_id   = COALESCE(tecnico_id, v_actor)
  WHERE id = p_traslado_id;

  -- Devolución: la mascota sale del cuarto frío cuando el técnico se la lleva.
  IF v_t.tipo = 'DEVOLUCION' THEN
    v_mov := public.traslado_mover_cuarto_frio(v_t.id, v_actor, now());
  END IF;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_quien
    FROM public.personal WHERE id = v_actor;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id)
  VALUES (v_t.servicio_id, 'NOTA',
          '🚐 ' || COALESCE(NULLIF(v_quien, ''), 'El técnico') || ' recogió la mascota para el traslado'
          || COALESCE(' desde ' || NULLIF(btrim(v_t.origen), ''), '') || ' → ' || v_t.destino
          || ' · ' || to_char(now() AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY HH24:MI')
          || CASE WHEN v_mov > 0 THEN ' · salió del cuarto frío' ELSE '' END,
          v_actor, v_t.id);

  RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_recogido', false, 'cuarto_frio_movido', v_mov);
END;
$function$;

-- ── 4. RPC: marcar REALIZADO (entregado en el destino) ──────────────────────
CREATE OR REPLACE FUNCTION public.marcar_traslado_realizado(
  p_traslado_id  uuid,
  p_tecnico_id   uuid        DEFAULT NULL,
  p_realizado_en timestamptz DEFAULT NULL,
  p_actor_id     uuid        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor   uuid := p_actor_id;
  v_t       public.servicio_traslados%ROWTYPE;
  v_en      timestamptz := COALESCE(p_realizado_en, now());
  v_tecnico uuid;
  v_mov     int := 0;
  v_quien   text;
  v_coord   boolean := true;
BEGIN
  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
  END IF;

  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    v_actor := public.mi_personal_id();
    v_coord := public.es_coordinacion();
    IF NOT v_coord THEN
      -- El técnico asignado lo marca para sí mismo y con la hora de ahora.
      IF v_t.tecnico_id IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'NO_ES_TUYO: este traslado está asignado a otra persona' USING ERRCODE = '42501';
      END IF;
      p_tecnico_id := v_actor;
      v_en := now();
    END IF;
  END IF;

  IF v_t.estado = 'REALIZADO' THEN
    RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_realizado', true);
  END IF;
  IF v_t.estado <> 'PROGRAMADO' THEN
    RAISE EXCEPTION 'TRASLADO_ANULADO: este traslado está anulado';
  END IF;
  IF v_en > now() + interval '1 day' THEN
    RAISE EXCEPTION 'FECHA_FUTURA: la fecha de realización no puede ser futura';
  END IF;
  v_tecnico := COALESCE(p_tecnico_id, v_t.tecnico_id);
  IF v_tecnico IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.personal WHERE id = v_tecnico) THEN
    RAISE EXCEPTION 'TECNICO_INVALIDO: el técnico elegido no existe';
  END IF;

  UPDATE public.servicio_traslados SET
    estado        = 'REALIZADO',
    realizado_en  = v_en,
    realizado_por = v_actor,
    tecnico_id    = v_tecnico
  WHERE id = p_traslado_id;

  -- Cuarto frío: la devolución ya sacó la mascota al recogerla (si se marcó);
  -- si no, sale ahora. El reingreso entra al llegar.
  v_mov := public.traslado_mover_cuarto_frio(v_t.id, v_actor, v_en);

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_quien
    FROM public.personal WHERE id = v_tecnico;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id)
  VALUES (v_t.servicio_id, 'NOTA',
          '✅ Traslado realizado → ' || v_t.destino
          || CASE WHEN NULLIF(v_quien, '') IS NOT NULL THEN ' · lo hizo ' || v_quien ELSE ' · sin técnico asignado' END
          || ' · ' || to_char(v_en AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY HH24:MI')
          || CASE WHEN NOT v_coord THEN ' (lo marcó en su app)' ELSE '' END
          || CASE WHEN v_t.tipo = 'DEVOLUCION' AND v_mov > 0 THEN ' · salió del cuarto frío'
                  WHEN v_t.tipo = 'REINGRESO'  AND v_mov > 0 THEN ' · volvió al cuarto frío (revisa la nevera)'
                  ELSE '' END,
          v_actor, v_t.id);

  -- `cuarto_frio_movido` cuenta también la salida hecha al recogerla.
  RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_realizado', false, 'tipo', v_t.tipo,
                            'cuarto_frio_movido',
                            v_mov + CASE WHEN v_t.tipo = 'DEVOLUCION' AND v_t.recogido_en IS NOT NULL THEN 1 ELSE 0 END);
END;
$function$;

-- ── 5. anular_traslado: no con la mascota ya recogida ───────────────────────
CREATE OR REPLACE FUNCTION public.anular_traslado(
  p_traslado_id uuid,
  p_motivo      text,
  p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor   uuid := p_actor_id;
  v_t       public.servicio_traslados%ROWTYPE;
  v_svc     record;
  v_abonado numeric;
  v_total   numeric;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación anula traslados' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;
  IF NULLIF(btrim(COALESCE(p_motivo, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOTIVO_REQUERIDO: escribe por qué se anula el traslado';
  END IF;

  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
  END IF;
  IF v_t.estado = 'ANULADO' THEN
    RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_anulado', true);
  END IF;
  IF v_t.estado = 'PROGRAMADO' AND v_t.recogido_en IS NOT NULL THEN
    RAISE EXCEPTION 'TRASLADO_EN_CURSO: el técnico ya recogió la mascota para este traslado. Márcalo realizado cuando la entregue (o regístrale un reingreso).';
  END IF;

  SELECT id, estado::text AS estado, valor_total, valor_pagado
    INTO v_svc FROM public.servicios WHERE id = v_t.servicio_id FOR UPDATE;
  IF v_svc.estado = 'CANCELADO' THEN
    RAISE EXCEPTION 'SERVICIO_CANCELADO: este traslado ya entró en la liquidación de la cancelación; no se puede anular';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cuadre_items ci
    JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
    WHERE ci.traslado_id = v_t.id AND c.estado = 'CERRADO'
  ) THEN
    RAISE EXCEPTION 'TRASLADO_YA_CUADRADO: este traslado ya se le reconoció al técnico en un cuadre cerrado; no se puede anular';
  END IF;

  SELECT COALESCE(SUM(valor_ajuste), 0) INTO v_abonado
    FROM public.novedades_servicio
   WHERE traslado_id = v_t.id AND tipo_novedad = 'PAGO_RECIBIDO';

  UPDATE public.servicio_traslados SET
    estado         = 'ANULADO',
    anulado_en     = now(),
    anulado_por    = v_actor,
    anulado_motivo = btrim(p_motivo)
  WHERE id = p_traslado_id;

  v_total := GREATEST(0, COALESCE(v_svc.valor_total, 0) - v_t.valor);
  IF v_t.valor > 0 THEN
    UPDATE public.servicios SET
      valor_total     = v_total,
      valor_traslados = GREATEST(0, COALESCE(valor_traslados, 0) - v_t.valor),
      estado_pago     = CASE WHEN v_total > 0 AND COALESCE(valor_pagado, 0) >= v_total THEN 'COMPLETO'
                             WHEN COALESCE(valor_pagado, 0) > 0 THEN 'PARCIAL'
                             ELSE 'PENDIENTE' END
    WHERE id = v_t.servicio_id;
  END IF;

  INSERT INTO public.novedades_servicio (
    servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id,
    valor_antes, valor_despues, motivo_valor
  ) VALUES (
    v_t.servicio_id, 'NOTA',
    '✖ Traslado anulado → ' || v_t.destino || ' (' || public.fmt_pesos(v_t.valor) || '). Motivo: ' || btrim(p_motivo) || '.'
    || CASE WHEN v_abonado > 0 THEN ' Ya se habían pagado ' || public.fmt_pesos(v_abonado)
                                   || ': revisa si queda saldo a favor de la familia.' ELSE '' END,
    v_actor, v_t.id,
    CASE WHEN v_t.valor > 0 THEN COALESCE(v_svc.valor_total, 0) END,
    CASE WHEN v_t.valor > 0 THEN v_total END,
    CASE WHEN v_t.valor > 0 THEN 'TRASLADO' END
  );

  RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_anulado', false, 'abonado', v_abonado,
                            'valor_total', v_total,
                            'saldo_a_favor', GREATEST(0, COALESCE(v_svc.valor_pagado, 0) - v_total));
END;
$function$;

-- ── 6. Permisos ─────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.marcar_traslado_recogido(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marcar_traslado_recogido(uuid, uuid) TO authenticated, service_role, orbit_backend;
REVOKE ALL ON FUNCTION public.marcar_traslado_realizado(uuid, uuid, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marcar_traslado_realizado(uuid, uuid, timestamptz, uuid) TO authenticated, service_role, orbit_backend;
REVOKE ALL ON FUNCTION public.anular_traslado(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anular_traslado(uuid, text, uuid) TO authenticated, service_role, orbit_backend;

NOTIFY pgrst, 'reload schema';


-- ── Datos de prueba ─────────────────────────────────────────────────────────
SELECT s.id AS svc FROM public.servicios s JOIN public.cuarto_frio cf ON cf.servicio_id = s.id
 WHERE s.estado = 'EN_CUARTO_FRIO' AND cf.estado = 'REFRIGERADO' AND cf.fecha_salida IS NULL
 LIMIT 1 \gset
SELECT id AS tec_a, auth_user_id AS uid_a, email AS mail_a FROM public.personal
 WHERE activo AND rol_principal_id = 2 AND auth_user_id IS NOT NULL ORDER BY nombre LIMIT 1 \gset
SELECT id AS tec_b, auth_user_id AS uid_b, email AS mail_b FROM public.personal
 WHERE activo AND rol_principal_id = 2 AND auth_user_id IS NOT NULL AND id <> :'tec_a' ORDER BY nombre LIMIT 1 \gset
SELECT (public.registrar_traslado_servicio(:'svc', 'DEVOLUCION', 'Casa de la familia (ENSAYO)', 'ensayo 247', 35000,
        'Cuarto frío', 'Bogotá', 'MOTO', :'tec_a', now() + interval '2 hours', false, NULL, NULL)->>'traslado_id') AS tid \gset
SELECT set_config('ens.tid', :'tid', true), set_config('ens.tec_a', :'tec_a', true);
\echo 'Traslado de prueba creado'

-- ── 1. Como el técnico B: no puede marcar el de A ───────────────────────────
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','sub',:'uid_b','email',:'mail_b')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  PERFORM public.marcar_traslado_recogido(current_setting('ens.tid')::uuid);
  RAISE EXCEPTION 'ENSAYO: otro técnico pudo marcar el traslado';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '1) otro técnico rechazado OK (%)', left(SQLERRM, 40);
END $$;
SELECT count(*) AS b_ve_el_traslado_debe_ser_0 FROM public.servicio_traslados WHERE id = :'tid';
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);

-- ── 2. Como el técnico A: lo ve con la mascota y la familia ─────────────────
SELECT set_config('request.jwt.claims', json_build_object('role','authenticated','sub',:'uid_a','email',:'mail_a')::text, true);
SET LOCAL ROLE authenticated;
SELECT t.tipo, (m.nombre IS NOT NULL) AS ve_mascota, (c.nombre IS NOT NULL OR c.whatsapp IS NOT NULL) AS ve_familia
  FROM public.servicio_traslados t
  LEFT JOIN public.servicios s ON s.id = t.servicio_id
  LEFT JOIN public.mascotas  m ON m.id_mascota = s.mascota_id
  LEFT JOIN public.clientes  c ON c.id_cliente = m.cliente_id
 WHERE t.id = :'tid' AND t.tecnico_id = :'tec_a' AND t.estado = 'PROGRAMADO';

-- 3. Recogido → sale del cuarto frío
SELECT public.marcar_traslado_recogido(:'tid') AS recogido;

-- 4. El técnico no anula
DO $$
BEGIN
  PERFORM public.anular_traslado(current_setting('ens.tid')::uuid, 'ensayo');
  RAISE EXCEPTION 'ENSAYO: el técnico pudo anular';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE '4) el técnico no puede anular OK';
END $$;

-- 5. Realizado: aunque mande otro técnico y otra fecha, queda a su nombre y ahora
SELECT public.marcar_traslado_realizado(:'tid', :'tec_b', now() - interval '3 days') AS realizado;
RESET ROLE;
-- Fuera la identidad del técnico: lo que sigue lo hace postgres (como el backend).
SELECT set_config('request.jwt.claims', '', true);

-- ── Comprobaciones como postgres ────────────────────────────────────────────
DO $$
DECLARE v record; v_dentro boolean;
BEGIN
  SELECT * INTO v FROM public.servicio_traslados WHERE id = current_setting('ens.tid')::uuid;
  ASSERT v.recogido_en IS NOT NULL, 'no quedó recogido_en';
  ASSERT v.estado = 'REALIZADO', 'no quedó REALIZADO';
  ASSERT v.tecnico_id = current_setting('ens.tec_a')::uuid, 'el técnico cambió a otro';
  ASSERT v.realizado_en > now() - interval '1 minute', 'el técnico pudo poner otra fecha';
  SELECT EXISTS (SELECT 1 FROM public.cuarto_frio WHERE servicio_id = v.servicio_id AND fecha_salida IS NULL) INTO v_dentro;
  ASSERT NOT v_dentro, 'la mascota sigue dentro del cuarto frío';
  ASSERT (SELECT count(*) FROM public.cuarto_frio_movimientos mv JOIN public.cuarto_frio cf ON cf.id = mv.cuarto_frio_id
           WHERE cf.servicio_id = v.servicio_id AND mv.tipo = 'SALIDA_DEVOLUCION' AND mv.created_at >= now()) = 1,
         'la salida del cuarto frío no quedó UNA sola vez';
  RAISE NOTICE '2,3,5) recogido → realizado OK, a nombre del técnico, hora de ahora, una sola salida de cuarto frío';
END $$;

-- 6. Coordinación no anula un traslado con la mascota recogida (uno nuevo, recogido)
SELECT (public.registrar_traslado_servicio(:'svc', 'OTRO', 'Clínica (ENSAYO)', 'ensayo 247 b', 0,
        'Casa', 'Bogotá', NULL, :'tec_a', NULL, false, NULL, NULL)->>'traslado_id') AS tid2 \gset
SELECT set_config('ens.tid2', :'tid2', true);
SELECT public.marcar_traslado_recogido(:'tid2') IS NOT NULL AS recogido2;
DO $$
BEGIN
  PERFORM public.anular_traslado(current_setting('ens.tid2')::uuid, 'ensayo');
  RAISE EXCEPTION 'ENSAYO: se anuló un traslado ya recogido';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'ENSAYO:%' THEN RAISE; END IF;
  RAISE NOTICE '6) no se anula con la mascota recogida OK (%)', left(SQLERRM, 30);
END $$;
\echo '✅ ENSAYO 247 COMPLETO'

ROLLBACK;

SELECT count(*) AS columna_recogido_debe_ser_0 FROM information_schema.columns
 WHERE table_name = 'servicio_traslados' AND column_name = 'recogido_en';
SELECT count(*) AS traslados_de_ensayo_debe_ser_0 FROM public.servicio_traslados WHERE motivo LIKE 'ensayo 247%';
