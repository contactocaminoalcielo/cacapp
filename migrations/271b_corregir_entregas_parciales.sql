-- ============================================================================
-- 271b — Corrige los 17 compostajes que recibieron los recordatorios y quedaron
-- en ENTREGADO (6) o estacionados en EN_ENTREGA (11) con la planta pendiente.
-- Lista revisada el 28-dic-2026. REQUIERE la 271. Solo correr con el visto bueno
-- de David. Los ids van escritos a propósito: no arrastra casos nuevos.
-- Si alguno cambió desde la revisión (ya cerró, salió del cubículo, su entrega no
-- está hecha), se lo salta y lo dice. Se puede correr dos veces.
-- No envía ni borra encuestas: las que ya existen se quedan.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

CREATE TEMP TABLE _casos ON COMMIT DROP AS
SELECT s.id, e.fecha_realizada, s.estado AS antes
  FROM public.servicios s
  JOIN LATERAL (SELECT max(x.fecha_realizada) AS fecha_realizada
                  FROM public.entregas x
                 WHERE x.servicio_id = s.id AND x.estado = 'ENTREGADA') e ON e.fecha_realizada IS NOT NULL
 WHERE s.id IN (
  '043da9d1-a2f3-4ca3-95f4-1f708bbe3cd5','bbd2c5cc-37a1-4970-a5e2-cf52cb42ed74',
  'a6489d5f-0253-4821-94c8-3935c2706fec','9a3631fd-0373-4fb4-b1d5-a56128d28989',
  '6aedcbd2-8606-4c00-aa51-58c63bab2ebe','9340e0e4-947d-4528-887b-a0b19fecc9e7',
  '60e78b4b-caea-43d6-a315-dc6d3203fb13','ff251fcf-1c75-4b46-a768-bc98f649175b',
  '7d8df317-2656-408c-929e-804ea495c3ef','0363677f-f3b8-4a6c-b4eb-2c06bc9a86e0',
  'aebec964-2900-4b5b-9bd6-3449350df18c','fc7e0e2d-eab0-4fac-87bd-ea625af7f665',
  '1a4ae771-dab1-4771-8e8f-435c96608fe7','8d570c26-d8f9-42f3-a912-e334d5d1b4b3',
  'ff98543c-f015-4fdb-b759-13eedb3de5ad','907e5595-d49a-4962-8273-4b24df846e9b',
  '56605ab3-82f8-4ea3-98f1-64831bac4b9f')
   AND s.estado IN ('ENTREGADO', 'EN_ENTREGA')
   AND s.entrega_parcial_en IS NULL
   AND public.fn_compostaje_sin_terminar(s.id)
   AND NOT EXISTS (SELECT 1 FROM public.entregas x
                    WHERE x.servicio_id = s.id AND x.estado IN ('DISPONIBLE', 'ASIGNADA', 'EN_CAMINO'));

-- Lo que hoy está LISTO pudo quedar listo DESPUÉS de esa entrega: no se da por
-- entregado, se deja como está para la entrega final.
CREATE TEMP TABLE _listos ON COMMIT DROP AS
SELECT sr.id FROM public.servicio_recordatorios sr JOIN _casos c ON c.id = sr.servicio_id
 WHERE sr.estado = 'LISTO';

UPDATE public.servicios s
   SET estado = 'EN_PRODUCCION',
       entrega_parcial_en = (c.fecha_realizada + time '12:00') AT TIME ZONE 'America/Bogota',
       fecha_limite_entrega = NULL,
       fecha_entrega_real = NULL,
       fecha_listo = NULL
  FROM _casos c
 WHERE s.id = c.id;

UPDATE public.servicio_recordatorios sr SET estado = 'LISTO'
  FROM _listos l WHERE l.id = sr.id AND sr.estado <> 'LISTO';

SELECT count(*) AS corregidos, 17 - count(*) AS saltados,
       count(*) FILTER (WHERE antes = 'ENTREGADO') AS estaban_entregados
  FROM _casos;

COMMIT;
