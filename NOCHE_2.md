# NOCHE 2 — Cartera pendiente de la veterinaria antes de aceptar (1-dic-2026)

Rama `noche-dic01-2-cartera-vet` (sale de `origin/main` b8087ee). **Sin migración** (la 242 no hizo
falta: todo se calcula con lo que ya existe). Solo frontend.

## Qué hace
Antes de aceptar o registrar un servicio de una veterinaria, Orbit avisa si esa vet ya debe servicios:
- 🟡 **1 servicio pendiente** · 🔴 **2 o más**, con **cantidad**, **saldo** y **«Ver cuáles»** (lista con
  mascota, plan, fecha de ingreso, motivo y saldo; cada fila abre la ficha del servicio).
- **No bloquea.** El texto dice «Revisa antes de …. No bloquea: el equipo decide si lo autoriza».
- Si la vet está al día sale una línea verde corta («está al día»), para que se sepa que sí se revisó.
  Si la consulta falla, lo dice («No se pudo revisar la cartera… consúltala en Finanzas»): un «al día»
  falso sería peor.

Dónde aparece:
1. **Kanban › columna SOLICITUDES**: chip 🟡/🔴 «N pendientes · $X» en la tarjeta (se ve antes de abrir).
2. **Kanban › «Revisión y corrección de solicitud»** (la que tiene «✅ Crear servicio»): aviso arriba del todo.
3. **Registro › Veterinaria / Aliado**: aviso apenas se elige la vet.
4. **Kanban › modal › Financiero › «¿Referido por una veterinaria?»**: aviso al elegir la vet a asignar.

## La regla (decisión mía, documentada en `src/lib/carteraVetCalculo.js`)
Un servicio es «pendiente de pago de la veterinaria» si cumple TODO:
1. Es de la vet (`aliado_origen_id`), no está CANCELADO, no es CORTESÍA, y `fecha_ingreso ≥ FECHA_CORTE`.
2. **El plan lo paga la veterinaria**, no el propietario: `veterinariaPagaPlan` (la MISMA regla de la carta
   de entrega, Producción y la app del mensajero): manda el último recibo del técnico (VETERINARIA vs
   CLIENTE); sin recibo, `comision_descontada` o modalidad CRÉDITO ACUMULADO / FACTURACIÓN MENSUAL.
   **Excepción: FACTURACIÓN MENSUAL lo paga SIEMPRE la vet** (tu regla de la migr. 068: el técnico recoge
   cero y el aliado paga con la factura del mes), aunque el recibo haya salido a nombre del cliente.
   Un servicio referido que paga el propietario NO es cartera de la clínica, aunque tenga saldo.
3. **Ya se recogió**: hay recibo del técnico, o el servicio salió de INGRESADO / EN_RECOGIDA. Lo que aún
   no se recoge no se ha cobrado: no es «pendiente».
4. **El saldo es SOLO del servicio** (plan + recategorizaciones por peso o cambio de plan, que suben
   `valor_total`): es `saldoPlan` del reparto por concepto (`pagoAdicionalesCalculo`, migr. 216/217).
   **Recordatorios y adicionales NO cuentan**, ni los que debe el propietario ni los que el propietario le
   pagó a la vet (`pago_en_veterinaria`). Así no se confunde con la cartera de productos.
5. Se deriva de `valor_total − valor_pagado`, **nunca de la marca `estado_pago`**: un COMPLETO con saldo
   (valor subió después de cobrar = recategorización) SÍ cuenta.
6. Saldo < **$1.000** = redondeo, no cuenta.
7. **Facturación mensual: lo aún no facturado no es mora** → el mes en curso, y el **mes ANTERIOR hasta
   el día 10 inclusive** (`DIAS_GRACIA_FACTURACION = 10`, decisión del coordinador: el día 1 todo el mes
   cerrado saldría 🔴 en falso), se muestran aparte («por facturar; eso no es mora») y **no suben el
   nivel**. Desde el día 11 el mes anterior ya cuenta. Fechas locales (`hoyLocalISO` + aritmética de
   texto, sin UTC).
8. **Facturación mensual recogida a domicilio**: `comision_descontada = false` y `valor_total` en BRUTO,
   pero la vet de facturación mensual debe el NETO (migr. 020). Se resta `comision_aliado −
   comision_pagada` (migr. 166) del saldo, nunca por debajo de 0. Motivo: «neto sin comisión».
9. **Alcaldía: SÍ cuenta** (David, 2-dic: los servicios `es_alcaldia` los paga la veterinaria). Texto viejo:
   ~~excluida de forma provisional hasta que David confirme quién paga~~ esos
   servicios; si los paga la vet, se quita una línea en `clasificarServicioCartera`.
10. **Sin el cálculo por concepto** de un servicio, no se cuenta con el saldo completo (colaría
    adicionales): se salta y el aviso dice «No se pudo calcular todo… confírmalo en Finanzas»; nunca un
    «al día» en verde.
11. **Pagos sin concepto** (abonos fuera del recibo) en un servicio que además tiene adicionales: el saldo
    del plan puede estar mal repartido → nota «⚠ Hay pagos sin concepto: confirmar el saldo» en el aviso
    y en la fila. Sin adicionales, un abono sin concepto es un abono al plan y no genera duda.

⚠️ **No coincide a propósito** con «Saldo pendiente por veterinaria» de Finanzas › Cartera: esa tarjeta
suma TODO el saldo de los servicios de canal ALIADO (incluye adicionales y lo que debe el propietario).
Si quieres que Finanzas muestre también este número «solo servicios, lo que debe la clínica», se puede
reutilizar `cargarCarteraVets` allí (no lo toqué: fuera del encargo).

## Archivos
- `src/lib/carteraVetCalculo.js` (nuevo, puro): `clasificarServicioCartera`, `resumirCarteraVet`,
  `agruparCarteraVets` (descarta recibos ANULADOS y agrupa por vet), `mesesPorFacturar`, `nivelCartera`.
- `src/lib/carteraVet.js` (nuevo): `cargarCarteraVets(ids)` / `cargarCarteraVet(id)` — vets por lotes de 60
  (URL) y cada lote con `dbTodo` (corte de 1000), columnas mínimas, filtra saldo en memoria, y solo de los
  que deben trae detalle + recibos + `cargarPagoServicios` (por `dbIn`). La lectura doble de
  `servicios`/`recibos_tecnico` (la mía + la de `cargarPagoServicios`) se dejó: quitarla obligaba a tocar
  el cargador compartido de la carta de entrega; son pocas filas (solo los que deben).
- `src/components/servicio/AlertaCarteraVet.jsx` (nuevo): aviso + `ChipCarteraVet`. La ficha se carga perezosa.
- `src/pages/Kanban.jsx`: chip en la tarjeta de solicitud (se relee cuando cambia el conjunto de vets y, si
  no, a lo sumo cada 10 min y SOLO con la pestaña visible — ver `lentitud_pestanas_ocultas_kanban`),
  aviso en la revisión de la solicitud y en «¿Referido por una veterinaria?».
- `src/pages/Registro.jsx`: aviso al elegir la vet.
- `tests/cartera-vet.test.mjs` (nuevo, 20 pruebas).
- `docs/Orbit_Context/MODULES/VETERINARIAS.md`: sección de la regla.

## Despliegue (en orden)
1. Migración: **ninguna**.
2. Backend: **nada**.
3. Frontend: merge a `main` + `git push` (Actions). Nada más.

## Qué queda APAGADO / propuesta: aviso a la veterinaria (NO conectado)
No se conectó ningún envío. Propuesta para cuando quieras: plantilla **UTILITY** en la línea de
veterinarias, interruptor `config_operativa` `aviso_cartera_vet_activo = false` (no existe aún), envío manual
desde el aviso («Enviar estado de cuenta a la vet») o semanal.

Nombre: `estado_cuenta_veterinaria` · Categoría: **UTILITY** · Idioma: es
```
Hola {{1}}, te compartimos el estado de cuenta de {{2}} con Camino al Cielo.

Servicios pendientes de pago: {{3}}
Saldo total: {{4}}
Detalle: {{5}}

Si ya realizaste el pago, por favor respóndenos con el comprobante para registrarlo. Gracias por confiar en nosotros.
```
Ejemplos: {{1}} «Dra. Paola» · {{2}} «Clínica Medicare Pets» · {{3}} «2» · {{4}} «$253.500» ·
{{5}} «LUNA (10-nov) $126.750, TOBY (14-nov) $126.750».
Botones de respuesta rápida: «Ya pagué» · «Necesito el detalle».
🪤 Meta no admite saltos de línea dentro de una variable: el detalle va en una sola línea separado por comas,
y con muchos servicios conviene cortarlo («… y 3 más»). Mantenerlo transaccional (sin promoción) para que
no la recategoricen a MARKETING.

## Decisiones de David (2-dic)
- Alcaldía → la paga la vet: cuenta en la cartera.
- Facturación mensual con recibo CLIENTE → la paga la vet. Se corrigió `veterinariaPagaPlan`
  (`pagoAdicionalesCalculo`), así que la carta de entrega, Producción y el mensajero ya no le cobran
  ese plan al propietario.
- No se avisa a la vet: la propuesta de plantilla de abajo queda archivada.

## Riesgos / dudas para David
- **FACTURACIÓN MENSUAL con recibo CLIENTE**: aquí cuenta como deuda de la vet (tu regla de la 068), pero
  `pagoAdicionalesCalculo` (carta de entrega / mensajero) en ese caso le atribuye el plan al PROPIETARIO.
  Si hay casos así, una de las dos está mal; no toqué la de entrega. ¿Cuál es la correcta?
- **Alcaldía**: excluida de forma PROVISIONAL (regla 9). ¿Quién paga los servicios `es_alcaldia`?
- **Gracia de facturación**: 10 días para el mes anterior (constante `DIAS_GRACIA_FACTURACION`).
- **Umbral $1.000**: si quieres $0 exacto, es la constante `UMBRAL_SALDO`.
- Desamparado SIN Alcaldía: cuenta como cualquier servicio de la vet si ella paga el plan y hay saldo.
- Rendimiento: una consulta mínima por vet (todo desde el corte) + detalle solo de los que deben. En la
  columna de Solicitudes se lee una vez por conjunto de vets, no en cada refresco realtime.
- `node --test tests/*.test.mjs`: 143/146; las 3 que fallan son `pool-ia.test.mjs`
  (`vm.SourceTextModule`, necesita `--experimental-vm-modules`) y fallan igual en `origin/main`.

## Cómo probarlo mañana
1. Elegir una vet con recibo VETERINARIA en «pago pendiente» (Finanzas › Cartera, filtrar por la vet).
2. Registro › elegir esa vet → aviso 🟡/🔴 con cantidad y saldo; «Ver cuáles» → abrir la ficha.
   Comparar el saldo con la ficha: debe ser el saldo del servicio SIN los adicionales.
3. Con una solicitud pendiente de esa vet en el Kanban: chip en la tarjeta y aviso al abrirla.
4. Una vet al día → línea verde «está al día». Una vet de facturación mensual con servicios de diciembre (o de noviembre, hasta el 10-dic) →
   «por facturar», sin subir el nivel.
5. Un servicio particular › Financiero › «¿Referido por una veterinaria?» → elegir la vet → aviso.
