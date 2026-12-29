# Línea de tiempo de los recordatorios (migración 268)

Pedido de David, 2026-12-23: que la familia sepa en qué va su pedido «como una guía en línea»,
con un WhatsApp en cada etapa. **Se entrega APAGADO.**

- Página pública: `/#/recordatorios/CODIGO` (`src/pages/SeguimientoCliente.jsx`;
  colores del logo, fuentes y dibujos en `src/components/portal/Seguimiento.jsx`). Muestra también cada
  recordatorio físico con su estado (`estadoPieza`) y la foto de la mascota, que sale reducida por
  `/api/portal/seguimiento/CODIGO/foto` sin exponer su URL.
- Reglas y textos (puro): `orbit-backend/src/seguimiento-recordatorios-reglas.js`.
- Lectura, envío y job: `orbit-backend/src/seguimiento-recordatorios.js`.
- Interruptor: `/automatizaciones` → «Línea de tiempo de los recordatorios».

## Las siete etapas

| # | Etapa | Se cumple cuando |
|---|---|---|
| 1 | Fotos recibidas | la familia termina el portal de fotos |
| 2 | Inicio del diseño | algún físico deja PENDIENTE, o un digital entra EN_PROCESO |
| 3 | Pronto a finalizar | 70 % de TODAS las piezas terminadas, **o** todos los físicos terminados |
| 4 | Listos | servicio en LISTO o EN_ENTREGA |
| 5 | Con el mensajero | `entregas.estado = ASIGNADA` |
| 6 | En camino | `entregas.estado = EN_CAMINO` (**no** `servicios.EN_ENTREGA`: el Tablero lo pone al asignar) |
| 7 | Entregados | servicio en ENTREGADO |

- No cuentan: `REMOVIDO`, `NA`, ceremonias y lo que recoge el técnico (`recordatorios.recolecta_tecnico`:
  huella, mechón, cápsula), que pasa a EN_PROCESO el día de la recogida.
- El 70 % solo no sirve con 1 o 2 físicos (0 de 272 pedidos lo alcanzaban antes de Listo); por eso la
  segunda condición (242 de 274).
- Compostaje individual que recibe al final (`recordatorios_anticipados` no es true): solo vale «todos
  los físicos terminados», y el primer aviso habla de la planta en vez de días.
- Sin ningún físico que elaborar no hay seguimiento.
- Entregado sin mensajero: la página omite las etapas 5 y 6.

## Los avisos

Job `POST /jobs/seguimiento-recordatorios` cada 5 min, 8:00 a 19:00. Los estados se escriben desde el
navegador, así que el backend los LEE; no hay disparadores.

- **Uno por etapa y servicio, para siempre**: `UNIQUE(servicio_id, etapa)`, reclamado (`ENVIANDO`) antes de
  ir a Meta. Si el estado se devuelve, la página retrocede pero no se avisa de nuevo.
- **Varias juntas → solo la más reciente**; las anteriores quedan `OMITIDO`. La 1 no se salta por la 2:
  lleva el plazo.
- 60 min de respiro entre avisos, salvo «en camino» y «entregados». «En camino» de hace más de 3 h y
  «entregados» de hace más de 2 días ya no se anuncian.
- El primero **reemplaza** a `recordatorios_recibidos_plazo`. Si el flujo está apagado, sin plantilla o no
  aplica, sale el de siempre (`avisarRecibido` en `imagenes.js`). Nunca los dos.
- Rechazo contestado por Meta: 3 intentos con 1 h de pausa. Corte de red o caída: queda en ERROR y solo lo
  repite una persona desde /automatizaciones, y solo si es la etapa en la que va el pedido.
- Fotos cargadas por el equipo (sin portal): entra al seguimiento, con la etapa 1 `OMITIDO`.
- Al encender, `arranque_desde` = hoy. Quien ya envió sus fotos no entra.

## Privacidad

El enlace usa un código propio de 32 hex (no `codigo_fotos`, que abre el portal donde se cargan datos).
**Solo la planta** (`soloPlanta`): compostaje individual sin ninguna pieza que lleve fotos («Compets sin
recordatorios»). Recorrido propio de 5 pasos (`ETAPAS_PLANTA`: 1, 4, 5, 6, 7), con plantillas propias en
`SEGUIMIENTO_RECORDATORIOS.plantilla.planta`. Sin ellas aprobadas esas familias no reciben avisos. La etapa 1
no se avisa. Entran solas al empezar el compostaje, sin necesitar `fecha_imagenes_recibidas`; las que ya
estaban listas no entran. Si agregan algo con fotos, su línea de tiempo se borra (mientras no se les haya
avisado nada) y entran de nuevo cuando lleguen las fotos, con su confirmación y su plazo.

La respuesta es una lista blanca: mascota, etapas, fechas, plazo y lo de abajo.

- `estimado`: el plazo en fechas, en días hábiles desde las fotos, sin los días de `festivos` (incluye
  los recesos del modo ausencia). Una fecha vencida nunca se muestra: queda `demorado`.
- `espera` (solo en Listos): `ESPERA_ENTREGA`, la mitad del medio de las entregas de nov-dic 2026.
- `fotoEntrega`: `/api/portal/seguimiento/CODIGO/entrega`. **Apagada** (`SEGUIMIENTO_RECORDATORIOS.foto_entrega`):
  las fotos del mensajero suelen mostrar detrás el papel del pedido con el valor a cobrar.

 `anon` no tiene permisos sobre las tablas.

## «Iniciar mi ruta» (app del mensajero)

Pone EN_CAMINO de un toque las entregas que marque de las que ya tomó; las programadas para otro día salen
sin marcar. Existe porque la salida se marcaba en la puerta: entre «salió» y «entregada» había 0,2 min de
mediana, y el aviso «en camino» no habría servido. Sirve aunque el flujo esté apagado.

## Puesta en marcha (cada paso con el visto bueno de David)

1. Aplicar `migrations/268_seguimiento_recordatorios.sql`.
2. Desplegar el backend (y la línea nueva de `deploy/crontab.txt` en el cron del VPS).
3. Desplegar el frontend: **antes** de encender, o el botón abre una página que no existe.
4. `docker exec -w /app orbit-backend node scripts/crear-plantillas-seguimiento.mjs crear` (envía las 7 a Meta);
   con `estado` se guardan cuando las siete están aprobadas (antes no se toca nada). `ver` imprime los textos.
5. Ensayo: `POST /jobs/seguimiento-recordatorios?dry=1` (no escribe ni envía).
6. Encender en `/automatizaciones`.

Pruebas: `tests/seguimiento-recordatorios.test.mjs` y `tests/integracion/seguimiento-recordatorios/prueba.mjs`.

## En la bandeja

Desde el 28-dic-2026 toda plantilla guarda en `whatsapp_mensajes.payload.vista` el texto completo y sus botones (`orbit-backend/src/plantilla-vista.js`), y la bandeja los muestra como los vio la familia. Los mensajes anteriores de otras plantillas siguen con el resumen viejo.
