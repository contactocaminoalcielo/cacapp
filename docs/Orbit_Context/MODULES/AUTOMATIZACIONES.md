# Automatizaciones — qué manda Orbit solo

Ruta `/automatizaciones` (menú ADMIN; roles COORDINADOR/ADMIN). Un tablero con una tarjeta
por cada flujo que Orbit envía sin que nadie lo toque, y desde el 2026-09-18 la lista
contacto por contacto de cada uno con el acuse real de Meta y el botón de relanzar.

## Los flujos (catálogo `FLUJOS` en `orbit-backend/src/automatizaciones.js`)

| clave | qué manda | tabla que lo registra | interruptor (`config_operativa`) |
|---|---|---|---|
| `imagenes_contacto1` | enlace para subir las fotos, primer contacto (migr. 263) | `solicitud_imagenes_contactos` (`numero = 1`) | `IMAGENES_CONTACTO_1.activo` |
| `imagenes` | 2º y 3er contacto de solicitud de imágenes | `solicitud_imagenes_contactos` (`numero >= 2`) | `SOLICITUDES_IMAGENES.seguimiento_activo` |
| `aviso_vet` | hora del técnico a la clínica aliada | `recogidas.aviso_vet_*` | `AVISO_VET_RECOGIDA.activo` |
| `aviso_cliente` | hora a la familia por wa.me (lo manda una persona) | `recogidas.aviso_cliente_*` | — |
| `plantas` | enlace para elegir planta al cumplirse el compostaje | `planta_elecciones` | `PLANTAS.activo` |
| `aviso_tiempos` | tiempos del proceso (certificado, fotos, recordatorios) al ingresar al cuarto frío (migr. 214) | `avisos_tiempos_ingreso` | `AVISO_TIEMPOS.activo` |
| `seguimiento_recordatorios` | línea de tiempo del pedido: un aviso por etapa, siete en total (migr. 268). Ver [SEGUIMIENTO_RECORDATORIOS.md](SEGUIMIENTO_RECORDATORIOS.md) | `seguimiento_avisos` | `SEGUIMIENTO_RECORDATORIOS.activo` |
| `aviso_capsula` | qué contiene la Cápsula de los Recuerdos (con foto) y dónde quedó, al guardar el técnico el recibo con la entrega (migr. 245) | `avisos_capsula` | `AVISO_CAPSULA.activo` |
| `mitad_compostaje` | «va con normalidad» + invitación a visitar | `avisos_mitad_compostaje` | `MITAD_COMPOSTAJE.activo` |
| `digitales` | enlaces de las piezas digitales | `digitales_envios` | `DIGITALES.envio_automatico_activo` |
| `grupales` | certificado del proceso grupal | `reportes_grupales_envios` | — |
| `oferta_posterior` | oferta comercial ~60 días tras el fallecimiento, con 4 botones (migr. 210) | `ofertas_posteriores` | `OFERTA_POSTERIOR.activo` |

`oferta_posterior` usa `arranqueAlEncender` (como condolencias): al encenderla, `arranque_desde` pasa
a ser ese día. Su relanzamiento NO reenvía una oferta que Meta sí entregó. Detalle en
[VENTAS_POSTERIORES.md](VENTAS_POSTERIORES.md).

`imagenes_contacto1` (David, 2026-12-22) usa `arranqueAlEncender`. `/jobs/contactos-imagenes`
prepara las solicitudes a las 7:00 y `/jobs/contacto1-imagenes` las envía cada 10 min, en día
hábil, desde `hora_desde` (9) hasta las 18:00. Reserva el contacto 1 (`ENVIANDO`) ANTES de ir a
Meta: si el proceso se cae, a los 30 min queda en ERROR «Envío interrumpido» y solo lo repite una
persona. Se reintenta solo (3 veces en total, con 1 h de por medio) lo que Meta contestó que
rechazaba; nunca un corte de red. Vive en su propio módulo de config porque
`SOLICITUDES_IMAGENES.arranque_desde` ya es el del 2º y 3er contacto. El acuse real se ve en
`/imagenes` («Le llegó», «No le llegó»). `?dry=1` cuenta lo que saldría sin enviar, aunque esté
apagado. Durante una ausencia (migr. 254) sigue saliendo de lunes a viernes, salvo festivos de ley
(`festivos-colombia.js`); el 2º y el 3er contacto sí se pausan.
Prueba: `tests/integracion/contacto1-imagenes/prueba.mjs`.

`aviso_tiempos` (REPORTE ORBIT 2026-11-20) también usa `arranqueAlEncender`. Lo dispara
`cuarto_frio.fecha_ingreso_real` (NUNCA `fecha_ingreso`, que es la creación del servicio):
el job `/jobs/aviso-tiempos` corre cada 10 min de 7:00 a 20:00 y toma los ingresos de las
últimas `horas_max_atraso` (48). El texto por plan sale de
`orbit-backend/src/aviso-tiempos-reglas.js` (pruebas en `tests/aviso-tiempos.test.mjs`):
certificado a 3 días hábiles solo en eco-grupal, básico, standard, desamparado, Ángel y
básico sin recordatorios; recordatorios «días del plan a +2» **desde que llegan las fotos**;
el Memopet aparte con su `tiempo_produccion_dias` (15); compostaje individual «2 a 3
meses». `POST /jobs/aviso-tiempos?dry=1` devuelve el mensaje que recibiría cada familia sin
escribir ni enviar, aunque el flujo esté apagado. Plantilla `tiempos_ingreso_cuarto_frio`
(`scripts/crear-plantilla-aviso-tiempos.mjs crear|estado`).

`aviso_capsula` (REPORTE ORBIT 2026-12-01) también usa `arranqueAlEncender`. La señal es el
recibo del técnico **GUARDADO con «Entrega de recordatorios básicos»** (`datos_form.entrega_rec_basicos`)
**y** la «Cápsula de recuerdos» del plan (origen PLAN/VIP) en ENTREGADO — la pone el trigger de la
migr. 147 con esa casilla; el checklist de la recogida NO se guarda. Job `/jobs/aviso-capsula` cada
10 min de **8:00** a 20:00 (minuto 6; familias en duelo, nada antes de las 8 — el job también lo
revisa). 🩸 La ventana (`horas_max_atraso`, 24) se ancla al **PRIMER recibo GUARDADO del servicio** y a
`recogidas.fecha_realizada`, nunca al recibo con la casilla: cada guardado inserta una fila nueva
(migr. 224) y copia la casilla, así que un recibo regenerado semanas después no reabre el aviso. El
relanzar no actúa con el flujo apagado ni fuera de esa ventana. Sale por la línea
de FAMILIAS (`lineaDePublico(pool, 'CLIENTE')`) con la plantilla `capsula_recuerdos_entregada`
(UTILITY, cabecera de IMAGEN; `{{1}}` mascota, `{{2}}` la frase del lugar con las reglas de
`localidad_servicio` (migr. 177): `COALESCE(NULLIF(r.tipo_lugar,''), s.punto_recogida, 'DOMICILIO')` y
la clínica `COALESCE(r.aliado_id, s.aliado_origen_id)`: CLINICA_ALIADA → «pídela en <clínica>»,
DOMICILIO → «escríbenos», otro → la frase condicional). La
foto: `AVISO_CAPSULA.imagen_url` (https pública) o el archivo asignado a la cabecera en Plantillas →
Datos. Nunca a un número del personal activo ni de una veterinaria (últimos 10 dígitos): esos quedan
EXCLUIDO. Reglas puras en `orbit-backend/src/aviso-capsula-reglas.js` (pruebas en
`tests/aviso-capsula.test.mjs`); `POST /jobs/aviso-capsula?dry=1` muestra el texto de cada familia
sin enviar. Plantilla: `scripts/crear-plantilla-aviso-capsula.mjs crear <foto>|estado`.

Agregar un flujo = una fila en `FLUJOS` (conteos) y una en `FUENTES` (lista de contactos).

## Endpoints (`orbit-backend/src/index.js`)

| método y ruta | qué hace |
|---|---|
| `GET /automatizaciones/resumen` | conteos por flujo (hoy / 7 / 30 días / histórico / errores / pendientes), interruptor y plantilla |
| `POST /automatizaciones/:clave/activo` `{activo}` | enciende o apaga (lista blanca `INTERRUPTORES`) |
| `GET /automatizaciones/:clave/envios?estado=&q=&dias=` | lista de contactos con acuse cruzado; `estado` ∈ todos · llego · enviado · sin_acuse · error · pendiente; `dias` 0 = todo |
| `POST /automatizaciones/:clave/envios/:id/relanzar` | vuelve a enviar ese contacto con la función de envío de su flujo |

Todo se cuenta y filtra en SQL: las tablas pasan de mil filas y PostgREST corta en 1000
sin avisar. La lista devuelve máximo 400 filas; los conteos de las pestañas son de toda
la ventana.

## «Le llegó» no es «se envió»

Cada flujo guarda el id del mensaje de Meta (wamid) y `whatsapp_mensajes` recibe los
acuses del webhook (`sent → delivered → read`, o `failed`). El módulo
`automatizaciones-envios.js` cruza ambos: un registro ENVIADO cuyo acuse dice `failed`
se muestra como **No llegó** y se puede relanzar. Si no hay wamid (envío por GHL, registro
manual, wa.me) el acuse queda vacío y se muestra «sin acuse».

## Reglas del relanzamiento

- Reutiliza la función de envío del flujo (`forzarContacto`, `avisarVetRecogida`,
  `enviarAvisoPlanta`, `enviarAvisoMitad`, `enviarAutomatico`, `enviarReporte` con
  `reenvio:true` y motivo fijo). Nunca manda por su cuenta.
- Solo destraba el candado del flujo cuando un fallo lo dejó cerrado: un ENVIANDO
  huérfano de más de una hora pasa a ERROR; un ENVIADO con acuse `failed` pasa a ERROR
  (o suelta la reclama del aviso a la vet).
- **Nunca relanza lo que sí llegó** (`delivered` / `read`): responde 409 «Ya le llegó».
  Para eso cada módulo tiene su reenvío con motivo.
- El botón «Relanzar N» de la pestaña manda de a 20, uno tras otro, y marca en la fila
  el motivo de cada fallo.
- El aviso a la vet respeta su interruptor (apagado → no relanza). Los demás no lo miran.

## Frontend

`src/pages/Automatizaciones.jsx` (tarjetas e interruptores) y
`src/components/automatizaciones/PanelEnvios.jsx` (la lista, se despliega con
«Ver contactos» dentro de la tarjeta).
