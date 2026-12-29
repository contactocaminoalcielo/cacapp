# Turno nocturno de Orbit Studio

En **Studio → Turno nocturno** se puede ver la cola durante el día. **Último cierre** filtra la actividad del último turno ya terminado según Bogotá. Se muestran los tiempos, el responsable y los eventos de cada pieza, incluidas las razones de revisión, bloqueos y fallos. Los enlaces a destinos confirmados se ofrecen a quienes gestionan Studio. El historial se conserva en PostgreSQL. La vista muestra todos los pendientes de ejecución y hasta 100 servicios recientes de los últimos 30 días, con hasta 30 eventos por pieza.

## Adelantar un pedido

Producción, Coordinación y Administración pueden adelantar un recordatorio desde **Studio → Cola**. En un Memopet, altar, postal, pin o afiche, elige **Adelantar pedido → Generar ahora**. Si existe una reserva, se mantienen la misma versión, la foto y los ajustes. En el photobook puedes generar los tres diseños en el momento o programarlos para la noche. Si llegaron más de 29 fotos, selecciona 29 antes de generar.

Para un cojín o cristal, abre el diseño de arte personalizado. **Generar ahora** requiere la misma autorización para IA y respeta los límites de consumo. Al adelantar una edición que ya estaba en cola se conserva el intento reservado.

Las urgencias quedan identificadas en **Turno nocturno** y se procesan en orden de solicitud, una vez libre el equipo. Se respetan la pausa general, la autorización de la familia, los límites del servidor y la revisión antes de imprimir. Los demás pedidos conservan el turno automático. La acción no adelanta videos, memoriales, shorts ni publicaciones.

## Recepción y orden

La primera transición de un servicio a fotos recibidas crea una fila en `studio_noche_recepciones`. La fecha original del servicio sólo guardaba el día. El disparador no reconstruye registros pasados. La entrega no espera a ningún motor. Cada 45 segundos se concilian las líneas del pedido y las solicitudes manuales existentes. Se conserva la reserva explícita de un photobook, un trabajo de taller o un memorial. Un aviso antiguo de Cine o Short sin una recepción nueva queda pendiente de comprobación manual, sin publicación automática.

La noche comienza a las 22:00 y termina a las 06:00 de Bogotá. El primer servicio se continúa entre noches antes de abrir otro. Cada servicio sigue este orden.

1. Vídeo, control del corte y publicación confirmada por YouTube si hay autorización.
2. Memorial, control de calidad y publicación confirmada por Instagram si corresponde.
3. Short, control del corte y publicación confirmada por YouTube si corresponde.
4. Altar de Vida, photobook, postal, pin, afiche, Memopet, cojín y cristal o portarretrato. Sólo se preparan las piezas del pedido. Una compra de arte sin servicio se agrupa por compra.

Cada fase se confirma antes de la siguiente. Una entrega privada, una subida incierta o un permiso insuficiente quedan identificados como incidencia o revisión. Se conservan las restricciones del canal y la visibilidad autorizada. No se habilitan mensajes de entrega. En los físicos el resultado queda para revisión, sin imprimir ni aprobar. Los preparativos ligeros, como recibir archivos o sincronizar bandejas, funcionan de día.

## Agentes y exclusión

- El backend descubre y ordena solicitudes, ejecuta arte y memorial, y entrega permisos acotados a los motores aislados de Cine y Short. Las invitaciones caducan a los 30 segundos. El motor mantiene el bloqueo de Linux durante el render completo.
- El proceso de Calidad y la API de Cine reciben una orden identificada en `studio_noche_control` sólo cuando la pieza correspondiente está en espera. La solicitud caduca a los 90 segundos. El estado de la publicación se vuelve a consultar tras la operación.
- El contenedor orbit-altar mantiene los límites de CPU y memoria y ejecuta las piezas del taller, incluido el photobook. El Curador y los demás agentes toman sus ajustes de Studio. Desactivar un agente conserva las indicaciones de revisión. Los controles obligatorios de preprensa no se omiten.
- Los seis procesos comparten el mismo inodo del directorio del host `/opt/orbit-noche/turnos` mediante flock. La aplicación conserva la reserva de la pieza en PostgreSQL entre procesos, incluso al ceder el bloqueo para que trabaje otro motor. Los cambios quedan en `studio_noche_eventos`. No usar réplicas en hosts que no compartan este bloqueo.
- Se comprueba el espacio disponible (mínimo 10 GiB), la carga y el margen de tiempo antes de empezar. Los procesos que ya empezaron pueden terminar. No se lanza otra mascota para aprovechar el margen final. La cola no ocupa las conexiones del portal durante todo el render.
- Arte exige el permiso específico por línea y revalida la foto y el permiso antes de editar. El intento se registra antes de contactar al proveedor, con topes móviles de 20 por equipo y 4 por pieza en 24 horas. Si una compra emplea evidencia privada se guarda temporalmente la foto en la tabla privada de fuentes y se elimina al terminar o retirar la reserva. La sesión no se guarda.

## Operación y recuperación

Pueden gestionar el turno Producción, Coordinación y Administración. **Pausar turno** detiene nuevos inicios. No interrumpe una carga en curso. **Continuar en cola** sólo se ofrece si el adaptador permite una continuación segura. Para un resultado incierto, comprobar la versión y el canal antes de pedir una nueva operación. Una clave o un canal desactivado no se sustituye por el de otro flujo.

Aplicar las migraciones 274 y 275 con respaldo del esquema, las tablas de arte y las imágenes. Verificar que las nuevas tablas estén privadas y las recepciones vacías. Desplegar en conjunto backend, orbit-altar, API de Cine y Calidad. Compartir el volumen de Studio con el taller y montar el directorio de turnos en todos los motores. Conservar los ajustes anteriores del canal, fechas de corte, roles y secretos montados. Activar `STUDIO_NOCHE_UNICA=true` en los cuatro servicios. Fijar una sola vez la fecha de inicio en `studio_noche.desde` mediante hora del servidor, sin cambiarla en cada despliegue. Validar pulsos y sincronización antes de reanudar. Para detener el trabajo usar pausa, sin reactivar los programadores anteriores en paralelo con esta cola.

## Comprobación aislada

Las pruebas usan PostgreSQL temporal (`ARTE_PG_BIN`) y las dependencias de ambos paquetes.

```sh
node --test orbit-backend/pruebas/arte-flujo.test.mjs orbit-backend/pruebas/arte-proveedor.test.mjs orbit-backend/pruebas/noche-digitales.test.mjs orbit-backend/pruebas/noche-fisicos.test.mjs
node tests/studio-turno.mjs
node tests/arte-panel.mjs
npm run build
```

Los dobles de prueba comprueban la secuencia y las negativas sin hacer publicaciones reales. Verificar los enlaces de la primera noche autorizada desde Último cierre.
