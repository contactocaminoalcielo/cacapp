-- 272 — Orbit Studio: PRODUCTOR gestiona el taller igual que coordinación.
-- Pedido de David (28-dic-2026): Studio es para todos los productores y los
-- administradores. La pantalla (src/lib/roles.js) y el servidor
-- (orbit-backend/src/studio-permisos.js) usan la misma regla; aquí se abre la
-- escritura de studio_config (Agentes y Diseños), que guarda el navegador.
-- mi_rol() solo reconoce personal activo. Los demás roles siguen en consulta.
--
-- Rollback:  DROP POLICY studio_produccion ON public.studio_config;
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS studio_produccion ON public.studio_config;
CREATE POLICY studio_produccion ON public.studio_config FOR ALL TO authenticated
  USING ((SELECT public.mi_rol()) = 'PRODUCTOR')
  WITH CHECK ((SELECT public.mi_rol()) = 'PRODUCTOR');

COMMIT;
