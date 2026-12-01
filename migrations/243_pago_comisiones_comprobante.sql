-- ============================================================================
-- 243 — Pago de comisiones a veterinarias con comprobante (transferencia/Nequi)
-- ----------------------------------------------------------------------------
-- REPORTE ORBIT (1-dic-2026, Finanzas › Comisiones, urgencia alta): «registrar
-- el pago de comisiones hecho por transferencia bancaria o Nequi, adjuntando el
-- comprobante, con fecha, valor, método y el técnico responsable del pago. Al
-- confirmar, la comisión pasa a PAGADA y luego se puede consultar el
-- comprobante y el historial del pago».
--
-- LO QUE HABÍA (y se extiende, no se duplica):
--   · `servicios.comision_pagada` (migr. 166): cuánto de la comisión ya se le
--     pagó a la vet. Pendiente = comision_aliado − comision_pagada cuando
--     comision_descontada = false. Por eso el pago nuevo escribe AHÍ y en
--     ningún otro lado. ⚠️ NO todos los lectores lo restaban: el CRM y el
--     recibo del técnico sí; el cruce al REGISTRAR un servicio (Registro.jsx)
--     y el KPI «Comisiones aliados» de Finanzas NO, y una comisión ya pagada
--     por transferencia se podía volver a cruzar (la vet cobraba dos veces).
--     Se corrigieron en el mismo cambio del frontend: desplegarlo JUNTO.
--   · `comisiones_aliados` (migr. 166/201): el libro de comisiones pagadas, una
--     fila por servicio (CRUCE_RECIBO, CRUCE_REGISTRO, LIQUIDACION). Reportes ›
--     Comisiones SUMA ese libro, así que una fila ahí = comisión pagada.
--   · El botón «Liquidar pendientes» de Finanzas marcaba TODO lo pendiente como
--     pagado sin comprobante, sin fecha real, sin método y sin saber quién pagó:
--     es justo el hueco del reporte. El camino normal pasa a ser este flujo;
--     el viejo queda como acción secundaria «Marcar pagadas sin comprobante»
--     hasta que David decida si se quita.
--
-- LO NUEVO:
--   · `pagos_comision`: el PAGO (una transferencia = una fila): vet, fecha,
--     valor, método, comprobante (bucket + ruta), quién lo pagó (personal),
--     quién lo registró y cuándo. Anulable con motivo (queda el rastro).
--   · `pagos_comision_detalle`: a qué comisiones (servicios) se repartió ese
--     pago y cuánto a cada una. Sobrevive a la anulación: el historial completo.
--   · `comisiones_aliados.pago_comision_id` + via `PAGO_REGISTRADO`: el libro
--     sigue siendo la fuente de «comisión pagada»; cada línea apunta a su pago.
--   · RPC `registrar_pago_comision` y `anular_pago_comision`: todo en UNA
--     transacción (o no queda nada a medias, como pasaba con «Liquidar»).
--
-- REGLA DEL VALOR (decisión documentada en NOCHE_3.md):
--   El valor pagado debe ser EXACTAMENTE la suma de lo repartido entre las
--   comisiones elegidas. Cada comisión recibe como máximo lo que tiene
--   pendiente (no hay «saldo a favor» de comisión en el modelo). Si el pago es
--   menor que lo pendiente, la pantalla reparte de la comisión más vieja a la
--   más nueva y la última queda PARCIAL (sigue pendiente lo que falta). Un pago
--   mayor que lo pendiente se rechaza.
--
-- MÉTODOS: TRANSFERENCIA, NEQUI, DAVIPLATA. A propósito NO hay EFECTIVO: si un
-- técnico paga una comisión con plata que recogió, eso cruza con su cuadre, y
-- para eso ya existe el cruce dentro del recibo (CRUCE_COMISION, migr. 166).
-- El comprobante es OBLIGATORIO (es el motivo del reporte).
--
-- SEGURIDAD: solo coordinación (ADMIN/COORDINADOR, `es_coordinacion()`) desde
-- el navegador. Las tablas nuevas solo se leen por coordinación y NO se
-- escriben directo: solo por las RPC (SECURITY DEFINER con el chequeo dentro,
-- patrón de la migr. 191; el actor es la sesión, no lo que mande la petición).
--
-- Aditiva, idempotente. No toca datos existentes.
-- Aplicar en VPS (Contabo) — el archivo se PIPEA desde local:
--   cat migrations/243_pago_comisiones_comprobante.sql | \
--     ssh -i ~/.ssh/orbit_deploy -o BatchMode=yes root@13.140.139.61 \
--     "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -"
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. El pago ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pagos_comision (
  id                 uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at         timestamptz   NOT NULL DEFAULT now(),
  -- Doble clic / dos pestañas: la misma llave devuelve el pago ya creado.
  idempotency_key    uuid          UNIQUE,
  aliado_id          uuid          NOT NULL REFERENCES public.aliados(id_aliado),
  fecha_pago         date          NOT NULL,
  valor_pagado       numeric(12,2) NOT NULL CHECK (valor_pagado > 0),
  metodo             text          NOT NULL
                     CHECK (metodo IN ('TRANSFERENCIA', 'NEQUI', 'DAVIPLATA')),
  referencia         text,
  comprobante_bucket text          NOT NULL DEFAULT 'evidencias',
  comprobante_path   text          NOT NULL CHECK (btrim(comprobante_path) <> ''),
  comprobante_mime   text,
  -- Quién HIZO el pago (el «técnico responsable» del reporte; puede ser
  -- cualquier persona del personal). Distinto de quién lo registró en Orbit.
  pagado_por         uuid          NOT NULL REFERENCES public.personal(id),
  registrado_por     uuid          REFERENCES public.personal(id),
  notas              text,
  anulado_en         timestamptz,
  anulado_por        uuid          REFERENCES public.personal(id),
  anulado_motivo     text,
  CONSTRAINT pagos_comision_anulacion_chk
    CHECK ((anulado_en IS NULL) = (anulado_motivo IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_pagos_comision_aliado
  ON public.pagos_comision (aliado_id, fecha_pago DESC, created_at DESC);

COMMENT ON TABLE public.pagos_comision IS
  'Pagos de comisiones a veterinarias por transferencia/Nequi/Daviplata, con comprobante (migr. 243). '
  'Se crean y anulan SOLO por registrar_pago_comision / anular_pago_comision.';
COMMENT ON COLUMN public.pagos_comision.pagado_por IS
  'Persona (personal) que hizo la transferencia: el responsable del pago.';
COMMENT ON COLUMN public.pagos_comision.registrado_por IS
  'Quién lo registró en Orbit (la sesión de coordinación).';
COMMENT ON COLUMN public.pagos_comision.anulado_en IS
  'Anulado por error: la comisión volvió a pendiente. El pago y su detalle se conservan como rastro.';

-- ─── 2. A qué comisiones se repartió ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pagos_comision_detalle (
  id           uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  pago_id      uuid          NOT NULL REFERENCES public.pagos_comision(id),
  servicio_id  uuid          NOT NULL REFERENCES public.servicios(id),
  monto        numeric(12,2) NOT NULL CHECK (monto > 0),
  -- Foto de la comisión al pagar: si después el precio (y la comisión) cambia,
  -- el historial sigue diciendo contra qué se pagó.
  comision_al_pagar  numeric(12,2),
  pendiente_al_pagar numeric(12,2),
  UNIQUE (pago_id, servicio_id)
);

CREATE INDEX IF NOT EXISTS idx_pagos_comision_detalle_servicio
  ON public.pagos_comision_detalle (servicio_id);

COMMENT ON TABLE public.pagos_comision_detalle IS
  'Reparto de un pago de comisión entre los servicios de la vet (migr. 243). Se conserva aunque el pago se anule.';

-- ─── 3. El libro de comisiones apunta a su pago ─────────────────────────────
ALTER TABLE public.comisiones_aliados
  ADD COLUMN IF NOT EXISTS pago_comision_id uuid REFERENCES public.pagos_comision(id);

CREATE INDEX IF NOT EXISTS idx_comisiones_aliados_pago
  ON public.comisiones_aliados (pago_comision_id);

COMMENT ON COLUMN public.comisiones_aliados.pago_comision_id IS
  'Pago con comprobante que saldó esta comisión (via = PAGO_REGISTRADO, migr. 243).';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'comisiones_aliados_via_check') THEN
    ALTER TABLE public.comisiones_aliados DROP CONSTRAINT comisiones_aliados_via_check;
  END IF;
  ALTER TABLE public.comisiones_aliados
    ADD CONSTRAINT comisiones_aliados_via_check
    CHECK (via IS NULL OR via IN ('CRUCE_RECIBO', 'EFECTIVO', 'LIQUIDACION', 'CRUCE_REGISTRO', 'PAGO_REGISTRADO'));
END $$;

-- ─── 4. Permisos y RLS ──────────────────────────────────────────────────────
-- Solo lectura desde el navegador, y solo coordinación (las rutas del
-- comprobante no son para todo el personal). Se escribe por las RPC.
GRANT SELECT ON TABLE public.pagos_comision, public.pagos_comision_detalle TO authenticated;
GRANT SELECT ON TABLE public.pagos_comision, public.pagos_comision_detalle TO orbit_backend;
GRANT ALL    ON TABLE public.pagos_comision, public.pagos_comision_detalle TO postgres, service_role;
REVOKE ALL   ON TABLE public.pagos_comision, public.pagos_comision_detalle FROM anon;

ALTER TABLE public.pagos_comision         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pagos_comision_detalle ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leer_coordinacion ON public.pagos_comision;
CREATE POLICY leer_coordinacion ON public.pagos_comision
  FOR SELECT TO authenticated USING (public.es_coordinacion());

DROP POLICY IF EXISTS leer_coordinacion ON public.pagos_comision_detalle;
CREATE POLICY leer_coordinacion ON public.pagos_comision_detalle
  FOR SELECT TO authenticated USING (public.es_coordinacion());

-- ─── 5. Registrar un pago ───────────────────────────────────────────────────
-- p_lineas = [{ "servicio_id": uuid, "monto": número }, …]
CREATE OR REPLACE FUNCTION public.registrar_pago_comision(
  p_aliado_id        uuid,
  p_fecha_pago       date,
  p_valor_pagado     numeric,
  p_metodo           text,
  p_pagado_por       uuid,
  p_comprobante_path text,
  p_lineas           jsonb,
  p_comprobante_mime text DEFAULT NULL,
  p_referencia       text DEFAULT NULL,
  p_notas            text DEFAULT NULL,
  p_idempotency_key  uuid DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor       uuid;
  v_hoy         date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_existente   uuid;
  v_aliado_nom  text;
  v_aliado_mod  text;
  v_pagador     text;
  v_valor       numeric := round(COALESCE(p_valor_pagado, 0));
  v_suma        numeric := 0;
  v_pago_id     uuid;
  v_lin         record;
  v_svc         record;
  v_pendiente   numeric;
  v_n           int := 0;
  v_metodo_txt  text;
BEGIN
  -- 🔒 Desde el navegador: solo coordinación, y el actor es la sesión.
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede registrar pagos de comisión' USING ERRCODE = '42501';
    END IF;
  END IF;
  v_actor := public.mi_personal_id();

  -- Doble clic: la misma llave devuelve el pago que ya se creó.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_existente FROM public.pagos_comision WHERE idempotency_key = p_idempotency_key;
    IF v_existente IS NOT NULL THEN
      RETURN jsonb_build_object('id', v_existente, 'repetido', true);
    END IF;
  END IF;

  -- ── Validaciones del encabezado ──
  IF p_metodo IS NULL OR p_metodo NOT IN ('TRANSFERENCIA', 'NEQUI', 'DAVIPLATA') THEN
    RAISE EXCEPTION 'Método de pago no válido: %', COALESCE(p_metodo, '(vacío)');
  END IF;
  IF p_fecha_pago IS NULL THEN
    RAISE EXCEPTION 'Falta la fecha del pago';
  END IF;
  IF p_fecha_pago > v_hoy THEN
    RAISE EXCEPTION 'La fecha del pago (%) no puede ser futura', p_fecha_pago;
  END IF;
  IF v_valor <= 0 THEN
    RAISE EXCEPTION 'El valor pagado debe ser mayor que cero';
  END IF;
  IF COALESCE(btrim(p_comprobante_path), '') = '' THEN
    RAISE EXCEPTION 'Falta el comprobante del pago';
  END IF;
  -- El comprobante tiene que ser de ESTA vet (lo sube subirComprobanteComision
  -- a pagos/comisiones/<aliado>/…): así no se puede «reciclar» el pantallazo
  -- de otro pago ni apuntar a cualquier archivo del bucket. No se consulta
  -- storage.objects (es del esquema de storage); basta con la ruta.
  IF left(btrim(p_comprobante_path), length('pagos/comisiones/' || p_aliado_id::text || '/'))
     <> 'pagos/comisiones/' || p_aliado_id::text || '/' THEN
    RAISE EXCEPTION 'El comprobante no corresponde a esta veterinaria (ruta inesperada)';
  END IF;

  SELECT nombre, modalidad_comision INTO v_aliado_nom, v_aliado_mod
    FROM public.aliados WHERE id_aliado = p_aliado_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La veterinaria no existe';
  END IF;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_pagador
    FROM public.personal WHERE id = p_pagado_por;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Falta quién hizo el pago (responsable)';
  END IF;

  IF p_lineas IS NULL OR jsonb_typeof(p_lineas) <> 'array' OR jsonb_array_length(p_lineas) = 0 THEN
    RAISE EXCEPTION 'Elige al menos una comisión a pagar';
  END IF;
  -- Primero las líneas sin servicio: si no, el conteo de abajo (DISTINCT ignora
  -- los NULL) las reportaba como «repetida», que despista.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lineas) e
              WHERE COALESCE(btrim(e->>'servicio_id'), '') = '') THEN
    RAISE EXCEPTION 'Una comisión del reparto viene sin servicio';
  END IF;
  IF (SELECT count(DISTINCT e->>'servicio_id') FROM jsonb_array_elements(p_lineas) e)
     <> jsonb_array_length(p_lineas) THEN
    RAISE EXCEPTION 'Una comisión viene repetida en el reparto';
  END IF;

  -- ── Validar cada comisión, con el servicio BLOQUEADO (orden fijo por id
  --    para que dos pagos simultáneos no se crucen en un deadlock) ──
  FOR v_lin IN
    SELECT NULLIF(e->>'servicio_id', '')::uuid AS servicio_id,
           round(COALESCE(NULLIF(e->>'monto', '')::numeric, 0)) AS monto
      FROM jsonb_array_elements(p_lineas) e
     ORDER BY 1
  LOOP
    IF v_lin.servicio_id IS NULL OR v_lin.monto <= 0 THEN
      RAISE EXCEPTION 'Cada comisión del reparto necesita servicio y un monto mayor que cero';
    END IF;

    SELECT s.id, s.aliado_origen_id, s.estado::text AS estado, s.comision_descontada,
           COALESCE(s.comision_aliado, 0) AS comision, COALESCE(s.comision_pagada, 0) AS pagada
      INTO v_svc
      FROM public.servicios s
     WHERE s.id = v_lin.servicio_id
       FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Servicio % no existe', v_lin.servicio_id;
    END IF;
    IF v_svc.aliado_origen_id IS DISTINCT FROM p_aliado_id THEN
      RAISE EXCEPTION 'Un servicio del reparto no es de %', v_aliado_nom;
    END IF;
    IF v_svc.estado = 'CANCELADO' THEN
      RAISE EXCEPTION 'Un servicio del reparto está CANCELADO';
    END IF;
    IF v_svc.comision_descontada THEN
      RAISE EXCEPTION 'Una comisión del reparto ya fue DESCONTADA del cobro: no se le debe a la veterinaria';
    END IF;
    -- En pesos enteros, igual que la pantalla (pagoComisionesCalculo.js): una
    -- comisión de 49.999,60 se paga con 50.000 sin que el pago «no cuadre».
    v_pendiente := GREATEST(0, round(v_svc.comision) - round(v_svc.pagada));
    IF v_lin.monto > v_pendiente THEN
      RAISE EXCEPTION 'Una comisión recibe % pero solo tiene % pendientes (¿ya se pagó en otra pestaña?)',
        v_lin.monto, v_pendiente;
    END IF;
    v_suma := v_suma + v_lin.monto;
  END LOOP;

  -- La regla del valor: lo pagado = lo repartido, peso a peso.
  IF v_suma <> v_valor THEN
    RAISE EXCEPTION 'El valor pagado (%) no coincide con lo repartido entre las comisiones (%)', v_valor, v_suma;
  END IF;

  v_metodo_txt := CASE p_metodo WHEN 'TRANSFERENCIA' THEN 'transferencia bancaria'
                                WHEN 'NEQUI' THEN 'Nequi' ELSE 'Daviplata' END;

  -- ── Escribir ──
  INSERT INTO public.pagos_comision (
    idempotency_key, aliado_id, fecha_pago, valor_pagado, metodo, referencia,
    comprobante_path, comprobante_mime, pagado_por, registrado_por, notas
  ) VALUES (
    p_idempotency_key, p_aliado_id, p_fecha_pago, v_valor, p_metodo, NULLIF(btrim(p_referencia), ''),
    btrim(p_comprobante_path), p_comprobante_mime, p_pagado_por, v_actor, NULLIF(btrim(p_notas), '')
  )
  RETURNING id INTO v_pago_id;

  FOR v_lin IN
    SELECT NULLIF(e->>'servicio_id', '')::uuid AS servicio_id,
           round(COALESCE(NULLIF(e->>'monto', '')::numeric, 0)) AS monto
      FROM jsonb_array_elements(p_lineas) e
     ORDER BY 1
  LOOP
    INSERT INTO public.pagos_comision_detalle (pago_id, servicio_id, monto, comision_al_pagar, pendiente_al_pagar)
    SELECT v_pago_id, s.id, v_lin.monto, COALESCE(s.comision_aliado, 0),
           GREATEST(0, COALESCE(s.comision_aliado, 0) - COALESCE(s.comision_pagada, 0))
      FROM public.servicios s WHERE s.id = v_lin.servicio_id;

    -- Lo pagado vive en el servicio: de ahí sale «pendiente» en todos lados.
    UPDATE public.servicios
       SET comision_pagada = COALESCE(comision_pagada, 0) + v_lin.monto
     WHERE id = v_lin.servicio_id;

    -- El libro (Reportes › Comisiones lo suma).
    INSERT INTO public.comisiones_aliados (
      aliado_id, servicio_id, valor_comision, modalidad_pago, estado,
      fecha_generacion, fecha_liquidacion, notas, pagado_por, via, pago_comision_id
    ) VALUES (
      p_aliado_id, v_lin.servicio_id, v_lin.monto,
      CASE WHEN v_aliado_mod IN ('DESCUENTO_INMEDIATO','CREDITO_ACUMULADO','FACTURACION_MENSUAL')
           THEN v_aliado_mod END,
      'PAGADA', p_fecha_pago, p_fecha_pago,
      'Pagada por ' || v_metodo_txt || ' con comprobante (registrada en Finanzas › Comisiones).',
      p_pagado_por, 'PAGO_REGISTRADO', v_pago_id
    );

    -- El rastro en la bitácora del servicio, donde alguien va a preguntarse
    -- por qué su comisión dejó de estar pendiente.
    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por)
    VALUES (v_lin.servicio_id, 'NOTA',
      'Comisión pagada a la veterinaria: $' || replace(to_char(v_lin.monto, 'FM999,999,999,990'), ',', '.')
      || ' por ' || v_metodo_txt || ' el ' || to_char(p_fecha_pago, 'DD/MM/YYYY')
      || ' (pagó ' || COALESCE(NULLIF(v_pagador, ''), 'sin nombre') || '; comprobante en Finanzas › Comisiones).',
      v_lin.monto, v_actor);

    v_n := v_n + 1;
  END LOOP;

  RETURN jsonb_build_object('id', v_pago_id, 'repetido', false, 'servicios', v_n, 'total', v_valor);
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_pago_comision(uuid, date, numeric, text, uuid, text, jsonb, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_pago_comision(uuid, date, numeric, text, uuid, text, jsonb, text, text, text, uuid)
  TO authenticated, service_role;

-- ─── 6. Anular un pago registrado por error ─────────────────────────────────
-- Devuelve las comisiones a pendiente (resta lo que ESTE pago sumó), borra sus
-- líneas del libro (dejarían de ser comisión pagada y Reportes las sumaría) y
-- deja el pago marcado como anulado con motivo. El detalle y el comprobante se
-- conservan: el historial muestra que existió y por qué se anuló.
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
  v_n      int := 0;
  v_motivo text := btrim(COALESCE(p_motivo, ''));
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

  FOR v_det IN
    SELECT d.servicio_id, d.monto FROM public.pagos_comision_detalle d
     WHERE d.pago_id = p_pago_id ORDER BY d.servicio_id
  LOOP
    SELECT COALESCE(comision_pagada, 0) INTO v_pagada
      FROM public.servicios WHERE id = v_det.servicio_id FOR UPDATE;
    -- Nada de recortar en silencio con GREATEST(0, …): si restar lo que ESTE
    -- pago sumó deja la comisión pagada en negativo, alguien la movió por otro
    -- lado (a mano, «Marcar pagadas sin comprobante»…) y hay que mirarlo antes
    -- de anular. Se aborta todo: ninguna comisión queda a medio devolver.
    IF v_pagada - v_det.monto < 0 THEN
      RAISE EXCEPTION 'No se puede anular: el servicio % tiene % pagados y este pago le sumó %. Revisa la comisión antes de anular',
        v_det.servicio_id, v_pagada, v_det.monto;
    END IF;
    UPDATE public.servicios
       SET comision_pagada = v_pagada - v_det.monto
     WHERE id = v_det.servicio_id;

    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por)
    VALUES (v_det.servicio_id, 'NOTA',
      'Se ANULÓ el pago de comisión de $' || replace(to_char(v_det.monto, 'FM999,999,999,990'), ',', '.') || ' del '
      || to_char(v_pago.fecha_pago, 'DD/MM/YYYY') || ': la comisión vuelve a pendiente. Motivo: ' || v_motivo,
      v_det.monto, v_actor);
    v_n := v_n + 1;
  END LOOP;

  DELETE FROM public.comisiones_aliados WHERE pago_comision_id = p_pago_id;

  UPDATE public.pagos_comision
     SET anulado_en = now(), anulado_por = v_actor, anulado_motivo = v_motivo
   WHERE id = p_pago_id;

  RETURN jsonb_build_object('id', p_pago_id, 'anulado', true, 'servicios', v_n);
END;
$function$;

REVOKE ALL ON FUNCTION public.anular_pago_comision(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.anular_pago_comision(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── Verificación ────────────────────────────────────────────────────────────
-- SELECT relname, relrowsecurity FROM pg_class
--  WHERE relname IN ('pagos_comision', 'pagos_comision_detalle');          -- t, t
-- SELECT pg_get_constraintdef(oid) FROM pg_constraint
--  WHERE conname = 'comisiones_aliados_via_check';                        -- incluye PAGO_REGISTRADO
-- SELECT proname, prosecdef FROM pg_proc
--  WHERE proname IN ('registrar_pago_comision', 'anular_pago_comision');  -- 2 filas, t
-- SELECT has_function_privilege('anon', 'public.registrar_pago_comision(uuid,date,numeric,text,uuid,text,jsonb,text,text,text,uuid)', 'EXECUTE');  -- f
--
-- ── Ensayo con ROLLBACK (opcional; reemplazar los uuid por unos reales) ─────
-- ⚠️ Este archivo trae COMMIT: el ensayo va APARTE, pegado a mano en psql.
-- BEGIN;
--   SELECT public.registrar_pago_comision(
--     '<aliado>'::uuid, '2026-12-01', 50000, 'NEQUI', '<personal>'::uuid,
--     'pagos/comisiones/prueba.jpg',
--     '[{"servicio_id":"<servicio con comision pendiente>","monto":50000}]'::jsonb);
--   SELECT comision_aliado, comision_pagada FROM servicios WHERE id = '<servicio>';
--   SELECT public.anular_pago_comision((SELECT id FROM pagos_comision ORDER BY created_at DESC LIMIT 1), 'ensayo');
-- ROLLBACK;
--
-- ── Reversa ─────────────────────────────────────────────────────────────────
--   BEGIN;
--     DROP FUNCTION IF EXISTS public.anular_pago_comision(uuid, text);
--     DROP FUNCTION IF EXISTS public.registrar_pago_comision(uuid, date, numeric, text, uuid, text, jsonb, text, text, text, uuid);
--     -- ⚠️ Si ya hay pagos registrados, sus líneas del libro y comision_pagada
--     --    se quedan (son plata pagada de verdad): solo se pierde el enlace.
--     ALTER TABLE public.comisiones_aliados DROP COLUMN IF EXISTS pago_comision_id;
--     DROP TABLE IF EXISTS public.pagos_comision_detalle;
--     DROP TABLE IF EXISTS public.pagos_comision;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
