import {controlSQL} from '../src/control-digitales.js'

// El cierre utiliza las lecturas de Calidad. Nunca copia archivos, textos familiares
// ni errores de proveedores. Las referencias del motor permiten detectar cortes obsoletos.
export async function leerTurno(db,{read,sql,idFor,sqlShort,identify}){
  const {rows}=await db.query(controlSQL)
  const motores=new Map()
  for(const {pedido} of (await db.query(sql)).rows){
    const id=idFor(pedido)
    const job=await read('/privado/'+id+'.json')
    if(!/^[a-f0-9-]{36}$/.test(job?.cut||''))continue
    const r=await read('/cola/'+job.cut+'/resultado.json')
    if(r)motores.set('VIDEO/'+pedido.service,{...r,motor:id,corte:job.cut})
  }
  for(const pedido of (await db.query(sqlShort)).rows){
    const {id}=identify(pedido)
    const r=await read('/shorts/'+id+'/resultado.json')
    if(r)motores.set('SHORT/'+pedido.service,{...r,motor:id})
  }
  return {rows,motores}
}

function revision(d,j){
  const detalle=d.detalle||''
  if(j?.template==='retrato-privado')return 'fotografico'
  if(/persona en/i.test(detalle))return 'persona'
  if(/especie|encuadre/i.test(detalle))return 'encuadre'
  if(/código visible/i.test(detalle))return 'codigo'
  if(/conexión/i.test(detalle))return 'conexion'
  if(/datos personales/i.test(detalle))return 'datos'
  if(d.calidad==='APROBADO'||d.estado==='APROBADO')return 'aprobado'
  return 'calidad'
}

export function movimientos(turno,items,motores){
  const dentro=t=>t>=turno.inicio&&t<turno.fin
  // pg devuelve Date. Date.parse(Date) pasa por toString() y pierde los milisegundos.
  const fecha=t=>t instanceof Date?t.getTime():t?Date.parse(t):0
  const vistos=new Set(),filas=[]
  for(const d of items){
    const key=d.tipo+'/'+d.servicio
    if(vistos.has(key))continue
    vistos.add(key)
    const j=motores.get(key)
    const fin=Math.round(Number(d.terminado||j?.updated||j?.at)*1000)
    const generado=fecha(d.generado_en)||(d.terminado||j?.state==='revisar'&&j.digest?fin:0)
    const publicado=fecha(d.publicado_en)
    const error=d.estado==='ERROR'?fecha(d.updated_at):j?.state==='error'?fin:0
    const control=fecha(d.actualizado)
    const rescate=d.rescate||(j?.anterior?'anterior':j?.rescates?.at(-1))
    const accion=['retrato','codificador','foto','anterior','reintento'].includes(rescate)?rescate:null
    const anotar=(resultado,ms,motivo)=>filas.push({
      servicio_id:d.servicio,tipo:d.tipo,resultado,momento:new Date(ms).toISOString(),motivo:accion?motivo+'|'+accion:motivo,
      motor:resultado==='fallo'?j?.motor:null,corte:resultado==='fallo'?j?.corte:null,
    })
    if(d.estado==='PUBLICADO'&&dentro(publicado)){
      if(d.enlace)anotar('publicado',publicado,d.origen==='auto'?'auto':d.origen==='manual'?'manual':'registrado')
      else anotar('verificar',publicado,'sin_enlace')
    }else if(dentro(error)){
      const rostro=d.tipo==='VIDEO'&&/3D|rostro|parecido/i.test(j?.error||'')
      anotar('fallo',error,rostro?'rostro':d.tipo==='MEMORIAL'?'foto_audio':'generacion')
    }else if((dentro(generado)||dentro(control)||dentro(fecha(d.updated_at)))&&
        (['VERIFICAR','SUBIENDO'].includes(d.calidad)||d.estado==='PUBLICANDO'||d.fallo)){
      anotar('verificar',[control,fecha(d.updated_at),generado].find(dentro),'carga')
    }else if(dentro(generado)){
      if(accion==='anterior')anotar('revision',generado,'recuperado')
      else if(d.calidad==='PRIVADO'||!d.permiso||!d.nuevo)
        anotar('privado',generado,d.calidad==='PRIVADO'&&d.tipo==='MEMORIAL'?'familia':'permiso')
      else anotar('revision',generado,revision(d,j))
    }
  }
  return filas
}

export const insertar=`INSERT INTO public.historial_nocturno(noche,servicio_id,tipo,resultado,momento,motivo,motor,corte,reconstruido)
  SELECT $1::date-1,r.servicio_id,r.tipo,r.resultado,r.momento,r.motivo,r.motor,r.corte,$3::boolean
  FROM jsonb_to_recordset($2::jsonb) r(servicio_id uuid,tipo text,resultado text,momento timestamptz,motivo text,motor text,corte uuid)
  ON CONFLICT(noche,servicio_id,tipo) DO NOTHING`

export async function guardar(db,clave,informe,filas){
  // El agente ya dispone de un cliente y del candado de Calidad. La transacción
  // abarca únicamente dos inserciones, nunca la lectura de los motores.
  await db.query('BEGIN')
  try{
    await db.query("SET LOCAL lock_timeout='3s'")
    await db.query(`INSERT INTO public.config_operativa(modulo,clave,valor)
      VALUES('BALANCE_DIGITALES',$1,$2::jsonb) ON CONFLICT(modulo,clave) DO NOTHING`,[clave,informe])
    if(filas.length)await db.query(insertar,[clave,JSON.stringify(filas),false])
    await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}
}
