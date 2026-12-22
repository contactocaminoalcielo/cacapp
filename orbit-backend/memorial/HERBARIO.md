# Herbario nocturno

Digitales genera el memorial de forma privada. Usa el nombre de la mascota, el mes y año de ingreso del servicio y la foto de la única selección válida de MEMORIAL. La fecha se lee como fecha de calendario sin zona horaria. Se conserva la aprobación humana. El motor no publica, no envía y no llama a proveedores de IA.

Los fondos en herbario contienen el arte, el texto fijo «Siempre en nuestro corazón» y la música Luz de tarde. Los archivos marco son máscaras animadas. No contienen fotos de clientes ni nombres. El formato por defecto es 1080 × 1350. El vertical mide 1080 × 1920. Ambos duran 12 s a 30 fps. El montaje usa las fuentes Playfair y Nunito del repositorio, FFmpeg con drawtext y FFprobe. El nombre y la fecha se dibujan desde archivos de texto, sin pasar contenido del pedido a un intérprete.

## Operación

### Selección automática del retrato

En cada montaje, el motor compara el encuadre original con su revelado en memoria antes de codificar. Para evaluar el cambio mide luminosidad en sombras o altas luces, contraste en bordes, irregularidad de zonas uniformes y nuevos extremos de luminosidad. Si el retoque combinado falla, prueba una vez la corrección de luz sola desde el original. Si ninguna propuesta aporta una mejora técnica dentro de los márgenes, conserva el encuadre sin retoques. No se almacena una segunda imagen ni se necesita abrir el editor.

En el corte actual, `control_auto.foto` contiene los ajustes que se usaron. En `control_auto.foto.control` se guarda la decisión y, si hubo una propuesta, las medidas de entrada y propuesta en ese orden. Un valor nulo indica que no hubo muestras aplicables. En caso de segunda evaluación, `descartado` indica el motivo del primer descarte. La ausencia de este registro en un corte anterior no indica que se comparó. Esto no sustituye la verificación de los originales, del video ni del permiso de difusión.

El proceso hijo admite un solo reintento técnico de la etapa fallida ante indicios explícitos de interrupción transitoria. Espera 1,5 segundos y requiere que continúe el turno, queden al menos cinco minutos y haya pasado menos de un minuto desde el inicio. Si se recupera, guarda la etapa en `control_auto.foto.reintento`. La recuperación no vuelve a encolar pedidos, no altera cortes previos y no incluye publicaciones ni mensajes.

### Cola y límites
- MEMORIAL.herbario_desde en config_operativa contiene una cadena ISO con hora y zona. Activa solo servicios creados desde ese instante. Para pausar solo la generación automática guardar false como JSON. Restablecer el mismo instante para retomar la cola.
- El sondeo corre al arrancar después de recuperar renders huérfanos y luego cada 15 segundos. Los tres motores se coordinan según [la cola nocturna](NOCTURNA.md). No se regeneran automáticamente piezas existentes o con error. Las solicitudes manuales de Orbit comparten la cola.
- Solo se procesan servicios activos, con imágenes recibidas, plan incluido y recordatorio EN_PROCESO. No se sustituyen fotos faltantes con las de otros productos. Una foto ausente, duplicada o ajena requiere revisar la selección. Revisar en Digitales el encuadre, nombre, mes y año antes de aprobar.
- Si falta la fecha, el nombre o la foto, el pedido se conserva pendiente. Un fallo de procesamiento queda en ERROR. Fotos de entrada JPEG, PNG o WebP hasta 24 MiB y 65 MP. Al 100 % la imagen cubre la abertura de 590 × 562. Los retratos sin editar se alinean al tercio superior para dar margen a las orejas. Una posición manual tiene prioridad. El editor usa el mismo recorte que FFmpeg, con zoom de 1 a 3 y posición sobre el espacio sobrante. «Foto completa» es opcional y conserva los bordes sobre una copia difuminada. Se puede editar mientras el memorial siga pendiente. Si la selección cambia, se debe confirmar el nuevo encuadre.
- Para comprobar con la foto de ensayo, desde orbit-backend ejecutar node --test memorial/test.mjs y node memorial/prueba.mjs /tmp/ensayo.mp4. Añadir vertical como último argumento para 9:16. El programa de ensayo no consulta la base ni necesita acceso a Internet.
- Los MP4 siguen el almacenamiento del módulo Digitales. La retención de siete días de las otras colas no se extiende a estos archivos por este cambio. No se modifican flujos de Instagram, YouTube ni WhatsApp.
