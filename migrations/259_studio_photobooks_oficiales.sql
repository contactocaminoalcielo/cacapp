-- Las A y B históricas conservan su valor y sus descargas.
-- Los nuevos trabajos ofrecen B, C y H3. El resultado identifica los diseños disponibles.
BEGIN;

ALTER TABLE public.studio_trabajos DROP CONSTRAINT IF EXISTS studio_trabajos_elegida_check;
ALTER TABLE public.studio_trabajos ADD CONSTRAINT studio_trabajos_elegida_check
  CHECK (elegida IN ('A', 'B', 'C', 'H3'));

-- El portal escribe primero las URL y al final confirma la entrega en servicios.
-- La cola es durable aunque Orbit se reinicie. No se recorren pedidos históricos.
CREATE OR REPLACE FUNCTION public.studio_recibir_photobook()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.estado IN ('CANCELADO','ENTREGADO') OR EXISTS (
    SELECT 1 FROM public.studio_config
     WHERE clave = 'agentes' AND valor #>> '{general,autopiloto}' = 'false'
  ) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.studio_trabajos (servicio_recordatorio_id, pieza, estado, progreso, resultado)
  SELECT sr.id, 'photobook', 'EN_COLA', 'En cola automática', '{"automatico":true}'::jsonb
    FROM public.servicio_recordatorios sr
    JOIN public.recordatorios r ON r.id = sr.recordatorio_id
   WHERE sr.servicio_id = NEW.id AND sr.estado IN ('PENDIENTE','EN_PROCESO')
     AND sr.origen IS DISTINCT FROM 'REMOVIDO'
     AND r.requiere_imagen AND r.solo_nombre IS NOT TRUE
     AND concat_ws(' ', r.nombre, r.nombre_cliente) ~* 'photo[[:space:]]*book|fotolibro|foto aventura|álbum|album'
     AND r.nombre !~* 'memorial|short|video|youtube'
     AND cardinality(sr.imagenes_cliente_urls) = 29
     AND NOT EXISTS (SELECT 1 FROM public.studio_trabajos t WHERE t.servicio_recordatorio_id = sr.id)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Una falla en Studio nunca debe impedir la recepción de la familia.
  RAISE WARNING 'No se pudo encolar el photobook de Studio (SQLSTATE %)', SQLSTATE;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.studio_recibir_photobook() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS studio_photobook_recibido ON public.servicios;
CREATE TRIGGER studio_photobook_recibido AFTER UPDATE OF fecha_imagenes_recibidas ON public.servicios
  FOR EACH ROW WHEN (OLD.fecha_imagenes_recibidas IS NULL AND NEW.fecha_imagenes_recibidas IS NOT NULL)
  EXECUTE FUNCTION public.studio_recibir_photobook();

NOTIFY pgrst, 'reload schema';
COMMIT;
