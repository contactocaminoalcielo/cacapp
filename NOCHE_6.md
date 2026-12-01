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

- Job `POST /jobs/aviso-capsula` cada 10 min, 7:00–20:00, todos los días (minuto 6, para no salir
  pegado al aviso de tiempos del minuto 2). Lo guardado de noche sale a las 7:00.
- **Una sola vez por servicio**: tabla `avisos_capsula` con `servicio_id` UNIQUE, la fila se
  reclama (ENVIANDO) **antes** de ir a Meta. Un ERROR se reintenta hasta 3 veces; un ENVIANDO
  huérfano NO se reintenta solo (se relanza a mano).
- Tarjeta nueva en **/automatizaciones** «Cápsula de los Recuerdos entregada»: interruptor,
  contadores, «Ver contactos» con acuse de Meta y «Relanzar» (no relanza lo que ya llegó).
- `POST /jobs/aviso-capsula?dry=1` → lista los servicios que recibirían el aviso **con el texto
  exacto** y si quedarían excluidos, sin escribir ni enviar (corre aunque esté apagado).

## La señal real de «entregó la cápsula» (decisión clave)
El checklist de la recogida en TecnicoApp **no se guarda** (memory `alerta_pendientes_del_tecnico`).
Lo único que persiste es la casilla del **recibo** `recibos_tecnico.datos_form.entrega_rec_basicos`,
y el trigger de la **migr. 147** (`trg_recibo_entrega_basicos`) pasa con ella la «Cápsula de
recuerdos» del plan a ENTREGADO. El aviso exige **las dos**:
1. un recibo `estado='GUARDADO'` con `datos_form->>'entrega_rec_basicos' = 'true'`, guardado en
   las últimas 24 h (`horas_max_atraso`) y desde `arranque_desde`;
2. un ítem de `servicio_recordatorios` con origen **PLAN/VIP**, `estado='ENTREGADO'`, cuyo
   recordatorio se llama «…cápsula…» (sin tildes). Un adicional comprado aparte no cuenta.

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
  - `{{2}}` = la frase según dónde fue la recogida (`recogidas.tipo_lugar`), siempre en una línea:
    - **Veterinaria** (`CLINICA_ALIADA`): `Como la recolección se realizó en Veterinaria Patitas, si aún no has recibido su cápsula te invitamos a comunicarte o acercarte a ese establecimiento para solicitarla.`
    - **Domicilio**: `Si tienes alguna inquietud sobre su cápsula, puedes escribirnos por este medio.`
    - **Otro / sin dato**: `Si la recogida de tu mascotica se realizó en una veterinaria y aún no has recibido su cápsula, te invitamos a comunicarte o acercarte a ese establecimiento para solicitarla.`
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
1. Plantilla aprobada + `… estado` (siembra `plantilla`).
2. Foto lista (opción 1 o 2).
3. Revisar el ensayo: `curl -s -X POST -H "x-job-token: …" "http://127.0.0.1:8787/jobs/aviso-capsula?dry=1"`
   → `plantilla`, `imagen_lista: true`, y el texto de cada familia en `muestra`.
4. Encender en **/automatizaciones** → «Cápsula de los Recuerdos entregada». Al encender,
   `arranque_desde` = hoy: no sale nada de recibos anteriores.

## Archivos
- `migrations/245_aviso_capsula_recuerdos.sql` — tabla `avisos_capsula` (RLS: authenticated
  solo lee; GRANT SELECT/INSERT/UPDATE a `orbit_backend`) + 6 claves `AVISO_CAPSULA` en
  `config_operativa` (`activo=false`, `plantilla=null`, `arranque_desde=null`, `imagen_url=null`,
  `horas_max_atraso=24`, `max_envios_por_corrida=20`). No toca datos existentes. Verificación y
  reversa al final del archivo (incluye un SELECT de volumen de los últimos 14 días).
- `orbit-backend/src/aviso-capsula-reglas.js` (nuevo, puro) — cuerpo, variables, frase del lugar,
  a quién sí/no, config acotada.
- `orbit-backend/src/aviso-capsula.js` (nuevo) — candidatos, envío con candado, job y dry-run.
- `orbit-backend/src/whatsapp.js` — `enviarPlantillaGenerica` acepta `cabecera` opcional (por GHL
  lanza). Con `null` (todos los llamadores de hoy) se comporta igual que antes.
- `orbit-backend/src/automatizaciones.js` — flujo `aviso_capsula` en `FLUJOS` (con `arranqueAlEncender`).
- `orbit-backend/src/automatizaciones-envios.js` — `FUENTES`, `RELANZAR` y motivos nuevos.
- `orbit-backend/src/index.js` — ruta `POST /jobs/aviso-capsula`.
- `orbit-backend/deploy/crontab.txt` — línea `6-56/10 7-20 * * *`.
- `orbit-backend/scripts/crear-plantilla-aviso-capsula.mjs` (nuevo) — `crear <foto>` / `estado`.
- `tests/aviso-capsula.test.mjs` (nuevo, 15 pruebas).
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
   `src/automatizaciones-envios.js`, `src/index.js`, `scripts/crear-plantilla-aviso-capsula.mjs`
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
- **Recibo editado después**: la ventana cuenta desde el `created_at` del recibo. Si se guardó sin la
  casilla y se marcó días después, no sale (preferimos perder un aviso a decir «el mismo día» tarde).
- **Categoría**: si Meta la reclasifica a MARKETING, cuesta más; el script lo avisa.
- **Clínica**: se nombra la del servicio (`aliado_origen_id`); si la recogida fue en clínica sin
  aliado asociado dice «en una veterinaria».
- **Prueba en prod con una familia real es inevitable** (no hay sandbox de la línea): por eso el dry-run.

## Cómo probarlo mañana
1. `node --test tests/aviso-capsula.test.mjs` → 15/15.
2. Tras migración + backend: `/automatizaciones` muestra la tarjeta APAGADA con 0 envíos.
3. `POST /jobs/aviso-capsula?dry=1` → revisar `muestra` contra recibos reales del día (en la
   veterinaria debe nombrar la clínica; en domicilio, «escribirnos»).
4. Con la plantilla aprobada y la foto: encender, esperar una recogida con cápsula, y mirar «Ver
   contactos» (debe pasar a «Le llegó») y la conversación en la bandeja de familias.

## Verificación hecha esta noche
- `node --test tests/aviso-capsula.test.mjs` → 15/15 ✔. `node --test tests/*.test.mjs` → 138/141;
  las 3 que fallan son `pool-ia.test.mjs` (necesitan `--experimental-vm-modules`; con la bandera
  pasan 3/3), fallan igual en `origin/main`.
- `node --check` de los 7 archivos de backend tocados ✔; los módulos importan y `INTERRUPTORES`
  incluye `aviso_capsula`.
- `vite build` ✔.
