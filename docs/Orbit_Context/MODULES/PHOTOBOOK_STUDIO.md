# Photobooks oficiales en Orbit Studio

## Operación

Administración, Coordinación, Producción, Operación, Comercial y Mensajería comparten Inicio, Agentes, Diseños y Cola. Pueden ver el informe de Clara y abrir las pruebas de cada pedido. El acceso está en el menú general, en el CRM y en la cabecera de campo para Mensajería. El rol TECNICO no tiene menú, ruta ni acceso a los datos de Studio.

Administración y Coordinación pueden guardar ajustes, generar y aprobar diseños. Producción conserva la impresión de las piezas aprobadas que le corresponden. Los demás roles consultan las pruebas sin modificar los pedidos. Para los photobooks se muestran las láminas de comparación y el conteo de fotos sin descargar los enlaces de la familia. La migración 269 aplica estos permisos de lectura a la configuración y los trabajos.

En **Studio → Agentes**, el piloto automático es compartido con el altar. Respeta el valor guardado y viene activo si no hay una preferencia. Cuando la familia confirma el formulario con 29 fotos de un photobook, el pedido queda en la cola una sola vez. El disparador actúa al pasar la fecha de recepción de vacía a informada. Activarlo no procesa pedidos antiguos.

En **Studio → Cola → Photobook** puedes programar los pedidos anteriores y reintentar una generación fallida. Tanto los pedidos automáticos como los manuales esperan el turno de 22:00 a 06:00 de Bogotá. Con menos de 29 fotos, completa el pedido en Producción. Si hay más de 29, revisa la selección antes de programar. Cada posición elegida se usa una vez, incluso si la familia seleccionó dos veces la misma toma.

1. Abre **Ver versiones** para comparar B · Mi fotoaventura, C · Pasaporte de aventuras y H3 · Luz de bosque.
2. Amplía las láminas para revisar el nombre, los rostros, las fotos con margen y las alertas de baja resolución.
3. Pulsa **Elegir esta versión** y luego **Descargar PDF de imprenta**. El PDF tiene dos páginas, una por cada cara del pliego. Si cambian el nombre o las fotos del pedido, regenera el libro y vuelve a elegir.
4. En una prueba física, confirma el tamaño original de 319,88 × 450,06 mm, escala del 100 %, dúplex por el borde largo y registro entre las caras. Las tres guías horizontales de la primera cara dividen la hoja en cuatro tiras iguales. Dobla y encarta con la portada por fuera. Comprueba la secuencia de las 16 páginas antes del tiraje.

Orbit no imprime ni envía archivos. Las plantillas de producción conservan medidas, ilustraciones, logo y guías. Los controles de boceto de Diseños solo modifican la vista de prueba.

## Color de impresión de los photobooks

El motor aplica una compensación de brillo del 20 % en sombras y tonos medios de todas las fotos. A partir de 150 sobre 255 en el canal más luminoso la ganancia disminuye hasta el blanco para conservar texturas. Se aplica una sola vez, antes de convertir a CMYK. La lámina se obtiene del pliego corregido. Se conservan los colores de marca, los textos, las guías y los archivos originales de la familia.

Los tres PDF usan el perfil ICC GRACoL 2013 CRPC6 incrustado en la plantilla. Fotos, logos y vectores imprimen en CMYK. Las máscaras de transparencia tienen un canal de opacidad. El informe guarda los datos en `versiones[clave].color`.

Para probar en la Ricoh MP C3004ex, selecciona impresión a color, el papel y gramaje reales y tamaño al 100 %. Empieza con brillo neutro en el controlador. Si se usa gestión de color en la aplicación, evita añadir una segunda corrección automática en el controlador. El perfil de referencia del PDF no sustituye la calibración de la máquina y del papel. Revisa una primera copia antes de imprimir el lote.

## Instalación

- Verifica que estén instaladas las migraciones 256 y 257 de Studio. La 258 corresponde a los altares. Para el photobook, aplica `migrations/259_studio_photobooks_oficiales.sql` junto al despliegue del backend actualizado y de la aplicación. La restricción de elección conserva los valores históricos A y B.
- Reconstruye la imagen de `orbit-backend` con su Dockerfile. Incluye las fuentes, el motor PDF, Sharp y Poppler. El volumen `studio_data` persiste los archivos de cada trabajo en `STUDIO_DATA_DIR`. Reserva espacio para tres PDF y tres láminas por pedido. La copia en orden de lectura es temporal y se usa solo para generar las láminas. Al completar una nueva generación se limpian los archivos anteriores de ese mismo ítem.
- En desarrollo se necesita `pdftoppm` en PATH o en `STUDIO_PDFTOPPM`. El límite de cada render se ajusta con `STUDIO_RENDER_MS` y su valor inicial es 180000 ms.
- El almacenamiento del portal se configura en `STORAGE_PUBLIC_BASE`. Solo se aceptan objetos de `fotos-clientes` del servicio y recordatorio, o de su oferta aceptada.
- Si se activa el Curador, el backend usa la integración existente con Claude y `CLAUDE_KEY`. Envía miniaturas, nombre y especie a la API y registra el consumo de Studio. Se pueden configurar `STUDIO_MODELO_RAPIDO`, `STUDIO_MODELO_EQUILIBRADO` y `STUDIO_MODELO_MAXIMO`. Con el Curador apagado o una lectura fallida, Orbit usa un encuadre centrado y avisa al personal.
- El coordinador nocturno comprueba la cola cada 15 segundos. Ordena los trabajos por servicio y comparte el bloqueo de renderizado con los videos, los shorts y los memoriales. Solo inicia un photobook si quedan al menos diez minutos de turno. Los demás esperan la noche siguiente. Los pedidos en cola sobreviven al reinicio y los interrumpidos quedan para revisión.
- Al abrir las versiones de un pedido nuevo, se muestran el tiempo de generación sin la espera en cola y el tamaño total de los tres pliegos y sus vistas. El campo `resultado.metricas` separa preparación de fotos, análisis y composición.

## Comprobaciones

Desde `orbit-backend`, ejecuta `node --test test/photobook.test.mjs`. Las pruebas generan material sintético y comprueban la procedencia de las fotos, las posiciones, los recortes, el orden de lectura y las guías. Desde la raíz, ejecuta `npm run build` y `node --test tests/studio-altar.test.mjs`.

Prueba en un entorno de ensayo que una recepción de 29 fotos genere un trabajo, que 28 y 30 no lo inicien automáticamente y que la descarga del pliego solo se habilite para la opción elegida. Para pausar nuevas solicitudes automáticas usa el interruptor compartido en Agentes. Los pedidos ya encolados pueden terminar.
