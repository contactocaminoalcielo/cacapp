-- ============================================================================
-- 256 — Orbit Studio: configuración de agentes y diseños
-- Fecha: 2026-12-21
--
-- Orbit Studio (/studio) es el taller donde los agentes de IA diseñan los
-- recordatorios con foto (photobook, altar, postales, portarretrato…) para que
-- producción solo imprima y arme. Esta migración trae ÚNICAMENTE el lugar donde
-- vive lo que se configura en la pantalla:
--
--   clave = 'agentes'  → equipo de agentes (encendido, nivel, dial, instrucciones)
--                        y las reglas generales (aprobación humana, autopiloto)
--   clave = 'disenos'  → el diseño de cada pieza (formato, páginas, estilo,
--                        paleta, tipografía, sangrado…)
--
-- Una fila por clave, valor en jsonb: la forma del diseño va a cambiar mucho
-- mientras se construye el photobook y no vale la pena una columna por ajuste.
-- El frontend fusiona lo guardado con sus valores por defecto, así que un campo
-- nuevo no necesita migración.
--
-- Sin esta tabla la pantalla funciona igual, pero guarda solo en el navegador
-- de quien la usa (y lo dice). No hay motor de generación todavía: nada lee
-- esta tabla aparte de la pantalla.
--
-- Rollback:  DROP TABLE public.studio_config;
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.studio_config (
  clave       text PRIMARY KEY,
  valor       jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,
  CONSTRAINT studio_config_clave CHECK (clave ~ '^[a-z_]{2,40}$')
);

-- Mismo patrón que el resto de tablas internas (ver 254): cerrada a anon,
-- abierta a quien tiene sesión. La pantalla solo la ven ADMIN y COORDINADOR
-- (src/lib/roles.js); aquí no hay datos de clientes ni dinero.
ALTER TABLE public.studio_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.studio_config FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.studio_config TO authenticated;
DROP POLICY IF EXISTS "auth_full" ON public.studio_config;
CREATE POLICY "auth_full" ON public.studio_config FOR ALL TO authenticated USING (true) WITH CHECK (true);

COMMIT;

-- PostgREST guarda en caché el esquema: sin esto la tabla nueva sigue
-- respondiendo "no existe" y la pantalla continuaría guardando en el navegador.
NOTIFY pgrst, 'reload schema';
