# Cojines y cristales en Producción

Con el [turno único de Studio](./TURNO_STUDIO.md) activo, tanto la generación manual como la automática quedan en cola hasta la noche. En este modo, las migraciones 274 y 275 y el coordinador son necesarios. La reserva se guarda con la recepción, el envío a OpenAI sólo se intenta en el turno asignado. La edición de textos y la aprobación humana siguen disponibles durante el día.

## Uso en el tablero

En **Producción**, abre la línea de **Cojín**, **Cristal** o **Portarretrato** y pulsa **Diseño personalizado con IA**. Portarretrato es el nombre interno del cristal (migración 212). Se toma la línea concreta, incluidas las compras sin servicio. Las versiones corresponden a esa línea, incluso si se fabrican varias unidades iguales. Los roles habilitados son PRODUCTOR, COORDINADOR y ADMIN.

1. Elige la foto del recordatorio y el estilo. Si falta la foto, usa la carga habitual en el ítem o el detalle de la compra. Comprueba quién eligió la foto y, si fue el equipo, documenta la autorización. Confirma que existe permiso para enviar esa foto a OpenAI.
2. Revisa el nombre y la dedicatoria. Se lee el nombre de la mascota del pedido y, en el cristal, el primer campo de texto con contenido que corresponda a dedicatoria, mensaje, frase o leyenda, en ese orden. Las líneas múltiples del campo se conservan. Si el texto no está identificado queda vacío. Las correcciones sólo cambian el arte.
3. **Generar con IA** solicita una edición de pago. Puedes cerrar y volver. **Nueva variante** parte de una foto del pedido y tiene un coste nuevo. **Guardar corrección** reutiliza la imagen ya generada y conserva la versión anterior sin otra edición de pago.
4. Compara los rasgos, el pelaje, la pose y el encuadre en la vista ampliada. Revisa el nombre, las tildes y todos los renglones. Si la IA cambió la mascota o produjo letras o decoración que interfiera con la placa, retira la versión con motivo o genera una alternativa.
5. **Seleccionar versión** deja pendiente la aprobación. Registra por separado la confirmación del cliente o la autorización interna, con su evidencia y la revisión visual. **Descargar PDF** sólo aparece para la versión aprobada vigente. El editor no envía mensajes ni cambia el estado de producción. Marca el ítem listo por el procedimiento habitual cuando corresponda.
6. Si se reemplaza la foto elegida o cambian los datos de origen, revisa de nuevo. Para cambiar un arte ya aprobado, primero retíralo con motivo. Si la pieza ya estaba lista, vuelve a ponerla en proceso antes de modificarla. Si se decide seguir manualmente, retira las versiones activas con motivo. Se conservan en el historial.

El cojín se imprime sobre A4 vertical, 210 × 297 mm y 2480 × 3508 píxeles. El cristal mide 110 × 160 mm, con 1299 × 1890 píxeles. Imprime al **100 %** sin ajustar a la página. El lienzo usa 300 ppp nominales. El detalle de la fotografía depende de la imagen y la edición. Para el cristal se encaja el retrato entero y se prolongan sólo los bordes hasta cubrir el formato.

## Primer borrador automático

En los servicios creados a partir de la fecha de activación, el portal ofrece un permiso **opcional y desmarcado** por cada cojín o cristal elegible. La familia elige una foto y puede autorizar el envío de esa imagen completa a OpenAI para un borrador. Si cambia la foto debe elegir de nuevo. No hace falta que Producción programe la línea. El estilo inicial para cojín es dorado y el de cristal es natural.

El permiso v1 queda ligado al servicio, la línea, la URL específica y la revisión del pedido en `arte_permisos`. La negativa prevalece sobre una programación anterior e impide generar con IA en el panel. El permiso general de carga nunca sustituye esta decisión. Una autorización sólo dispara el primer intento de la entrega en curso. No se recuperan permisos anteriores para cobrar después. Los servicios previos, las ofertas que aún no tienen línea, las compras y los reemplazos no entran en este automatismo.

En Producción, abre **Diseño personalizado con IA** para ver el borrador y compararlo con la foto. Si no hay versión, actualiza el estado y comprueba los límites antes de cualquier acción manual. Los errores de arte no invalidan la entrega de fotos. No hay aprobaciones, mensajes ni impresiones automáticas.

### Programación individual opcional

Si se habilitan los dos interruptores, Producción puede pulsar **Programar borrador** antes de la carga en el portal del servicio. Debe constar permiso explícito para esa línea, la foto que elija la familia y el coste. Se elige el estilo y se registra la evidencia. Es cancelable mientras esté pendiente. La autorización general del portal por sí sola no programa diseños.

- Sólo se ofrece en servicios abiertos con nombre, sin versiones ni fotos previas, que piden una sola imagen. Las compras y los casos de varias fotos se hacen manualmente.
- El disparador corre después del `COMMIT` de una entrega nueva de la familia. Comprueba el pedido, la mascota, la única URL enviada para el ítem, su ubicación y que siga siendo la actual. Cuando hay programación previa también valida el rol activo del responsable y conserva el estilo elegido. Un portal antiguo sin campo de IA sólo puede disparar esa programación expresa. No procesa el histórico, los reenvíos ya recibidos ni reemplazos del personal.
- Si el proceso se interrumpe, la configuración se apaga o se alcanza un límite, abre la línea, actualiza el estado y revisa el consumo. Si queda una programación pendiente con las fotos ya recibidas, cancélala antes de generar manualmente. No hay reintentos de pago en segundo plano ni recuperación automática de pedidos anteriores.
- Los cambios de foto o datos posteriores invalidan la versión para aprobación e impresión. Una solicitud ya aceptada por el proveedor podría haberse cobrado.

## Activación en un entorno autorizado

1. Hacer copia de seguridad y aplicar `migrations/272_arte_personalizado.sql` con el usuario de migraciones. Requiere las tablas de servicios, permisos de fotos y compras y los roles existentes `anon`, `authenticated` y `orbit_backend`. La migración no crea diseños ni modifica pedidos históricos. Las tablas de arte quedan privadas con RLS. Verificar permisos del proceso del backend sobre las tablas de catálogo, personal, roles, autorizaciones y pedidos.
2. Instalar las dependencias de `orbit-backend` con sus paquetes nativos opcionales de `sharp` y reconstruir el servicio según el procedimiento habitual. Montar el volumen privado `arte_data` en `/data/arte`, con permiso de escritura y respaldo junto con la base de datos. Compartirlo entre réplicas si las hubiera. No exponerlo por nginx. Publicar el frontend con las fuentes locales y el backend con sus rutas autenticadas bajo `/api/produccion/arte` cuando esté autorizado.
3. Configurar **sólo en el servidor** los interruptores del ejemplo `orbit-backend/.env.example`. Para Compose, crear previamente `/etc/orbit/arte` con propietario root y permisos 0700. Provisionar el archivo `ARTE_OPENAI_API_KEY` en esa carpeta con permisos 0600 por el canal de secretos. Se monta en modo de sólo lectura únicamente en el backend. Su retirada impide nuevas ediciones sin reiniciar. No incluir la clave en variables VITE, clientes, logs ni en control de versiones.

| Variable | Valor inicial y efecto |
|---|---|
| `ARTE_OPENAI_API_KEY_FILE` | Compose fija la ruta privada del secreto. Fuera de Compose, si no se indica ruta, se puede inyectar directamente la variable exclusiva `ARTE_OPENAI_API_KEY`. |
| `ARTE_IA_ACTIVA` | `false`. `true` habilita las nuevas solicitudes manuales. |
| `ARTE_IA_PORTAL` | `false`. Con ambos interruptores en `true` permite programación individual y, con fecha de activación, el permiso opcional del portal. |
| `ARTE_IA_FAMILIA_DESDE` | Instante de activación en UTC ISO 8601 con sufijo Z. Vacío o inválido deshabilita el consentimiento automático para servicios nuevos. Mantener la fecha al reiniciar. |
| `ARTE_LIMITE_DIARIO` | 20 intentos en una ventana móvil de 24 horas para todo el equipo. |
| `ARTE_LIMITE_ITEM` | 4 intentos en 24 horas por recordatorio. |
| `ARTE_DATA_DIR` | `/data/arte`. Fuera de la raíz pública. |
| `STORAGE_PUBLIC_BASE` | Base HTTPS de Storage de Orbit terminada en `/storage/v1/`. Sólo se aceptan rutas propias del pedido. |
| `STORAGE_ANON_KEY` | Sólo si el gateway exige `apikey` para el bucket privado de evidencias. Se usa además la sesión de quien consulta. |

Los límites cuentan intentos reservados, incluidos fallos para los que no se conoce la facturación. Cero impide nuevas solicitudes. Hay hasta tres ediciones simultáneas en el conjunto de la aplicación y una por línea. Para detener nuevas ediciones, poner ambos interruptores en `false` y reiniciar el servicio conservando el volumen y la migración. El historial se puede revisar sin clave de OpenAI.

## Datos y verificación

El servidor descarga la foto desde Storage, rechaza redirecciones, valida formato y tamaño, aplica orientación y elimina metadatos. Se admiten JPEG, PNG y WebP estáticos de hasta 25 MiB y 80 megapíxeles. Para HEIC/HEIF pide una copia compatible por el flujo habitual. Se envían los píxeles de la foto completa (puede haber personas o información visible en el fondo) y las instrucciones del estilo. No se adjuntan el nombre, la dedicatoria, las URL del pedido ni los datos de contacto. Verificar antes del piloto que la autorización y el tratamiento con el proveedor cubren la imagen completa.

Se usa una única [edición multipart de OpenAI](https://developers.openai.com/api/reference/resources/images/methods/edit/) por intento, con `gpt-image-2.6-sunburst`, calidad y complejidad medias, y espera de hasta 240 segundos. El adaptador exige una imagen de 2400 × 2400 o 1312 × 1968. El archivo base JPEG se guarda por UUID en el volumen. PostgreSQL almacena datos de composición, autor, elección de foto, aprobación y eventos. El PDF se reconstruye al descargar con el mismo lienzo de revisión y las fuentes locales. No se guarda un PDF independiente. Un proceso interrumpido se muestra como error tras ocho minutos al volver a consultar.

La verificación de cierre se ejecuta sobre ambas tablas de producción. Sólo exige aprobación vigente cuando hay una versión activa. Una programación pendiente, un intento fallido o únicamente versiones retiradas no bloquean un trabajo manual. La interfaz verifica también la vigencia antes de exportar.

### Pruebas sin llamadas externas

Desde la raíz, con dependencias instaladas en los dos paquetes y Chromium de Playwright disponible, ejecutar

```sh
node --test orbit-backend/pruebas/arte-proveedor.test.mjs orbit-backend/pruebas/arte-flujo.test.mjs
node tests/arte-panel.mjs
node tests/arte-portal.mjs
node tests/arte-impresion.mjs
npm run build
```

Definir `ARTE_PG_BIN` con la carpeta de binarios de PostgreSQL para incluir la prueba de migración y API. Crea una instancia local temporal con datos sintéticos. Sin esa variable se omite la parte de integración con PostgreSQL. `ORBIT_ARTE_CAPTURAS` es un directorio opcional de capturas de la interfaz.

Antes de activar la programación, validar en un entorno autorizado el acceso a Storage público y privado, la cuota, los permisos del modelo y el primer pedido de prueba con fotos propias autorizadas. Comparar orejas, cola, mirada, manchas y pose con la fuente. Verificar el texto y medir una impresión física de cada formato. Las pruebas simuladas no evalúan la fidelidad fotográfica del proveedor ni el resultado de la impresora.
