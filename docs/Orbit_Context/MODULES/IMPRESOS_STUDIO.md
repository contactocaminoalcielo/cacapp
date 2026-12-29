# Postales, afiches y pines Esperanza en Orbit Studio

## Pin Esperanza

1. Abre **Studio → Cola → Pin Esperanza**. Con el piloto activo, el taller prepara la prueba cuando la familia confirma el envío de la foto. Con el piloto en pausa se puede solicitar desde la cola. El ejemplo de **Diseños** usa la foto de demostración del proyecto.
2. Abre **Revisar prueba**. Comprueba el nombre de la ficha, las orejas, los ojos y el hocico. El taller encuadra el retrato y coloca el nombre en blanco con contorno negro en un espacio libre. En **Ajustar foto** puedes mover el nombre arriba, abajo, a la izquierda o a la derecha, cambiar la ampliación y ajustar la luz. Guarda con **Generar nueva prueba**.
3. Tras aprobar, pulsa **Elegir mascotas** en la cola de pines. Elige los pedidos en el orden de impresión y ajusta sus copias. Cada hoja A4 vertical admite nueve pines en tres filas de tres. Al superar nueve copias se abre otra hoja. Los espacios libres se imprimen en blanco. Cada PDF admite 40 copias y hasta 40 MiB.
4. Usa **Generar y descargar PDF**. Imprime al 100 %, sin ajustar a la página. Comprueba el diámetro y el acabado de un pin en la máquina antes de una tirada.

La referencia de Word contiene nueve imágenes cuadradas de 2 332 990 EMU por lado, unos 64,8 mm. El PDF centra las nueve posiciones con 67 mm entre centros. El tamaño del círculo y las posiciones se comparten con la vista previa en `orbit-backend/src/impresos/pin.js`. El nombre original está integrado en los JPEG. El taller usa Pacifico, mide las letras y las dibuja como curvas. No se guardan las fotos del documento de referencia en el proyecto.

Se reconocen Pin Esperanza y Pines Esperanza, también con «de» o «de la», en el nombre interno o el que ve la familia. Se revisa cada línea pendiente o en proceso, tanto del plan como de adicionales. Una línea admite una foto distinta y de 1 a 20 copias. Si hay dos fotos distintas se pide verificar la selección en Producción. El taller no sustituye la foto por la de otro recordatorio. Si hay dos pedidos de una mascota con fotos distintas, se pueden seleccionar por separado.

Se usan los permisos y el historial de `studio_impresos` de la migración 267. Administración y Coordinación revisan y aprueban. Producción también puede descargar versiones aprobadas. La hoja utiliza el primer pin del PDF vigente de cada pedido, sin volver a encuadrarlo. Un cambio en la foto, la ficha, la cantidad o la versión de la plantilla invalida la selección anterior.

### Revisión visual de los pines

Control de calidad envía a Anthropic una miniatura de la prueba del PDF, de hasta 512 píxeles por lado. Incluye la mascota y su nombre impreso. Se excluyen el archivo original, los enlaces, los datos de contacto y las instrucciones libres. Claude Haiku 5.5 evalúa la legibilidad, la posición del nombre y el encuadre circular. Si detecta problemas o el detector local duda del encuadre, el taller prepara hasta cuatro alternativas con la misma foto. Claude Sonnet 5.6 compara las alternativas viables con la prueba inicial. Solo se adopta el PDF exacto que el segundo análisis considera mejor, con rostro despejado, letra legible y sin conflictos con las protecciones geométricas.

Las ediciones manuales se revisan y se respetan. El informe de Control de calidad guarda el modelo, el número de consultas y el resultado. Los avisos de detalle o resolución y la aprobación humana conservan su vigencia. Si el proveedor falla, se conserva la prueba y se pide revisión humana. La cola no vuelve a facturar por ese fallo. Generar otra prueba inicia una evaluación nueva. Consultar los resultados, aprobar y reunir copias en una hoja no consumen créditos.

Para activar la revisión, aplicar `migrations/273_pines_vision_precios.sql`, actualizar la interfaz y recrear `orbit-altar` con el código nuevo, la definición de Compose y la `CLAUDE_KEY` de Orbit. El consumo queda en `costos_uso` bajo `STUDIO`, con `detalle.pieza = 'pin'`. Para pausar consultas, usar `STUDIO_PIN_VISION=0` y recrear el generador. Sin clave o con Control de calidad apagado, la prueba requiere revisión humana. Las versiones ya aprobadas siguen vigentes. Las pruebas locales de visión se ejecutan con `node --test orbit-backend/pruebas/pin-vision.mjs` y simulan las respuestas de la API.

## Postales y afiches del portal a la impresión

1. En **Diseños**, consulta los dos papeles de las postales, su reverso y la posición de las seis fotos del afiche.
2. En **Agentes**, el piloto automático prepara un PDF por pedido cuando llegan las fotos solicitadas por el catálogo. Con el piloto en pausa se puede generar desde la cola. Los cambios de configuración se comparten con el resto del taller.
3. En **Cola → Postales** o **Cola → Afiche**, abre la prueba. Desde **Producción**, Administración y Coordinación pueden usar **Abrir prueba en Studio** en el pedido. Se abre en otra pestaña. Pulsa la imagen para ampliarla. Cada posición indica qué foto se utilizó, su resolución en papel y los ajustes aplicados.
4. En **Ajustar fotos**, selecciona una posición, la imagen de origen y el modo de encuadre. En manual puedes variar la ampliación y desplazar la imagen sobre el espacio sobrante. Cambia la luz, la intensidad de color o la nitidez. Para conservar el aspecto original, desmarca el retoque automático y deja los tres valores en cero. Al generar la nueva prueba se retira la anterior.
5. Comprueba el nombre, las orejas, el rostro y las frases. Al aprobar se habilita la descarga individual en Studio y Producción. Para combinar mascotas, usa **Elegir mascotas** en la cola de Studio o abre la hoja de postales desde Producción.
6. Imprime al 100 % con el ajuste de página desactivado. Valida el registro de las dos caras y el color en papel antes de una tirada. El taller no imprime físicamente, no envía mensajes ni cambia el inventario o los estados de Producción.

| Pieza | Composición | Papel |
| --- | --- | --- |
| Postal personalizada | Las cantidades 1 y 2 producen una pareja. Para cantidades mayores se divide entre dos y se redondea hacia arriba. El equipo compara las dos posiciones y favorece el giro de la cara hacia el interior de la pareja. El fondo dorado o mármol puede cambiarse en revisión. | A3 vertical según el original, 842,25 × 1190,25 pt. Cuatro parejas por hoja, con las posiciones vacías en blanco. Cada frente va seguido de su reverso. Dúplex por borde largo. |
| Afiche | Con seis fotos distintas, cada una se evalúa en los seis marcos, incluido el corazón. A partir de esos 36 recortes se comparan las 720 distribuciones. El centro tiene mayor exigencia de detalle y resolución. Los óvalos se comparan por parejas según tamaño del rostro y altura de los ojos. | 842,25 × 1218,75 pt, unos 29,7 × 43 cm. Una página por copia a una cara. |

Se usa el nombre de la ficha. Los números de foto corresponden al orden del portal. La selección manual tiene prioridad. En **Imagen de origen** se pueden intercambiar dos fotos con sus ajustes, repetir una a propósito o elegir una que no entró en la propuesta. Si el catálogo pide menos fotos que espacios, se repiten en orden y se exige revisión. Para cubrir todos los marcos con fotos distintas, configura dos para las postales y seis para el afiche. Si Producción asignó directamente al pedido un archivo de otra línea, se comprueba el registro de reutilización dentro del servicio.

## Elegir las mascotas para una hoja A3

Cada fila contiene las dos postales de una mascota. Selecciona de una a cuatro mascotas en el orden deseado. Cada selección ocupa una fila inicialmente. Cuando un pedido tiene más copias puedes añadir parejas hasta completar las cuatro filas. Los espacios libres quedan en blanco. El PDF incluye los frentes en la primera página y los reversos en las posiciones correspondientes de la segunda.

Administración y Coordinación pueden combinar pruebas en revisión con pedidos aprobados para descargar una muestra marcada **PRUEBA**. Esto conserva el estado de los pedidos. Para obtener la hoja sin marcas, cada versión seleccionada debe estar aprobada. Producción puede reunir las postales aprobadas. Si una versión cambia, actualiza la selección antes de descargar.

Para imprimir todas las copias de dos a cuatro pedidos aprobados, incluidos los que requieren varias hojas, usa la opción de copias múltiples en **Cola → Postales**. El máximo por lote es de 40 parejas y 40 MiB.

## Reemplazo de primeros planos recortados

Para repetir una prueba en revisión sin ajustes manuales, elige **Generar otra prueba con los agentes**. Las versiones antiguas ofrecen **Reencuadrar con los agentes**. Al abrir el enlace solo se consulta la prueba. El nuevo PDF se genera al pulsar el botón y queda sujeto a la revisión del taller.

Con el Curador y el Director activos, una prueba automática comprueba si los ojos o el hocico llegan al borde del archivo original. Para un perfil sin dos ojos visibles, necesita que la silueta y el detalle se concentren junto al mismo extremo. Es una estimación. Si la cara se corta solo por la forma del marco, se ajusta el encuadre.

Si hay indicios de corte en el archivo, el equipo examina hasta doce alternativas. Primero considera las fotos sobrantes del pedido y las de otras postales y afiches. Si aún faltan tomas, consulta otros recordatorios. Se comprueban los identificadores de mascota y servicio, la línea vigente y la carpeta del archivo. Se descartan duplicados visuales y se buscan ojos, nariz, margen, nitidez y resolución suficientes. Después se vuelve a calcular la distribución.

En la prueba se muestran la procedencia y el motivo del cambio. **Ajustar fotos → Usar la foto original** permite revertirlo. Los reemplazos requieren revisión y conservan los archivos del portal. Si se retira una foto utilizada, se invalida esa prueba. Si falta una alternativa adecuada, se mantiene la foto, se señala el corte y se vuelve a evaluar la prueba automática pendiente al cambiar las opciones disponibles.

## Calidad y privacidad

El Curador consulta el servicio de visión de Orbit. Cuando coinciden las dos lecturas, el Maquetador comprueba los dos ojos, el espacio entre ellos y la nariz contra el contorno de cada marco. Busca un tamaño de cara legible, conserva margen para las orejas y limita el aumento según los píxeles disponibles. Los primeros planos que ya vienen cortados necesitan revisión. Sin rasgos fiables se recurre al detalle local sin aumentar, o a la foto entera si el recorte tapa un ojo o la nariz. La prueba se obtiene del PDF con Poppler. El afiche muestra la página completa. Las postales muestran la primera pareja y los reversos que se repetirán según la cantidad.

El encuadre automático reserva espacio para el hocico hasta el mentón. Si el perfil llega al extremo del original, intenta dejar visible ese borde dentro del marco y suaviza el fondo añadido. Si no cabe, conserva la toma entera para revisión. Al ampliar el fondo se pide siempre una comprobación. Si faltan partes del rostro en el original, conviene elegir otra foto.

Se corrige la orientación EXIF y se procesa el recorte en sRGB hasta 300 ppp. El ajuste automático mide la luminosidad alrededor de los ojos y el hocico y aclara las sombras con una transición suave. En ausencia de rasgos seguros se aplica una corrección más tenue sobre las sombras de la foto. La revisión muestra la medición del rostro antes y después cuando está disponible. El color y la nitidez se ajustan sin modificar el original. Aunque se desactive la aprobación humana, las alertas, las instrucciones libres, los controles apagados y los cambios manuales requieren revisión. Las pruebas antiguas en revisión sin ajustes se pueden actualizar desde **Reencuadrar con los agentes**.

Cada versión se guarda en una tabla privada. Coordinación y administración revisan y aprueban. Producción descarga solo el PDF aprobado vigente. Cambiar la ficha, las fotos, el orden, la cantidad o las reglas del equipo invalida la versión anterior. Se conservan los ajustes manuales mientras no cambien las fotos, su orden ni el tipo de pieza. Como en el altar, cada reemplazo debe tener una URL nueva.

## Instalación y validación

- Aplicar `migrations/267_studio_impresos.sql` sobre el entorno de Studio con las migraciones del taller de altares y Memopets. Confirmar que `orbit_backend` accede a las tablas de producción y al registro de reemplazos.
- Actualizar `orbit-recorte` para recibir los tres puntos faciales, reconstruir `orbit-backend` y `orbit-altar` y publicar el frontend. El contenedor incluye Poppler y las dos fuentes de Fontsource. Se reutilizan `RECORTE_URL`, `STORAGE_PUBLIC_BASE` y, si se necesita, `STUDIO_PDFTOPPM`.
- El aviso posterior al guardado del portal activa el servicio de impresión. Cada minuto revisa pendientes aunque Studio esté cerrado. Se alternan los trabajos con los de altares y Memopets. Hay hasta tres intentos ante errores transitorios, con dos minutos entre ellos. Una reserva interrumpida caduca a los 20 minutos.
- Los recursos de `orbit-backend/pdf/impresos/` solo contienen geometría, textos fijos y fondos. Para regenerarlos con los PDF originales verificados, ejecutar `python scripts/impresos/extraer.py POSTALES.pdf AFICHE.pdf` con PyMuPDF.
- Ejecutar `npm run build` y `node --test tests/studio-impresos.test.mjs orbit-backend/test/impresos*.test.mjs`. Para la integración, usar un clúster local desechable e indicar su puerto en `ORBIT_IMPRESOS_TEST_PORT` al ejecutar `node --test orbit-backend/pruebas/impresos.mjs`. La prueba crea una base nueva, simula la descarga y la detección y usa SQL y PDF reales.
