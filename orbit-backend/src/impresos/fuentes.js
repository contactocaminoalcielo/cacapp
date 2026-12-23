import { fotoPropia } from '../studio-retrato.js'

const prioridad = { postales:0, afiche:1, otro:2 }
const MAX_ALTERNATIVAS = 12

export async function buscarAlternativas(db,r) {
  const porItem = await buscarAlternativasLote(db,[r])
  return porItem.get(r?.id) || []
}

// La ficha de destino se comprueba otra vez al necesitar el reemplazo.
// Nunca se busca por nombre, teléfono o cliente. Tampoco se leen PDF,
// pruebas ni el historial de fotos que la familia ya haya retirado.
export async function buscarAlternativasLote(db,pedidos) {
  const porItem = new Map(pedidos.filter(r=>r?.id).map(r=>[r.id,[]]))
  const validos = pedidos.filter(r=>r?.id && r.servicio && r.mascota && r.fotos?.length)
  if (!validos.length) return porItem
  const {rows} = await db.query(`
    SELECT destino.id AS destino, o.id, s.id AS servicio, s.mascota_id AS mascota,
      CASE WHEN concat_ws(' ',c.nombre,c.nombre_cliente) ~* '\\mpostal(es)?\\M' THEN 'postales'
           WHEN concat_ws(' ',c.nombre,c.nombre_cliente) ~* '\\mafiches?\\M' THEN 'afiche'
           ELSE 'otro' END AS pieza,
      o.imagen_cliente_url AS primera, o.imagenes_cliente_urls AS urls,
      (SELECT a.oferta_id FROM public.oferta_respuestas a
        WHERE a.servicio_id=s.id AND a.servicio_recordatorio_id=o.id ORDER BY a.oferta_id LIMIT 1) AS oferta
    FROM unnest($1::uuid[],$2::uuid[],$3::uuid[]) AS p(item,servicio,mascota)
    JOIN public.servicio_recordatorios destino ON destino.id=p.item AND destino.servicio_id=p.servicio
    JOIN public.servicios s ON s.id=destino.servicio_id AND s.mascota_id=p.mascota
    JOIN public.servicio_recordatorios o ON o.servicio_id=s.id AND o.id<>destino.id
    JOIN public.recordatorios c ON c.id=o.recordatorio_id
    WHERE destino.estado IN ('PENDIENTE','EN_PROCESO') AND destino.origen IS DISTINCT FROM 'REMOVIDO'
      AND s.estado NOT IN ('CANCELADO','ENTREGADO')
      AND o.estado IN ('PENDIENTE','EN_PROCESO','LISTO','ENTREGADO') AND o.origen IS DISTINCT FROM 'REMOVIDO'
      AND c.requiere_imagen IS TRUE AND c.solo_nombre IS NOT TRUE AND c.max_fotos>0
      AND (cardinality(o.imagenes_cliente_urls)>0 OR o.imagen_cliente_url IS NOT NULL)
    ORDER BY o.id`,[validos.map(r=>r.id),validos.map(r=>r.servicio),validos.map(r=>r.mascota)])

  const grupos = new Map(validos.map(r=>[r.id,{r,vistas:new Set(r.fotos)}]))
  for (const o of rows.sort((a,b)=>prioridad[a.pieza]-prioridad[b.pieza])) {
    const grupo = grupos.get(o.destino)
    const alternativas = porItem.get(o.destino)
    if (!grupo || alternativas.length===MAX_ALTERNATIVAS) continue
    const {r,vistas} = grupo
    if (o.servicio!==r.servicio || o.mascota!==r.mascota || o.id===r.id) continue
    const urls = o.urls?.length ? o.urls : [o.primera]
    if (o.primera && o.primera!==urls[0]) continue
    for (const [indice,url] of urls.entries()) {
      // Una copia de otra línea solo es candidata a través de su origen
      // vigente, con la carpeta propia del ítem o de su oferta aceptada.
      if (vistas.has(url) || !fotoPropia({...o,fotos:[url]})) continue
      vistas.add(url)
      alternativas.push({url,item:o.id,pieza:o.pieza,indice})
      if (alternativas.length===MAX_ALTERNATIVAS) break
    }
  }
  return porItem
}
