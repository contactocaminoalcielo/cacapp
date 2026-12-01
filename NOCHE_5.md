# NOCHE 5 — Foto del cofre cenizario (restos cálcicos) en Producción–Diseño y en el Tablero

Rama `noche-dic01-5-foto-restos` · worktree `cacapp-n5` · **sin migración** · **sin backend** · solo frontend.
REPORTE ORBIT (urgencia media-alta): «la foto que carga la familia para el cofre cenizario de los restos
cálcicos no aparece en las fotografías de la mascota en Producción – Diseño» (Compets con evidencias,
presencial y sin recordatorios).

## Causa raíz

1. **La foto no es de un recordatorio.** Desde la migr. 205 vive en `planta_elecciones.restos_foto_url`
   (una fila por servicio, bucket `fotos-clientes/restos-calcicos/<código>/`). En cambio, TODAS las
   «fotos de la mascota» que pinta Orbit salen solo de `servicio_recordatorios.imagen(es)_cliente_url(s)`:
   - Tablero (Kanban) → modal del servicio → galería «Imágenes del cliente» (con descarga y «Descargar todas»).
   - Producción–Diseño → modal del ítem → `FotosDelCliente`.
   Nadie cruzaba `planta_elecciones` con esas dos galerías. El Kanban ni siquiera pedía `restos_foto_url`
   al leer la planta del servicio.
2. **El único lugar donde sí se veía** era la franja ámbar «FOTO – CENIZARIO RESTOS CÁLCICOS» arriba de
   `/produccion` (`CenizariosRestos`), aparte de las tarjetas, solo con «abrir» (sin descargar). Y tenía un
   bug: **cuando todos los cofres estaban listos la franja desaparecía** (`if (!pendientes.length && !verListos) return null`),
   con ella el botón «Ver también los listos», y la foto de un cofre ya hecho quedaba inalcanzable.
3. **No es de una sola modalidad ni de RLS/URL.** Revisado:
   - El aviso de mitad de compostaje (que lleva el enlace `/#/visita/CODIGO`) sale para todo
     `COMPOSTAJE_INDIVIDUAL` (`jobs/mitad-compostaje.js`), o sea las tres modalidades Compets.
   - `restosParaPortalVisita` / `responderRestosVisita` solo miran `tipo_proceso`, no el plan.
   - `planta_elecciones` tiene política `authenticated` FOR ALL (migr. 149): PRODUCTOR la puede leer.
   - La URL que guarda el portal (`getPublicUrl`) y el prefijo que valida el backend usan la misma base
     `db.orbitacac.com/storage/v1/object/public/fotos-clientes/…` (bucket público).
   Lo que cambia por modalidad es DÓNDE la buscaba Diseño: un **Compets sin recordatorios no tiene tarjeta**
   en Producción (no tiene líneas), y en con evidencias / presencial el modal del ítem solo enseña fotos si el
   ítem «requiere imagen» y el portal de fotos ya se cerró — la foto del cofre llega aparte, a mitad del compostaje.

### Caminos por los que entra la foto (todos terminan en la misma columna)
| Camino | ¿Guarda foto? | Dónde |
|---|---|---|
| Portal de visita `/#/visita/CODIGO` (aviso de mitad de compostaje, migr. 205) | **Sí — el único** | `planta_elecciones.restos_foto_url` + `restos_foto_en` |
| Portal de fotos `/#/fotos/CODIGO` (primer contacto, migr. 176) | No. Ya no pregunta los restos; una pestaña vieja aún puede comprarlos SIN foto | — (la foto se pide luego en el portal de visita) |
| Portal de la planta `/#/planta/CODIGO` | No (solo menciona los restos) | — |
| Kanban / Orbit por dentro | No hay forma de cargarla | — |

Por eso la lectura nueva va SIEMPRE a `planta_elecciones.restos_foto_url`, que es donde realmente queda.

## Qué hice

- **`src/lib/fotoCofreRestos.js`** (nuevo, puro y probado): `ETIQUETA_FOTO_COFRE` = «Foto para el cofre
  cenizario (restos cálcicos)» (textual del reporte), `fotoCofreVigente(eleccion)` (solo con
  `restos_calcicos = true` y sin `restos_cancelado_en`) y `mapaFotosCofre(filas)` (servicio → foto).
- **`src/lib/descargarImagen.js`** (nuevo): `descargarImagen` + `nombreArchivoImagen` **movidas tal cual
  desde Kanban.jsx** para que Producción descargue igual que el Tablero (blob + `download`, con caída a
  abrir en pestaña si CORS falla). Kanban ahora las importa; comportamiento idéntico.
- **`src/components/imagenes/FotoCofreRestos.jsx`** (nuevo): la foto con su etiqueta ⚱️, abrir y
  descargar. Versión completa (modales) y `compacta` (tarjetas y panel del filtro). Solo lectura: no
  ofrece «Cambiar» porque la 058 solo reemplaza fotos de recordatorios.
- **Tablero (Kanban)** — modal del servicio: el select de la planta ahora trae `restos_foto_url,
  restos_foto_en`; la galería «Imágenes del cliente» muestra la foto del cofre (etiquetada, abrir/descargar),
  la cuenta en el total, **entra en «Descargar todas»** y la galería aparece aunque el servicio no tenga
  ninguna otra foto (Compets sin recordatorios). Mismo permiso que las demás fotos (`puedeVerImagenes`:
  ADMIN, COORDINADOR, PRODUCTOR).
- **Producción–Diseño (`/produccion`)**:
  - Tarjeta del servicio (vista «Por servicio»): franja compacta con la foto del cofre, junto a las fotos.
  - Modal del ítem: la foto del cofre debajo de «Fotos del cliente», **siempre que exista**, sin depender
    de si el ítem lleva foto ni de `fecha_imagenes_recibidas`.
  - Panel del filtro «Restos cálcicos»: cada fila con foto la muestra (es donde aparecen los Compets SIN
    recordatorios, que no tienen tarjeta).
  - Franja `CenizariosRestos`: botón «Descargar» bajo la miniatura y **arreglado el bug** de que desaparecía
    con todo listo (ahora queda plegada con «Todos listos (N)» y se despliega para verlos).
  - Los datos salen de la lista que Producción YA cargaba (`/produccion/restos-calcicos`, roles PRODUCTOR /
    COORDINADOR / ADMIN). Otro rol con acceso a `/produccion` recibe 403 → simplemente no ve la foto
    (mismo comportamiento que la franja de cenizarios hoy).

### Decisiones
- **Sin backend nuevo ni migración**: el endpoint de Producción ya traía `restos_foto_url` y el Kanban lee
  `planta_elecciones` por PostgREST como ya lo hacía. No había nada que escribir.
- **Restos cancelados (migr. 208) no muestran la foto** junto a las de la mascota: la foto se conserva
  como historia en la fila, pero mostrarla invitaría a hacer un cofre que nadie va a recibir. La ficha del
  servicio (FichaServicio) sigue mostrando el enlace «ver foto» como antes.
- **Cofre ya listo SÍ muestra la foto** (sigue siendo la foto de la mascota y puede hacer falta reimprimir).
- **Servicio ENTREGADO**: en el Tablero se sigue viendo (lee la fila directa); en Producción no, porque el
  endpoint excluye entregados/cancelados — igual que el resto del tablero de Producción.
- No la metí DENTRO del arreglo de `imagenesDelCliente` del Kanban: sus miniaturas llevan «Cambiar»
  (reemplazo por la 058, ligado a un `servicio_recordatorios.id`), que con esta foto rompería.

## Archivos
- `src/lib/fotoCofreRestos.js` (nuevo) · `src/lib/descargarImagen.js` (nuevo)
- `src/components/imagenes/FotoCofreRestos.jsx` (nuevo)
- `src/pages/Kanban.jsx` · `src/pages/Produccion.jsx`
- `src/components/produccion/CenizariosRestos.jsx` · `src/components/produccion/FiltroRestosCalcicos.jsx`
- `tests/foto-cofre-restos.test.mjs` (nuevo, 5 pruebas)

## Migración
Ninguna (el número 246 queda libre).

## Despliegue (en orden)
1. Nada en la DB. Nada en el backend (no hay `scp`).
2. Frontend: merge a `main` y `git push` → Actions.

## Qué queda APAGADO
Nada: no se envía ningún mensaje ni hay interruptor nuevo.

## Riesgos
- Bajo. El único cambio fuera del tema es mover `descargarImagen`/`nombreArchivoImagen` de Kanban.jsx a
  `lib/` (copia literal; el rango de tildes `[̀-ͯ]` es el mismo que tenía con los caracteres pegados).
- La foto en Producción depende de `/produccion/restos-calcicos`; si el backend cae, la foto no se pinta
  (el tablero sigue igual, como ya pasaba con la franja y el filtro).
- La foto de Producción se refresca con la recarga del tablero (realtime de `servicio_recordatorios` /
  `servicios` o el botón ↻): `planta_elecciones` no está en el canal realtime. El Kanban la lee al abrir el servicio.

## Cómo probarlo mañana
1. Elegir un Compets con restos y foto (`SELECT servicio_id FROM planta_elecciones WHERE restos_calcicos AND restos_foto_url IS NOT NULL;`),
   idealmente uno de cada modalidad (COMPETS_EVIDENCIA, COMPETS_PRESENCIAL, COMPETS_SIN_REC).
2. **Tablero** → abrir el servicio (como PRODUCTOR o ADMIN, vista producción) → en «Imágenes del cliente»
   debe salir la franja ⚱️ «Foto para el cofre cenizario (restos cálcicos)», abrir y descargar; «Descargar
   todas» debe bajar también `MASCOTA-Cofre_cenizario_restos_calcicos.jpg`. En un COMPETS_SIN_REC la galería
   debe aparecer aunque no haya otras fotos.
3. **Producción** → vista «Por servicio»: la tarjeta del Compets con evidencias/presencial muestra la franja
   compacta; clic en cualquier pastilla → el modal muestra la foto del cofre aunque el ítem sea «sin fotos».
4. **Producción** → botón «Restos cálcicos»: el COMPETS_SIN_REC (sin tarjeta) muestra su foto en el panel.
5. Franja ámbar de arriba: «Descargar» bajo la miniatura; marcar todos listos → la franja queda plegada con
   «Todos listos (N)» y al abrirla se ven.
6. Un servicio con restos CANCELADOS no debe mostrar la foto en el Tablero ni en Producción.

## Verificación hecha
- `node node_modules/vite/bin/vite.js build` → ✓ built.
- `node --test tests/*.test.mjs` → 131 pruebas, 128 ✓; las 3 que fallan son `pool-ia.test.mjs`
  (`vm.SourceTextModule`, necesita `--experimental-vm-modules`; con esa bandera pasan 3/3) — ajenas a este cambio.
- `tests/foto-cofre-restos.test.mjs` → 5/5 ✓.
- Probado solo por compilación y pruebas puras: **no se abrió en navegador** (sin sesión ni datos reales).

## Dudas abiertas para David
- **No hay forma de cargar la foto del cofre desde Orbit.** Si la familia la manda por WhatsApp (o compró los
  restos en el primer contacto con una pestaña vieja y nunca usó el enlace de visita, o la mascota ya salió del
  cubículo), la franja dice «La familia la sube desde el enlace de visita» y no hay salida. ¿Agregamos un
  «Cargar foto del cofre» para Diseño (como el de la migr. 220 para recordatorios)? Se puede hacer sin
  migración (la política de `planta_elecciones` ya lo permite), pero mejor por backend con bitácora.
