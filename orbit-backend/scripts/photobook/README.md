# Retención de photobooks de Orbit

El proceso de las 06:35 de Bogotá solo considera los trabajos oficiales de 29 fotos listos, elegidos y con servicio entregado y fecha real. Una pieza en curso, una orden reabierta, un cambio de elección o un origen que no coincide impiden la purga. Los plazos se cuentan desde la fecha más reciente entre la entrega, la generación y la elección.

- La primera ejecución guarda el pliego elegido en el contenedor privado `orbit-photobooks-privado` de Supabase Storage. La aplicación lee el archivo desde el almacenamiento S3 y comprueba el contenido, las medidas y las dos páginas. Los archivos grandes se dividen en partes de hasta 48 MiB.
- A los 15 días retira las dos versiones descartadas, sus vistas y las antiguas copias de lectura. El historial permanece en la base de datos.
- A los 90 días retira el PDF local y las 29 imágenes de origen exclusivas del pedido. Si las imágenes son compartidas, exceden la cantidad esperada o tienen una ruta desconocida, se conservan todas. Para retirar las fotos se usa la API de Storage y se actualizan las referencias del pedido. Para estas etapas se vuelve a leer y verificar el respaldo.
- Al cumplir un año retira el PDF del archivo privado, la vista restante y cualquier copia local recuperada. Conserva el registro de generación y elección. Los plazos se revisan diariamente. Si el archivo privado se creó tarde, la primera revisión solo verifica la copia.
- Los domingos a las 07:15 de Bogotá se comprueba la ocupación del disco. Solo al alcanzar el 80 % se limpia caché de Docker sin uso por más de siete días, con una reserva de 5 GB. Se aplaza si hay otra compilación o limpieza en curso.

## Operación en el servidor

Los scripts se instalan en `/opt/orbit-backend/scripts/photobook` con permisos de administrador. Los dos procesos de Node se ejecutan en los contenedores en servicio, comunicados por tuberías privadas. Las credenciales no salen de sus respectivos contenedores. Se requiere el volumen de Studio, la API privada de Supabase y la política de acceso privado de Storage.

```sh
cd /opt/orbit-backend/scripts/photobook
python3 ejecutar.py simular
journalctl -u orbit-photobooks-retencion.service -n 15
systemctl list-timers 'orbit-*'
```

Para reimprimir dentro del año, un administrador puede recuperar el PDF por identificador de trabajo. El sistema verifica los bytes y lo guarda temporalmente en la carpeta original del trabajo. La tarea lo retira después de dos días completos o al cumplirse el año. El modo de recuperación no borra las fotos de origen ni modifica la elección.

```sh
python3 ejecutar.py recuperar ID_DEL_TRABAJO
```

Para detener el proceso antes de la siguiente ejecución, desactiva los temporizadores con `systemctl disable --now orbit-photobooks-retencion.timer orbit-cache-compilacion.timer`. Esto no restaura archivos eliminados. Los fallos se registran en el diario y se reintentan en la próxima revisión. Una copia faltante o distinta requiere verificar la integridad antes de continuar.
