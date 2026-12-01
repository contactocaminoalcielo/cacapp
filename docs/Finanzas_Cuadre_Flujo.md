# Finanzas · Cuadre con técnicos — Flujo del proceso

> Referencia del módulo **Finanzas › Cuadre** (`src/pages/Finanzas.jsx`).
> Última actualización: 2026-07-06.

El cuadre sirve para **quedar a saldo con el técnico**: cuánto efectivo recogió,
cuánto se le reconoce (transporte, recargos, pagos) y cuánto entrega a gerencia.
Un pago pendiente del cliente **no bloquea** el cierre.

---

## 1. Diagrama de flujo

```mermaid
flowchart TD
    A([Generar cuadre: técnico + rango de fechas]) --> B[Armar filas del cuadre]
    B --> B1[Recibos del técnico]
    B --> B2[Servicios SIN recibo<br/>recogió pero no cobró]
    B --> B3[Cancelados]

    B1 --> C{Tipo de fila}
    B2 --> C
    B3 --> C

    C -->|Cancelado| D1[Reconoce pago por cancelado<br/>sin banda de diferencia]
    C -->|Facturación mensual| D2[Sugerido: PENDIENTE GESTIONAR<br/>x cobrar al aliado]
    C -->|Normal / Sin recibo| E[Calcular diferencia<br/>banda neto..bruto]

    E --> F{¿Cuánto recogió?}
    F -->|Dentro de banda o de más| G1[Sugerido: VERIFICADO OK]
    F -->|Menos que el neto = falta| G2[Sugerido: PENDIENTE GESTIONAR]

    D1 --> H[Coordinador confirma estado]
    D2 --> H
    G1 --> H
    G2 --> H

    H --> I{Estado final}
    I -->|VERIFICADO OK| J[Saldado · cuenta en Finanzas]
    I -->|PENDIENTE GESTIONAR| K[Va a Conciliaciones]
    D2 -.fact. mensual.-> K
    B2 -.sin recibo.-> K

    K --> K1[Definir vía: Llamar a cobrar / Fact. mensual]
    K1 --> K2[Marcar resuelta cuando se cobre<br/>funciona aun con cuadre cerrado]

    J --> L([Cerrar cuadre])
    K --> L

    L --> M{¿Falta comprobante digital<br/>O el técnico debe efectivo?}
    M -->|Sí| N[AVISO: 'Cerrar de todas formas'<br/>no bloquea]
    M -->|No| O[Confirmaciones normales]
    N --> P
    O --> P[Cuadre CERRADO congelado]
    P --> Q[Dinero a entregar =<br/>efectivo − reconocido − ajuste]
    Q --> R([Técnico entrega el efectivo<br/>→ 'Confirmar dinero recibido'])
    R --> S[Registro: quién recibió,<br/>cuándo, monto, notas]
```

### Versión ASCII

```
GENERAR CUADRE (técnico + rango)
        │
        ▼
 Armar filas ──► Recibos │ Sin recibo │ Cancelados
        │
        ▼
 ┌─────────────── ¿TIPO DE FILA? ───────────────┐
 │                      │                        │
 Cancelado         Fact. mensual          Normal / Sin recibo
 │                      │                        │
 reconoce pago     PENDIENTE           calcular DIFERENCIA
 cancelado         GESTIONAR            (banda neto..bruto)
 (sin banda)       (x cobrar aliado)           │
 │                      │            ┌──────────┴──────────┐
 │                      │       dentro banda          recogió de
 │                      │       o de más              MENOS (falta)
 │                      │            │                     │
 │                      │      VERIFICADO OK         PENDIENTE GESTIONAR
 │                      │            │                     │
 └──────────┬───────────┴───────────┴──────────┬──────────┘
            ▼                                   ▼
   COORDINADOR CONFIRMA ESTADO  ───►  ┌── VERIFICADO OK ──► saldado, cuenta en Finanzas
                                      └── PENDIENTE GESTIONAR ─┐
                                                               ▼
                                                        CONCILIACIONES
                                         (también: fact. mensual y sin recibo)
                                          - definir vía: llamar / fact. mensual
                                          - marcar resuelta al cobrar
            │
            ▼
     ┌──── CERRAR CUADRE ────┐
     │                       │
 ¿Falta comprobante digital  │
  O el técnico debe efectivo │
 (falta y la fila sigue      │
  SIN REVISAR)?              │
     │            │          │
    SÍ           NO          │
     │            │          │
  AVISO         confirmación │
 "cerrar de     normal       │
  todas formas" │            │
 (no bloquea)   │            │
     └─────┬────┘            │
           ▼                 │
   CUADRE CERRADO (congelado)
           ▼
   Dinero a entregar = efectivo − reconocido − ajuste
   (reconocido = transporte + recargos + pago servicio + cancelados)
           ▼
   Técnico entrega el efectivo → "Confirmar dinero recibido"
   (queda: quién recibió, cuándo, monto, notas — una sola vez)
```

---

## 1 bis. El cruce de comisión (migración 166, 2026-09-17)

Cuando el técnico le paga a la veterinaria una comisión vieja dentro del recibo, esa plata
**no entra**: se cruza contra el cobro del día. En la fila del cuadre queda así:

```
total_cobrado = efectivo + digital + cruce_comision
```

- **`efectivo`** — lo único que el técnico tiene en la mano y debe entregar. El cruce NO suma
  aquí, así que "dinero a entregar" sigue siendo exacto.
- **`digital`** — lo que entró directo a la empresa. El cruce **tampoco** suma aquí: a la
  empresa no le entró, se le abonó a la vet.
- **`cruce_comision`** — columna propia. La tabla lo muestra bajo *Recogido* ("incluye $X de
  comisión pagada a la vet") para que `efectivo + digital` no parezca un error de cuentas.
- **Diferencia**: cero. `valor_a_recoger` se cubre entre lo cobrado y el cruce, así que el
  técnico no sale con un faltante por una plata que nunca se quedó.
- **Reclasificar medios** (el lápiz de *Cambiar método*) reparte solo la plata real: el cruce
  se preserva y no se puede volver efectivo (`set_cuadre_item_medios`).

Detalle del flujo y de las validaciones: `docs/Orbit_Context/MODULES/TECNICO_RECIBOS.md`.

---

## 2. Detalle por etapa

### A. Qué filas entran al cuadre
`generar_cuadre_tecnico` (RPC) arma una fila por cada:
1. **Recibo del técnico** en el rango — **UNO por servicio** (regla de conteo único,
   migración 027): un servicio puede tener varios recibos (el técnico lo regeneró,
   o generó doble documento CLIENTE + VETERINARIA del mismo cobro), pero el dinero
   cuenta una sola vez. El recibo "contado" = el más reciente **con dinero**; si
   ninguno cobró, el más reciente. Los demás recibos siguen siendo documentos
   válidos (PDF cliente/veterinaria), solo que no suman.
2. **Servicio recogido SIN recibo** (recogió pero no cobró) → etiqueta `SIN RECIBO`, recogido $0.
3. **Cancelado** que no esté ya en un cuadre cerrado → para reconocer el pago por cancelado.

El rango se mide por `servicios.fecha_ingreso` (recibos por `fecha_emision`).
La exclusión de cuadres CERRADOS es **por servicio**: si el dinero del servicio ya
se cuadró y cerró, otro recibo del mismo servicio no lo vuelve a meter. Una fila
`SIN RECIBO` cerrada **no bloquea**: si el técnico cobra después, ese recibo entra
al cuadre nuevo (y la conciliación vieja se marca resuelta a mano).

### B. Diferencia por fila (banda neto..bruto)
- **neto** = `valor_a_recoger` → lo que paga el cliente (transporte a municipio incluido, comisión descontada).
- **bruto** = `valor_a_cobrar` → incluye la comisión de la veterinaria.

| Recogido | Resultado |
|---|---|
| Entre neto y bruto | Diferencia = 0 (cuadrado) |
| Menos que el neto | Falta (diferencia > 0) |
| Más que el bruto | De más (excedente) |
| Fact. mensual / cancelado | No aplica banda |

### C. Los dos estados
| Estado | Significado |
|---|---|
| **Verificado OK** | Saldado, no se debe nada. Ese dinero **cuenta** en el reporte de Finanzas. |
| **Pendiente gestionar** | Pago pendiente del cliente, comisión de veterinaria o facturación mensual → **pasa a Conciliaciones**. |

**Sugerencia automática** (el coordinador puede cambiarla):
- Facturación mensual → *Pendiente gestionar*
- Recogió de menos (falta) → *Pendiente gestionar*
- Cuadrado o recogió de más → *Verificado OK*

### D. Conciliaciones
Entra una fila si **no está resuelta** y es: *Pendiente gestionar*, *facturación mensual* o *sin recibo*.
Ahí se define la **vía de cobro** (*Llamar a cobrar* / *Facturación mensual*) y se marca **resuelta** al cobrar
(funciona incluso con el cuadre ya cerrado).

### E. Cierre del cuadre
El cuadre **siempre se puede cerrar**. Al cerrar solo hay un **aviso** (con botón
*"Cerrar de todas formas"*, nunca bloqueo total) en dos casos:
1. **Falta comprobante** de un pago digital (`digital > 0` y ese servicio no tiene ningún comprobante subido).
2. **El técnico de verdad debe efectivo**: recogió de menos (diferencia > 0) y la fila sigue **Sin revisar**.

> Un faltante ya decidido no molesta al cerrar: *Pendiente gestionar* (el cliente/vet debe → Conciliaciones)
> y *Verificado OK* (ya se saldó) son decisiones conscientes del coordinador.
> Solo avisa el faltante **sin revisar**: ahí el técnico se estaría quedando con la plata sin que nadie lo decidiera.

### E-bis. Servicios cancelados: gestión del pago al técnico (migración 067)
Un cancelado entra al cuadre solo si el técnico **ya había salido**
(`etapa_cancelacion <> 'INGRESADO'`): es un viaje perdido y se le reconoce.
El valor de arranque es la **tarifa fija** `tarifas_reconocimiento_tecnico.pago_cancelado`
(igual para 10 cuadras que para Chía), así que la fila es **editable**:

| Se puede | Cómo | RPC |
|---|---|---|
| Ajustar el pago del viaje | lápiz en **Pago téc.** (cancelado o no) | `set_cuadre_item_pago_servicio` |
| Recargo manual | lápiz en **Recargo** | `set_cuadre_item_recargo_manual` |
| Lejanía | check **Lejanía** | `set_cuadre_item_lejania` |
| Estado de revisión + nota | columna **Acción** | `set_cuadre_item_revision` |

Reglas: solo **BORRADOR**, solo **ADMIN/COORDINADOR**, con motivo y auditoría
(`pago_servicio_original/_editado_en/_editado_por/_motivo`). Lo editado **suma a
`total_cancelados`**, no a `total_pago_servicio` (el corte lo hace `es_cancelado`).

Al **regenerar** el borrador se conservan pago manual, recargo manual y lejanía
también en las filas canceladas y sin recibo (antes solo en las de recibo: un
cancelado ajustado a mano volvía a la tarifa fija).

> Los cancelados **no** tienen recibo, así que `es_dominical/es_festivo/es_nocturno`
> quedan en `false`: si el viaje perdido fue dominical o nocturno se reconoce con
> el lápiz de recargo. Tampoco tienen banda de diferencia ni cobro al cliente.

### E-ter. Facturación mensual: el técnico recoge CERO (migración 068)
Si el aliado del servicio es `FACTURACION_MENSUAL`, la fila entra al cuadre con
**recogido / efectivo / digital en 0**: esa plata la paga el aliado con la factura
del mes, no pasa por el técnico. Aplica a los dos tipos de recibo (cliente y
veterinaria) y se decide por `aliados.modalidad_comision`, no por lo que mande la
app del técnico.

> Origen: el medio de pago del recibo arranca **prellenado** con el valor del
> servicio. En una vet de facturación mensual la pantalla oculta los medios pero
> el valor seguía viajando al guardar → 24 recibos con ~$5,6M de EFECTIVO que
> nadie recogió, inflando el dinero a entregar. `guardar_recibo_tecnico` ahora lo
> anula server-side y el backfill de la migración 069 limpió los históricos.

Si el cliente **sí** le pagó al técnico en un servicio de facturación mensual, se
corrige en el cuadre con el lápiz de **Recogido**: el cero es solo la base y la
edición manual se aplica después (y se conserva al regenerar).

### F. Dinero a entregar a gerencia
```
dinero a entregar = efectivo recibido − reconocido al técnico − ajuste manual
reconocido al técnico = transporte + recargos + pago por servicio + pago por cancelados
```
El pago digital va directo a la empresa (no pasa por el técnico).

### G. Comprobantes
El modal del cuadre busca el comprobante por **`servicio_id`** (no por `recibo_id`),
porque un servicio puede tener varios recibos y el comprobante suele quedar bajo otro recibo.
Así aparecen todos los que subió el técnico.

### H. Confirmación de entrega del dinero (migración 029)
Cerrar el cuadre y **recibir el efectivo** son dos momentos distintos. Cuando el
técnico entrega la plata, gerencia pulsa **"Confirmar dinero recibido"** en el
cuadre cerrado (tarjeta azul): queda registrado **quién recibió, cuándo, el monto
y notas** (`cuadres_tecnico.entrega_*`, RPC `confirmar_entrega_cuadre`). Es de
una sola vez y solo aplica a cuadres CERRADOS. Si el monto difiere del cuadre,
la nota es obligatoria. El historial marca los cerrados **"Pendiente de entrega"**
hasta que se confirme.

### I. Historial de cuadres
Cuando no hay un cuadre cargado, la pestaña muestra **"Cuadres anteriores"**
(últimos 30, borradores y cerrados). Desde ahí se **abre** cualquier cuadre:
un CERRADO queda de solo lectura (sirve para re-descargar el PDF, ver firma y
entrega) y un BORRADOR se puede seguir editando/regenerando.

### J. Ayudas para gerencia
- **Explicación por fila** (reglas, sin IA): toda mascota con algo por resolver muestra
  debajo del nombre por qué (faltan $X de $Y, sin recibo, facturación mensual, cancelado,
  recogió de más) y qué hacer. Helper `explicacionItem` en `Finanzas.jsx` — reutiliza
  `diferenciaItem`/`montoPendiente`; se muestra en el cuadre, en Conciliaciones y en la
  tarjeta de la mascota. Fila cuadrada = sin texto.
- **Análisis IA del cuadre**: botón *"✨ Analizar con IA"* → `POST /cuadres/ia/analizar`
  (orbit-backend, `src/cuadres-ia.js`, Claude server-side). Lee filas + notas del servicio +
  novedades + comprobantes y redacta: veredicto, casos que requieren atención priorizados
  (citando las notas del técnico) y señales raras. **Solo sugiere — nunca escribe estados
  ni montos**; es efímero (no se guarda). Requiere rol COORDINADOR/ADMIN.
- **Rango sugerido**: al elegir técnico se precarga *desde = día siguiente al
  último cuadre CERRADO de ese técnico* y *hasta = hoy* (editable).
- **Aviso de saldo a favor**: si el técnico quedó con saldo a favor en cuadres
  cerrados anteriores, un banner ámbar lo muestra al generar. **No se arrastra
  automático** (decisión 2026-07-06): se compensa a mano con el Ajuste manual (+).
- **Guía en la UI**: botón *"¿Cómo funciona?"* con el flujo en 4 pasos
  (`GuiaCuadreModal` — mantener sincronizado con este documento).

### K. Confirmación del técnico (bilateral, migración 032)
El técnico ve su cuadre **en BORRADOR** desde TecnicoApp (Mis pagos › Cuadres):
recogido, ganado, efectivo a entregar y detalle por mascota. Lo **confirma**
("✓ Estoy de acuerdo") o deja una **observación** → RPC `confirmar_cuadre_por_tecnico`
(valida que sea SU cuadre y que siga BORRADOR; guarda `tecnico_confirmado_en`,
`tecnico_observacion` y `tecnico_confirmado_monto` = snapshot de `dinero_a_entregar`).

En Finanzas, el chip junto al estado dice: **✓ Técnico confirmó** (monto coincide),
**⚠ Confirmó otra versión** (el cuadre se regeneró/editó después — el snapshot no
coincide) o **Sin confirmar**. La observación del técnico se muestra en un banner.
Al cerrar sin confirmación vigente aparece la opción explícita
**"Cerrar SIN confirmación del técnico"** (avisa fuerte, no bloquea — decisión David
2026-07-06); el resultado queda en `firma.confirmacion_tecnico`
(`CONFIRMADO` | `SIN_CONFIRMACION` | `CONFIRMACION_DESACTUALIZADA`).

### L. Bitácora del técnico (TecnicoApp)
Mis pagos › **Bitácora**: la planilla de papel del técnico, automática y de solo
lectura — día a día del mes: hora, mascota, ciudad, cuánto cobró y por qué medio,
chip "NO COBRADO", y lo que le reconoce el cuadre cuando ya existe la fila.
Fuentes: `servicios`/`recogidas` del técnico + `recibos_tecnico` (conteo único,
regla 027) + `cuadre_items`; consultas en lotes de ≤80 ids (regla 414).
No captura nada nuevo: reemplaza la planilla mostrándole al técnico sus propios datos.

El lápiz ✎ de cada fila abre el **ajuste** (`bitacora_ajustes_tecnico`, migración
033): una sugerencia del técnico —cuánto cobró, cómo lo repartió, cuánto cree que
se le debe reconocer— con nota obligatoria. Es capa sombra: no toca servicios,
recibos ni cuadre_items; gerencia la ve al lado del valor real.

### L.1 Revisión obligatoria al generar el recibo (migración 164)
Al guardar un recibo, el técnico **no puede salir de esa pantalla** sin responder
por esa mascota: se le muestra lo que quedó registrado (total, efectivo, digital)
y responde **«Todo coincide»** o **«No coincide — ajustar»** (que abre el mismo
modal de ajuste de arriba). La respuesta vive en `bitacora_revisiones_tecnico`,
aparte de los ajustes, con `coincide` y el snapshot `visto_*` de lo que tenía en
pantalla al responder.

- **Por qué una tabla aparte**: si cada recibo obligara a dejar un ajuste, el
  aviso de gerencia («el técnico anota N sugerencias») pasaría a marcar todos los
  servicios y dejaría de señalar algo. Un ajuste guardado también escribe acá su
  revisión (`coincide = false`), venga de la pantalla del recibo o de la Bitácora.
- **Qué frena y qué no**: el PDF y el envío por WhatsApp siguen disponibles —el
  cliente está enfrente esperando—; lo que se cierra es volver a la lista y
  cambiar de pestaña. La marca vive en `localStorage`, así que cerrar la PWA
  devuelve al técnico a la misma pregunta.
- **Sin señal**: tras dos intentos fallidos la respuesta se guarda en el teléfono
  y se reintenta sola al abrir la pestaña Bitácora. Nunca deja al técnico
  encerrado en la pantalla.
- En la planilla, un ✓ verde junto a la mascota indica que ya la revisó y dijo
  que coincide.

---

## 3. Notas técnicas
- Estado en DB: `cuadre_items.estado_conciliacion IN ('VERIFICADO','PENDIENTE_GESTIONAR')` (o `NULL` = sin revisar).
  Constraint fijada en la migración `migrations/022_cuadre_dos_estados_conciliacion.sql`.
- **Conteo único del dinero** (migración `027_recibos_duplicados_conteo_unico.sql`):
  `recibos_tecnico.pago_aplicado` registra cuánto sumó cada recibo a
  `servicios.valor_pagado`; `guardar_recibo_tecnico` v2 resta lo aplicado por
  recibos anteriores del servicio antes de sumar (regenerar un recibo NO duplica
  el pago), y `generar_cuadre_tecnico` v7 toma un solo recibo por servicio
  (`DISTINCT ON`). Las marcas manuales del borrador (lejanía, obs, estado,
  conciliación) se preservan por **servicio** al regenerar.
- El cierre (`cerrar_cuadre` RPC) **no** valida estados: el freno es solo el aviso en la UI.
- **Entrega del dinero** (migración `029_cuadre_entrega_dinero.sql`): columnas
  `entrega_confirmada_en/por`, `entrega_monto`, `entrega_notas` en `cuadres_tecnico`
  + RPC `confirmar_entrega_cuadre` (solo CERRADO, una sola vez).
- Helpers relevantes en `Finanzas.jsx`: `diferenciaItem`, `valorARecoger`, `esFactMensual`,
  `estadoSugerido`, `faltaPlata`, `tecnicoDebe`, `enConciliacion`, `cerrarCuadre`,
  `abrirCuadre`, `cargarHistorial`, `confirmarEntrega`, `seleccionarTecnico`.
```

---

## 4. Cobros hechos en la ENTREGA (migraciones 151 y 152 · 2026-09-10)

Desde que el mensajero cobra el saldo en la puerta, ese dinero entra a **su** cuadre.

**Clase de fila propia**, no un recibo: `cuadre_items.es_entrega = true` + `entrega_id`.
Motivo: el cuadre fecha cada fila por `servicios.fecha_ingreso`, y una entrega ocurre semanas
después — colarla por la vía del recibo la habría mandado a un período viejo, muchas veces ya
CERRADO (inmutables por diseño, migración 015). La fila se fecha por `entregas.fecha_realizada`
(fecha local), con `cobro_registrado_en` convertido a `America/Bogota` solo como respaldo.

Reglas, todas heredadas del modelo existente:
- Solo el **EFECTIVO** se le atribuye; transferencia/Nequi/Daviplata/tarjeta entraron directo a la
  empresa (`digital_empresa`).
- La fila queda **cuadrada por construcción** (`valor_a_cobrar` = lo cobrado): no puede marcar
  faltante. Lo que el cliente quedó debiendo se persigue en la cartera, no en el cuadre — la misma
  frontera que fijó la migración 143.
- **Sin transporte ni recargos** automáticos. Lo que se le quiera reconocer por entregar se pone con
  el lápiz de "Pago téc.", y esa edición se preserva al regenerar el borrador (mapa `v_prev_ent`,
  indexado por `entrega_id`).

⚠️ **Un servicio puede aparecer dos veces en el mismo cuadre** (su recogida y su entrega). Eso obligó
a tres correcciones dentro de `generar_cuadre_tecnico`, documentadas en la cabecera de la migración
152: el mapa de ediciones previas se agrega por servicio, el loop de "recogió y no cobró" descartaba
por servicio sin mirar la clase de fila, y el descarte de la propia entrega va por `entrega_id`.
En la UI: chip de filtro "Cobros en entrega", distintivo `COBRO EN ENTREGA` en la fila, y la fecha de
esas filas NO se sobreescribe con la del ingreso del servicio (`conFechaRegistroServicio`).

El mensajero recuperó el tab **Mis pagos** en la app de campo: `cerrar_cuadre` v2 (migración 038)
exige su confirmación, y sin ese tab gerencia no podría cerrarle el cuadre.

## 5. Ingresos ADICIONALES del técnico (migración 244 · 2026-12-01)

REPORTE ORBIT: el técnico recibe en la calle plata que **no es del servicio que atiende** (el saldo
viejo de otro servicio, la cartera de una veterinaria, un abono suelto). Antes no tenía dónde quedar:
metida en el recibo del día inflaba ese servicio (sobrepago o COMPLETO falso); sin registrar, el
efectivo existía en su bolsillo y en ningún cuadre.

**Dónde se registra**
- Técnico: *Mis pagos › ➕ Ingresos* (o el botón «Registrar ingreso adicional» arriba de *Recibos*).
  Valor, tipo (saldo de otro servicio / cartera de veterinaria / abono / otro), concepto, quién pagó,
  medio de pago y comprobante (con el cargador liviano de campo; el borrador sobrevive a un reinicio
  de la PWA). Servicio o veterinaria de referencia opcional.
- Coordinación: panel **Ingresos adicionales** en *Finanzas › Cuadre con técnicos* al elegir el
  técnico — registrar a su nombre, **validar** (revisé el soporte) y **anular** con motivo.

**Tabla** `tecnico_ingresos_adicionales` (valor > 0, inmutable; se corrige anulando y registrando
otro). Estados: `REGISTRADO` → `VALIDADO` (o `ANULADO`). `cuadre_id` = el cuadre CERRADO donde quedó.
Toda escritura va por RPC: `registrar_ingreso_adicional`, `validar_ingreso_adicional`,
`anular_ingreso_adicional`. Soporte obligatorio para todo lo que no sea EFECTIVO.

**En el cuadre** es una clase de fila propia (`cuadre_items.es_ingreso_adicional` +
`ingreso_adicional_id`), como el cobro en entrega:
- **Sin `servicio_id`, a propósito**: con él se mezclaría con la recogida de ese servicio en los mapas
  por servicio de `generar_cuadre_tecnico`, taparía su fila «sin recibo» y lo daría por cuadrado en la
  app del técnico. La referencia vive en el ingreso.
- **Barrido**: entra todo ingreso no anulado con `fecha <= hasta` que no esté en un cuadre CERRADO.
  Uno registrado tarde no se pierde: cae en el siguiente cuadre.
- Solo el **EFECTIVO** suma a lo que entrega; lo digital va a `digital_empresa`. Fila cuadrada por
  construcción, sin transporte, recargos ni pago. No cuenta en `total_servicios`.
- La pantalla y el PDF muestran «Total recogido (cliente)» **sin** los ingresos y una línea aparte
  «Ingresos adicionales». `dinero_a_entregar` no cambió de fórmula.
- En la tabla no se edita su valor, medio, pago, recargo ni lejanía.

**Al cerrar** (trigger `trg_ingresos_adicionales_al_cerrar` sobre `cuadres_tecnico`): bloquea las filas
de los ingresos (carrera con anular o con otro cierre), sella cada uno con el cuadre y con quién lo
validó. Los de **EFECTIVO** sin validar quedan validados por quien cierra (`validado_al_cerrar`); los
**no efectivo** tienen que estar validados por coordinación antes (panel, un clic) o el cierre se niega
nombrándolos. También se niega si un ingreso del borrador se anuló después de generarlo, si ya está en
otro cuadre cerrado o si la fila no coincide con el ingreso: «Actualizar cuadre» y volver a cerrar.

**Defensas extra:** las filas de ingreso no admiten cambios de dinero en `cuadre_items` (trigger
`trg_cuadre_item_ingreso_inmutable`, aunque se llamen las RPC de lápiz por la API); el soporte debe
estar en `comprobantes/ingreso_<tecnico_id>/`; un saldo/abono de un servicio que ese técnico aún no ha
cuadrado pide confirmación antes de guardarse (posible doble conteo con su recibo).

**No toca** `valor_total`, `valor_pagado`, `estado_pago`, recibos ni comprobantes de ningún
servicio. Si el ingreso es un saldo, coordinación lo aplica en Cartera una vez VALIDADO (el servicio de referencia
recibe una NOTA al registrarlo —«no lo apliques todavía»— y otra al validarse).
