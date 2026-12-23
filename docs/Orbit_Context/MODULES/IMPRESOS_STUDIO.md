# Postales y afiches en Orbit Studio

## Del portal a la impresión

1. En **Diseños**, consulta los dos papeles de las postales, su reverso y la posición de las seis fotos del afiche.
2. En **Agentes**, el piloto automático prepara un PDF por pedido cuando llegan las fotos solicitadas por el catálogo. Con el piloto en pausa se puede generar desde la cola. Los cambios de configuración se comparten con el resto del taller.
3. En **Cola → Postales** o **Cola → Afiche**, abre la prueba. Pulsa la imagen para ampliarla. Cada posición indica qué foto se utilizó, su resolución en papel y los ajustes aplicados.
4. En **Ajustar fotos**, selecciona una posición, la imagen de origen y el modo de encuadre. En manual puedes variar la ampliación y desplazar la imagen sobre el espacio sobrante. Cambia la luz, la intensidad de color o la nitidez. Para conservar el aspecto original, desmarca el retoque automático y deja los tres valores en cero. Al generar la nueva prueba se retira la anterior.
5. Comprueba el nombre, las orejas, el rostro y las frases. Al aprobar se habilita la descarga individual en Studio y Producción. En **Cola → Postales → Armar lote** puedes reunir entre dos y cuatro pedidos aprobados en el orden que marques, con todas sus copias. El máximo por lote es de 40 parejas y 40 MiB.
6. Imprime al 100 % con el ajuste de página desactivado. Valida el registro de las dos caras y el color en papel antes de una tirada. El taller no imprime físicamente, no envía mensajes ni cambia el inventario o los estados de Producción.

| Pieza | Composición | Papel |
| --- | --- | --- |
| Postal personalizada | Las cantidades 1 y 2 producen una pareja. Para cantidades mayores se divide entre dos y se redondea hacia arriba. La primera foto va a la izquierda y la segunda a la derecha. Se propone un fondo estable por pedido, dorado o mármol, que puede cambiarse en revisión. | A3 vertical según el original, 842,25 × 1190,25 pt. Cuatro parejas por hoja, con las posiciones vacías en blanco. Cada frente va seguido de su reverso. Dúplex por borde largo. |
| Afiche | El curador elige la mejor de las cinco primeras fotos para la almohadilla según el detalle, la proporción y la resolución. Las otras cuatro van en los dedos y la sexta en el corazón. Las posiciones guardadas en revisión prevalecen. | 842,25 × 1218,75 pt, unos 29,7 × 43 cm. Una página por copia a una cara. |

Se usa el nombre de la ficha. El orden viene de la lista de fotos del recordatorio. Si el catálogo pide menos fotos que espacios, se repiten en orden y se exige revisión. Si sobran fotos, el equipo puede elegir las que entran en cada espacio. Para cubrir todos los marcos con fotos distintas, configura dos para las postales y seis para el afiche. Los archivos de otra línea solo se aceptan con el registro de reutilización de Producción dentro del mismo servicio.

## Calidad y privacidad

El Curador consulta el servicio local de visión que ya utiliza el altar. El Maquetador cruza las franjas de la cabeza con los contornos de la plantilla. Si una oreja toca el borde o la cabeza no cabe, busca un encuadre que mantenga los ojos visibles. Sin ojos detectados, usa el detalle local de la foto sin ampliar. Si tampoco hay un punto fiable, conserva la foto entera sobre una copia desenfocada. Las tres alternativas exigen revisión. La prueba se obtiene del PDF con Poppler. El afiche muestra la página completa. Las postales muestran la primera pareja y los reversos que se repetirán según la cantidad.

Se corrige la orientación EXIF, se mide el detalle antes de enfocar y se procesa el recorte en sRGB hasta 300 ppp sin ampliar los píxeles de origen. El ajuste automático modera la exposición y la saturación y aplica nitidez sobre la luminosidad. La exigencia del Curador y el rigor de Calidad siguen los umbrales del altar. Aunque se desactive la aprobación humana, las alertas, las instrucciones libres, los controles apagados y los cambios manuales requieren revisión.

Cada versión se guarda en una tabla privada. Coordinación y administración revisan y aprueban. Producción descarga solo el PDF aprobado vigente. Cambiar la ficha, las fotos, el orden, la cantidad o las reglas del equipo invalida la versión anterior. Se conservan los ajustes manuales mientras no cambien las fotos, su orden ni el tipo de pieza. Como en el altar, cada reemplazo debe tener una URL nueva.

## Instalación y validación

- Aplicar `migrations/267_studio_impresos.sql` sobre el entorno de Studio con las migraciones del taller de altares y Memopets. Confirmar que `orbit_backend` accede a las tablas de producción y al registro de reemplazos.
- Reconstruir `orbit-backend` y `orbit-altar` y publicar el frontend. El contenedor incluye Poppler y las dos fuentes de Fontsource. Se reutilizan `RECORTE_URL`, `STORAGE_PUBLIC_BASE` y, si se necesita, `STUDIO_PDFTOPPM`.
- El aviso posterior al guardado del portal activa el servicio de impresión. Cada minuto revisa pendientes aunque Studio esté cerrado. Se alternan los trabajos con los de altares y Memopets. Hay hasta tres intentos ante errores transitorios, con dos minutos entre ellos. Una reserva interrumpida caduca a los 20 minutos.
- Los recursos de `orbit-backend/pdf/impresos/` solo contienen geometría, textos fijos y fondos. Para regenerarlos con los PDF originales verificados, ejecutar `python scripts/impresos/extraer.py POSTALES.pdf AFICHE.pdf` con PyMuPDF.
- Ejecutar `npm run build` y `node --test tests/studio-impresos.test.mjs orbit-backend/test/impresos*.test.mjs`. Para la integración, usar un clúster local desechable e indicar su puerto en `ORBIT_IMPRESOS_TEST_PORT` al ejecutar `node --test orbit-backend/pruebas/impresos.mjs`. La prueba crea una base nueva, simula la descarga y la detección y usa SQL y PDF reales.
