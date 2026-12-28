# DATA_MODEL.md — Modelo de datos Orbit (sincronizado con DB real)

> **IMPORTANTE:** Los nombres de PKs y columnas son exactamente los de la DB de Supabase.
> Antes de escribir cualquier query, leer también `feedback_db_corrections.md` en memoria.

## Entidades principales

### Cliente — tabla `clientes`
- `id_cliente` (UUID) — PK
- `nombre`, `apellido`
- `telefono` — campo crítico para notificaciones
- `email`
- `documento`
- `tipo_cliente` — enum: `NORMAL | VIP | RECURRENTE`
- `notas` — observaciones generales (no existe `barrio` ni `localidad`)
- `fecha_creacion`

### Mascota — tabla `mascotas`
- `id_mascota` (UUID) — PK
- `cliente_id` (UUID FK → `clientes.id_cliente`)
- `nombre`
- `especie_id` (integer FK → `especies.id`) — 1=Perro, 2=Gato, 3=Conejo, 4=Ave, 5=Hámster, 6=Pez, 7=Reptil, 8=Otro
- `raza`
- `peso` (kg)
- `tamano` — enum: `"Pequeño" | "Mediano" | "Grande" | "Mini" | "Gigante"` (con tildes)
- `sexo` — enum: `"Macho" | "Hembra"` (primera letra mayúscula)
- `fecha_fallecimiento`
- `observaciones`

### Servicio — tabla `servicios`
- `id` (UUID) — PK
- `mascota_id` (UUID FK → `mascotas.id_mascota`)
- `plan_id` (UUID FK → `planes.id`)
- `aliado_origen_id` (UUID FK → `aliados.id_aliado`) — veterinaria/aliado que refirió
- `estado` — ver estados en MODULES/SERVICIOS.md
- `estado_pago` — enum: `PENDIENTE | PARCIAL | COMPLETO`
- `canal_entrada` — enum: `DIRECTO | ALIADO | REFERIDO | REDES_SOCIALES | GOOGLE | CLIENTE_ANTIGUO`
- `tipo_acompanamiento` — enum: `PRESENCIAL | VIDEOLLAMADA | EVIDENCIA`
- `origen` — texto libre
- `valor_total` (numeric)
- `descuento_adicional` (numeric, default 0)
- `descuento_adicional_motivo` (text)
- `medios_pago` (jsonb)
- `responsable_id` (UUID FK → `personal.id`)
- `fecha_creacion`, `fecha_confirmacion`, `fecha_cierre`
- `observaciones`
- **Cancelación** (agregadas 2026-06-12, migración `2026-06-12_cancelacion_servicios.sql`, todas nullable):
  - `cancelado_en` (timestamptz)
  - `cancelado_por` (UUID FK → `personal.id`)
  - `motivo_cancelacion` (text) — valores de `MOTIVOS_CANCELACION` en Kanban.jsx
  - `observacion_cancelacion` (text)
  - `etapa_cancelacion` (text) — estado del servicio al momento de cancelar

### Plan — tabla `planes`
- `id` (UUID) — PK
- `nombre`, `codigo`
- `tipo_proceso` — cremacion | aquamacion | compostaje | cementerio
- `es_grupal` (boolean)
- `genera_devolucion` (boolean)
- `descripcion`
- `activo` (boolean)
- **Planes presequiales** (excluir de Registro): BRONCE, PLATA, ORO_EXCLUSIVO, DIAMANTE, VITALICIO

### Recolección — tabla `recogidas`
- `id` (UUID) — PK
- `servicio_id` (UUID FK → `servicios.id`)
- `tecnico_id` (UUID FK → `personal.id`)
- `direccion`, `tipo_lugar`
- `contacto_nombre`, `contacto_telefono`
- `zona`
- `fecha_programada`, `hora_estimada`
- `estado`
- `evidencia`
- `novedad`

### Cuarto Frío — tabla `cuarto_frio`
- `id` (UUID) — PK
- `servicio_id` (UUID FK → `servicios.id`)
- `nevera_id` (FK → `neveras.id`)
- `fecha_ingreso`, `fecha_salida`
- `observaciones`

### Nevera — tabla `neveras`
- `id` — PK
- `nombre` — ej. "N1", "N2"...
- `capacidad_kg` (numeric) — NO `capacidad`

### Produccion — tabla `produccion` (o similar)
- `id` (UUID) — PK
- `servicio_id` (UUID FK → `servicios.id`)
- `tipo_proceso`
- `estado`
- `fecha_inicio`, `fecha_fin`
- `responsable_id`
- `observaciones`

### Recordatorio — tabla `recordatorios`
- `id` (UUID) — PK — NO `id_recordatorio`
- `nombre`, `descripcion`
- `precio_base` (numeric) — precio fijo, no editable por usuario

### Servicio-Recordatorio — tabla `servicio_recordatorios`
- `id` (UUID) — PK
- `servicio_id` (UUID FK → `servicios.id`)
- `recordatorio_id` (UUID FK → `recordatorios.id`)
- `origen` — enum: `PLAN | VIP | ADICIONAL | INDEPENDIENTE | REMOVIDO`
- `estado` — enum: `PENDIENTE | EN_PROCESO | LISTO | ENTREGADO | NA`
- `cantidad` (integer)
- `subtotal` (numeric)
- `disenador_id`
- `fecha_inicio`, `fecha_aprobacion`, `fecha_finalizacion`
- `observaciones`

### Aliado — tabla `aliados` (≡ Veterinarias en el negocio)
- `id_aliado` (UUID) — PK
- `nombre`
- `telefono`, `whatsapp` — NO `contacto_telefono`
- `direccion`
- `contacto_principal`
- `vip` (boolean) — NO `es_vip`
- `modalidad_comision` — enum: `DESCUENTO_INMEDIATO | CREDITO_ACUMULADO | FACTURACION_MENSUAL`
- `horario` (jsonb) — formato: `{ "lun": { "apertura": "08:00", "cierre": "18:00" }, ... }`
- `estado`, `observaciones`

### Comisión (lógica, no tabla propia aún)
- Las comisiones se calculan desde `config_comisiones` (plan_id + es_vip + volumen mensual)
- Tramos volumen: 0-5 svc=10%, 6-15=12%, 16+=15%
- VIP: tasas fijas por tipo plan (32% grupal, 27% individual, 10% eco-grupal)
- **Pendiente**: crear tabla `comisiones` para registro por servicio con estado pagada/pendiente

### Solicitud de servicio — tabla `solicitudes_servicio`
- `id` (UUID) — PK
- Cliente, mascota, plan, veterinaria/aliado (datos del formulario público)
- `estado` — `PENDIENTE | CONVERTIDO | DESCARTADO`
- RLS: INSERT para anon, ALL para authenticated

### Personal — tabla `personal`
- `id` (UUID) — PK
- `nombre`
- `rol_principal_id` (integer FK → `roles_personal.id`) — NO columna `rol`
- Join para nombre del rol: `select('*, roles_personal!rol_principal_id(nombre)')`
- `activo`

### Roles — tabla `roles_personal`
- `id` (integer) — PK
- `nombre` — ver lista en ROLES_AND_PERMISSIONS.md

### Auditoría — tabla `auditoria`
- **PENDIENTE DE IMPLEMENTAR**
- Diseño en DATA_MODEL original: id, entidad, entidad_id, accion, usuario_id, valor_anterior, valor_nuevo, fecha, observacion

### Ofertas del portal — tablas `ofertas`, `oferta_planes`, `oferta_respuestas` (migración 078)
Ver `MODULES/OFERTAS.md`.
- `ofertas.id` (UUID) — PK · `titulo`, `descripcion`, `imagen_url`
- `ofertas.recordatorio_id` (UUID FK → `recordatorios.id`) — qué se vende
- `ofertas.precio_oferta` (numeric) — **fuente de verdad del cobro**; `precio_lista` es solo el tachado de display (NULL → `recordatorios.precio_base`)
- `ofertas.orden` (int) — menor = mayor prioridad; solo se muestra la primera aplicable
- `ofertas.aplica_todos_planes` (bool), `vigencia_desde/hasta` (date), `activo` (bool)
- `oferta_planes` — `oferta_id` × `plan_id` (UNIQUE), planes donde se muestra
- `oferta_respuestas` — `respuesta` ∈ `ACEPTADA | RECHAZADA`, `precio_ofrecido` (snapshot),
  `servicio_recordatorio_id` (el adicional creado). **UNIQUE (servicio_id, oferta_id)** = candado anti doble cobro
- RLS: solo `authenticated` (ALL en catálogo, SELECT en respuestas). `anon` NO tiene acceso —
  el portal las lee por el backend propio. Bucket público `ofertas` para la foto del anuncio.

### Compras de recordatorios sin servicio — tablas `compras_recordatorios`, `compra_recordatorio_items`, `compra_recordatorio_pagos`, `compra_recordatorio_eventos` (migración 168)

Ver [MODULES/COMPRAS_RECORDATORIOS.md](../MODULES/COMPRAS_RECORDATORIOS.md).

- `compras_recordatorios.id` (UUID) — PK · `numero` (int, secuencia propia, se muestra CR-n)
- `cliente_id` → `clientes.id_cliente` · `mascota_id` → `mascotas.id_mascota` (la mascota puede estar VIVA)
- `total` numeric · `valor_pagado` — **la mantiene el trigger** `trg_compra_rec_pagos`; nunca escribirla
- `estado_pago` — **columna generada** (PENDIENTE / PARCIAL / COMPLETO); no existe UPDATE posible
- `anulada_en`, `anulada_por`, `motivo_anulacion` — CHECK: o los tres o ninguno. No hay DELETE
- `compra_recordatorio_items`: `nombre` y `precio_unitario` son **snapshot** del catálogo; `subtotal` generada;
  `estado` ∈ `PENDIENTE | EN_PROCESO | LISTO | ENTREGADO`; `datos_cliente` jsonb con la MISMA forma que
  `servicio_recordatorios.datos_cliente`; `imagenes_urls` text[] guarda **rutas** del bucket `evidencias`, no URLs
- `compra_recordatorio_pagos`: `monto > 0`, `metodo` ∈ `EFECTIVO|TRANSFERENCIA|NEQUI|DAVIPLATA|TARJETA|OTRO`, `comprobante_path`
- `compra_recordatorio_eventos.tipo` ∈ `CREADA | PAGO | ESTADO_ITEM | DATOS_ITEM | ANULADA | NOTA`
- `autorizaciones_datos.origen` gana el valor `COMPRA_RECORDATORIOS`
- RLS: `authenticated` solo SELECT. Escribe **solo `orbit_backend`** (GRANT explícito, incluida la secuencia)
- Migr. 170: `orbit_contadores.produccion` suma las líneas PENDIENTE de compras no anuladas; ambas tablas en `supabase_realtime`
- Migr. 200/210: `origen` ∈ `INTERNO | CATALOGO_WEB | OFERTA_POSTERIOR` (CHECK). Migr. 210: `venta_posterior_id` → `ventas_posteriores.id`

### Oferta posterior al servicio — tablas `ofertas_posteriores`, `ventas_posteriores`, `venta_posterior_eventos`, `oferta_exclusiones` (migración 210)

Ver [MODULES/VENTAS_POSTERIORES.md](../MODULES/VENTAS_POSTERIORES.md).

- `ofertas_posteriores`: una por servicio (`servicio_id` UNIQUE) · `codigo` text UNIQUE (32 hex, llave del portal)
  · `estado` ∈ `PENDIENTE | ENVIANDO | ENVIADO | ERROR | EXCLUIDO` · `fecha_programada` date
  · `respuesta` ∈ `RECORDATORIOS | PREEXEQUIALES | CEDULAS | NO_DESEA` · `forzada` bool (reincluida a mano)
- `ventas_posteriores`: UNIQUE (`oferta_id`, `categoria`) · `categoria` ∈ `RECORDATORIOS | PREEXEQUIALES | CEDULAS`
  · `estado` ∈ `INTERESADO | FORMULARIO_INICIADO | FORMULARIO_COMPLETO | PENDIENTE_PAGO | PAGO_REPORTADO |
  PAGO_VALIDADO | PENDIENTE_CONTRATO | CONTRATO_GENERADO | AFILIACION_ACTIVA | COMPRA_REGISTRADA | CERRADA_SIN_VENTA`
  · `solicitud` jsonb (plan, propietario, mascotas) · `valor_lista`, `descuento_pct`, `valor` = precio POR MASCOTA congelado
  · `pago_cliente` jsonb = lo que la familia DECLARA · `pago_validado_en/por` = lo que una persona confirmó
  · CHECK `ventas_post_contrato_exige_pago`: sin `pago_validado_en` no admite PENDIENTE_CONTRATO / CONTRATO_GENERADO / AFILIACION_ACTIVA
- `venta_posterior_eventos`: bitácora (`tipo` libre, `detalle` jsonb, `por` NULL = la familia o el sistema)
- `oferta_exclusiones`: `cliente_id` y/o `tel10` (últimos 10 dígitos) · `origen` ∈ `FAMILIA | EQUIPO` · se RETIRA (`retirado_en`), no se borra
- `autorizaciones_datos.origen` y `afiliacion_contratos.descuento_motivo` ganan el valor `OFERTA_POSTERIOR`
- RLS: las cuatro tablas están **cerradas a `anon` y `authenticated`** (sin políticas). Solo las lee y escribe `orbit_backend`
- Config: `config_operativa` módulo `OFERTA_POSTERIOR` (20 claves)

### Línea de tiempo de los recordatorios — `seguimiento_recordatorios` y `seguimiento_avisos` (migración 268)

Ver [MODULES/SEGUIMIENTO_RECORDATORIOS.md](../MODULES/SEGUIMIENTO_RECORDATORIOS.md).

- `seguimiento_recordatorios`: PK `servicio_id` · `codigo` (32 hex, secreto del enlace) · `plazo` · una hora por etapa
  (`recibidas_en`, `diseno_en`, `casi_listos_en`, `listos_en`, `con_mensajero_en`, `en_ruta_en`, `entregados_en`); vuelve a NULL si la etapa deja de cumplirse
- `seguimiento_avisos`: UNIQUE(`servicio_id`, `etapa`) · `estado` ∈ `ENVIANDO | ENVIADO | ERROR | OMITIDO` · `mensaje_id` (wamid)
- RLS: `anon` sin acceso, `authenticated` solo lee, `orbit_backend` escribe
- Config: `config_operativa` módulo `SEGUIMIENTO_RECORDATORIOS` (8 claves)

### Aviso de tiempos al ingresar al cuarto frío — tabla `avisos_tiempos_ingreso` (migración 214)

Ver [MODULES/AUTOMATIZACIONES.md](../MODULES/AUTOMATIZACIONES.md).

- Una por servicio (`servicio_id` UNIQUE) · `estado` ∈ `ENVIANDO | ENVIADO | ERROR | EXCLUIDO` (CHECK)
  · `plan_codigo`, `fecha_ingreso` (copia de `cuarto_frio.fecha_ingreso_real`) · `mensaje` = texto completo que recibió la familia
  · `mensaje_id` (wamid) · `intentos` (el job reintenta un ERROR hasta 3)
- Se crea YA en `ENVIANDO` (la fila es el candado): un ENVIANDO huérfano no se reintenta solo; se relanza desde /automatizaciones
- RLS: `authenticated` lee y escribe (política `avisos_tiempos_auth_all`); `orbit_backend` con GRANT
- Config: `config_operativa` módulo `AVISO_TIEMPOS` (10 claves: `activo`, `plantilla`, `arranque_desde`, `planes`,
  `planes_certificado`, `planes_sin_recordatorios`, `dias_certificado`, `meses_compostaje`, `horas_max_atraso`, `max_envios_por_corrida`)
- Índice nuevo `idx_cuarto_frio_ingreso_real` en `cuarto_frio (fecha_ingreso_real)`
- La misma migración corrige catálogo: `planes.dias_entrega_prometidos` de ECO_GRUPAL 20 → 8 y
  `recordatorios.tiempo_produccion_dias` de Memopet / Memopet Promocion 8 → 15

### Aviso de la Cápsula de los Recuerdos — tabla `avisos_capsula` (migración 245)

Ver [MODULES/AUTOMATIZACIONES.md](../MODULES/AUTOMATIZACIONES.md).

- Una por servicio (`servicio_id` UNIQUE) · `estado` ∈ `ENVIANDO | ENVIADO | ERROR | EXCLUIDO` (CHECK)
  · `recibo_id` → `recibos_tecnico(id)` (SET NULL) · `tipo_lugar` y `clinica` (reglas de `localidad_servicio`, migr. 177)
  · `fecha_entrega` (`created_at` del PRIMER recibo GUARDADO del servicio: el ancla de la ventana) · `motivo_exclusion`
  · `mensaje` · `mensaje_id` (wamid) · `intentos` (reintenta un ERROR hasta 3)
- RLS: `authenticated` solo lee (`auth_read`); `anon` sin nada (REVOKE explícito); escribe `orbit_backend` (GRANT SELECT/INSERT/UPDATE)
- Config: `config_operativa` módulo `AVISO_CAPSULA` (6 claves: `activo`, `plantilla`, `arranque_desde`, `imagen_url`,
  `horas_max_atraso`, `max_envios_por_corrida`)

### Elección de planta — tablas `plantas`, `planta_elecciones`, `planta_adicionales` (migraciones 149/150)

Ver [MODULES/PLANTAS.md](../MODULES/PLANTAS.md).

- `plantas.id` (UUID) — PK · `nombre` (UNIQUE), `descripcion`, `imagen_url`, `orden`, `activo`
- `plantas.precio` (numeric) — **fuente de verdad del cobro** del extra; el navegador nunca manda precios
- `plantas.elegible` (bool) — aparece entre las opciones que la familia escoge (va incluida)
- `plantas.adicional` (bool) — se ofrece con su precio. CHECK: al menos uno de los dos
- `planta_elecciones.servicio_id` (UUID FK) — **UNIQUE**, candado anti-duplicado del job
- `planta_elecciones.lote_item_id` (UUID FK → `lotes_tenjo_items.id`, ON DELETE SET NULL)
- `planta_elecciones.estado` ∈ `PENDIENTE | ENVIADO | ELEGIDA | ERROR | CANCELADA`
- `planta_elecciones.codigo` — **es `servicios.codigo_fotos`**, el mismo secreto del portal de fotos
- `planta_elecciones.fecha_cumplida` (date) — `fecha_compostaje_inicio + meses_compostaje` del item.
  ⚠️ **Leerla siempre con `::text`**: como DATE llega a Node como Date de JS y rompe los cálculos
- `planta_elecciones.planta_nombre` — snapshot; el catálogo puede cambiar después
- `planta_adicionales` — `nombre`/`precio_unitario` son snapshot.
  **UNIQUE (eleccion_id, planta_id)** = candado anti doble cobro
- `v_plantas_pendientes` — vista del tablero, con `security_invoker = true`
- RLS: `authenticated` (ALL en catálogo y elecciones, SELECT en adicionales). `anon` NO accede.
  GRANTs explícitos a **`orbit_backend`** (los ALTER DEFAULT PRIVILEGES no lo cubren).
  Bucket público `plantas` para las fotos del catálogo

### Cubículos de Tenjo — tablas `cubiculos`, `lotes_tenjo_items` (migraciones 055 / 155)

Ver [Tenjo_Salidas_Compostaje.md](../../Tenjo_Salidas_Compostaje.md).

- `cubiculos.codigo` — columna **GENERADA** (`ZONA-T-NN`, ej. `AZUL-P-05`). No se escribe a mano
- `cubiculos.capacidad` smallint NOT NULL DEFAULT 1, CHECK 1–20 (migr. 155) — cuántas mascotas
  caben a la vez. **NO existe `cubiculos.estado`**: la ocupación se DERIVA de los items
- `lotes_tenjo_items.cubiculo_id` + `cubiculo_liberado_en` (timestamptz) / `cubiculo_liberado_por` —
  ocupa el cubículo ⟺ `cubiculo_id IS NOT NULL AND cubiculo_liberado_en IS NULL`
- `lotes_tenjo_items.cubiculo_salida` (date, migr. 155) — el día en que **salió la mascota**,
  editable. Distinto de `cubiculo_liberado_en`, que es cuándo se pulsó el botón
- `lotes_tenjo_items.fecha_compostaje_inicio` + `meses_compostaje` numeric(3,1) CHECK IN (2, 2.5, 3)
- ⚠️ El índice único `uq_cubiculo_ocupado` **ya no existe** (migr. 155): lo reemplaza el trigger
  `fn_cubiculo_cupo`, que bloquea la fila del cubículo (`FOR UPDATE`) y rechaza pasarse del cupo
- `fn_compostaje_espera_salida(uuid)` / `fn_recalcular_limite_compostaje(uuid)` +
  trigger `trg_item_salida_limite` — el plazo de entrega de los recordatorios (ver BUSINESS_RULES RN085)

### Visitas a la planta — tabla `visitas_tenjo` (migraciones 059 / 159)
- Estados: `SOLICITADA` (la pidió la familia por el portal) → `PROGRAMADA` → `REALIZADA | CANCELADA`.
  Índice único parcial `ux_visitas_tenjo_solicitud_viva`: **una sola visita viva por servicio**
- `fecha_visita` date, `hora_visita` time, `franja` (`MANANA|TARDE`), `personas`, `novedades`,
  `origen` (`COORDINACION|PORTAL_CLIENTE`), `confirmada_en/por`, `realizada_en/por`
- **Reprogramar** (14-oct-2026, sin migración) mueve la MISMA fila (fecha + hora) y anota
  «↻ Reprogramada (antes: …)» en `novedades`; una `SOLICITADA` reprogramada queda `PROGRAMADA`

### Afiliaciones pre-exequiales — cancelación (migración 175)
- `afiliaciones.cancelada_en` timestamptz · `cancelada_por` uuid → `personal(id)` ·
  `motivo_cancelacion` text (catálogo `MOTIVOS_CANCELACION` en `src/lib/afiliaciones.js`:
  `CAMBIO_CIUDAD|NO_RENUEVA|ECONOMICO|INCONFORME|OTRO_PROVEEDOR|OTRO|VENCIMIENTO`) ·
  `detalle_cancelacion` text
- **Trigger `trg_afiliacion_sello_cancelacion`** — BEFORE UPDATE OF `estado`: al entrar a
  `CANCELADA` sella `cancelada_en` y, si nadie puso motivo (el job de vencimientos), deja
  `VENCIMIENTO`; al salir de `CANCELADA` (Reactivar) limpia los cuatro campos
- Las 92 canceladas antes del 14-oct-2026 tienen motivo NULL («sin motivo registrado»)

### Afiliaciones pre-exequiales — recordatorios de pago enviados (migración 225)
- Tabla `afiliacion_recordatorios_pago`: `id` uuid · `afiliacion_id` → `afiliaciones(id)` ·
  `contrato_id` → `afiliacion_contratos(id)` (ambos ON DELETE CASCADE) · `tipo` ∈ `CUOTA|RENOVACION` ·
  `cuota_numero` int (obligatorio y > 0 solo en CUOTA; NULL en RENOVACION, CHECK
  `afil_rec_pago_cuota_numero`) · `monto` numeric(12,2) (lo que decía el mensaje) ·
  `canal` (`WA_ME`) · `enviado_por` → `personal(id)` · `enviado_por_nombre` · `enviado_en`
- Una fila por clic en «Cobrar cuota» / «Recordar cuota» / «Recordar». La marca ✓ de la pantalla
  vale mientras siga pendiente lo mismo: la misma cuota del mismo contrato, o la renovación del
  mismo contrato. «Enviado» = se abrió el wa.me, no hay acuse.
- RLS `auth_full` (authenticated); anon sin acceso; `orbit_backend` solo SELECT. La pantalla la lee
  en consulta APARTE (`cargarRecordatoriosPago`, nunca lanza).

### Bandas de peso — `planes_precios.peso_min_gr / peso_max_gr` (migración 226)
- Cada banda cubre hasta 1 kg por encima de su nombre, kilo exacto: `1-10KG` 1000–11000 ·
  `11-20KG` 11001–21000 · `21-35KG` 21001–36000 · `36-60KG` 36001–61000. `PETIT` 0–999 y `FELINO` (techo NULL) sin cambio.
- Espejo en código: `src/lib/rangosPeso.js` (`RANGO_GRAMOS`, `rangoPorPeso`, `precioAngelRespaldo`)
  para los portales, Configuración y el respaldo de Ángel. Cambiar los dos juntos.

### Entrega — tabla `entregas` (cobro en la puerta: migración 151)
- **Un servicio puede tener más de una fila** (migración 271). No usar `.maybeSingle()` por
  `servicio_id`: la fila de trabajo la da `entregaVigente()` de `src/lib/entregaParcial.js`.
- `es_parcial` bool: entregó recordatorios y no cerró el servicio. `servicios.entrega_parcial_en`
  (también en `v_kanban`) guarda la fecha y se conserva después del cierre final.
- Estados: `PENDIENTE | DISPONIBLE | ASIGNADA | EN_CAMINO | ENTREGADA | FALLIDA | REPROGRAMADA`.
  ⚠️ `PENDIENTE` es un cascarón del trigger `fn_post_crear_servicio`, **no** "lista para entregar"
- `mensajero_id`, `publicada_en/por`, `tomada_en` (distingue "la tomó del pool" de "se la asignaron"),
  `aceptada_en`, `fecha_realizada` (date, fecha LOCAL), `hora_realizada` (time)
- `foto_entrega_url`, `foto_firma_url`
- **Cobro (migr. 151):** `cobro_monto` numeric(12,2) · `cobro_metodo` text
  (`EFECTIVO|TRANSFERENCIA|NEQUI|DAVIPLATA|TARJETA|OTRO`) · `cobro_comprobante_path` text
  (ruta en el bucket `evidencias`) · `cobro_registrado_en` timestamptz ·
  `cobro_registrado_por` uuid → `personal(id)` · `cobro_no_realizado_motivo` text
- CHECKs: o cobró (monto + medio + quién) **o** explicó por qué no —nunca ambos—, y un medio que
  no sea EFECTIVO/OTRO **exige comprobante**
- **Trigger `trg_entrega_sigue_servicio_entregado` (migración 173)** — AFTER UPDATE OF `estado` en
  `servicios`: cuando el servicio pasa a `ENTREGADO`, su entrega `DISPONIBLE` o `ASIGNADA` pasa a
  `ENTREGADA` (con `fecha_realizada` y una nota). **No toca `EN_CAMINO`**: esa la cierra el
  mensajero con su cobro. No escribe `cobro_*`, así que no mueve el cuadre

### Cuadre — tablas `cuadres_tecnico`, `cuadre_items`
- `cuadre_items.es_entrega` bool + `entrega_id` uuid → `entregas(id)` (**migración 152**): la fila
  es plata recibida al ENTREGAR, no al recoger. Se fecha por el día del cobro, no por
  `servicios.fecha_ingreso`. `false`/NULL en todas las filas anteriores, así que los cuadres
  CERRADOS siguen dando las mismas cifras
- UNIQUE parcial `(cuadre_id, entrega_id)`: una entrega no entra dos veces al mismo cuadre
- ⚠️ **Un servicio puede tener DOS filas en el mismo cuadre** (su recogida y su entrega). Todo lo
  que descarte "por servicio" tiene que mirar la clase de fila — ver la cabecera de la migr. 152
- `cuadre_items.es_ingreso_adicional` bool + `ingreso_adicional_id` uuid →
  `tecnico_ingresos_adicionales(id)` (**migración 244**): plata que el técnico recibió por fuera de
  los servicios. **Sin `servicio_id`** a propósito. Entra por barrido (`fecha <= hasta`, no anulado,
  sin cuadre CERRADO); solo el efectivo suma a lo que entrega. UNIQUE parcial `(cuadre_id,
  ingreso_adicional_id)`
- `tecnico_ingresos_adicionales` (**migración 244**): `tecnico_id`, `valor` (>0, ≤ 20 M), `metodo`
  (los 6 del recibo), `tipo` (SALDO_SERVICIO/CARTERA_VETERINARIA/ABONO/OTRO), `concepto`,
  `pagador`, `referencia`, `soporte_path` (obligatorio si no es EFECTIVO), `servicio_id` y
  `aliado_id` solo de referencia, `fecha` (Bogotá, la pone la RPC), `registrado_por/en`, `estado`
  REGISTRADO/VALIDADO/ANULADO, `validado_por/en`, `validacion_nota`, `validado_al_cerrar`,
  `anulado_por/en/motivo`, `cuadre_id` (CERRADO, lo escribe el trigger), `idempotency_key`.
  RLS: lee el técnico lo suyo y coordinación todo; **sin escritura directa** (solo RPCs
  `registrar_/validar_/anular_ingreso_adicional`). Trigger `trg_ingresos_adicionales_al_cerrar`
  en `cuadres_tecnico` sella y valida al CERRAR
- `dinero_a_entregar = efectivo_recibido − total_reconocido − ajustes_manuales` (piso $0).
  Solo el **EFECTIVO** se le atribuye a la persona; lo digital es `digital_empresa`

### Adjuntos de WhatsApp — tabla `whatsapp_media`
- Una fila por mensaje (`mensaje_id` único), `archivo` bytea, `mime`, `bytes`, `sha256`,
  `transcripcion` (Whisper), `error` (**se registra también cuando falla**, para que la bandeja
  diga por qué en vez de dejar un hueco)
- `nombre` text (**migración 153**) — con qué nombre se baja el archivo. Hace falta porque el
  texto de una plantilla no lo contiene y un certificado caía como `whatsapp-<id>.pdf`
- Lo llenan: lo que ENTRA (webhook), lo que se manda desde la bandeja, y —desde el 10-sep— **la
  cabecera de una plantilla**, que es como sale un certificado

### Esperas de coordinación — tabla `whatsapp_esperas` (migración 171)
Alimenta la alerta "X espera respuesta" cuando el agente le promete a alguien que coordinación
le responde. Ver BUSINESS_RULES RN089–RN090.
- `whatsapp_etiquetas.alerta` text — `NULL | ESPERA | INMEDIATA`. Es un **dato**: se cambia con UPDATE.
  INMEDIATA: `URGENTE_TECNICO`, `REPROGRAMAR_RECOGIDA`. `SOLICITUD` no avisa (ya tiene columna en el Kanban)
- `whatsapp_esperas`: `id`, `phone_number_id` + `contacto` (FK compuesta → `whatsapp_contactos`),
  `etiqueta_id` (NULL si la abrió una **promesa** detectada en el texto, no una etiqueta), `nivel`
  (`ESPERA|INMEDIATA`), `motivo`, `abierta_en`, `cerrada_en`, `cierre` (`RESPUESTA|MANUAL`), `cerrada_por`
- **Una sola abierta por conversación** (índice único parcial `WHERE cerrada_en IS NULL`). Si el
  agente vuelve a escalar, es la misma espera: sube de nivel pero el reloj no vuelve a cero
- La abre el backend (`abrirEspera` en `whatsapp-cloud.js`) **solo por el agente**, nunca por una
  etiqueta puesta a mano. **No abre nada en la línea del agente `FAMILIAS`** (24-sep): se decide
  por `agente_wa.phone_number_ids`, no por un id fijo
- Se cierra sola al listarla (`GET /whatsapp/esperas`) si hubo un OUT con `enviado_por` después de
  `abierta_en`. No cuentan los envíos fallidos ni los de campañas. Responder por fuera de Orbit
  (Zolutium, WhatsApp Manager) **no** la cierra: para eso está "Ya lo resolví por teléfono"

### Bitácora del servicio — tabla `novedades_servicio`
- `tipo_novedad` (CHECK: `NOTA`, `PAGO_RECIBIDO`, `RECATEGORIZACION_PESO`, …), `descripcion`,
  `valor_ajuste`, `registrado_por` (FK → `personal.id`), `created_at`
- Traza del valor (**migración 089**): `valor_antes` / `valor_despues` (siempre en pareja) y
  `motivo_valor` (`PESO|PLAN|ADICIONAL|ITEM_QUITADO|COMISION|CORRECCION`)
- Concepto del pago (**migración 174**): `concepto_pago` text (NULL = saldo general) y
  `servicio_recordatorio_id` (FK → `servicio_recordatorios.id`, `ON DELETE SET NULL`) cuando el
  pago es de un adicional. Lo abonado a un ítem = suma de `valor_ajuste` de sus `PAGO_RECIBIDO`
  (`conceptosPagoServicio` en `src/lib/servicios.js`). Ver BUSINESS_RULES RN091–RN093
- Recategorización visible (**migración 241**): `recategorizacion` jsonb (solo `RECATEGORIZACION_PESO`
  que movió el precio: `rango_antes`/`rango_despues` como `planes_precios.rango_nombre`,
  `peso_antes_kg`/`peso_despues_kg`, `valor_plan_antes`/`valor_plan_despues`, `motivo`, `origen`
  GESTION|KANBAN|TECNICO) y validación `revisado_por` (FK → `personal.id`) / `revisado_en`.
  Trigger `trg_avisar_recategorizacion` → `notificaciones` tipo `RECATEGORIZACION_PESO` a
  ADMIN/COORDINADOR; RPC `validar_recategorizacion(p_novedad_id text, p_servicio_id uuid)`.
  Lectura en `src/lib/recategorizacion.js`

## Relaciones críticas
- `servicios → mascotas` vía `mascota_id` → para llegar a cliente: `mascotas(nombre, clientes(nombre, apellido))`
- `servicios → aliados` vía `aliado_origen_id`
- `servicio_recordatorios` es la tabla puente servicios ↔ recordatorios
- `recogidas.tecnico_id` es donde vive el técnico de la recolección (no solo en servicios)
- Comisión DESCUENTO_INMEDIATO: `valor_total` en DB = precio ya descontado; precio original = `valor_total + comision_aliado`

## Nota JOIN cuarto_frio
No hacer JOIN directo `servicios → cuarto_frio` — falla silenciosamente. Usar DOS queries separadas y mergear client-side.
