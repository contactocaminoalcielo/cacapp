# Producción nocturna de digitales

Desde las migraciones 274 y 275, `STUDIO_NOCHE_UNICA=true` sustituye el planificador anterior por el [turno único de Orbit Studio](../../docs/Orbit_Context/MODULES/TURNO_STUDIO.md). El orden activo es vídeo, memorial, short y físicos por servicio. Incluye los controles de publicación y el informe del turno.

## Planificador anterior con el interruptor desactivado

El encargado de los turnos vive en el backend de Orbit. Revisa la hora de Bogotá cada 15 segundos. Las interfaces pueden recibir trabajos durante todo el día. Los motores solo empiezan en la ventana de las 22:00 a las 06:00. Para evitar que un proceso largo invada la mañana se reservan 45 minutos para video, 31 para short y 13 para memorial. Un proceso que exceda esa estimación puede terminar. Las piezas que queden en cola siguen disponibles la noche siguiente.

Se agrupan las piezas disponibles por la huella del identificador del servicio. Se continúa el lote iniciado, luego la fecha de recepción de fotos más antigua. Dentro de cada lote van video, short y memorial. Las piezas ajenas al plan, retiradas o sin datos no bloquean las disponibles. Un error de generación conserva el tratamiento de revisión habitual y no se reintenta indefinidamente. La petición manual de memorial persiste en PENDIENTE con el encuadre. Antes de ejecutarla se vuelven a verificar el servicio y la selección.

## Operación en un solo servidor Linux

- Usar los tres archivos de Compose con las cinco imágenes de la misma versión. El motor de shorts incorpora turnos.py de la imagen de cine. Construir primero cine. La imagen del backend requiere flock de util-linux.
- Preparar /opt/orbit-noche/turnos con propietario root y modo 0755. Montarlo con escritura en el backend y solo lectura en los motores. Cada motor anuncia sus pendientes en .turnos/lista.json dentro de su propia cola. Preparar estos dos subdirectorios con propietario 1000 y modo 0700 antes de montar solo lectura en /avisos/VIDEO y /avisos/SHORT del backend. Mantener los tres montajes en el mismo host con bloqueo local.
- Verificar que no haya entradas pendientes del formato anterior antes de actualizar. El nuevo formato incorpora lote y fecha. El archivo de turno dura como máximo 30 segundos. Los tres procesos toman el bloqueo de /turnos durante el montaje. Si un proceso termina, Linux libera el bloqueo. Si un informe lleva más de 90 segundos sin actualizarse cuando el turno está libre, el coordinador espera. También espera con menos de 10 GiB libres.
- Comprobar ambos informes, los registros de inicio nocturno, el estado de las piezas y la ruta /health. Si hay un motor detenido, restablecer su contenedor. Conservar la cola y los originales. No editar permisos de turno para forzar renders.
- Para probar, usar node --test tests/noche.test.mjs en Linux y python -B cine-orbit/test_turnos.py dentro del entorno del motor. La prueba de persistencia tests/memorial-nocturno.test.mjs usa PGLITE_PATH y --experimental-test-module-mocks. Todas las pruebas usan datos ficticios.
- La programación afecta a la generación. Calidad, publicación, permisos familiares y entrega conservan su configuración independiente.
