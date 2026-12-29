import { SQL_PIN } from './impresos/tipo-pin.js'

// Un único corte de Bogotá, con la situación actual aparte. Una aprobación
// posterior a las seis no cambia lo que el taller dejó para revisar.
const CONSULTA = `
  WITH corte AS (
    SELECT (date_trunc('day', (coalesce($1::timestamptz, now()) AT TIME ZONE 'America/Bogota')
              - interval '6 hours') + interval '6 hours') AT TIME ZONE 'America/Bogota' AS hasta
  ), turno AS (
    SELECT hasta - interval '8 hours' AS desde, hasta FROM corte
  ), actividad AS (
    SELECT 'memopet' AS clave, item, numero, actualizado AS fin, estado, aprobado_en, duracion_ms,
           informe, motivo, NULL::timestamptz AS creado
      FROM public.studio_memopets WHERE actualizado >= (SELECT desde FROM turno)
    UNION ALL
    SELECT 'altar', item, numero, generado_en, estado, aprobado_en, duracion_ms, informe, motivo, NULL
      FROM public.studio_altares WHERE actualizado >= (SELECT desde FROM turno)
    UNION ALL
    SELECT CASE WHEN ${SQL_PIN} THEN 'pin'
                WHEN concat_ws(' ',r.nombre,r.nombre_cliente) ~* '\\mpostal(es)?\\M' THEN 'postales'
                ELSE 'afiche' END,
           i.item, i.numero, i.actualizado, i.estado, i.aprobado_en, i.duracion_ms, i.informe, i.motivo, NULL
      FROM public.studio_impresos i
      JOIN public.servicio_recordatorios sr ON sr.id=i.item
      JOIN public.recordatorios r ON r.id=sr.recordatorio_id
     WHERE i.actualizado >= (SELECT desde FROM turno)
    UNION ALL
    -- Elegir un diseño cambia updated_at. Las métricas permiten reconstruir
    -- cuándo terminó la generación aunque se haya elegido durante el día.
    SELECT 'photobook', servicio_recordatorio_id, 0,
      CASE WHEN elegida IS NOT NULL AND resultado #>> '{metricas,inicio_utc}' IS NOT NULL
                 AND resultado #>> '{metricas,duracion_ms}' ~ '^[0-9]+$'
           THEN (resultado #>> '{metricas,inicio_utc}')::timestamptz
              + (resultado #>> '{metricas,duracion_ms}')::bigint * interval '1 millisecond'
           ELSE updated_at END,
      CASE WHEN estado<>'LISTO' THEN estado WHEN elegida IS NULL THEN 'REVISION' ELSE 'APROBADO' END,
      elegida_at,
      CASE WHEN resultado #>> '{metricas,duracion_ms}' ~ '^[0-9]+$'
           THEN (resultado #>> '{metricas,duracion_ms}')::bigint END,
      resultado->'avisos', error, created_at
      FROM public.studio_trabajos WHERE pieza='photobook' AND updated_at >= (SELECT desde FROM turno)
  ), versiones AS (
    SELECT *, row_number() OVER w AS orden, first_value(estado) OVER w AS actual
      FROM actividad
    WINDOW w AS (PARTITION BY clave,item ORDER BY numero DESC,creado DESC,fin DESC)
  ), ultimos AS (
    SELECT DISTINCT ON (clave,item) v.*,
           bool_or(estado IN ('ERROR','BLOQUEADO')) OVER (PARTITION BY clave,item) AS tuvo_fallo
      FROM versiones v CROSS JOIN turno
     WHERE fin>=desde AND fin<hasta AND estado IN ('APROBADO','REVISION','ERROR','BLOQUEADO')
     ORDER BY clave,item,fin DESC,orden
  )
  SELECT desde,hasta,u.clave,u.item AS id,u.duracion_ms,u.informe,u.motivo,u.tuvo_fallo,
         CASE WHEN u.estado='APROBADO' AND u.aprobado_en>=hasta THEN 'REVISION' ELSE u.estado END AS estado,
         CASE WHEN s.estado IN ('CANCELADO','ENTREGADO') OR sr.origen='REMOVIDO'
                    OR sr.estado NOT IN ('PENDIENTE','EN_PROCESO') THEN 'FUERA_DE_COLA'
              WHEN u.actual='APROBADO' THEN 'RESUELTO'
              WHEN u.orden>1 THEN 'NUEVA_VERSION'
              ELSE 'PENDIENTE' END AS situacion,
         coalesce(sr.cantidad,1)::int AS cantidad,m.nombre
    FROM turno LEFT JOIN ultimos u ON true
    LEFT JOIN public.servicio_recordatorios sr ON sr.id=u.item
    LEFT JOIN public.servicios s ON s.id=sr.servicio_id
    LEFT JOIN public.mascotas m ON m.id_mascota=s.mascota_id
   ORDER BY u.fin,u.item`

// Evitar que errores técnicos, URLs o instrucciones internas lleguen al resumen.
function motivo(fila) {
  const texto = fila.motivo || ''
  if (fila.clave === 'photobook') {
    const foto = texto.match(/foto (\d{1,2})\b/i)
    if (foto) return 'Revisa la foto '+foto[1]+' antes de volver a programar el photobook.'
    if (/29 fotos|imágenes|fotos/i.test(texto)) return 'Comprueba que las 29 fotos estén disponibles.'
    if (/cambi|pedido|retir/i.test(texto)) return 'Comprueba si el pedido o su selección de fotos cambió.'
    return 'Revisa el pedido en la cola antes de volver a programar el photobook.'
  }
  if (fila.estado==='BLOQUEADO' && texto && !/https?:|[\r\n]|\d{7}/i.test(texto)) return texto.slice(0,180)
  return 'Comprueba la foto y los datos del pedido antes de volver a generar el PDF.'
}

function avisosDe(fila) {
  if (fila.estado==='ERROR' || fila.estado==='BLOQUEADO') return [motivo(fila)]
  if (!Array.isArray(fila.informe)) return []
  if (fila.clave==='photobook') return fila.informe.filter(a=>typeof a==='string' && a.trim())
  return fila.informe.filter(a=>a?.revisar).map(a=>{
    if (a.activo===false) return 'Hay un agente apagado. Revisa su control en la prueba.'
    if (a.indicacion) return 'Comprueba la indicación del agente en la prueba.'
    if (a.clave==='redactor') return 'Confirma los datos de la ficha antes de imprimir.'
    return a.texto || 'Revisa los controles de la prueba.'
  })
}

export async function informeNoche(db, ahora = null) {
  const {rows} = await db.query(CONSULTA,[ahora])
  const {desde,hasta} = rows[0]
  const piezas = ['altar','memopet','photobook','postales','afiche','pin'].map(clave=>({
    clave, generados:0, revision:0, aprobados:0, errores:0, bloqueados:0,
    copias:0, medidos:0, tiempoMs:0, promedioMs:null, conAvisos:0, recuperados:0,
  }))
  const pendientes = []
  for (const fila of rows) {
    const {clave,id,estado,situacion} = fila
    if (!clave) continue
    const p = piezas.find(tipo=>tipo.clave===clave)
    const avisos = [...new Set(avisosDe(fila))]
    if (estado==='ERROR') p.errores++
    else if (estado==='BLOQUEADO') p.bloqueados++
    else {
      p.generados++
      if (estado==='REVISION') p.revision++
      else p.aprobados++
      // El producto postal contiene dos impresos incluso si se vendió como una unidad.
      p.copias += clave==='postales' ? 2*Math.ceil(fila.cantidad/2) : fila.cantidad
      if (avisos.length) p.conAvisos++
      if (fila.tuvo_fallo) p.recuperados++
      const ms = Number(fila.duracion_ms)
      if (Number.isSafeInteger(ms) && ms>0) {
        p.medidos++
        p.tiempoMs += ms
      }
    }
    if (estado!=='APROBADO') pendientes.push({
      clave,id,estado,situacion,nombre:fila.nombre?.trim() || 'Sin nombre',avisos,
    })
  }
  for (const p of piezas) if (p.medidos) p.promedioMs = Math.round(p.tiempoMs/p.medidos)
  return {desde,hasta,piezas,pendientes}
}
