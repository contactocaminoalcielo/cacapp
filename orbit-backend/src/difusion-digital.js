// Fragmento compartido por Calidad y el panel. Los argumentos son alias SQL
// estáticos del código. No aceptar parámetros de una petición aquí.
export function permisoDigital({servicio,cliente,tipo,alta,desde}){
  return `LEFT JOIN LATERAL (
    SELECT a.id, CASE WHEN ${tipo}='MEMORIAL' THEN NULL
      WHEN (${tipo}||'_YOUTUBE_PUBLICO')=ANY(a.finalidades) THEN 'public' ELSE 'unlisted' END visibilidad,
      -- Desde la 1.5 la familia acepta que en sus videos aparezcan personas. Las anteriores prometían lo contrario.
      a.politica_version='1.5' personas
    FROM public.autorizaciones_datos a
    WHERE a.servicio_id=${servicio} AND a.cliente_id=${cliente}
      AND a.origen='PORTAL_FOTOS' AND a.accion='AUTORIZA' AND a.medio='PORTAL_WEB'
      AND a.politica_version IN ('1.3','1.4','1.5') AND a.created_at>=${desde} AND a.created_at<=now()
      AND (CASE WHEN ${tipo}='MEMORIAL' THEN 'MEMORIAL_INSTAGRAM'=ANY(a.finalidades)
        WHEN (${tipo}||'_YOUTUBE_PUBLICO')=ANY(a.finalidades) THEN
          a.politica_version IN ('1.4','1.5') AND NOT ((${tipo}||'_YOUTUBE')=ANY(a.finalidades))
          AND a.created_at>=${alta} AND ${alta}>=(
            SELECT (valor #>> '{}')::timestamptz FROM public.config_operativa
            WHERE modulo='DIGITALES' AND clave='youtube_publico_desde' AND jsonb_typeof(valor)='string')
        ELSE (${tipo}||'_YOUTUBE')=ANY(a.finalidades) END)
      AND NOT EXISTS (SELECT 1 FROM public.autorizaciones_datos b
        WHERE b.id<>a.id AND b.created_at>=a.created_at AND
          ((b.servicio_id=${servicio} AND (b.accion='REVOCA' OR b.origen='PORTAL_FOTOS')) OR
           (b.servicio_id IS NULL AND b.cliente_id=${cliente} AND b.accion='REVOCA')))
    ORDER BY a.created_at DESC LIMIT 1
  ) permiso_actual ON true`
}
