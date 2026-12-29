// Studio › Diseños. A la izquierda se decide cómo es la pieza; a la derecha se
// ve el resultado al instante.
import { useEffect, useState } from 'react'
import { ArrowRight, BookOpen, Check, Printer, Ruler, SlidersHorizontal } from 'lucide-react'
import { ESTILOS, FORMATOS, PALETAS, TIPOGRAFIAS } from '@/lib/studio'
import { ArtePieza, Huella, Interruptor, MuestraAfiche } from './ui'
import { ALTO, ANCHO } from '../../../orbit-backend/src/memopet-geometria.js'
import { PIN } from '../../../orbit-backend/src/impresos/pin.js'
import ejemploPin from './pin-esperanza.jpg'
import { postales } from '../../../orbit-backend/pdf/impresos/plantillas.json'
import dorado from '../../../orbit-backend/pdf/impresos/dorado.jpg'
import marmol from '../../../orbit-backend/pdf/impresos/marmol.jpg'
import reverso from '../../../orbit-backend/pdf/impresos/reverso.jpg'
import { Button } from '@/components/ui/button'
import VistaLibro, { VISTAS } from './VistaLibro'
import BarraGuardar from './BarraGuardar'
import { DisenoAltar } from './Altar'

function Bloque({ titulo, nota, children }) {
  return (
    <section className="studio-card p-5">
      <h3 className="text-[14px] font-bold text-[#0B1D4F]">{titulo}</h3>
      {nota && <p className="text-[12px] text-gray-500">{nota}</p>}
      <div className="mt-3.5">{children}</div>
    </section>
  )
}

const marco = sel => `relative cursor-pointer rounded-2xl border-2 text-left transition-colors ${sel ? 'border-[#1A5CD8] bg-[#F4F7FF]' : 'border-gray-100 bg-white hover:border-[#C0D0F0]'}`

function Marca() {
  return (
    <span aria-hidden className="absolute right-2 top-2 z-10 grid h-5 w-5 place-items-center rounded-full bg-[#1A5CD8] text-white shadow">
      <Check size={12} strokeWidth={3} />
    </span>
  )
}

function Numero({ etiqueta, unidad, valor, min, max, onChange }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11.5px] font-bold text-gray-600">{etiqueta}</span>
      <span className="flex items-center rounded-xl border border-gray-200 bg-white focus-within:border-[#1A5CD8] focus-within:ring-2 focus-within:ring-[#1A5CD8]/15">
        <input type="number" inputMode="numeric" min={min} max={max} value={valor}
          onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(Math.max(min, Math.min(max, Math.round(n)))) }}
          className="h-10 w-full min-w-0 rounded-xl bg-transparent px-3 text-[13px] font-bold tabular text-gray-900 focus:outline-none" />
        <span className="pr-3 text-[11.5px] font-semibold text-gray-400">{unidad}</span>
      </span>
    </label>
  )
}

function DisenoMemopet({ abrirCola, sucio }) {
  const medida = mm => mm.toLocaleString('es-CO', { maximumFractionDigits: 2 })
  return (
    <section className="studio-card grid items-center gap-5 p-5 md:grid-cols-[minmax(220px,1fr)_2fr]">
      <figure className="rounded-2xl bg-[#FFF3F4] p-4">
        <div className="h-44"><ArtePieza pieza="memopet" c="#BE455B" s="#F9D1D7" /></div>
        <figcaption className="text-center text-sm text-slate-700">Abertura del MDF · {medida(ANCHO)} × {medida(ALTO)} mm</figcaption>
      </figure>
      <div className="max-w-xl space-y-3 text-sm leading-6 text-slate-700">
        <h2 className="font-serif text-2xl text-[#0B1D4F]">Memopet</h2>
        <p>En la prueba de cada mascota se comprueba que las orejas y el hocico queden dentro del corazón de la huella.</p>
        <p>El PDF incluye la guía de corte, el nombre y el teléfono de contacto. Cada hoja A4 admite hasta ocho fotos. Se imprime al 100 % con el ajuste a la página desactivado.</p>
        <Button className="min-h-11" disabled={sucio} onClick={abrirCola}>Ver Memopets en la cola</Button>
      </div>
    </section>
  )
}

function DisenoPin({abrirCola,sucio}) {
  const diametro = (PIN.marco.w*25.4/72).toLocaleString('es-CO',{maximumFractionDigits:1})
  return <section className="studio-card grid items-center gap-6 p-5 md:grid-cols-[minmax(220px,1fr)_2fr]">
    <figure className="rounded-2xl bg-[#F0FAFC] p-5">
      <img src={ejemploPin} alt="Ejemplo del pin de Max con el nombre sobre la foto" width="224" height="224"
        className="mx-auto aspect-square w-full max-w-56 rounded-full shadow-md"/>
      <figcaption className="mt-4 text-center text-sm text-slate-700">Diámetro · {diametro} mm</figcaption>
    </figure>
    <div className="max-w-xl space-y-3 text-sm leading-6 text-slate-700">
      <h2 className="font-serif text-2xl text-[#0B1D4F]">Pin Esperanza</h2>
      <p>Studio encuadra la foto que la familia eligió para el pin y coloca el nombre de la ficha donde haya espacio libre. Si hace falta, puedes mover el nombre o ajustar la foto en la prueba.</p>
      <p>Elige varios pedidos aprobados y sus copias para imprimir hasta {PIN.hoja.porHoja} pines por hoja A4. Imprime en vertical al 100 %, sin ajustar a la página.</p>
      <Button className="min-h-11" disabled={sucio} onClick={abrirCola}>Ver pines en la cola <ArrowRight size={16}/></Button>
    </div>
  </section>
}

function MuestraPostales() {
  const [vista, cambiarVista] = useState(0)
  const variantes = ['Dorado', 'Mármol', 'Reverso']
  const marco = postales.plantillas[vista]
  const w = postales.w / postales.columnas, h = postales.h / postales.filas
  return (
    <figure className="space-y-5 rounded-2xl bg-[#EEF2F9] p-4 sm:p-6">
      <div className="flex flex-wrap justify-center gap-1" role="group" aria-label="Ver una cara o fondo de las postales">
        {variantes.map((titulo,i) => (
          <button key={titulo} type="button" aria-pressed={vista===i} onClick={() => cambiarVista(i)}
            className={`min-h-11 cursor-pointer rounded-xl px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${vista===i
              ? 'bg-[#0B1D4F] text-white' : 'bg-white text-[#1A5CD8] hover:bg-blue-50'}`}>
            {titulo}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,200px),1fr))] justify-items-center gap-3">
        {postales.mensajes.map((frase,i) => (
          <svg key={i} role="img" aria-label={marco ? `Postal ${i+1} de Luna. ${frase}` : 'Reverso de Camino al Cielo'}
            className="w-full max-w-96 shadow-md" viewBox={`0 0 ${w} ${h}`}>
            <image href={[dorado,marmol,reverso][vista]} width={w} height={h} preserveAspectRatio="none" />
            {marco && <g textAnchor="middle">
              <rect x={marco.x} y={marco.y} width={marco.w} height={marco.h} rx={marco.radio}
                fill={i===0 ? '#246D68' : '#35587E'} />
              <Huella x={w/2} y={marco.y+marco.h*.39} s={2.8} fill="#fff" rot={i===0 ? -12 : 12} />
              <text x={w/2} y={marco.y+marco.h*.74} fill="#fff" fontWeight="800" fontSize="24">Foto {i+1}</text>
              <g fontFamily="Georgia,serif" fontStyle="italic" fill="#815C2E">
                <text x={marco.nombre.x} y={marco.nombre.y} fontSize="26">Luna</text>
                <text x={marco.frase.x} y={marco.frase.y} fontSize="16">{frase}</text>
              </g>
            </g>}
          </svg>
        ))}
      </div>
      <figcaption aria-live="polite" className="text-center text-xs text-slate-600">
        {marco ? 'Vista de ejemplo. El fondo de cada pedido se elige en la cola.' : 'Las dos postales comparten el mismo reverso.'}
      </figcaption>
    </figure>
  )
}

function DisenoImpreso({ pieza, abrirCola, sucio }) {
  const postal = pieza==='postales'
  return (
    <section className="studio-card grid min-w-0 items-center gap-6 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      {postal ? <MuestraPostales /> : (
        <figure className="grid justify-items-center gap-4 rounded-2xl bg-[#EFF8F6] p-5">
          <div className="w-full max-w-[304px] shadow-md"><MuestraAfiche /></div>
          <figcaption className="text-center text-xs text-slate-600">Los números identifican los espacios del afiche.</figcaption>
        </figure>
      )}
      <div className="max-w-xl space-y-5 text-sm leading-6 text-slate-700">
        <div>
          <h2 className="font-serif text-2xl text-[#0B1D4F]">{postal ? 'Postales personalizadas' : 'Afiche de huella'}</h2>
          <p className="mt-2">{postal
            ? 'El Curador compara el encuadre y el detalle de cada foto para equilibrar la pareja. Cada postal lleva una foto, el nombre de la ficha y una frase.'
            : 'El nombre de la ficha encabeza el afiche. El Curador compara cómo encaja cada foto y cuánto detalle conserva en los seis espacios de la plantilla, desde el centro de la huella hasta los cuatro dedos y el corazón.'}</p>
        </div>
        <div>
          <h3 className="flex items-center gap-2 font-bold text-[#0B1D4F]"><SlidersHorizontal size={16} /> En la prueba</h3>
          <p className="mt-1">El informe explica la selección. El equipo puede intercambiar o repetir fotos, corregir el encuadre y ajustar la luz, la nitidez y el color. Orbit conserva la selección manual.{postal && ' La pareja puede llevar fondo dorado o de mármol.'}</p>
        </div>
        <div>
          <h3 className="flex items-center gap-2 font-bold text-[#0B1D4F]"><Printer size={16} /> Al imprimir</h3>
          <p className="mt-1">{postal
            ? 'Una pareja por fila, hasta cuatro filas por hoja A3. Imprime al 100 % a doble cara y gira por el borde largo.'
            : 'Usa papel de 29,7 × 43 cm en vertical. Imprime al 100 % y desactiva el ajuste a la página.'}</p>
        </div>
        <Button type="button" className="min-h-11" disabled={sucio} onClick={abrirCola}>
          {postal ? 'Ver postales en la cola' : 'Ver afiches en la cola'} <ArrowRight size={16} />
        </Button>
      </div>
    </section>
  )
}

export default function Disenos({ valor, piezas, onGuardar, pieza, irA, soloLectura = false }) {
  const [borrador, setBorrador] = useState(valor)
  useEffect(() => setBorrador(valor), [valor, soloLectura])
  const [vista, setVista] = useState('portada')
  const [guias, setGuias] = useState(false)
  const [mascota, setMascota] = useState('Luna')

  const d = borrador.photobook
  const set = (k, v) => setBorrador(b => ({ ...b, photobook: { ...b.photobook, [k]: v } }))
  const cambios = JSON.stringify(borrador) !== JSON.stringify(valor)
  const sucio = !soloLectura && cambios
  const fmt = FORMATOS.find(f => f.clave === d.formato) || FORMATOS[0]
  const fotos = piezas.find(p => p.clave === 'photobook')?.fotos
  const interiores = Math.max(1, d.paginas - 2)
  const seleccion = piezas.find(p => p.clave === pieza && p.etapa === 'disponible')?.clave || 'photobook'

  return (
    <div className={soloLectura ? 'space-y-5' : 'space-y-5 pb-16 xl:pb-0'}>
      {seleccion === 'photobook' && <aside className="studio-card p-5">
        <h2 className="font-serif text-xl text-[#0B1D4F]">Photobooks oficiales</h2>
        <p className="mt-1 text-sm text-gray-700">En Cola, Orbit genera Mi fotoaventura, Pasaporte de aventuras y Luz de bosque con las mismas 29 fotos.</p>
        {!soloLectura && <p className="mt-1 text-xs text-gray-500">Los controles de boceto de esta pantalla solo modifican la vista de prueba. Las tres plantillas de impresión mantienen sus colores, medidas y guías.</p>}
        <button type="button" onClick={() => irA('cola', 'photobook')} className="mt-3 cursor-pointer text-sm font-bold text-[#1A5CD8]">Ver photobooks en la cola →</button>
      </aside>}
      {/* Qué pieza se está diseñando */}
      <div className="flex flex-wrap items-center gap-2">
        {piezas.map(p => {
          const disponible = p.etapa === 'disponible'
          const activa = p.clave === seleccion
          return (
            <button type="button" key={p.clave} disabled={!disponible} aria-pressed={activa}
              onClick={() => irA('disenos',p.clave)}
              className={`inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-bold ${activa
                ? 'bg-[#0B1D4F] text-white shadow' : disponible ? 'cursor-pointer bg-white text-[#1A5CD8]' : 'cursor-not-allowed border border-dashed border-gray-300 bg-white/60 text-gray-400'}`}>
              {p.clave === 'photobook' && <BookOpen size={14} />}{p.nombre}{!disponible && <span className="font-semibold">{p.etapa === 'arte' ? ' · ver en Cola' : ' · pronto'}</span>}
            </button>
          )
        })}
      </div>

      {soloLectura && (seleccion === 'photobook' || seleccion === 'altar') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50 px-4 py-3 text-[13px] text-blue-950">
          <p>Explora los estilos en la vista previa. Los cambios son temporales y no se aplican a los pedidos.</p>
          {cambios && <button type="button" onClick={() => setBorrador(valor)}
            className="min-h-10 cursor-pointer rounded-lg px-2 font-bold text-[#174daa] hover:bg-blue-100">Restablecer vista previa</button>}
        </div>
      )}
      {['postales','afiche'].includes(seleccion) ? <DisenoImpreso pieza={seleccion} abrirCola={() => irA('cola', seleccion)} sucio={sucio} /> :
      seleccion === 'pin' ? <DisenoPin abrirCola={() => irA('cola','pin')} sucio={sucio} /> :
      seleccion === 'memopet' ? <DisenoMemopet abrirCola={() => irA('cola', 'memopet')} sucio={sucio} /> :
      seleccion === 'altar' ? <DisenoAltar estilo={borrador.altar.estilo} soloLectura={soloLectura}
        cambiar={estilo => setBorrador(b => ({...b,altar:{...b.altar,estilo}}))}
        abrirCola={() => irA('cola','altar')} sucio={sucio} /> :
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)]">
        {/* ── Controles ── */}
        {/* En pantallas anchas los controles ruedan dentro de su columna y la
            vista previa se queda quieta al lado: `sticky` no sirve aquí porque
            el armazón de Orbit tiene overflow propio. */}
        <div className="space-y-4 xl:max-h-[calc(100vh-270px)] xl:min-h-[460px] xl:overflow-y-auto xl:pb-2 xl:pr-2">
          <Bloque titulo="Estilo" nota="El ambiente general del libro.">
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Estilo">
              {ESTILOS.map(e => (
                <button type="button" key={e.clave} role="radio" aria-checked={d.estilo === e.clave}
                  onClick={() => set('estilo', e.clave)} className={marco(d.estilo === e.clave) + ' p-2.5'}>
                  {d.estilo === e.clave && <Marca />}
                  <div className="grid place-items-center overflow-hidden rounded-xl bg-[#EEF2F9] px-3 py-3" aria-hidden>
                    <div className="w-full max-w-[150px]">
                      <VistaLibro diseno={{ ...d, estilo: e.clave, formato: 'cuadrado_20', con_fechas: false }} mascota={mascota} />
                    </div>
                  </div>
                  <div className="mt-2 px-1 text-[13px] font-bold text-[#0B1D4F]">{e.nombre}</div>
                  <div className="px-1 pb-1 text-[11px] leading-snug text-gray-500">{e.nota}</div>
                </button>
              ))}
            </div>
          </Bloque>

          <Bloque titulo="Colores y letra">
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Paleta">
              {PALETAS.map(p => (
                <button type="button" key={p.clave} role="radio" aria-checked={d.paleta === p.clave}
                  onClick={() => set('paleta', p.clave)}
                  className={`flex cursor-pointer items-center gap-2 rounded-full border-2 py-1 pl-1 pr-3 text-[12px] font-bold ${d.paleta === p.clave ? 'border-[#1A5CD8] bg-[#F4F7FF] text-[#0B1D4F]' : 'border-gray-100 text-gray-600 hover:border-[#C0D0F0]'}`}>
                  <span aria-hidden className="h-7 w-7 rounded-full" style={{
                    background: `conic-gradient(${p.acento} 0 33%, ${p.detalle} 0 66%, ${p.foto[0]} 0)`,
                    boxShadow: `inset 0 0 0 2px #fff, 0 0 0 1px ${p.tinta}22`,
                  }} />
                  {p.nombre}
                </button>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tipografía">
              {TIPOGRAFIAS.map(t => (
                <button type="button" key={t.clave} role="radio" aria-checked={d.tipografia === t.clave}
                  onClick={() => set('tipografia', t.clave)} className={marco(d.tipografia === t.clave) + ' px-3 py-2.5'}>
                  <div className="truncate text-[22px] leading-tight text-[#0B1D4F]" style={{ fontFamily: t.titulo, fontStyle: t.cursiva ? 'italic' : 'normal', fontWeight: t.peso }}>
                    {mascota.trim() || 'Luna'}
                  </div>
                  <div className="mt-0.5 text-[11px] font-semibold text-gray-500">{t.nombre}</div>
                </button>
              ))}
            </div>
          </Bloque>

          <Bloque titulo="Tamaño y páginas">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Formato">
              {FORMATOS.map(f => {
                const k = 26 / Math.max(f.ancho, f.alto)
                return (
                  <button type="button" key={f.clave} role="radio" aria-checked={d.formato === f.clave}
                    onClick={() => set('formato', f.clave)} className={marco(d.formato === f.clave) + ' flex items-center gap-3 px-3 py-2.5'}>
                    <span className="grid h-8 w-8 shrink-0 place-items-center" aria-hidden>
                      <span className="rounded-[3px] border-2 border-[#1A5CD8] bg-white" style={{ width: f.ancho * k, height: f.alto * k }} />
                    </span>
                    <span className="text-[12px] font-bold leading-tight text-gray-800">{f.nombre}<span className="font-semibold text-gray-400"> cm</span></span>
                  </button>
                )
              })}
            </div>
            <label className="mt-4 block">
              <span className="flex items-baseline justify-between">
                <span className="text-[11.5px] font-bold text-gray-600">Páginas</span>
                <span className="text-[18px] font-extrabold tabular text-[#0B1D4F]">{d.paginas}</span>
              </span>
              <input type="range" className="studio-rango" min={16} max={48} step={4} value={d.paginas}
                onChange={e => set('paginas', Number(e.target.value))} />
              <span className="flex justify-between text-[10.5px] font-semibold text-gray-400"><span>16</span><span>48</span></span>
            </label>
            {fotos ? (
              <p className="mt-2 rounded-xl bg-[#F4F7FF] px-3 py-2 text-[12px] text-[#2A4A8C]">
                El catálogo pide <strong>{fotos} fotos</strong>: salen unas <strong>{(fotos / interiores).toFixed(1).replace('.', ',')}</strong> por página interior.
              </p>
            ) : null}
          </Bloque>

          <Bloque titulo="Portada y detalles">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-bold text-gray-600">Frase bajo el nombre</span>
              <input type="text" value={d.subtitulo} maxLength={40} onChange={e => set('subtitulo', e.target.value)}
                className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-[13px] text-gray-900 focus:border-[#1A5CD8] focus:outline-none focus:ring-2 focus:ring-[#1A5CD8]/15" />
            </label>
            <ul className="mt-3 divide-y divide-gray-100">
              {[
                ['con_fechas', 'Años de vida en la portada'],
                ['con_dedicatoria', 'Página de dedicatoria al abrir'],
                ['con_huellas', 'Huellitas decorativas'],
              ].map(([k, texto]) => (
                <li key={k} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="text-[13px] font-semibold text-gray-700">{texto}</span>
                  <Interruptor activo={!!d[k]} onChange={v => set(k, v)} etiqueta={texto} />
                </li>
              ))}
            </ul>
          </Bloque>

          <Bloque titulo="Imprenta" nota="Lo que usa Preprensa para exportar el archivo.">
            <div className="grid grid-cols-3 gap-2.5">
              <Numero etiqueta="Sangrado" unidad="mm" min={0} max={10} valor={d.sangrado_mm} onChange={v => set('sangrado_mm', v)} />
              <Numero etiqueta="Margen" unidad="mm" min={4} max={30} valor={d.margen_mm} onChange={v => set('margen_mm', v)} />
              <label className="block">
                <span className="mb-1 block text-[11.5px] font-bold text-gray-600">Resolución</span>
                <select value={d.dpi} onChange={e => set('dpi', Number(e.target.value))}
                  className="h-10 w-full cursor-pointer rounded-xl border border-gray-200 bg-white px-2.5 text-[13px] font-bold text-gray-900 focus:border-[#1A5CD8] focus:outline-none">
                  {[150, 300, 600].map(n => <option key={n} value={n}>{n} dpi</option>)}
                </select>
              </label>
            </div>
          </Bloque>
        </div>

        {/* ── Vista previa ── (en móvil va primero: se ve lo que se está cambiando) */}
        <div className="order-first xl:order-none">
          <section className="studio-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-3">
              <div className="toggle-tabs" role="tablist" aria-label="Página de la vista previa">
                {VISTAS.map(([k, t]) => (
                  <button type="button" key={k} role="tab" aria-selected={vista === k} onClick={() => setVista(k)}
                    className={`toggle-tab whitespace-nowrap ${vista === k ? 'active' : ''}`}>{t}</button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-[12px] font-bold text-gray-600">
                <Ruler size={14} /> Guías
                <Interruptor activo={guias} onChange={setGuias} etiqueta="Mostrar guías de imprenta" />
              </label>
            </div>

            <div className="grid place-items-center px-6 py-10 md:px-12"
              style={{ background: 'radial-gradient(120% 90% at 50% 0%, #F4F7FF 0%, #E6ECF8 100%)', minHeight: 380 }}>
              <div className="w-full" style={{ maxWidth: fmt.ancho > fmt.alto ? 660 : fmt.ancho === fmt.alto ? 560 : 430 }}>
                <VistaLibro diseno={d} vista={vista} mascota={mascota} guias={guias} />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-5 py-3">
              <label className="flex items-center gap-2 text-[12px] font-semibold text-gray-500">
                Nombre de prueba
                <input type="text" value={mascota} maxLength={18} onChange={e => setMascota(e.target.value)}
                  className="h-9 w-32 rounded-lg border border-gray-200 px-2.5 text-[13px] font-bold text-gray-900 focus:border-[#1A5CD8] focus:outline-none" />
              </label>
              {guias ? (
                <span className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] font-semibold text-gray-500">
                  <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t border-dashed border-[#E11D74]" /> Sangrado {d.sangrado_mm} mm</span>
                  <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t border-dashed border-[#0891B2]" /> Margen {d.margen_mm} mm</span>
                </span>
              ) : (
                <span className="text-[11.5px] text-gray-400">Vista de ejemplo · las fotos reales entran cuando se conecte el motor</span>
              )}
            </div>
          </section>
        </div>
      </div>

      }
      {!soloLectura && <BarraGuardar sucio={sucio} onDescartar={() => setBorrador(valor)} onGuardar={() => onGuardar(borrador)} />}
    </div>
  )
}
