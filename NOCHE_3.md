# NOCHE 3 — Pago de comisiones a veterinarias con comprobante (1-dic-2026)

Rama `noche-dic01-3-pago-comisiones` · migración **243** · sin backend.
Commits: `2e7aa73` (la función) + un segundo commit con lo que pidió la revisión independiente
(ver «Cambios de la revisión»).

> **2-dic, decisión de David:** se QUITÓ «Marcar pagadas sin comprobante» (la antigua «Liquidar
> pendientes»). Todo pago de comisión se registra con comprobante. Sin efectivo, aprobado.

## Qué pedía el reporte
Finanzas › Comisiones: registrar el pago de comisiones a vets hecho por transferencia o Nequi,
con fecha, valor, método, comprobante (archivo) y el responsable del pago (persona de `personal`).
Al confirmar, la comisión pasa a PAGADA y después se consulta el comprobante y el historial.

## Qué hice
- **Botón principal «Registrar pago (N)»** en cada veterinaria de Finanzas › Comisiones.
- La antigua **«Liquidar pendientes» se conserva** como acción SECUNDARIA y discreta (enlace gris
  dentro de la vet desplegada), con el nombre **«Marcar pagadas sin comprobante»** y una
  confirmación que explica que no deja soporte, ni método, ni fecha real, ni quién pagó.
  Mismo comportamiento que antes (fila `LIQUIDACION` en el libro + `comision_pagada`). **David
  decide si se quita.**
- **Modal** (`src/components/finanzas/PagoComisionModal.jsx`): casillas con las comisiones
  pendientes de esa vet (todas marcadas al abrir), valor pagado (por defecto la suma de lo
  elegido; acepta formato colombiano «50.000» y muestra «= $50.000» debajo), fecha (no futura),
  método, responsable, referencia opcional, notas y **comprobante obligatorio** (imagen o PDF
  ≤ 8 MB; las fotos se reducen con `compressImage` antes de subir, sin decodificar a resolución
  completa). Muestra en vivo cuánto le toca a cada comisión y si queda pagada o parcial. Si el
  valor es MENOR que lo elegido pide **confirmación explícita de pago parcial**. Si falla la carga
  del personal, lo dice en rojo bajo «Responsable».
- **Historial por vet** (`HistorialPagosComision.jsx`), al desplegar la vet: valor, método,
  fecha, quién pagó, quién lo registró y cuándo, referencia, notas, mascotas cubiertas con su
  monto (marca «parcial»), botón **Comprobante** (URL firmada contra el storage vigente) y
  **Anular** (motivo obligatorio ≥ 5 caracteres). Los anulados quedan tachados con quién, cuándo
  y por qué. En la cabecera de la vet: «🧾 N pagos con comprobante».
- En cada servicio, la línea del libro dice «✓ Pagado con comprobante: $X · fecha».

## Decisiones (y por qué)
1. **Extender, no duplicar.** Lo pagado sigue viviendo en `servicios.comision_pagada` (migr. 166).
   El libro `comisiones_aliados` (que Reportes › Comisiones suma) recibe una fila por servicio con
   `via = 'PAGO_REGISTRADO'` y `pago_comision_id`.
   ⚠️ **NO todos los lectores restaban `comision_pagada`** (lo encontró la revisión): el CRM
   (`crm.js`, `FichaVeterinaria.jsx`) y el recibo del técnico (`TecnicoApp.jsx`) sí; pero el
   **cruce al registrar un servicio** (`Registro.jsx`) solo miraba `comision_descontada=false` y
   ofrecía cruzar la comisión TOTAL ⇒ una comisión ya pagada por transferencia (o ya cruzada en un
   recibo) se podía volver a cruzar y **la vet cobraba dos veces**. Y el KPI «Comisiones aliados»
   de Finanzas sumaba la comisión entera. Los dos quedan corregidos en este cambio (ver abajo).
2. **Regla del valor (pago agrupado):** el valor pagado se reparte entre las comisiones elegidas
   **de la más vieja a la más nueva**; cada una recibe como máximo su pendiente. Si el pago es
   menor, la última que toca queda **PARCIAL** (sigue pendiente el resto) y se pide confirmación.
   Si es **mayor** que lo pendiente de lo elegido, **no se deja guardar** (no existe «saldo a
   favor» de comisión). Lo guardado = lo repartido, **peso a peso** (enteros). La misma regla
   está en `src/lib/pagoComisionesCalculo.js` (con pruebas) y la valida la RPC.
3. **Métodos: TRANSFERENCIA, NEQUI, DAVIPLATA. Sin EFECTIVO a propósito**: si un técnico paga una
   comisión con plata que recogió, eso cruza con su cuadre; para ese caso ya existe el cruce
   dentro del recibo (`CRUCE_COMISION`, migr. 166). **No toqué el cuadre.**
4. **Comprobante obligatorio** (es el motivo del reporte). Bucket `evidencias`, ruta
   `pagos/comisiones/<id_aliado>/<uuid>.<ext>`; la RPC **exige que la ruta empiece por
   `pagos/comisiones/<p_aliado_id>/`** (no consulta `storage.objects`). Si la RPC falla después
   de subir, el reintento reutiliza el archivo ya subido.
5. **Responsable del pago** = cualquier persona activa de `personal` (no solo técnicos: a veces
   transfiere coordinación). Se guarda aparte de **quién lo registró** (la sesión).
6. **Anular** devuelve la comisión a pendiente (resta lo que ESE pago sumó), **borra** sus filas
   del libro `comisiones_aliados` (si no, Reportes seguiría sumándolas) y marca el pago como
   anulado con motivo. Si la resta dejara `comision_pagada` en negativo (alguien la movió por otro
   lado), **se aborta con un error claro** en vez de recortar en silencio. El pago, su reparto y
   el comprobante se conservan como rastro.
7. **Todo en una transacción** con RPC `SECURITY DEFINER` y el chequeo `es_coordinacion()` dentro
   (patrón de la migr. 191; el actor es la sesión). Idempotencia con `idempotency_key`. Bloqueo
   `FOR UPDATE` de los servicios en orden fijo.
8. Novedad `NOTA` en cada servicio pagado y en cada anulación, con el monto en formato «$50.000».
9. El toggle «Descontada/Pendiente» de cada fila queda **bloqueado** (deshabilitado, con un
   `title` que lo explica) cuando la comisión ya tiene algo pagado (`comision_pagada > 0`): moverlo
   haría que esa plata se cuente dos veces o desaparezca. Para cambiarla, anular antes el pago.
10. Las pendientes de cada vet se cuentan con `pendienteComision()` (mismo redondeo a pesos que el
    modal y la RPC): un resto de $0,40 ya no muestra «Registrar pago (1)» con el modal vacío.

## Cambios de la revisión (segundo commit)
- `Registro.jsx`: el cruce lee `comision_pagada`, solo ofrece comisiones con
  `comision_aliado − comision_pagada > 0` y `montoMax` = ese pendiente (el texto muestra lo
  pendiente, no el total).
- `Finanzas.jsx`: KPI «Comisiones aliados» = suma de pendientes reales (`RESUMEN_SELECT` +
  `comision_pagada`); conteo con `pendienteComision()`; toggle bloqueado; «Marcar pagadas sin
  comprobante» restaurado como secundario.
- Modal: parseo «50.000», confirmación de pago parcial, aviso si falla `personal`.
- Migración: ruta del comprobante validada; error claro (no `GREATEST(0, …)`) al anular; mensaje
  propio para una línea sin `servicio_id`; montos con separador de miles en la novedad; encabezado
  corregido (no «todos se enteran solos»).
- Revisados los demás lectores de comisión pendiente: `TecnicoApp.jsx` (cruce en recibo) y
  `crm.js` / `FichaVeterinaria.jsx` ya restaban `comision_pagada` — sin cambios. `crm/Servicios.jsx`
  muestra la comisión generada (no pendiente) — correcto así.

## Mejoras anotadas (no se hicieron esta noche)
- **Pasar el cruce de `Registro.jsx` a una RPC transaccional** con la misma guarda que
  `registrar_pago_comision` (bloquear el servicio y validar pendiente en la base). Hoy son tres
  escrituras sueltas desde el navegador: si entre cargar el panel y guardar alguien paga esa
  comisión por transferencia, el cruce todavía puede pasar (ventana pequeña, pero existe). Además
  ese cruce marca `comision_descontada = true` en el servicio saldado aunque el cruce sea parcial
  (comportamiento anterior, no tocado).

## Archivos
- `migrations/243_pago_comisiones_comprobante.sql` (nuevo)
- `src/lib/pagoComisionesCalculo.js` (nuevo, puro) · `tests/pago-comisiones.test.mjs` (nuevo, 12 pruebas)
- `src/components/finanzas/PagoComisionModal.jsx` (nuevo) · `src/components/finanzas/HistorialPagosComision.jsx` (nuevo)
- `src/lib/comprobantes.js` (+ `subirComprobanteComision`, `abrirArchivoStorage`)
- `src/pages/Finanzas.jsx` (botón, historial, modal, KPI, toggle bloqueado, acción secundaria)
- `src/pages/Registro.jsx` (cruce: solo lo pendiente de verdad)
- `docs/Orbit_Context/MODULES/VETERINARIAS.md` (sección nueva)

## Migración 243
- Tablas `pagos_comision` (encabezado, anulable) y `pagos_comision_detalle` (reparto, con foto
  de comisión y pendiente al pagar). RLS: SELECT solo coordinación; sin INSERT/UPDATE directo
  (solo por las RPC). GRANT SELECT a `authenticated` y `orbit_backend`; REVOKE a `anon`.
- 🪤 **`pagos_comision_detalle.servicio_id` es una FK NUEVA hacia `servicios`** (sin CASCADE):
  borrar un servicio a mano ([[borrar_servicio_manual]]) debe incluir esta tabla en la cadena
  (y, si ese pago se anula o se borra, también `comisiones_aliados.pago_comision_id`).
- `comisiones_aliados.pago_comision_id` + CHECK de `via` ampliado con `PAGO_REGISTRADO`.
- RPC `registrar_pago_comision(...)` y `anular_pago_comision(p_pago_id, p_motivo)`;
  `REVOKE ALL … FROM PUBLIC, anon`, EXECUTE a `authenticated, service_role`.
- Aditiva, idempotente, no toca datos existentes. Trae bloque de verificación, ensayo con
  ROLLBACK (aparte: el archivo trae COMMIT) y reversa.

## Pasos de despliegue (en orden)
1. **Migración** (David, con `!`):
   ```
   ! cat migrations/243_pago_comisiones_comprobante.sql | ssh -i ~/.ssh/orbit_deploy -o BatchMode=yes root@13.140.139.61 "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -"
   ```
   y luego las consultas de verificación del final del archivo.
2. **Backend:** nada.
3. **Frontend:** `git push` (Actions). Incluye el arreglo del cruce en Registro (que sirve con o
   sin migración: `comision_pagada` existe desde la 166). Si el frontend sale ANTES de la
   migración, «Registrar pago» falla con un mensaje claro («Falta aplicar la migración 243») y el
   historial no aparece; «Marcar pagadas sin comprobante» y el resto de la pestaña funcionan igual.

## Qué queda APAGADO
Nada: no manda mensajes a nadie (no hay WhatsApp ni plantillas).

## Riesgos
- **Política del bucket `evidencias`**: las políticas de storage no están en `migrations/`. Hoy
  coordinación sube a `pagos/<servicio>/…` desde Finanzas y funciona; la ruta nueva también
  empieza por `pagos/`. Si una política filtrara por la 2.ª carpeta, la subida fallaría con
  «No se pudo subir el comprobante: …» (visible, no mudo).
- «Marcar pagadas sin comprobante» sigue existiendo (por decisión de coordinación, hasta que David
  diga): sigue siendo una vía sin soporte.
- Comisiones de servicios anteriores a `FECHA_CORTE` no aparecen en la pestaña (igual que antes),
  así que no se pueden pagar desde aquí.

## Cómo probarlo mañana
1. Finanzas › Comisiones → una vet con pendiente → **Registrar pago (N)**.
2. Dejar 2 comisiones marcadas, escribir «50.000» (debe decir «= $50.000») menor que la suma: ver
   que la más vieja queda «queda pagada» y la otra «parcial · quedan $X»; al guardar pide
   confirmar el pago parcial. Probar un valor mayor: no deja guardar.
3. Adjuntar una foto del pantallazo, elegir responsable, guardar. La vet baja su «Pendiente», la
   primera comisión dice «Pagada» (toggle bloqueado, con explicación al pasar el mouse) y la
   segunda «Quedan $X pendientes». El KPI «Comisiones aliados» baja lo mismo.
4. Desplegar la vet: el pago sale en «Pagos registrados»; «Comprobante» abre la imagen.
5. Ficha del servicio (Gestión/Kanban) → bitácora: NOTA «Comisión pagada a la veterinaria: $50.000…».
6. **Registro** de un servicio nuevo de esa vet: el panel de cruce ya no ofrece la comisión
   pagada, y la parcial aparece solo por lo que falta.
7. **Anular** con motivo → las comisiones vuelven a pendiente, el pago queda tachado con el motivo,
   y Reportes › Comisiones ya no lo suma.
8. App del técnico: la comisión pagada ya no le aparece como pendiente para cruzar en el recibo.

## Verificación hecha
- `node node_modules/vite/bin/vite.js build` ✅
- `node --test tests/*.test.mjs`: 135 ✅ / 3 ❌ — los 3 son `pool-ia.test.mjs`
  (`vm.SourceTextModule`, necesita `--experimental-vm-modules`) y fallan igual en `origin/main`.
  Las 12 de `pago-comisiones.test.mjs` pasan (incluye parseo «50.000» y pendiente redondeado).
- La SQL no se ejecutó contra ninguna base (prohibido): revisada a mano.
