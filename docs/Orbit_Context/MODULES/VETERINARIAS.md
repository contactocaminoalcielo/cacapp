# Módulo Aliados (Veterinarias y aliados comerciales)

> En el código y la DB este módulo se llama **Aliados** (tabla `aliados`, FK `aliado_origen_id`).
> El concepto "Veterinaria" del spec original se amplió a cualquier aliado comercial.

## Propósito
Gestionar aliados veterinarios y comerciales, sus servicios referidos, beneficios, comisiones y clasificación VIP.

## Funciones mínimas
- Crear aliado con datos de contacto y horario.
- Definir modalidad de comisión.
- Asociar servicios referidos vía `aliado_origen_id` en servicios.
- Calcular comisiones según plan, volumen mensual y estado VIP.
- Consultar volumen mensual de referidos.
- Registrar beneficios entregados.
- Clasificar aliado como VIP.

## Campos clave (tabla `aliados`)
- `id_aliado` (UUID) — PK
- `vip` (boolean) — NO `es_vip`
- `telefono`, `whatsapp` — NO `contacto_telefono`
- `modalidad_comision`: `DESCUENTO_INMEDIATO | CREDITO_ACUMULADO | FACTURACION_MENSUAL`
- `horario` (jsonb) — formato: `{ "lun": { "apertura": "08:00", "cierre": "18:00" }, ... }`
  - Editado con `horario-editor.jsx` (estilo Google Maps: checkbox + hora apertura/cierre por día)

## Reglas de comisión (implementadas)

### DESCUENTO_INMEDIATO (clínicas aliadas)
- Aplica solo cuando `tipo_lugar = CLINICA_ALIADA` en la recogida.
- `valor_total` en DB = precio ya descontado.
- Precio original = `valor_total + comision_aliado`.
- Comisión % = `comision_aliado / precioOriginal × 100` (NO sobre valor_total).
- Recibo cliente muestra precio original. Recibo veterinaria muestra precio descontado.

### Tramos por volumen mensual (no VIP)
- 0–5 servicios referidos en el mes → 10%
- 6–15 → 12%
- 16+ → 15%

### VIP — tasas fijas
- Cremación grupal: 32%
- Plan individual: 27%
- Eco-grupal: 10%
- `config_comisiones.porcentaje` viene como string → siempre `parseFloat(match?.porcentaje) || 0`

### Comisión aplica SOLO sobre plan base
Los recordatorios adicionales no llevan comisión del aliado.

## Gestión en app
- Gestionado en `Gestion.jsx` (tab Aliados): CRUD completo con editor de horario.
- Configuración de comisiones en `Configuracion.jsx`.
- **Asignación retroactiva (2026-07-10)**: si un servicio entró como particular y después se
  descubre que fue referido por una vet, se asigna desde Kanban › modal › Financiero (panel
  "¿Referido por una veterinaria?", coordinador/admin). Escribe `aliado_origen_id` +
  `canal_entrada='ALIADO'` (requisito para que Finanzas › Comisiones lo liste) +
  `comision_aliado` (auto: % por volumen/VIP sobre el valor del plan por peso, editable) con
  `comision_descontada=false` (el cobro ya fue completo; se cuadra aparte). El trigger
  `fn_gestionar_comision_recogida` no re-dispara en este caso — el cálculo lo hace el frontend.

## Cartera pendiente antes de aceptar (2026-12-01)
Antes de aceptar o registrar un servicio de una vet, Orbit muestra su cartera: 🟡 un servicio
pendiente de pago, 🔴 dos o más, con cantidad, saldo y la lista (abre la ficha). **Informa, no
bloquea.** Aparece en: la tarjeta de la solicitud (columna Solicitudes del Kanban), la revisión de
la solicitud antes de «Crear servicio», Registro al elegir la vet y «¿Referido por una veterinaria?».
- Cálculo puro en `src/lib/carteraVetCalculo.js` (pruebas `tests/cartera-vet.test.mjs`), cargador
  `src/lib/carteraVet.js`, aviso `src/components/servicio/AlertaCarteraVet.jsx`. Sin migración.
- Cuenta un servicio si: es de la vet, no CANCELADO ni CORTESÍA, desde `FECHA_CORTE`; el plan lo
  paga la vet (`veterinariaPagaPlan`: último recibo VETERINARIA, o sin recibo comisión descontada /
  crédito acumulado; FACTURACIÓN MENSUAL siempre); ya se recogió (hay recibo o salió de
  INGRESADO/EN_RECOGIDA); y su `saldoPlan` ≥ $1.000.
- El saldo es SOLO del servicio (plan + recategorizaciones): `saldoPlan` del reparto por concepto
  (`pagoAdicionalesCalculo`). Recordatorios/adicionales NO entran. Se deriva de
  `valor_total − valor_pagado`, no de `estado_pago`.
- Facturación mensual: lo del mes en curso, y el mes anterior hasta el día 10 inclusive
  (`DIAS_GRACIA_FACTURACION`), se muestra aparte («por facturar») y no sube el nivel. A domicilio
  (`comision_descontada=false`, valor bruto) la vet debe el NETO: se resta `comision_aliado − comision_pagada`.
- Servicios `es_alcaldia = true` SÍ cuentan: los paga la veterinaria (David, 2-dic-2026). Facturación mensual:
  el plan lo paga SIEMPRE la vet, también con recibo CLIENTE (`veterinariaPagaPlan`). Sin cálculo por
  concepto un servicio no se cuenta y el aviso dice «no se pudo calcular todo»; pagos sin concepto en un
  servicio con adicionales → nota «confirmar el saldo».
- No coincide a propósito con «Saldo pendiente por veterinaria» de Finanzas › Cartera, que suma todo el saldo de los
  servicios de canal ALIADO (incluye adicionales y lo que debe el propietario).

## Pago de comisiones con comprobante (migr. 243, dic-2026)
- Finanzas › Comisiones › **Registrar pago (N)** en cada vet (camino principal; la vieja
  «Liquidar pendientes» queda como enlace secundario «Marcar pagadas sin comprobante» hasta que
  David decida). Pide fecha, valor (acepta «50.000»), método
  (TRANSFERENCIA / NEQUI / DAVIPLATA — sin efectivo a propósito), responsable del pago
  (`personal`), referencia opcional y **comprobante obligatorio** (bucket `evidencias`,
  ruta `pagos/comisiones/<aliado>/<uuid>`).
- Un pago cubre varias comisiones de la misma vet. **Regla del valor**: se reparte de la
  más vieja a la más nueva; la última puede quedar PARCIAL; más que lo pendiente se rechaza;
  lo guardado = lo repartido peso a peso (`src/lib/pagoComisionesCalculo.js`, igual en SQL).
- Tablas `pagos_comision` (encabezado, anulable con motivo) y `pagos_comision_detalle`
  (reparto). RPC `registrar_pago_comision` / `anular_pago_comision` (solo coordinación, una
  transacción): suben/bajan `servicios.comision_pagada`, escriben/borran la fila del libro
  `comisiones_aliados` (`via=PAGO_REGISTRADO`, `pago_comision_id`) y dejan NOTA en
  `novedades_servicio`. Historial por vet al desplegarla (comprobante, quién, cuándo, anulados).

## Pendiente
- Estado pagada/pendiente por servicio: se deriva de `comision_aliado − comision_pagada`
  (migr. 166); el pago con comprobante vive en `pagos_comision` (migr. 243).
- Los beneficios entregados no tienen registro formal en DB.
