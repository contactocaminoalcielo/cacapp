// Studio › Agentes. El tablero de control del equipo: quién está encendido,
// con qué criterio trabaja y qué instrucciones propias tiene.
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Rocket, ShieldCheck } from 'lucide-react'
import { AGENTES, NIVELES } from '@/lib/studio'
import { cardVariants, CARD_TRANSITION, staggerContainer } from '@/lib/motion'
import { AvatarAgente, Dial, Etiqueta, Interruptor } from './ui'
import BarraGuardar from './BarraGuardar'

const EJEMPLOS = {
  curador:    'Da prioridad a los retratos con luz natural para la portada.',
  director:   'Ej: para gatos prefiere tonos cálidos; evita fondos negros.',
  maquetador: 'Ej: la foto más bonita siempre va sola en una página completa.',
  redactor:   'Ej: háblale a la mascota de tú, con cariño y sin frases religiosas.',
  revisor:    'Ej: devuelve cualquier página donde el nombre no esté igual al de la ficha.',
  preprensa:  'Ej: el archivo siempre se llama como la mascota y el código del servicio.',
}

function Regla({ icono: Icono, titulo, texto, activo, onChange, color, soloLectura }) {
  return (
    <div className="flex items-start gap-3 p-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: color + '1A', color }}>
        <Icono size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-bold text-gray-900">{titulo}</div>
        <p className="text-[12px] leading-snug text-gray-500">{texto}</p>
      </div>
      {soloLectura
        ? <Etiqueta tono={activo ? 'verde' : 'gris'}>{activo ? 'Sí' : 'No'}</Etiqueta>
        : <Interruptor activo={activo} onChange={onChange} etiqueta={titulo} color={color} />}
    </div>
  )
}

export default function Agentes({ valor, onGuardar, irA, soloLectura = false }) {
  const [borrador, setBorrador] = useState(valor)
  useEffect(() => setBorrador(valor), [valor, soloLectura])
  const datos = soloLectura ? valor : borrador
  const sucio = !soloLectura && JSON.stringify(borrador) !== JSON.stringify(valor)

  const general = (k, v) => setBorrador(b => ({ ...b, general: { ...b.general, [k]: v } }))
  const agente = (clave, k, v) => setBorrador(b => ({ ...b, equipo: { ...b.equipo, [clave]: { ...b.equipo[clave], [k]: v } } }))
  const encendidos = AGENTES.filter(a => datos.equipo[a.clave]?.activo).length
  const todos = encendidos === AGENTES.length
  const alternarTodos = () => setBorrador(b => ({
    ...b, equipo: Object.fromEntries(Object.entries(b.equipo).map(([k, v]) => [k, { ...v, activo: !todos }])),
  }))

  return (
    <div className={soloLectura ? 'space-y-5' : 'space-y-5 pb-20'}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif text-[22px] leading-tight text-[#0B1D4F]">El equipo</h2>
          <p className="mt-1 max-w-xl text-[13px] text-gray-600">
            {soloLectura
              ? 'Consulta qué agentes están activos, sus criterios y las instrucciones del equipo.'
              : 'Seis agentes, cada uno con una sola tarea. Enciende los que quieras usar, ajusta su criterio y déjales instrucciones con tus palabras.'}
          </p>
        </div>
        {soloLectura ? (
          <span className="text-[13px] font-semibold text-[#0B1D4F]">{encendidos} de {AGENTES.length} activos</span>
        ) : (
          <button type="button" onClick={alternarTodos}
            className="min-h-10 cursor-pointer rounded-lg border border-[#C0D0F0] bg-white px-3.5 text-[12.5px] font-bold text-[#0B1D4F] hover:bg-[#EEF3FF]">
            {todos ? 'Apagar todos' : 'Encender todos'} · {encendidos}/{AGENTES.length}
          </button>
        )}
      </div>

      <section className="studio-card grid divide-y divide-gray-100 md:grid-cols-2 md:divide-x md:divide-y-0">
        <Regla icono={ShieldCheck} color="#059669" titulo="Revisión humana obligatoria"
          texto="Los diseños del turno quedan como pruebas para revisar. El equipo debe autorizar cada pieza antes de imprimir."
          soloLectura activo />
        <Regla icono={Rocket} color="#7C4DDB" titulo="Piloto automático"
          texto="Con las fotos completas, los diseños elegibles pasan a la cola de 10 p. m. a 6 a. m. de Bogotá. Las solicitudes manuales también esperan su turno."
          soloLectura={soloLectura} activo={datos.general.autopiloto} onChange={v => general('autopiloto', v)} />
      </section>

      <div className="space-y-1.5 rounded-xl bg-blue-50 p-4 text-[13px] leading-5 text-blue-950">
        {irA && <button type="button" disabled={sucio} onClick={() => irA('turno')}
          className="min-h-10 rounded-lg bg-white px-3 font-bold text-blue-800 enabled:cursor-pointer disabled:opacity-60">
          {sucio ? 'Guarda los cambios antes de consultar el turno' : 'Ver actividad de los agentes por mascota'}
        </button>}
        <p>En los impresos, la exigencia del Curador fija el detalle mínimo y el rigor de Calidad determina la resolución mínima. Un agente apagado, una alerta o una instrucción escrita requieren revisión humana.</p>
        <p>En el <strong>afiche</strong>, el Curador compara cómo encaja cada foto y cuánto detalle conserva en los seis espacios, incluido el corazón. En las <strong>postales</strong>, compara ambos encuadres para equilibrar la pareja. Respeta las fotos que asignes a mano.</p>
        <p>Orbit ajusta la luz, el color y la nitidez. Si el rostro no cabe completo, intenta centrar los ojos o la zona con más detalle y te pide revisar el recorte.</p>
        <p>En el <strong>pin Esperanza</strong>, la IA revisa la foto y el nombre juntos en la prueba. Si el texto tapa el rostro o el marco lo recorta, intenta mover el nombre o reencuadrar la foto. Respeta la foto elegida y tus ajustes manuales. Si quedan dudas o falla el análisis, Orbit pide una revisión humana.</p>
        <p>Para el <strong>Memopet</strong>, Orbit comprueba el encuadre y la distancia al corte. Si hace falta, ajusta el brillo y la nitidez de la copia de impresión y conserva la foto original.</p>
        <p>En el <strong>photobook</strong>, el Curador usa el nivel y las instrucciones para analizar las 29 fotos.</p>
      </div>
      <motion.div variants={staggerContainer} initial="initial" animate="animate" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {AGENTES.map((a, i) => {
          const v = datos.equipo[a.clave]
          return (
            <motion.article key={a.clave} variants={cardVariants} transition={CARD_TRANSITION}
              className="studio-card relative overflow-hidden p-5">
              <span aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ background: v.activo ? a.color : '#E2E8F0', transition: 'background .25s ease' }} />
              <header className="flex items-start gap-3">
                <AvatarAgente agente={a} activo={v.activo} size={48} />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-gray-400">Paso {i + 1}</div>
                  <h3 className="truncate text-[15px] font-bold leading-tight text-[#0B1D4F]">{a.nombre}</h3>
                  <div className="text-[12px] font-semibold" style={{ color: a.color }}>{a.rol}</div>
                </div>
                {soloLectura
                  ? <Etiqueta tono={v.activo ? 'verde' : 'gris'}>{v.activo ? 'Activo' : 'Apagado'}</Etiqueta>
                  : <Interruptor activo={v.activo} onChange={x => agente(a.clave, 'activo', x)} etiqueta={`Encender ${a.nombre}`} color={a.color} />}
              </header>

              <p className="mt-3 min-h-[54px] text-[12.5px] leading-relaxed text-gray-600">{a.descripcion}</p>

              <div className="mt-3 rounded-2xl bg-[#F8FAFF] px-4 py-4">
                {a.dial ? (
                  <Dial valor={v.dial} disabled={soloLectura} onChange={x => agente(a.clave, 'dial', x)} color={a.color}
                    etiqueta={a.dial.etiqueta} bajo={a.dial.bajo} alto={a.dial.alto} />
                ) : (
                  <p className="grid min-h-[168px] place-items-center px-2 text-center text-[12px] leading-relaxed text-gray-500">
                    Aplica las medidas de cada plantilla. Las postales salen en A3 a doble cara y los afiches en 29,7 × 43 cm.
                  </p>
                )}
              </div>

              <div className="mt-4">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-gray-500">Capacidad</div>
                {soloLectura ? (
                  <span className="text-[13px] font-semibold text-[#0B1D4F]">{NIVELES.find(n => n.clave === v.nivel)?.nombre || 'Sin definir'}</span>
                ) : <div className="toggle-tabs" role="radiogroup" aria-label={`Capacidad de ${a.nombre}`}>
                  {NIVELES.map(nv => (
                    <button type="button" key={nv.clave} role="radio" aria-checked={v.nivel === nv.clave} title={nv.nota}
                      onClick={() => agente(a.clave, 'nivel', nv.clave)}
                      className={`toggle-tab ${v.nivel === nv.clave ? 'active' : ''}`}>{nv.nombre}</button>
                  ))}
                </div>}
              </div>

              {soloLectura ? <div className="mt-4">
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-gray-500">Instrucciones</div>
                <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-gray-700">{v.instrucciones?.trim() || 'Sin instrucciones adicionales.'}</p>
              </div> : <label className="mt-4 block">
                <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.08em] text-gray-500">Instrucciones tuyas</span>
                <textarea rows={3} value={v.instrucciones} maxLength={1200}
                  onChange={e => agente(a.clave, 'instrucciones', e.target.value)}
                  placeholder={EJEMPLOS[a.clave]}
                  className="w-full resize-y rounded-xl border border-gray-200 bg-white px-3 py-2 text-[12.5px] leading-relaxed text-gray-800 placeholder:text-gray-400 focus:border-[#1A5CD8] focus:outline-none focus:ring-2 focus:ring-[#1A5CD8]/15" />
              </label>}
            </motion.article>
          )
        })}
      </motion.div>

      {!soloLectura && <BarraGuardar sucio={sucio} onDescartar={() => setBorrador(valor)} onGuardar={() => onGuardar(borrador)} />}
    </div>
  )
}
