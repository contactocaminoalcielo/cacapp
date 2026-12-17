# La pequeña galería

Plantilla oficial de SHORT, 24 s a 24 fps en 1080 × 1920, H.264 y AAC. No cambia MEMORIAL ni VIDEO. La ruta de la bandeja es /api/digitales/shorts/. Usa la sesión de Orbit y los roles de producción. Se pide el archivo solo al abrir un corte.

## Ciclo
El servidor consulta los recordatorios de SHORT cada minuto. Se excluyen pedidos entregados, cancelados, retirados, publicados o enviados. Comprueba que haya una sola selección con tres originales que pertenezcan al servicio y al recordatorio. Mantiene el orden y aplica la orientación EXIF. Cada cambio de selección lleva otra huella.
Las cualidades se consultan en el recordatorio VIDEO del mismo servicio, si existe. Solo se usan las coincidencias con el catálogo. La rotación se almacena por huella. Un corte puede repetir sus frases al regenerarlo.

El motor no tiene red. Solo procesa un corte por turno y verifica las pistas, el formato y la duración. Borra los originales temporales al terminar. El MP4 se retira al caducar a los siete días o cuando el pedido sale de la bandeja. Un corte caducado se puede regenerar. Los fallos de descarga se reintentan. Los errores de render requieren revisar el material y pulsar Generar en privado.

Los Shorts requieren revisión previa. Aquí no se escribe en piezas_digitales, no se envía a YouTube y no se activa mensajería. Registrar la URL en Digitales usa el circuito existente.

## Operación
- El cine debe disponer de las imágenes base de los Dockerfiles. Ejecutar escenario.py con las dependencias del motor y FFmpeg cuando cambie el decorado. El máster compartido sala.mp4 se guarda fuera de Git en el directorio de despliegue. No incluye fotos, nombres ni frases. Las poses de galeria.py deben coincidir con las de escenario.py.
- Validar con node test.mjs y python test_frases.py. Para la prueba aislada montar qa.py en /app/galeria/qa.py, /tmp como tmpfs y una carpeta vacía de prueba en /cola. Usar python qa.py. No montar la cola real en la prueba.
- La API se inicia con la conexión de base de datos y JWT del servicio de cine. No necesita claves de Google o de mensajería. SHORTS_DESDE vacío deja la sincronización en pausa. La fecha de recepción es de tipo DATE. SHORTS_INICIALES es una lista JSON de huellas adicionales autorizadas. snapshot.mjs corresponde exclusivamente al lote inicial del 17 de diciembre. No reconstruir ese lote después de activarlo.
- Usar el volumen privado /opt/orbit-shorts/cola con propietario 1000 y modo 0700. Publicar únicamente detrás de nginx.conf. Para pausar, detener el servicio bandeja y dejar que el motor termine el corte en curso. Para revertir el acceso, retirar el include de orbit-shorts.conf, validar con nginx -t y recargar el servicio. No borrar la cola.
