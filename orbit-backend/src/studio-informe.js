// Una sola lectura consistente por turno cerrado. Los cambios de aprobación
// durante el día no deben reescribir el balance que vio el primer coordinador.
export async function informeNoche(db, ahora = null) {
  const { rows } = await db.query(`
    WITH corte AS (
      SELECT (date_trunc('day', (coalesce($1::timestamptz, now()) AT TIME ZONE 'America/Bogota')
                 - interval '6 hours') + interval '6 hours') AT TIME ZONE 'America/Bogota' AS hasta
    ), turno AS (
      SELECT hasta - interval '8 hours' AS desde, hasta FROM corte
    ), piezas(clave) AS (
      VALUES ('memopet'), ('altar'), ('photobook')
    ), actividad AS (
      SELECT 'memopet' AS clave, item, actualizado AS fin, estado, aprobado_en, numero
        FROM public.studio_memopets WHERE estado IN ('APROBADO','REVISION','ERROR','BLOQUEADO')
      UNION ALL
      SELECT 'altar', item, generado_en, estado, aprobado_en, numero
        FROM public.studio_altares WHERE estado IN ('APROBADO','REVISION','ERROR','BLOQUEADO')
      UNION ALL
      -- Elegir un diseño cambia updated_at. Las métricas de imprenta conservan
      -- el instante de generación independientemente de cuándo se elija.
      SELECT 'photobook', servicio_recordatorio_id,
        CASE WHEN elegida IS NOT NULL AND resultado #>> '{metricas,inicio_utc}' IS NOT NULL
                 AND resultado #>> '{metricas,duracion_ms}' ~ '^[0-9]+$'
             THEN (resultado #>> '{metricas,inicio_utc}')::timestamptz
                + (resultado #>> '{metricas,duracion_ms}')::bigint * interval '1 millisecond'
             ELSE updated_at END,
        CASE WHEN estado='ERROR' THEN 'ERROR' WHEN elegida IS NULL THEN 'REVISION' ELSE 'APROBADO' END,
        elegida_at, 0
      FROM public.studio_trabajos WHERE pieza='photobook' AND estado IN ('LISTO','ERROR')
    ), ultimos AS (
      SELECT DISTINCT ON (clave,item) clave,
        CASE WHEN estado='APROBADO' AND aprobado_en>=hasta THEN 'REVISION' ELSE estado END AS estado
      FROM actividad CROSS JOIN turno
      WHERE fin>=desde AND fin<hasta
      ORDER BY clave,item,fin DESC,numero DESC
    )
    SELECT desde, hasta, clave,
           count(*) FILTER (WHERE estado IN ('APROBADO','REVISION'))::int AS generados,
           count(*) FILTER (WHERE estado='REVISION')::int AS revision,
           count(*) FILTER (WHERE estado='APROBADO')::int AS aprobados,
           count(*) FILTER (WHERE estado='ERROR')::int AS errores,
           count(*) FILTER (WHERE estado='BLOQUEADO')::int AS bloqueados
    FROM turno CROSS JOIN piezas LEFT JOIN ultimos USING (clave)
    GROUP BY desde,hasta,clave ORDER BY clave`, [ahora])
  const {desde,hasta} = rows[0]
  return {desde,hasta,piezas:rows.map(({desde,hasta,...pieza})=>pieza)}
}
