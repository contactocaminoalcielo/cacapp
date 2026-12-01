# Módulo Recibos del Técnico (TecnicoApp → tab "Recibos")

> Creado 2026-06-12. Decisión de producto: separar la recogida del recibo para salir del
> bucle de errores con la carga de comprobantes. La recogida NO depende del recibo y el
> recibo NO depende del estado en memoria de la recogida.

## Flujo separado en dos módulos

### Módulo 1 — Recogida (tab Recogidas, `CardRecogida`)
1. Técnico recibe la solicitud (INGRESADO) → inicia ruta (EN_RECOGIDA).
2. Carga foto de evidencia de la mascota (`recogidas.foto_recogida_url`).
3. Marca checklist (verificación de identidad).
4. Completa la recogida → `servicios.estado = EN_CUARTO_FRIO` + `recogidas.fecha/hora_realizada`.
5. Toast: "Servicio guardado correctamente. Ahora puedes generar el recibo desde el módulo Recibos."

**El recibo ya NO es requisito para completar la recogida** (antes `puedeCompletar`
exigía `reciboGuardado`, un useState que moría con cada reinicio de la PWA — esa era
la causa raíz del bucle).

### Módulo 2 — Recibos (tab Recibos, `ReciboTab`)
- **Fuente de verdad: la DB, nunca el estado temporal de la recogida.**
- Lista servicios del técnico con `estado IN ESTADOS_RECOGIDO`
  (`EN_CUARTO_FRIO, EN_PROCESO, EN_PRODUCCION, LISTO, EN_ENTREGA, ENTREGADO`, límite 500)
  y hace merge client-side con `recibos_tecnico` (query separado — el join inverso falla en silencio).

#### Ventana de carga (2026-09-17)
- Arranca en los **últimos `DIAS_RECIBOS_RECIENTES` = 45 días** (`pisoRecibos()`), no en
  `FECHA_CORTE`. Cargar todo desde el corte eran cientos de servicios con sus joins más tres
  consultas en lotes (`recibos_tecnico`, `cuadre_items`, `recibo_comprobantes`) en cada apertura.
- El piso se calcula en hora **local**: `fecha_ingreso` es DATE y restar sobre `toISOString()`
  corre el piso un día después de las 7 p.m. en Bogotá.
- Lo anterior se alcanza por dos puertas explícitas, y la pantalla dice siempre qué ventana muestra:
  1. el filtro de fechas ("Todo" vuelve al corte);
  2. **"Buscar en todo el historial"** (`buscarHistorial()`): consulta la DB por el término —
     nombre de mascota (`mascotas!inner` + `ilike`) y `numero_recibo`—, con y sin tildes,
     y pinta lo hallado en su propia sección *Del historial*.
- `hidratarRecibos(svcs, tecnicoId)` vive fuera del componente: la lista y la búsqueda
  **tienen que clasificar con la misma regla**, o el mismo servicio sale archivado en una
  y pendiente en la otra.

- Estado derivado por servicio (`estadoReciboDe(recibos, { conPrueba, cuadrado })`):

| Estado | Condición |
|---|---|
| `PENDIENTE_RECIBO` | sin filas en `recibos_tecnico` |
| `PENDIENTE_COMPROBANTE` | algún recibo tiene medio digital (`TRANSFERENCIA/NEQUI/DAVIPLATA/TARJETA`) con monto > 0 y sin `comprobanteUrl`, **y** no hay `conPrueba` ni `cuadrado` |
| `PAGO_PENDIENTE` | `datos_form.pago_pendiente = true` |
| `COMPLETO` | resto |

Las dos salidas que el jsonb del recibo no ve:
- `conPrueba` — comprobante subido por la oficina; cuelga del **servicio** con `recibo_id` NULL.
- `cuadrado` — el servicio entró en un `cuadre_items` cuyo `cuadres_tecnico.estado = 'CERRADO'`
  **y del propio técnico** (no de otro que también lo tocó).

#### Badge del menú (2026-09-17)
El tab llevaba `count: 0`. Ahora cuenta **servicios recogidos sin fila en `recibos_tecnico`**,
con el mismo criterio y la misma ventana que la pestaña (`pisoRecibos()`), porque un badge que
cuente distinto de lo que se ve manda a una pantalla que dice "al día".
Por eso **no descuenta los cuadrados**: la pestaña los sigue listando en "Por generar recibo".
Pide solo ids (sin joins), lee con `dbTodo` y `ReciboTab` lo refresca por `onCount` solo cuando
no hay filtro de fechas puesto.

#### Archivado (2026-09-17)
Un servicio se archiva —sección *Archivados · ya cuadrados*, la última y colapsada— solo si se
cumplen **las tres**: `estadoRecibo === 'COMPLETO'` **y** saldo `= 0` **y** cuadre CERRADO.

⚠️ Archivado **≠** "recibo completo". Un recibo COMPLETO puede tener saldo vivo cuando el valor
subió después de cobrar (adicional vendido aparte, recálculo por peso): ese sigue arriba,
mostrando su "Por cobrar". Y COMPLETO tampoco significa que el técnico ya entregó la plata —
eso solo lo dice el cuadre cerrado.

- **Estado derivado** del jsonb por compatibilidad; la fuente de verdad nueva son
  las tablas formales (ver "Modelo formal" abajo). No se agregaron estados a `servicios.estado`.

## Pagarle a la vet una comisión vieja dentro del recibo (2026-09-17, migr. 166)

Pedido de David: algunas veterinarias, al pagar el servicio del día, piden que de una vez se
les abone la comisión de un servicio **anterior** que quedó sin pagar.

- **Dónde**: solo en el recibo de **VETERINARIA**, y solo si el aliado NO es de facturación
  mensual (ahí el técnico no recoge nada). Es **opcional**: si la vet no lo pide, no se toca.
- **Qué lista**: servicios de ESE aliado con `comision_aliado > 0`, `comision_descontada = false`
  y `comision_aliado > comision_pagada`. Se muestran con mascota, fecha y monto.
- **Tope**: lo marcado nunca supera lo que la vet paga hoy. Si no cabe, se cruza hasta donde
  alcance y **el resto sigue pendiente** (la pantalla lo dice: "quedan $X pendientes").

### 🩸 Por qué NO se registra como "recogió menos"
Sería lo natural y está mal por partida doble:
- `servicios.valor_pagado` quedaría corto ⇒ el servicio del día aparecería **PARCIAL** con un
  saldo que nadie debe, vivo para siempre en la cartera.
- El cuadre compara `valor_a_recoger` (= `servicios.valor_total`) contra la suma de los medios
  del recibo ⇒ le marcaría al técnico un **faltante** por el valor de la comisión.

Por eso el cruce entra como un **medio de pago propio, `CRUCE_COMISION`**, que arma la RPC
(el front nunca lo manda como medio): suma en lo recogido, pero no es efectivo del técnico ni
dinero que le entró a la empresa.

| Dónde | Qué pasa con el cruce |
|---|---|
| `servicios.valor_pagado` del servicio de hoy | **suma** → queda COMPLETO |
| `cuadre_items.efectivo` | no suma (el técnico entrega solo lo que recibió) |
| `cuadre_items.digital` | **no suma** (a la empresa no le entró) |
| `cuadre_items.cruce_comision` | columna propia; `total_cobrado = efectivo + digital + cruce` |
| `servicios.comision_pagada` del servicio VIEJO | **sube** → deja de estar pendiente |
| `comisiones_aliados` | una fila `estado=PAGADA`, `via=CRUCE_RECIBO`, con `recibo_id` |
| `novedades_servicio` del servicio VIEJO | NOTA con el número del recibo |

Todo ocurre **dentro de la misma transacción** de `guardar_recibo_tecnico`
(`p_comisiones_pagadas`, array de `{servicio_id, monto}`). La RPC valida que la comisión esté
viva, que sea **de la misma veterinaria** y que el cruce no supere el saldo del servicio del día
(`CRUCE_INVALIDO`, `CRUCE_EXCEDE_PENDIENTE`, `CRUCE_EXCEDE_COBRO`).

⚠️ **El respaldo legacy no sabe cruzar**: si la RPC falla con comisiones marcadas, el recibo
**no se guarda** y la pantalla pide desmarcarlas y avisar a coordinación. Guardar por legacy
dejaría la comisión pendiente y el servicio PARCIAL.

⚠️ **No se toca `comision_descontada`**: esa bandera significa "el `valor_total` guardado ya
viene neto". Moverla cambiaría la plata del servicio (el cuadre le vuelve a sumar la comisión
al total a cobrar). Lo pagado vive en `comision_pagada`.

Se ve después en: el PDF y el WhatsApp del recibo (es el comprobante de la vet), **Finanzas ›
Comisiones** (estado *Pagada* + fecha, recibo y lo que quede pendiente) y la fila del cuadre
("incluye $X de comisión pagada a la vet").

## Reglas del comprobante (ReciboForm)
1. El comprobante **NO bloquea** guardar el recibo: se guarda igual y queda
   "Comprobante pendiente. Puedes reintentarlo." + novedad `NOTA` visible al coordinador.
2. Al subir comprobante con recibo ya guardado (`reciboId`), la URL se persiste
   **inmediatamente** en `recibos_tecnico.medios_pago` con read-modify-write de la fila
   (regla de [feedback_mobile_image_oom]: nunca dejar una URL solo en useState).
3. Archivos: original sin comprimir ni convertir, MIME real (`validarArchivo`), PDF/JPG/PNG/WEBP/GIF, tope 25 MB.
4. Reinicio de la PWA durante la carga: el archivo queda en stash IndexedDB
   (`recibo_{servicioId}_{idx}`) y la subida se reanuda al reabrir el recibo; el recibo
   sigue existiendo en DB como pendiente. `tecnico_recibo_sel` (localStorage) reabre el
   recibo automáticamente al volver al tab.
5. Reabrir un recibo pendiente: `ReciboTab.seleccionar()` pasa `reciboExistente` a
   `ReciboForm` → restaura `datos_form`/`medios_pago` desde la fila, `guardado=true`,
   `pagoRegistrado=true` (no doble registro de pago).

## Qué NO tocar
- El flujo de recogida (foto, checklist, completar) funciona — protegido.
- Recogida/identidad y entrega siguen comprimiendo imágenes (cámara); comprobante y
  cuarto frío NO comprimen (ver memoria `feedback_mobile_image_oom`).
- localStorage/IndexedDB son solo recovery best-effort, nunca la fuente del recibo.

## Modelo formal (2026-06-16) — robustez del flujo recibo → medio → comprobante

> Migraciones: `supabase/migrations/2026-06-16_recibos_tecnico_robustez.sql`
> (tablas) y `2026-06-16_rpc_guardar_recibo_tecnico.sql` (RPC). Aplicar por SSH.

- **Tablas nuevas (fuente de verdad):**
  - `recibo_medios_pago` — un renglón por medio (metodo, monto≥0, referencia, servicio_id).
  - `recibo_comprobantes` — un comprobante por `medio_pago_id` (no por índice). Guarda
    `storage_path` (no publicUrl), `estado` (PENDIENTE/SUBIDO/PENDIENTE_REVISION/APROBADO/
    RECHAZADO/ERROR), `uploaded_by`, `reviewed_by/at`. Único activo por medio.
  - `recibos_tecnico.idempotency_key` (uuid único) — anti-duplicado.
  - `recibos_tecnico.medios_pago` (jsonb) se **mantiene solo por compatibilidad**
    (lo leen ReciboTab y Finanzas); la RPC lo sigue escribiendo.
- **RPC `guardar_recibo_tecnico`** (transaccional, idempotente, SECURITY DEFINER):
  valida servicio≠CANCELADO, montos≥0, no sobrepago (tope = valor del recibo),
  toma el técnico de `recogidas.tecnico_id`, guarda `valor_cobrado = suma real de
  medios`, actualiza `servicios.valor_pagado/estado_pago`, inserta la novedad una
  sola vez. Doble-click/reintento/reinicio con la misma `idempotency_key` → no duplica.
- **Front:** `guardarRecibo` llama la RPC; si la función no está desplegada
  (PGRST202) cae a `guardarReciboLegacy` (mismo comportamiento previo, también con
  el fix de `valor_cobrado`). La clave de idempotencia vive en `localStorage`
  (`recibo_idem_<servicioId>`). `subirComprobante` además registra el comprobante en
  `recibo_comprobantes` por `medio_pago_id` (aditivo y tragado).

## Pendientes (preparados con TODO concreto)
- **Fase 3/7 — privacidad del bucket**: marcar `evidencias` privado y servir
  comprobantes con `createSignedUrl(storage_path)` (hoy se mantiene publicUrl por compat).
- **Fase 5 — panel admin/coordinador**: listar `recibo_comprobantes` PENDIENTE_REVISION,
  aprobar/rechazar (estado + reviewed_by/at), abrir con URL firmada, y detectar en el
  cierre financiero medios digitales sin comprobante APROBADO. TODO en `Finanzas.jsx`.
- **Fase 6 — RLS por-técnico**: `supabase/security/05_recibos_hardening.sql` (policies
  estrictas COMENTADAS). Activar solo tras backfill de `personal.auth_user_id`.
- Badge contador de pendientes en el tab Recibos. Filtros/búsqueda (búsqueda ya existe).

## Ingresos adicionales (2026-12-01, migr. 244)

Plata que el técnico recibe y que **no es del servicio que atiende** (saldo viejo de otro servicio,
cartera de una vet, abono) **NO va en el recibo**: inflaría ese servicio. Va en *Mis pagos ›
➕ Ingresos* (atajo arriba de la pestaña Recibos). Valor, tipo, concepto, medio, comprobante
(obligatorio si no es efectivo, con `ComprobanteUploader`) y servicio/veterinaria de referencia.
El borrador del formulario vive en localStorage (`tecnico_ingreso_adicional_borrador`) para
sobrevivir a un reinicio de la PWA. No se carga nada al arrancar la app: solo al abrir la vista.
Entra a su cuadre como línea aparte y no toca el pago de ningún servicio. Detalle en
`docs/Finanzas_Cuadre_Flujo.md` §5.
