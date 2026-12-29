import { useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, Clock3, ShieldCheck } from 'lucide-react'
import { AGENTES, piezaDeFila, PIEZAS, tieneFotos } from '@/lib/studio'
import { cardVariants, CARD_TRANSITION, staggerContainer } from '@/lib/motion'
import { ArtePieza, AvatarAgente, Etiqueta } from './ui'
import InformeNoche from './InformeNoche'
import './inicio.css'

const COLOR_PIEZA = {
  photobook:     ['#1A5CD8', '#DBEAFE', '#F1F6FF'],
  altar:         ['#7C4DDB', '#E5DBFB', '#F7F3FF'],
  memopet:       ['#BE455B', '#F9D1D7', '#FFF3F4'],
  pin:           ['#285B75', '#B9E3EC', '#F0FAFC'],
  postales:      ['#995A12', '#FDE9C4', '#FFF9EE'],
  afiche:        ['#166860', '#BFE8E3', '#EFFAF8'],
  portarretrato: ['#059669', '#CDEFE0', '#F1FBF6'],
}
const COLOR_OTRA = ['#475569', '#E2E8F0', '#F8FAFC']

const TAREAS = {
  curador: 'Localiza la mascota y comprueba el detalle de la foto. En el photobook analiza las 29 imágenes.',
  director: 'Revisa la composición de la huella, el fondo de las postales, la plantilla del altar y el brillo en el corazón del Memopet.',
  maquetador: 'Ajusta las fotos al marco y protege los ojos, las orejas y el hocico. En postales y afiches ajusta luz, nitidez y color.',
  redactor: 'Comprueba el nombre y los datos de la ficha que acompañan la foto.',
  revisor: 'Verifica la resolución de impresión y avisa si el texto resulta demasiado pequeño.',
  preprensa: 'Prepara el PDF con las medidas de la pieza y la cantidad de copias del pedido.',
}

function Equipo({ agentes, irA, soloLectura }) {
  const { equipo, general } = agentes
  const activos = AGENTES.filter(a => equipo[a.clave]?.activo).length
  const [seleccion, setSeleccion] = useState(null)
  return <section className="studio-card min-w-0 p-4 sm:px-6" aria-labelledby="studio-equipo">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-bold text-[#0B1D4F]" id="studio-equipo">Equipo de agentes</h2>
        <span className="text-[13px] text-slate-600">{activos} de {AGENTES.length} activos</span>
      </div>
      <button type="button" onClick={() => irA('agentes')}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[13px] font-bold text-[#174daa] hover:bg-blue-50">
        {soloLectura ? 'Ver agentes' : 'Configurar agentes'} <ArrowRight aria-hidden size={15}/>
      </button>
    </div>
    <ol className="studio-equipo-lista my-2 grid gap-2">
      {AGENTES.map(a => {
        const activo = !!equipo[a.clave]?.activo
        const elegido = seleccion?.clave === a.clave
        return <li key={a.clave} className="min-w-0">
          <button type="button" aria-expanded={elegido} aria-controls="studio-tarea"
            onClick={() => setSeleccion(elegido ? null : a)}
            className={`flex size-full cursor-pointer flex-col items-center rounded-xl border px-1 py-2.5 text-center hover:bg-blue-50 ${elegido ? 'border-blue-400 bg-blue-50' : 'border-transparent'}`}>
            <AvatarAgente agente={a} activo={activo} size={44}/>
            <span className="mt-2 text-[13px] font-bold leading-4 text-[#0B1D4F]">{a.nombre}</span>
            <span className={`mt-1 text-xs ${activo ? 'text-emerald-800' : 'text-slate-600'}`}>{activo ? 'Activo' : 'Apagado'}</span>
          </button>
        </li>
      })}
    </ol>
    <p id="studio-tarea" role="status" hidden={!seleccion} className="mb-3 rounded-xl bg-blue-50 px-3 py-2 text-[13px] leading-5 text-blue-950">
      {seleccion && <><strong>{seleccion.nombre}</strong> · {TAREAS[seleccion.clave]}</>}
    </p>
    <div className="grid gap-3 border-t border-slate-100 pt-3 text-[13px] leading-5 text-slate-700 md:grid-cols-2">
      <p className="flex items-start gap-2">
        <Clock3 size={16} aria-hidden className="mt-0.5 shrink-0 text-blue-700"/>
        <span>{general.autopiloto
          ? <><strong>Piloto activo.</strong> Pines Esperanza, postales, afiches y altares al recibir las fotos. Memopets y photobooks de 10 p. m. a 6 a. m. de Bogotá.</>
          : <><strong>Piloto en pausa.</strong> {soloLectura ? 'Quienes gestionan Studio pueden solicitar diseños desde la cola.' : 'Puedes solicitar los diseños desde la cola.'}</>}</span>
      </p>
      <p className="flex items-start gap-2">
        <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-blue-700"/>
        <span>{general.aprobacion_humana
          ? <><strong>Aprobación humana.</strong> El equipo revisa la prueba antes de descargar el PDF de imprenta.</>
          : <><strong>Aprobación automática</strong> de altares, Memopets, pines, postales y afiches sin alertas ni ajustes manuales. El equipo elige el photobook.</>}</span>
      </p>
    </div>
  </section>
}

export default function Inicio({ nombre, config, piezas, cola, cargando, errorCola, irA, soloLectura = false }) {
  const conFotos = cola.filter(tieneFotos).length
  return (
    <div className="studio-portada space-y-5">
      <InformeNoche nombre={nombre} irA={irA}/>
      <Equipo agentes={config.agentes} irA={irA} soloLectura={soloLectura}/>
      <div className="studio-inicio-produccion grid items-start gap-5">
        {/* ── Piezas ── */}
        <section className="min-w-0">
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-[#0B1D4F]">Piezas del estudio</h2>
              <p className="text-[13px] text-slate-600">Abre una pieza para revisar sus pedidos. En Diseños puedes consultar las plantillas y las medidas de impresión.</p>
            </div>
          </div>
          <motion.div variants={staggerContainer} initial="initial" animate="animate"
            className="studio-piezas-inicio grid gap-3">
            {piezas.map(p => {
              const [c, s, fondo] = COLOR_PIEZA[p.clave] || COLOR_OTRA
              const primera = p.etapa !== 'proxima'
              const Caja = primera ? 'button' : 'div'
              return (
                <motion.div key={p.clave} variants={cardVariants} transition={CARD_TRANSITION}>
                  <Caja {...(primera ? { type: 'button', onClick: () => irA(p.clave === 'altar' ? 'disenos' : 'cola', p.clave) } : {})}
                    className={`studio-card group block w-full overflow-hidden text-left ${primera ? 'cursor-pointer hover:-translate-y-0.5 hover:shadow-lg' : ''}`}
                    style={primera ? { borderColor: `${c}40`, transition: 'transform .18s ease, box-shadow .18s ease' } : undefined}>
                    <div className="h-[104px] p-2" style={{ background: fondo }}>
                      <ArtePieza pieza={p.clave} c={c} s={s} />
                    </div>
                    <div className="p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate text-[13.5px] font-bold text-[#0B1D4F]">{p.nombre}</h3>
                        {primera && <ArrowRight size={14} className="shrink-0 text-[#1A5CD8] transition-transform group-hover:translate-x-0.5" />}
                      </div>
                      <p className="text-xs text-slate-600">{p.lema || ' '}</p>
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {p.etapa === 'disponible' ? <Etiqueta tono="verde">PDF disponible</Etiqueta> :
                          <Etiqueta tono={primera ? 'oro' : 'gris'}>{primera ? 'En construcción' : 'Próximamente'}</Etiqueta>}
                        {p.fotos ? <Etiqueta tono="azul">{p.fotos} foto{p.fotos > 1 ? 's' : ''}</Etiqueta> : null}
                        {!errorCola && p.pendientes > 0 && <Etiqueta tono="ambar">{p.pendientes} por hacer</Etiqueta>}
                      </div>
                    </div>
                  </Caja>
                </motion.div>
              )
            })}
          </motion.div>
        </section>
        <aside className="studio-card min-w-0 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-[#0B1D4F]">Cola actual</h2>
            <button type="button" onClick={() => irA('cola')} className="min-h-11 cursor-pointer rounded-lg px-2 text-[13px] font-bold text-[#174daa] hover:bg-blue-50">Ver toda</button>
          </div>
          {!cargando && !errorCola && cola.length > 0 && <p className="text-[13px] text-slate-600">{conFotos} de {cola.length} con fotos</p>}
          {cargando ? (
            <div className="mt-4 space-y-2">{[0, 1, 2].map(i => <div key={i} className="skeleton h-10 rounded-xl" />)}</div>
          ) : errorCola ? (
            <p role="alert" className="text-sm text-amber-900">No se pudo cargar la cola actual.</p>
          ) : !cola.length ? (
            <p className="mt-4 rounded-xl bg-gray-50 px-3 py-5 text-center text-[12px] text-gray-500">No hay piezas con foto por diseñar.</p>
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {cola.slice(0, 6).map(f => {
                const clave = piezaDeFila(f)
                const [c, s] = COLOR_PIEZA[clave] || COLOR_OTRA
                const lista = tieneFotos(f)
                return (
                  <li key={f.id} className="flex items-center gap-3 py-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[12px] font-extrabold" style={{ background: s, color: c }}>
                      {(f.servicios?.mascotas?.nombre || '?').slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-bold text-gray-800">{f.servicios?.mascotas?.nombre || 'Sin nombre'}</div>
                      <div className="truncate text-[11px] text-gray-500">{PIEZAS.find(p => p.clave === clave)?.nombre || f.recordatorios?.nombre}</div>
                    </div>
                    <Etiqueta tono={lista ? 'verde' : 'gris'}>{lista ? 'Fotos listas' : 'Sin fotos'}</Etiqueta>
                  </li>
                )
              })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  )
}
