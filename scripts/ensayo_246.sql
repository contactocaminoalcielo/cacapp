-- scripts/ensayo_246.sql — ENSAYO de la migración 246 (traslados del servicio).
-- Corre TODO dentro de una transacción y termina en ROLLBACK: no deja nada.
-- El cuerpo de la 246 va copiado SIN su BEGIN/COMMIT (un COMMIT interno cerraría
-- esta transacción y el ROLLBACK no desharía nada — ver ops_aplicar_migraciones_vps).
-- Generado desde migrations/246_traslados_servicio.sql; si la 246 cambia, regenerar.
--
-- Qué prueba:
--   0. Precheck: la generar_cuadre_tecnico de producción es la de la 244.
--   1. Cuadre de los últimos 30 días de cada técnico activo con la función VIEJA.
--   2. Aplica la 246.
--   3. El mismo cuadre con la función NUEVA → debe salir IDÉNTICO (0 diferencias).
--   4. Las 5 RPC sobre un servicio real en cuarto frío (devolución, cuadre,
--      fila inmutable, reingreso, cancelación con liquidación, devolución de plata).
--   5. ROLLBACK y verificación de que no quedó nada.

\set ON_ERROR_STOP 1
BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 0. Precheck ─────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'generar_cuadre_tecnico'
                 AND prosrc LIKE '%v_tot_ingresos%') THEN
    RAISE EXCEPTION 'PRECHECK: la generar_cuadre_tecnico de producción no es la de la 244';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'servicio_traslados') THEN
    RAISE EXCEPTION 'PRECHECK: servicio_traslados ya existe (¿la 246 ya está aplicada?)';
  END IF;
  RAISE NOTICE 'Precheck OK';
END $$;

-- ── 1. Cuadres con la función VIEJA ─────────────────────────────────────────
CREATE TEMP TABLE _ens_rango AS
SELECT (now() AT TIME ZONE 'America/Bogota')::date - 30 AS desde,
       (now() AT TIME ZONE 'America/Bogota')::date      AS hasta;

CREATE TEMP TABLE _ens_tec AS
SELECT p.id AS tecnico_id FROM public.personal p
WHERE p.activo AND p.rol_principal_id = 2
  AND NOT EXISTS (SELECT 1 FROM public.cuadres_tecnico c, _ens_rango r
                  WHERE c.tecnico_id = p.id AND c.fecha_desde = r.desde
                    AND c.fecha_hasta = r.hasta AND c.estado = 'CERRADO');

CREATE TEMP TABLE _ens_antes (tecnico_id uuid, res jsonb, items jsonb);
DO $$
DECLARE t record; v jsonb; r record;
BEGIN
  SELECT * INTO r FROM _ens_rango;
  FOR t IN SELECT tecnico_id FROM _ens_tec LOOP
    v := public.generar_cuadre_tecnico(t.tecnico_id, r.desde, r.hasta, NULL, 0, NULL);
    INSERT INTO _ens_antes
    SELECT t.tecnico_id, v - 'cuadre_id',
           COALESCE(jsonb_agg(jsonb_build_array(ci.servicio_id, ci.es_entrega, ci.es_cancelado,
             ci.total_cobrado, ci.efectivo, ci.digital, ci.transporte_reconocido,
             ci.recargo_aplicado, ci.pago_servicio, ci.valor_a_cobrar)
             ORDER BY ci.servicio_id, ci.es_entrega, ci.fecha, ci.total_cobrado), '[]'::jsonb)
    FROM public.cuadre_items ci WHERE ci.cuadre_id = (v->>'cuadre_id')::uuid;
  END LOOP;
  RAISE NOTICE 'Cuadres con la función vieja: %', (SELECT count(*) FROM _ens_antes);
END $$;

-- ── 2. La migración 246 (sin BEGIN/COMMIT) ──────────────────────────────────
SET LOCAL lock_timeout = '5s';

-- ── 1. Servicios: desglose del traslado y liquidación de la cancelación ─────
ALTER TABLE public.servicios
  ADD COLUMN IF NOT EXISTS valor_traslados          numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cancel_liquidada_en      timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_liquidada_por     uuid REFERENCES public.personal(id),
  ADD COLUMN IF NOT EXISTS cancel_valor_antes       numeric(12,2),
  ADD COLUMN IF NOT EXISTS cancel_cargo_traslados   numeric(12,2),
  ADD COLUMN IF NOT EXISTS cancel_cargo_cuarto_frio numeric(12,2),
  ADD COLUMN IF NOT EXISTS cancel_cargo_servicio    numeric(12,2),
  ADD COLUMN IF NOT EXISTS cancel_liquidacion_nota  text,
  ADD COLUMN IF NOT EXISTS valor_devuelto           numeric(12,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.servicios.valor_traslados IS
  'Migr. 246: suma de los traslados adicionales vigentes. Va DENTRO de valor_total (desglose, como valor_adicionales).';
COMMENT ON COLUMN public.servicios.cancel_valor_antes IS
  'Migr. 246: valor_total del servicio en el momento de cancelarlo CON liquidación. Desde ahí valor_total = lo retenido.';
COMMENT ON COLUMN public.servicios.cancel_liquidada_en IS
  'Migr. 246: cuándo se canceló con liquidación (devolución a la familia). NULL = cancelación de siempre o no cancelado.';
COMMENT ON COLUMN public.servicios.valor_devuelto IS
  'Migr. 246: plata devuelta a la familia (ya restada de valor_pagado). Cada devolución deja su novedad.';

-- ── 2. La tabla de traslados ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.servicio_traslados (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_id      uuid NOT NULL REFERENCES public.servicios(id) ON DELETE CASCADE,
  tipo             text NOT NULL CHECK (tipo IN ('DEVOLUCION', 'REINGRESO', 'TRASLADO', 'OTRO')),
  origen           text,
  destino          text NOT NULL CHECK (btrim(destino) <> ''),
  ciudad           text NOT NULL DEFAULT 'Bogotá',
  vehiculo         text CHECK (vehiculo IN ('MOTO', 'CAMIONETA')),
  motivo           text NOT NULL CHECK (btrim(motivo) <> ''),
  valor            numeric(12,2) NOT NULL CHECK (valor >= 0),
  tecnico_id       uuid REFERENCES public.personal(id),
  fecha_programada timestamptz,
  estado           text NOT NULL DEFAULT 'PROGRAMADO' CHECK (estado IN ('PROGRAMADO', 'REALIZADO', 'ANULADO')),
  realizado_en     timestamptz,
  realizado_por    uuid REFERENCES public.personal(id),
  anulado_en       timestamptz,
  anulado_por      uuid REFERENCES public.personal(id),
  anulado_motivo   text,
  registrado_por   uuid REFERENCES public.personal(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT servicio_traslados_realizado_chk CHECK (estado <> 'REALIZADO' OR realizado_en IS NOT NULL),
  CONSTRAINT servicio_traslados_anulado_chk   CHECK (estado <> 'ANULADO' OR nullif(btrim(anulado_motivo), '') IS NOT NULL)
);

COMMENT ON TABLE public.servicio_traslados IS
  'Migr. 246: traslados adicionales de un servicio (devolución a la familia, reingreso, otra sede). Se escriben SOLO por las RPC registrar_traslado_servicio / marcar_traslado_realizado / anular_traslado.';

CREATE INDEX IF NOT EXISTS idx_servicio_traslados_servicio ON public.servicio_traslados (servicio_id);
CREATE INDEX IF NOT EXISTS idx_servicio_traslados_tecnico_realizados
  ON public.servicio_traslados (tecnico_id, realizado_en) WHERE estado = 'REALIZADO';

ALTER TABLE public.servicio_traslados ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.servicio_traslados FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.servicio_traslados TO authenticated, orbit_backend;
GRANT ALL    ON TABLE public.servicio_traslados TO service_role;

DROP POLICY IF EXISTS leer_coordinacion_o_tecnico ON public.servicio_traslados;
CREATE POLICY leer_coordinacion_o_tecnico ON public.servicio_traslados
  FOR SELECT TO authenticated
  USING (public.es_coordinacion() OR tecnico_id = public.mi_personal_id());

-- ── 3. Pago atado a un traslado (mismo modelo que la 174) ───────────────────
ALTER TABLE public.novedades_servicio
  ADD COLUMN IF NOT EXISTS traslado_id uuid REFERENCES public.servicio_traslados(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.novedades_servicio.traslado_id IS
  'Migr. 246: el traslado al que corresponde un PAGO_RECIBIDO (o la nota de un traslado).';
CREATE INDEX IF NOT EXISTS idx_novedades_traslado
  ON public.novedades_servicio (traslado_id) WHERE traslado_id IS NOT NULL;

-- La traza de valor acepta los dos motivos nuevos (lista = la de la 222 + 2).
ALTER TABLE public.novedades_servicio
  DROP CONSTRAINT IF EXISTS novedades_servicio_motivo_valor_check;
ALTER TABLE public.novedades_servicio
  ADD CONSTRAINT novedades_servicio_motivo_valor_check CHECK (
    motivo_valor IS NULL OR motivo_valor = ANY (ARRAY[
      'PESO', 'PLAN', 'ADICIONAL', 'ITEM_QUITADO', 'COMISION', 'CORRECCION', 'PRIORIDAD',
      'TRASLADO', 'CANCELACION'
    ]::text[])
  );

-- ── 4. La fila del cuadre ───────────────────────────────────────────────────
ALTER TABLE public.cuadre_items
  ADD COLUMN IF NOT EXISTS traslado_id uuid REFERENCES public.servicio_traslados(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS es_traslado boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.cuadre_items.es_traslado IS
  'true = traslado adicional realizado por el técnico (migr. 246): fila solo de reconocimiento, sin cobro. Sin servicio_id a propósito.';
CREATE UNIQUE INDEX IF NOT EXISTS idx_cuadre_items_traslado_unico
  ON public.cuadre_items (cuadre_id, traslado_id) WHERE traslado_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cuadre_items_traslado
  ON public.cuadre_items (traslado_id) WHERE traslado_id IS NOT NULL;

-- ── 5. Guardia: las columnas nuevas de dinero solo las mueve coordinación ───
-- (Complementa a trg_00_servicios_guardia_dinero de la 192 sin reescribirla.)
CREATE OR REPLACE FUNCTION public.fn_servicios_guardia_traslados()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $function$
-- ⚠️ SIN SECURITY DEFINER: current_user debe ser quien llama (igual que la 192).
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF (NEW.valor_traslados          IS DISTINCT FROM OLD.valor_traslados
   OR NEW.cancel_liquidada_en      IS DISTINCT FROM OLD.cancel_liquidada_en
   OR NEW.cancel_liquidada_por     IS DISTINCT FROM OLD.cancel_liquidada_por
   OR NEW.cancel_valor_antes       IS DISTINCT FROM OLD.cancel_valor_antes
   OR NEW.cancel_cargo_traslados   IS DISTINCT FROM OLD.cancel_cargo_traslados
   OR NEW.cancel_cargo_cuarto_frio IS DISTINCT FROM OLD.cancel_cargo_cuarto_frio
   OR NEW.cancel_cargo_servicio    IS DISTINCT FROM OLD.cancel_cargo_servicio
   OR NEW.valor_devuelto           IS DISTINCT FROM OLD.valor_devuelto)
     AND NOT public.es_coordinacion() THEN
    RAISE EXCEPTION 'Solo coordinación puede cambiar los traslados o la liquidación del servicio'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_00b_servicios_guardia_traslados ON public.servicios;
CREATE TRIGGER trg_00b_servicios_guardia_traslados
  BEFORE UPDATE ON public.servicios
  FOR EACH ROW EXECUTE FUNCTION public.fn_servicios_guardia_traslados();

-- Pesos para los textos: "$ 35.000".
CREATE OR REPLACE FUNCTION public.fmt_pesos(p numeric)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL THEN '$ 0'
              ELSE (CASE WHEN p < 0 THEN '-' ELSE '' END) || '$ ' ||
                   replace(to_char(abs(round(p)), 'FM999G999G999G990'), ',', '.') END
$$;

-- ── 6. RPC: registrar un traslado ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.registrar_traslado_servicio(
  p_servicio_id      uuid,
  p_tipo             text,
  p_destino          text,
  p_motivo           text,
  p_valor            numeric,
  p_origen           text        DEFAULT NULL,
  p_ciudad           text        DEFAULT NULL,
  p_vehiculo         text        DEFAULT NULL,
  p_tecnico_id       uuid        DEFAULT NULL,
  p_fecha_programada timestamptz DEFAULT NULL,
  p_pagado           boolean     DEFAULT false,
  p_metodo           text        DEFAULT NULL,
  p_actor_id         uuid        DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor  uuid := p_actor_id;
  v_tipo   text := upper(btrim(COALESCE(p_tipo, '')));
  v_veh    text := NULLIF(upper(btrim(COALESCE(p_vehiculo, ''))), '');
  v_metodo text := NULLIF(upper(btrim(COALESCE(p_metodo, ''))), '');
  v_valor  numeric := round(COALESCE(p_valor, -1));
  v_svc    record;
  v_id     uuid;
  v_total  numeric;
  v_pagado numeric;
  v_nombre text;
  v_desc   text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación registra traslados' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;

  IF v_tipo NOT IN ('DEVOLUCION', 'REINGRESO', 'TRASLADO', 'OTRO') THEN
    RAISE EXCEPTION 'TIPO_INVALIDO: el tipo de traslado no es válido (%)', p_tipo;
  END IF;
  IF NULLIF(btrim(COALESCE(p_destino, '')), '') IS NULL THEN
    RAISE EXCEPTION 'DESTINO_REQUERIDO: escribe hacia dónde va el traslado';
  END IF;
  IF NULLIF(btrim(COALESCE(p_motivo, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOTIVO_REQUERIDO: escribe el motivo del traslado';
  END IF;
  IF v_valor < 0 OR v_valor > 20000000 THEN
    RAISE EXCEPTION 'VALOR_INVALIDO: el valor del traslado debe estar entre $ 0 y $ 20.000.000';
  END IF;
  IF v_veh IS NOT NULL AND v_veh NOT IN ('MOTO', 'CAMIONETA') THEN
    RAISE EXCEPTION 'VEHICULO_INVALIDO: el vehículo es MOTO o CAMIONETA';
  END IF;
  IF COALESCE(p_pagado, false) AND v_valor <= 0 THEN
    RAISE EXCEPTION 'PAGO_SIN_VALOR: un traslado sin costo no se marca como pagado';
  END IF;
  IF COALESCE(p_pagado, false) AND v_metodo IS NULL THEN
    RAISE EXCEPTION 'METODO_REQUERIDO: indica con qué medio pagaron el traslado';
  END IF;
  IF p_tecnico_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.personal WHERE id = p_tecnico_id) THEN
    RAISE EXCEPTION 'TECNICO_INVALIDO: el técnico elegido no existe';
  END IF;

  SELECT id, estado::text AS estado, valor_total, valor_pagado
    INTO v_svc
    FROM public.servicios WHERE id = p_servicio_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SERVICIO_NO_EXISTE: %', p_servicio_id;
  END IF;
  IF v_svc.estado = 'CANCELADO' THEN
    RAISE EXCEPTION 'SERVICIO_CANCELADO: el servicio ya está cancelado. Registra el traslado ANTES de cancelar, para que entre en la liquidación.';
  END IF;

  INSERT INTO public.servicio_traslados (
    servicio_id, tipo, origen, destino, ciudad, vehiculo, motivo, valor,
    tecnico_id, fecha_programada, registrado_por
  ) VALUES (
    p_servicio_id, v_tipo, NULLIF(btrim(COALESCE(p_origen, '')), ''), btrim(p_destino),
    COALESCE(NULLIF(btrim(COALESCE(p_ciudad, '')), ''), 'Bogotá'), v_veh, btrim(p_motivo), v_valor,
    p_tecnico_id, p_fecha_programada, v_actor
  )
  RETURNING id INTO v_id;

  v_total  := COALESCE(v_svc.valor_total, 0) + v_valor;
  v_pagado := COALESCE(v_svc.valor_pagado, 0) + CASE WHEN COALESCE(p_pagado, false) THEN v_valor ELSE 0 END;

  IF v_valor > 0 THEN
    UPDATE public.servicios SET
      valor_total     = v_total,
      valor_traslados = COALESCE(valor_traslados, 0) + v_valor,
      valor_pagado    = v_pagado,
      estado_pago     = CASE WHEN v_total > 0 AND v_pagado >= v_total THEN 'COMPLETO'
                             WHEN v_pagado > 0 THEN 'PARCIAL'
                             ELSE 'PENDIENTE' END
    WHERE id = p_servicio_id;
  END IF;

  v_nombre := CASE v_tipo WHEN 'DEVOLUCION' THEN 'Devolución a la familia'
                          WHEN 'REINGRESO'  THEN 'Reingreso al cuarto frío'
                          WHEN 'TRASLADO'   THEN 'Traslado a otra sede o clínica'
                          ELSE 'Traslado adicional' END;
  v_desc := '🚐 ' || v_nombre || ' → ' || btrim(p_destino)
         || CASE WHEN NULLIF(btrim(COALESCE(p_origen, '')), '') IS NOT NULL THEN ' (desde ' || btrim(p_origen) || ')' ELSE '' END
         || ' — ' || CASE WHEN v_valor > 0 THEN public.fmt_pesos(v_valor) ELSE 'sin costo' END
         || '. Motivo: ' || btrim(p_motivo) || '.'
         || CASE WHEN COALESCE(p_pagado, false) THEN ' Pagado (' || v_metodo || ').'
                 WHEN v_valor > 0 THEN ' Pendiente de cobro.' ELSE '' END;

  INSERT INTO public.novedades_servicio (
    servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por,
    traslado_id, concepto_pago, valor_antes, valor_despues, motivo_valor
  ) VALUES (
    p_servicio_id,
    CASE WHEN COALESCE(p_pagado, false) THEN 'PAGO_RECIBIDO' ELSE 'NOTA' END,
    v_desc,
    CASE WHEN COALESCE(p_pagado, false) THEN v_valor ELSE NULL END,
    v_actor, v_id, 'Traslado · ' || v_nombre,
    CASE WHEN v_valor > 0 THEN COALESCE(v_svc.valor_total, 0) END,
    CASE WHEN v_valor > 0 THEN v_total END,
    CASE WHEN v_valor > 0 THEN 'TRASLADO' END
  );

  RETURN jsonb_build_object(
    'traslado_id', v_id,
    'valor_total', CASE WHEN v_valor > 0 THEN v_total ELSE COALESCE(v_svc.valor_total, 0) END,
    'valor_pagado', CASE WHEN v_valor > 0 THEN v_pagado ELSE COALESCE(v_svc.valor_pagado, 0) END
  );
END;
$function$;

-- ── 7. RPC: marcar REALIZADO (y mover el cuarto frío) ───────────────────────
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
  v_cf      record;
  v_mov     int := 0;
  v_quien   text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación marca traslados' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;

  SELECT * INTO v_t FROM public.servicio_traslados WHERE id = p_traslado_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRASLADO_NO_EXISTE: %', p_traslado_id;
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

  -- Cuarto frío. DEVOLUCIÓN: la mascota sale (como una salida a Tenjo, pero a
  -- la familia). REINGRESO: vuelve a entrar SOLO si su última salida fue una
  -- devolución (no se reabre una salida a Tenjo ni a un lote).
  IF v_t.tipo = 'DEVOLUCION' THEN
    FOR v_cf IN
      SELECT id, estado::text AS estado, nevera_codigo
        FROM public.cuarto_frio
       WHERE servicio_id = v_t.servicio_id AND fecha_salida IS NULL
       FOR UPDATE
    LOOP
      UPDATE public.cuarto_frio SET estado = 'TRASLADADO', fecha_salida = v_en WHERE id = v_cf.id;
      INSERT INTO public.cuarto_frio_movimientos
        (cuarto_frio_id, personal_id, tipo, nevera_anterior, nevera_nueva, estado_anterior, estado_nuevo, notas)
      VALUES (v_cf.id, v_actor, 'SALIDA_DEVOLUCION', v_cf.nevera_codigo, NULL, v_cf.estado, 'TRASLADADO',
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
      VALUES (v_cf.id, v_actor, 'REINGRESO', v_cf.nevera_codigo, v_cf.nevera_codigo, v_cf.estado, 'REFRIGERADO',
              left('Reingreso tras devolución · ' || v_t.motivo, 500));
      v_mov := v_mov + 1;
    END LOOP;
  END IF;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_quien
    FROM public.personal WHERE id = v_tecnico;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por, traslado_id)
  VALUES (v_t.servicio_id, 'NOTA',
          '✅ Traslado realizado → ' || v_t.destino
          || CASE WHEN NULLIF(v_quien, '') IS NOT NULL THEN ' · lo hizo ' || v_quien ELSE ' · sin técnico asignado' END
          || ' · ' || to_char(v_en AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY HH24:MI')
          || CASE WHEN v_t.tipo = 'DEVOLUCION' AND v_mov > 0 THEN ' · salió del cuarto frío'
                  WHEN v_t.tipo = 'REINGRESO'  AND v_mov > 0 THEN ' · volvió al cuarto frío (revisa la nevera)'
                  ELSE '' END,
          v_actor, v_t.id);

  RETURN jsonb_build_object('traslado_id', v_t.id, 'ya_realizado', false,
                            'cuarto_frio_movido', v_mov, 'tipo', v_t.tipo);
END;
$function$;

-- ── 8. RPC: anular un traslado (motivo obligatorio) ─────────────────────────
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

-- ── 9. RPC: cancelar el servicio CON liquidación ────────────────────────────
-- Lo que se retiene lo decide coordinación: traslados vigentes (automático) +
-- días de cuarto frío + servicio (a mano, David 9-dic). El valor del servicio
-- pasa a ser lo retenido; lo que valía queda en cancel_valor_antes.
CREATE OR REPLACE FUNCTION public.cancelar_servicio_con_liquidacion(
  p_servicio_id        uuid,
  p_motivo             text,
  p_observacion        text    DEFAULT NULL,
  p_cargo_cuarto_frio  numeric DEFAULT 0,
  p_cargo_servicio     numeric DEFAULT 0,
  p_nota               text    DEFAULT NULL,
  p_actor_id           uuid    DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor     uuid := p_actor_id;
  v_svc       record;
  v_cf        numeric := round(COALESCE(p_cargo_cuarto_frio, 0));
  v_serv      numeric := round(COALESCE(p_cargo_servicio, 0));
  v_tras      numeric;
  v_retenido  numeric;
  v_pagado    numeric;
  v_saldo     numeric;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación cancela servicios' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;
  IF NULLIF(btrim(COALESCE(p_motivo, '')), '') IS NULL THEN
    RAISE EXCEPTION 'MOTIVO_REQUERIDO: selecciona el motivo de la cancelación';
  END IF;
  IF v_cf < 0 OR v_serv < 0 OR v_cf > 20000000 OR v_serv > 20000000 THEN
    RAISE EXCEPTION 'VALOR_INVALIDO: los cargos deben estar entre $ 0 y $ 20.000.000';
  END IF;

  SELECT id, estado::text AS estado, valor_total, valor_pagado
    INTO v_svc FROM public.servicios WHERE id = p_servicio_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SERVICIO_NO_EXISTE: %', p_servicio_id;
  END IF;
  IF v_svc.estado IN ('CANCELADO', 'ENTREGADO') THEN
    RAISE EXCEPTION 'ESTADO_INVALIDO: un servicio % no se cancela', lower(v_svc.estado);
  END IF;

  SELECT COALESCE(SUM(valor), 0) INTO v_tras
    FROM public.servicio_traslados
   WHERE servicio_id = p_servicio_id AND estado <> 'ANULADO';

  v_retenido := v_tras + v_cf + v_serv;
  v_pagado   := COALESCE(v_svc.valor_pagado, 0);
  v_saldo    := v_retenido - v_pagado;   -- > 0 por cobrar · < 0 a favor de la familia

  UPDATE public.servicios SET
    estado                   = 'CANCELADO',
    cancelado_en             = now(),
    cancelado_por            = v_actor,
    motivo_cancelacion       = btrim(p_motivo),
    observacion_cancelacion  = NULLIF(btrim(COALESCE(p_observacion, '')), ''),
    etapa_cancelacion        = estado,
    cancel_valor_antes       = valor_total,
    valor_total              = v_retenido,
    cancel_cargo_traslados   = v_tras,
    cancel_cargo_cuarto_frio = v_cf,
    cancel_cargo_servicio    = v_serv,
    cancel_liquidacion_nota  = NULLIF(btrim(COALESCE(p_nota, '')), ''),
    cancel_liquidada_en      = now(),
    cancel_liquidada_por     = v_actor,
    estado_pago              = CASE WHEN v_pagado >= v_retenido THEN 'COMPLETO'
                                    WHEN v_pagado > 0 THEN 'PARCIAL'
                                    ELSE 'PENDIENTE' END
  WHERE id = p_servicio_id;

  INSERT INTO public.novedades_servicio (
    servicio_id, tipo_novedad, descripcion, registrado_por,
    valor_antes, valor_despues, motivo_valor
  ) VALUES (
    p_servicio_id, 'NOTA',
    '🧾 Liquidación de la cancelación: el servicio valía ' || public.fmt_pesos(v_svc.valor_total)
    || '; se retiene ' || public.fmt_pesos(v_retenido)
    || ' (traslados ' || public.fmt_pesos(v_tras) || ' + cuarto frío ' || public.fmt_pesos(v_cf)
    || ' + servicio ' || public.fmt_pesos(v_serv) || '). Pagado: ' || public.fmt_pesos(v_pagado) || '. '
    || CASE WHEN v_saldo < 0 THEN 'Saldo A FAVOR de la familia: ' || public.fmt_pesos(-v_saldo) || ' por devolver.'
            WHEN v_saldo > 0 THEN 'Queda por cobrar: ' || public.fmt_pesos(v_saldo) || '.'
            ELSE 'Queda en cero.' END
    || CASE WHEN NULLIF(btrim(COALESCE(p_nota, '')), '') IS NOT NULL THEN ' Nota: ' || btrim(p_nota) ELSE '' END,
    v_actor,
    COALESCE(v_svc.valor_total, 0), v_retenido, 'CANCELACION'
  );

  RETURN jsonb_build_object(
    'servicio_id', p_servicio_id,
    'valor_antes', COALESCE(v_svc.valor_total, 0),
    'retenido', v_retenido,
    'pagado', v_pagado,
    'por_cobrar', GREATEST(v_saldo, 0),
    'a_favor', GREATEST(-v_saldo, 0),
    'etapa', v_svc.estado
  );
END;
$function$;

-- ── 10. RPC: devolverle dinero a la familia ─────────────────────────────────
-- Solo lo que de verdad está a favor (pagado − valor del servicio). Resta de
-- valor_pagado (así la cuenta del servicio queda en cero) y lo acumula en
-- valor_devuelto; la novedad dice cuánto, por qué medio y cuánto falta.
CREATE OR REPLACE FUNCTION public.registrar_devolucion_dinero(
  p_servicio_id uuid,
  p_monto       numeric,
  p_metodo      text,
  p_nota        text DEFAULT NULL,
  p_actor_id    uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor  uuid := p_actor_id;
  v_monto  numeric := round(COALESCE(p_monto, 0));
  v_metodo text := NULLIF(upper(btrim(COALESCE(p_metodo, ''))), '');
  v_svc    record;
  v_favor  numeric;
  v_pagado numeric;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación registra devoluciones de dinero' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;
  IF v_metodo IS NULL THEN
    RAISE EXCEPTION 'METODO_REQUERIDO: indica por qué medio se devolvió el dinero';
  END IF;

  SELECT id, valor_total, valor_pagado INTO v_svc
    FROM public.servicios WHERE id = p_servicio_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SERVICIO_NO_EXISTE: %', p_servicio_id;
  END IF;
  v_favor := COALESCE(v_svc.valor_pagado, 0) - COALESCE(v_svc.valor_total, 0);
  IF v_favor <= 0 THEN
    RAISE EXCEPTION 'SIN_SALDO_A_FAVOR: este servicio no tiene saldo a favor de la familia';
  END IF;
  IF v_monto <= 0 OR v_monto > v_favor THEN
    RAISE EXCEPTION 'MONTO_INVALIDO: se pueden devolver hasta %', public.fmt_pesos(v_favor);
  END IF;

  v_pagado := COALESCE(v_svc.valor_pagado, 0) - v_monto;
  UPDATE public.servicios SET
    valor_pagado   = v_pagado,
    valor_devuelto = COALESCE(valor_devuelto, 0) + v_monto,
    estado_pago    = CASE WHEN v_pagado >= COALESCE(valor_total, 0) THEN 'COMPLETO'
                          WHEN v_pagado > 0 THEN 'PARCIAL'
                          ELSE 'PENDIENTE' END
  WHERE id = p_servicio_id;

  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por)
  VALUES (p_servicio_id, 'NOTA',
          '💸 Dinero devuelto a la familia: ' || public.fmt_pesos(v_monto) || ' — ' || v_metodo
          || CASE WHEN v_favor - v_monto > 0 THEN ' · Falta por devolver ' || public.fmt_pesos(v_favor - v_monto)
                  ELSE ' · Ya no queda nada por devolver' END
          || CASE WHEN NULLIF(btrim(COALESCE(p_nota, '')), '') IS NOT NULL THEN ' · ' || btrim(p_nota) ELSE '' END,
          v_actor);

  RETURN jsonb_build_object('servicio_id', p_servicio_id, 'devuelto', v_monto,
                            'falta_por_devolver', v_favor - v_monto);
END;
$function$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'registrar_traslado_servicio(uuid, text, text, text, numeric, text, text, text, uuid, timestamptz, boolean, text, uuid)',
    'marcar_traslado_realizado(uuid, uuid, timestamptz, uuid)',
    'anular_traslado(uuid, text, uuid)',
    'cancelar_servicio_con_liquidacion(uuid, text, text, numeric, numeric, text, uuid)',
    'registrar_devolucion_dinero(uuid, numeric, text, text, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role, orbit_backend', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.fn_servicios_guardia_traslados() FROM PUBLIC, anon;

-- ── 11. Al CERRAR un cuadre: el mismo traslado no se paga dos veces ─────────
CREATE OR REPLACE FUNCTION public.fn_traslados_al_cerrar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.estado IS DISTINCT FROM 'CERRADO' OR OLD.estado IS NOT DISTINCT FROM 'CERRADO' THEN
    RETURN NEW;
  END IF;
  -- 🔒 carrera anular↔cerrar y dos borradores solapados: quien llegue segundo
  -- espera y ve lo que hizo el primero.
  PERFORM 1 FROM public.servicio_traslados
   WHERE id IN (SELECT ci.traslado_id FROM public.cuadre_items ci
                 WHERE ci.cuadre_id = NEW.id AND ci.traslado_id IS NOT NULL)
   FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.cuadre_items ci
    JOIN public.servicio_traslados t ON t.id = ci.traslado_id
    WHERE ci.cuadre_id = NEW.id AND t.estado <> 'REALIZADO'
  ) THEN
    RAISE EXCEPTION 'TRASLADO_ANULADO: en este borrador hay un traslado que se anuló después de generarlo. Dale «Actualizar cuadre» y vuelve a cerrarlo.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.cuadre_items ci
    JOIN public.cuadre_items ci2 ON ci2.traslado_id = ci.traslado_id AND ci2.cuadre_id <> NEW.id
    JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id AND c2.estado = 'CERRADO'
    WHERE ci.cuadre_id = NEW.id AND ci.traslado_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'TRASLADO_YA_CUADRADO: un traslado de este borrador ya se cerró en otro cuadre. Dale «Actualizar cuadre» y vuelve a cerrarlo.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_traslados_al_cerrar() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_traslados_al_cerrar ON public.cuadres_tecnico;
CREATE TRIGGER trg_traslados_al_cerrar
  AFTER UPDATE OF estado ON public.cuadres_tecnico
  FOR EACH ROW EXECUTE FUNCTION public.fn_traslados_al_cerrar();

-- ── 12. La fila de un traslado no cobra: su dinero no se edita ──────────────
-- (Pago al técnico, recargo, nota y revisión sí: es lo que se escribe a mano.)
CREATE OR REPLACE FUNCTION public.fn_cuadre_item_traslado_inmutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  IF NEW.es_traslado              IS DISTINCT FROM OLD.es_traslado
  OR NEW.traslado_id              IS DISTINCT FROM OLD.traslado_id
  OR NEW.total_cobrado            IS DISTINCT FROM OLD.total_cobrado
  OR NEW.efectivo                 IS DISTINCT FROM OLD.efectivo
  OR NEW.digital                  IS DISTINCT FROM OLD.digital
  OR NEW.cruce_comision           IS DISTINCT FROM OLD.cruce_comision
  OR NEW.medios_pago              IS DISTINCT FROM OLD.medios_pago
  OR NEW.valor_a_cobrar           IS DISTINCT FROM OLD.valor_a_cobrar
  OR NEW.valor_a_recoger          IS DISTINCT FROM OLD.valor_a_recoger
  OR NEW.transporte_reconocido    IS DISTINCT FROM OLD.transporte_reconocido THEN
    RAISE EXCEPTION 'TRASLADO_NO_EDITABLE: en la fila de un traslado solo se escribe a mano el pago al técnico, el recargo y la nota.';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_cuadre_item_traslado_inmutable() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_cuadre_item_traslado_inmutable ON public.cuadre_items;
CREATE TRIGGER trg_cuadre_item_traslado_inmutable
  BEFORE UPDATE ON public.cuadre_items
  FOR EACH ROW WHEN (OLD.es_traslado)
  EXECUTE FUNCTION public.fn_cuadre_item_traslado_inmutable();

-- ── 13. generar_cuadre_tecnico: la de la 244 + traslados + cancelado liquidado ─
CREATE OR REPLACE FUNCTION public.generar_cuadre_tecnico(p_tecnico_id uuid, p_desde date, p_hasta date, p_actor_id uuid DEFAULT NULL::uuid, p_ajustes_manuales numeric DEFAULT 0, p_ajustes_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_cuadre_id        uuid;
  v_posterior        numeric;
  v_rec              record;
  v_can              record;
  v_sr               record;
  v_ent              record;   -- cobro hecho en la entrega (migr. 152)
  v_prev_ent         jsonb   := '{}'::jsonb;   -- ediciones previas POR ENTREGA
  v_ing              record;   -- ingreso adicional del técnico (migr. 244)
  v_prev_ing         jsonb   := '{}'::jsonb;   -- ediciones previas POR INGRESO
  v_tot_ingresos     numeric := 0;
  v_tra              record;   -- traslado adicional realizado (migr. 246)
  v_prev_tra         jsonb   := '{}'::jsonb;   -- ediciones previas POR TRASLADO
  v_tarifa_dom       numeric := 0;
  v_tarifa_fes       numeric := 0;
  v_tarifa_noc       numeric := 0;
  v_tarifa_lej       numeric := 0;
  v_tarifa_can       numeric := 0;
  v_lej_svcs         uuid[]  := ARRAY[]::uuid[];
  v_prev             jsonb   := '{}'::jsonb;
  v_p                jsonb;
  v_medios           jsonb;
  v_vehiculo         text;
  v_es_moto          boolean;
  v_a_cobrar         numeric;
  v_efectivo         numeric;
  v_digital          numeric;
  v_cruce            numeric;   -- comision vieja pagada a la vet dentro del recibo (migr. 166)
  v_nmedios          int;
  v_es_dom           boolean;
  v_es_fes           boolean;
  v_es_noc           boolean;
  v_es_lej           boolean;
  v_dia_recargo      numeric;
  v_recargo          numeric;
  v_pago             numeric;
  v_transporte       numeric;
  v_sin_dato         boolean;
  v_via              text;
  v_n                int     := 0;
  v_tot_cobrado      numeric := 0;
  v_tot_efectivo     numeric := 0;
  v_tot_digital      numeric := 0;
  v_tot_transporte   numeric := 0;
  v_tot_recargos     numeric := 0;
  v_tot_pago         numeric := 0;
  v_tot_cancelados   numeric := 0;
  v_tot_reconocido   numeric := 0;
  v_neto             numeric;
  v_entregar         numeric;
  v_saldo_favor      numeric;
BEGIN
  -- 🔒 migr. 191 (RBAC-002): desde el navegador, solo coordinación, y el actor
  -- es la sesión (no lo que declare la petición).
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede hacer esto' USING ERRCODE = '42501';
    END IF;
    p_actor_id := public.mi_personal_id();
  END IF;
  IF p_tecnico_id IS NULL OR p_desde IS NULL OR p_hasta IS NULL THEN
    RAISE EXCEPTION 'PARAMS_INVALIDOS: tecnico, desde y hasta son obligatorios';
  END IF;
  IF p_hasta < p_desde THEN
    RAISE EXCEPTION 'RANGO_INVALIDO: la fecha hasta no puede ser anterior a desde';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.cuadres_tecnico
    WHERE tecnico_id = p_tecnico_id AND fecha_desde = p_desde
      AND fecha_hasta = p_hasta AND estado = 'CERRADO'
  ) THEN
    RAISE EXCEPTION 'CUADRE_CERRADO: ya existe un cuadre CERRADO para este técnico y rango';
  END IF;

  -- Marcas manuales del BORRADOR previo, POR SERVICIO (una fila por servicio).
  -- ⚠️ Las filas de ENTREGA se excluyen: desde la migración 152 un servicio
  -- puede tener DOS filas (su recogida y su entrega) y este mapa está indexado
  -- por servicio_id — sin el filtro, la corrección manual hecha sobre una se le
  -- aplicaría a la otra. Las de entrega llevan su propio mapa (v_prev_ent).
  SELECT
    COALESCE(array_agg(ci.servicio_id) FILTER (WHERE ci.es_lejania AND NOT ci.es_entrega AND ci.servicio_id IS NOT NULL), ARRAY[]::uuid[]),
    COALESCE(jsonb_object_agg(ci.servicio_id::text, jsonb_build_object(
      'obs', ci.observaciones, 'estado', ci.estado_conciliacion,
      'via', ci.conciliacion_via, 'resuelta', ci.conciliacion_resuelta,
      'efectivo', ci.efectivo, 'digital', ci.digital, 'cruce_comision', ci.cruce_comision,
      'medios_pago', ci.medios_pago,
      'medios_pago_original', ci.medios_pago_original, 'medios_editado_en', ci.medios_editado_en,
      'medios_editado_por', ci.medios_editado_por, 'medios_motivo', ci.medios_motivo,
      'valor_recogido_original', ci.valor_recogido_original, 'valor_recogido_editado_en', ci.valor_recogido_editado_en,
      'valor_recogido_editado_por', ci.valor_recogido_editado_por, 'valor_recogido_motivo', ci.valor_recogido_motivo,
      'recargo_aplicado', ci.recargo_aplicado, 'recargo_manual_original', ci.recargo_manual_original,
      'recargo_manual_editado_en', ci.recargo_manual_editado_en, 'recargo_manual_editado_por', ci.recargo_manual_editado_por,
      'recargo_manual_motivo', ci.recargo_manual_motivo,
      'pago_servicio', ci.pago_servicio, 'pago_servicio_original', ci.pago_servicio_original,
      'pago_servicio_editado_en', ci.pago_servicio_editado_en, 'pago_servicio_editado_por', ci.pago_servicio_editado_por,
      'pago_servicio_motivo', ci.pago_servicio_motivo))
      FILTER (WHERE ci.servicio_id IS NOT NULL AND NOT ci.es_entrega), '{}'::jsonb)
    INTO v_lej_svcs, v_prev
  FROM public.cuadre_items ci
  JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
  WHERE c.tecnico_id = p_tecnico_id AND c.fecha_desde = p_desde
    AND c.fecha_hasta = p_hasta AND c.estado = 'BORRADOR';

  -- Las mismas marcas manuales, pero de las filas de ENTREGA y por entrega_id.
  -- Sin esto, regenerar el borrador borraría lo que el coordinador corrigió con
  -- el lápiz sobre un cobro en la puerta (reclasificar el medio, o reconocerle
  -- un pago por la entrega).
  SELECT COALESCE(jsonb_object_agg(ci.entrega_id::text, jsonb_build_object(
      'obs', ci.observaciones, 'estado', ci.estado_conciliacion,
      'via', ci.conciliacion_via, 'resuelta', ci.conciliacion_resuelta,
      'efectivo', ci.efectivo, 'digital', ci.digital, 'medios_pago', ci.medios_pago,
      'medios_pago_original', ci.medios_pago_original, 'medios_editado_en', ci.medios_editado_en,
      'medios_editado_por', ci.medios_editado_por, 'medios_motivo', ci.medios_motivo,
      'recargo_aplicado', ci.recargo_aplicado, 'recargo_manual_original', ci.recargo_manual_original,
      'recargo_manual_editado_en', ci.recargo_manual_editado_en, 'recargo_manual_editado_por', ci.recargo_manual_editado_por,
      'recargo_manual_motivo', ci.recargo_manual_motivo,
      'pago_servicio', ci.pago_servicio, 'pago_servicio_original', ci.pago_servicio_original,
      'pago_servicio_editado_en', ci.pago_servicio_editado_en, 'pago_servicio_editado_por', ci.pago_servicio_editado_por,
      'pago_servicio_motivo', ci.pago_servicio_motivo))
      FILTER (WHERE ci.entrega_id IS NOT NULL), '{}'::jsonb)
    INTO v_prev_ent
  FROM public.cuadre_items ci
  JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
  WHERE c.tecnico_id = p_tecnico_id AND c.fecha_desde = p_desde
    AND c.fecha_hasta = p_hasta AND c.estado = 'BORRADOR';

  -- Migr. 244: las de los INGRESOS ADICIONALES, por ingreso. Esas filas no
  -- tienen servicio_id (a propósito: ver el lazo de abajo), así que ya quedan
  -- fuera de v_prev; sin este mapa, regenerar borraría la nota o el estado de
  -- revisión que coordinación les puso. (Los campos de medios se copian por
  -- simetría con v_prev_ent, pero hoy el trigger trg_cuadre_item_ingreso_inmutable
  -- impide reclasificarlos: siempre llegan vacíos.)
  SELECT COALESCE(jsonb_object_agg(ci.ingreso_adicional_id::text, jsonb_build_object(
      'obs', ci.observaciones, 'estado', ci.estado_conciliacion,
      'via', ci.conciliacion_via, 'resuelta', ci.conciliacion_resuelta,
      'efectivo', ci.efectivo, 'digital', ci.digital, 'medios_pago', ci.medios_pago,
      'medios_pago_original', ci.medios_pago_original, 'medios_editado_en', ci.medios_editado_en,
      'medios_editado_por', ci.medios_editado_por, 'medios_motivo', ci.medios_motivo))
      FILTER (WHERE ci.ingreso_adicional_id IS NOT NULL), '{}'::jsonb)
    INTO v_prev_ing
  FROM public.cuadre_items ci
  JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
  WHERE c.tecnico_id = p_tecnico_id AND c.fecha_desde = p_desde
    AND c.fecha_hasta = p_hasta AND c.estado = 'BORRADOR';

  -- Migr. 246: las de los TRASLADOS ADICIONALES, por traslado. Esas filas no
  -- tienen servicio_id (como los ingresos: con él se mezclarían con la recogida
  -- del mismo servicio en v_prev y le taparían su fila «sin recibo»). Lo que
  -- coordinación escribió a mano (pago al técnico, recargo, nota) sobrevive a
  -- «Actualizar cuadre».
  SELECT COALESCE(jsonb_object_agg(ci.traslado_id::text, jsonb_build_object(
      'obs', ci.observaciones, 'estado', ci.estado_conciliacion,
      'via', ci.conciliacion_via, 'resuelta', ci.conciliacion_resuelta,
      'recargo_aplicado', ci.recargo_aplicado, 'recargo_manual_original', ci.recargo_manual_original,
      'recargo_manual_editado_en', ci.recargo_manual_editado_en, 'recargo_manual_editado_por', ci.recargo_manual_editado_por,
      'recargo_manual_motivo', ci.recargo_manual_motivo,
      'pago_servicio', ci.pago_servicio, 'pago_servicio_original', ci.pago_servicio_original,
      'pago_servicio_editado_en', ci.pago_servicio_editado_en, 'pago_servicio_editado_por', ci.pago_servicio_editado_por,
      'pago_servicio_motivo', ci.pago_servicio_motivo))
      FILTER (WHERE ci.traslado_id IS NOT NULL), '{}'::jsonb)
    INTO v_prev_tra
  FROM public.cuadre_items ci
  JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
  WHERE c.tecnico_id = p_tecnico_id AND c.fecha_desde = p_desde
    AND c.fecha_hasta = p_hasta AND c.estado = 'BORRADOR';

  DELETE FROM public.cuadres_tecnico
  WHERE tecnico_id = p_tecnico_id AND fecha_desde = p_desde
    AND fecha_hasta = p_hasta AND estado = 'BORRADOR';

  SELECT recargo_dominical, recargo_festivo, recargo_nocturno, recargo_lejania, pago_cancelado
    INTO v_tarifa_dom, v_tarifa_fes, v_tarifa_noc, v_tarifa_lej, v_tarifa_can
  FROM public.tarifas_reconocimiento_tecnico
  WHERE activo ORDER BY updated_at DESC LIMIT 1;
  v_tarifa_dom := COALESCE(v_tarifa_dom, 0);
  v_tarifa_fes := COALESCE(v_tarifa_fes, 0);
  v_tarifa_noc := COALESCE(v_tarifa_noc, 0);
  v_tarifa_lej := COALESCE(v_tarifa_lej, 0);
  v_tarifa_can := COALESCE(v_tarifa_can, 0);

  SELECT tipo_vehiculo INTO v_vehiculo FROM public.personal WHERE id = p_tecnico_id;
  v_es_moto := upper(COALESCE(v_vehiculo, '')) = 'MOTO';

  INSERT INTO public.cuadres_tecnico (
    tecnico_id, fecha_desde, fecha_hasta, estado,
    ajustes_manuales, ajustes_motivo, generado_por
  ) VALUES (
    p_tecnico_id, p_desde, p_hasta, 'BORRADOR',
    COALESCE(p_ajustes_manuales, 0), NULLIF(p_ajustes_motivo,''), p_actor_id
  )
  RETURNING id INTO v_cuadre_id;

  -- ── Recibos: UN recibo "contado" por servicio (regla migración 027) ────────
  FOR v_rec IN
    SELECT r.id AS recibo_id, r.servicio_id, r.fecha_emision, r.hora_emision,
           r.valor_cobrado, r.medios_pago, r.valor_total AS recibo_valor_total,
           s.valor_transporte, s.ciudad_recogida, s.plan_id,
           -- Migr. 246: cancelado con liquidación → lo que valía al cancelarlo.
           CASE WHEN s.cancel_liquidada_en IS NOT NULL
                THEN COALESCE(s.cancel_valor_antes, s.valor_total)
                ELSE s.valor_total END AS svc_valor_total, s.valor_plan AS svc_valor_plan,
           s.valor_adicionales AS svc_valor_adic,
           COALESCE(s.comision_aliado, 0) AS svc_comision,
           s.comision_descontada AS svc_comdesc,
           a.nombre AS veterinaria, a.modalidad_comision AS svc_modalidad,
           m.nombre AS mascota_nombre,
           p.nombre AS plan_nombre
    FROM (
      -- El recibo "contado" del servicio: el más reciente CON dinero;
      -- si ninguno tiene dinero, el más reciente. Elegido entre TODOS los
      -- recibos del servicio (los demás son documentos, no cuentan plata).
      SELECT DISTINCT ON (rt.servicio_id) rt.*
      FROM public.recibos_tecnico rt
      CROSS JOIN LATERAL (
        SELECT COALESCE(
                 (SELECT SUM(mp.monto) FROM public.recibo_medios_pago mp WHERE mp.recibo_id = rt.id),
                 (SELECT SUM(NULLIF(e->>'monto','')::numeric)
                    FROM jsonb_array_elements(COALESCE(rt.medios_pago,'[]'::jsonb)) e),
                 0) AS cobrado
      ) mm
      ORDER BY rt.servicio_id, (mm.cobrado > 0) DESC, rt.created_at DESC
    ) r
    JOIN public.servicios s ON s.id = r.servicio_id
    LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
    LEFT JOIN public.planes   p ON p.id = s.plan_id
    LEFT JOIN public.aliados  a ON a.id_aliado = s.aliado_origen_id
    WHERE r.tecnico_id = p_tecnico_id
      AND s.fecha_ingreso BETWEEN p_desde AND p_hasta
      -- Migr. 246: el cancelado CON liquidación (devolución a la familia) se
      -- recogió y se cobró de verdad: su recibo se cuadra. Sin esto, el
      -- efectivo que el técnico recibió desaparecía del cuadre.
      AND (s.estado <> 'CANCELADO' OR s.cancel_liquidada_en IS NOT NULL)
      -- El dinero del servicio ya se cuadró y CERRÓ (fila con recibo) → fuera.
      -- Filas sin_recibo/cancelado cerradas NO bloquean un cobro posterior.
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.servicio_id = r.servicio_id
          AND ci2.recibo_id IS NOT NULL
          AND c2.estado = 'CERRADO'
      )
    ORDER BY s.fecha_ingreso, r.hora_emision
  LOOP
    SELECT COALESCE(SUM(monto) FILTER (WHERE upper(metodo) = 'EFECTIVO'), 0),
           COALESCE(SUM(monto) FILTER (WHERE upper(metodo) NOT IN ('EFECTIVO','CRUCE_COMISION')), 0),
           COALESCE(SUM(monto) FILTER (WHERE upper(metodo) = 'CRUCE_COMISION'), 0),
           COUNT(*),
           COALESCE(jsonb_agg(jsonb_build_object('metodo', metodo, 'monto', monto)
                              ORDER BY created_at), '[]'::jsonb)
      INTO v_efectivo, v_digital, v_cruce, v_nmedios, v_medios
    FROM public.recibo_medios_pago
    WHERE recibo_id = v_rec.recibo_id;

    IF v_nmedios = 0 THEN
      SELECT COALESCE(SUM(CASE WHEN upper(elem->>'metodo') = 'EFECTIVO'
                               THEN NULLIF(elem->>'monto','')::numeric ELSE 0 END), 0),
             COALESCE(SUM(CASE WHEN upper(elem->>'metodo') NOT IN ('EFECTIVO','CRUCE_COMISION')
                               THEN NULLIF(elem->>'monto','')::numeric ELSE 0 END), 0),
             COALESCE(SUM(CASE WHEN upper(elem->>'metodo') = 'CRUCE_COMISION'
                               THEN NULLIF(elem->>'monto','')::numeric ELSE 0 END), 0)
        INTO v_efectivo, v_digital, v_cruce
      FROM jsonb_array_elements(COALESCE(v_rec.medios_pago, '[]'::jsonb)) elem;
      v_medios := COALESCE(v_rec.medios_pago, '[]'::jsonb);
    END IF;

    v_es_dom := extract(isodow FROM v_rec.fecha_emision) = 7;
    v_es_fes := EXISTS (SELECT 1 FROM public.festivos f WHERE f.fecha = v_rec.fecha_emision);
    v_es_noc := v_rec.hora_emision IS NOT NULL AND v_rec.hora_emision >= TIME '18:00';
    v_es_lej := v_rec.servicio_id = ANY(v_lej_svcs);

    v_dia_recargo := CASE WHEN v_es_fes THEN v_tarifa_fes
                          WHEN v_es_dom THEN v_tarifa_dom
                          ELSE 0 END;
    v_recargo := v_dia_recargo
                 + CASE WHEN v_es_noc THEN v_tarifa_noc ELSE 0 END
                 + CASE WHEN v_es_lej THEN v_tarifa_lej ELSE 0 END;

    v_pago := 0;
    IF v_rec.plan_id IS NOT NULL THEN
      SELECT CASE WHEN v_es_moto THEN monto_moto ELSE monto_carro END
        INTO v_pago
      FROM public.tarifas_pago_tecnico_servicio
      WHERE plan_id = v_rec.plan_id;
    END IF;
    v_pago := COALESCE(v_pago, 0);

    v_transporte := COALESCE(v_rec.valor_transporte, 0);
    v_sin_dato   := v_rec.valor_transporte IS NULL
                    AND COALESCE(v_rec.ciudad_recogida, 'Bogotá') <> 'Bogotá';

    v_a_cobrar := COALESCE(v_rec.svc_valor_total, 0)
                  + CASE WHEN v_rec.svc_comdesc THEN v_rec.svc_comision ELSE 0 END;

    -- Lo que se le sumo al servicio DESPUES de que el tecnico emitio su recibo:
    -- adicionales vendidos cuando el ya no estaba. No es plata suya. Se guarda
    -- aparte para que la diferencia del cuadre no se la cobre a el; el saldo
    -- sigue vivo en la cartera de Finanzas, que es donde se persigue el cobro.
    -- Se ignora el caso contrario (el servicio bajo de precio): eso ya lo trata
    -- `excesoValorARecoger`.
    v_posterior := CASE
      WHEN COALESCE(v_rec.recibo_valor_total, 0) > 0
       AND v_a_cobrar > v_rec.recibo_valor_total
      THEN v_a_cobrar - v_rec.recibo_valor_total
      ELSE 0
    END;

    v_p := v_prev -> (v_rec.servicio_id::text);
    -- Vía: preserva la manual; si no, facturación mensual entra a Conciliaciones.
    v_via := COALESCE(v_p->>'via',
                      CASE WHEN v_rec.svc_modalidad = 'FACTURACION_MENSUAL'
                           THEN 'FACTURACION_MENSUAL' END);

    -- Facturación mensual: el técnico NO recoge esta plata — el aliado la paga
    -- por factura al cierre del mes. El recibo VET quedaba con el valor
    -- prellenado como EFECTIVO y inflaba el dinero a entregar (migración 068).
    -- Si de verdad recibió algo, el coordinador lo corrige con el lápiz y esa
    -- edición manda: se aplica abajo, después de esto.
    IF v_rec.svc_modalidad = 'FACTURACION_MENSUAL' THEN
      v_efectivo := 0;
      v_digital  := 0;
      v_cruce    := 0;
      v_medios   := '[]'::jsonb;
    END IF;

    -- Preserva las ediciones manuales del BORRADOR previo (la correccion del
    -- admin es autoritativa y no debe perderse al regenerar): reclasificacion de
    -- medios, valor recogido, recargo manual y pago al tecnico, por servicio.
    IF (v_p->>'medios_editado_en') IS NOT NULL THEN
      v_medios := COALESCE(v_p->'medios_pago', v_medios);
    END IF;
    IF (v_p->>'valor_recogido_editado_en') IS NOT NULL
       OR (v_p->>'medios_editado_en') IS NOT NULL THEN
      v_efectivo := COALESCE((v_p->>'efectivo')::numeric, v_efectivo);
      v_digital  := COALESCE((v_p->>'digital')::numeric, v_digital);
      v_cruce    := COALESCE((v_p->>'cruce_comision')::numeric, v_cruce);
    END IF;
    IF (v_p->>'recargo_manual_editado_en') IS NOT NULL THEN
      v_recargo := COALESCE((v_p->>'recargo_aplicado')::numeric, v_recargo);
    END IF;
    IF (v_p->>'pago_servicio_editado_en') IS NOT NULL THEN
      v_pago := COALESCE((v_p->>'pago_servicio')::numeric, v_pago);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_plan, valor_adicionales, valor_posterior_recibo,
      total_cobrado, efectivo, digital, cruce_comision, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta,
      medios_pago_original, medios_editado_en, medios_editado_por, medios_motivo,
      valor_recogido_original, valor_recogido_editado_en, valor_recogido_editado_por, valor_recogido_motivo,
      recargo_manual_original, recargo_manual_editado_en, recargo_manual_editado_por, recargo_manual_motivo,
      pago_servicio_original, pago_servicio_editado_en, pago_servicio_editado_por, pago_servicio_motivo
    ) VALUES (
      v_cuadre_id, v_rec.servicio_id, v_rec.recibo_id, v_rec.fecha_emision, v_rec.hora_emision,
      v_rec.mascota_nombre, v_rec.ciudad_recogida, v_rec.plan_nombre, v_vehiculo, v_rec.veterinaria, v_rec.svc_modalidad, v_rec.svc_comision,
      v_a_cobrar, COALESCE(v_rec.svc_valor_total, 0), v_rec.svc_valor_plan, v_rec.svc_valor_adic, v_posterior,
      v_efectivo + v_digital + v_cruce, v_efectivo, v_digital, v_cruce, v_medios,
      v_transporte, v_sin_dato,
      v_es_dom, v_es_fes, v_es_noc, v_es_lej, v_recargo, v_pago, false,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_via,
      COALESCE((v_p->>'resuelta')::boolean, false),
      v_p->'medios_pago_original', (v_p->>'medios_editado_en')::timestamptz, (v_p->>'medios_editado_por')::uuid, NULLIF(v_p->>'medios_motivo',''),
      (v_p->>'valor_recogido_original')::numeric, (v_p->>'valor_recogido_editado_en')::timestamptz, (v_p->>'valor_recogido_editado_por')::uuid, NULLIF(v_p->>'valor_recogido_motivo',''),
      (v_p->>'recargo_manual_original')::numeric, (v_p->>'recargo_manual_editado_en')::timestamptz, (v_p->>'recargo_manual_editado_por')::uuid, NULLIF(v_p->>'recargo_manual_motivo',''),
      (v_p->>'pago_servicio_original')::numeric, (v_p->>'pago_servicio_editado_en')::timestamptz, (v_p->>'pago_servicio_editado_por')::uuid, NULLIF(v_p->>'pago_servicio_motivo','')
    );

    v_n              := v_n + 1;
    v_tot_cobrado    := v_tot_cobrado    + v_efectivo + v_digital + v_cruce;
    v_tot_efectivo   := v_tot_efectivo   + v_efectivo;
    v_tot_digital    := v_tot_digital    + v_digital;
    v_tot_transporte := v_tot_transporte + v_transporte;
    v_tot_recargos   := v_tot_recargos   + v_recargo;
    v_tot_pago       := v_tot_pago       + v_pago;
  END LOOP;

  -- ── Servicios recogidos por el técnico SIN recibo (no cobró) ──────────────
  FOR v_sr IN
    SELECT s.id AS servicio_id, s.fecha_ingreso, s.ciudad_recogida, s.plan_id,
           s.valor_total AS svc_valor_total, s.valor_plan AS svc_valor_plan,
           s.valor_adicionales AS svc_valor_adic,
           COALESCE(s.comision_aliado, 0) AS svc_comision,
           s.comision_descontada AS svc_comdesc,
           a.nombre AS veterinaria, a.modalidad_comision AS svc_modalidad,
           m.nombre AS mascota_nombre, p.nombre AS plan_nombre
    FROM public.servicios s
    LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
    LEFT JOIN public.planes   p ON p.id = s.plan_id
    LEFT JOIN public.aliados  a ON a.id_aliado = s.aliado_origen_id
    WHERE s.estado <> 'CANCELADO'
      AND s.fecha_ingreso BETWEEN p_desde AND p_hasta
      AND COALESCE(
            (SELECT rg.tecnico_id FROM public.recogidas rg
               WHERE rg.servicio_id = s.id AND rg.tecnico_id IS NOT NULL
               ORDER BY rg.id DESC LIMIT 1),
            s.tecnico_id
          ) = p_tecnico_id
      -- sin NINGÚN recibo (si tuviera, lo maneja el loop de recibos arriba)
      AND NOT EXISTS (
        SELECT 1 FROM public.recibos_tecnico r WHERE r.servicio_id = s.id
      )
      -- no incluido ya en un cuadre CERRADO
      -- ⚠️ `AND NOT ci2.es_entrega`: una fila de entrega cerrada NO significa
      -- que la recogida de ese servicio ya se haya cuadrado. Sin este filtro,
      -- cobrar en la puerta y cerrar ese cuadre habría hecho desaparecer para
      -- siempre la recogida sin recibo del mismo servicio (migr. 152).
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.servicio_id = s.id AND NOT ci2.es_entrega AND c2.estado = 'CERRADO'
      )
    ORDER BY s.fecha_ingreso
  LOOP
    v_a_cobrar := COALESCE(v_sr.svc_valor_total, 0)
                  + CASE WHEN v_sr.svc_comdesc THEN v_sr.svc_comision ELSE 0 END;
    v_p := v_prev -> (v_sr.servicio_id::text);
    v_via := COALESCE(v_p->>'via',
                      CASE WHEN v_sr.svc_modalidad = 'FACTURACION_MENSUAL'
                           THEN 'FACTURACION_MENSUAL' ELSE 'LLAMAR_COBRAR' END);

    -- Sin recibo no hay hora ni fecha de emisión: los recargos automáticos no
    -- aplican, pero la lejanía marcada a mano y las correcciones manuales del
    -- coordinador sí se conservan al regenerar (067).
    v_es_lej  := v_sr.servicio_id = ANY(v_lej_svcs);
    v_recargo := CASE WHEN v_es_lej THEN v_tarifa_lej ELSE 0 END;
    IF (v_p->>'recargo_manual_editado_en') IS NOT NULL THEN
      v_recargo := COALESCE((v_p->>'recargo_aplicado')::numeric, v_recargo);
    END IF;
    v_pago := 0;
    IF (v_p->>'pago_servicio_editado_en') IS NOT NULL THEN
      v_pago := COALESCE((v_p->>'pago_servicio')::numeric, 0);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_plan, valor_adicionales,
      total_cobrado, efectivo, digital, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta, sin_recibo,
      recargo_manual_original, recargo_manual_editado_en, recargo_manual_editado_por, recargo_manual_motivo,
      pago_servicio_original, pago_servicio_editado_en, pago_servicio_editado_por, pago_servicio_motivo
    ) VALUES (
      v_cuadre_id, v_sr.servicio_id, NULL, v_sr.fecha_ingreso, NULL,
      v_sr.mascota_nombre, v_sr.ciudad_recogida, v_sr.plan_nombre, v_vehiculo, v_sr.veterinaria, v_sr.svc_modalidad, v_sr.svc_comision,
      v_a_cobrar, COALESCE(v_sr.svc_valor_total, 0), v_sr.svc_valor_plan, v_sr.svc_valor_adic,
      0, 0, 0, '[]'::jsonb,
      0, false,
      false, false, false, v_es_lej, v_recargo, v_pago, false,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_via,
      COALESCE((v_p->>'resuelta')::boolean, false), true,
      (v_p->>'recargo_manual_original')::numeric, (v_p->>'recargo_manual_editado_en')::timestamptz, (v_p->>'recargo_manual_editado_por')::uuid, NULLIF(v_p->>'recargo_manual_motivo',''),
      (v_p->>'pago_servicio_original')::numeric, (v_p->>'pago_servicio_editado_en')::timestamptz, (v_p->>'pago_servicio_editado_por')::uuid, NULLIF(v_p->>'pago_servicio_motivo','')
    );
    v_n            := v_n + 1;
    v_tot_recargos := v_tot_recargos + v_recargo;
    v_tot_pago     := v_tot_pago     + v_pago;
  END LOOP;

  -- ── Servicios CANCELADOS con el técnico ya despachado (viaje perdido) ─────
  -- Entran SIEMPRE (aunque la tarifa esté en 0): el coordinador decide cuánto
  -- reconocer con el lápiz de "Pago téc." y el de recargo (067).
  FOR v_can IN
    SELECT s.id AS servicio_id, s.cancelado_en, s.ciudad_recogida,
           s.valor_total AS svc_valor_total, s.valor_plan AS svc_valor_plan,
           s.valor_adicionales AS svc_valor_adic,
           COALESCE(s.comision_aliado, 0) AS svc_comision,
           s.comision_descontada AS svc_comdesc,
           a.nombre AS veterinaria, a.modalidad_comision AS svc_modalidad,
           m.nombre AS mascota_nombre, p.nombre AS plan_nombre
    FROM public.servicios s
    LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
    LEFT JOIN public.planes   p ON p.id = s.plan_id
    LEFT JOIN public.aliados  a ON a.id_aliado = s.aliado_origen_id
    WHERE s.estado = 'CANCELADO'
      AND s.cancelado_en IS NOT NULL
      AND s.cancelado_en::date BETWEEN p_desde AND p_hasta
      -- Migr. 246: cancelado con liquidación y CON recibo = la recogida sí se
      -- hizo y se cuadra en el lazo de recibos; no se paga como viaje perdido.
      AND NOT (s.cancel_liquidada_en IS NOT NULL
               AND EXISTS (SELECT 1 FROM public.recibos_tecnico rr WHERE rr.servicio_id = s.id))
      AND COALESCE(s.etapa_cancelacion, 'INGRESADO') <> 'INGRESADO'
      AND COALESCE(
            (SELECT rg.tecnico_id FROM public.recogidas rg
               WHERE rg.servicio_id = s.id AND rg.tecnico_id IS NOT NULL
               ORDER BY rg.id DESC LIMIT 1),
            s.tecnico_id
          ) = p_tecnico_id
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.servicio_id = s.id AND ci2.es_cancelado AND c2.estado = 'CERRADO'
      )
    ORDER BY s.cancelado_en
  LOOP
    v_a_cobrar := COALESCE(v_can.svc_valor_total, 0)
                  + CASE WHEN v_can.svc_comdesc THEN v_can.svc_comision ELSE 0 END;
    v_p := v_prev -> (v_can.servicio_id::text);
    v_via := COALESCE(v_p->>'via',
                      CASE WHEN v_can.svc_modalidad = 'FACTURACION_MENSUAL'
                           THEN 'FACTURACION_MENSUAL' END);

    -- Pago del viaje perdido: tarifa fija, salvo corrección manual del cuadre.
    v_pago := v_tarifa_can;
    IF (v_p->>'pago_servicio_editado_en') IS NOT NULL THEN
      v_pago := COALESCE((v_p->>'pago_servicio')::numeric, v_tarifa_can);
    END IF;
    -- Lejanía marcada a mano y recargo manual (el cancelado no tiene recibo del
    -- que deducir dominical/festivo/nocturno).
    v_es_lej  := v_can.servicio_id = ANY(v_lej_svcs);
    v_recargo := CASE WHEN v_es_lej THEN v_tarifa_lej ELSE 0 END;
    IF (v_p->>'recargo_manual_editado_en') IS NOT NULL THEN
      v_recargo := COALESCE((v_p->>'recargo_aplicado')::numeric, v_recargo);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_plan, valor_adicionales,
      total_cobrado, efectivo, digital, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta,
      recargo_manual_original, recargo_manual_editado_en, recargo_manual_editado_por, recargo_manual_motivo,
      pago_servicio_original, pago_servicio_editado_en, pago_servicio_editado_por, pago_servicio_motivo
    ) VALUES (
      v_cuadre_id, v_can.servicio_id, NULL, v_can.cancelado_en::date, NULL,
      v_can.mascota_nombre, v_can.ciudad_recogida, v_can.plan_nombre, v_vehiculo, v_can.veterinaria, v_can.svc_modalidad, v_can.svc_comision,
      v_a_cobrar, COALESCE(v_can.svc_valor_total, 0), v_can.svc_valor_plan, v_can.svc_valor_adic,
      0, 0, 0, '[]'::jsonb,
      0, false,
      false, false, false, v_es_lej, v_recargo, v_pago, true,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_via,
      COALESCE((v_p->>'resuelta')::boolean, false),
      (v_p->>'recargo_manual_original')::numeric, (v_p->>'recargo_manual_editado_en')::timestamptz, (v_p->>'recargo_manual_editado_por')::uuid, NULLIF(v_p->>'recargo_manual_motivo',''),
      (v_p->>'pago_servicio_original')::numeric, (v_p->>'pago_servicio_editado_en')::timestamptz, (v_p->>'pago_servicio_editado_por')::uuid, NULLIF(v_p->>'pago_servicio_motivo','')
    );
    v_n              := v_n + 1;
    v_tot_cancelados := v_tot_cancelados + v_pago;
    v_tot_recargos   := v_tot_recargos   + v_recargo;
  END LOOP;

  -- ── Dinero que el mensajero cobró AL ENTREGAR (migración 152) ─────────────
  -- Se fecha por el día del cobro (`fecha_realizada` de la entrega, que se
  -- escribe con la fecha LOCAL), no por el ingreso del servicio: la deuda del
  -- mensajero nace el día que recibe la plata. `cobro_registrado_en` es
  -- timestamptz y solo se usa de respaldo, convertido a hora de Bogotá — en UTC
  -- un cobro de la noche saltaría al día siguiente.
  FOR v_ent IN
    SELECT e.id AS entrega_id, e.servicio_id,
           COALESCE(e.cobro_monto, 0) AS monto,
           upper(COALESCE(e.cobro_metodo, 'EFECTIVO')) AS metodo,
           COALESCE(e.fecha_realizada,
                    (e.cobro_registrado_en AT TIME ZONE 'America/Bogota')::date) AS fecha_cobro,
           e.hora_realizada,
           COALESCE(s.ciudad_recogida, e.ciudad) AS ciudad_recogida, s.plan_id,
           a.nombre AS veterinaria,
           m.nombre AS mascota_nombre,
           COALESCE(p.nombre, 'Compra CR-' || cr.numero) AS plan_nombre
    FROM public.entregas e
    -- Migr. 204: una entrega es de un servicio O de una compra de recordatorios
    -- sin servicio. Con el JOIN de antes, el efectivo cobrado al entregar una
    -- compra desaparecía del cuadre sin avisar.
    LEFT JOIN public.servicios s ON s.id = e.servicio_id
    LEFT JOIN public.compras_recordatorios cr ON cr.id = e.compra_id
    LEFT JOIN public.mascotas m ON m.id_mascota = COALESCE(s.mascota_id, cr.mascota_id)
    LEFT JOIN public.planes   p ON p.id = s.plan_id
    LEFT JOIN public.aliados  a ON a.id_aliado = s.aliado_origen_id
    WHERE e.cobro_registrado_por = p_tecnico_id
      AND COALESCE(e.cobro_monto, 0) > 0
      -- Servicio cancelado: fuera, como siempre. Compra ANULADA: se queda,
      -- porque anular conserva los pagos y el mensajero sí tiene esa plata.
      AND ((s.id IS NOT NULL AND s.estado <> 'CANCELADO') OR cr.id IS NOT NULL)
      AND COALESCE(e.fecha_realizada,
                   (e.cobro_registrado_en AT TIME ZONE 'America/Bogota')::date)
          BETWEEN p_desde AND p_hasta
      -- Descarte por ENTREGA, no por servicio: la recogida del mismo servicio
      -- se cuadra por su lado y no debe taparse con esta.
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.entrega_id = e.id AND c2.estado = 'CERRADO'
      )
    ORDER BY COALESCE(e.fecha_realizada,
                      (e.cobro_registrado_en AT TIME ZONE 'America/Bogota')::date),
             e.hora_realizada
  LOOP
    -- Misma regla que en el recibo: solo el efectivo es plata que él tiene en
    -- la mano; lo digital entró directo a la empresa.
    IF v_ent.metodo = 'EFECTIVO' THEN
      v_efectivo := v_ent.monto; v_digital := 0;
    ELSE
      v_efectivo := 0; v_digital := v_ent.monto;
    END IF;
    v_medios := jsonb_build_array(jsonb_build_object('metodo', v_ent.metodo, 'monto', v_ent.monto));

    -- Una entrega no es una recogida: sin transporte y sin recargos de día u
    -- hora. Lo que se le quiera reconocer por entregar se pone con el lápiz.
    v_recargo := 0;
    v_pago    := 0;

    v_p := v_prev_ent -> (v_ent.entrega_id::text);
    IF (v_p->>'medios_editado_en') IS NOT NULL THEN
      v_medios   := COALESCE(v_p->'medios_pago', v_medios);
      v_efectivo := COALESCE((v_p->>'efectivo')::numeric, v_efectivo);
      v_digital  := COALESCE((v_p->>'digital')::numeric, v_digital);
    END IF;
    IF (v_p->>'recargo_manual_editado_en') IS NOT NULL THEN
      v_recargo := COALESCE((v_p->>'recargo_aplicado')::numeric, 0);
    END IF;
    IF (v_p->>'pago_servicio_editado_en') IS NOT NULL THEN
      v_pago := COALESCE((v_p->>'pago_servicio')::numeric, 0);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, entrega_id, es_entrega, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_posterior_recibo,
      total_cobrado, efectivo, digital, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta,
      medios_pago_original, medios_editado_en, medios_editado_por, medios_motivo,
      recargo_manual_original, recargo_manual_editado_en, recargo_manual_editado_por, recargo_manual_motivo,
      pago_servicio_original, pago_servicio_editado_en, pago_servicio_editado_por, pago_servicio_motivo
    ) VALUES (
      -- `hora_realizada` se escribe como 'HH:MM' desde la app: el cast explícito
      -- evita depender de si la columna quedó como time o como texto.
      v_cuadre_id, v_ent.servicio_id, NULL, v_ent.entrega_id, true, v_ent.fecha_cobro, v_ent.hora_realizada::time,
      v_ent.mascota_nombre, v_ent.ciudad_recogida, v_ent.plan_nombre, v_vehiculo, v_ent.veterinaria, NULL, 0,
      -- Cuadrada por construcción: lo que tenía que recoger en la puerta ES lo
      -- que recogió. El saldo que el cliente haya quedado debiendo se persigue
      -- en la cartera de Finanzas, no en el cuadre (misma frontera de la 143).
      v_ent.monto, v_ent.monto, 0,
      v_efectivo + v_digital, v_efectivo, v_digital, v_medios,
      0, false,
      false, false, false, false, v_recargo, v_pago, false,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_p->>'via',
      COALESCE((v_p->>'resuelta')::boolean, false),
      v_p->'medios_pago_original', (v_p->>'medios_editado_en')::timestamptz, (v_p->>'medios_editado_por')::uuid, NULLIF(v_p->>'medios_motivo',''),
      (v_p->>'recargo_manual_original')::numeric, (v_p->>'recargo_manual_editado_en')::timestamptz, (v_p->>'recargo_manual_editado_por')::uuid, NULLIF(v_p->>'recargo_manual_motivo',''),
      (v_p->>'pago_servicio_original')::numeric, (v_p->>'pago_servicio_editado_en')::timestamptz, (v_p->>'pago_servicio_editado_por')::uuid, NULLIF(v_p->>'pago_servicio_motivo','')
    );

    v_n            := v_n + 1;
    v_tot_cobrado  := v_tot_cobrado  + v_efectivo + v_digital;
    v_tot_efectivo := v_tot_efectivo + v_efectivo;
    v_tot_digital  := v_tot_digital  + v_digital;
    v_tot_recargos := v_tot_recargos + v_recargo;
    v_tot_pago     := v_tot_pago     + v_pago;
  END LOOP;

  -- ── Ingresos ADICIONALES del técnico (migración 244) ──────────────────────
  -- Plata que recibió y que NO es del servicio que estaba atendiendo: un saldo
  -- viejo de otro servicio, una cartera de una veterinaria, un abono suelto.
  -- Entra como clase de fila propia, igual que el cobro en la entrega (152):
  --   · Sin servicio_id A PROPÓSITO. Con él, este ingreso se mezclaría con la
  --     recogida de ese servicio en v_prev (indexado por servicio), taparía su
  --     fila "sin recibo" en el descarte de cerrados y lo daría por cuadrado en
  --     la app del técnico. El servicio de referencia vive en el ingreso.
  --   · BARRIDO, no rango: entra todo ingreso no anulado con fecha <= hasta que
  --     no esté ya en un cuadre CERRADO. Un ingreso registrado tarde, o con un
  --     cuadre cerrado que ya cubría su día, NO se pierde: cae en el siguiente.
  --     Si quedara en dos borradores a la vez, el trigger de cierre impide
  --     cerrar el segundo (trg_ingresos_adicionales_al_cerrar).
  --   · Misma regla de siempre: solo el EFECTIVO es plata que él tiene en la
  --     mano; lo digital entró a la cuenta de la empresa.
  --   · Cuadrada por construcción (a cobrar = recogido) y sin transporte,
  --     recargos ni pago: no es un servicio, no se le reconoce nada por ella.
  --   · No suma a total_servicios: no es un servicio.
  FOR v_ing IN
    SELECT i.id AS ingreso_id, i.valor, i.metodo, i.tipo, i.concepto, i.fecha,
           (i.registrado_en AT TIME ZONE 'America/Bogota')::time AS hora,
           a.nombre AS veterinaria,
           m.nombre AS ref_mascota
    FROM public.tecnico_ingresos_adicionales i
    LEFT JOIN public.aliados   a ON a.id_aliado = i.aliado_id
    LEFT JOIN public.servicios s ON s.id = i.servicio_id
    LEFT JOIN public.mascotas  m ON m.id_mascota = s.mascota_id
    WHERE i.tecnico_id = p_tecnico_id
      AND i.estado <> 'ANULADO'
      AND i.cuadre_id IS NULL
      AND i.fecha <= p_hasta
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.ingreso_adicional_id = i.id AND c2.estado = 'CERRADO'
      )
    ORDER BY i.fecha, i.registrado_en
  LOOP
    IF v_ing.metodo = 'EFECTIVO' THEN
      v_efectivo := v_ing.valor; v_digital := 0;
    ELSE
      v_efectivo := 0; v_digital := v_ing.valor;
    END IF;
    v_medios := jsonb_build_array(jsonb_build_object('metodo', v_ing.metodo, 'monto', v_ing.valor));

    v_p := v_prev_ing -> (v_ing.ingreso_id::text);
    IF (v_p->>'medios_editado_en') IS NOT NULL THEN
      v_medios   := COALESCE(v_p->'medios_pago', v_medios);
      v_efectivo := COALESCE((v_p->>'efectivo')::numeric, v_efectivo);
      v_digital  := COALESCE((v_p->>'digital')::numeric, v_digital);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, entrega_id, es_entrega,
      ingreso_adicional_id, es_ingreso_adicional, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_posterior_recibo,
      total_cobrado, efectivo, digital, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta,
      medios_pago_original, medios_editado_en, medios_editado_por, medios_motivo
    ) VALUES (
      v_cuadre_id, NULL, NULL, NULL, false,
      v_ing.ingreso_id, true, v_ing.fecha, v_ing.hora,
      left('Ingreso adicional · ' || COALESCE(v_ing.ref_mascota || ' · ', '') || v_ing.concepto, 160),
      NULL,
      CASE v_ing.tipo
        WHEN 'SALDO_SERVICIO'      THEN 'Saldo de otro servicio'
        WHEN 'CARTERA_VETERINARIA' THEN 'Cartera de veterinaria'
        WHEN 'ABONO'               THEN 'Abono'
        ELSE 'Otro ingreso' END,
      v_vehiculo, v_ing.veterinaria, NULL, 0,
      v_ing.valor, v_ing.valor, 0,
      v_efectivo + v_digital, v_efectivo, v_digital, v_medios,
      0, false,
      false, false, false, false, 0, 0, false,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_p->>'via',
      COALESCE((v_p->>'resuelta')::boolean, false),
      v_p->'medios_pago_original', (v_p->>'medios_editado_en')::timestamptz, (v_p->>'medios_editado_por')::uuid, NULLIF(v_p->>'medios_motivo','')
    );

    v_tot_ingresos := v_tot_ingresos + v_efectivo + v_digital;
    v_tot_cobrado  := v_tot_cobrado  + v_efectivo + v_digital;
    v_tot_efectivo := v_tot_efectivo + v_efectivo;
    v_tot_digital  := v_tot_digital  + v_digital;
  END LOOP;

  -- ── TRASLADOS ADICIONALES del servicio (migración 246) ────────────────────
  -- Una devolución a la familia, un reingreso al cuarto frío, un traslado a
  -- otra sede. El técnico NO cobra aquí (el cobro del traslado vive en la
  -- cartera del servicio; si él recibió la plata, es un ingreso adicional):
  -- la fila es solo de RECONOCIMIENTO, como pidió David (9-dic-2026):
  --   · transporte = tarifa de la ciudad según el vehículo del técnico (fuera de
  --     Bogotá; en Bogotá 0), igual que en una recogida;
  --   · pago al técnico = lo que coordinación escriba con el lápiz (arranca en 0);
  --   · recargo, también a mano.
  -- Sin servicio_id A PROPÓSITO (ver v_prev_tra). BARRIDO, como los ingresos:
  -- todo traslado REALIZADO con fecha <= hasta que no esté en un cuadre CERRADO,
  -- para que uno marcado tarde no se pierda. El trigger de cierre impide que
  -- el mismo traslado se cierre en dos cuadres. No suma a total_servicios.
  FOR v_tra IN
    SELECT t.id AS traslado_id, t.tipo, t.destino, t.ciudad,
           (t.realizado_en AT TIME ZONE 'America/Bogota')::date AS fecha,
           (t.realizado_en AT TIME ZONE 'America/Bogota')::time AS hora,
           m.nombre AS mascota_nombre, a.nombre AS veterinaria,
           tt.tarifa_moto, tt.tarifa_camioneta
    FROM public.servicio_traslados t
    JOIN public.servicios s ON s.id = t.servicio_id
    LEFT JOIN public.mascotas m ON m.id_mascota = s.mascota_id
    LEFT JOIN public.aliados  a ON a.id_aliado = s.aliado_origen_id
    LEFT JOIN LATERAL (
      SELECT x.tarifa_moto, x.tarifa_camioneta
        FROM public.tarifas_transporte x
       WHERE lower(btrim(x.ciudad)) = lower(btrim(t.ciudad))
       ORDER BY x.activo DESC NULLS LAST
       LIMIT 1
    ) tt ON true
    WHERE t.tecnico_id = p_tecnico_id
      AND t.estado = 'REALIZADO'
      AND t.realizado_en IS NOT NULL
      AND (t.realizado_en AT TIME ZONE 'America/Bogota')::date <= p_hasta
      AND NOT EXISTS (
        SELECT 1 FROM public.cuadre_items ci2
        JOIN public.cuadres_tecnico c2 ON c2.id = ci2.cuadre_id
        WHERE ci2.traslado_id = t.id AND c2.estado = 'CERRADO'
      )
    ORDER BY t.realizado_en
  LOOP
    v_transporte := COALESCE(CASE WHEN v_es_moto THEN v_tra.tarifa_moto ELSE v_tra.tarifa_camioneta END, 0);
    v_recargo := 0;
    v_pago    := 0;
    v_p := v_prev_tra -> (v_tra.traslado_id::text);
    IF (v_p->>'recargo_manual_editado_en') IS NOT NULL THEN
      v_recargo := COALESCE((v_p->>'recargo_aplicado')::numeric, 0);
    END IF;
    IF (v_p->>'pago_servicio_editado_en') IS NOT NULL THEN
      v_pago := COALESCE((v_p->>'pago_servicio')::numeric, 0);
    END IF;

    INSERT INTO public.cuadre_items (
      cuadre_id, servicio_id, recibo_id, entrega_id, es_entrega,
      traslado_id, es_traslado, fecha, hora,
      mascota_nombre, ciudad, plan_nombre, vehiculo, veterinaria, modalidad_comision, comision,
      valor_a_cobrar, valor_a_recoger, valor_posterior_recibo,
      total_cobrado, efectivo, digital, medios_pago,
      transporte_reconocido, transporte_sin_dato,
      es_dominical, es_festivo, es_nocturno, es_lejania, recargo_aplicado, pago_servicio, es_cancelado,
      observaciones, estado_conciliacion, conciliacion_via, conciliacion_resuelta,
      recargo_manual_original, recargo_manual_editado_en, recargo_manual_editado_por, recargo_manual_motivo,
      pago_servicio_original, pago_servicio_editado_en, pago_servicio_editado_por, pago_servicio_motivo
    ) VALUES (
      v_cuadre_id, NULL, NULL, NULL, false,
      v_tra.traslado_id, true, v_tra.fecha, v_tra.hora,
      COALESCE(v_tra.mascota_nombre, '—'), v_tra.ciudad,
      left(CASE v_tra.tipo
             WHEN 'DEVOLUCION' THEN 'Traslado · Devolución a la familia'
             WHEN 'REINGRESO'  THEN 'Traslado · Reingreso al cuarto frío'
             WHEN 'TRASLADO'   THEN 'Traslado · A otra sede o clínica'
             ELSE 'Traslado adicional' END || ' → ' || v_tra.destino, 160),
      v_vehiculo, v_tra.veterinaria, NULL, 0,
      0, 0, 0,
      0, 0, 0, '[]'::jsonb,
      v_transporte, false,
      false, false, false, false, v_recargo, v_pago, false,
      NULLIF(v_p->>'obs',''), v_p->>'estado', v_p->>'via',
      COALESCE((v_p->>'resuelta')::boolean, false),
      (v_p->>'recargo_manual_original')::numeric, (v_p->>'recargo_manual_editado_en')::timestamptz, (v_p->>'recargo_manual_editado_por')::uuid, NULLIF(v_p->>'recargo_manual_motivo',''),
      (v_p->>'pago_servicio_original')::numeric, (v_p->>'pago_servicio_editado_en')::timestamptz, (v_p->>'pago_servicio_editado_por')::uuid, NULLIF(v_p->>'pago_servicio_motivo','')
    );

    v_tot_transporte := v_tot_transporte + v_transporte;
    v_tot_recargos   := v_tot_recargos   + v_recargo;
    v_tot_pago       := v_tot_pago       + v_pago;
  END LOOP;

  v_tot_reconocido := v_tot_transporte + v_tot_recargos + v_tot_pago + v_tot_cancelados;
  v_neto        := v_tot_efectivo - v_tot_reconocido - COALESCE(p_ajustes_manuales, 0);
  v_entregar    := GREATEST(v_neto, 0);
  v_saldo_favor := GREATEST(-v_neto, 0);

  UPDATE public.cuadres_tecnico SET
    total_servicios       = v_n,
    total_cobrado         = v_tot_cobrado,
    efectivo_recibido     = v_tot_efectivo,
    digital_empresa       = v_tot_digital,
    total_transporte      = v_tot_transporte,
    total_recargos        = v_tot_recargos,
    total_pago_servicio   = v_tot_pago,
    total_cancelados      = v_tot_cancelados,
    total_reconocido      = v_tot_reconocido,
    dinero_a_entregar     = v_entregar,
    saldo_a_favor_tecnico = v_saldo_favor
  WHERE id = v_cuadre_id;

  RETURN jsonb_build_object(
    'cuadre_id', v_cuadre_id,
    'total_servicios', v_n,
    'total_cobrado', v_tot_cobrado,
    'efectivo_recibido', v_tot_efectivo,
    'digital_empresa', v_tot_digital,
    'total_pago_servicio', v_tot_pago,
    'total_cancelados', v_tot_cancelados,
    'total_ingresos_adicionales', v_tot_ingresos,
    'total_reconocido', v_tot_reconocido,
    'dinero_a_entregar', v_entregar,
    'saldo_a_favor_tecnico', v_saldo_favor
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';


-- ── 3. Cuadres con la función NUEVA: deben salir idénticos ──────────────────
CREATE TEMP TABLE _ens_despues (tecnico_id uuid, res jsonb, items jsonb);
DO $$
DECLARE t record; v jsonb; r record; n int;
BEGIN
  SELECT * INTO r FROM _ens_rango;
  FOR t IN SELECT tecnico_id FROM _ens_tec LOOP
    v := public.generar_cuadre_tecnico(t.tecnico_id, r.desde, r.hasta, NULL, 0, NULL);
    INSERT INTO _ens_despues
    SELECT t.tecnico_id, v - 'cuadre_id',
           COALESCE(jsonb_agg(jsonb_build_array(ci.servicio_id, ci.es_entrega, ci.es_cancelado,
             ci.total_cobrado, ci.efectivo, ci.digital, ci.transporte_reconocido,
             ci.recargo_aplicado, ci.pago_servicio, ci.valor_a_cobrar)
             ORDER BY ci.servicio_id, ci.es_entrega, ci.fecha, ci.total_cobrado), '[]'::jsonb)
    FROM public.cuadre_items ci WHERE ci.cuadre_id = (v->>'cuadre_id')::uuid;
  END LOOP;
  SELECT count(*) INTO n FROM _ens_antes a JOIN _ens_despues d USING (tecnico_id)
  WHERE a.res IS DISTINCT FROM d.res OR a.items IS DISTINCT FROM d.items;
  RAISE NOTICE 'Cuadres comparados: % · con diferencias: %', (SELECT count(*) FROM _ens_despues), n;
END $$;
SELECT a.tecnico_id, a.res AS antes, d.res AS despues
FROM _ens_antes a JOIN _ens_despues d USING (tecnico_id)
WHERE a.res IS DISTINCT FROM d.res OR a.items IS DISTINCT FROM d.items;

-- ── 4. Las RPC sobre un servicio real en cuarto frío ────────────────────────
DO $$
DECLARE
  v_svc  uuid; v_tec uuid; v_res jsonb; v_t1 uuid; v_t2 uuid; v_tot0 numeric; v_pag0 numeric;
  v_s record; v_cf text; v_cuadre jsonb; v_n int; v_hoy date := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
  SELECT s.id, s.valor_total, s.valor_pagado INTO v_svc, v_tot0, v_pag0
  FROM public.servicios s JOIN public.cuarto_frio cf ON cf.servicio_id = s.id
  WHERE s.estado = 'EN_CUARTO_FRIO' AND cf.estado = 'REFRIGERADO' AND cf.fecha_salida IS NULL
  ORDER BY s.valor_pagado DESC NULLS LAST LIMIT 1;
  SELECT tecnico_id INTO v_tec FROM _ens_tec LIMIT 1;
  IF v_svc IS NULL OR v_tec IS NULL THEN RAISE NOTICE 'Sin servicio en cuarto frío o sin técnico: se omiten las RPC'; RETURN; END IF;
  RAISE NOTICE 'Servicio de prueba: valor % · pagado %', v_tot0, v_pag0;

  -- a) Devolución de 40.000, sin pagar
  v_res := public.registrar_traslado_servicio(v_svc, 'DEVOLUCION', 'Casa de la familia (ENSAYO)', 'ensayo 246', 40000,
           'Cuarto frío', 'Bogotá', 'CAMIONETA', v_tec, NULL, false, NULL, v_tec);
  v_t1 := (v_res->>'traslado_id')::uuid;
  SELECT * INTO v_s FROM public.servicios WHERE id = v_svc;
  ASSERT v_s.valor_total = v_tot0 + 40000, 'el traslado no sumó al valor del servicio';
  ASSERT v_s.valor_traslados = 40000, 'valor_traslados no quedó en 40.000';
  ASSERT v_s.valor_pagado = v_pag0, 'un traslado sin pagar movió lo pagado';
  ASSERT (SELECT count(*) FROM public.novedades_servicio WHERE traslado_id = v_t1 AND motivo_valor = 'TRASLADO') = 1, 'falta la novedad del traslado';
  RAISE NOTICE 'a) registrar OK → valor %, estado_pago %', v_s.valor_total, v_s.estado_pago;

  -- b) Realizado: la mascota sale del cuarto frío
  v_res := public.marcar_traslado_realizado(v_t1, v_tec, now(), v_tec);
  v_cf := CASE WHEN EXISTS (SELECT 1 FROM public.cuarto_frio WHERE servicio_id = v_svc AND fecha_salida IS NULL)
               THEN 'ADENTRO' ELSE 'TRASLADADO' END;
  ASSERT (v_res->>'cuarto_frio_movido')::boolean, 'la devolución no movió el cuarto frío';
  ASSERT v_cf = 'TRASLADADO', 'la mascota sigue figurando dentro del cuarto frío';
  RAISE NOTICE 'b) realizado OK → cuarto frío %', v_cf;

  -- c) El traslado aparece en el cuadre del técnico, con la fila inmutable
  v_cuadre := public.generar_cuadre_tecnico(v_tec, v_hoy, v_hoy, NULL, 0, NULL);
  SELECT count(*) INTO v_n FROM public.cuadre_items
  WHERE cuadre_id = (v_cuadre->>'cuadre_id')::uuid AND es_traslado AND traslado_id = v_t1;
  ASSERT v_n = 1, 'el traslado no salió en el cuadre';
  BEGIN
    UPDATE public.cuadre_items SET total_cobrado = 1
    WHERE cuadre_id = (v_cuadre->>'cuadre_id')::uuid AND traslado_id = v_t1;
    RAISE EXCEPTION 'ENSAYO: la fila del traslado se dejó editar el cobro';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'ENSAYO:%' THEN RAISE; END IF;
    RAISE NOTICE 'c) cuadre OK (fila del traslado; cobro bloqueado: %)', left(SQLERRM, 40);
  END;
  UPDATE public.cuadre_items SET pago_servicio = 25000
  WHERE cuadre_id = (v_cuadre->>'cuadre_id')::uuid AND traslado_id = v_t1;   -- el pago sí se edita

  -- d) Reingreso: vuelve al cuarto frío
  v_res := public.registrar_traslado_servicio(v_svc, 'REINGRESO', 'Cuarto frío', 'ensayo 246 reingreso', 0,
           'Casa de la familia', 'Bogotá', NULL, v_tec, NULL, false, NULL, v_tec);
  v_t2 := (v_res->>'traslado_id')::uuid;
  v_res := public.marcar_traslado_realizado(v_t2, v_tec, now(), v_tec);
  v_cf := CASE WHEN EXISTS (SELECT 1 FROM public.cuarto_frio WHERE servicio_id = v_svc AND fecha_salida IS NULL
                             AND estado = 'REFRIGERADO') THEN 'REFRIGERADO' ELSE 'AFUERA' END;
  ASSERT v_cf = 'REFRIGERADO', 'el reingreso no devolvió la mascota al cuarto frío';
  RAISE NOTICE 'd) reingreso OK → cuarto frío %', v_cf;

  -- e) Cancelación con liquidación: retiene traslados + 30.000 + 20.000
  v_res := public.cancelar_servicio_con_liquidacion(v_svc, 'Devolución de la mascota a la familia', 'ensayo',
           30000, 20000, 'ensayo 246', v_tec);
  SELECT * INTO v_s FROM public.servicios WHERE id = v_svc;
  ASSERT v_s.estado = 'CANCELADO', 'no quedó cancelado';
  ASSERT v_s.valor_total = 90000, 'lo retenido no es 40.000 + 30.000 + 20.000';
  ASSERT v_s.cancel_valor_antes = v_tot0 + 40000, 'cancel_valor_antes mal';
  RAISE NOTICE 'e) cancelación OK → %', v_res;

  -- f) Devolución de la plata a favor (si la hay)
  IF v_s.valor_pagado > v_s.valor_total THEN
    v_res := public.registrar_devolucion_dinero(v_svc, v_s.valor_pagado - v_s.valor_total, 'TRANSFERENCIA', 'ensayo', v_tec);
    SELECT * INTO v_s FROM public.servicios WHERE id = v_svc;
    ASSERT v_s.valor_pagado = v_s.valor_total, 'la devolución no dejó la cuenta en cero';
    RAISE NOTICE 'f) devolución OK → %', v_res;
  ELSE
    RAISE NOTICE 'f) sin saldo a favor (pagado % ≤ retenido %): no hay devolución que probar', v_s.valor_pagado, v_s.valor_total;
  END IF;

  -- g) Con el servicio cancelado, un traslado nuevo se rechaza
  BEGIN
    PERFORM public.registrar_traslado_servicio(v_svc, 'OTRO', 'X', 'ensayo', 1000, NULL, NULL, NULL, NULL, NULL, false, NULL, v_tec);
    RAISE EXCEPTION 'ENSAYO: se dejó registrar un traslado en un cancelado';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'ENSAYO:%' THEN RAISE; END IF;
    RAISE NOTICE 'g) cancelado rechaza traslados OK';
  END;
  RAISE NOTICE '✅ ENSAYO COMPLETO';
END $$;

ROLLBACK;

-- ── 5. Verificación: no quedó nada ──────────────────────────────────────────
SELECT
  (SELECT count(*) FROM information_schema.tables  WHERE table_name = 'servicio_traslados') AS tabla_traslados_debe_ser_0,
  (SELECT count(*) FROM information_schema.columns WHERE table_name = 'servicios' AND column_name = 'valor_traslados') AS columna_debe_ser_0;
