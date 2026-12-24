-- Una sola vista de Studio para el equipo. La escritura de configuración
-- conserva la política de coordinación de la migración 258.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS studio_lectura ON public.studio_config;
CREATE POLICY studio_lectura ON public.studio_config FOR SELECT TO authenticated
  USING (clave IN ('agentes','disenos') AND (SELECT public.mi_rol()) IN
    ('PRODUCTOR','OPERARIO','COMERCIAL','MENSAJERO'));

-- Los trabajos de Photobook antes eran legibles por cualquier sesión.
DROP POLICY IF EXISTS auth_lee ON public.studio_trabajos;
DROP POLICY IF EXISTS studio_lectura ON public.studio_trabajos;
CREATE POLICY studio_lectura ON public.studio_trabajos FOR SELECT TO authenticated
  USING ((SELECT public.mi_rol()) IN
    ('ADMIN','COORDINADOR','PRODUCTOR','OPERARIO','COMERCIAL','MENSAJERO'));

-- Campo calculado de PostgREST. Cuenta la foto individual una sola vez si
-- también figura en la lista. No expone los enlaces en la cola de lectura.
CREATE OR REPLACE FUNCTION public.studio_cantidad_fotos(public.servicio_recordatorios)
RETURNS integer LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog AS $$
  SELECT greatest(
    cardinality(array_remove(array_remove($1.imagenes_cliente_urls, NULL), '')),
    CASE WHEN nullif($1.imagen_cliente_url, '') IS NULL THEN 0 ELSE 1 END
  )
$$;
REVOKE ALL ON FUNCTION public.studio_cantidad_fotos(public.servicio_recordatorios) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.studio_cantidad_fotos(public.servicio_recordatorios) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
