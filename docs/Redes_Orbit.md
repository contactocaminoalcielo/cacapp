# Atención en redes de Camino al Cielo

En Orbit abra **Agentes IA → Redes sociales**. Producción, Coordinación y Administración pueden revisar las propuestas. Solo Administración puede pausar o reactivar categorías. El enlace de atención, incluidas las urgencias, es [WhatsApp 319 358 5508](https://wa.me/573193585508).

## Operación

- **Conexiones** muestra la configuración y la última actividad. «Envío habilitado» describe la configuración del servidor. Verifique la recepción y la salida con una cuenta de prueba antes de dar por operativo cada canal.
- **Por revisar** reúne borradores, fallos y entregas por comprobar. Revise los adjuntos en su aplicación. Si un envío queda sin confirmación, compruebe el canal original y cierre en Orbit. Nunca se reenvía a ciegas.
- **Respuestas** permite pausar las categorías automáticas. Las quejas, reseñas de una a tres estrellas, casos ambiguos y cualquier texto generado libremente pasan a una persona. La campana de Orbit avisa al productor, coordinación y administración.
- **Simulador** permite probar las reglas sin enviar ni guardar. **Reseñas de Google** prepara un borrador copiable, incluso si solo hay estrellas. Revise el texto y confirme que la persona no recibió respuesta antes de publicarlo manualmente en [Opiniones](https://business.google.com/reviews).
- El agente contesta los mensajes directos dentro de las 24 horas y responde a cada comentario en su propio hilo. No consulta servicios, adjuntos ni fichas familiares. No elimina comentarios ni realiza llamadas.
- El historial refleja las acciones tomadas en Orbit. Si se trabaja en paralelo desde Meta, revise primero esa bandeja para evitar respuestas cruzadas.

## Instalación y pruebas

1. Aplique `migrations/252_redes.sql` y después `migrations/255_redes_youtube.sql` con el rol de migraciones de Orbit. Las tablas tienen RLS y no otorgan acceso a los roles web.
2. Despliegue `orbit-backend` y el frontend desde la misma revisión. Compruebe `/api/health`, el 401 sin sesión de `/api/redes` y el 403 de `/api/webhook/meta-redes` sin verificación.
3. En `orbit-backend/.env.example` están los nombres de las variables. Guarde los valores reales solo en el servidor, separados de los de WhatsApp, Memoriales y YouTube. No comparta credenciales ni las incorpore al frontend.
4. Configure por cuenta `REDES_<CUENTA>_DESDE` en UTC con el sufijo Z. Pruebe primero con `REDES_<CUENTA>_ENVIAR=0`. Verifique que la cuenta de origen, el destino y el tipo de mensaje coincidan. Habilite el envío con `1` solo para la cuenta comprobada. Tras editar el entorno use `docker compose up -d --force-recreate --no-deps orbit-backend`. Los borradores existentes no se publican al habilitar el envío.
5. Para pausar las salidas de una cuenta ponga su variable de envío en 0. Mantenga el corte de entrada para conservar la recepción. El corte evita respuestas retrospectivas. Si revoca el acceso, retire también las suscripciones y credenciales del proveedor.

## Integraciones

**Meta** usa Graph con Facebook Login. Los pares verificados de página e Instagram están en `src/redes/canales.js`. Se requiere un token de página por cada par, verificado con `me?fields=id,instagram_business_account`. Configure la URL `https://orbit.orbitacac.com/api/webhook/meta-redes` con el valor de verificación y el secreto de la aplicación que firma los eventos. Suscriba las páginas al campo `feed` y a `messages`, e Instagram a `comments` y `messages`. Compruebe el acceso para el público real de la aplicación y las suscripciones efectivas. Consulte [webhooks de páginas](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages), [comentarios](https://developers.facebook.com/docs/graph-api/reference/v27.0/object/comments/) y [mensajería](https://developers.facebook.com/docs/graph-api/reference/message).

**Google** usa el proyecto empresarial `orbit-caminoalcielo`. Se requiere [acceso a Business Profile](https://developers.google.com/my-business/content/prereqs), OAuth con `https://www.googleapis.com/auth/business.manage` y un token de renovación dedicado. Compruebe los recursos `accounts/.../locations/...` de Bogotá y Tenjo mediante la API antes de configurarlos. La consulta paginada se ejecuta cada diez minutos. Se omiten reseñas antiguas o ya respondidas y antes de publicar se vuelve a leer la reseña. Si cambió o ya hay respuesta, la intervención queda bloqueada para comprobación manual. El mantenimiento elimina las filas de reseñas a los 28 días. Consulte [lectura](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/list) y [publicación](https://developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews/updateReply).

**YouTube** requiere un acceso OAuth independiente de las subidas con el permiso `youtube.force-ssl`. El servidor compara el canal de la sesión con el de Camino al Cielo antes de leer y de responder. Cada diez minutos consulta [los hilos publicados](https://developers.google.com/youtube/v3/docs/commentThreads/list) de videos y Shorts, incluidos los ocultos que devuelva YouTube. Solo registra los comentarios principales posteriores al inicio. Las respuestas a otros comentarios, los chats en vivo, la moderación y las publicaciones de Comunidad se consultan en YouTube Studio.

Antes de [responder](https://developers.google.com/youtube/v3/docs/comments/insert) Valeria vuelve a comprobar el texto, el autor, el canal y las respuestas. Los hilos ya atendidos se omiten. Si hay conversación, si ya se respondió al autor en las últimas 24 horas o si se repetiría un texto en 30 minutos, se requiere revisión. Los hilos incompletos se gestionan en YouTube Studio. Los registros locales de YouTube se eliminan pasados 28 días. No se envían a un modelo externo.

## Validación local

Ejecute `node --experimental-test-module-mocks --test orbit-backend/test/*.test.mjs` y `npm run build`. Para incluir la prueba SQL use una instancia PostgreSQL desechable en 127.0.0.1 con el usuario pruebas, los roles anon y authenticated y la migración aplicada. Defina las variables PG y `REDES_TEST_PG=1`. La prueba usa una transacción revertida y proveedores simulados.

## Entrenar a Valeria

Coordinación y administración la entrenan en **Agentes IA → Valeria — Redes sociales** (o con el botón **Entrenar** de Redes sociales).

- **Cerebro**: tono, límites y conocimiento propio. Debajo aparece lo que comparte Valeria de Familias, que se edita en ese agente y cambia para las dos. Las instrucciones y reglas no se comparten.
- **Reglas**: cuando alguien cambia un borrador de la IA y lo envía, el cambio queda como corrección por revisar. Solo influye si coordinación lo convierte en regla.
- **Simulador**: responde con la IA y lo enseñado hasta ese momento. No guarda ni envía. Cada prueba con IA consume saldo y se ve en Costos.

Un cambio vale desde el siguiente borrador, sin desplegar. No cambian con el entrenamiento los textos fijos de saludos, precios, horarios y demás respuestas automáticas, ni Google y YouTube, que no pasan por la IA. Los límites de privacidad están en `redes/cerebro.js` y `redes/valeria.js` y no se editan en pantalla.

Requiere la migración 270, que se aplica **antes** de activar el backend.
