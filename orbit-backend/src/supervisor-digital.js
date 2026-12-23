// Salud del canal, independiente del permiso de cada familia y de cada carga.
// Compartir solo códigos de estado. Nunca tokens, respuestas crudas ni identificadores.
const minuto=60000
export function vencimiento(at,ok){
  const fecha=new Date(at)
  // 21:00 y 21:45 en Bogotá, antes de la apertura de la cola.
  const avisos=[2,2.75].map(h=>{
    const dia=Date.UTC(fecha.getUTCFullYear(),fecha.getUTCMonth(),fecha.getUTCDate())
    const hora=dia+h*3600000
    return hora>at?hora:hora+86400000
  })
  return Math.min(at+(ok?240:15)*minuto,...avisos)
}

export async function registrarCanal(db,canal,codigo,at=Date.now()){
  if(!['YOUTUBE','INSTAGRAM'].includes(canal)||!['OK','AUTORIZAR','CUENTA','VERIFICAR','INACTIVO'].includes(codigo))throw Error('Estado no válido')
  const valor={codigo,at,hasta:vencimiento(at,codigo==='OK')}
  await db.query(`INSERT INTO public.config_operativa AS c(modulo,clave,valor,descripcion)
    VALUES ('SUPERVISOR_DIGITALES',$1,$2::jsonb,'Última comprobación de lectura del canal')
    ON CONFLICT(modulo,clave) DO UPDATE SET valor=excluded.valor
    WHERE coalesce((c.valor->>'at')::bigint,0)<=(excluded.valor->>'at')::bigint`,[canal,valor])
  return valor
}

export function supervisor(db,canal,sonda){
  let activo,proxima=0
  return function comprobar(ahora=Date.now()){
    if(activo)return activo
    if(ahora<proxima)return
    activo=(async()=>{
      let codigo
      try{codigo=await sonda()}catch(e){codigo=e?.canal||'VERIFICAR'}
      const v=await registrarCanal(db,canal,codigo,ahora)
      proxima=v.hasta
      return v
    })().finally(()=>{activo=null})
    return activo
  }
}

export async function canales(db){
  const {rows}=await db.query("SELECT clave,valor FROM public.config_operativa WHERE modulo='SUPERVISOR_DIGITALES' AND clave IN ('YOUTUBE','INSTAGRAM')")
  return Object.fromEntries(rows.map(({clave,valor})=>[clave,{codigo:valor?.codigo,at:valor?.at,hasta:valor?.hasta}]))
}

// Un intento fallido y una solicitud sin intento pueden dejar el mismo pendiente.
// Contar solo piezas activas con selección recibida antes de abrir el turno.
export function faltaCorte(p,job,inicio){
  const fotos=Date.parse(p.fotos)
  if(!p.proceso||p.enviado||p.vigente===false||!Number.isFinite(fotos)||fotos>inicio||
     !Number.isFinite(inicio)||p.enlace||p.generado_en||p.terminado||
     ['GENERADO','PUBLICADO','PUBLICANDO','APROBADO'].includes(p.estado)||
     ['SUBIENDO','VERIFICAR','PUBLICADO'].includes(p.calidad))return false
  if(p.tipo==='MEMORIAL')return true
  // Si la API del motor no responde no convertir la incertidumbre en un fallo.
  if(job===null)return false
  return !job?.digest&&!['aprobado','subiendo','procesando','publicado','verificar en YouTube Studio'].includes(job?.state)
}
