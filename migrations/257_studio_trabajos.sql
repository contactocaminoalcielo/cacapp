-- ============================================================================
-- 257 — Orbit Studio: trabajos de generación (photobook)
-- Fecha: 2026-12-21
--
-- Pedido de David: Orbit recibe las fotos que el cliente eligió para su
-- photobook y entrega el PDF listo para imprimir, con las fotos ya acomodadas y
-- mejoradas, en DOS versiones para escoger la que mejor quedó.
--
-- Cada vez que alguien pulsa «Generar» en Studio › Cola nace una fila aquí. El
-- backend (orbit-backend/src/photobook/) la va llenando: estado, en qué paso va
-- y, al terminar, qué quedó en cada versión (plan de páginas, avisos, fotos que
-- sobraron). Los PDF NO viven en la base: quedan en el disco del backend
-- (STUDIO_DATA_DIR/<id>/) y se piden por /studio/photobook/:id/archivo/:nombre.
--
-- Quién escribe: SOLO el backend (se conecta como postgres). La pantalla lee
-- esta tabla directo, por eso `authenticated` tiene únicamente SELECT.
--
-- Rollback:  DROP TABLE public.studio_trabajos;
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.studio_trabajos (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_recordatorio_id  uuid NOT NULL REFERENCES public.servicio_recordatorios(id) ON DELETE CASCADE,
  pieza                     text NOT NULL DEFAULT 'photobook',
  estado                    text NOT NULL DEFAULT 'EN_COLA'
                            CHECK (estado IN ('EN_COLA', 'GENERANDO', 'LISTO', 'ERROR')),
  progreso                  text,
  error                     text,
  resultado                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  elegida                   text CHECK (elegida IN ('A', 'B')),
  elegida_por               uuid REFERENCES public.personal(id),
  elegida_at                timestamptz,
  creado_por                uuid REFERENCES public.personal(id),
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

-- La pantalla pide «el último trabajo de cada ítem».
CREATE INDEX IF NOT EXISTS studio_trabajos_sr_idx
  ON public.studio_trabajos (servicio_recordatorio_id, created_at DESC);

-- Un solo trabajo vivo por ítem: dos clics seguidos no generan dos veces.
CREATE UNIQUE INDEX IF NOT EXISTS studio_trabajos_uno_vivo
  ON public.studio_trabajos (servicio_recordatorio_id)
  WHERE estado IN ('EN_COLA', 'GENERANDO');

ALTER TABLE public.studio_trabajos ENABLE ROW LEVEL SECURITY;
-- En Supabase toda tabla nueva nace con todos los permisos para `authenticated`
-- (privilegios por defecto): se quitan y se deja solo la lectura.
REVOKE ALL ON public.studio_trabajos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.studio_trabajos TO authenticated;
DROP POLICY IF EXISTS "auth_lee" ON public.studio_trabajos;
CREATE POLICY "auth_lee" ON public.studio_trabajos FOR SELECT TO authenticated USING (true);

COMMIT;

NOTIFY pgrst, 'reload schema';
