// Studio › Inicio. Piezas del catálogo, equipo de diseño y cola de producción.
import { motion } from 'framer-motion'
import { ArrowRight, Camera, FileCheck2, Info, Lock, LockOpen, Sparkles } from 'lucide-react'
import { AGENTES, piezaDeFila, PIEZAS, tieneFotos } from '@/lib/studio'
import { cardVariants, CARD_TRANSITION, staggerContainer } from '@/lib/motion'
import { ArteHero, ArtePieza, AvatarAgente, Etiqueta } from './ui'

const COLOR_PIEZA = {
  photobook:     ['#1A5CD8', '#DBEAFE', '#F1F6FF'],
  altar:         ['#7C4DDB', '#E5DBFB', '#F7F3FF'],
  memopet:       ['#BE455B', '#F9D1D7', '#FFF3F4'],
  postales:      ['#995A12', '#FDE9C4', '#FFF9EE'],
  afiche:        ['#166860', '#BFE8E3', '#EFFAF8'],
  portarretrato: ['#059669', '#CDEFE0', '#F1FBF6'],
}
const COLOR_OTRA = ['#475569', '#E2E8F0', '#F8FAFC']

function Dato({ valor, texto }) {
  return (
    <div className="rounded-2xl px-4 py-3" style={{ background: 'rgba(255,255,255,.10)', border: '1px solid rgba(255,255,255,.14)' }}>
      <div className="text-[24px] font-extrabold leading-none tabular">{valor}</div>
      <div className="mt-1 text-[11px] font-semibold text-white/70">{texto}</div>
    </div>
  )
}

function Tramo({ vivo }) {
  // Elástico: ocupa lo que sobre entre dos pasos, así la línea siempre cabe.
  return <span aria-hidden className={`studio-tramo mt-[20px] ${vivo ? 'studio-tramo--vivo' : ''}`} />
}

function Paso({ children }) {
  return <div className="flex w-[78px] shrink-0 flex-col items-center text-center">{children}</div>
}

function Extremo({ icono: Icono, titulo, nota }) {
  return (
    <Paso>
      <span className="grid h-11 w-11 place-items-center rounded-2xl border border-dashed border-[#B9CBEE] bg-[#F4F7FF] text-[#2A4A8C]">
        <Icono size={19} />
      </span>
      <span className="mt-2 text-[11.5px] font-bold leading-tight text-gray-800">{titulo}</span>
      <span className="text-[10.5px] leading-tight text-gray-500">{nota}</span>
    </Paso>
  )
}

export default function Inicio({ nombre, config, piezas, cola, cargando, irA }) {
  const equipo = config.agentes.equipo
  const encendidos = AGENTES.filter(a => equipo[a.clave]?.activo).length
  const conFotos = cola.filter(tieneFotos).length
  const humana = config.agentes.general.aprobacion_humana
  const n = v => (cargando ? '…' : v)

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_316px]">
      <div className="min-w-0 space-y-5">

        {/* ── Encabezado ── */}
        <section className="studio-hero relative overflow-hidden rounded-[24px] text-white">
          <div className="relative grid items-center gap-2 p-6 md:grid-cols-[minmax(0,1fr)_260px] md:p-8">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em]"
                style={{ background: 'rgba(245,200,66,.16)', color: '#F5C842', border: '1px solid rgba(245,200,66,.30)' }}>
                <Sparkles size={12} /> Orbit Studio
              </span>
              <h1 className="mt-3 font-serif text-[30px] leading-[1.1] md:text-[36px]">
                Hola{nombre ? <>, <em className="not-italic" style={{ color: '#F5C842' }}>{nombre}</em></> : ''}
              </h1>
              <p className="mt-2 max-w-md text-[13.5px] leading-relaxed text-white/80">
                Orbit prepara postales, afiches, altares de vida, Memopets y tres versiones del photobook. Tu equipo revisa las pruebas y elige qué imprimir.
              </p>
              <div className="mt-5 grid max-w-md grid-cols-3 gap-2.5">
                <Dato valor={n(cola.length)} texto="Piezas por diseñar" />
                <Dato valor={n(conFotos)} texto="Con fotos recibidas" />
                <Dato valor={`${encendidos}/${AGENTES.length}`} texto="Agentes encendidos" />
              </div>
            </div>
            <div className="hidden h-[220px] md:block"><ArteHero /></div>
          </div>
        </section>

        {/* ── Línea de producción ── */}
        <section className="studio-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-bold text-[#0B1D4F]">Preparación de impresos</h2>
              <p className="text-[12px] text-gray-500">De las fotos de la familia al archivo de imprenta, un agente a la vez.</p>
            </div>
            <button type="button" onClick={() => irA('agentes')}
              className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[12px] font-bold text-[#1A5CD8] hover:bg-[#EEF3FF]">
              Configurar agentes <ArrowRight size={13} />
            </button>
          </div>

          <div className="mt-4 overflow-x-auto pb-1">
            <div className="flex min-w-[660px] items-start">
              <Extremo icono={Camera} titulo="Fotos" nota="Portal de la familia" />
              {AGENTES.map((a, i) => {
                const activo = !!equipo[a.clave]?.activo
                const previo = i === 0 ? activo : activo && !!equipo[AGENTES[i - 1].clave]?.activo
                return (
                  <div key={a.clave} className="contents">
                    <Tramo vivo={previo} />
                    <Paso>
                      <AvatarAgente agente={a} activo={activo} />
                      <span className="mt-2 text-[11.5px] font-bold leading-tight text-gray-800">{a.nombre}</span>
                      <span className="text-[10.5px] leading-tight text-gray-500">{activo ? 'Encendido' : 'Apagado'}</span>
                    </Paso>
                  </div>
                )
              })}
              <Tramo vivo={encendidos === AGENTES.length} />
              <Extremo icono={FileCheck2} titulo="PDF" nota="Listo para imprimir" />
            </div>
          </div>

          <p className="mt-4 flex gap-2 rounded-xl bg-[#F4F7FF] px-3 py-2.5 text-[12px] leading-relaxed text-[#2A4A8C]">
            <Info size={15} className="mt-0.5 shrink-0" />
            <span>{config.agentes.general.autopiloto ? 'El piloto automático prepara postales, afiches, altares y Memopets cuando llegan todas las fotos que pide el catálogo. El photobook se programa de 10 p. m. a 6 a. m. de Bogotá al confirmar las 29 fotos.' : 'Piloto en pausa. Programa los pedidos desde la cola.'}</span>
          </p>
        </section>

        {/* ── Piezas ── */}
        <section>
          <div className="mb-3 flex items-end justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-bold text-[#0B1D4F]">Piezas del estudio</h2>
              <p className="text-[12px] text-gray-500">Abre una pieza para revisar sus pedidos. En Diseños puedes consultar las plantillas y las medidas de impresión.</p>
            </div>
          </div>
          <motion.div variants={staggerContainer} initial="initial" animate="animate"
            className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {piezas.map(p => {
              const [c, s, fondo] = COLOR_PIEZA[p.clave] || COLOR_OTRA
              const primera = p.etapa !== 'proxima'
              const Caja = primera ? 'button' : 'div'
              return (
                <motion.div key={p.clave} variants={cardVariants} transition={CARD_TRANSITION}>
                  <Caja {...(primera ? { type: 'button', onClick: () => irA(p.clave === 'altar' ? 'disenos' : 'cola', p.clave) } : {})}
                    className={`studio-card group block w-full overflow-hidden text-left ${primera ? 'cursor-pointer hover:-translate-y-0.5 hover:shadow-lg' : ''}`}
                    style={primera ? { outline: `2px solid ${c}22`, transition: 'transform .18s ease, box-shadow .18s ease' } : undefined}>
                    <div className="h-[104px] p-2" style={{ background: fondo }}>
                      <ArtePieza pieza={p.clave} c={c} s={s} />
                    </div>
                    <div className="p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate text-[13.5px] font-bold text-[#0B1D4F]">{p.nombre}</h3>
                        {primera && <ArrowRight size={14} className="shrink-0 text-[#1A5CD8] transition-transform group-hover:translate-x-0.5" />}
                      </div>
                      <p className="truncate text-[11.5px] text-gray-500">{p.lema || ' '}</p>
                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {p.etapa === 'disponible' ? <Etiqueta tono="verde">PDF disponible</Etiqueta> :
                          <Etiqueta tono={primera ? 'oro' : 'gris'}>{primera ? 'En construcción' : 'Próximamente'}</Etiqueta>}
                        {p.fotos ? <Etiqueta tono="azul">{p.fotos} foto{p.fotos > 1 ? 's' : ''}</Etiqueta> : null}
                        {p.pendientes > 0 && <Etiqueta tono="ambar">{p.pendientes} por hacer</Etiqueta>}
                      </div>
                    </div>
                  </Caja>
                </motion.div>
              )
            })}
          </motion.div>
        </section>
      </div>

      {/* ── Columna derecha ── */}
      <aside className="space-y-5">
        <section className="studio-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-[#0B1D4F]">Equipo</h2>
            <button type="button" onClick={() => irA('agentes')} className="cursor-pointer rounded-md px-1.5 py-1 text-[11.5px] font-bold text-gray-400 hover:text-[#1A5CD8]">Editar</button>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-x-2 gap-y-4">
            {AGENTES.map(a => (
              <button type="button" key={a.clave} onClick={() => irA('agentes')} title={a.descripcion}
                className="flex cursor-pointer flex-col items-center rounded-xl py-1 text-center hover:bg-gray-50">
                <AvatarAgente agente={a} activo={!!equipo[a.clave]?.activo} size={48} />
                <span className="mt-1.5 text-[11.5px] font-bold leading-tight text-gray-800">{a.nombre}</span>
                <span className="text-[10px] leading-tight text-gray-400">{a.rol}</span>
              </button>
            ))}
          </div>
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-gray-100 bg-gray-50 px-3 py-2.5">
            {humana ? <Lock size={15} className="mt-0.5 shrink-0 text-emerald-600" /> : <LockOpen size={15} className="mt-0.5 shrink-0 text-amber-600" />}
            <p className="text-[11.5px] leading-snug text-gray-600">
              <strong className="text-gray-800">{humana ? 'Aprobación humana activa.' : 'Aprobación automática de altares, Memopets, postales y afiches sin alertas ni ajustes manuales.'}</strong>{' '}
              {humana ? 'Revisa la prueba antes de descargar el PDF.' : 'El equipo siempre elige el photobook antes de descargar el pliego.'}
            </p>
          </div>
        </section>

        <section className="studio-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-bold text-[#0B1D4F]">En cola</h2>
            <button type="button" onClick={() => irA('cola')} className="cursor-pointer rounded-md px-1.5 py-1 text-[11.5px] font-bold text-gray-400 hover:text-[#1A5CD8]">Ver todo</button>
          </div>
          {cargando ? (
            <div className="mt-4 space-y-2">{[0, 1, 2].map(i => <div key={i} className="skeleton h-10 rounded-xl" />)}</div>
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
                    <Etiqueta tono={lista ? 'verde' : 'gris'}>{lista ? 'Con fotos' : 'Sin fotos'}</Etiqueta>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </aside>
    </div>
  )
}
