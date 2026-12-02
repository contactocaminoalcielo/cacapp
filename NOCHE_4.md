# NOCHE 4 — Ingresos adicionales del técnico (1-dic-2026)

Rama `noche-dic01-4-ingreso-adicional` · migración **244** · REPORTE ORBIT (urgencia alta),
módulo Técnicos › Registro de pagos.

> **2-dic, decisiones de David:** tope de $20 M aprobado. Un «Saldo de otro servicio» **exige** el
> servicio de referencia (front + RPC: `SERVICIO_REQUERIDO`). Para saber a qué pago corresponde, coordinación
> usa **«Aplicar al pago»** en el panel (RPC `aplicar_ingreso_adicional`): solo VALIDADOS, una vez, nunca más
> que el saldo; en una transacción abona `valor_pagado`/`estado_pago`, deja la novedad PAGO_RECIBIDO, copia el
> soporte a `recibo_comprobantes` y sella `aplicado_en/aplicado_por/aplicado_novedad_id`. Un ingreso aplicado
> ya no se puede anular. Las notas del servicio dicen que NO se registre a mano en Cartera (contaría doble).

## Qué se hizo

El técnico (y el mensajero) puede registrar plata que recibió y que **no es del servicio que
atiende** — saldo viejo de otro servicio, cartera de una veterinaria, abono suelto, otro — con
**valor, tipo, concepto, quién pagó, medio de pago y soporte**. Entra a su **cuadre como línea
aparte**, con trazabilidad completa: quién lo registró y cuándo, quién lo validó (o si quedó validado
al cerrar el cuadre) y en qué cuadre CERRADO quedó. **No toca** `valor_total`, `valor_pagado`,
`estado_pago`, recibos ni comprobantes de ningún servicio.

- **App del técnico:** *Mis pagos › ➕ Ingresos* (tercera vista junto a Bitácora y Cuadres) + atajo
  «Registrar ingreso adicional» arriba de la pestaña *Recibos* («no lo metas en este recibo»).
  Lista de sus ingresos con estado (Por validar / Validado / Cuadrado / Anulado), ver comprobante y
  «Me equivoqué, anular» (con motivo, solo mientras nadie lo valida). En *Mis pagos › Cuadres* la fila
  sale como «INGRESO $X EN EFECTIVO» y el borrador muestra «Ingresos adicionales».
- **Finanzas › Cuadre con técnicos:** al elegir un técnico aparece el panel **Ingresos adicionales**:
  registrar a su nombre (con soporte), **Validar** (revisé el soporte, nota opcional), **Anular** (motivo
  obligatorio), totales pendientes (efectivo vs digital) y aviso cuando el borrador abierto está
  desfasado (ingresos nuevos no incluidos, o anulados que siguen dentro) con botón «Actualizar cuadre».
  En la tabla: chip **INGRESO ADICIONAL**, clip para ver el soporte, explicación en palabras, chip de
  filtro «Ingresos adicionales». Resumen y PDF: «Total recogido (cliente)» **sin** los ingresos y una
  línea aparte «Ingresos adicionales (efectivo · digital)».
- Notificación interna `INGRESO_ADICIONAL` a coordinadores/admins cuando el técnico registra uno
  (campanita, no WhatsApp). Ícono 💵 en el Topbar.
- IA del cuadre (`cuadres-ia.js`): no marca el ingreso digital como «sin comprobante» y sabe qué es.

## Decisiones (y por qué)

1. **Tabla propia + clase de fila propia en el cuadre** (`cuadre_items.es_ingreso_adicional` +
   `ingreso_adicional_id`), igual que el cobro en la entrega (152). Columnas nuevas con default
   neutro → los cuadres CERRADOS no cambian ni una cifra (técnica de la 143).
2. **La fila NO lleva `servicio_id`** aunque el ingreso tenga servicio de referencia. Con él se
   mezclaría con la recogida de ese servicio en `v_prev` (mapa por servicio), taparía su fila «sin
   recibo» en el descarte de cerrados, y en la app del técnico ese servicio saldría «ya cuadrado»
   (archivado, comprobantes resueltos). La referencia vive en el ingreso.
3. **Barrido, no rango de fechas:** entra todo ingreso no anulado con `fecha <= hasta` que no esté en
   un cuadre CERRADO. Un ingreso registrado tarde, o el mismo día que se cerró un cuadre, **no se
   pierde**: cae en el siguiente. La `fecha` la pone la RPC (hoy en Bogotá), nunca el teléfono.
4. **Mismas reglas de dinero de siempre:** solo el EFECTIVO suma a lo que entrega; lo demás va a
   `digital_empresa`. Fila cuadrada por construcción, sin transporte/recargos/pago, y no cuenta en
   `total_servicios`. `dinero_a_entregar` **no cambió de fórmula**.
5. **Soporte obligatorio para todo lo que no sea EFECTIVO, también OTRO** (CHECK en la tabla + RPC +
   front). En efectivo es opcional (foto del recibo firmado). Más estricto que la entrega (allí OTRO no
   exige): aquí la plata no cuelga de ningún servicio y la prueba es lo único que hay.
6. **Inmutable en su valor:** sin políticas de escritura para el navegador; todo por RPC
   (`registrar_/validar_/anular_ingreso_adicional`). Para corregir: anular con motivo y registrar otro.
   En la tabla del cuadre se ocultaron los lápices de valor, medio, pago, recargo y lejanía en esas filas.
7. **Validación (decisión de coordinación, ronda de revisión):** solo los ingresos en **EFECTIVO** se
   validan solos al CERRAR, a nombre de quien cierra (`validado_al_cerrar = true`): cerrar es recibir esa
   plata en la mano. Los **no efectivo** (Nequi, transferencia, tarjeta, otro) tienen que estar
   **VALIDADOS por coordinación antes de cerrar**; si falta alguno, el trigger niega el cierre y dice
   cuáles. El panel los lista arriba con «Ver soporte» y **Validar a un clic**. Lo hace un **trigger**
   sobre `cuadres_tecnico` (no se reescribió `cerrar_cuadre` con su gate de firma). El trigger además
   **bloquea las filas** de los ingresos (`FOR UPDATE`) antes de revisar —cierra la carrera anular↔cerrar y
   dos cierres simultáneos de borradores solapados—, sella con `AND estado <> 'ANULADO' AND cuadre_id IS
   NULL` y compara el conteo con `GET DIAGNOSTICS`; también niega si un ingreso se anuló tras generar el
   borrador, si ya está cerrado en otro cuadre o si la fila no coincide con el ingreso.
8. **No se aplica al servicio de referencia.** Si es un saldo, coordinación lo registra en Cartera como
   siempre (hacerlo automático contaría dos veces el día que alguien lo registre a mano). El servicio de
   referencia recibe una NOTA al registrarlo que dice **«pendiente de validación: no lo apliques en
   Cartera todavía»**; la invitación a Cartera llega en otra NOTA cuando queda VALIDADO (a mano o al
   cerrar), y otra si se anula.
9. Tope de **$20.000.000** por ingreso (CHECK): un cero de más le subiría en silencio el efectivo a
   entregar. El técnico además confirma «¿Registrar $X en EFECTIVO?» antes de guardar.
10. **Carga del técnico:** nada al arrancar la app; la vista solo consulta al abrirse. El formulario es
    pantalla liviana (early-return), el soporte usa `ComprobanteUploader` (stash IndexedDB, sin decodificar)
    y el borrador vive en localStorage → si Android mata la PWA al volver del selector, vuelve al mismo
    formulario. Idempotencia por llave del formulario (doble toque / señal caída no duplica).
11. **Doble conteo por mal uso:** un «saldo» o «abono» de un servicio que ESE técnico todavía no ha
    cuadrado (tiene un recibo suyo fuera de todo cuadre CERRADO, o es suyo y aún no tiene recibo)
    probablemente va en su recibo. La RPC no lo rechaza: la primera llamada **no guarda** y devuelve
    `{ requiere_confirmacion, advertencia }`; la pantalla la muestra («ese servicio todavía no se ha
    cuadrado; si el cobro va en su recibo, no lo registres aquí») y solo con el sí se registra
    (`p_confirmar_advertencia = true`). Se extendió también a ABONO y al caso «es suyo y aún sin recibo»,
    que tienen el mismo riesgo.
12. **Defensa en el servidor:** trigger BEFORE UPDATE en `cuadre_items` (`trg_cuadre_item_ingreso_inmutable`)
    que rechaza en filas de ingreso cualquier cambio de dinero (total/efectivo/digital/cruce, medios y su
    rastro, valor recogido, lejanía, recargo, pago, transporte, valor a cobrar/recoger) aunque se llamen
    las 5 RPC de lápiz de la 191 por la API. Revisión, notas y conciliación siguen libres. Además
    `v_lej_svcs` filtra `ci.servicio_id IS NOT NULL`.
13. **Soporte en la carpeta del técnico:** la RPC exige `comprobantes/ingreso_<tecnico_id>/`. La app del
    técnico (`ComprobanteUploader` con `carpetaSoporteIngreso(id)`) y el panel (`subirSoporteIngreso`, con
    `prefijoSoporteIngreso(id)`) suben exactamente ahí; los dos salen de la misma función pura.
14. **Menores:** la misma llave de idempotencia con OTRO valor o medio da error
    (`IDEMPOTENCIA_CONFLICTO`) en vez de devolver el viejo; un valor con centavos («150000,00») se
    rechaza con mensaje claro en vez de volverse 15 millones; «Recogido (clientes)» en Mis cuadres del
    técnico ya resta los ingresos, igual que Finanzas y el PDF (`recogidoServiciosCuadre`).

## Archivos

- `migrations/244_ingresos_adicionales_tecnico.sql` (nuevo)
- `src/lib/ingresosAdicionales.js` (reglas puras) · `src/lib/ingresosAdicionalesApi.js` (DB)
- `src/components/finanzas/IngresosAdicionales.jsx` (panel de coordinación + buscador de referencia)
- `src/pages/TecnicoApp.jsx` (vista Ingresos, atajo en Recibos, chip y línea en Mis cuadres)
- `src/pages/Finanzas.jsx` (panel, chip, filtro, explicación, lápices, resumen, cierre, PDF, guía)
- `src/components/layout/Topbar.jsx` (ícono de la notificación)
- `orbit-backend/src/cuadres-ia.js` (opcional, ver despliegue)
- `tests/ingresos-adicionales.test.mjs` (14 pruebas)
- Docs: `docs/Finanzas_Cuadre_Flujo.md` §5, `docs/Orbit_Context/TECHNICAL/DATA_MODEL.md`,
  `docs/Orbit_Context/MODULES/TECNICO_RECIBOS.md`

## Migración 244

Tabla `tecnico_ingresos_adicionales` (+ índices, RLS: lee el técnico lo suyo y coordinación todo; sin
escritura directa; GRANT SELECT a `authenticated` y `orbit_backend`) · columnas
`cuadre_items.es_ingreso_adicional` / `ingreso_adicional_id` · RPCs `registrar_ingreso_adicional`
(13 params, el último `p_confirmar_advertencia`), `validar_ingreso_adicional`,
`anular_ingreso_adicional` (SECURITY DEFINER, `REVOKE … FROM PUBLIC, anon`, actor = sesión) · función
interna `nota_ingreso_validado` · triggers `trg_ingresos_adicionales_al_cerrar` (cuadres_tecnico) y
`trg_cuadre_item_ingreso_inmutable` (cuadre_items) · `generar_cuadre_tecnico` = definición de la **204**
+ mapa `v_prev_ing` + un lazo al final + `AND ci.servicio_id IS NOT NULL` en `v_lej_svcs` (sin ingresos
da lo mismo que la 204). Trae su ensayo, verificación y reversa comentados al final del archivo.

## Pasos de despliegue (en orden)

1. **Ensayo** (recomendado; el archivo trae COMMIT, un ROLLBACK externo no lo deshace): seguir el
   bloque «Ensayo SIN tocar nada» al final de la migración (`sed 's/^COMMIT;$//'` + `BEGIN; \i …;`
   + ingreso de prueba a PRUEBA ORBIT + `generar_cuadre_tecnico` + `ROLLBACK;`). Regenerar además el
   borrador de un técnico real dentro del ensayo y comprobar que da **las mismas cifras**.
2. **Migración** (David, con `!`):
   `! cat migrations/244_ingresos_adicionales_tecnico.sql | ssh -i ~/.ssh/orbit_deploy root@13.140.139.61 "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -"`
   y correr las consultas de «Verificación post-aplicación» del archivo.
3. **Frontend:** merge a `main` + `git push` (Actions). Va DESPUÉS de la migración (sin ella el panel
   dice «falta la migración 244» y el cuadre sigue igual; nada se rompe).
4. **Backend (opcional, solo afina el análisis IA):** `scp orbit-backend/src/cuadres-ia.js` al VPS +
   `docker compose up -d --build` del backend. Si no se despliega, la IA podría llamar «pago digital sin
   comprobante» a un ingreso digital; nada más.

## Qué queda APAGADO

Nada manda mensajes a clientes ni veterinarias. No hay plantillas de Meta ni interruptores nuevos.
La única notificación es interna (campanita de coordinadores/admins).


## Riesgos

- `generar_cuadre_tecnico` se reemplaza completa (copia exacta de la 204 + el lazo). Si en prod
  corre una versión distinta de la 204 (otra sesión la tocó después), se pisaría. Antes de aplicar:
  `SELECT pg_get_functiondef('public.generar_cuadre_tecnico'::regproc)` y compararla con la 204.
  ⚠️ Las otras noches (231-243) **no deben** tocar esta función; si alguna lo hizo, hay que fusionar.
- La SQL no se pudo ejecutar contra un Postgres esta noche (no hay base local): está revisada a mano
  y la aprobó una revisión independiente; el ensayo con ROLLBACK es el paso que la valida de verdad.
- El trigger de cierre puede **negar un cierre** (ingreso anulado tras generar, borradores solapados,
  digital sin validar): es intencional; el mensaje dice qué hacer.
- El trigger de `cuadre_items` vuelve imposible editar el dinero de una fila de ingreso por cualquier
  camino; si algún día se quiere, hay que quitarlo a propósito.
- Los cuadres viejos no cambian (filas nuevas con default `false`; el trigger solo actúa sobre filas de ingreso).

## Cómo probarlo mañana

1. Aplicar la migración y desplegar el front.
2. Entrar como **PRUEBA ORBIT** (PIN 0000) → *Mis pagos › ➕ Ingresos* → registrar $10.000 EFECTIVO,
   tipo «Abono», concepto de prueba. Intentar NEQUI sin comprobante: debe pedirlo. Subir uno: guarda.
   Escribir «10000,00»: debe pedir el valor sin centavos. Verificar la notificación 💵 en coordinación.
3. En Finanzas, elegir a PRUEBA ORBIT: el panel muestra los dos ingresos y el NEQUI arriba en «sin
   validar». Generar el cuadre de hoy: fila «INGRESO ADICIONAL», efectivo +$10.000 y digital del NEQUI;
   «Total recogido (cliente)» sin los ingresos y línea aparte (también en el PDF y en Mis cuadres del técnico).
4. Intentar cerrar sin validar el NEQUI → debe negarse y nombrarlo. Validarlo (un clic) y cerrar: el de
   efectivo queda «validado al cerrar» a tu nombre.
5. En otro borrador: anular un ingreso que ya estaba dentro e intentar cerrar → debe negarse con
   «Actualizar cuadre».
6. Limpiar (orden por FK): `DELETE FROM cuadre_items WHERE cuadre_id = <cuadre de prueba>` →
   `DELETE FROM tecnico_ingresos_adicionales WHERE tecnico_id = 'dc7b6876-a70b-4dfa-950c-63b3bffa4a8b'`
   (o `UPDATE … SET cuadre_id = NULL, estado = 'ANULADO', anulado_en = now(), anulado_motivo = 'prueba'`
   si se prefiere dejar rastro) → `DELETE FROM cuadres_tecnico WHERE id = <cuadre de prueba>`. Un borrador
   sin cerrar se descarta con el 🗑 de Finanzas.

## Dudas abiertas para David

- ¿Tope de $20 M por ingreso está bien?
- ¿Quiere que el ingreso de tipo «Saldo de otro servicio» **exija** el servicio de referencia? Hoy es
  opcional (el técnico puede no encontrarlo) y el concepto es obligatorio.
