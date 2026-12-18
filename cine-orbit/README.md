# Videos conmemorativos en Orbit

Entra en Digitales → Videos. La API consulta los pedidos de VIDEO en proceso cada cinco minutos y arma la cola privada. El pedido debe tener nombre, cinco fotos del mismo servicio, cinco cualidades y dos dedicatorias. Se omiten pedidos cancelados, entregados, enviados o ya publicados. Cada selección tiene una huella y cada corte un identificador. Si se corrigen los datos de origen, el corte anterior pierde acceso desde la bandeja. Para cambiar una foto usa una URL diferente.

La edición de cine dura al menos un minuto y termina con el logo durante la carrera tras la mariposa. El motor sin red genera una ilustración aproximada de perro o gato con el color estimado. Si faltan referencias claras vuelve a analizar las fotos. Sin un personaje comprobable detiene el corte. Va de un pedido en uno, con dos CPU como límite y Mesa sin GPU. El archivo se compone en 1280 × 720 y se escala a 1920 × 1080. En el servidor, la capa 3D se calcula en 768 × 432 y el cierre en 768 × 324. La ilustración no reproduce fielmente cada animal. La detección de personas es orientativa. Examina los originales y el sonido.

Los roles Administrador, Coordinador y Productor pueden acceder si tienen Digitales. Las alternativas de montaje son automático y dedicatorias pausadas. Crear un corte vuelve a tomar la selección de Orbit. Antes de aprobar revisa el MP4. Aprobar sin publicar deja un registro privado y bloquea cambios en ese corte. Un pedido con advertencia de privacidad no se puede subir mediante el módulo.

## Conectar YouTube

1. Un administrador debe activar YouTube Data API v3 en el proyecto de Google Cloud de la empresa y configurar la audiencia. En pruebas incluye al responsable del canal como usuario de prueba.
2. Crea un cliente OAuth de aplicación web con la URI exacta https://orbit.orbitacac.com/api/digitales/cine/google/callback y descarga el JSON. Evita compartir credenciales por chat o correo.
3. En Digitales → Videos → YouTube selecciona el archivo y autoriza el canal en Google. Al regresar comprueba el nombre. La cuenta se guarda cifrada en el servidor. Desconectar elimina la copia local. También puedes revocar acceso en la cuenta de Google.
4. La salida inicial mantiene CINE_PUBLICAR en «no». Solo tras autorización para una prueba interna, habilitar explícitamente en la configuración de la API. Probar con un pedido interno autorizado antes de utilizar datos de familias. Exigir aprobación, permiso documentado, solo mascota y audiencia. Se solicita oculto y se confirma canal, procesamiento y visibilidad antes de registrar el enlace. Ante un resultado incierto, revisar YouTube Studio y conciliar antes de reintentar. La pestaña de videos no envía mensajes.

## Operación técnica

La aplicación de Digitales consume /api/digitales/cine/ por nginx. La API reutiliza la imagen del backend, su verificación de sesión y roles. Requiere la base del backend actual, migración 250 y la configuración externa de Postgres y JWT. El servicio de video no reinicia el backend principal. El modelo YOLOX de OpenCV se instala por separado y se valida por SHA-256 en vision_local.py. Para construir imágenes, usa desde la raíz los archivos cine-orbit/Dockerfile y cine-orbit/API.Dockerfile. Antes de activar el motor prueba render.py --prueba en un contenedor sin red con CAMINO_EGL=1 y el directorio del modelo en /model. Las pruebas de API se ejecutan con node --test tests/cine-orbit.test.mjs tests/registro-estudio.test.mjs. La segunda requiere PGLITE_PATH.

Los datos de la cola, archivos privados y claves residen fuera del repositorio en /opt/orbit-cine. Protege las copias de respaldo. La retención se gestiona según la política de la empresa. La cola persiste tras reinicio y reinicia el plano completo si se interrumpe el render. La publicación incierta nunca se reintenta automáticamente. Para detener generación suspende cine-motor y desactiva CINE_PRODUCIR en el servicio cine-api. Para revertir el acceso público retira únicamente el fragmento de nginx de la ruta de Videos, valida y recarga nginx. Conserva los archivos privados y los registros para conciliación.

## Bases 3D y revisión

El motor prepara 17 perfiles caninos y 4 felinos en /cola/modelos. Las proporciones proceden de morfologia.py. Los nombres equivalentes comparten la misma base. Las fotos, los colores y las señales de contraste se calculan por pedido y quedan fuera del catálogo. El caché de Mesa se conserva en el mismo volumen. Cada película se vuelve a renderizar.

Para usar un personaje se requiere una base compatible y dos archivos distintos con una sola mascota de la especie registrada, confianza suficiente y sin personas detectadas en esas referencias. Si falla la primera lectura, el segundo análisis compara las detecciones originales y reflejadas. Una foto con una persona puede corroborar la especie pero no aporta color ni medidas al segundo análisis. Las vistas con varios animales detectados se excluyen de la recuperación. Exige archivos distintos, rostro claro sin personas y base de raza compatible. La recuperación siempre queda en privado. Si la evidencia sigue siendo insuficiente se solicita corregir las referencias. El sistema no determina identidad ni aprende anatomía a partir de aprobaciones. Comparar siempre cara, orejas, color y marcas con las fotos. Si se corrige la raza en Orbit, solicitar otro corte antes de aprobar.

## Equipo de producción de video

En Digitales → Videos, abrir Equipo de producción en cada corte nuevo. Los cortes anteriores mantienen sus aprobaciones y no se procesan de nuevo hasta que se solicita otro montaje. Cada etapa registra en resultado.json el rol y la decisión, sin duplicar los textos ni las fotos de la familia.

1. Identidad usa YOLOX sobre originales, comprueba la especie, estima el pelaje y consulta el catálogo según la raza registrada. Requiere revisión humana del parecido.
2. Montaje consulta hasta 20 decisiones manuales aprobadas por especie desde esta versión. Con al menos cinco muestras y 80 % de lectura pausada, añade dos segundos a cada página de dedicatoria de futuros pedidos automáticos. Un ajuste manual tiene prioridad. Se excluyen los paisajes, las decisiones automáticas y las aprobaciones cuyo hash no corresponde al archivo. La memoria de preferencias se reconstruye a partir del historial privado. No hay reentrenamiento neuronal.
3. Fotografía calcula el encuadre a partir de los límites detectados y usa YOLOX otra vez sobre el inicio de cada acercamiento. Si falla, muestra la fotografía completa. Una posible persona en el segundo análisis mantiene el pedido privado.
4. Sonido calcula el nivel medio y limita el pico de la mezcla estéreo antes de comprimirla.
5. Control de calidad verifica el archivo decodificado a dos muestras por segundo y comprueba el audio. Un error detiene el corte. Solo una persona puede aprobar el resultado.

El motor funciona sin red. Las etapas no invocan modelos generativos remotos, no publican ni cambian permisos de difusión. Ejecutar desde estudio_video con el entorno del motor `python -m unittest test_equipo test_morfologia`. Probar la API desde la raíz con `node --test tests/cine-orbit.test.mjs tests/registro-estudio.test.mjs`.

## Montaje del prado

El personaje aparece en la portada, las dedicatorias y la carrera detrás de la mariposa en el cierre. Las cinco páginas del álbum muestran las fotografías originales. La duración puede variar según las dedicatorias.

## Frase de cualidades

Cada montaje nuevo agrupa las cinco respuestas en una frase durante la carrera después de la tercera fotografía. Los planos de fotos no llevan rótulos individuales. La frase se puede revisar en Equipo de producción → Montaje. Las dos dedicatorias mantienen su orden y contenido. Los textos largos se distribuyen en varias tomas de hasta dos líneas y la duración se adapta a la lectura.

El módulo semblanza.py usa reglas locales en español. Distingue adjetivos y sustantivos conocidos, corrige algunas tildes en la frase generada y conserva la selección original. Si no reconoce la combinación, cita las respuestas sin asumir que son rasgos. Revisar nombres propios y respuestas ambiguas antes de aprobar. Ejecutar python -m unittest test_semblanza test_prado test_morfologia test_equipo en el entorno del motor.

## Rendimiento del motor

El contenedor trabaja sin red, en serie y con un límite de dos CPU. Con `CINE_GEOMETRIA=1` y Mesa en el servidor, las tomas con texto descartan solo las columnas cubiertas por el fondo del rótulo. Se deja margen para la interpolación y la luz. La carrera final usa todo el ancho.

El motor recuerda hasta 320 MiB de mapas de distancia y material comprimidos sin pérdida en la memoria del proceso. Las claves distinguen especie, morfología, pose, cámara, tamaño y tiempo. Se calcula de nuevo la apariencia con el pelaje y las marcas actuales. Los mapas no contienen fotos, textos ni colores. La memoria comienza vacía en cada reinicio. El primer cálculo o un cambio de pose puede requerir el trabajo completo.

Para comparar muestras, ejecutar `python validar_geometria.py` dentro de una instancia aislada de la imagen con `CAMINO_EGL=1`. La prueba compara las huellas de los píxeles con y sin la optimización, también cuando cambia el pelaje. Para desactivar el uso de mapas y el recorte, configurar `CINE_GEOMETRIA=0` y recrear solo el motor con la cola libre.

En `resultado.json`, `renderSeconds` es el tiempo de proceso sin la espera en cola. `stageSeconds` acumula segundos por tipo de escena y control de calidad. La suma excluye preparación, audio y cierre del codificador. `geometryHits` y `geometryMisses` cuentan accesos a mapas ya calculados y cálculos nuevos. Al comparar tiempos se deben anotar la duración, el número de escenas 3D, el uso de mapas y la carga del host.

## Presencia e identidad

Cada corte nuevo se contrasta con el mismo montaje sin el personaje. Se verifica un fotograma de cada plano 3D de la película decodificada, incluida la carrera antes del logo. El informe enlaza la comprobación con las huellas del video y de las cinco fotos ordenadas. La API, la automatización y el reproductor rechazan verificaciones incompletas. Los cortes anteriores sin esta prueba necesitan una nueva generación para aprobarse. El control confirma que el personaje es visible en las muestras. El equipo sigue a cargo de revisar el parecido y los permisos.

En Videos, **Correcciones privadas** permite comparar cortes de reemplazo sin cambiar los enlaces en Digitales. Se muestran durante siete días y solo admiten reproducción en la bandeja autenticada. No se usan como fuente de publicación ni entrenamiento. Si se confirmó la forma de las orejas en una toma de un perro criollo, esa anotación se aplica solo a la huella exacta de la foto de referencia de la copia privada.

Ejecutar en el motor las pruebas de test_presencia, test_equipo, test_morfologia, test_prado, test_geometria y test_semblanza. Al actualizar, desplegar juntos el motor, la API de Cine y el control de calidad con la misma verificación de presencia.