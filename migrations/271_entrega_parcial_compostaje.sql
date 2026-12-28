-- ============================================================================
-- 271 — Entrega parcial del compostaje individual: recordatorios ahora, planta después
-- ----------------------------------------------------------------------------
-- Cuando la familia recibe los recordatorios antes de que termine el compostaje,
-- el servicio quedaba ENTREGADO (o estacionado en EN_ENTREGA) y se perdía el
-- rastro de la planta. Medido el 28-dic-2026: 6 en ENTREGADO y 11 en EN_ENTREGA
-- con la primera entrega hecha y la mascota todavía en el cubículo.
--
-- No se crea un estado nuevo: `servicios.estado` sigue siendo la etapa. Se crean
--   · servicios.entrega_parcial_en — cuándo fue la (última) entrega parcial.
--     NULL = nunca hubo. Se conserva después del cierre final: es historia.
--   · entregas.es_parcial — esa fila entregó recordatorios, no cerró el servicio.
-- Un servicio puede tener ahora MÁS DE UNA fila en `entregas`.
--
-- La regla va en la base porque hay varios caminos a ENTREGADO (app del
-- mensajero, Tablero, teléfonos con una versión vieja de Orbit). Un compostaje
-- individual que pasa a ENTREGADO con la mascota en el cubículo y sin ninguna
-- planta LISTA vuelve a EN_PRODUCCION y queda marcado. Si la planta ya está
-- lista, cierra normal aunque nadie haya liberado el cubículo.
--
-- Al no llegar a ENTREGADO no se disparan la encuesta, la condolencia ni la
-- oferta posterior: salen con la entrega final. El aviso para elegir la planta
-- sí sale, porque excluye ENTREGADO.
--
-- Aplicada en producción el 28-dic-2026 con el número 260, que ya estaba tomado en
-- main: por eso los comentarios de las columnas en la base dicen «migr. 260».
--
-- El archivo NO corrige los servicios que ya están así: eso va aparte, revisado.
-- Trae su propio BEGIN/COMMIT: para ensayar, quitarle el COMMIT a una copia.
-- Orden: migración ANTES que el frontend (Producción y TecnicoApp leen la columna).
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

ALTER TABLE public.servicios ADD COLUMN IF NOT EXISTS entrega_parcial_en timestamptz;
ALTER TABLE public.entregas  ADD COLUMN IF NOT EXISTS es_parcial boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.servicios.entrega_parcial_en IS
  'Compostaje individual: cuándo se entregaron los recordatorios con la planta aún pendiente (migr. 271). NULL = no hubo entrega parcial.';
COMMENT ON COLUMN public.entregas.es_parcial IS
  'Entregó los recordatorios pero no cerró el servicio: falta la planta (migr. 271).';

-- ── La pregunta, en un solo sitio (también la usa el modal de entrega) ───────
CREATE OR REPLACE FUNCTION public.fn_compostaje_sin_terminar(p_servicio uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
           SELECT 1
             FROM public.servicios s
             JOIN public.planes p ON p.id = s.plan_id
             JOIN public.lotes_tenjo_items i ON i.servicio_id = s.id
            WHERE s.id = p_servicio
              AND p.tipo_proceso = 'COMPOSTAJE_INDIVIDUAL'
              AND i.cubiculo_id IS NOT NULL
              AND i.cubiculo_liberado_en IS NULL
              AND i.estado NOT IN ('RETIRADO_DEL_LOTE', 'NO_EJECUTADO'))
     AND NOT EXISTS (
           SELECT 1
             FROM public.servicio_recordatorios sr
             JOIN public.recordatorios r ON r.id = sr.recordatorio_id
            WHERE sr.servicio_id = p_servicio
              AND r.nombre = 'Planta compostaje'
              AND COALESCE(sr.origen, '') <> 'REMOVIDO'
              AND sr.estado IN ('LISTO', 'ENTREGADO'));
$$;
REVOKE ALL ON FUNCTION public.fn_compostaje_sin_terminar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_compostaje_sin_terminar(uuid) TO authenticated, service_role, orbit_backend;

-- ── ENTREGADO antes de tiempo → entrega parcial ─────────────────────────────
-- El nombre lo pone después de las guardias (00, 00b) y antes de
-- trg_sellar_fecha_entrega_real, que no debe sellar una entrega parcial.
CREATE OR REPLACE FUNCTION public.fn_entrega_parcial_compostaje()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF public.fn_compostaje_sin_terminar(NEW.id) THEN
    NEW.estado               := 'EN_PRODUCCION';
    NEW.entrega_parcial_en   := now();
    -- El plazo de los recordatorios se cumplió; el de la planta lo abre la
    -- salida del cubículo (fn_recalcular_limite_compostaje).
    NEW.fecha_limite_entrega := NULL;
    -- Para que la planta selle su propio «Listo».
    NEW.fecha_listo          := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_00c_entrega_parcial_compostaje ON public.servicios;
CREATE TRIGGER trg_00c_entrega_parcial_compostaje
  BEFORE UPDATE OF estado ON public.servicios
  FOR EACH ROW
  WHEN (NEW.estado = 'ENTREGADO' AND OLD.estado IS DISTINCT FROM 'ENTREGADO')
  EXECUTE FUNCTION public.fn_entrega_parcial_compostaje();

-- ── Lo que se entregó en esa visita ─────────────────────────────────────────
-- Espejo de las migraciones 173 y 195, que solo actúan al llegar a ENTREGADO.
CREATE OR REPLACE FUNCTION public.fn_registrar_entrega_parcial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.servicio_recordatorios sr
     SET estado = 'ENTREGADO'
    FROM public.recordatorios r
   WHERE r.id = sr.recordatorio_id
     AND sr.servicio_id = NEW.id
     AND sr.estado = 'LISTO'
     AND COALESCE(sr.origen, '') <> 'REMOVIDO'
     AND r.categoria IS DISTINCT FROM 'digital';

  -- EN_CAMINO se marca pero no se cierra: la cierra el mensajero con su cobro.
  UPDATE public.entregas
     SET es_parcial = true,
         notas = CASE WHEN estado IN ('DISPONIBLE', 'ASIGNADA')
                      THEN concat_ws(E'\n', NULLIF(notas, ''),
                             'Cerrada sola: la entrega parcial se marcó por fuera de la app de entregas.')
                      ELSE notas END,
         fecha_realizada = CASE WHEN estado IN ('DISPONIBLE', 'ASIGNADA')
                                THEN COALESCE(fecha_realizada, (NEW.entrega_parcial_en AT TIME ZONE 'America/Bogota')::date)
                                ELSE fecha_realizada END,
         estado = CASE WHEN estado IN ('DISPONIBLE', 'ASIGNADA') THEN 'ENTREGADA' ELSE estado END
   WHERE servicio_id = NEW.id
     AND NOT es_parcial
     AND estado IN ('DISPONIBLE', 'ASIGNADA', 'EN_CAMINO', 'ENTREGADA');

  INSERT INTO public.novedades_servicio (servicio_id, tipo_novedad, descripcion)
  VALUES (NEW.id, 'NOTA',
    'ENTREGA PARCIAL (' || to_char(NEW.entrega_parcial_en AT TIME ZONE 'America/Bogota', 'DD/MM/YYYY')
    || '): se entregaron los recordatorios. Falta la planta: el servicio sigue abierto hasta la entrega final.'
    || CASE WHEN OLD.fecha_limite_entrega IS NOT NULL
            THEN ' Plazo que tenían los recordatorios: ' || to_char(OLD.fecha_limite_entrega, 'DD/MM/YYYY') || '.'
            ELSE '' END);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_registrar_entrega_parcial() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_registrar_entrega_parcial ON public.servicios;
CREATE TRIGGER trg_registrar_entrega_parcial
  AFTER UPDATE ON public.servicios
  FOR EACH ROW
  WHEN (NEW.entrega_parcial_en IS NOT NULL
        AND NEW.entrega_parcial_en IS DISTINCT FROM OLD.entrega_parcial_en)
  EXECUTE FUNCTION public.fn_registrar_entrega_parcial();

-- ── El plazo: tras la parcial, manda la salida del cubículo ─────────────────
CREATE OR REPLACE FUNCTION public.fn_compostaje_espera_salida(p_servicio uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(p.tipo_proceso = 'COMPOSTAJE_INDIVIDUAL'
                  AND (s.recordatorios_anticipados IS NOT TRUE
                       OR s.entrega_parcial_en IS NOT NULL), false)
    FROM public.servicios s
    JOIN public.planes p ON p.id = s.plan_id
   WHERE s.id = p_servicio;
$$;

-- Igual que la 219, salvo la condición de entrega_parcial_en: con los
-- recordatorios ya entregados, la marca «anticipados» no reabre un plazo.
CREATE OR REPLACE FUNCTION public.fn_anticipados_recalcula_limite()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_dias   integer;
  v_tipo   text;
  v_salida date;
BEGIN
  IF NEW.recordatorios_anticipados IS NOT DISTINCT FROM OLD.recordatorios_anticipados
     OR OLD.fecha_imagenes_recibidas IS NULL
     OR OLD.entrega_parcial_en IS NOT NULL
     OR NEW.estado IN ('ENTREGADO', 'CANCELADO') THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(dias_entrega_prometidos, 8), tipo_proceso
    INTO v_dias, v_tipo
    FROM public.planes WHERE id = NEW.plan_id;

  IF v_tipo IS DISTINCT FROM 'COMPOSTAJE_INDIVIDUAL' THEN
    RETURN NEW;
  END IF;

  IF NEW.recordatorios_anticipados IS TRUE THEN
    NEW.fecha_limite_entrega := public.fn_sumar_dias_habiles(public.fn_hoy_bogota(), v_dias);
  ELSE
    SELECT max(cubiculo_salida) INTO v_salida
      FROM public.lotes_tenjo_items
     WHERE servicio_id = NEW.id AND cubiculo_salida IS NOT NULL;
    NEW.fecha_limite_entrega := CASE WHEN v_salida IS NULL THEN NULL
                                     ELSE public.fn_sumar_dias_habiles(v_salida, v_dias) END;
  END IF;

  RETURN NEW;
END;
$$;

-- ── v_kanban: la misma vista viva + entrega_parcial_en al final ─────────────
CREATE OR REPLACE VIEW public.v_kanban WITH (security_invoker = true) AS
 SELECT s.id AS servicio_id,
    s.estado,
    s.fecha_ingreso,
    s.fecha_limite_entrega,
    s.fecha_imagenes_recibidas,
    CURRENT_DATE - s.fecha_ingreso AS dias_en_sistema,
        CASE
            WHEN s.estado::text = 'ENTREGADO'::text AND s.fecha_entrega_real IS NOT NULL THEN fn_dias_habiles_entre(s.fecha_entrega_real, s.fecha_limite_entrega)
            ELSE fn_dias_habiles_hasta(s.fecha_limite_entrega)
        END AS dias_para_vencer,
    m.nombre AS mascota,
    e.nombre AS especie,
    m.raza,
    (c.nombre::text || ' '::text) || c.apellido::text AS cliente,
    c.whatsapp AS cliente_wa,
    c.id_cliente,
    p.nombre AS plan,
    p.tipo_proceso,
    p.categoria AS plan_categoria,
    f.nombre AS flujo,
    s.tipo_acompanamiento,
    s.canal_entrada,
    a.nombre AS aliado_origen,
    a.vip AS aliado_vip,
    s.coordinador_id,
    s.tecnico_id,
    s.valor_total,
    s.valor_pagado,
    s.valor_total - s.valor_pagado AS saldo_pendiente,
    s.estado_pago,
    s.tipo_cliente,
    count(sr.id) FILTER (WHERE sr.origen::text <> 'REMOVIDO'::text AND sr.estado::text <> 'NA'::text) AS total_items,
    count(sr.id) FILTER (WHERE (sr.estado::text = ANY (ARRAY['LISTO'::character varying::text, 'ENTREGADO'::character varying::text])) AND sr.origen::text <> 'REMOVIDO'::text) AS items_listos,
    s.imagenes_solicitadas,
    s.notas,
    p.codigo AS codigo_plan,
    s.comentarios_cliente,
    s.recordatorios_anticipados,
    s.fecha_codigo_enviado,
        CASE
            WHEN s.fecha_codigo_enviado IS NOT NULL AND s.fecha_imagenes_recibidas IS NULL AND fn_dias_habiles_hasta(s.fecha_codigo_enviado) <= '-3'::integer THEN true
            ELSE false
        END AS alerta_fotos_pendientes,
    s.fecha_entrega_real,
    s.entrega_parcial_en
   FROM servicios s
     JOIN mascotas m ON s.mascota_id = m.id_mascota
     JOIN clientes c ON m.cliente_id = c.id_cliente
     LEFT JOIN especies e ON m.especie_id = e.id
     LEFT JOIN planes p ON s.plan_id = p.id
     LEFT JOIN flujos_proceso f ON s.flujo_id = f.id
     LEFT JOIN aliados a ON s.aliado_origen_id = a.id_aliado
     LEFT JOIN servicio_recordatorios sr ON sr.servicio_id = s.id
  WHERE s.estado::text <> 'CANCELADO'::text
  GROUP BY s.id, m.nombre, m.raza, e.nombre, c.nombre, c.apellido, c.whatsapp, c.id_cliente, p.nombre, p.tipo_proceso, p.categoria, p.codigo, f.nombre, a.nombre, a.vip;

NOTIFY pgrst, 'reload schema';

COMMIT;
