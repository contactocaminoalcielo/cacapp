-- 244 · Ingresos ADICIONALES del técnico: plata que recibe y que no es del
--       servicio que está atendiendo, con su propia línea en el cuadre.
-- Fecha: 2026-12-01 · REPORTE ORBIT (urgencia alta), módulo Técnicos › Registro de pagos
--
-- EL PROBLEMA. En la calle al técnico le entregan plata que NO corresponde al
-- servicio que fue a recoger: el saldo viejo de otro servicio, la cartera de
-- una veterinaria, un abono suelto. Hoy no hay dónde ponerla. Si la mete en el
-- recibo del servicio del día, lo infla (SOBREPAGO, o un COMPLETO falso) y le
-- cambia el estado de pago a un servicio que no tiene nada que ver; si no la
-- registra, el efectivo existe en su bolsillo y no en el cuadre — nadie se la
-- pide y nadie sabe que entró.
--
-- QUÉ HACE ESTA MIGRACIÓN
--   1. Tabla `tecnico_ingresos_adicionales`: un ingreso = técnico, valor > 0,
--      tipo + concepto, medio de pago (los mismos seis del recibo), soporte
--      (storage path en `evidencias`), servicio y veterinaria SOLO como
--      referencia, quién lo registró y cuándo, quién lo validó, y anulación con
--      motivo. Inmutable en su valor: se corrige anulando y registrando otro.
--   2. `cuadre_items.es_ingreso_adicional` + `ingreso_adicional_id`: una clase
--      de fila propia, como el cobro en la entrega (152). Columnas nuevas con
--      default neutro: los cuadres CERRADOS siguen dando las mismas cifras.
--   3. `generar_cuadre_tecnico` = la de la 204 + el mapa de ediciones por
--      ingreso + un lazo nuevo al final. NADA más de la función cambia.
--   4. RPCs `registrar_ingreso_adicional`, `validar_ingreso_adicional`,
--      `anular_ingreso_adicional`. Todas las escrituras pasan por ellas: la
--      tabla no tiene políticas de INSERT/UPDATE/DELETE para el navegador.
--   5. Trigger al CERRAR un cuadre: bloquea las filas de los ingresos (carrera
--      con anular o con otro cierre), sella cada uno con el cuadre y con quién
--      lo validó, y se niega a cerrar si un ingreso del borrador fue anulado
--      después de generarlo, si ya está en otro cuadre cerrado, si su fila no
--      cuadra o si hay uno NO efectivo sin validar. Solo los de EFECTIVO se
--      validan solos al cerrar (a nombre de quien cierra: recibe la plata en
--      la mano); los digitales los valida coordinación antes, a un clic.
--   6. Trigger BEFORE UPDATE en cuadre_items: una fila de ingreso no admite
--      cambios de dinero (lejanía, pago, recargo, medios, valor recogido) aunque
--      se llame a las RPC de lápiz de la 191 por la API.
--   7. Al registrar un saldo/abono de un servicio que ESE técnico aún no ha
--      cuadrado, la RPC no guarda a la primera: devuelve una advertencia de
--      doble conteo y la pantalla pide confirmación (p_confirmar_advertencia).
--
-- 🔑 LO QUE NO TOCA (pedido explícito): `servicios.valor_total`,
-- `valor_pagado`, `estado_pago`, recibos, medios ni comprobantes de NINGÚN
-- servicio. El servicio de referencia solo recibe una NOTA en su bitácora para
-- que coordinación sepa que esa plata entró y la aplique en Cartera si
-- corresponde (Finanzas › Registrar pago). Aplicarla aquí también contaría dos
-- veces el mismo dinero el día que coordinación registre el pago a mano.
--
-- REGLAS DEL CUADRE (iguales a las de siempre, no se inventa nada):
--   · Solo el EFECTIVO es plata que el técnico tiene en la mano y debe
--     entregar. Transferencia/Nequi/Daviplata/tarjeta/otro entraron a la
--     empresa (`digital_empresa`).
--   · La fila queda cuadrada por construcción (a cobrar = recogido) y no lleva
--     transporte, recargos ni pago al técnico: no es un servicio.
--   · Barrido: entra al primer cuadre que se genere con `hasta` >= su fecha y
--     se queda disponible hasta que un cuadre que lo contenga se CIERRE.
--   · Soporte obligatorio para todo lo que no sea EFECTIVO (también OTRO: es
--     plata que no cuelga de ningún servicio, la prueba es lo único que hay).
--
-- ⚠️ ORDEN DE DESPLIEGUE: esta migración ANTES del frontend. El front nuevo
-- llama las RPCs y lee las columnas nuevas de cuadre_items; sin la migración
-- la pestaña «Ingresos» responde error y el cuadre sigue igual que hoy.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ── 1. La tabla ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.tecnico_ingresos_adicionales (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tecnico_id         uuid NOT NULL REFERENCES public.personal(id),
  valor              numeric(14,0) NOT NULL CHECK (valor > 0 AND valor <= 20000000),
  metodo             text NOT NULL CHECK (metodo IN ('EFECTIVO','TRANSFERENCIA','NEQUI','DAVIPLATA','TARJETA','OTRO')),
  tipo               text NOT NULL CHECK (tipo IN ('SALDO_SERVICIO','CARTERA_VETERINARIA','ABONO','OTRO')),
  concepto           text NOT NULL CHECK (length(btrim(concepto)) >= 5),
  pagador            text,
  referencia         text,
  soporte_path       text CHECK (soporte_path IS NULL OR (soporte_path !~ '\.\.' AND length(soporte_path) <= 500)),
  servicio_id        uuid REFERENCES public.servicios(id),
  aliado_id          uuid REFERENCES public.aliados(id_aliado),
  -- Día contable (Bogotá). Lo pone la RPC con la hora del servidor, nunca el
  -- teléfono: una fecha elegida a mano podría caer en un período ya cerrado.
  fecha              date NOT NULL,
  registrado_por     uuid NOT NULL REFERENCES public.personal(id),
  registrado_en      timestamptz NOT NULL DEFAULT now(),
  estado             text NOT NULL DEFAULT 'REGISTRADO'
                       CHECK (estado IN ('REGISTRADO','VALIDADO','ANULADO')),
  validado_por       uuid REFERENCES public.personal(id),
  validado_en        timestamptz,
  validacion_nota    text,
  validado_al_cerrar boolean NOT NULL DEFAULT false,
  anulado_por        uuid REFERENCES public.personal(id),
  anulado_en         timestamptz,
  anulado_motivo     text,
  -- El cuadre CERRADO en el que quedó. Solo lo escribe el trigger de cierre:
  -- un borrador se puede regenerar o descartar, así que no se ancla a él.
  cuadre_id          uuid REFERENCES public.cuadres_tecnico(id),
  idempotency_key    uuid UNIQUE,
  -- Aplicado al pago del servicio de referencia (David, 2-dic-2026): con
  -- «Aplicar al pago» coordinación lo abona al servicio en la misma transacción
  -- y queda amarrado a esa novedad PAGO_RECIBIDO. Una sola vez.
  aplicado_en        timestamptz,
  aplicado_por       uuid REFERENCES public.personal(id),
  aplicado_novedad_id text,
  -- Un pago que no es efectivo sin soporte es justo el hueco que cerró la
  -- pestaña Comprobantes del técnico: no se repite aquí.
  CONSTRAINT tecnico_ingresos_soporte_check
    CHECK (metodo = 'EFECTIVO' OR soporte_path IS NOT NULL),
  CONSTRAINT tecnico_ingresos_anulado_check
    CHECK (estado <> 'ANULADO' OR (anulado_en IS NOT NULL AND length(btrim(COALESCE(anulado_motivo,''))) > 0)),
  CONSTRAINT tecnico_ingresos_validado_check
    CHECK (estado <> 'VALIDADO' OR validado_en IS NOT NULL),
  CONSTRAINT tecnico_ingresos_cuadrado_check
    CHECK (cuadre_id IS NULL OR estado = 'VALIDADO'),
  CONSTRAINT tecnico_ingresos_aplicado_check
    CHECK (aplicado_en IS NULL OR (estado = 'VALIDADO' AND servicio_id IS NOT NULL))
);

COMMENT ON TABLE public.tecnico_ingresos_adicionales IS
  'Plata que el técnico recibe y que NO es del servicio que atiende (saldo de otro servicio, cartera de una vet, abono). Entra a su cuadre como línea propia y NUNCA toca valor_total/valor_pagado/estado_pago de ningún servicio (migr. 244).';
COMMENT ON COLUMN public.tecnico_ingresos_adicionales.servicio_id IS
  'Servicio de REFERENCIA (de qué saldo se trata). No se le abona: coordinación lo aplica en Cartera si corresponde.';
COMMENT ON COLUMN public.tecnico_ingresos_adicionales.validado_al_cerrar IS
  'true = nadie lo validó antes; quedó validado por quien cerró el cuadre (validado_por = cerrado_por).';

CREATE INDEX IF NOT EXISTS idx_ingresos_adic_tecnico_pendientes
  ON public.tecnico_ingresos_adicionales (tecnico_id, fecha)
  WHERE cuadre_id IS NULL AND estado <> 'ANULADO';
CREATE INDEX IF NOT EXISTS idx_ingresos_adic_tecnico
  ON public.tecnico_ingresos_adicionales (tecnico_id, registrado_en DESC);
CREATE INDEX IF NOT EXISTS idx_ingresos_adic_servicio
  ON public.tecnico_ingresos_adicionales (servicio_id) WHERE servicio_id IS NOT NULL;

-- ── 2. La fila del cuadre ───────────────────────────────────────────────────
ALTER TABLE public.cuadre_items
  ADD COLUMN IF NOT EXISTS ingreso_adicional_id uuid REFERENCES public.tecnico_ingresos_adicionales(id),
  ADD COLUMN IF NOT EXISTS es_ingreso_adicional boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.cuadre_items.es_ingreso_adicional IS
  'true = ingreso adicional del técnico (migr. 244), no un servicio. Sin servicio_id a propósito. false en todas las filas anteriores: los cuadres CERRADOS no cambian.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_cuadre_items_ingreso_unico
  ON public.cuadre_items (cuadre_id, ingreso_adicional_id)
  WHERE ingreso_adicional_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cuadre_items_ingreso
  ON public.cuadre_items (ingreso_adicional_id)
  WHERE ingreso_adicional_id IS NOT NULL;

-- ── 3. Permisos y RLS ───────────────────────────────────────────────────────
-- Lectura: el técnico ve los suyos; coordinación, todos. Escritura: NADIE
-- directo — solo por las RPCs de abajo (SECURITY DEFINER), que validan rol,
-- dueño, estado y cuadre. Así el valor queda inmutable por construcción.
ALTER TABLE public.tecnico_ingresos_adicionales ENABLE ROW LEVEL SECURITY;
-- (Supabase da ALL por defecto a anon/authenticated en tablas nuevas de
-- public: se quita explícito y se devuelve solo la lectura.)
REVOKE ALL ON TABLE public.tecnico_ingresos_adicionales FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.tecnico_ingresos_adicionales TO authenticated, orbit_backend;
GRANT ALL    ON TABLE public.tecnico_ingresos_adicionales TO service_role;

DROP POLICY IF EXISTS leer_propios_o_coordinacion ON public.tecnico_ingresos_adicionales;
CREATE POLICY leer_propios_o_coordinacion ON public.tecnico_ingresos_adicionales
  FOR SELECT TO authenticated
  USING (public.es_coordinacion()
         OR tecnico_id = public.mi_personal_id()
         OR registrado_por = public.mi_personal_id());

-- ── 4. RPC: registrar ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.registrar_ingreso_adicional(
  p_tecnico_id      uuid,
  p_valor           numeric,
  p_metodo          text,
  p_tipo            text,
  p_concepto        text,
  p_soporte_path    text    DEFAULT NULL,
  p_servicio_id     uuid    DEFAULT NULL,
  p_aliado_id       uuid    DEFAULT NULL,
  p_pagador         text    DEFAULT NULL,
  p_referencia      text    DEFAULT NULL,
  p_idempotency_key uuid    DEFAULT NULL,
  p_actor_id        uuid    DEFAULT NULL,
  -- Segunda llamada, después de que la pantalla mostró la advertencia de
  -- posible doble conteo y la persona dijo «sí, registrarlo igual».
  p_confirmar_advertencia boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor    uuid := p_actor_id;
  v_metodo   text := upper(btrim(COALESCE(p_metodo, '')));
  v_tipo     text := upper(btrim(COALESCE(p_tipo, '')));
  v_concepto text := btrim(COALESCE(p_concepto, ''));
  v_valor    numeric := round(COALESCE(p_valor, 0));
  v_soporte  text := NULLIF(btrim(COALESCE(p_soporte_path, '')), '');
  -- Única carpeta válida del soporte: la que usan la app del técnico
  -- (ComprobanteUploader con servicioId = 'ingreso_<id>') y el panel de Finanzas.
  v_prefijo  text := 'comprobantes/ingreso_' || p_tecnico_id::text || '/';
  v_row      public.tecnico_ingresos_adicionales%ROWTYPE;
  v_nombre   text;
  v_fmt      text;
  v_adv      text;
BEGIN
  -- Desde el navegador: el técnico solo registra a su nombre; coordinación,
  -- a nombre de cualquiera. El actor es SIEMPRE la sesión (migr. 191).
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    v_actor := public.mi_personal_id();
    IF NOT public.es_coordinacion() AND p_tecnico_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Solo puedes registrar ingresos a tu nombre' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'ACTOR_REQUERIDO: no se sabe quién registra el ingreso';
  END IF;
  IF p_tecnico_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.personal WHERE id = p_tecnico_id) THEN
    RAISE EXCEPTION 'TECNICO_INVALIDO: el técnico no existe';
  END IF;

  -- Reintento (doble toque, señal que se cae, PWA que se reinicia): misma
  -- llave → el mismo ingreso, nunca dos.
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_row FROM public.tecnico_ingresos_adicionales WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      IF v_row.tecnico_id IS DISTINCT FROM p_tecnico_id THEN
        RAISE EXCEPTION 'IDEMPOTENCIA_AJENA: esa llave ya se usó para otro técnico';
      END IF;
      -- Misma llave con OTRO valor o medio no es un reintento: devolver el
      -- viejo en silencio haría creer que quedó registrado lo nuevo.
      IF v_row.valor <> v_valor OR v_row.metodo <> v_metodo THEN
        RAISE EXCEPTION 'IDEMPOTENCIA_CONFLICTO: ya se registró un ingreso de $ % en % con este formulario. Revisa la lista antes de registrar otro.',
          replace(to_char(v_row.valor, 'FM999G999G999'), ',', '.'), v_row.metodo;
      END IF;
      RETURN jsonb_build_object('id', v_row.id, 'ya_existia', true, 'estado', v_row.estado,
                                'valor', v_row.valor, 'fecha', v_row.fecha);
    END IF;
  END IF;

  IF v_valor <= 0 THEN
    RAISE EXCEPTION 'VALOR_INVALIDO: el valor recibido debe ser mayor que cero';
  END IF;
  IF v_valor > 20000000 THEN
    RAISE EXCEPTION 'VALOR_FUERA_DE_RANGO: % parece un error de digitación; si es real, regístralo desde coordinación en partes', v_valor;
  END IF;
  IF v_metodo NOT IN ('EFECTIVO','TRANSFERENCIA','NEQUI','DAVIPLATA','TARJETA','OTRO') THEN
    RAISE EXCEPTION 'METODO_INVALIDO: %', p_metodo;
  END IF;
  IF v_tipo NOT IN ('SALDO_SERVICIO','CARTERA_VETERINARIA','ABONO','OTRO') THEN
    RAISE EXCEPTION 'TIPO_INVALIDO: %', p_tipo;
  END IF;
  IF length(v_concepto) < 5 THEN
    RAISE EXCEPTION 'CONCEPTO_REQUERIDO: explica de qué es esta plata (quién pagó y por qué)';
  END IF;
  IF v_metodo <> 'EFECTIVO' AND v_soporte IS NULL THEN
    RAISE EXCEPTION 'SOPORTE_REQUERIDO: un pago % necesita el comprobante adjunto', v_metodo;
  END IF;
  -- El soporte tiene que estar en la carpeta de ESTE técnico: no vale apuntar
  -- al comprobante de otro servicio u otra persona como "prueba".
  IF v_soporte IS NOT NULL AND left(v_soporte, length(v_prefijo)) <> v_prefijo THEN
    RAISE EXCEPTION 'SOPORTE_INVALIDO: el comprobante debe subirse desde la pantalla de ingresos adicionales';
  END IF;
  -- David (2-dic-2026): un «saldo de otro servicio» siempre dice de cuál, para
  -- poder amarrarlo después a su pago (aplicar_ingreso_adicional).
  IF v_tipo = 'SALDO_SERVICIO' AND p_servicio_id IS NULL THEN
    RAISE EXCEPTION 'SERVICIO_REQUERIDO: elige el servicio al que corresponde este saldo';
  END IF;
  IF p_servicio_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.servicios WHERE id = p_servicio_id) THEN
    RAISE EXCEPTION 'SERVICIO_INVALIDO: el servicio de referencia no existe';
  END IF;
  IF p_aliado_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.aliados WHERE id_aliado = p_aliado_id) THEN
    RAISE EXCEPTION 'ALIADO_INVALIDO: la veterinaria de referencia no existe';
  END IF;

  -- Doble conteo por mal uso: un "saldo" (o abono) de un servicio que ESTE
  -- técnico todavía no ha cuadrado —tiene un recibo suyo fuera de todo cuadre
  -- CERRADO, o es suyo y aún no tiene recibo— probablemente va en ese recibo.
  -- Registrarlo aquí también lo contaría dos veces. No se rechaza (puede ser
  -- real), pero la primera llamada devuelve la advertencia SIN guardar y la
  -- pantalla la muestra antes de confirmar.
  IF p_servicio_id IS NOT NULL AND v_tipo IN ('SALDO_SERVICIO','ABONO') THEN
    IF EXISTS (
         SELECT 1 FROM public.recibos_tecnico r
          WHERE r.servicio_id = p_servicio_id AND r.tecnico_id = p_tecnico_id)
       AND NOT EXISTS (
         SELECT 1 FROM public.cuadre_items ci JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
          WHERE ci.servicio_id = p_servicio_id AND ci.recibo_id IS NOT NULL AND c.estado = 'CERRADO')
    THEN
      v_adv := 'SERVICIO_SIN_CUADRAR';
    ELSIF NOT EXISTS (SELECT 1 FROM public.recibos_tecnico r WHERE r.servicio_id = p_servicio_id)
      AND (EXISTS (SELECT 1 FROM public.servicios s WHERE s.id = p_servicio_id AND s.tecnico_id = p_tecnico_id)
           OR EXISTS (SELECT 1 FROM public.recogidas rg WHERE rg.servicio_id = p_servicio_id AND rg.tecnico_id = p_tecnico_id))
    THEN
      v_adv := 'SERVICIO_SIN_RECIBO';
    END IF;
    IF v_adv IS NOT NULL AND NOT COALESCE(p_confirmar_advertencia, false) THEN
      RETURN jsonb_build_object('requiere_confirmacion', true, 'advertencia', v_adv);
    END IF;
  END IF;

  -- `fecha` va EXPLÍCITA (hoy en Bogotá): un NULL explícito no cae al DEFAULT
  -- y CURRENT_DATE es UTC en el servidor (después de las 7 p.m. sería mañana).
  INSERT INTO public.tecnico_ingresos_adicionales (
    tecnico_id, valor, metodo, tipo, concepto, pagador, referencia, soporte_path,
    servicio_id, aliado_id, fecha, registrado_por, registrado_en, estado, idempotency_key
  ) VALUES (
    p_tecnico_id, v_valor, v_metodo, v_tipo, left(v_concepto, 500),
    NULLIF(left(btrim(COALESCE(p_pagador, '')), 160), ''),
    NULLIF(left(btrim(COALESCE(p_referencia, '')), 160), ''),
    v_soporte, p_servicio_id, p_aliado_id,
    (now() AT TIME ZONE 'America/Bogota')::date, v_actor, now(), 'REGISTRADO', p_idempotency_key
  )
  RETURNING * INTO v_row;

  -- Rastro en el servicio de REFERENCIA (solo una nota; su plata no se toca).
  IF p_servicio_id IS NOT NULL THEN
    SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_nombre
      FROM public.personal WHERE id = p_tecnico_id;
    v_fmt := '$ ' || replace(to_char(v_valor, 'FM999G999G999'), ',', '.');
    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por)
    VALUES (
      p_servicio_id, 'NOTA',
      'Ingreso adicional: ' || COALESCE(NULLIF(v_nombre, ''), 'el técnico') || ' recibió ' || v_fmt
        || ' (' || v_metodo || ') por fuera del recibo. Concepto: ' || left(v_concepto, 300)
        || '. Todavía NO se aplicó al pago de este servicio: cuando coordinación lo valide, se aplica con'
        || ' «Aplicar al pago» en Finanzas › Cuadre › Ingresos adicionales. No lo registres a mano en'
        || ' Cartera: se contaría dos veces. Entra al cuadre del técnico como ingreso adicional.',
      v_actor
    );
  END IF;

  RETURN jsonb_build_object('id', v_row.id, 'ya_existia', false, 'estado', v_row.estado,
                            'valor', v_row.valor, 'fecha', v_row.fecha,
                            'advertencia', v_adv);
END;
$function$;

-- Nota en el servicio de REFERENCIA cuando el ingreso queda VALIDADO (a mano o
-- al cerrar el cuadre): solo entonces se invita a aplicarlo en Cartera.
CREATE OR REPLACE FUNCTION public.nota_ingreso_validado(p_ingreso_id uuid, p_actor uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_row public.tecnico_ingresos_adicionales%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.tecnico_ingresos_adicionales WHERE id = p_ingreso_id;
  IF NOT FOUND OR v_row.servicio_id IS NULL THEN RETURN; END IF;
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por)
  VALUES (
    v_row.servicio_id, 'NOTA',
    'Ingreso adicional VALIDADO: $ ' || replace(to_char(v_row.valor, 'FM999G999G999'), ',', '.')
      || ' (' || v_row.metodo || ') del ' || to_char(v_row.fecha, 'DD/MM/YYYY')
      || '. Si corresponde a este servicio, aplícalo con «Aplicar al pago» en Finanzas › Cuadre ›'
      || ' Ingresos adicionales (no a mano en Cartera: se contaría dos veces).',
    p_actor
  );
END;
$function$;

-- ── 5. RPC: validar (coordinación revisa el soporte) ───────────────────────
CREATE OR REPLACE FUNCTION public.validar_ingreso_adicional(
  p_ingreso_id uuid,
  p_nota       text DEFAULT NULL,
  p_actor_id   uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor uuid := p_actor_id;
  v_row   public.tecnico_ingresos_adicionales%ROWTYPE;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede validar ingresos' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'ACTOR_REQUERIDO: no se sabe quién valida';
  END IF;

  SELECT * INTO v_row FROM public.tecnico_ingresos_adicionales WHERE id = p_ingreso_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INGRESO_NO_EXISTE: %', p_ingreso_id;
  END IF;
  IF v_row.estado = 'ANULADO' THEN
    RAISE EXCEPTION 'INGRESO_ANULADO: un ingreso anulado no se valida';
  END IF;
  IF v_row.estado = 'VALIDADO' THEN
    RETURN jsonb_build_object('id', v_row.id, 'estado', v_row.estado, 'ya_validado', true);
  END IF;

  UPDATE public.tecnico_ingresos_adicionales SET
    estado          = 'VALIDADO',
    validado_por    = v_actor,
    validado_en     = now(),
    validacion_nota = NULLIF(left(btrim(COALESCE(p_nota, '')), 500), '')
  WHERE id = p_ingreso_id;

  PERFORM public.nota_ingreso_validado(p_ingreso_id, v_actor);

  RETURN jsonb_build_object('id', p_ingreso_id, 'estado', 'VALIDADO', 'ya_validado', false);
END;
$function$;

-- ── 6. RPC: anular (motivo obligatorio) ─────────────────────────────────────
-- El técnico anula los suyos mientras nadie los haya validado (se equivocó al
-- digitar). Coordinación anula cualquiera que no esté en un cuadre CERRADO.
-- Lo cerrado es inmutable (migr. 015): eso se corrige con el ajuste del cuadre.
CREATE OR REPLACE FUNCTION public.anular_ingreso_adicional(
  p_ingreso_id uuid,
  p_motivo     text,
  p_actor_id   uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor  uuid := p_actor_id;
  v_coord  boolean := true;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo, '')), '');
  v_row    public.tecnico_ingresos_adicionales%ROWTYPE;
  v_en_borrador boolean;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    v_actor := public.mi_personal_id();
    v_coord := public.es_coordinacion();
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'ACTOR_REQUERIDO: no se sabe quién anula';
  END IF;
  IF v_motivo IS NULL OR length(v_motivo) < 5 THEN
    RAISE EXCEPTION 'MOTIVO_REQUERIDO: explica por qué se anula este ingreso';
  END IF;

  SELECT * INTO v_row FROM public.tecnico_ingresos_adicionales WHERE id = p_ingreso_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INGRESO_NO_EXISTE: %', p_ingreso_id;
  END IF;
  IF NOT v_coord THEN
    IF v_row.tecnico_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'Solo puedes anular tus propios ingresos' USING ERRCODE = '42501';
    END IF;
    IF v_row.estado <> 'REGISTRADO' THEN
      RAISE EXCEPTION 'INGRESO_VALIDADO: coordinación ya lo validó; pídele a coordinación que lo anule';
    END IF;
  END IF;
  IF v_row.estado = 'ANULADO' THEN
    RETURN jsonb_build_object('id', v_row.id, 'estado', 'ANULADO', 'ya_anulado', true);
  END IF;
  IF v_row.aplicado_en IS NOT NULL THEN
    RAISE EXCEPTION 'INGRESO_APLICADO: ya se aplicó al pago del servicio; anularlo dejaría ese pago sin respaldo. Corrige primero el pago del servicio.';
  END IF;
  IF v_row.cuadre_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.cuadre_items ci JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
     WHERE ci.ingreso_adicional_id = p_ingreso_id AND c.estado = 'CERRADO'
  ) THEN
    RAISE EXCEPTION 'CUADRE_CERRADO: este ingreso ya se cuadró y cerró; se corrige con el ajuste manual de un cuadre nuevo';
  END IF;

  UPDATE public.tecnico_ingresos_adicionales SET
    estado         = 'ANULADO',
    anulado_por    = v_actor,
    anulado_en     = now(),
    anulado_motivo = left(v_motivo, 500)
  WHERE id = p_ingreso_id;

  IF v_row.servicio_id IS NOT NULL THEN
    INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, registrado_por)
    VALUES (
      v_row.servicio_id, 'NOTA',
      'Ingreso adicional ANULADO: $ ' || replace(to_char(v_row.valor, 'FM999G999G999'), ',', '.')
        || ' (' || v_row.metodo || ') del ' || to_char(v_row.fecha, 'DD/MM/YYYY') || '. Motivo: ' || left(v_motivo, 300),
      v_actor
    );
  END IF;

  -- Si ya estaba dentro de un BORRADOR, ese borrador quedó con la cifra vieja:
  -- el cierre lo detecta y pide regenerarlo (trigger de abajo).
  SELECT EXISTS (
    SELECT 1 FROM public.cuadre_items ci JOIN public.cuadres_tecnico c ON c.id = ci.cuadre_id
     WHERE ci.ingreso_adicional_id = p_ingreso_id AND c.estado = 'BORRADOR'
  ) INTO v_en_borrador;

  RETURN jsonb_build_object('id', p_ingreso_id, 'estado', 'ANULADO', 'ya_anulado', false,
                            'regenerar_borrador', v_en_borrador);
END;
$function$;

-- ── 6b. RPC: aplicar al pago del servicio de referencia (David, 2-dic-2026) ─
-- Amarra el ingreso al pago: en UNA transacción abona el valor al servicio
-- (valor_pagado / estado_pago, igual que el abono de Finanzas › Cartera), deja
-- la novedad PAGO_RECIBIDO con el rastro del ingreso, copia el soporte a los
-- comprobantes del servicio y sella el ingreso con esa novedad. Solo
-- coordinación, solo VALIDADOS, una sola vez y nunca más que el saldo.
CREATE OR REPLACE FUNCTION public.aplicar_ingreso_adicional(
  p_ingreso_id uuid,
  p_actor_id   uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_actor   uuid := p_actor_id;
  v_row     public.tecnico_ingresos_adicionales%ROWTYPE;
  v_svc     record;
  v_saldo   numeric;
  v_pagado  numeric;
  v_nov     text;
  v_tecnico text;
  v_fmt     text;
  v_ext     text;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') = 'authenticated' THEN
    IF NOT public.es_coordinacion() THEN
      RAISE EXCEPTION 'Solo coordinación puede aplicar ingresos al pago de un servicio' USING ERRCODE = '42501';
    END IF;
    v_actor := public.mi_personal_id();
  END IF;
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'ACTOR_REQUERIDO: no se sabe quién aplica el ingreso';
  END IF;

  SELECT * INTO v_row FROM public.tecnico_ingresos_adicionales WHERE id = p_ingreso_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INGRESO_NO_EXISTE: %', p_ingreso_id;
  END IF;
  IF v_row.aplicado_en IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_row.id, 'ya_aplicado', true, 'novedad_id', v_row.aplicado_novedad_id);
  END IF;
  IF v_row.estado <> 'VALIDADO' THEN
    RAISE EXCEPTION 'INGRESO_SIN_VALIDAR: valida el ingreso (revisa el soporte) antes de aplicarlo al pago';
  END IF;
  IF v_row.servicio_id IS NULL THEN
    RAISE EXCEPTION 'SIN_SERVICIO: este ingreso no tiene servicio de referencia; regístralo en Cartera a mano';
  END IF;

  SELECT id, valor_total, valor_pagado, estado_pago INTO v_svc
    FROM public.servicios WHERE id = v_row.servicio_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SERVICIO_INVALIDO: el servicio de referencia ya no existe';
  END IF;
  v_saldo := GREATEST(0, COALESCE(v_svc.valor_total, 0) - COALESCE(v_svc.valor_pagado, 0));
  IF v_row.valor > v_saldo THEN
    RAISE EXCEPTION 'SUPERA_EL_SALDO: el ingreso es de $ % y el servicio solo debe $ %. Revisa el servicio de referencia o registra la diferencia en Cartera.',
      replace(to_char(v_row.valor, 'FM999G999G999'), ',', '.'),
      replace(to_char(v_saldo, 'FM999G999G990'), ',', '.');
  END IF;

  v_pagado := COALESCE(v_svc.valor_pagado, 0) + v_row.valor;
  UPDATE public.servicios SET
    valor_pagado = v_pagado,
    estado_pago  = CASE WHEN v_pagado >= COALESCE(valor_total, 0) THEN 'COMPLETO' ELSE 'PARCIAL' END
  WHERE id = v_row.servicio_id;

  SELECT btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellido, '')) INTO v_tecnico
    FROM public.personal WHERE id = v_row.tecnico_id;
  v_fmt := '$ ' || replace(to_char(v_row.valor, 'FM999G999G999'), ',', '.');
  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion, valor_ajuste, registrado_por)
  VALUES (
    v_row.servicio_id, 'PAGO_RECIBIDO',
    'Abono aplicado desde un ingreso adicional: ' || v_fmt || ' — ' || v_row.metodo
      || ' · recibido por ' || COALESCE(NULLIF(v_tecnico, ''), 'el técnico') || ' el ' || to_char(v_row.fecha, 'DD/MM/YYYY')
      || ' · ' || CASE WHEN v_row.soporte_path IS NOT NULL THEN 'comprobante adjunto' ELSE 'SIN comprobante (efectivo)' END
      || ' · ' || CASE WHEN v_pagado >= COALESCE(v_svc.valor_total, 0) THEN 'Saldo en cero'
                       ELSE 'Queda saldo $ ' || replace(to_char(COALESCE(v_svc.valor_total, 0) - v_pagado, 'FM999G999G999'), ',', '.') END
      || ' · Concepto: ' || left(v_row.concepto, 200),
    v_row.valor, v_actor
  )
  RETURNING id::text INTO v_nov;

  -- El soporte también queda en los comprobantes del servicio (mismo archivo).
  IF v_row.soporte_path IS NOT NULL THEN
    v_ext := lower(substring(v_row.soporte_path from '\.([A-Za-z0-9]+)$'));
    INSERT INTO public.recibo_comprobantes (servicio_id, bucket, storage_path, mime_type, estado, uploaded_by)
    VALUES (v_row.servicio_id, 'evidencias', v_row.soporte_path,
            CASE v_ext WHEN 'pdf' THEN 'application/pdf' WHEN 'png' THEN 'image/png'
                       WHEN 'webp' THEN 'image/webp' ELSE 'image/jpeg' END,
            'APROBADO', v_actor);
  END IF;

  UPDATE public.tecnico_ingresos_adicionales SET
    aplicado_en         = now(),
    aplicado_por        = v_actor,
    aplicado_novedad_id = v_nov
  WHERE id = p_ingreso_id;

  RETURN jsonb_build_object('id', p_ingreso_id, 'ya_aplicado', false, 'novedad_id', v_nov,
                            'servicio_id', v_row.servicio_id, 'saldo_despues',
                            GREATEST(0, COALESCE(v_svc.valor_total, 0) - v_pagado));
END;
$function$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'registrar_ingreso_adicional(uuid, numeric, text, text, text, text, uuid, uuid, text, text, uuid, uuid, boolean)',
    'validar_ingreso_adicional(uuid, text, uuid)',
    'anular_ingreso_adicional(uuid, text, uuid)',
    'aplicar_ingreso_adicional(uuid, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role, orbit_backend', f);
  END LOOP;
END $$;
-- Interna: solo la llaman las funciones de arriba y el trigger (como dueño).
REVOKE ALL ON FUNCTION public.nota_ingreso_validado(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ── 7. Al CERRAR un cuadre: sellar los ingresos (y frenar si algo no cuadra) ─
-- Trigger y no un cambio a `cerrar_cuadre`: así no se reescribe la RPC de
-- cierre (con su gate de firma, migr. 038/191) y aplica a CUALQUIER camino
-- que deje un cuadre en CERRADO.
CREATE OR REPLACE FUNCTION public.fn_ingresos_adicionales_al_cerrar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_txt       text;
  v_esperados int;
  v_sellados  int;
  v_auto      uuid[];
BEGIN
  IF NEW.estado IS DISTINCT FROM 'CERRADO' OR OLD.estado IS NOT DISTINCT FROM 'CERRADO' THEN
    RETURN NEW;
  END IF;

  -- 🔒 Carrera anular↔cerrar (y dos cierres de borradores solapados): se toman
  -- las filas de los ingresos ANTES de revisarlas. Quien llegue segundo espera,
  -- y en READ COMMITTED las consultas de abajo ya ven lo que hizo el primero:
  -- si anularon, el cierre se niega; si cerró otro cuadre, también.
  PERFORM 1 FROM public.tecnico_ingresos_adicionales
   WHERE id IN (SELECT ci.ingreso_adicional_id FROM public.cuadre_items ci
                 WHERE ci.cuadre_id = NEW.id AND ci.ingreso_adicional_id IS NOT NULL)
   FOR UPDATE;

  SELECT count(*) INTO v_esperados
    FROM public.cuadre_items ci
   WHERE ci.cuadre_id = NEW.id AND ci.ingreso_adicional_id IS NOT NULL;
  IF v_esperados = 0 THEN
    RETURN NEW;
  END IF;

  -- Anulado DESPUÉS de generar el borrador: la cifra del borrador ya no es real.
  SELECT string_agg('$ ' || replace(to_char(i.valor, 'FM999G999G999'), ',', '.'), ', ')
    INTO v_txt
  FROM public.cuadre_items ci
  JOIN public.tecnico_ingresos_adicionales i ON i.id = ci.ingreso_adicional_id
  WHERE ci.cuadre_id = NEW.id AND i.estado = 'ANULADO';
  IF v_txt IS NOT NULL THEN
    RAISE EXCEPTION 'INGRESO_ANULADO: en este borrador hay ingresos adicionales que se anularon después de generarlo (%). Dale «Actualizar cuadre» y vuelve a cerrarlo.', v_txt;
  END IF;

  -- Ya cerrado en OTRO cuadre (dos borradores solapados del mismo técnico).
  SELECT string_agg('$ ' || replace(to_char(i.valor, 'FM999G999G999'), ',', '.'), ', ')
    INTO v_txt
  FROM public.cuadre_items ci
  JOIN public.tecnico_ingresos_adicionales i ON i.id = ci.ingreso_adicional_id
  WHERE ci.cuadre_id = NEW.id AND i.cuadre_id IS NOT NULL AND i.cuadre_id <> NEW.id;
  IF v_txt IS NOT NULL THEN
    RAISE EXCEPTION 'INGRESO_YA_CUADRADO: hay ingresos adicionales que ya se cerraron en otro cuadre (%). Dale «Actualizar cuadre» y vuelve a cerrarlo.', v_txt;
  END IF;

  -- La fila debe decir lo mismo que el ingreso (el valor no se edita en el cuadre).
  SELECT string_agg('$ ' || replace(to_char(i.valor, 'FM999G999G999'), ',', '.'), ', ')
    INTO v_txt
  FROM public.cuadre_items ci
  JOIN public.tecnico_ingresos_adicionales i ON i.id = ci.ingreso_adicional_id
  WHERE ci.cuadre_id = NEW.id AND round(ci.total_cobrado) <> round(i.valor);
  IF v_txt IS NOT NULL THEN
    RAISE EXCEPTION 'INGRESO_DESCUADRADO: la fila de un ingreso adicional no coincide con lo registrado (%). Dale «Actualizar cuadre»; para cambiar el valor, anula el ingreso y regístralo de nuevo.', v_txt;
  END IF;

  -- Lo que NO es efectivo no pasa por la mano de gerencia: alguien tiene que
  -- haber mirado el comprobante contra la cuenta. Sin validar, no se cierra.
  SELECT string_agg('$ ' || replace(to_char(i.valor, 'FM999G999G999'), ',', '.')
                    || ' ' || i.metodo || ' (' || left(i.concepto, 40) || ')', '; ')
    INTO v_txt
  FROM public.cuadre_items ci
  JOIN public.tecnico_ingresos_adicionales i ON i.id = ci.ingreso_adicional_id
  WHERE ci.cuadre_id = NEW.id AND i.metodo <> 'EFECTIVO' AND i.estado = 'REGISTRADO';
  IF v_txt IS NOT NULL THEN
    RAISE EXCEPTION 'INGRESO_DIGITAL_SIN_VALIDAR: valida primero estos ingresos adicionales (revisa el comprobante contra la cuenta) en el panel «Ingresos adicionales»: %', v_txt;
  END IF;

  -- Los de efectivo sin validar quedan validados por quien cierra: cerrar es
  -- recibir esa plata en la mano. Se guardan para avisar en su servicio.
  SELECT COALESCE(array_agg(i.id), ARRAY[]::uuid[]) INTO v_auto
  FROM public.cuadre_items ci
  JOIN public.tecnico_ingresos_adicionales i ON i.id = ci.ingreso_adicional_id
  WHERE ci.cuadre_id = NEW.id AND i.estado = 'REGISTRADO';

  -- Sello: cuadre + quién lo validó. El filtro repite las condiciones: si algo
  -- cambió entre las revisiones y aquí, el conteo no da y el cierre se cae.
  UPDATE public.tecnico_ingresos_adicionales i SET
    cuadre_id          = NEW.id,
    estado             = 'VALIDADO',
    validado_al_cerrar = (i.validado_en IS NULL),
    validado_por       = COALESCE(i.validado_por, NEW.cerrado_por),
    validado_en        = COALESCE(i.validado_en, COALESCE(NEW.cerrado_en, now()))
  FROM public.cuadre_items ci
  WHERE ci.cuadre_id = NEW.id AND ci.ingreso_adicional_id = i.id
    AND i.estado <> 'ANULADO' AND i.cuadre_id IS NULL;
  GET DIAGNOSTICS v_sellados = ROW_COUNT;
  IF v_sellados <> v_esperados THEN
    RAISE EXCEPTION 'INGRESO_CAMBIO_AL_CERRAR: se esperaban % ingresos adicionales y se sellaron %; alguno se anuló o se cerró en otro cuadre al mismo tiempo. Dale «Actualizar cuadre» y vuelve a cerrarlo.', v_esperados, v_sellados;
  END IF;

  PERFORM public.nota_ingreso_validado(x, NEW.cerrado_por) FROM unnest(v_auto) AS x;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_ingresos_adicionales_al_cerrar() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_ingresos_adicionales_al_cerrar ON public.cuadres_tecnico;
CREATE TRIGGER trg_ingresos_adicionales_al_cerrar
  AFTER UPDATE OF estado ON public.cuadres_tecnico
  FOR EACH ROW EXECUTE FUNCTION public.fn_ingresos_adicionales_al_cerrar();

-- ── 7 bis. Defensa en el servidor: las filas de ingreso no se editan ────────
-- La UI ya oculta los lápices en esas filas, pero las 5 RPC de la 191
-- (set_cuadre_item_lejania / _pago_servicio / _recargo_manual / _medios /
-- _valor_recogido) las aceptarían por la API. En vez de redefinirlas, este
-- trigger rechaza cualquier cambio de dinero en una fila de ingreso. Revisión,
-- notas y conciliación (set_cuadre_item_revision / _conciliacion) siguen libres.
CREATE OR REPLACE FUNCTION public.fn_cuadre_item_ingreso_inmutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  IF OLD.es_ingreso_adicional AND (
       NEW.es_ingreso_adicional        IS DISTINCT FROM OLD.es_ingreso_adicional
    OR NEW.ingreso_adicional_id        IS DISTINCT FROM OLD.ingreso_adicional_id
    OR NEW.total_cobrado               IS DISTINCT FROM OLD.total_cobrado
    OR NEW.efectivo                    IS DISTINCT FROM OLD.efectivo
    OR NEW.digital                     IS DISTINCT FROM OLD.digital
    OR NEW.cruce_comision              IS DISTINCT FROM OLD.cruce_comision
    OR NEW.medios_pago                 IS DISTINCT FROM OLD.medios_pago
    OR NEW.medios_pago_original        IS DISTINCT FROM OLD.medios_pago_original
    OR NEW.medios_editado_en           IS DISTINCT FROM OLD.medios_editado_en
    OR NEW.valor_recogido_original     IS DISTINCT FROM OLD.valor_recogido_original
    OR NEW.valor_recogido_editado_en   IS DISTINCT FROM OLD.valor_recogido_editado_en
    OR NEW.es_lejania                  IS DISTINCT FROM OLD.es_lejania
    OR NEW.recargo_aplicado            IS DISTINCT FROM OLD.recargo_aplicado
    OR NEW.recargo_manual_original     IS DISTINCT FROM OLD.recargo_manual_original
    OR NEW.recargo_manual_editado_en   IS DISTINCT FROM OLD.recargo_manual_editado_en
    OR NEW.pago_servicio               IS DISTINCT FROM OLD.pago_servicio
    OR NEW.pago_servicio_original      IS DISTINCT FROM OLD.pago_servicio_original
    OR NEW.pago_servicio_editado_en    IS DISTINCT FROM OLD.pago_servicio_editado_en
    OR NEW.transporte_reconocido       IS DISTINCT FROM OLD.transporte_reconocido
    OR NEW.valor_a_cobrar              IS DISTINCT FROM OLD.valor_a_cobrar
    OR NEW.valor_a_recoger             IS DISTINCT FROM OLD.valor_a_recoger
  ) THEN
    RAISE EXCEPTION 'INGRESO_NO_EDITABLE: una fila de ingreso adicional no se edita en el cuadre. Anula el ingreso (con motivo), regístralo de nuevo y dale «Actualizar cuadre».';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_cuadre_item_ingreso_inmutable() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_cuadre_item_ingreso_inmutable ON public.cuadre_items;
CREATE TRIGGER trg_cuadre_item_ingreso_inmutable
  BEFORE UPDATE ON public.cuadre_items
  FOR EACH ROW WHEN (OLD.es_ingreso_adicional)
  EXECUTE FUNCTION public.fn_cuadre_item_ingreso_inmutable();


-- ── 8. generar_cuadre_tecnico: la de la 204 + ingresos adicionales ──────────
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
           s.valor_total AS svc_valor_total, s.valor_plan AS svc_valor_plan,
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
      AND s.estado <> 'CANCELADO'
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

COMMIT;

-- 🪤 ORDEN: migración → frontend (git push). El backend solo cambia `cuadres-ia.js`
-- (opcional: afina el análisis IA) y no depende del orden; sin él nada se rompe.
--
-- ── Ensayo SIN tocar nada (recomendado antes de aplicar) ────────────────────
-- Esta migración trae COMMIT: un ROLLBACK externo NO la deshace
-- (ops_aplicar_migraciones_vps). Para ensayar, quitarle el COMMIT:
--   sed 's/^COMMIT;$//' migrations/244_ingresos_adicionales_tecnico.sql > /tmp/244_ensayo.sql
--   y correr en psql:  BEGIN; \i /tmp/244_ensayo.sql
--     -- un ingreso de prueba para PRUEBA ORBIT (dc7b6876-a70b-4dfa-950c-63b3bffa4a8b):
--     SELECT public.registrar_ingreso_adicional('dc7b6876-a70b-4dfa-950c-63b3bffa4a8b', 50000,
--              'EFECTIVO', 'ABONO', 'Ensayo migración 244', p_actor_id => 'dc7b6876-a70b-4dfa-950c-63b3bffa4a8b');
--     SELECT public.generar_cuadre_tecnico('dc7b6876-a70b-4dfa-950c-63b3bffa4a8b',
--              (now() AT TIME ZONE 'America/Bogota')::date, (now() AT TIME ZONE 'America/Bogota')::date);
--     -- esperado: efectivo_recibido y dinero_a_entregar suben 50.000; total_ingresos_adicionales = 50000
--     -- y un cuadre de un técnico REAL regenerado da LAS MISMAS cifras que antes (sin ingresos).
--   ROLLBACK;
--
-- ── Verificación post-aplicación ────────────────────────────────────────────
-- SELECT relrowsecurity FROM pg_class WHERE relname = 'tecnico_ingresos_adicionales';   -- t
-- SELECT count(*) FROM public.cuadre_items WHERE es_ingreso_adicional;                    -- 0
-- SELECT proname FROM pg_proc WHERE proname IN ('registrar_ingreso_adicional',
--   'validar_ingreso_adicional','anular_ingreso_adicional','fn_ingresos_adicionales_al_cerrar');  -- 4
-- SELECT tgname FROM pg_trigger WHERE tgname IN ('trg_ingresos_adicionales_al_cerrar',
--   'trg_cuadre_item_ingreso_inmutable');                                                   -- 2
-- Ensayo extra (con ROLLBACK): un ingreso NEQUI en un borrador → cerrar debe fallar con
-- INGRESO_DIGITAL_SIN_VALIDAR; set_cuadre_item_pago_servicio sobre su fila → INGRESO_NO_EDITABLE.
-- SELECT has_table_privilege('orbit_backend', 'public.tecnico_ingresos_adicionales', 'SELECT');  -- t
-- SELECT has_table_privilege('authenticated', 'public.tecnico_ingresos_adicionales', 'INSERT');  -- f
-- Regenerar un BORRADOR cualquiera: mismas cifras (todavía no hay ingresos).
--
-- ── Reversa (solo si no se ha registrado ningún ingreso) ────────────────────
--   BEGIN;
--     DROP TRIGGER IF EXISTS trg_ingresos_adicionales_al_cerrar ON public.cuadres_tecnico;
--     DROP FUNCTION IF EXISTS public.fn_ingresos_adicionales_al_cerrar();
--     DROP TRIGGER IF EXISTS trg_cuadre_item_ingreso_inmutable ON public.cuadre_items;
--     DROP FUNCTION IF EXISTS public.fn_cuadre_item_ingreso_inmutable();
--     DROP FUNCTION IF EXISTS public.nota_ingreso_validado(uuid, uuid);
--     DROP FUNCTION IF EXISTS public.registrar_ingreso_adicional(uuid, numeric, text, text, text, text, uuid, uuid, text, text, uuid, uuid, boolean);
--     DROP FUNCTION IF EXISTS public.validar_ingreso_adicional(uuid, text, uuid);
--     DROP FUNCTION IF EXISTS public.anular_ingreso_adicional(uuid, text, uuid);
--     DROP FUNCTION IF EXISTS public.aplicar_ingreso_adicional(uuid, uuid);
--     -- volver a correr la definición de generar_cuadre_tecnico de la migración 204
--     ALTER TABLE public.cuadre_items DROP COLUMN IF EXISTS ingreso_adicional_id, DROP COLUMN IF EXISTS es_ingreso_adicional;
--     DROP TABLE IF EXISTS public.tecnico_ingresos_adicionales;
--   COMMIT;
--   NOTIFY pgrst, 'reload schema';
