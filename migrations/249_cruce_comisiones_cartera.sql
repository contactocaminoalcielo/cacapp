-- ============================================================================
-- 249 — Cruzar comisiones pendientes con la cartera de la veterinaria
-- ----------------------------------------------------------------------------
-- REPORTE ORBIT (dic-2026, Finanzas › Comisiones, urgencia alta/media):
-- «descontar el valor de un servicio pendiente de pago del saldo de las
-- comisiones que le debemos a una veterinaria. Hoy el módulo solo permite
-- marcar una comisión como pendiente o pagada … Se requiere una opción que
-- permita descontar parcial o totalmente el valor de los servicios pendientes
-- de cartera de las comisiones disponibles de la veterinaria».
--
-- QUÉ ES UN CRUCE: nadie transfiere plata. Camino le debe comisiones a la vet y
-- la vet le debe servicios a Camino: se compensan por el mismo valor.
--   · Del lado de las COMISIONES es un pago más (migr. 243): suma
--     `servicios.comision_pagada`, deja su línea en el libro
--     `comisiones_aliados` (via nueva CRUCE_CARTERA) y su reparto en
--     `pagos_comision_detalle`. Parcial igual que allá: de la más vieja a la
--     más nueva y la última queda con lo que falte.
--   · Del lado de la CARTERA es un abono: suma `servicios.valor_pagado`,
--     recalcula `estado_pago` y deja la novedad PAGO_RECIBIDO (concepto «Cruce
--     con comisiones»), como cualquier abono de Finanzas › Cartera.
--   · Lo cruzado en comisiones = lo abonado en cartera, peso a peso.
--
-- SE EXTIENDE LA 243, NO SE DUPLICA: el cruce es una fila de `pagos_comision`
-- con metodo = 'CRUCE_CARTERA' y SIN comprobante (no hay transferencia que
-- fotografiar). Así sale en el mismo historial de la vet y se anula con el
-- mismo botón. `pagos_comision_cartera` guarda a qué servicios se abonó.
--
-- ANULAR: `anular_pago_comision` (se reemplaza) ahora también devuelve el abono
-- de cartera: resta `valor_pagado`, recalcula `estado_pago` y deja una NOTA. La
-- novedad PAGO_RECIBIDO original NO se borra (la bitácora no se reescribe:
-- misma regla que `revertir_cobro_recibo`, migr. 114).
--
-- SEGURIDAD: solo coordinación (`es_coordinacion()`), todo por RPC SECURITY
-- DEFINER. La tabla nueva solo se lee, y solo coordinación.
--
-- Aditiva e idempotente. No toca datos existentes.
-- ⚠️ ORDEN: esta migración ANTES del frontend.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. `pagos_comision` acepta el cruce (sin comprobante) ──────────────────
DO $$
DECLARE c record;
BEGIN
  -- El CHECK del método nació sin nombre propio: se busca por su definición.
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.pagos_comision'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%TRANSFERENCIA%'
  LOOP
    EXECUTE format('ALTER TABLE public.pagos_comision DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.pagos_comision
  ADD CONSTRAINT pagos_comision_metodo_check
  CHECK (metodo IN ('TRANSFERENCIA', 'NEQUI', 'DAVIPLATA', 'CRUCE_CARTERA'));

ALTER TABLE public.pagos_comision ALTER COLUMN comprobante_path DROP NOT NULL;

ALTER TABLE public.pagos_comision DROP CONSTRAINT IF EXISTS pagos_comision_comprobante_chk;
ALTER TABLE public.pagos_comision
  ADD CONSTRAINT pagos_comision_comprobante_chk
  CHECK (metodo = 'CRUCE_CARTERA' OR comprobante_path IS NOT NULL);

COMMENT ON COLUMN public.pagos_comision.metodo IS
  'TRANSFERENCIA / NEQUI / DAVIPLATA: pago con comprobante (migr. 243). CRUCE_CARTERA: compensado contra servicios que la vet debía, sin plata de por medio (migr. 249).';

-- ─── 2. A qué servicios de la cartera se abonó el cruce ─────────────────────
CREATE TABLE IF NOT EXISTS public.pagos_comision_cartera (
  id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  pago_id       uuid          NOT NULL REFERENCES public.pagos_comision(id),
  servicio_id   uuid          NOT NULL REFERENCES public.servicios(id),
  monto         numeric(12,2) NOT NULL CHECK (monto > 0),
  -- Foto del saldo al cruzar: el historial dice contra qué se abonó aunque el
  -- valor del servicio cambie después.
  saldo_antes   numeric(12,2),
  UNIQUE (pago_id, servicio_id)
);
CREATE INDEX IF NOT EXISTS idx_pagos_comision_cartera_servicio
  ON public.pagos_comision_cartera (servicio_id);
COMMENT ON TABLE public.pagos_comision_cartera IS
  'Servicios de la cartera de la vet que se abonaron con un cruce de comisiones (migr. 249). Se conserva aunque el cruce se anule.';

GRANT SELECT ON TABLE public.pagos_comision_cartera TO authenticated, orbit_backend;
GRANT ALL    ON TABLE public.pagos_comision_cartera TO postgres, service_role;
REVOKE ALL   ON TABLE public.pagos_comision_cartera FROM anon;
ALTER TABLE public.pagos_comision_cartera ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leer_coordinacion ON public.pagos_comision_cartera;
CREATE POLICY leer_coordinacion ON public.pagos_comision_cartera
  FOR SELECT TO authenticated USING (public.es_coordinacion());

-- ─── 3. El libro de comisiones conoce la vía nueva ──────────────────────────
ALTER TABLE public.comisiones_aliados DROP CONSTRAINT IF EXISTS comisiones_aliados_via_check;
ALTER TABLE public.comisiones_aliados
  ADD CONSTRAINT comisiones_aliados_via_check
  CHECK (via IS NULL OR via IN ('CRUCE_RECIBO', 'EFECTIVO', 'LIQUIDACION', 'CRUCE_REGISTRO', 'PAGO_REGISTRADO', 'CRUCE_CARTERA'));

-- ─── 4. Registrar un cruce ──────────────────────────────────────────────────
-- p_lineas_comision = [{ "servicio_id": uuid, "monto": número }, …]  comisiones que se dan por pagadas
-- p_lineas_cartera  = [{ "servicio_id": uuid, "monto": número }, …]  servicios que se abonan
CREATE OR REPLACE FUNCTION public.registrar_cruce_comision_cartera(
  p_aliado_id        uuid,
  p_lineas_comision  jsonb,
  p_lineas_cartera   jsonb,
  p_fecha            date DEFAULT NULL,
  p_notas            text DEFAULT NULL,
  p_idempotency_key  uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor      uuid;
  v_hoy        date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_fecha      date := COALESCE(p_fecha, (now() AT TIME ZONE 'America/Bogota')::date);
  v_existente  uuid;
  v_aliado_nom text;
  v_aliado_mod text;
  v_suma_com   numeric := 0;
  v_suma_car   numeric := 0;
  v_pago_id    uuid;
  v_lin        record;
  v_svc        record;
  v_pendiente  numeric;
  v_saldo      numeric;
  v_pagado     numeric;
  v_ncom       int := 0;
  v_ncar       int := 0;
  v_fmt        text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede cruzar comisiones con cartera' USING ERRCODE = '42501';
    END IF;
  END IF;
  v_actor := public.mi_personal_id();
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'No se sabe quién registra el cruce (sesión sin persona)';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_existente FROM public.pagos_comision WHERE idempotency_key = p_idempotency_key;
    IF v_existente IS NOT NULL THEN
      RETURN jsonb_build_object('id', v_existente, 'repetido', true);
    END IF;
  END IF;

  IF v_fecha > v_hoy THEN
    RAISE EXCEPTION 'La fecha del cruce (%) no puede ser futura', v_fecha;
  END IF;

  SELECT nombre, modalidad_comision INTO v_aliado_nom, v_aliado_mod
    FROM public.aliados WHERE id_aliado = p_aliado_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La veterinaria no existe';
  END IF;

  IF p_lineas_comision IS NULL OR jsonb_typeof(p_lineas_comision) <> 'array' OR jsonb_array_length(p_lineas_comision) = 0 THEN
    RAISE EXCEPTION 'Elige al menos una comisión para cruzar';
  END IF;
  IF p_lineas_cartera IS NULL OR jsonb_typeof(p_lineas_cartera) <> 'array' OR jsonb_array_length(p_lineas_cartera) = 0 THEN
    RAISE EXCEPTION 'Elige al menos un servicio pendiente de la veterinaria para abonar';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lineas_comision || p_lineas_cartera) e
              WHERE COALESCE(btrim(e->>'servicio_id'), '') = ''
                 OR round(COALESCE(NULLIF(e->>'monto', '')::numeric, 0)) <= 0) THEN
    RAISE EXCEPTION 'Cada línea del cruce necesita servicio y un monto mayor que cero';
  END IF;
  IF (SELECT count(DISTINCT e->>'servicio_id') FROM jsonb_array_elements(p_lineas_comision) e)
     <> jsonb_array_length(p_lineas_comision) THEN
    RAISE EXCEPTION 'Una comisión viene repetida en el cruce';
  END IF;
  IF (SELECT count(DISTINCT e->>'servicio_id') FROM jsonb_array_elements(p_lineas_cartera) e)
     <> jsonb_array_length(p_lineas_cartera) THEN
    RAISE EXCEPTION 'Un servicio de cartera viene repetido en el cruce';
  END IF;

  -- 🔒 Todos los servicios de los dos lados, en orden fijo por id: dos cruces o
  -- un cruce y un pago simultáneos no se enredan en un deadlock.
  PERFORM 1 FROM public.servicios
   WHERE id IN (SELECT (e->>'servicio_id')::uuid FROM jsonb_array_elements(p_lineas_comision || p_lineas_cartera) e)
   ORDER BY id
     FOR UPDATE;

  -- ── Validar las comisiones (mismas reglas que registrar_pago_comision) ──
  FOR v_lin IN
    SELECT (e->>'servicio_id')::uuid AS servicio_id, round((e->>'monto')::numeric) AS monto
      FROM jsonb_array_elements(p_lineas_comision) e ORDER BY 1
  LOOP
    SELECT s.aliado_origen_id, s.estado::text AS estado, s.comision_descontada,
           COALESCE(s.comision_aliado, 0) AS comision, COALESCE(s.comision_pagada, 0) AS pagada
      INTO v_svc FROM public.servicios s WHERE s.id = v_lin.servicio_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Servicio % no existe', v_lin.servicio_id;
    END IF;
    IF v_svc.aliado_origen_id IS DISTINCT FROM p_aliado_id THEN
      RAISE EXCEPTION 'Una comisión del cruce no es de %', v_aliado_nom;
    END IF;
    IF v_svc.estado = 'CANCELADO' THEN
      RAISE EXCEPTION 'Una comisión del cruce es de un servicio CANCELADO';
    END IF;
    IF v_svc.comision_descontada THEN
      RAISE EXCEPTION 'Una comisión del cruce ya fue DESCONTADA del cobro: no se le debe a la veterinaria';
    END IF;
    v_pendiente := GREATEST(0, round(v_svc.comision) - round(v_svc.pagada));
    IF v_lin.monto > v_pendiente THEN
      RAISE EXCEPTION 'Una comisión recibe % pero solo tiene % pendientes (¿ya se pagó en otra pestaña?)',
        v_lin.monto, v_pendiente;
    END IF;
    v_suma_com := v_suma_com + v_lin.monto;
  END LOOP;

  -- ── Validar la cartera ──
  FOR v_lin IN
    SELECT (e->>'servicio_id')::uuid AS servicio_id, round((e->>'monto')::numeric) AS monto
      FROM jsonb_array_elements(p_lineas_cartera) e ORDER BY 1
  LOOP
    SELECT s.aliado_origen_id, s.estado::text AS estado,
           COALESCE(s.valor_total, 0) AS total, COALESCE(s.valor_pagado, 0) AS pagado
      INTO v_svc FROM public.servicios s WHERE s.id = v_lin.servicio_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Servicio % no existe', v_lin.servicio_id;
    END IF;
    IF v_svc.aliado_origen_id IS DISTINCT FROM p_aliado_id THEN
      RAISE EXCEPTION 'Un servicio de cartera del cruce no es de %', v_aliado_nom;
    END IF;
    v_saldo := GREATEST(0, round(v_svc.total) - round(v_svc.pagado));
    IF v_lin.monto > v_saldo THEN
      RAISE EXCEPTION 'Un servicio recibe un abono de % pero solo debe % (¿ya lo pagaron en otra pestaña?)',
        v_lin.monto, v_saldo;
    END IF;
    v_suma_car := v_suma_car + v_lin.monto;
  END LOOP;

  IF v_suma_com <> v_suma_car THEN
    RAISE EXCEPTION 'Lo cruzado en comisiones (%) no coincide con lo abonado a la cartera (%)', v_suma_com, v_suma_car;
  END IF;

  -- ── Escribir ──
  INSERT INTO public.pagos_comision (
    idempotency_key, aliado_id, fecha_pago, valor_pagado, metodo,
    comprobante_path, pagado_por, registrado_por, notas
  ) VALUES (
    p_idempotency_key, p_aliado_id, v_fecha, v_suma_com, 'CRUCE_CARTERA',
    NULL, v_actor, v_actor, NULLIF(btrim(p_notas), '')
  )
  RETURNING id INTO v_pago_id;

  -- Lado comisiones: quedan pagadas (o parciales) por el cruce.
  FOR v_lin IN
    SELECT (e->>'servicio_id')::uuid AS servicio_id, round((e->>'monto')::numeric) AS monto
      FROM jsonb_array_elements(p_lineas_comision) e ORDER BY 1
  LOOP
    v_fmt := '$' || replace(to_char(v_lin.monto, 'FM999,999,999,990'), ',', '.');
    INSERT INTO public.pagos_comision_detalle (pago_id, servicio_id, monto, comision_al_pagar, pendiente_al_pagar)
    SELECT v_pago_id, s.id, v_lin.monto, COALESCE(s.comision_aliado, 0),
           GREATEST(0, COALESCE(s.comision_aliado, 0) - COALESCE(s.comision_pagada, 0))
      FROM public.servicios s WHERE s.id = v_lin.servicio_id;

    UPDATE public.servicios
       SET comision_pagada = COALESCE(comision_pagada, 0) + v_lin.monto
     WHERE id = v_lin.servicio_id;

    INSERT INTO public.comisiones_aliados (
      aliado_id, servicio_id, valor_comision, modalidad_pago, estado,
      fecha_generacion, fecha_liquidacion, notas, pagado_por, via, pago_comision_id
    ) VALUES (
      p_aliado_id, v_lin.servicio_id, v_lin.monto,
      CASE WHEN v_aliado_mod IN ('DESCUENTO_INMEDIATO','CREDITO_ACUMULADO','FACTURACION_MENSUAL')
           THEN v_aliado_mod END,
      'PAGADA', v_fecha, v_fecha,
      'Cruzada con servicios que la veterinaria tenía pendientes de pago (Finanzas › Comisiones).',
      v_actor, 'CRUCE_CARTERA', v_pago_id
    );

    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por)
    VALUES (v_lin.servicio_id, 'NOTA',
      'Comisión cruzada con cartera: ' || v_fmt || ' se descontaron de lo que ' || v_aliado_nom
      || ' debía por servicios pendientes, el ' || to_char(v_fecha, 'DD/MM/YYYY')
      || ' (sin transferencia; detalle en Finanzas › Comisiones).',
      v_lin.monto, v_actor);
    v_ncom := v_ncom + 1;
  END LOOP;

  -- Lado cartera: un abono más, pagado con comisiones.
  FOR v_lin IN
    SELECT (e->>'servicio_id')::uuid AS servicio_id, round((e->>'monto')::numeric) AS monto
      FROM jsonb_array_elements(p_lineas_cartera) e ORDER BY 1
  LOOP
    v_fmt := '$' || replace(to_char(v_lin.monto, 'FM999,999,999,990'), ',', '.');
    SELECT COALESCE(valor_total, 0) AS total, COALESCE(valor_pagado, 0) AS pagado
      INTO v_svc FROM public.servicios WHERE id = v_lin.servicio_id;
    v_pagado := v_svc.pagado + v_lin.monto;

    INSERT INTO public.pagos_comision_cartera (pago_id, servicio_id, monto, saldo_antes)
    VALUES (v_pago_id, v_lin.servicio_id, v_lin.monto, GREATEST(0, v_svc.total - v_svc.pagado));

    UPDATE public.servicios SET
      valor_pagado = v_pagado,
      estado_pago  = CASE WHEN v_pagado >= COALESCE(valor_total, 0) THEN 'COMPLETO' ELSE 'PARCIAL' END
    WHERE id = v_lin.servicio_id;

    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por, concepto_pago)
    VALUES (v_lin.servicio_id, 'PAGO_RECIBIDO',
      'Abono por cruce con comisiones: ' || v_fmt || ' — CRUCE DE COMISIONES (sin transferencia: se descontó de las comisiones que se le debían a '
      || v_aliado_nom || ') · '
      || CASE WHEN v_pagado >= v_svc.total THEN 'Saldo en cero'
              ELSE 'Queda saldo $' || replace(to_char(v_svc.total - v_pagado, 'FM999,999,999,990'), ',', '.') END,
      v_lin.monto, v_actor, 'Cruce con comisiones');
    v_ncar := v_ncar + 1;
  END LOOP;

  RETURN jsonb_build_object('id', v_pago_id, 'repetido', false, 'total', v_suma_com,
                            'comisiones', v_ncom, 'servicios_cartera', v_ncar);
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_cruce_comision_cartera(uuid, jsonb, jsonb, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_cruce_comision_cartera(uuid, jsonb, jsonb, date, text, uuid)
  TO authenticated, service_role;

-- ─── 5. Anular: igual que la 243, y además devuelve el abono de cartera ─────
CREATE OR REPLACE FUNCTION public.anular_pago_comision(p_pago_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor  uuid;
  v_pago   record;
  v_det    record;
  v_pagada numeric;
  v_svc    record;
  v_nuevo  numeric;
  v_n      int := 0;
  v_ncar   int := 0;
  v_motivo text := btrim(COALESCE(p_motivo, ''));
  v_cruce  boolean;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede anular pagos de comisión' USING ERRCODE = '42501';
    END IF;
  END IF;
  v_actor := public.mi_personal_id();

  IF length(v_motivo) < 5 THEN
    RAISE EXCEPTION 'Escribe el motivo de la anulación (mínimo 5 caracteres)';
  END IF;

  SELECT * INTO v_pago FROM public.pagos_comision WHERE id = p_pago_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El pago no existe';
  END IF;
  IF v_pago.anulado_en IS NOT NULL THEN
    RAISE EXCEPTION 'Este pago ya estaba anulado';
  END IF;
  v_cruce := v_pago.metodo = 'CRUCE_CARTERA';

  -- 🔒 Mismo orden fijo que al registrar (los dos lados).
  PERFORM 1 FROM public.servicios
   WHERE id IN (SELECT servicio_id FROM public.pagos_comision_detalle WHERE pago_id = p_pago_id
                UNION SELECT servicio_id FROM public.pagos_comision_cartera WHERE pago_id = p_pago_id)
   ORDER BY id
     FOR UPDATE;

  FOR v_det IN
    SELECT d.servicio_id, d.monto FROM public.pagos_comision_detalle d
     WHERE d.pago_id = p_pago_id ORDER BY d.servicio_id
  LOOP
    SELECT COALESCE(comision_pagada, 0) INTO v_pagada
      FROM public.servicios WHERE id = v_det.servicio_id;
    -- Nada de recortar en silencio: si restar lo que ESTE pago sumó deja la
    -- comisión pagada en negativo, alguien la movió por otro lado. Se aborta.
    IF v_pagada - v_det.monto < 0 THEN
      RAISE EXCEPTION 'No se puede anular: el servicio % tiene % pagados y este pago le sumó %. Revisa la comisión antes de anular',
        v_det.servicio_id, v_pagada, v_det.monto;
    END IF;
    UPDATE public.servicios
       SET comision_pagada = v_pagada - v_det.monto
     WHERE id = v_det.servicio_id;

    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por)
    VALUES (v_det.servicio_id, 'NOTA',
      'Se ANULÓ ' || CASE WHEN v_cruce THEN 'el cruce de comisión con cartera' ELSE 'el pago de comisión' END
      || ' de $' || replace(to_char(v_det.monto, 'FM999,999,999,990'), ',', '.') || ' del '
      || to_char(v_pago.fecha_pago, 'DD/MM/YYYY') || ': la comisión vuelve a pendiente. Motivo: ' || v_motivo,
      v_det.monto, v_actor);
    v_n := v_n + 1;
  END LOOP;

  -- Cruce: el abono de cartera se devuelve (el servicio vuelve a deber).
  FOR v_det IN
    SELECT c.servicio_id, c.monto FROM public.pagos_comision_cartera c
     WHERE c.pago_id = p_pago_id ORDER BY c.servicio_id
  LOOP
    SELECT COALESCE(valor_total, 0) AS total, COALESCE(valor_pagado, 0) AS pagado
      INTO v_svc FROM public.servicios WHERE id = v_det.servicio_id;
    v_nuevo := v_svc.pagado - v_det.monto;
    IF v_nuevo < 0 THEN
      RAISE EXCEPTION 'No se puede anular: el servicio % tiene % pagados y este cruce le abonó %. Revisa sus pagos antes de anular',
        v_det.servicio_id, v_svc.pagado, v_det.monto;
    END IF;
    UPDATE public.servicios SET
      valor_pagado = v_nuevo,
      estado_pago  = CASE WHEN v_nuevo >= COALESCE(valor_total, 0) AND COALESCE(valor_total, 0) > 0 THEN 'COMPLETO'
                          WHEN v_nuevo > 0 THEN 'PARCIAL'
                          ELSE 'PENDIENTE' END
    WHERE id = v_det.servicio_id;

    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por)
    VALUES (v_det.servicio_id, 'NOTA',
      'Se ANULÓ el abono por cruce con comisiones de $' || replace(to_char(v_det.monto, 'FM999,999,999,990'), ',', '.')
      || ' del ' || to_char(v_pago.fecha_pago, 'DD/MM/YYYY') || ': el servicio vuelve a deber $'
      || replace(to_char(GREATEST(0, v_svc.total - v_nuevo), 'FM999,999,999,990'), ',', '.')
      || '. Motivo: ' || v_motivo,
      v_actor);
    v_ncar := v_ncar + 1;
  END LOOP;

  DELETE FROM public.comisiones_aliados WHERE pago_comision_id = p_pago_id;

  UPDATE public.pagos_comision
     SET anulado_en = now(), anulado_por = v_actor, anulado_motivo = v_motivo
   WHERE id = p_pago_id;

  RETURN jsonb_build_object('id', p_pago_id, 'anulado', true, 'servicios', v_n, 'servicios_cartera', v_ncar);
END;
$function$;

REVOKE ALL ON FUNCTION public.anular_pago_comision(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anular_pago_comision(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── Verificación ────────────────────────────────────────────────────────────
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint
--  WHERE conname IN ('pagos_comision_metodo_check', 'pagos_comision_comprobante_chk', 'comisiones_aliados_via_check');
-- SELECT relrowsecurity FROM pg_class WHERE relname = 'pagos_comision_cartera';                       -- t
-- SELECT has_function_privilege('anon', 'public.registrar_cruce_comision_cartera(uuid,jsonb,jsonb,date,text,uuid)', 'EXECUTE');  -- f
--
-- ── Reversa ─────────────────────────────────────────────────────────────────
--   Solo si NO hay cruces registrados (SELECT count(*) FROM pagos_comision WHERE metodo = 'CRUCE_CARTERA'):
--   volver a correr anular_pago_comision de la 243; DROP FUNCTION registrar_cruce_comision_cartera(uuid,jsonb,jsonb,date,text,uuid);
--   DROP TABLE pagos_comision_cartera; restaurar los CHECK de metodo / via y el NOT NULL de comprobante_path.
