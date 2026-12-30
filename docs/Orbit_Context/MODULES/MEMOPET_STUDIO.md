# Memopet en Orbit Studio

## Del portal a la hoja impresa

1. La familia envía la foto del Memopet. Con el piloto de **Studio → Agentes** activo, Orbit prepara las pruebas de 10 p. m. a 6 a. m. de Bogotá. Para adelantar una pieza, abre **Studio → Cola → Memopet → Adelantar pedido → Generar ahora**. Puedes pedirla con el piloto automático desactivado. Si se pausó el turno completo, es necesario reanudarlo.
2. En **Revisar prueba**, compara la foto de la familia con **En el marco**. La punta del corazón mira hacia arriba, hacia los dedos de la huella. Comprueba que se vea la mascota completa o, en un collage, todas sus fotos. **Guía de corte** muestra la fotografía rectangular que se imprime y el rótulo que quedará fuera de la pieza.
3. Para corregir el resultado, elige **Ajustar foto**. Puedes arrastrar la imagen y ampliarla hasta el 300 %, y luego **Generar nueva prueba**. También puedes volver a encuadrar desde el original: **Mascota entera (automático)**, **Foto completa, sin recortes** o **Acercar a la cara**.
4. Verifica el nombre y el teléfono. La ficha de la mascota y el WhatsApp del cliente son la fuente del rótulo. Si falta un WhatsApp válido, se usa el teléfono. Los números colombianos de diez dígitos se imprimen sin el prefijo 57. Los datos incompletos se corrigen en la ficha.
5. Tras aprobar, abre **Studio → Cola → Memopet → Armar hojas A4** o **Producción → Armar hojas de Memopets**. Marca los pedidos en el orden que deseas imprimir, o usa **Elegir todos**. Cada pedido incluye sus copias aprobadas y puedes reducir la cantidad para esta impresión. Las flechas recorren la vista previa de las hojas. **Generar y descargar PDF** compone el archivo con los originales aprobados. Con 11 copias quedan 8 en la primera hoja y 3 en la segunda. Los espacios restantes salen en blanco. El límite es de 40 copias y 40 MiB de PDF de entrada por lote. La descarga de un solo pedido sigue disponible en su ficha.
6. Imprime en **A4 vertical, tamaño real, 100 %**, con la opción de ajustar a la página desactivada. Prueba el primer recorte en el marco de MDF antes de imprimir en serie. Corta por el trazo negro fino: va 2 mm por fuera de la abertura para que el papel se apoye detrás del MDF y no se vea el filo de la foto. La foto se extiende por fuera de la guía.

## Medidas y controles

La guía se obtuvo de las 14 curvas Bézier del contorno interior de la huella superior izquierda del plano de CorelDRAW. Se giró un cuarto de vuelta en sentido horario y se pasó de puntos a milímetros. Las cuatro aberturas del plano coinciden. El ancho máximo es 70,49 mm y el alto máximo es 57,31 mm. La línea de corte (`CORTE`) es ese contorno desplazado 2 mm hacia afuera, unos 74,5 × 61,3 mm. La vista **En el marco**, el encuadre y los controles siguen usando la abertura real (`CORAZON`). Las piezas aprobadas con la guía anterior reciben la nueva línea al descargarlas o armar la hoja, sin perder la aprobación. El PDF coloca dos columnas de cuatro fotos de 84,68 × 62,31 mm. El nombre y el teléfono van centrados encima de cada foto.

La interfaz y el PDF usan el mismo trazado en `orbit-backend/src/memopet-geometria.js` y las mismas posiciones en `orbit-backend/src/memopet-hoja.js`. Una sola foto, ampliada proporcionalmente, cubre incluso el espacio exterior al corte. El generador comprueba el contorno de la cabeza con un margen interior de 1,5 mm.

### Mascota entera y collages

El encuadre automático busca el mayor tamaño en que la silueta completa de la mascota, de las orejas a la cola, cabe en el corazón con 1,5 mm de margen. Lo que la foto no alcanza a cubrir se rellena con sus propios colores difuminados. Si no hay una silueta fiable, se imprime la foto completa.

Si la foto parece un collage, se conserva entera: sus cuatro esquinas quedan dentro del corazón y no se corta ninguna de las imágenes. Se reconoce por una costura o una franja recta de lado a lado, o por un marco de cuatro lados con el mismo giro. Un collage siempre queda en revisión. Si no se reconoce, usa **Foto completa, sin recortes**. Cuantas más fotos tenga, más pequeña sale cada una: la abertura mide 70 × 57 mm.

Antes de encuadrar se quitan las franjas lisas negras o blancas de las capturas de pantalla.

El código está en `orbit-backend/src/memopet-entera.js`. Al publicar este cambio se rehacen las pruebas automáticas en revisión. Las aprobadas y los ajustes manuales se conservan.

### Encuadre cercano

Se usa solo con **Acercar a la cara**. El maquetador prueba desplazamientos y ampliaciones antes de emitir un aviso. Si el contorno incluye el cuerpo u otros objetos, usa ambos ojos y la nariz como referencia. Si solo encuentra una silueta alta, prioriza su parte superior. En composiciones que ocupan varias franjas horizontales puede aislar el retrato central.

Si falta espacio para las orejas, el generador puede prolongar una franja de los bordes en la copia de trabajo. El PDF conserva una sola fotografía por puesto. En **Foto de la familia** se ve el original sin ese margen. Un ajuste manual parte de la prueba visible y **Regenerar automáticamente** recalcula todo desde el original.

La comprobación final distingue los rasgos visibles del contorno completo. Cuando no se pueden comprobar las orejas, el margen o ambos ojos con certeza, la prueba queda en revisión. Si la foto ya venía cortada, puede hacer falta otra toma. La revisión de brillo y detalle solo mide los píxeles de la fotografía recibida.

### Control de calidad

Cada vez que se genera la prueba, Studio muestra los avisos junto a **Aprobar para imprimir**. Los demás resultados se pueden desplegar. Se analiza la zona visible dentro del corazón. **Foto de la familia** conserva la referencia original. El marco, la guía y la miniatura de impresión muestran el ajuste de luz de la versión que irá al PDF.

- **Curador** mide el detalle de la silueta y, si localiza la cara, contrasta el enfoque en la zona de los ojos y el hocico. Usa la varianza del laplaciano y la exigencia configurada. Si falta la detección o hay pocos píxeles visibles, se requiere revisión.
- **Director de arte** mide la luz en el rostro o, cuando no localiza los rasgos, en la foto visible dentro de la guía. Evalúa las medias inferiores a 50 o superiores a 210 en la escala de 0 a 255. También revisa los casos en que un cuarto de la muestra está en sombras profundas (0 a 12) o altas luces (245 a 255).
- **Maquetador** vuelve a calcular el margen de corte con la posición final. Avisa si la cabeza llega al borde de la imagen original, invade el margen o, en el encuadre cercano, mide menos de 18 mm de alto en papel.
- **Control de calidad** calcula la resolución efectiva al tamaño de impresión. Con el rigor predeterminado pide 255 ppp. En un encuadre automático de rostro puede reducir la ampliación hasta un 20 % si así alcanza el mínimo, mantiene la cabeza de al menos 18 mm dentro del margen y cubre todo el corazón sin relleno. Respeta los ajustes manuales. Si sigue faltando resolución, revisa la ampliación o solicita una foto de mayor resolución.

Los umbrales son orientativos. La revisión humana está activa de forma predeterminada. Si se desactiva en Agentes, solo un encuadre automático de rostro fiable con todos los controles activos y sin avisos puede aprobarse automáticamente. Los ajustes manuales y las indicaciones escritas también requieren revisión humana.

### Perfiles y nitidez

Cuando el primer encuadre automático deja dudas, el maquetador compara las dos lecturas del detector y comprueba el contorno de la cabeza en la máscara de la mascota. Distingue el perfil de la vista frontal, separa elementos ajenos al retrato y prueba otras escalas y posiciones. Antes de retirar el aviso comprueba la altura de la cabeza, el contorno con 1,5 mm de margen y la posición de los rasgos sobre la curva real. Los ajustes manuales y la opción de foto completa se respetan.

El curador puede realzar el detalle en la copia de impresión cuando la cara o la silueta están por debajo del mínimo configurado. Prueba intensidades progresivas a partir de la misma imagen, después de corregir la luz. Vuelve a medir tanto el rostro o la zona visible como la silueta en el JPEG de impresión. Descarta las pruebas que empeoran la exposición o no mejoran ambas mediciones. Si falta detalle recuperable, la máscara no es fiable o el resultado no alcanza el mínimo, deja el aviso para revisión.

En la ficha, **Foto de la familia** conserva la referencia original. Tanto la luz como la nitidez se comprueban en la prueba extraída del PDF de esa versión. La aprobación humana y la elección de las piezas para imprimir siguen siendo pasos independientes.

### Iluminación automática

Si el director de arte está activo, aclara las sombras de una imagen oscura o reduce la intensidad de las zonas demasiado claras cuando hay detalle aprovechable. Conserva los extremos de blanco y negro y aplica el ajuste solo a la copia de impresión. La medición final excluye el borde de apoyo. Studio muestra el brillo antes y después como porcentaje de la escala tonal de la zona medida.

El taller descarta una corrección que no mejora la exposición o que aumenta el recorte de negros o blancos por encima de la tolerancia. Las fotos equilibradas conservan su iluminación. La saturación extrema, la falta de detalle y las mediciones dudosas requieren revisión. Un reflejo de flash que ya oculta una pupila puede exigir otra foto.

Cada regeneración parte de la foto enviada por la familia. El ajuste manual de posición se conserva y el brillo se vuelve a calcular sobre el nuevo encuadre. El visor obtiene la foto corregida del propio PDF de la versión seleccionada. Producción solo puede ver la miniatura corregida tras aprobar la pieza.

## Informe al inicio del día

En **Studio → Inicio**, Clara, la presentadora virtual del equipo, resume el último turno completo en hora de Bogotá. El informe está disponible desde las 6 a. m. y conserva el mismo cierre durante la noche siguiente. Los enlaces de cada producto abren su cola actual.

El informe cuenta el último resultado terminado por ítem durante la franja. Una repetición del mismo ítem, sus copias y las tres opciones de un photobook cuentan una sola vez. Se detallan altares, Memopets, photobooks, postales y afiches. Las copias son ejemplares previstos para impresión. Cada pareja de postales aporta dos ejemplares.

El promedio de generación divide la suma de los tiempos registrados entre los pedidos generados con duración conocida. Excluye la espera en cola, los intentos fallidos y la impresión física. Una pieza generada después de un error o bloqueo en el mismo turno cuenta como recuperada.

Los errores y bloqueos al cierre se muestran aparte. Si una prueba se aprueba durante el día, el cierre conserva el estado anterior y el detalle indica que ya se resolvió. Desde cada caso puedes localizar el pedido en la cola. Solo Administración y Coordinación tienen acceso al informe con los nombres de las mascotas y sus avisos. Clara lee cantidades y prioridades con una voz local en español cuando el dispositivo dispone de ella.

## Alcance y operación

- Se toman los ítems con foto de Memopet y Memopet Promocion en estado pendiente o en proceso, desde el corte de Producción del 9 de junio de 2026. Al activar el piloto se incluyen los pedidos pendientes de ese período. Se excluyen servicios cancelados o entregados y las compras sin servicio.
- Cada ítem tiene una foto y entre 1 y 20 copias. Si hay varias fotos diferentes en una misma línea, se pide corregir la selección en Producción. Dos líneas de la misma mascota pueden llevar fotos distintas. Se aceptan la foto propia, la de una oferta aceptada y una reutilización del mismo servicio registrada por Producción.
- Cada modificación de foto, nombre, contacto, cantidad o reglas invalida el documento anterior. Cambiar la foto reinicia el ajuste. La tabla privada conserva el historial. Administración, Coordinación y Producción gestionan el encuadre, aprueban y descargan. El sistema mantiene el estado del pedido y no envía archivos a la familia.
- En una instalación con Altar de vida operativo, aplica `migrations/266_studio_memopets.sql`, reconstruye `orbit-backend` y `orbit-altar` desde el directorio del backend y publica el frontend. Se reutilizan la configuración de Studio, `STORAGE_PUBLIC_BASE`, `RECORTE_URL` y el modelo de rostro de [Altar de vida](ALTAR_STUDIO.md).
- Tras confirmar la recepción, el portal despierta el servicio mediante `orbit_altar`. El mismo proceso alterna altares y Memopets, con una composición a la vez, 15 segundos de pausa entre piezas y sondeo cada minuto en reposo. El horario de los altares se mantiene. Detener ese servicio pausa ambos talleres. Los cambios de foto desde Producción se detectan también por sondeo. Los Memopets tienen hasta tres intentos automáticos durante la noche. Una pieza iniciada antes de las 6 a. m. puede terminar después del cierre y aparecerá en la cola.

## Pruebas

Desde la raíz del proyecto, ejecuta `npm run build` y `node --test orbit-backend/test/memopet.test.mjs orbit-backend/test/memopet-entera.test.mjs tests/studio-memopet.test.mjs tests/studio-altar.test.mjs tests/studio-roles.test.mjs tests/altar-lote.test.mjs`.

Para probar la migración y los permisos, usa un clúster PostgreSQL vacío y desechable en localhost con un puerto propio. Define `ORBIT_MEMOPET_TEST_PORT` con ese puerto y ejecuta `node --test orbit-backend/pruebas/memopets.mjs`. La prueba crea una base nueva con datos ficticios y sustituye la descarga y el detector, manteniendo el generador real de PDF.
