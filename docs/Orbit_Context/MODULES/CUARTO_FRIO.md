# Módulo Cuarto Frío

## Propósito
Controlar el estado y ocupación del cuarto frío (refrigeración) entre la recolección de la mascota y su ingreso a producción.

## Posición en el flujo
`EN_RECOGIDA → **EN_CUARTO_FRIO** → EN_PROCESO`

## Funciones implementadas (`CuartoFrio.jsx`)
- Ver mascotas actualmente en cuarto frío con servicio, plan, técnico y fecha de ingreso.
- Asignar nevera a cada mascota.
- Registrar fecha/hora de ingreso y salida.
- Reportar estado diario de cada nevera (N1–N6 siempre visibles).
- Checklist diario: ozonizadores, olores, observaciones generales.
- Estado de funcionamiento + capacidad por nevera.
- Badge de alerta en TecnicoApp cuando no hay reporte del día.

## Capacidad disponible: se mide con el REPORTE DEL TÉCNICO
Regla de David (15-dic-2026). El panel «Capacidad total del cuarto frío» (`src/lib/capacidadFrio.js`)
saca el % ocupado y disponible del **% de llenado que el técnico marca por nevera** en su reporte
diario, prorrateado por `neveras.capacidad_kg` (una nevera de 200 kg pesa el doble que una de 100 kg).
- Se usa el reporte **más reciente que traiga %** (si el último es solo checklist, se toma el anterior).
  Si no es de hoy, el panel avisa «reporte de hace N días».
- Neveras que el técnico no marcó: **no entran en la cuenta** y se listan como «sin marcar».
- Neveras inactivas o reportadas SIN_FUNCIONAR / MANTENIMIENTO no aportan capacidad.
- El conteo de mascotas de Orbit (`cuarto_frio` sin salida) queda **solo como referencia**: no es real,
  porque una mascota que ya pasó a `EN_PROCESO` puede seguir físicamente en la nevera.
- El técnico marca 20/40/60/80/100 %; no hay opción «0 % / vacía» (una nevera vacía hoy queda «sin marcar»).

## Acceso por rol
- **ADMIN**: CRUD completo.
- **COORDINADOR**: CRUD completo.
- **TÉCNICO/OPERARIO**: Solo puede ver estado de neveras y cargar reporte diario (desde TecnicoApp, tab "C. Frío").

## Entidades involucradas
- `cuarto_frio` — registros de estancia por servicio.
- `neveras` — capacidad en `capacidad_kg` (NO `capacidad`). Sort numérico con `numeric:true`.

## Nota de JOIN
No hacer JOIN directo `servicios → cuarto_frio`. Usar dos queries separadas y mergear client-side.

## Riesgos
- Si no se registra la salida del cuarto frío, el servicio queda en estado `EN_CUARTO_FRIO` indefinidamente.
- El reporte diario de neveras es crítico para control sanitario; debe recordarse si no se carga en el día.
