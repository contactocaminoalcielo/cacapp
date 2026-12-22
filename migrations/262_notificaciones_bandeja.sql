-- Para instalaciones en servicio, ejecutar fuera de una transacción con
-- CREATE INDEX CONCURRENTLY IF NOT EXISTS. Ya aplicado así en producción.
CREATE INDEX IF NOT EXISTS ix_orbit_notificaciones_bandeja
  ON public.notificaciones (para_personal_id, leido, created_at DESC);
