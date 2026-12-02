# NOCHE 6 — WhatsApp al propietario: entrega de la Cápsula de los Recuerdos (APAGADO)

Rama `noche-dic01-6-aviso-capsula` (sale de `origin/main` `b8087ee`) · migración **245** ·
REPORTE ORBIT 1-dic-2026, urgencia alta. **Nada en producción, nada enviado, Meta no se llamó.**

## Qué hace
Cuando el técnico guarda el recibo de la recogida con la casilla **«Entrega de recordatorios
básicos»** y el plan trae la **Cápsula de recuerdos**, Orbit le manda al propietario, por la
**línea de familias** (+57 315 989 1247), una plantilla con **foto de la cápsula** que dice qué
contiene (Soporte Lazos de Amor, mechón, huella impresa, amuleto Huella Corazón) y que se dejó el
mismo día en el lugar de la recolección. Si la recogida fue **en una veterinaria**, le dice que si
aún no la tiene la pida en **esa** veterinaria (por nombre).

- Job `POST /jobs/aviso-capsula` cada 10 min, **8:00–20:00**, todos los días (minuto 6, para no
  salir pegado al aviso de tiempos del minuto 2). Son familias en duelo: nada antes de las 8. Lo
  guardado de noche sale a las 8:00. El job también revisa la hora (una llamada a mano a las 6 no envía).
- **Una sola vez por servicio**: tabla `avisos_capsula` con `servicio_id` UNIQUE, la fila se
  reclama (ENVIANDO) **antes** de ir a Meta. Un ERROR se reintenta hasta 3 veces; un ENVIANDO
  huérfano NO se reintenta solo (se relanza a mano). Si Meta aceptó y falla el UPDATE a ENVIADO,
  la fila **se queda en ENVIANDO** (su propio `try`): nunca pasa a ERROR, que se reintentaría.
- Tarjeta nueva en **/automatizaciones** «Cápsula de los Recuerdos entregada»: interruptor,
  contadores, «Ver contactos» con acuse de Meta y «Relanzar» (no relanza lo que ya llegó, **ni con el
  flujo apagado, ni si la recogida ya está fuera de la ventana**: responde el motivo).
- `POST /jobs/aviso-capsula?dry=1` → lista los servicios que recibirían el aviso **con el texto
  exacto** y si quedarían excluidos, sin escribir ni enviar (corre aunque esté apagado).

## La señal real de «entregó la cápsula» (decisión clave)
El checklist de la recogida en TecnicoApp **no se guarda** (memory `alerta_pendientes_del_tecnico`).
Lo único que persiste es la casilla del **recibo** `recibos_tecnico.datos_form.entrega_rec_basicos`,
y el trigger de la **migr. 147** (`trg_recibo_entrega_basicos`) pasa con ella la «Cápsula de
recuerdos» del plan a ENTREGADO. El aviso exige **las dos**:
1. un recibo `estado='GUARDADO'` con `datos_form->>'entrega_rec_basicos' = 'true'`;
2. un ítem de `servicio_recordatorios` con origen **PLAN/VIP**, `estado='ENTREGADO'`, cuyo
   recordatorio se llama «…cápsula…» (sin tildes). Un adicional comprado aparte no cuenta.

**La ventana (24 h, `horas_max_atraso`) y `arranque_desde` se anclan a la recogida, no al recibo
con la casilla.** Cada guardado del recibo inserta una fila NUEVA en `recibos_tecnico` (migr. 224) y
ReciboForm copia `entrega_rec_basicos`; si la ventana contara desde ese recibo, una recogida del
20-nov con el recibo regenerado el 5-dic diría «se dejó el mismo día» dos semanas tarde. Por eso
el servicio entra solo si **su PRIMER recibo GUARDADO (tenga o no la casilla)** es de las últimas
24 h y desde `arranque_desde`, **y** `recogidas.fecha_realizada` (si está) no es anterior al día en
que empieza la ventana. Si el primer recibo es más viejo, el servicio NO entra aunque un recibo
posterior traiga la casilla. Regla pura `dentroDeVentana` con pruebas (regenerado tarde; primero
sin casilla y luego con ella; recogida vieja con primer recibo tardío; anterior al encendido).

Así un eco-grupal, desamparado o un plan sin cápsula **nunca** recibe este mensaje, y lo que
la familia lee es lo mismo que Orbit registró. Al enviar se vuelve a mirar todo (si alguien
desmarcó la casilla entre la corrida y el envío → EXCLUIDO).

## A quién NO se le escribe (quedan EXCLUIDO, se ven en «Ver contactos» con el motivo)
- WhatsApp del propietario vacío o con menos de 10 dígitos.
- Número igual (últimos 10 dígitos) al de **alguien del personal activo** (`personal.whatsapp`).
- Número igual al `whatsapp` o `telefono` de **cualquier veterinaria aliada** — el mensaje dice
  «tu querida mascotica» y no puede llegarle a la clínica como si fuera la familia (el 17-sep se
  midió que en 174 de 708 recibos de vet el número del aliado era el de la «familia»).
- Mascota sin nombre, servicio CANCELADO.
- `personalId` NULL desde el job: el agente de familias **no** se calla, así puede contestar si la
  familia responde.

## Plantilla de Meta a crear y aprobar (David)

> **2-dic-2026: David decidió SIN FOTO.** La plantilla es solo texto (sin encabezado); `crear` sin
> ruta la crea así y el envío ya no exige imagen. Lo de la foto de abajo queda como opción futura.
- **Nombre:** `capsula_recuerdos_entregada` · **Idioma:** `es_MX` · **Categoría:** UTILITY
- **WABA:** la de FAMILIAS (`1048633974692786`, agente FAMILIAS, línea `1317926468072324`).
  ⚠️ Una plantilla vive en UNA WABA: si se crea en la de veterinarias, no sale.
- **Encabezado:** IMAGEN (la foto informativa de la cápsula).
- **Formato de variables:** posicional (`{{1}}`, `{{2}}`).
- **Cuerpo exacto** (también en `CUERPO_PLANTILLA` de `orbit-backend/src/aviso-capsula-reglas.js`):

```
🐾🌸 Recibe un cálido y respetuoso saludo de parte de todo el equipo de Camino al Cielo.

Queremos informarte que, durante la recolección de tu querida mascotica {{1}}, nuestro técnico registró la entrega de su Cápsula de los Recuerdos. 🤍

Este homenaje contiene:
🐾 Soporte Lazos de Amor.
🐾 Un mechoncito de su pelito.
🐾 Su huellita impresa.
🐾 Un amuleto Huella Corazón.

🌷 De acuerdo con nuestro protocolo, estos recuerdos se dejan el mismo día y en el lugar donde se realiza la recolección. {{2}}

Agradecemos profundamente tu confianza. 🕊️🤍
```

- **Variables y ejemplos** (Meta pide ejemplos; el script manda el de la veterinaria):
  - `{{1}}` = nombre de la mascota (MAYÚSCULAS → «Luna»). Ejemplo: `Luna`
  - `{{2}}` = la frase según dónde fue la recogida, siempre en una línea. Lugar y clínica con las
    MISMAS reglas de `localidad_servicio` (migr. 177): `COALESCE(NULLIF(r.tipo_lugar,''),
    s.punto_recogida, 'DOMICILIO')` y la clínica `COALESCE(r.aliado_id, s.aliado_origen_id)` — se
    nombra la clínica donde de verdad se recogió, no solo la que refirió:
    - **Veterinaria** (`CLINICA_ALIADA`): `Como la recolección se realizó en Veterinaria Patitas, si aún no has recibido su cápsula te invitamos a comunicarte o acercarte a ese establecimiento para solicitarla.`
    - **Domicilio**: `Si tienes alguna inquietud sobre su cápsula, puedes escribirnos por este medio.`
    - **Otro** (`OTRO`): `Si la recogida de tu mascotica se realizó en una veterinaria y aún no has recibido su cápsula, te invitamos a comunicarte o acercarte a ese establecimiento para solicitarla.`
- Adaptaciones al texto del equipo, por reglas de Meta: el cuerpo no empieza ni termina en
  variable; el «si fue en veterinaria» pasó a `{{2}}` para que **una sola plantilla** sirva para
  veterinaria y domicilio (una aprobación en vez de dos); los elementos van en líneas del cuerpo
  (permitido), nunca dentro de una variable. Mensaje resuelto ≈ 710 caracteres (tope 1024; probado
  con un nombre de clínica larguísimo, se recorta a 70).

### Cómo crearla (elige una)
**A. Con el script (recomendado, deja la foto ya asignada):**
```
scp capsula.jpg root@VPS:/tmp/capsula.jpg
docker cp /tmp/capsula.jpg orbit-backend:/tmp/capsula.jpg
docker exec -w /app orbit-backend node scripts/crear-plantilla-aviso-capsula.mjs crear /tmp/capsula.jpg
# … cuando Meta la apruebe (minutos a horas):
docker exec -w /app orbit-backend node scripts/crear-plantilla-aviso-capsula.mjs estado
```
`crear` sube la foto a Meta como ejemplo, **la guarda** en el catálogo de materiales y la
**asigna** como cabecera de la plantilla (así cada envío la lleva). `estado` siembra
`AVISO_CAPSULA.plantilla` solo si está APPROVED (y avisa si Meta la pasó a MARKETING). No enciende nada.

**B. Desde Orbit → Plantillas** (agente FAMILIAS): crearla con cabecera IMAGEN y el cuerpo de arriba;
en «Datos» asignarle la foto; y al aprobarse correr `… estado` (o sembrar a mano):
```sql
UPDATE config_operativa SET valor = '{"nombre":"capsula_recuerdos_entregada","idioma":"es_MX","categoria":"UTILITY"}'::jsonb
 WHERE modulo = 'AVISO_CAPSULA' AND clave = 'plantilla';
```

### Dónde va la foto
- Opción 1 (la del script): el archivo asignado a la cabecera en **Plantillas → Datos** — no
  necesita URL pública.
- Opción 2: una URL **https pública** en `config_operativa AVISO_CAPSULA.imagen_url` (manda sobre
  la opción 1). P. ej. subirla al bucket público `evidencias` (carpeta `plantillas/`) y:
```sql
UPDATE config_operativa SET valor = to_jsonb('https://db.orbitacac.com/storage/v1/object/public/evidencias/plantillas/capsula-recuerdos.jpg'::text)
 WHERE modulo = 'AVISO_CAPSULA' AND clave = 'imagen_url';
```
Sin ninguna de las dos el job **no toca ninguna fila** y escribe «SIN IMAGEN» en el log.

## Qué queda APAGADO y cómo encenderlo
`AVISO_CAPSULA.activo = false` y `plantilla = null`. Orden para encender:
0. **Confirmar el contenido de la cápsula (solo lectura, ANTES de aprobar el texto).** El mensaje
   dice que la cápsula trae Soporte Lazos de Amor, mechón, huella y amuleto Huella Corazón, pero el
   trigger de la 147 trata esos ítems como SEPARADOS de «Cápsula de recuerdos» (lista
   `'huella y mechon', 'capsula de recuerdos', 'evidencias de conservacion', 'soporte lazos de amor',
   'huella corazon'`). Ver qué planes con cápsula incluyen además cada uno:
   ```sql
   SELECT p.codigo, p.nombre,
          bool_or(x.n LIKE '%capsula%')          AS capsula,
          bool_or(x.n = 'soporte lazos de amor') AS soporte_lazos,
          bool_or(x.n = 'huella y mechon')       AS huella_y_mechon,
          bool_or(x.n = 'huella corazon')        AS huella_corazon,
          string_agg(r.nombre, ' · ' ORDER BY r.nombre) AS todos_los_items
     FROM public.plan_recordatorios pr
     JOIN public.planes p       ON p.id = pr.plan_id
     JOIN public.recordatorios r ON r.id = pr.recordatorio_id
     CROSS JOIN LATERAL (SELECT lower(translate(btrim(r.nombre), 'áéíóúÁÉÍÓÚ', 'aeiouAEIOU')) AS n) x
    GROUP BY p.codigo, p.nombre
   HAVING bool_or(x.n LIKE '%capsula%')
    ORDER BY p.codigo;
   ```
   Si algún plan con cápsula NO trae soporte/huella-mechón/huella corazón como ítems aparte, o los
   trae pero no van dentro de la cápsula, hay que ajustar el texto (`CUERPO_PLANTILLA`) **antes** de
   crear la plantilla en Meta (cambiarla después obliga a otra aprobación).
1. Plantilla aprobada + `… estado` (siembra `plantilla`).
2. Foto lista (opción 1 o 2).
3. Revisar el ensayo: `curl -s -X POST -H "x-job-token: …" "http://127.0.0.1:8787/jobs/aviso-capsula?dry=1"`
   → `plantilla`, `imagen_lista: true`, y el texto de cada familia en `muestra`.
4. Encender en **/automatizaciones** → «Cápsula de los Recuerdos entregada». Al encender,
   `arranque_desde` = hoy: no sale nada de recogidas (ni primeros recibos) anteriores.

## Archivos
- `migrations/245_aviso_capsula_recuerdos.sql` — tabla `avisos_capsula` (RLS: authenticated
  solo lee; `REVOKE ALL … FROM anon` explícito; GRANT SELECT/INSERT/UPDATE a `orbit_backend`) + 6 claves `AVISO_CAPSULA` en
  `config_operativa` (`activo=false`, `plantilla=null`, `arranque_desde=null`, `imagen_url=null`,
  `horas_max_atraso=24`, `max_envios_por_corrida=20`). No toca datos existentes. Verificación y
  reversa al final del archivo (incluye un SELECT de volumen de los últimos 14 días).
- `orbit-backend/src/aviso-capsula-reglas.js` (nuevo, puro) — cuerpo, variables, frase del lugar,
  a quién sí/no, config acotada, ventana anclada a la recogida (`dentroDeVentana`) y horario (`enHorario`).
- `orbit-backend/src/aviso-capsula.js` (nuevo) — candidatos, envío con candado, job y dry-run;
  plantilla/línea/foto se revisan UNA vez por corrida; `revisarRelanzamiento` para el relanzar.
- `orbit-backend/src/errores-wa.js` — una entrada para que «fuera de la ventana» se lea claro al relanzar.
- `orbit-backend/src/whatsapp.js` — `enviarPlantillaGenerica` acepta `cabecera` opcional (por GHL
  lanza). Con `null` (todos los llamadores de hoy) se comporta igual que antes.
- `orbit-backend/src/automatizaciones.js` — flujo `aviso_capsula` en `FLUJOS` (con `arranqueAlEncender`).
- `orbit-backend/src/automatizaciones-envios.js` — `FUENTES`, `RELANZAR` y motivos nuevos.
- `orbit-backend/src/index.js` — ruta `POST /jobs/aviso-capsula`.
- `orbit-backend/deploy/crontab.txt` — línea `6-56/10 8-20 * * *`.
- `orbit-backend/scripts/crear-plantilla-aviso-capsula.mjs` (nuevo) — `crear <foto>` / `estado`.
- `tests/aviso-capsula.test.mjs` (nuevo, 22 pruebas).
- Docs: `docs/Orbit_Context/MODULES/AUTOMATIZACIONES.md`, `docs/Orbit_Context/TECHNICAL/DATA_MODEL.md`.
- Frontend: **sin cambios** — la tarjeta de /automatizaciones es por datos (sale sola del backend).

## PASOS DE DESPLIEGUE (en orden)
1. **Migración** (David, con `!`, el comando de `ops_aplicar_migraciones_vps`):
   ```
   ! cat migrations/245_aviso_capsula_recuerdos.sql | ssh -i ~/.ssh/orbit_deploy -o BatchMode=yes root@13.140.139.61 "docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -"
   ```
   y correr la verificación del final del archivo.
2. **Backend por scp + build** — SOLO estos archivos (la rama noche puede no tener lo último del VPS;
   comparar md5 antes):
   `src/aviso-capsula.js`, `src/aviso-capsula-reglas.js`, `src/whatsapp.js`, `src/automatizaciones.js`,
   `src/automatizaciones-envios.js`, `src/index.js`, `src/errores-wa.js`, `scripts/crear-plantilla-aviso-capsula.mjs`
   → `/opt/orbit-backend/…`, luego `docker compose build orbit-backend && docker compose up -d orbit-backend`.
   ⚠️ Antes del `up -d` mirar que Digitales no tenga renders `GENERANDO` (la cola vive en memoria).
   ⚠️ `whatsapp.js`, `index.js` y `automatizaciones*.js` los tocan también otras ramas: si otra
   noche se despliega antes, **mezclar**, no pisar.
3. **Cron**: copiar la línea nueva de `deploy/crontab.txt` a `/etc/cron.d/orbit-backend`.
4. **Frontend**: nada que empujar por esta rama.
5. Plantilla + foto + dry-run + encender (sección de arriba).

## Riesgos y cosas a saber
- **Depende del trigger de la 147**: si no estuviera en prod, la cápsula nunca pasa a ENTREGADO y
  el aviso nunca sale (falla del lado seguro). La verificación de la 245 lo comprueba.
- **La casilla dice «recordatorios básicos», no «cápsula»**: se asume que en un plan con cápsula
  marcarla = entregó la cápsula (es lo que ya hace el trigger 147). Si el técnico la marca sin
  haberla dejado, la familia recibe el aviso igual. Es la misma fuente que el Kanban.
- **Recibo regenerado o casilla marcada después**: la ventana cuenta desde el PRIMER recibo GUARDADO
  del servicio y la fecha real de la recogida, no desde el recibo con la casilla. Un recibo regenerado
  días después, o uno nuevo que trae la casilla que el primero no traía, NO dispara el aviso si el
  primero ya está fuera de las 24 h (preferimos perder un aviso a decir «el mismo día» tarde).
- **Categoría**: si Meta la reclasifica a MARKETING, cuesta más; el script lo avisa.
- **Clínica**: se nombra la de la recogida (`COALESCE(recogidas.aliado_id, servicios.aliado_origen_id)`,
  mismas reglas que `localidad_servicio`); si no hay ninguna dice «en una veterinaria».
- **Contenido de la cápsula**: ver el paso 0 de «cómo encenderlo» — el texto nombra ítems que el
  catálogo trata aparte; confirmarlo antes de crear la plantilla.
- **Prueba en prod con una familia real es inevitable** (no hay sandbox de la línea): por eso el dry-run.

## Cómo probarlo mañana
1. `node --test tests/aviso-capsula.test.mjs` → 22/22.
2. Tras migración + backend: `/automatizaciones` muestra la tarjeta APAGADA con 0 envíos.
3. `POST /jobs/aviso-capsula?dry=1` → revisar `muestra` contra recibos reales del día (en la
   veterinaria debe nombrar la clínica; en domicilio, «escribirnos»).
4. Con la plantilla aprobada y la foto: encender, esperar una recogida con cápsula, y mirar «Ver
   contactos» (debe pasar a «Le llegó») y la conversación en la bandeja de familias.

## Verificación hecha esta noche
- `node --test tests/aviso-capsula.test.mjs` → 22/22 ✔. `node --test tests/*.test.mjs` → 145/148;
  las 3 que fallan son `pool-ia.test.mjs` (necesitan `--experimental-vm-modules`; con la bandera
  pasan 3/3), fallan igual en `origin/main`.
- `node --check` de los 8 archivos de backend tocados ✔; los módulos importan y `INTERRUPTORES`
  incluye `aviso_capsula`.
- Las consultas SQL nuevas (ventana anclada, lugar/clínica de la 177) NO se ejecutaron contra
  ninguna base (prohibido esta noche): correr primero el `?dry=1` tras desplegar.
- `vite build` ✔.
