# NOCHE 1 (1-dic-2026): recategorización por peso visible, avisada y validable

Rama `noche-dic01-1-recategorizacion` (worktree `cacapp-n1`), sale de `origin/main` en `b8087ee`.
Migración **241**. **El backend no se tocó.**

## Qué pidió el reporte
Gestión / Tablero, urgencia alta: identificar y verificar los cambios de peso.
1. Que se vea el **rango anterior y el nuevo** («1-10 kg → 11-20 kg»), y también los kg y el valor.
2. Una **alerta automática a coordinación/admin** CADA vez que haya una recategorización, sin
   importar desde dónde se hizo, y que se pueda **marcar como validada**.
3. (Opcional) Avisar al propietario: aquí solo queda documentado, ver abajo.

## Qué había
- Una sola vía escribe la recategorización: `aplicarRecalculoPorPeso` (`src/lib/precios.js`), que
  usan los tres caminos (Gestión › Mascotas al editar peso o especie, botón «Recalcular precio por
  peso» del Kanban y la báscula del técnico al ingresar al cuarto frío). Deja una novedad
  `RECATEGORIZACION_PESO` con una frase libre y, desde la migr. 089, el valor antes/después.
- **El rango anterior no se guardaba en ninguna parte**, la novedad no tenía autor
  (`registrado_por` en NULL) y nadie recibía ningún aviso.

## Qué hice
### 1. Rango antes → después (frontend + jsonb en la novedad)
- `aplicarRecalculoPorPeso` calcula ahora el **rango anterior y el nuevo** de cada servicio que
  movió el precio. Los devuelve (también en la vista previa `dryRun`) y los guarda en la novedad:
  - en el **texto**: «⚖️ Precio recategorizado por nuevo peso (Básico, 12.3 kg): rango 1-10 kg →
    11-20 kg · peso 10.5 → 12.3 kg · valor $ 189.000 → $ 219.000». Así aparece en cualquier pantalla
    que ya muestre la novedad (línea de tiempo, ficha, tooltip).
  - en la columna nueva **`recategorizacion` jsonb**, para no tener que leer el texto:
    `{rango_antes, rango_despues, peso_antes_kg, peso_despues_kg, valor_plan_antes,
    valor_plan_despues, motivo, origen}`.
  - con **`registrado_por`** (antes quedaba sin autor) y el **`origen`** (GESTION | KANBAN | TECNICO).
- **Etiqueta** (`RecatBadges`: tarjeta del Kanban, lista de Gestión › Historial y cuadre de
  Finanzas): dice «⚖ 1-10 → 11-20 kg» en vez de «⚖ Recategorizado por peso». El tooltip muestra el
  rango, el peso, el valor del plan, el valor a cobrar y desde dónde se hizo. Mientras nadie la
  valide, al lado sale la chapa ámbar **«Por validar»**.
- **«Cómo cambió el valor a cobrar»** (`HistorialValor`: ficha del servicio en Gestión y detalle del
  Kanban): cada recategorización tiene un recuadro con el rango, el peso, el valor del plan y el
  origen, más **«✓ Validar recategorización»** (solo ADMIN/COORDINADOR) o «✓ Validada por X · fecha».
- **Mensajes en el momento**: el aviso de Gestión («Precio actualizado por peso») y la confirmación
  del botón del Kanban ahora incluyen la línea `Rango: 1-10 kg → 11-20 kg`.

### 2. Aviso a coordinación + validación (migr. 241)
- **Trigger `trg_avisar_recategorizacion`** (AFTER INSERT en `novedades_servicio`, solo
  `RECATEGORIZACION_PESO`): crea una `notificaciones` tipo `RECATEGORIZACION_PESO` para cada
  ADMIN/COORDINADOR activo (menos para quien la hizo). Sale en la campana del Topbar con el ícono ⚖️.
  Ejemplo: «⚖️ Recategorización por peso — LUNA (Básico) · 1-10 kg → 11-20 kg · 10,5 → 12,3 kg ·
  valor $189.000 → $219.000 · por Ana Gómez desde Gestión. Validar en el detalle del servicio.»
- **RPC `validar_recategorizacion(p_novedad_id text, p_servicio_id uuid)`**: exige
  `es_coordinacion()`, sella `revisado_por` y `revisado_en` en la novedad y **marca como leído el
  aviso de TODOS** (cuando uno valida, a los demás se les quita de la campana). Si se llama dos
  veces, queda la primera validación.

## Decisiones y por qué
- **Sin tabla nueva.** La novedad sigue siendo la única fuente de la recategorización (lo pidió el
  encargo: no duplicar fuentes). Se agregan 3 columnas a `novedades_servicio`.
- **El aviso sale de un trigger sobre la novedad, no del frontend.** Así no depende del camino:
  Gestión, Kanban, la app del técnico o un INSERT a mano por SQL. Es `SECURITY DEFINER` porque el
  técnico (rol `authenticated`) no puede leer a todo el personal ni escribir notificaciones de otros.
  Va dentro de `EXCEPTION WHEN OTHERS`: si el aviso falla, la recategorización se guarda igual.
- **Recalcular solo la comisión NO avisa**: no es una recategorización. Usa el mismo criterio de
  texto que `esRecatSoloComision` (caso ORION). Esa función se mudó a `src/lib/recategorizacion.js`
  (módulo puro, con pruebas) y `servicios.js` la reexporta, así que Finanzas, Gestión y Kanban
  siguen usando la misma.
- **De dónde sale el rango anterior** (`elegirRangoAntes`; ajustado tras la revisión):
  hay dos fuentes:
  - el **peso anterior de la ficha** (lo conocen Gestión y la app del técnico);
  - el **precio cobrado** (`valor_plan` viejo → la única banda de su plan en `planes_precios`
    con ese precio). Es lo que de verdad se facturó y la única fuente para el botón del Kanban,
    que no conoce el peso anterior.

  Qué se hace según el caso:
  1. Si se conocen las dos y **coinciden**, se usa ese rango.
  2. Si se conocen las dos y **no coinciden**, se muestra el de la **ficha** con la nota
     «(cobrado como X)», y el jsonb guarda las dos (`rango_antes_ficha`, `rango_antes_cobrado`).
     Esa diferencia es justo lo que coordinación tiene que mirar.
  3. Si solo se conoce una, se usa ésa. El precio no sirve si no identifica UNA sola banda: un
     `valor_plan` corrupto como los 139.000 repetidos, dos bandas con el mismo precio o un
     SIN_REC sin filas propias.
  4. Si no se conoce ninguna, queda vacío: la etiqueta dice «⚖ Recategorizado → 11-20 kg». No se
     inventa.
- **Rango nuevo**: se toma de las bandas del propio plan, con el mismo orden de decisión que el
  cobro (`comparadorDeRangos`: PETIT → FELINO por especie → banda). Si el plan no tiene filas
  propias (SIN_REC, respaldo del Ángel), cae a las bandas generales de `rangosPeso.js`. El
  **Desamparado** no tiene bandas (su fórmula es por kilo), así que ahí solo se muestran los kg.
- **Lo histórico no se toca** (no hay backfill). Las recategorizaciones anteriores a la 241 no
  guardaron el rango anterior. De ellas se muestra lo que haya (los kg nuevos, leídos del texto, y
  el valor antes/después de la traza 089) y **no se ofrece validarlas**, para no llenar la campana
  ni la chapa «Por validar» de casos viejos.
- **«Mismo rango»**: si el precio se movió pero el rango no (un `valor_plan` que estaba viejo),
  sale «11-20 kg (mismo rango)», que justamente es algo que conviene revisar.
- **Compatibilidad si el frontend sale antes que la 241**: el insert reintenta sin la columna
  nueva (PGRST204/42703, el mismo patrón que `insertarNovedadPago`), y las lecturas reintentan con
  el select de siempre. Sin la 241 no hay aviso ni validación, pero no se rompe nada.

### Cambios tras la revisión independiente (commit 3)
- **Guardia de la validación (seguridad).** `novedades_servicio` tiene
  `auth_full FOR ALL TO authenticated USING (true)`, así que sin guardia un técnico o un comercial
  podía hacer PATCH de `revisado_en`/`revisado_por` o insertar una novedad ya validada. Se agregó
  el trigger `trg_novedad_revision_guardia` (BEFORE INSERT OR UPDATE OF revisado_en,
  revisado_por), **sin** SECURITY DEFINER, con el patrón de `fn_personal_guardia` (188): si
  `current_user = 'authenticated'`, no es coordinación y esas columnas cambian (o vienen llenas en
  un INSERT), lanza un error 42501. La RPC `validar_recategorizacion` es SECURITY DEFINER: dentro
  de ella `current_user` es su dueño y la guardia no la frena. La verificación de la migración
  trae cómo comprobar las dos cosas con `SET LOCAL ROLE authenticated` dentro de BEGIN … ROLLBACK.
- **Bundle viejo del técnico.** Si llega una `RECATEGORIZACION_PESO` de precio sin el jsonb, la
  misma guardia la rellena con `{"sin_detalle": true}`: la campana avisa y el historial ofrece
  «Validar» con la nota «sin rango registrado». El frontend ofrece validar toda novedad de ese
  tipo con `recategorizacion IS NOT NULL` y `revisado_en IS NULL`. Las anteriores a la 241
  (jsonb NULL) siguen sin ofrecerse.
- **Bandeja de pendientes.** En Gestión › Historial hay un botón **«⚖ Por validar (n)»** al lado de
  los filtros. Lista los servicios con una recategorización pendiente (la misma condición del
  índice `idx_novedades_recat_por_validar`). Son como mucho 150, los más recientes, porque van en un
  `.in('id', …)` de la URL; si hay más sale «150+». La campana del Topbar no cambió.
- **La chapa se actualiza sola.** Al validar en el historial de valor, la tarjeta del Kanban y la
  fila de Gestión releen ese servicio y apagan «Por validar» sin recargar. Para eso se agregó el
  callback `onRecatValidada` a `HistorialValor` y `FichaServicio`. La lista de «⚖ Por validar» no
  saca la fila hasta que se vuelve a aplicar el filtro.
- **El modal de Finanzas** también muestra el rango y «Por validar». Su consulta de novedades
  reintenta sin las columnas nuevas si la 241 no está aplicada.
- **Detalles del SQL**: no repite «2 → 2 kg» cuando el peso no cambió (por especie), las llamadas
  a `fn_etiqueta_rango_peso` se pasaron del DECLARE al cuerpo (protegidas por el EXCEPTION) y el
  aviso incluye «(cobrado como X)».

### Autovalidación: decisión pendiente de David
Hoy **se permite** que quien hizo la recategorización la valide (si es coordinación). Para exigir
que valide **otra persona**, basta con agregar esto en `validar_recategorizacion`, justo después
del chequeo de `es_coordinacion()`:
```sql
IF EXISTS (SELECT 1 FROM public.novedades_servicio
            WHERE servicio_id = p_servicio_id AND id::text = p_novedad_id
              AND registrado_por = public.mi_personal_id()) THEN
  RAISE EXCEPTION 'La valida otra persona de coordinación, no quien la hizo' USING ERRCODE = '42501';
END IF;
```
(Ojo: las novedades que hace el técnico desde la báscula no las puede validar él de todos modos,
porque no es coordinación.)

## Archivos tocados
- `migrations/241_recategorizacion_rango_y_aviso.sql` (nuevo)
- `src/lib/recategorizacion.js` (nuevo, puro): `esRecatSoloComision`, `etiquetaRango`,
  `rangoPorPrecio`, `infoRecategorizacion`, `textoCambioRango`, `textoCortoRango`,
  `lineasRecategorizacion`, `armarRecategorizacion`…
- `src/lib/precios.js`: `aplicarRecalculoPorPeso` (opciones `pesoAnterior`, `especieAnterior`,
  `origen`, `registradoPor`; rango en el resultado, en el texto y en el jsonb) +
  `resolvedorRangoTarifa`; `cargarRangosPeso` también trae `precio`.
- `src/lib/servicios.js`: `recategorizacionesPorServicio` (`info`, `porValidar`) y
  `trazaValorServicio` (columnas de la 241, con su respaldo).
- `src/components/RecatBadges.jsx`, `src/components/servicio/HistorialValor.jsx`,
  `src/components/layout/Topbar.jsx` (ícono ⚖️).
- `src/pages/Finanzas.jsx` (rango en el modal), `src/components/servicio/FichaServicio.jsx`
  (prop `onRecatValidada`).
- `src/pages/Gestion.jsx` (además: filtro «⚖ Por validar»), `src/pages/Kanban.jsx`,
  `src/pages/TecnicoApp.jsx`: pasan
  origen, autor y peso o especie anterior, y muestran el rango en el aviso o la confirmación.
- `tests/recategorizacion.test.mjs` (nuevo, 13 pruebas).
- `docs/Orbit_Context/TECHNICAL/DATA_MODEL.md`: las columnas nuevas.

## Pasos de despliegue (en orden)
1. **Migración 241** (con `!`, como siempre):
   ```
   ! cat migrations/241_recategorizacion_rango_y_aviso.sql | ssh -i ~/.ssh/orbit_deploy -o BatchMode=yes root@13.140.139.61 "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -"
   ```
   - Ya trae `NOTIFY pgrst, 'reload schema'`. Después corre las consultas de **Verificación** que
     están al final del archivo (3 columnas, 1 trigger, anon sin EXECUTE) y mira si hay algún CHECK
     sobre `notificaciones.tipo`. Si lo hubiera, el aviso no saldría: solo deja un WARNING y la
     novedad se guarda igual.
   - Opcional: el bloque «Ensayo sin dejar rastro» (BEGIN … ROLLBACK) para ver el mensaje real.
2. **Backend**: nada.
3. **Frontend**: `git push` a `main` (Actions). Lleva solo los commits de esta rama.

## Qué queda APAGADO / sin hacer

> **Actualización 2-dic (decisión de David):** el aviso al propietario es **opcional, nunca
> automático**. Ya validada la recategorización, coordinación ve «💬 Avisar al propietario
> (opcional)» en «Cómo cambió el valor a cobrar»: abre WhatsApp (wa.me) con el texto de abajo ya
> armado y la persona decide si lo envía. Si el servicio es de una vet aliada, antes pide
> confirmar quién paga la diferencia. Validar sigue siendo de coordinación (se permite que valide
> quien la hizo). No hay plantilla ni cron.
### Aviso al propietario (punto 3): solo documentado, sin código
No hay un camino limpio para hacerlo hoy:
- Haría falta un cron nuevo en el backend que lea las novedades sin avisar, una tabla para
  registrar el envío (el candado contra el doble envío, como `avisos_tecnico` de la 228) y una
  plantilla nueva en la WABA de familias.
- Además hay una pregunta de negocio sin responder: cuando el servicio es de una **veterinaria
  aliada**, a menudo quien paga la diferencia es la vet y no la familia, y avisarle al propietario
  podría contradecir lo que pactó la clínica.

**Mi recomendación:** que lo envíe una persona después de validar (con wa.me desde la ficha), no un
automático. Si David lo quiere automático, la plantilla propuesta es esta:

- Nombre: `ajuste_valor_por_peso` · categoría **UTILITY** · idioma es_CO · línea de **familias**.
- Cuerpo:
  > Hola {{1}}, te escribimos de Camino al Cielo sobre el servicio de {{2}}.
  > Al pesar a {{2}} en nuestras instalaciones registramos {{3}} kg, lo que corresponde al rango de
  > {{4}} del plan {{5}} (antes estaba en el rango de {{6}}). Por eso el valor del servicio se
  > ajustó de {{7}} a {{8}}.
  > Si tienes alguna duda, responde este mensaje y con gusto te ayudamos.
- Ejemplo: 1=María · 2=Luna · 3=12,3 · 4=11-20 kg · 5=Básico · 6=1-10 kg · 7=$189.000 · 8=$219.000.
- Interruptor propuesto si se construye: `config_operativa` (`RECATEGORIZACION_AVISO_PROPIETARIO`,
  `activo` = `false`). Lo ideal es que salga solo de las novedades **validadas** y solo cuando el
  servicio **no** es de un aliado con descuento inmediato.

## Riesgos
- **El aviso depende de que la novedad se escriba.** El insert de la novedad sigue siendo
  best-effort dentro de `aplicarRecalculoPorPeso`: si ese insert falla, el precio ya cambió y no
  hay ni novedad ni aviso (el riesgo ya existía).
- **La app del técnico sigue tragándose los errores del recálculo** (`try {} catch (_) {}`, hueco
  conocido en `alerta_recategorizar_por_peso`). No lo cambié: el técnico no gestiona precios y un
  aviso en la calle no le sirve. Lo que sí mejora es que, si el recálculo funciona, ahora
  coordinación se entera.
- **Cuarto Frío (vista de coordinación)** sigue sin recalcular al corregir `cuarto_frio.peso_kg`
  (decisión vieja de David: «solo la alerta»). Así que tampoco avisa por esa vía.
- **El `id` de `novedades_servicio`** no está en ninguna migración. La RPC lo compara como texto
  (`id::text`) y acota por `servicio_id`, así que funciona sea uuid o bigint.
- `node --test tests/*.test.mjs`: 136/139. Las 3 que fallan (`pool-ia.test.mjs`) fallan igual sin
  mis cambios (necesitan `--experimental-vm-modules`, `vm.SourceTextModule`).

## Cómo probarlo mañana
1. Aplicar la 241 y hacer push.
2. En **Gestión › Mascotas**, a una mascota con un servicio activo (no entregado) de prueba,
   cambiarle el peso de 10 a 12 kg. Debe pasar esto:
   - el aviso dice `Rango: 1-10 kg → 11-20 kg`;
   - en el Kanban la tarjeta muestra «⚖ 1-10 → 11-20 kg» y «Por validar»;
   - a OTRO coordinador o admin le llega la campana ⚖️ (al que lo hizo no).
3. Abrir el detalle del servicio, ir a «Cómo cambió el valor a cobrar» y pulsar
   «✓ Validar recategorización». Debe quedar «✓ Validada por …», desaparecer de la campana de
   todos y, sin recargar, perder la chapa «Por validar» en la tarjeta o la fila.
   Antes de validar, en Gestión › Historial, «⚖ Por validar» debe listar ese servicio.
   Con un usuario técnico o comercial, un PATCH de `revisado_en` debe fallar con «Solo
   coordinación…» (o probarlo con el bloque SQL de la verificación de la 241).
4. Probar el botón «Recalcular precio por peso» del Kanban: la confirmación ya muestra el rango.
5. Volver a dejar el peso original. Eso genera otra recategorización: se valida también, o se deja
   como rastro de la prueba.
