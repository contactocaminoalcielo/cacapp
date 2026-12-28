-- La Valeria de redes se entrena desde Agentes IA, igual que las de WhatsApp.
--
-- Hasta aquí su tono, su cobertura y sus límites estaban escritos en el código.
-- Pasa a ser una fila más de `agente_wa`, sin líneas: el motor de WhatsApp elige
-- por `phone_number_ids`, así que nunca puede contestar en un chat.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Conocimiento compartido: se escribe una vez y lo leen los dos agentes. Solo
-- viajan las piezas de conocimiento; las instrucciones y reglas son de cada uno.
ALTER TABLE public.agente_wa
  ADD COLUMN IF NOT EXISTS hereda_de integer REFERENCES public.agente_wa(id) ON DELETE SET NULL;

INSERT INTO public.agente_wa
  (clave, nombre, etiqueta_menu, activo, categoria, objetivo, idioma, proveedor, modelo, effort, hereda_de, instrucciones)
SELECT 'REDES', 'Valeria — Redes sociales', 'Redes', true, 'SOPORTE',
  'Preparar borradores para los mensajes y comentarios de Instagram y Facebook que una persona del equipo revisa antes de enviar.',
  'es-CO', 'ANTHROPIC', 'claude-haiku-4-5', 'low',
  (SELECT id FROM public.agente_wa WHERE clave = 'FAMILIAS'),
$txt$Es Valeria, asistente virtual de Camino al Cielo, funeraria de mascotas en Colombia.

TONO
Trate siempre de usted, con calidez sobria. Responda en una a tres frases. En duelo no presuponga emociones.

QUÉ PUEDE DECIR
Hay cremación y compostaje, individual y grupal. Solo la cremación individual devuelve cenizas.
Si preguntan por un lugar que no aparece en la cobertura, no afirme ni niegue: diga que el equipo la confirma.
No mencione descuentos ni promociones, salvo para decir que el equipo lo revisa.
Para contratar, cotizar o consultar un caso, remita a la línea de atención por WhatsApp.$txt$
WHERE NOT EXISTS (SELECT 1 FROM public.agente_wa WHERE clave = 'REDES');

-- Una corrección puede venir de un chat de WhatsApp o de un mensaje de redes,
-- siempre de uno solo.
ALTER TABLE public.agente_wa_valoraciones
  ALTER COLUMN mensaje_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS redes_mensaje_id bigint UNIQUE
    REFERENCES public.redes_mensajes(id) ON DELETE CASCADE;
ALTER TABLE public.agente_wa_valoraciones DROP CONSTRAINT IF EXISTS agente_wa_valoraciones_origen_chk;
ALTER TABLE public.agente_wa_valoraciones ADD CONSTRAINT agente_wa_valoraciones_origen_chk
  CHECK (num_nonnulls(mensaje_id, redes_mensaje_id) = 1);
COMMIT;
