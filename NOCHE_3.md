# NOCHE 3 — Pago de comisiones a veterinarias con comprobante (1-dic-2026)

Rama `noche-dic01-3-pago-comisiones` · migración **243** · sin backend.

## Qué pedía el reporte
Finanzas › Comisiones: registrar el pago de comisiones a vets hecho por transferencia o Nequi,
con fecha, valor, método, comprobante (archivo) y el responsable del pago (persona de `personal`).
Al confirmar, la comisión pasa a PAGADA y después se consulta el comprobante y el historial.

## Qué hice
- **Botón «Registrar pago (N)»** en cada veterinaria de Finanzas › Comisiones. **Reemplaza a
  «Liquidar pendientes»**, que marcaba TODO pagado de un golpe sin comprobante, sin fecha real,
  sin método y sin saber quién pagó (era exactamente el hueco del reporte; además escribía en dos
  pasos desde el navegador: si el segundo fallaba quedaba a medias).
- **Modal** (`src/components/finanzas/PagoComisionModal.jsx`): casillas con las comisiones
  pendientes de esa vet (todas marcadas al abrir), valor pagado (por defecto la suma de lo
  elegido), fecha (no futura), método, responsable, referencia opcional, notas y **comprobante
  obligatorio** (imagen o PDF ≤ 8 MB; las fotos se reducen con `compressImage` antes de subir,
  sin decodificar a resolución completa). Muestra en vivo cuánto le toca a cada comisión y si
  queda pagada o parcial.
- **Historial por vet** (`HistorialPagosComision.jsx`), al desplegar la vet: valor, método,
  fecha, quién pagó, quién lo registró y cuándo, referencia, notas, mascotas cubiertas con su
  monto (marca «parcial»), botón **Comprobante** (URL firmada contra el storage vigente) y
  **Anular** (motivo obligatorio ≥ 5 caracteres). Los anulados quedan tachados con quién, cuándo
  y por qué. En la cabecera de la vet: «🧾 N pagos con comprobante».
- En cada servicio, la línea del libro dice «✓ Pagado con comprobante: $X · fecha».

## Decisiones (y por qué)
1. **Extender, no duplicar.** Lo pagado sigue viviendo en `servicios.comision_pagada` (migr. 166):
   de ahí leen Finanzas, el CRM (`crm.js`) y la app del técnico, así que todos se enteran solos.
   El libro `comisiones_aliados` (que Reportes › Comisiones suma) recibe una fila por servicio con
   `via = 'PAGO_REGISTRADO'` y `pago_comision_id`.
2. **Regla del valor (pago agrupado):** el valor pagado se reparte entre las comisiones elegidas
   **de la más vieja a la más nueva**; cada una recibe como máximo su pendiente. Si el pago es
   menor, la última que toca queda **PARCIAL** (sigue pendiente el resto). Si es **mayor** que lo
   pendiente de lo elegido, **no se deja guardar** (no existe «saldo a favor» de comisión; esa
   plata no tendría a dónde ir). Lo guardado = lo repartido, **peso a peso** (enteros). La misma
   regla está en `src/lib/pagoComisionesCalculo.js` (con pruebas) y la valida la RPC.
3. **Métodos: TRANSFERENCIA, NEQUI, DAVIPLATA. Sin EFECTIVO a propósito**: si un técnico paga una
   comisión con plata que recogió, eso cruza con su cuadre; para ese caso ya existe el cruce
   dentro del recibo (`CRUCE_COMISION`, migr. 166). **No toqué el cuadre.**
4. **Comprobante obligatorio** (es el motivo del reporte). Bucket `evidencias`, ruta
   `pagos/comisiones/<id_aliado>/<uuid>.<ext>` (cuelga de la vet: una transferencia paga varios
   servicios). Si la RPC falla después de subir, el reintento reutiliza el archivo ya subido.
5. **Responsable del pago** = cualquier persona activa de `personal` (no solo técnicos: a veces
   transfiere coordinación). Se guarda aparte de **quién lo registró** (la sesión).
6. **Anular** devuelve la comisión a pendiente (resta lo que ESE pago sumó), **borra** sus filas
   del libro `comisiones_aliados` (si no, Reportes seguiría sumándolas como pagadas) y marca el pago
   como anulado con motivo. El pago, su reparto y el comprobante **se conservan** como rastro.
7. **Todo en una transacción** con RPC `SECURITY DEFINER` y el chequeo `es_coordinacion()` dentro
   (patrón de la migr. 191; el actor es la sesión). Idempotencia con `idempotency_key` (doble clic
   no paga dos veces). Bloqueo `FOR UPDATE` de los servicios en orden fijo (dos pestañas pagando
   la misma comisión: la segunda falla con «solo tiene X pendientes»).
8. Novedad `NOTA` en cada servicio pagado y en cada anulación (la bitácora del servicio dice por
   qué su comisión dejó de estar pendiente / volvió).
9. El toggle «Descontada/Pendiente» de cada fila (que mueve `comision_descontada`) **no lo
   toqué**; es anterior y fuera del encargo.

## Archivos
- `migrations/243_pago_comisiones_comprobante.sql` (nuevo)
- `src/lib/pagoComisionesCalculo.js` (nuevo, puro) · `tests/pago-comisiones.test.mjs` (nuevo, 9 pruebas)
- `src/components/finanzas/PagoComisionModal.jsx` (nuevo) · `src/components/finanzas/HistorialPagosComision.jsx` (nuevo)
- `src/lib/comprobantes.js` (+ `subirComprobanteComision`, `abrirArchivoStorage`)
- `src/pages/Finanzas.jsx` (botón, carga del historial, modal; se quitó `liquidarAliado`)
- `docs/Orbit_Context/MODULES/VETERINARIAS.md` (sección nueva)

## Migración 243
- Tablas `pagos_comision` (encabezado, anulable) y `pagos_comision_detalle` (reparto, con foto
  de comisión y pendiente al pagar). RLS: SELECT solo coordinación; sin INSERT/UPDATE directo
  (solo por las RPC). GRANT SELECT a `authenticated` y `orbit_backend`; REVOKE a `anon`.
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
3. **Frontend:** `git push` (Actions). ⚠️ Si el frontend sale ANTES de la migración, «Registrar
   pago» falla con un mensaje claro («Falta aplicar la migración 243») y el historial simplemente
   no aparece; el resto de la pestaña funciona igual. Pero «Liquidar pendientes» ya no existirá.

## Qué queda APAGADO
Nada: no manda mensajes a nadie (no hay WhatsApp ni plantillas).

## Riesgos
- **Política del bucket `evidencias`**: las políticas de storage no están en `migrations/`. Hoy
  coordinación sube a `pagos/<servicio>/…` desde Finanzas y funciona; la ruta nueva también
  empieza por `pagos/`. Si una política filtrara por la 2.ª carpeta, la subida fallaría con
  «No se pudo subir el comprobante: …» (visible, no mudo).
- Se quita «Liquidar pendientes» (marcar pagado SIN comprobante). Si David necesita marcar como
  pagada una comisión sin soporte, hoy no hay botón; decir si quiere conservarlo como opción
  secundaria.
- Comisiones de servicios anteriores a `FECHA_CORTE` no aparecen en la pestaña (igual que antes),
  así que no se pueden pagar desde aquí.

## Cómo probarlo mañana
1. Finanzas › Comisiones → una vet con pendiente → **Registrar pago (N)**.
2. Dejar 2 comisiones marcadas, escribir un valor menor que la suma: ver que la más vieja queda
   «queda pagada» y la otra «parcial · quedan $X». Probar un valor mayor: no deja guardar.
3. Adjuntar una foto del pantallazo, elegir responsable, guardar. La vet baja su «Pendiente», la
   primera comisión dice «Pagada» y la segunda «Quedan $X pendientes».
4. Desplegar la vet: el pago sale en «Pagos registrados»; «Comprobante» abre la imagen.
5. Ficha del servicio (Gestión/Kanban) → bitácora: NOTA «Comisión pagada a la veterinaria…».
6. **Anular** con motivo → las comisiones vuelven a pendiente, el pago queda tachado con el motivo,
   y Reportes › Comisiones ya no lo suma.
7. App del técnico: la comisión pagada ya no le aparece como pendiente para cruzar en el recibo.

## Verificación hecha
- `node node_modules/vite/bin/vite.js build` ✅
- `node --test tests/*.test.mjs`: 132 ✅ / 3 ❌ — los 3 son `pool-ia.test.mjs`
  (`vm.SourceTextModule`, necesita `--experimental-vm-modules`) y fallan igual en `origin/main`.
  Las 9 nuevas de `pago-comisiones.test.mjs` pasan.
- La SQL no se ejecutó contra ninguna base (prohibido): revisada a mano.
