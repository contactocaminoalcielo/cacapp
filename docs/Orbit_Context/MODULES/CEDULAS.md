# Módulo CÉDULAS — formulario propio (fase 1)

**Ruta pública:** `/#/cedula` (familias) · `/#/cedula?c=TOKEN` (veterinaria aliada, el token de su enlace `/#/aliado?c=`)
**Página:** `src/pages/SolicitudCedula.jsx` · **Vista previa:** `src/components/cedulas/VistaCedula.jsx`
**Backend:** `orbit-backend/src/cedulas-portal.js` (+ reglas puras en `cedulas-reglas.js`)
**Migración:** `migrations/229_modulo_cedulas.sql`
**Estado:** ✅ **TODO EN PRODUCCIÓN desde el 30-nov-2026** (commit `3da7db1` en `main`): migración
229, `orbit-recorte`, backend y frontend. ⏳ Falta el primer pedido real.
- 🪤 `orbit-recorte` carga el modelo al PRIMER uso: en el VPS tardó ~70 s (después, ~3 s con una
  foto pequeña) y ocupa ~2 GB de memoria. Si el contenedor se reinicia, el primer recorte se
  vence (60 s) y esa cédula entra con la foto sin recortar. Tras reiniciarlo, calentarlo con una foto.

## Qué reemplaza

Dos Google Forms «Diseña tu cédula» (uno de veterinarias, otro de particulares) que caían a
dos hojas de cálculo. La foto y el pago iban aparte por WhatsApp; no había fecha, registro de
entrega ni seguimiento. Lo que más dolía: **la familia confirmaba los datos sin saber qué
había enviado** y el error salía impreso.

## Qué hace

- **Tres productos** (`recordatorios.cedula_tipo`): Mini cédula $21.000 · Cédula grande
  $32.000 · Combo (grande + mini) $43.000. «Raza pequeña / raza grande» de la mini es **solo
  tamaño**, mismo precio: va como dato de la línea.
- **Veterinaria aliada: 50 %** (`config_operativa` `CEDULAS.descuento_aliado_pct`). El aliado
  sale del token, nunca del navegador. Se entrega en el establecimiento, sin envío y **sin
  paso de pago** (`pago_cliente.modo = 'ALIADO'`): coordinación registra el pago.
- **Varias mascotas en un pedido.** Cada mascota es **una compra** de Compras de recordatorios
  (cliente + mascota + una línea); lo que se envió junto se ata con `pedido_grupo` (= el
  borrador). En el pedido de una veterinaria cada cédula tiene su propio dueño → su propio
  cliente. La primera compra lleva el `id` del borrador (llave del reintento) y el envío.
- **Vista previa en vivo** y **confirmación obligatoria** (`confirmo_datos`): sin marcar
  «revisé cada cédula» el backend responde 422.
- **Foto en el mismo formulario**, en la carpeta del borrador del catálogo
  (`fotos-clientes/compra-web/<borrador>/`, migr. 200 — no hay política de storage nueva).
  Avisa si el lado corto mide menos de 600 px.
- **Mayúsculas, fecha y listas** las pone Orbit: especie, género y tamaño se escogen; la fecha
  se valida (real, no futura) y se guarda `AAAA-MM-DD`.
- La mascota nace **viva**; si esa familia ya tiene una viva con ese nombre y especie, se reutiliza.
- Autorización de datos con `origen = 'FORMULARIO_CEDULAS'`: la familia marca por sí misma
  (`titular`); la veterinaria declara tener la del dueño (`tercero`), una constancia por dueño.

## El arte real (27-nov-2026)

David entregó seis `.ai`: cédula grande y las dos minis, cada una con frente y reverso.
**Faltan** el sobre y la carta.

🪤 **Las minis se identifican por TAMAÑO, no por el nombre del archivo** (David, 30-nov): los
dos juegos dicen «RPeq». `MINIRAZAPEQ *.ai` mide 59,3 × 45,2 mm → es la de **raza grande**;
`MC_RPeq_*.ai` mide 48 × 33,9 mm → es la de **raza pequeña**. `carasDe(tipo, tamano)` escoge
la plantilla según el tamaño que marcó el cliente (sin marcar, muestra la pequeña).

- Los `.ai` son hojas de trabajo con cédulas de **clientes reales** encima: **no van al repo**.
  `scripts/cedulas/extraer-arte.py` les quita datos y fotos y deja el arte fijo en
  `src/assets/cedulas/*.webp` (reproducible: da los mismos archivos).
- `src/lib/cedulaArte.js` tiene dónde va cada dato (medido sobre el mismo archivo, en % de la
  tarjeta) y las reglas que el diseño ya usaba:
  - **Nº_ID**: el chip si hay; si no, fecha de nacimiento + iniciales del responsable
    (`15112013_RA`).
  - **Fecha de expedición**: el día en que se hace. Fechas impresas `DD/MM/AAAA`.
  - **Mini**: frente = nombre + adulto responsable + foto; reverso = uno o dos números + QR.
  - Textos largos se encogen (hasta 55 %) en vez de salirse. En las minis el nombre va
    centrado y tan grande como quepa, como lo hacía el diseñador (encoge hasta 30 %).
- `VistaCedula` pinta la plantilla y encima solo lo que cambia. El formulario muestra las caras
  del producto: grande 2, mini 2, combo 4.
- Medidas leídas del archivo: grande ≈ 87,5 × 58 mm (el frente y el reverso difieren ~2 mm
  entre sí y entre copias: se escalaban a mano) · mini raza grande 59,3 × 45,2 mm · mini raza
  pequeña 48 × 33,9 mm; las dos con el tercio de arriba libre (la perforación del collar).

🪤 Lo que todavía NO es idéntico al impreso:
- **Letra**: el diseño sale en Myriad Pro (el archivo dice «Helvetica», pero Illustrator la
  sustituyó). Es de Adobe y con licencia; la vista usa Source Sans 3 (libre, casi igual).
- **Foto**: va recortada (solo la carita). Ya es automático — ver «Recorte automático».
- **QR de la mini**: la vista muestra el recuadro, no el código. `enlaceWhatsApp()` ya arma
  `wa.me/57…`; falta confirmar que el QR actual apunta ahí.
- **Departamento** bajo la ciudad («(CUNDINAMARCA)»): el formulario no lo pide.
- La huella del reverso grande se dejó como parte del arte (misma imagen en los ejemplos).
- El **PDF de impresión** ya usa este arte — ver «Hoja de impresión».

## Recorte que cuida la cara y editor a mano (29-dic-2026)

David: «está fallando el recorte… que no quite ojos, que no recorte cara y hay unas que incluso
deja sin recortar; debería dejar acomodar o editar el recorte».

- **Causa:** la carita se deducía solo del contorno. Con la mascota acostada, cargada por alguien
  o en primer plano, el corte caía sobre la cara, recortaba a la persona o no separaba nada.
- **Ahora** (`orbit-recorte/carita.py`): ubica a la mascota (YOLOX), sus ojos, nariz y cuello
  (AP-10K), corta alrededor de la cabeza y vuelve intocables ojos y nariz. Si no hay fondo que
  separar, sale un óvalo. Si solo se ve gente, no recorta (422) y queda para hacerlo a mano.
- **Modelos en el volumen `recorte_models`:** `/models/ap10k.onnx` (ya estaba, ver ALTAR_STUDIO) y
  **`/models/yolox.onnx`** (nuevo; el mismo de Orbit Cine, se verifica su SHA-256). Sin ellos
  funciona, pero con menos tino: el log dice «sin detector» o «sin rasgos».
- **Editor** (`EditorRecorte.jsx`, Ajustar › Foto › «Editar el recorte a mano»): sobre la foto
  original, pincel para devolver o borrar, óvalo, acercar, deshacer y vista en la cédula. Pide
  `/cedulas/recorte?marco=1` (PNG del tamaño de la foto). Guarda `encuadre` {x,y,w,h} en
  `cedula_fotos` para seguir desde donde quedó. No necesita migración.
- **Orden al desplegar:** modelo + `orbit-recorte`, luego backend, y el frontend de último (con un
  backend viejo, `marco` se ignora y la silueta saldría corrida en el editor).
- Los recortes ya guardados no cambian solos: «Recortar: solo la carita» en cada uno.
- Probado con 28 fotos de perros en local; ⏳ falta con gatos y con fotos reales de cédulas.
- Pruebas: `python -m unittest test_carita test_altar` en `orbit-recorte/`.

## Recorte automático de la foto (27-nov-2026)

David: «Que lo haga Orbit». En el diseño la mascota va recortada (solo la carita, sin fondo);
era el único paso manual que quedaba.

- **`orbit-recorte/`** — contenedor aparte, mismo patrón que `orbit-whisper`: sin puerto al
  host, modelo en un volumen, de a una petición. `rembg` quita el fondo y `carita()` corta por
  debajo del collar con una curva (si la foto trae cuerpo). **La foto no sale a terceros.**
  La proporción (alto = 1,6 × ancho de la cabeza) sale de la foto de ejemplo de David del
  30-nov: cabeza, orejas caídas y collar. Con 1,25 esa foto perdía el collar.
- **`POST /portal/cedulas/recorte?b=<borrador>`** (cuerpo = la foto en crudo) → PNG. Público,
  así que solo atiende a un borrador vivo, con tope por borrador (40) y de recortes a la vez (3).
- El formulario lo pide **después** de subir la foto, sin bloquear; el PNG se sube a la misma
  carpeta del borrador y viaja como `foto_recorte_url`. En la línea queda
  `imagenes_urls = [foto original, carita]` — **el orden importa**.
- 🪤 **Nunca bloquea**: si el servicio está caído, no encuentra a la mascota o tarda, la
  cédula entra con la foto original (una sola imagen en la línea) y se recorta a mano.
- 🪤 `subirArchivoCompra` pasa todo a JPEG (pierde la transparencia): el recorte se sube con
  `subirPngCompra`.
- 🪤 El tope por borrador vive en memoria del backend: un reinicio lo pone en cero.
- Medido en local (27-nov, 2 hilos, portátil): `isnet-general-use` ~10 s por foto y borde
  limpio; `u2netp` (4 MB) ~1,5 s pero dejó un pedazo de fondo en 1 de 5. Se dejó el primero.
  La primera foto además baja y carga el modelo (~170 MB).
- ⏳ **Sin medir con fotos reales de clientes** (las de prueba eran las mascotas de los
  diseños pegadas sobre un fondo) **ni en el VPS**. El modelo se cambia con `RECORTE_MODELO`.
- ⏳ Falta: que coordinación vea original y recorte lado a lado y pueda rehacerlo o subir uno
  propio; que la familia pueda acomodar la carita.

## Hoja de impresión (30-nov-2026)

`orbit-backend/src/pdf-plantillas/cedula-mascota.js` — el mismo botón de siempre en
`/compras-recordatorios` (`POST /pdf/cedula-mascota`). Reemplaza el diseño provisional verde y
lo que se armaba a mano en Illustrator.

- 🪤 **La hoja es IGUAL a los archivos de Illustrator, no se rediseña** (David, 30-nov: «así
  los recibe la impresora»). Cada tarjeta va en el mismo sitio de la A4, del mismo tamaño y con
  el mismo giro que en su `.ai` (tabla `HOJA`, en puntos; las minis van de lado). Sin marcas de
  corte, sin rótulos, sin espejo. La primera versión traía todo eso y David la rechazó.
- Una hoja por cara, como los archivos (frente y reverso aparte; grande y mini aparte), **dos
  tarjetas por hoja**. Comparado contra los originales: diferencia menor a 0,2 mm.
- Solo se escribe algo fuera de las tarjetas si la hoja NO está lista: «⚠ NO IMPRIMIR TODAVÍA»
  abajo en rojo (foto sin recortar, sin foto o sin QR).
- Según `recordatorios.cedula_tipo` y el tamaño de la mini: grande, mini pequeña, mini grande
  o combo; tantas copias como `cantidad` (tope 4). Sin `cedula_tipo` (compra vieja) → grande.
- Fondos a 600 dpi en `orbit-backend/pdf/cedulas/` (los genera `extraer-arte.py` con su tercer
  argumento). Letra: `pdf/fonts/SourceSans3-Regular.woff2` (libre, OFL; la licencia va al lado).
- 🪤 **`orbit-backend/src/cedula-arte.js` es copia EXACTA de `src/lib/cedulaArte.js`** (el
  Docker del backend no ve `src/`). Si cambia una posición: editar el del frontend y copiarlo.
  `tests/cedula-arte.test.mjs` falla si dejan de ser iguales.
- El segundo puesto de cada hoja no mide exactamente lo mismo que el primero, ni el reverso lo
  mismo que el frente (hasta 2 mm): así están los archivos y así se respeta.
- Foto: `imagenes_urls[1]` si es un `.png` (la carita recortada); si no, la original, y la
  hoja avisa arriba en rojo **«FOTO SIN RECORTAR»**. También avisa «SIN FOTO» y «SIN QR».
- QR de la mini: enlace **corto** `wa.me/57…`, sin mensaje. 🪤 Con el mensaje «encontré a …»
  salía tan denso (cuadritos de 0,3 mm en 12 mm) que no se podía imprimir. Solo celulares
  colombianos válidos; un fijo no genera QR.
- El PDF de UNA cédula llena la hoja solo con sus copias. Para varias mascotas en la misma
  hoja: **impresión por tanda** (abajo).

## Puestos, reverso e impresión por tanda (1-dic-2026)

- **La plantilla de la impresora lleva 2 grandes o 4 minis por hoja** (David: «imagínate la
  plantilla de las grandes si no que la separas en 4»). Los `.ai` de las minis solo traían la
  fila de abajo; la de arriba es la misma subida lo que separa los dos puestos de la grande
  (173,5 pt frente / 172,5 pt reverso). ⏳ **La fila de arriba de las minis no se ha probado en papel.**
- **Al voltear la hoja los puestos se invierten** (David: «No, se invierte»): la tarjeta del
  puesto `i` del frente va en el `n-1-i` del reverso (`puestoReverso`). Con 4 minis cambia de
  fila y de columna (es la regla de 2 aplicada a las 4; ⏳ confirmar en papel).
- En Ajustar solo se escoge el puesto y la media vuelta **del frente** (`cedula_ajustes.hoja`,
  llave de la cara de frente). El reverso lo sigue solo, con la misma media vuelta; un ajuste
  guardado para un reverso se ignora (CR-4 traía uno, del 1-dic, ya innecesario).
- **Tanda** (`POST /cedulas/tanda`, `htmlTanda`/`tandaPdf`, máx. 20): en `/#/cedulas` se
  marcan varias en la casilla de la izquierda y «Imprimir juntas». Grandes con grandes y cada
  tamaño de mini con el suyo (un combo reparte su grande y su mini); cada copia ocupa un puesto,
  en el orden en que se marcaron; cada hoja de frente va seguida de su reverso. El puesto
  escogido en Ajustar no aplica en la tanda; la media vuelta sí. Si a una le falta algo (foto,
  recorte, QR, compra anulada) **no sale nada** y el error dice cuál.
- Al generarla, las que estaban **PENDIENTE pasan a EN_PROCESO** (con `fecha_inicio_prod` y
  evento `ESTADO_ITEM` con `motivo: 'impresa en tanda'`); las que iban más adelante no se tocan.
- 🪤 El fondo de cada diseño va UNA vez en el CSS (`.f-<cara>`), no como `<img>` en cada
  tarjeta: una tanda de 20 pesaba 27 MB de HTML y tardaba el doble (tope de Chromium: 30 s).
  Comparado pixel a pixel contra la versión con `<img>`: idéntico.
- Lo que no se sabe se deja **en blanco** (es un impreso): una compra vieja no trae ciudad ni
  color. La fecha de expedición es el día en que se genera el PDF (hora de Bogotá).
- ⏳ Probado en local con Chrome (3 hojas de muestra). **Sin imprimir en papel**: falta
  confirmar medidas con regla y que el espejo case en la impresora de ustedes.

## Dentro de Orbit: pantalla Cédulas y editor de ajustes (30-nov-2026)

David, tras imprimir la prueba («salió bien»): «necesito que desde Orbit pueda hacer ajustes de
ubicación o si requiero modificar un texto y ya, diseño no; y que pueda llevar el seguimiento
de pagos y todo bien organizado».

**Ruta interna:** `/#/cedulas` (con S; `/#/cedula` es el formulario público) · menú CLIENTES ›
Cédulas · ADMIN, COORDINADOR y PRODUCTOR.
**Archivos:** `src/pages/Cedulas.jsx` · `src/components/cedulas/EditorCedula.jsx` ·
`src/lib/cedulasOrbit.js` · `orbit-backend/src/cedulas-orbit.js`
(`GET /cedulas`, `GET /cedulas/:compraId/items/:itemId`, `POST …/ajustes`).

- **Una fila por cédula**, venga de donde venga (formulario, veterinaria, catálogo, oferta
  posterior, compra a mano): estado, «sin foto» / «foto sin recortar» / «con ajustes», y pago.
- **Cifras**: por hacer, listas, por cobrar a familias y por cobrar a veterinarias (el dinero se
  suma por compra, sin las anuladas). **Cartera de veterinarias**: cuánto debe cada una; un
  clic filtra sus cédulas.
- 🪤 **Aquí no se cobra de otra manera.** Clic en la fila abre el MISMO detalle de Compras de
  recordatorios (`ModalDetalle`, ahora exportado): abono, comprobante, entrega. `cedulas-orbit.js`
  solo lee los pagos.
- **Editor** (botón «Ajustar»): de UNA cédula se puede mover un dato, la foto o el QR
  (arrastrando, con flechas del teclado o botones de 0,25 mm), cambiarle el tamaño (2 % por
  clic) y cambiar lo que dice un texto. Nada más: el arte sigue siendo de Illustrator.
  - Se guarda en `compra_recordatorio_items.cedula_ajustes` (migr. 229 §5):
    `{ textos: { campo: 'TEXTO' }, mover: { cara: { clave: { dx, dy, s } } } }` — `dx`/`dy` en %
    de la tarjeta (positivo = derecha / abajo), `s` = escala. NULL = como la arma Orbit.
  - `limpiarAjustes` / `arteAjustado` / `valoresAjustados` viven en `cedulaArte.js` (y su copia
    del backend): la vista previa y el PDF aplican lo mismo. Topes: ±40 %, escala 0,4–2,5, 60 letras.
  - 🪤 El texto cambiado se imprime **tal cual** (no se pasa a mayúsculas) y **no** cambia la
    mascota ni el cliente: es solo de esa cédula. Un texto vacío vale («este dato no va»).
  - 🪤 Si se corrige el número de contacto, el QR apunta al número corregido (`contactoDelQr`).
  - 🪤 La fecha de expedición es «hoy» cada vez que se genera el PDF, salvo que se escriba a mano.
  - Cada guardado deja un evento `DATOS_ITEM` en la bitácora de la compra. Compra anulada: solo se mira.
- ⏳ **No hay** pago en bloque de una veterinaria (un solo pago para todo su pedido): hoy se
  registra cédula por cédula. Depende de la decisión abierta de cómo paga la veterinaria.
- ⏳ Los ajustes son por cédula. Si un dato queda corrido en TODAS, se corrige la medida en
  `cedulaArte.js`, no cédula por cédula.
- Probado en el navegador con un arnés local (dobles de sesión y backend): lista, cartera,
  mover, tamaño, arrastrar, texto, guardar y abrir la compra. **No probado contra producción**
  ni impreso un PDF con ajustes.

## Ajustes tras el primer pedido de prueba (30-nov-2026, migr. 230)

✅ **TODO EN PRODUCCIÓN el 30-nov-2026** (commit `7cec381` en `main`): migración 230,
`orbit-recorte`, backend y frontend. El enlace único listó 337 veterinarias activas.

David probó en producción y pidió, literal: «son dos enlaces, uno de veterinaria y otro de
particular; el enlace solo me pide foto de la cara, falta la foto del QR y de la huella o
patica; si se pide combo debe permitirme generar o cargar otra foto para la mini; en ajustar
que me permita también ajustar el brillo de la foto y el recorte; y en la plantilla solo me
sale la cédula grande parte frontal».

- **Dos enlaces** (botones en `/#/cedulas`): «Enlace particulares» = `/#/cedula` · «Enlace
  veterinarias» = `/#/cedula?vet=1`, **uno solo para todas**: la veterinaria se escoge de una
  lista (buscador) y, si no aparece, se le ofrece registrarse (`/#/aliado`). El de token
  (`?c=TOKEN`) sigue funcionando.
  - 🪤 Con el enlace único **cualquiera que lo tenga pide a nombre de una veterinaria y a mitad
    de precio**. David lo escogió así sabiéndolo. El evento `CREADA` queda con `via_lista: true`.
  - La lista pública trae nombre, barrio, ciudad, dirección y horario de las activas; nunca el token.
- **Fotos por ranura** — `compra_recordatorio_items.cedula_fotos` (migr. 230):
  `{ cara, mini, huella, qr }`, cada una `{ original, recorte }`. `imagenes_urls` sigue llevando
  la de la mascota (lo lee Compras). Una cédula anterior a la 230 se lee de `imagenes_urls`.
  - **Huella** (reverso grande): opcional. Sin foto sale `huella.png`, la del diseño, que ahora
    es una imagen aparte (el fondo `grande-reverso.webp` ya no la trae). Sitio: `ARTE['grande-reverso'].huella`.
  - **QR** (reverso mini): opcional. Con foto se imprime la foto; sin ella, el que genera Orbit.
  - **Mini del combo**: opcional. Sin foto propia usa la de la cara.
  - El formulario las pide según el producto y ninguna frena el pedido.
- **Ajustar › imágenes**: brillo (50–180 %), cortar por cada lado (hasta 45 %), y la foto misma:
  subir otra, subir una ya recortada (PNG), **recortar de nuevo** (solo la carita o cuerpo
  completo; en la huella, quitar el fondo) y quitar. En la mini, «recortar de nuevo» le crea su
  propia foto a partir de la de la cara.
  - 🪤 Cambiar una foto se guarda **de una vez** (`POST /cedulas/:c/items/:i/fotos`); brillo,
    corte y posición van con «Guardar ajustes».
  - 🪤 Lo que sube coordinación va al bucket privado `evidencias`
    (`compras-recordatorios/<compra>/fotos/`). El backend no puede leerlo: `descargarCedula`
    firma esas rutas y las manda como `firmadas`. Una ruta de otra compra o de otro sitio se rechaza.
  - 🪤 Una imagen con brillo sale en el PDF a ~300 dpi (Chromium la rasteriza); sin brillo, a su
    resolución original. Medido en local el 30-nov.
- **`orbit-recorte`**: `/recortar?modo=completo` (no corta el cuerpo) y **se calienta al arrancar**
  (antes el primer recorte tras un reinicio tardaba ~70 s y se vencía).
- **Bordes suaves (18-dic-2026)**, tras la primera cédula automática (CR-8): David vio la
  carita con borde de tijera y la huella con «los recortes» a la vista. Ahora `orbit-recorte`
  funde la silueta hacia adentro (`borde_suave`: 1,4 % en la carita, 2,8 % en modo completo),
  la curva del cuello se desvanece en un tramo ancho y, donde la FOTO cortó a la mascota
  (el brazo de una patica sostenida en la mano), el recorte se desvanece en vez de terminar
  en línea recta (`fundir_marco`). 🪤 Los recortes ya guardados NO cambian solos: en
  Ajustar → «Recortar de nuevo» (la huella: «Quitar el fondo de nuevo»).
- **El PDF siempre trajo todas las hojas** (una por cara, en páginas seguidas); no se notaba.
  Ahora el botón dice «Descargar PDF (4 hojas)» y Ajustar lista el orden.
- Probado: reglas (24), integración (51), arnés en el navegador (lista de veterinarias, fotos
  opcionales, recortar de nuevo, brillo, corte, guardar) y un PDF real con brillo y corte.
  **No probado con fotos reales de huellas ni de QR.**

## Dónde cae

En `/compras-recordatorios` con `origen` `CEDULA_WEB` o `CEDULA_ALIADO` (rótulo 🪪 y nombre
de la veterinaria), en la sección de compras del Tablero de Producción, en Finanzas › Compras
recordatorios y en la entrega con mensajero — todo lo que ya tenía el módulo. La campana avisa
a COORDINADOR / ADMIN / PRODUCTOR. El botón «🪪 Enlace de cédulas» de esa pantalla copia el
enlace de familias; la veterinaria entra desde su portal de aliado.

`datos_cliente` de la línea (etiquetas en `cedulas-reglas.js › ET`): Fecha de nacimiento,
Ciudad de nacimiento, Color, Tamaño de la mini cédula, Número de chip, Adulto responsable,
Número de contacto, Número adicional.

**Lugar de nacimiento (1-dic-2026).** David: «en el campo de ciudad que también se pueda
elegir el departamento», impreso como en la cédula colombiana: `MEDELLÍN (ANTIOQUIA)`. El
formulario pide el departamento de una lista (los 32 y «Fuera de Colombia»; Bogotá va con
Cundinamarca) y la ciudad escrita. El backend arma el texto con `lugarNacimiento()`
(`cedulaArte.js`) y lo guarda ya armado en «Ciudad de nacimiento»: la tarjeta, el PDF y
Ajustar lo leen igual que antes. Un departamento que no esté en la lista se ignora; los
pedidos viejos quedan con la ciudad sola. Los nombres largos se encogen (tope 55 %).

**Certificado de entrega de la compra (1-dic-2026).** En «Plan / servicio» ya no va
«Compra de recordatorios CR-n» sino lo que se entrega: «Cédula de Lilu» (`queSeEntrega()`
en `certificado-entrega.js`; «Cédulas de…» si son varias; «Recordatorios de…» o
«Recordatorio adicional de…» en las demás compras). El número del documento
(`CAC-CR-n`) sigue arriba a la derecha.

## Configuración (`config_operativa`, módulo `CEDULAS`)

`activo` · `descuento_aliado_pct` (50) · `valor_envio` (0) · `datos_pago` (vacío = los del
catálogo). Hoy se cambian por SQL: **no hay pantalla** todavía.

## Trampas

- 🪤 La 229 **renombra** la «Cédula de mascota» de la 168 a «Cédula grande» y le pone $32.000
  con `precio_publico = NULL`. Si en producción ya tenía precio público, la oferta posterior
  pasa a mostrar $32.000 menos su descuento.
- 🪤 `esPedidoDelCliente()` ya incluye los dos orígenes nuevos; el texto del pago sale de
  `textoPagoDeclarado()` (un pedido de veterinaria NO es «paga después»).
- 🪤 `aliado_nombre` se lee con `to_jsonb(c)->>'aliado_id'` a propósito: el módulo de compras
  no se cae si el backend sube antes que la migración.
- 🪤 El diseño dice «REPUBLICA DE COLOMBIA» y lleva el escudo; el reverso aclara que es de empresa privada. Es el diseño de siempre: no se tocó.

## Pruebas

- `node --test tests/cedulas.test.mjs tests/cedula-arte.test.mjs` — 22 reglas (precios, 50 %, tamaño, mayúsculas, fecha, foto; Nº_ID, fecha impresa, encogido, QR, caras, ajustes a mano).
- `tests/integracion/cedulas/prueba.mjs` — migración 229 + backend real contra PGlite (42
  comprobaciones, incluye el tablero, la cartera y los ajustes). Cómo correrla, en su encabezado.
- Formulario probado en el navegador con backend simulado: familia (escritorio) y veterinaria
  con dos mascotas (celular). **No probado contra producción** ni la subida real de fotos.

## Despliegue (orden)

1. Migración 229 en el VPS (David, con `!`).
2. **`orbit-recorte`** (nuevo): copiar la carpeta al VPS y `docker compose up -d --build`. El
   primer recorte baja el modelo (~170 MB). Si no se despliega, todo funciona igual pero sin
   recorte (el backend responde 503 y el formulario sigue con la foto original).
3. Backend por `scp` + build (mirar la cola de renders antes).
4. `git push` del frontend.

## Pendiente (siguientes fases)

- **Arte real, lo que falta**: sobre y carta; letra y QR;
  departamento bajo la ciudad.
- Hoja de impresión **por tanda** (varias mascotas en una hoja), sobres y carta de entrega.
- Tablero propio con fecha prometida, alertas e indicadores.
- Copia de la confirmación por WhatsApp (necesita plantilla aprobada por Meta).
- El agente responde consultas de cédulas con el enlace y hace seguimiento.
- Decisiones abiertas de David: quién paga en el pedido de la veterinaria y cuándo; valor del envío.
