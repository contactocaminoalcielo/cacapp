-- Artes de Producción. La imagen de fondo se conserva en el volumen privado
-- del backend. Una corrección de texto reutiliza esa imagen, nunca la sustituye.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Elección específica en el portal, ligada a la entrega y a la foto exacta.
-- La constancia general del mismo servicio se registra en autorizaciones_datos
-- en la misma transacción. No habilita IA por sí sola. Registro inmutable.
CREATE TABLE IF NOT EXISTS public.arte_permisos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_item_id uuid NOT NULL UNIQUE REFERENCES public.servicio_recordatorios(id),
  servicio_id uuid NOT NULL REFERENCES public.servicios(id),
  cliente_id uuid,
  foto text NOT NULL,
  revision text NOT NULL,
  version text NOT NULL CHECK (version = 'v1'),
  autorizado boolean NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.arte_permisos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arte_permisos FROM PUBLIC, anon, authenticated, orbit_backend;
GRANT SELECT, INSERT ON public.arte_permisos TO orbit_backend;
DROP POLICY IF EXISTS arte_backend ON public.arte_permisos;
CREATE POLICY arte_backend ON public.arte_permisos TO orbit_backend USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.arte_versiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_item_id uuid REFERENCES public.servicio_recordatorios(id),
  compra_item_id uuid REFERENCES public.compra_recordatorio_items(id),
  CHECK (num_nonnulls(servicio_item_id, compra_item_id) = 1),
  numero integer NOT NULL CHECK (numero > 0),
  UNIQUE (servicio_item_id, numero),
  UNIQUE (compra_item_id, numero),
  solicitud_id uuid UNIQUE, -- solo para generaciones con coste
  base_id uuid NOT NULL REFERENCES public.arte_versiones(id),
  anterior_id uuid REFERENCES public.arte_versiones(id),
  CHECK ((solicitud_id IS NOT NULL AND base_id = id AND anterior_id IS NULL)
      OR (solicitud_id IS NULL AND base_id <> id AND anterior_id IS NOT NULL)),
  tipo text NOT NULL,
  estilo text NOT NULL,
  CHECK ((tipo = 'cojin' AND estilo IN ('dorado','floral')) OR
         (tipo = 'cristal' AND estilo IN ('natural','estudio'))),
  modelo text NOT NULL,
  foto text NOT NULL,
  eleccion text NOT NULL CHECK (eleccion IN ('CLIENTE','INTERNA')),
  motivo text,
  CHECK (eleccion <> 'INTERNA' OR length(trim(coalesce(motivo,''))) >= 5),
  permiso_ia boolean NOT NULL CHECK (permiso_ia),
  revision text NOT NULL,
  nombre_pedido text NOT NULL,
  nombre text NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 80),
  dedicatoria text NOT NULL CHECK (length(dedicatoria) <= 600),
  estado text NOT NULL CHECK (estado IN
    ('GENERANDO','BORRADOR','SELECCIONADO','APROBADO','DESCARTADO','ERROR')),
  error text,
  creado_por uuid REFERENCES public.personal(id),
  permiso_id uuid UNIQUE REFERENCES public.arte_permisos(id),
  CHECK (creado_por IS NOT NULL OR (permiso_id IS NOT NULL AND solicitud_id IS NOT NULL
      AND solicitud_id = permiso_id AND numero = 1 AND servicio_item_id IS NOT NULL AND eleccion = 'CLIENTE')),
  creado_en timestamptz NOT NULL DEFAULT now(),
  autorizacion text CHECK (autorizacion IN ('CLIENTE','INTERNA')),
  evidencia text,
  aprobado_por uuid REFERENCES public.personal(id),
  aprobado_en timestamptz,
  CHECK (estado <> 'APROBADO' OR
         (autorizacion IS NOT NULL AND aprobado_por IS NOT NULL AND aprobado_en IS NOT NULL
          AND length(trim(coalesce(evidencia,''))) >= 5))
);
CREATE UNIQUE INDEX IF NOT EXISTS arte_una_seleccion
  ON public.arte_versiones ((servicio_item_id IS NULL), coalesce(servicio_item_id,compra_item_id))
  WHERE estado IN ('SELECCIONADO','APROBADO');
CREATE UNIQUE INDEX IF NOT EXISTS arte_una_generacion
  ON public.arte_versiones ((servicio_item_id IS NULL), coalesce(servicio_item_id,compra_item_id))
  WHERE estado = 'GENERANDO';
CREATE INDEX IF NOT EXISTS arte_uso_diario ON public.arte_versiones (creado_en)
  WHERE solicitud_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.arte_eventos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.arte_versiones(id),
  accion text NOT NULL,
  motivo text,
  actor uuid REFERENCES public.personal(id),
  CHECK ((actor IS NULL) = (accion = 'GENERAR_FAMILIA')),
  creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS arte_eventos_version ON public.arte_eventos(version_id);
ALTER TABLE public.arte_versiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arte_eventos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arte_versiones, public.arte_eventos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.arte_versiones TO orbit_backend;
GRANT SELECT, INSERT ON public.arte_eventos TO orbit_backend;
DROP POLICY IF EXISTS arte_backend ON public.arte_versiones;
CREATE POLICY arte_backend ON public.arte_versiones TO orbit_backend USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS arte_backend ON public.arte_eventos;
CREATE POLICY arte_backend ON public.arte_eventos TO orbit_backend USING (true) WITH CHECK (true);

-- Sólo peticiones expresas por línea antes de la entrega del portal.
CREATE TABLE IF NOT EXISTS public.arte_programas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  servicio_item_id uuid NOT NULL REFERENCES public.servicio_recordatorios(id),
  servicio_id uuid NOT NULL REFERENCES public.servicios(id),
  mascota_id uuid NOT NULL REFERENCES public.mascotas(id_mascota),
  nombre text NOT NULL,
  recordatorio_id uuid NOT NULL REFERENCES public.recordatorios(id),
  estilo text NOT NULL,
  evidencia text NOT NULL CHECK (length(trim(evidencia)) BETWEEN 5 AND 500),
  creado_por uuid NOT NULL REFERENCES public.personal(id),
  creado_en timestamptz NOT NULL DEFAULT now(),
  estado text NOT NULL DEFAULT 'PENDIENTE'
    CHECK (estado IN ('PENDIENTE','OMITIDO','PROCESADO','CANCELADO')),
  cerrado_por uuid REFERENCES public.personal(id),
  cerrado_en timestamptz,
  error text
);
CREATE UNIQUE INDEX IF NOT EXISTS arte_un_programa ON public.arte_programas(servicio_item_id)
  WHERE estado = 'PENDIENTE';
CREATE INDEX IF NOT EXISTS arte_programas_servicio ON public.arte_programas(servicio_id, estado);
ALTER TABLE public.arte_programas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.arte_programas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.arte_programas TO orbit_backend;
DROP POLICY IF EXISTS arte_backend ON public.arte_programas;
CREATE POLICY arte_backend ON public.arte_programas TO orbit_backend USING (true) WITH CHECK (true);

-- La marca de revisión incluye al titular de la foto y todos los textos de ESA
-- línea. Usamos el mismo cálculo en la API y al finalizar por PostgREST.
CREATE OR REPLACE FUNCTION public.arte_revision(uuid, uuid, text, jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT md5(jsonb_build_array($1, $2, $3, $4)::text)
$$;

-- Una línea manual (sin arte activo) conserva su comportamiento. El estado
-- LISTO no se deduce de aprobar. Se verifica también al cerrar desde otra vista.
CREATE OR REPLACE FUNCTION public.arte_verificar_cierre()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  compra boolean := TG_TABLE_NAME = 'compra_recordatorio_items';
  version public.arte_versiones%ROWTYPE;
  fotos text[];
  mascota uuid;
  nombre_actual text;
BEGIN
  IF NEW.estado NOT IN ('LISTO','ENTREGADO') THEN RETURN NEW; END IF;
  SELECT * INTO version FROM public.arte_versiones v
   WHERE ((compra AND v.compra_item_id = NEW.id) OR (NOT compra AND v.servicio_item_id = NEW.id))
     AND v.estado NOT IN ('DESCARTADO','ERROR')
   ORDER BY (v.estado = 'APROBADO') DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF compra THEN
    fotos := NEW.imagenes_urls;
    SELECT c.mascota_id INTO mascota FROM public.compras_recordatorios c WHERE c.id=NEW.compra_id;
  ELSE
    fotos := CASE WHEN cardinality(NEW.imagenes_cliente_urls) > 0 THEN NEW.imagenes_cliente_urls
                  ELSE ARRAY[NEW.imagen_cliente_url]::text[] END;
    SELECT s.mascota_id INTO mascota FROM public.servicios s WHERE s.id=NEW.servicio_id;
  END IF;
  SELECT m.nombre INTO nombre_actual FROM public.mascotas m WHERE m.id_mascota=mascota;
  IF version.estado <> 'APROBADO' OR NOT coalesce(version.foto = ANY(fotos),false)
    OR version.revision IS DISTINCT FROM public.arte_revision(NEW.recordatorio_id,mascota,nombre_actual,NEW.datos_cliente)
  THEN
    RAISE EXCEPTION USING ERRCODE = 'P0261',
      MESSAGE = 'Revisa y aprueba el diseño vigente en Producción antes de finalizar este recordatorio.';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.arte_verificar_cierre() FROM PUBLIC;
DROP TRIGGER IF EXISTS arte_cierre ON public.servicio_recordatorios;
CREATE TRIGGER arte_cierre BEFORE UPDATE OF estado, imagenes_cliente_urls, imagen_cliente_url, datos_cliente, recordatorio_id
  ON public.servicio_recordatorios FOR EACH ROW EXECUTE FUNCTION public.arte_verificar_cierre();
DROP TRIGGER IF EXISTS arte_cierre ON public.compra_recordatorio_items;
CREATE TRIGGER arte_cierre BEFORE UPDATE OF estado, imagenes_urls, datos_cliente, recordatorio_id
  ON public.compra_recordatorio_items FOR EACH ROW EXECUTE FUNCTION public.arte_verificar_cierre();
COMMIT;
