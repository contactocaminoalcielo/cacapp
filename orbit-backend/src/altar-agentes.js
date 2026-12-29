import { createHash } from 'node:crypto'
import { prepararFoto } from './altar-foto.js'
import { ESTILO_INICIAL, imprimirAltar, mesAnioAltar } from './pdf-plantillas/altar.js'
import { reglasRetrato, fotoPropia, leerRetrato, detectar } from './studio-retrato.js'

const ESTILOS = {azahar:'Jardín de azahar', herbario:'Herbario', jardin:'Jardín de luz', horizonte:'Horizonte'}

export function reglasAltar(config, diseno) {
  const estilo = typeof diseno?.estilo === 'string' && Object.hasOwn(ESTILOS,diseno.estilo) ? diseno.estilo : ESTILO_INICIAL
  return { ...reglasRetrato(config), estilo }
}

export function fuenteAltar(r, {equipo, humana, estilo}) {
  // Las rutas del portal y de los reemplazos son nuevas en cada subida.
  return createHash('sha256').update(JSON.stringify([
    'altar-v2',estilo,r.id,r.servicio,r.mascota,r.nombre,r.fecha,r.cantidad,r.fotos,r.oferta,equipo,humana,
  ])).digest('hex')
}

export function validarAltar(r, hoy = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Bogota'}).format(new Date())) {
  if (!r.fotos?.length) return 'Falta la foto del altar.'
  if (r.fotos.length !== 1) return 'Hay varias fotos distintas. Deja una sola para este altar.'
  if (!fotoPropia(r)) return 'No se pudo verificar que la foto pertenece a este altar. Reemplázala desde Producción.'
  if (!r.nombre?.trim() || /[\x00-\x1f]/.test(r.nombre)) return 'Revisa el nombre en la ficha de la mascota.'
  const fecha = new Date(r.fecha + 'T12:00:00Z')
  if (!/^\d{4}-\d\d-\d\d$/.test(r.fecha) || !Number.isFinite(+fecha) || fecha.toISOString().slice(0,10) !== r.fecha || r.fecha > hoy)
    return 'Completa o corrige la fecha de fallecimiento en la ficha de la mascota.'
  if (!Number.isInteger(r.cantidad) || r.cantidad < 1 || r.cantidad > 20) return 'Revisa la cantidad del altar (1 a 20 por archivo).'
  return null
}

// La IA local mide el primer plano. Los controles de impresión son exactos
// y se ejecutan incluso cuando un agente está apagado.
export async function elaborarAltar(r, reglas, deps = {}) {
  const motivo = validarAltar(r)
  if (motivo) return {estado:'BLOQUEADO', motivo}
  const { equipo } = reglas
  await deps.progreso?.('curador', 'Comprobando la foto del altar y localizando el primer plano.')
  const imagen = await leerRetrato(r, deps)
  if (!imagen) return {estado:'BLOQUEADO', motivo:'Reemplaza la imagen por un JPG, PNG o WebP válido en Producción.'}
  let sujeto = null
  if (equipo.curador.activo) {
    try { sujeto = await (deps.detectar || detectar)(imagen) } catch { /* prueba completa y revisión humana */ }
  }
  // Medir nitidez sobre la foto recibida antes del revelado. Nunca maquillar alertas.
  const ajustes = r.ajustes || null
  await deps.progreso?.('director', 'Preparando el estilo y el revelado del altar.')
  const preparada = await (deps.preparar || prepararFoto)(imagen, ajustes?.mejorar !== false)
  const foto = 'data:image/jpeg;base64,' + preparada.imagen.toString('base64')
  const completa = !sujeto || !equipo.maquetador.activo
  await deps.progreso?.('maquetador', 'Encuadrando el retrato y creando la prueba de altar.')
  const {pdf, prueba, medidas:m} = await (deps.imprimir || imprimirAltar)(
    {nombre:r.nombre.trim(), fecha:r.fecha, fechaCompleta:r.fecha_completa, cantidad:r.cantidad, foto, estilo:reglas.estilo},
    {sujeto:completa ? null : sujeto, completa, ajustes})
  await deps.progreso?.('revisor', 'Verificando el PDF, la prueba y la resolución.')
  if (pdf?.subarray(0,5).toString() !== '%PDF-' || !prueba?.length || !m.ppp) throw Error('PDF')
  const informe = []
  function evaluar(clave, texto, alerta = false) {
    const {activo,instrucciones} = equipo[clave]
    informe.push({clave, activo, texto, indicacion:activo ? instrucciones : '',
      revisar: !activo || !!instrucciones || alerta})
  }
  const borrosa = sujeto && sujeto.detalle < 10 + equipo.curador.dial * .5
  evaluar('curador', !sujeto ? 'Sin análisis de primer plano. Comprueba la foto original.'
    : borrosa ? 'Poco detalle en el primer plano. Comprueba la nitidez.'
    : `Primer plano localizado · ${m.ancho} × ${m.alto} px.`, !sujeto || borrosa)
  evaluar('director', ESTILOS[reglas.estilo] + ' · acuarela y reverso original de Camino al Cielo.')
  const manual = !!ajustes && ajustes.modo !== 'auto'
  const segura = !!sujeto?.cabeza?.bordes?.length && !sujeto.cabeza.tocaBorde
  const luz = preparada.brillo-100
  const revelado = preparada.mejorar
    ? ' Nitidez suave' + (luz ? ' y luz ' + (luz>0 ? '+' : '') + luz + '%' : '') + '.'
    : ' Sin retoque.'
  const encuadre = m.completa ? 'Foto completa para proteger los bordes.'
    : manual ? 'Encuadre manual. Comprueba el rostro y las orejas.'
    : segura ? 'Ojos y hocico localizados. Se protegió la silueta de la cabeza.'
    : 'Rostro o bordes inciertos. Comprueba las orejas.'
  evaluar('maquetador', encuadre + revelado, manual || !segura || m.completa)
  const fecha = r.fecha_completa ? r.fecha.split('-').reverse().join('/') : mesAnioAltar(r.fecha)
  evaluar('redactor', `${r.nombre.trim()} · ${fecha}. Datos de la ficha.`)
  const minimo = 150 + Math.round(equipo.revisor.dial * 1.5)
  evaluar('revisor', `${m.ppp} ppp efectivos · mínimo ${minimo} ppp.${m.tamano < 42 ? ' Revisa el tamaño del nombre.' : ''}`, m.ppp < minimo || m.tamano < 42)
  evaluar('preprensa', `A4 · ${r.cantidad} copia(s) · ${Math.ceil(r.cantidad/2)*2} páginas · puestos invertidos.`)
  const revision = reglas.humana || informe.some(a => a.revisar)
  return {estado:revision ? 'REVISION' : 'APROBADO', informe, pdf, prueba,
    original:preparada.original, encuadre:m.encuadre}
}
