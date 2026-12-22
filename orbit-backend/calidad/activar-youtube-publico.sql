-- Aplicar una sola vez después de validar el portal, el agente y el backend.
-- El corte se toma del reloj de la base y no se retrotrae al reiniciar.
INSERT INTO public.config_operativa (modulo,clave,valor,descripcion)
VALUES ('DIGITALES','youtube_publico_desde',to_jsonb(clock_timestamp()),
        'Solo pedidos nuevos con permiso explícito de YouTube público en el portal')
ON CONFLICT (modulo,clave) DO NOTHING;
