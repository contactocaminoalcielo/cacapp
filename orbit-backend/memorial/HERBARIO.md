# Herbario nocturno

Digitales genera el memorial de forma privada. Usa el nombre de la mascota, el mes y año de ingreso del servicio y la foto de la única selección válida de MEMORIAL. La fecha se lee como fecha de calendario sin zona horaria. Se conserva la aprobación humana. El motor no publica, no envía y no llama a proveedores de IA.

Los fondos en herbario contienen el arte, el texto fijo «Siempre en nuestro corazón» y la música Luz de tarde. Los archivos marco son máscaras animadas. No contienen fotos de clientes ni nombres. El formato por defecto es 1080 × 1350. El vertical mide 1080 × 1920. Ambos duran 12 s a 30 fps. El montaje usa las fuentes Playfair y Nunito del repositorio, FFmpeg con drawtext y FFprobe. El nombre y la fecha se dibujan desde archivos de texto, sin pasar contenido del pedido a un intérprete.

## Operación
- MEMORIAL.herbario_desde en config_operativa contiene una cadena ISO con hora y zona. Activa solo servicios creados desde ese instante. Para pausar solo la generación automática guardar false como JSON. Restablecer el mismo instante para retomar la cola.
- El sondeo corre al arrancar después de recuperar renders huérfanos y luego cada 15 segundos. Los tres motores se coordinan según [la cola nocturna](NOCTURNA.md). No se regeneran automáticamente piezas existentes o con error. Las solicitudes manuales de Orbit comparten la cola.
- Solo se procesan servicios activos, con imágenes recibidas, plan incluido y recordatorio EN_PROCESO. No se sustituyen fotos faltantes con las de otros productos. Una foto ausente, duplicada o ajena requiere revisar la selección. Revisar en Digitales el encuadre, nombre, mes y año antes de aprobar.
- Si falta la fecha, el nombre o la foto, el pedido se conserva pendiente. Un fallo de procesamiento queda en ERROR. Fotos de entrada JPEG, PNG o WebP hasta 24 MiB y 65 MP. Al 100 % se muestra la imagen completa sobre un fondo difuminado. El ajuste manual permite ampliar.
- Para comprobar con la foto de ensayo, desde orbit-backend ejecutar node --test memorial/test.mjs y node memorial/prueba.mjs /tmp/ensayo.mp4. Añadir vertical como último argumento para 9:16. El programa de ensayo no consulta la base ni necesita acceso a Internet.
- Los MP4 siguen el almacenamiento del módulo Digitales. La retención de siete días de las otras colas no se extiende a estos archivos por este cambio. No se modifican flujos de Instagram, YouTube ni WhatsApp.
