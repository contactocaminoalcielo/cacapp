# Altar de vida en Orbit Studio

El portal guarda la foto en la línea del recordatorio. Tras confirmar la transacción, el backend avisa por PostgreSQL al servicio independiente `orbit-altar`. La familia no espera al generador. El servicio revisa la cola al arrancar y cada minuto aunque se pierda el aviso, también para reemplazos hechos desde Producción. No requiere tener Studio abierto.

## Uso

1. En Studio → Diseños → Altar de vida, comparar el frente y el reverso. Jardín de azahar es el frente predeterminado, con acuarela verde, flores blancas y huella dorada. Si el taller ya guardó otro diseño, se respeta su selección. El estilo se aplica a los pedidos pendientes y en proceso del taller.
2. En Agentes, comprobar el piloto automático y la aprobación humana. La configuración ya guardada se respeta. Si no hay ajustes guardados, el piloto y la revisión humana están activos. Pausar el piloto permite generar desde la cola.
3. En Cola → Altar de vida, revisar la prueba de cada mascota. La aprobación de coordinación o administración libera el PDF. Si hay una foto incorrecta, reemplazarla en Producción. El nombre y la fecha de fallecimiento se corrigen en la ficha. El sistema nunca sustituye la fecha desconocida por la del pedido.
4. En Producción, abrir el ítem y descargar su PDF aprobado. La generación no imprime, no cambia el estado del recordatorio, no genera consumo de inventario y no envía nada a la familia.

## Qué revisa el taller

| Etapa | Comprobación |
| --- | --- |
| Curador | Solo admite una foto del propio ítem o su oferta aceptada. La segmentación de Orbit mide el primer plano y el detalle interior. El umbral de varianza del laplaciano es 10 + exigencia × 0,5. Es una heurística y no identifica a la mascota. |
| Director de arte | Usa el frente seleccionado y el reverso fijo de Camino al Cielo. Comprueba en la composición que los fondos cargan y alcanzan la resolución requerida. |
| Maquetador | Centra la fotografía original con el área detectada. Si no hay detección fiable o no cabe, aplica foto completa y solicita revisión. En Horizonte se prioriza la parte superior para un primer plano. |
| Redactor | Exige nombre y fecha reales en la ficha, ajusta la letra al ancho y comprueba cada copia. No escribe dedicatorias. |
| Control de calidad | Mide píxeles por pulgada efectivos. El umbral va de 150 a 300 según el rigor. Advierte sobre letra pequeña, poco detalle o falta de análisis. |
| Preprensa | Comprueba el número de puestos, los reversos, la prueba y el archivo. Genera un único PDF A4 con pares frente y reverso, hasta dos copias por hoja según la cantidad pedida. |

La IA local interviene en el análisis visual. El resto son operaciones de composición y validaciones reproducibles. Apagar un agente o añadirle instrucciones en texto libre obliga a revisar la prueba, incluso si se desactiva la aprobación general. La instrucción aparece en el informe para cotejarla a mano. Los niveles y los diales distintos de exigencia y rigor no modifican este diseño fijo.

## Preparar el entorno

- Aplicar las migraciones 256, 257 (photobook) y 258 en orden. La 258 usa la función de coordinación de la 188. Limita los ajustes de Studio a coordinación y administración. Las pruebas y los PDF permanecen en una tabla privada con historial por ítem. Prever espacio en base de datos y copias de seguridad.
- Reconstruir primero el servicio interno `orbit-recorte` con Pillow HEIF y el modelo de cédulas. En `orbit-backend`, reconstruir ambos servicios con `docker compose up -d --build orbit-backend orbit-altar` y publicar el frontend. Se reutilizan `RECORTE_URL`, `STORAGE_PUBLIC_BASE` y Chromium de los PDF. No se necesitan claves de IA de terceros.
- El piloto incluye los altares pendientes y en proceso desde el corte operativo del 9 de junio de 2026. El generador procesa un ítem por vez y espera 15 segundos entre trabajos. Si hay un fallo transitorio hace hasta tres intentos con al menos dos minutos de espera. Detecta las reservas interrumpidas al cabo de cinco minutos.
- Los cambios de foto, ficha, cantidad, diseño o reglas invalidan el PDF anterior. Los archivos solo se sirven con sesión, rol y versión vigente. Ningún acceso público al PDF. Las URLs de las fotos deben ser únicas por subida, como en el portal.
- Validar una hoja física antes de imprimir en serie. Usar la configuración de las cédulas, A4, 100 % sin ajustar, con inversión de los dos puestos al voltear. Comprobar registro y color. No es una imposición para dúplex convencional. El dorado es tinta simulada. No se agregan marcas ni sangrados externos.
- Los reversos se exportan a 600 ppp con `python scripts/altar/extraer-reverso.py RUTA_AL_AI`. Solo se incluyen los objetos visibles del reverso y el papel sin logo. El original de Illustrator contiene otros datos y queda fuera del repositorio.

## Carga y seguimiento

El contenedor `orbit-altar` tiene un máximo de un núcleo y 1536 MiB. El modelo de encuadre vive en el contenedor compartido `orbit-recorte` y atiende de uno en uno. Revisar ambos con `docker stats orbit-altar orbit-recorte orbit-backend supabase-db`. Para pausar únicamente los altares, usar `docker compose stop orbit-altar` en el directorio del backend. Reanudar con `docker compose start orbit-altar`. Las fotos pendientes permanecen en la cola.

La duración cubre la descarga, el encuadre y la composición hasta guardar. Esta consulta resume las últimas 24 horas y no devuelve imágenes ni datos de las familias.

```sql
SELECT estado, count(*) AS versiones, round(avg(duracion_ms)/1000,1) AS segundos,
       round(sum(octet_length(pdf)+octet_length(prueba))/1048576.0,1) AS mib
FROM public.studio_altares
WHERE actualizado >= now() - interval '24 hours'
GROUP BY estado;
```

## Verificación local

- `npm run build`
- `node --test tests/studio-altar.test.mjs tests/cedula-arte.test.mjs tests/cedulas.test.mjs`
- `python orbit-recorte/test_altar.py` con las dependencias del servicio.
- `node --test orbit-backend/pruebas/altares.mjs` con `ORBIT_ALTAR_TEST_PORT` de un clúster PostgreSQL vacío desechable en localhost y `PDF_CHROMIUM_PATH` cuando haga falta. Crea una base nueva. Usa datos ficticios, contornos simulados, SQL real, la API de roles y el render real de Chromium.
