-- No lee pedidos antiguos. Sólo se anotan entregas posteriores a la activación.
BEGIN;
SET LOCAL lock_timeout='4s';
CREATE TABLE public.studio_noche (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 desde timestamptz, pausa boolean NOT NULL DEFAULT false,
 cambiado_por uuid, actualizado_en timestamptz NOT NULL DEFAULT now(),
 pulso_api timestamptz, pulso_taller timestamptz, incidencia text,
 sincronizado_en timestamptz, servicio_actual uuid
);
INSERT INTO public.studio_noche DEFAULT VALUES;
CREATE TABLE public.studio_noche_recepciones (
 servicio_id uuid PRIMARY KEY, fecha timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX studio_noche_fecha ON public.studio_noche_recepciones(fecha);
CREATE FUNCTION public.studio_nocturno_al_recibir() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.fecha_imagenes_recibidas IS NOT NULL AND (TG_OP='INSERT' OR OLD.fecha_imagenes_recibidas IS NULL)
    AND EXISTS(SELECT 1 FROM public.studio_noche WHERE desde<=clock_timestamp())
 THEN
   INSERT INTO public.studio_noche_recepciones(servicio_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.studio_nocturno_al_recibir() FROM PUBLIC;
CREATE TRIGGER studio_recepcion AFTER INSERT OR UPDATE OF fecha_imagenes_recibidas
 ON public.servicios FOR EACH ROW EXECUTE FUNCTION public.studio_nocturno_al_recibir();

CREATE TABLE public.studio_noche_piezas (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 servicio_id uuid NOT NULL, origen text NOT NULL DEFAULT 'servicio' CHECK(origen IN ('servicio','compra')),
 tipo text NOT NULL, item_id text NOT NULL,
 fecha timestamptz NOT NULL, creado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
 iniciado_en timestamptz, actualizado_en timestamptz NOT NULL DEFAULT clock_timestamp(),
 estado text NOT NULL CHECK (estado IN ('COLA','EN_CURSO','ESPERA','LISTO','PUBLICADO','REVISION','PENDIENTE','ERROR')),
 fase text NOT NULL CHECK(fase IN ('GENERAR','PUBLICAR')),
 agente text NOT NULL, motivo text NOT NULL, enlace text, datos jsonb NOT NULL DEFAULT '{}',
 continuar boolean NOT NULL DEFAULT false, actor uuid,
 UNIQUE(servicio_id,tipo,item_id)
);
-- La reserva de un motor externo en ESPERA sigue contando aunque se libere flock.
CREATE UNIQUE INDEX studio_noche_un_solo_turno ON public.studio_noche_piezas((true))
 WHERE estado IN ('EN_CURSO','ESPERA');
CREATE INDEX studio_noche_pendientes ON public.studio_noche_piezas(fecha,servicio_id)
 WHERE estado IN ('COLA','EN_CURSO','ESPERA');
CREATE INDEX studio_noche_recientes ON public.studio_noche_piezas(actualizado_en DESC);
CREATE TABLE public.studio_noche_eventos (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, pieza_id uuid REFERENCES public.studio_noche_piezas(id),
 fecha timestamptz NOT NULL DEFAULT clock_timestamp(), agente text NOT NULL, estado text NOT NULL,
 fase text NOT NULL, motivo text NOT NULL, actor uuid
);
CREATE INDEX studio_noche_traza ON public.studio_noche_eventos(pieza_id,id DESC);
CREATE FUNCTION public.studio_nocturno_evento() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' OR (OLD.estado,OLD.fase,OLD.agente,OLD.motivo) IS DISTINCT FROM
                      (NEW.estado,NEW.fase,NEW.agente,NEW.motivo) THEN
   INSERT INTO public.studio_noche_eventos(pieza_id,agente,estado,fase,motivo,actor)
     VALUES(NEW.id,NEW.agente,NEW.estado,NEW.fase,NEW.motivo,NEW.actor);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.studio_nocturno_evento() FROM PUBLIC;
CREATE TRIGGER studio_noche_traza AFTER INSERT OR UPDATE ON public.studio_noche_piezas
 FOR EACH ROW EXECUTE FUNCTION public.studio_nocturno_evento();

-- Las versiones reservadas aún no son intentos de pago. Se cuenta el momento
-- en que se inicia el intento y se conservan los cargos previos a esta migración.
ALTER TABLE public.arte_versiones ADD COLUMN intento_en timestamptz;
ALTER TABLE public.arte_versiones DROP CONSTRAINT arte_versiones_estado_check,
 ADD CONSTRAINT arte_versiones_estado_check CHECK (estado IN
 ('EN_COLA','GENERANDO','BORRADOR','SELECCIONADO','APROBADO','DESCARTADO','ERROR'));
CREATE UNIQUE INDEX arte_una_reserva ON public.arte_versiones
 ((servicio_item_id IS NULL),coalesce(servicio_item_id,compra_item_id))
 WHERE estado IN ('EN_COLA','GENERANDO');
-- Sólo una carga privada de compra manual necesita guardarse hasta su turno.
-- Nunca se guarda la sesión de usuario ni una URL firmada.
CREATE TABLE public.studio_noche_fuentes (
 version_id uuid PRIMARY KEY REFERENCES public.arte_versiones(id), foto bytea NOT NULL
);
DO $seguridad$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['studio_noche','studio_noche_recepciones','studio_noche_piezas','studio_noche_eventos','studio_noche_fuentes'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,orbit_backend',t);
  EXECUTE format('GRANT SELECT ON public.%I TO orbit_backend',t);
  EXECUTE format('CREATE POLICY noche_backend ON public.%I TO orbit_backend USING (true) WITH CHECK(true)',t);
 END LOOP;
END $seguridad$;
GRANT UPDATE ON public.studio_noche TO orbit_backend;
GRANT INSERT,UPDATE ON public.studio_noche_piezas TO orbit_backend;
GRANT INSERT ON public.studio_noche_eventos TO orbit_backend;
GRANT INSERT,DELETE ON public.studio_noche_fuentes TO orbit_backend;
COMMIT;
