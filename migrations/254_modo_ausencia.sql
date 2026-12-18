-- ============================================================================
-- 254 — Modo ausencia (vacaciones / cierres programados)
-- Fecha: 2026-12-18
--
-- Un periodo de ausencia se define UNA vez (Configuración → Ausencias) y todo
-- lo demás se gobierna por fechas, sin interruptores que haya que acordarse de
-- volver a prender:
--
--   · Sus días entran a `festivos` (marcados con `ausencia_id`), así que TODAS
--     las funciones de días hábiles los saltan: plazos de entrega, seguimientos
--     y los jobs que ya se callan en festivo. Al pasar la fecha, vuelven solos.
--   · A los servicios en curso se les corre `fecha_limite_entrega` los días
--     hábiles que la ausencia les quita (una vez, al crear el periodo).
--   · El backend lee esta tabla para: el banner de los portales, bloquear la
--     agenda de visitas y que el agente de familias conteste con mensaje fijo.
--
-- Lo que NO para: la toma de servicios. Por eso el mensaje del agente lleva el
-- número de servicios.
--
-- Rollback:
--   DROP TABLE public.ausencia_avisos_wa; DROP TABLE public.ausencias CASCADE;
--   ALTER TABLE public.festivos DROP COLUMN ausencia_id;
--   (los plazos ya corridos no se devuelven solos)
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.ausencias (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre             text NOT NULL,                 -- interno: "Vacaciones fin de año"
  desde              date NOT NULL,                 -- primer día SIN operar
  hasta              date NOT NULL,                 -- último día SIN operar
  aviso_desde        date NOT NULL,                 -- desde cuándo se anuncia en los portales
  texto_banner       text,                          -- NULL = texto por defecto del backend
  mensaje_agente     text,                          -- NULL = texto por defecto del backend
  telefono_servicios text,                          -- a dónde escribir/llamar por un servicio nuevo
  agentes            text[] NOT NULL DEFAULT ARRAY['FAMILIAS'],  -- claves de agente_wa que entran en ausencia
  activo             boolean NOT NULL DEFAULT true,
  plazos_corridos    integer,                       -- servicios a los que se les corrió el plazo
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         uuid,
  CONSTRAINT ausencias_rango CHECK (hasta >= desde AND aviso_desde <= desde),
  CONSTRAINT ausencias_largo CHECK (hasta - desde <= 60)
);

ALTER TABLE public.ausencias ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ausencias FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ausencias TO authenticated;
DROP POLICY IF EXISTS "auth_full" ON public.ausencias;
CREATE POLICY "auth_full" ON public.ausencias FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Los días de la ausencia viven en `festivos`: es la tabla que ya leen todas
-- las funciones SQL, los jobs y el frontend. Se marcan para poder retirarlos.
ALTER TABLE public.festivos
  ADD COLUMN IF NOT EXISTS ausencia_id uuid REFERENCES public.ausencias(id) ON DELETE CASCADE;

-- A quién ya se le mandó el mensaje de ausencia (para no repetirlo en cada mensaje).
CREATE TABLE IF NOT EXISTS public.ausencia_avisos_wa (
  ausencia_id     uuid NOT NULL REFERENCES public.ausencias(id) ON DELETE CASCADE,
  contacto        text NOT NULL,
  phone_number_id text NOT NULL,
  enviado_en      timestamptz NOT NULL DEFAULT now(),
  veces           integer NOT NULL DEFAULT 1,
  PRIMARY KEY (ausencia_id, contacto, phone_number_id)
);
ALTER TABLE public.ausencia_avisos_wa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ausencia_avisos_wa FROM PUBLIC, anon;
GRANT SELECT ON public.ausencia_avisos_wa TO authenticated;
DROP POLICY IF EXISTS "auth_lee" ON public.ausencia_avisos_wa;
CREATE POLICY "auth_lee" ON public.ausencia_avisos_wa FOR SELECT TO authenticated USING (true);

-- ── Sincroniza festivos y corre plazos ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_ausencia_sincronizar()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $func$
DECLARE
  v_n integer;
BEGIN
  -- Los días que esta ausencia había puesto se retiran y se vuelven a poner:
  -- cubre el cambio de fechas y el apagado. Un festivo real que caiga dentro
  -- del rango no es nuestro (ausencia_id NULL) y no se toca.
  DELETE FROM public.festivos WHERE ausencia_id = NEW.id;

  IF NEW.activo THEN
    INSERT INTO public.festivos (fecha, nombre, ausencia_id)
    SELECT d::date, 'Ausencia: ' || NEW.nombre, NEW.id
      FROM generate_series(NEW.desde, NEW.hasta, interval '1 day') d
    ON CONFLICT (fecha) DO NOTHING;
  END IF;

  -- Plazos de los servicios en curso: solo al crear. Cada servicio pierde los
  -- días hábiles de la ausencia que caen antes de su fecha límite, y esos se
  -- le devuelven después (fn_sumar_dias_habiles ya salta el periodo).
  IF TG_OP = 'INSERT' AND NEW.activo THEN
    WITH perdidos AS (
      SELECT s.id, count(*)::int AS n
        FROM public.servicios s
        JOIN public.festivos f
          ON f.ausencia_id = NEW.id
         AND f.fecha <= s.fecha_limite_entrega
         AND f.fecha >  public.fn_hoy_bogota()
         AND extract(isodow FROM f.fecha) < 6
       WHERE s.fecha_limite_entrega >= NEW.desde
         AND s.estado NOT IN ('ENTREGADO', 'CANCELADO')
       GROUP BY s.id
    ), corridos AS (
      UPDATE public.servicios s
         SET fecha_limite_entrega = public.fn_sumar_dias_habiles(s.fecha_limite_entrega, p.n)
        FROM perdidos p
       WHERE s.id = p.id
      RETURNING 1
    )
    SELECT count(*) INTO v_n FROM corridos;
    UPDATE public.ausencias SET plazos_corridos = v_n WHERE id = NEW.id;
  END IF;

  RETURN NULL;
END;
$func$;

DROP TRIGGER IF EXISTS trg_ausencia_sincronizar ON public.ausencias;
CREATE TRIGGER trg_ausencia_sincronizar
  AFTER INSERT OR UPDATE OF desde, hasta, activo, nombre ON public.ausencias
  FOR EACH ROW EXECUTE FUNCTION public.fn_ausencia_sincronizar();

COMMIT;
