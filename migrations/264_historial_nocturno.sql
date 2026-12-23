-- Una fila por pieza y noche de Bogotá. Los nombres y enlaces se leen del pedido.
BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS public.historial_nocturno (
  noche date NOT NULL,
  servicio_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('VIDEO','SHORT','MEMORIAL')),
  resultado text NOT NULL CHECK (resultado IN ('publicado','fallo','revision','privado','verificar')),
  momento timestamptz NOT NULL,
  motivo varchar(32) NOT NULL,
  motor text CHECK (motor IS NULL OR motor ~ '^[a-f0-9]{64}$'),
  corte uuid,
  reconstruido boolean NOT NULL DEFAULT false,
  PRIMARY KEY(noche,servicio_id,tipo)
);
CREATE INDEX IF NOT EXISTS historial_nocturno_pieza ON public.historial_nocturno(servicio_id,tipo,noche DESC);
ALTER TABLE public.historial_nocturno ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.historial_nocturno FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.historial_nocturno TO orbit_backend;
DROP POLICY IF EXISTS historial_consulta ON public.historial_nocturno;
CREATE POLICY historial_consulta ON public.historial_nocturno FOR SELECT TO orbit_backend USING (true);
DROP POLICY IF EXISTS historial_cierre ON public.historial_nocturno;
CREATE POLICY historial_cierre ON public.historial_nocturno FOR INSERT TO orbit_backend WITH CHECK (true);
COMMIT;
