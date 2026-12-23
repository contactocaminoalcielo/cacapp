-- El código de acceso solo habilita el formulario. El backend reserva los nombres
-- después de recibir la decisión y consume la reserva en la transacción final.
BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE IF NOT EXISTS public.permiso_carga_digital (
  servicio_id uuid PRIMARY KEY REFERENCES public.servicios(id) ON DELETE CASCADE,
  cliente_id uuid,
  pase uuid NOT NULL,
  creado timestamptz NOT NULL DEFAULT now(),
  decision jsonb NOT NULL,
  archivos jsonb NOT NULL
);
ALTER TABLE public.permiso_carga_digital ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.permiso_carga_digital FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.permiso_carga_digital TO orbit_backend;
DROP POLICY IF EXISTS carga_backend ON public.permiso_carga_digital;
CREATE POLICY carga_backend ON public.permiso_carga_digital TO orbit_backend USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.carga_digital_permitida(ruta text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  p text[] := string_to_array(ruta,'/');
  servicio uuid;
  item uuid;
BEGIN
  -- Los otros portales y las ofertas conservan sus propias políticas.
  IF p[1] IN ('compra-web','restos-calcicos') OR p[2] LIKE 'oferta-%' THEN RETURN true; END IF;
  IF cardinality(p)<>3 THEN RETURN false; END IF;
  BEGIN
    servicio := p[1]::uuid;
    item := p[2]::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RETURN false;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM public.servicio_recordatorios r
    JOIN public.config_operativa c ON c.modulo='DIGITALES' AND c.clave='recordatorios_tipo'
    WHERE r.id=item AND r.servicio_id=servicio AND
      r.recordatorio_id::text IN (c.valor->>'MEMORIAL',c.valor->>'VIDEO',c.valor->>'SHORT')
  ) THEN RETURN true; END IF;
  RETURN p[3] ~ '^[0-9a-f-]{36}[.](jpg|png|webp|heic)$' AND EXISTS (
    SELECT 1 FROM public.permiso_carga_digital g JOIN public.servicios s ON s.id=g.servicio_id
    WHERE g.servicio_id=servicio AND s.fecha_imagenes_recibidas IS NULL
      AND g.creado>now()-interval '2 hours'
      AND (g.archivos->p[2]) ? split_part(p[3],'.',1)
      AND NOT EXISTS (SELECT 1 FROM public.autorizaciones_datos a
        WHERE a.accion='REVOCA' AND a.created_at>=g.creado
          AND (a.servicio_id=servicio OR (a.servicio_id IS NULL AND a.cliente_id=g.cliente_id)))
  );
END $$;
REVOKE ALL ON FUNCTION public.carga_digital_permitida(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.carga_digital_permitida(text) TO anon, authenticated;
-- Instalar tras el portal actualizado. Restrictiva, no da permisos adicionales.
DROP POLICY IF EXISTS exigir_permiso_digital ON storage.objects;
CREATE POLICY exigir_permiso_digital ON storage.objects AS RESTRICTIVE FOR INSERT TO anon
  WITH CHECK (bucket_id <> 'fotos-clientes' OR public.carga_digital_permitida(name));
COMMIT;
