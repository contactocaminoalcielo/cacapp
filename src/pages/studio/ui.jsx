// Piezas de interfaz propias del Studio: interruptor, dial, avatar de agente
// y las ilustraciones. Todo dibujado en SVG/CSS — sin imágenes que cargar.
import { Minus, Plus } from 'lucide-react'
import { ALTO, ANCHO, CORAZON } from '../../../orbit-backend/src/memopet-geometria.js'
import { afiche } from '../../../orbit-backend/pdf/impresos/plantillas.json'

// ─── Interruptor ─────────────────────────────────────────────────────────────
export function Interruptor({ activo, onChange, etiqueta, color = '#1A5CD8', disabled = false }) {
  return (
    <button
      type="button" role="switch" aria-checked={activo} aria-label={etiqueta} disabled={disabled}
      onClick={() => onChange(!activo)}
      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      style={{ backgroundColor: activo ? color : '#CBD5E1', transition: 'background-color .2s ease' }}
    >
      <span
        className="inline-block h-5 w-5 rounded-full bg-white shadow"
        style={{ transform: `translateX(${activo ? 22 : 2}px)`, transition: 'transform .2s cubic-bezier(.3,1.4,.5,1)' }}
      />
    </button>
  )
}

// ─── Dial ────────────────────────────────────────────────────────────────────
// Arco de 270° con − y + a los lados. El número del centro es el ajuste; las
// dos leyendas de abajo dicen qué significa cada extremo, que es lo que de
// verdad ayuda a decidir.
const R = 46
const C = 2 * Math.PI * R
const ARCO = C * 0.75

export function Dial({ valor, onChange, etiqueta, bajo, alto, color = '#1A5CD8', disabled = false }) {
  const v = Math.max(0, Math.min(100, valor ?? 0))
  const mover = d => onChange(Math.max(0, Math.min(100, v + d)))
  const boton = 'grid h-8 w-8 place-items-center rounded-lg text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-95'
  return (
    <div className="mx-auto max-w-[250px] select-none">
      <div className="flex items-center justify-center gap-2">
        <button type="button" className={boton} style={{ background: '#94A3B8' }} disabled={disabled || v <= 0}
          onClick={() => mover(-10)} aria-label={`Bajar ${etiqueta}`}><Minus size={15} /></button>

        <div className="relative" role="meter" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={etiqueta}>
          <svg width="116" height="116" viewBox="0 0 116 116" aria-hidden>
            <g transform="rotate(135 58 58)" fill="none" strokeLinecap="round" strokeWidth="9">
              <circle cx="58" cy="58" r={R} stroke="#EEF2F7" strokeDasharray={`${ARCO} ${C}`} />
              <circle cx="58" cy="58" r={R} stroke={color} strokeDasharray={`${ARCO * v / 100} ${C}`}
                style={{ transition: 'stroke-dasharray .35s cubic-bezier(.4,0,.2,1)' }} />
            </g>
            <circle cx="58" cy="58" r="33" fill="#fff" style={{ filter: 'drop-shadow(0 3px 8px rgba(11,29,79,.10))' }} />
          </svg>
          <div className="absolute inset-0 grid place-items-center">
            <span className="text-[22px] font-extrabold tabular text-[#0B1D4F] leading-none">{v}<span className="text-[11px] font-bold text-gray-400">%</span></span>
          </div>
        </div>

        <button type="button" className={boton} style={{ background: color }} disabled={disabled || v >= 100}
          onClick={() => mover(10)} aria-label={`Subir ${etiqueta}`}><Plus size={15} /></button>
      </div>
      <div className="mt-1 text-center text-[12px] font-bold text-gray-800">{etiqueta}</div>
      <div className="mt-0.5 flex justify-between gap-3 text-[10.5px] leading-tight text-gray-500">
        <span>{bajo}</span><span className="text-right">{alto}</span>
      </div>
    </div>
  )
}

// ─── Avatar de agente ────────────────────────────────────────────────────────
export function AvatarAgente({ agente, activo, size = 44 }) {
  const Icono = agente.icono
  return (
    <span className="relative inline-grid shrink-0 place-items-center rounded-full"
      style={{
        width: size, height: size,
        background: activo ? `linear-gradient(140deg, ${agente.color}, ${agente.color}CC)` : agente.suave,
        color: activo ? '#fff' : agente.color,
        boxShadow: activo ? `0 6px 16px ${agente.color}40` : 'none',
        transition: 'background .25s ease, box-shadow .25s ease',
      }}>
      <Icono size={Math.round(size * 0.44)} strokeWidth={2} />
      <span aria-hidden className="absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-white"
        style={{ width: size * 0.28, height: size * 0.28, background: activo ? '#10B981' : '#CBD5E1' }} />
    </span>
  )
}

export function Etiqueta({ children, tono = 'gris' }) {
  const tonos = {
    gris:  'bg-gray-100 text-gray-600',
    azul:  'bg-[#EEF3FF] text-[#1A5CD8]',
    oro:   'bg-[#FFF6D6] text-[#8A6100]',
    verde: 'bg-emerald-50 text-emerald-700',
    ambar: 'bg-amber-50 text-amber-800',
  }
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${tonos[tono]}`}>{children}</span>
}

// ─── Ilustraciones ───────────────────────────────────────────────────────────
// Huella: cuatro dedos y la almohadilla. Se reutiliza en todas las escenas.
export function Huella({ x = 0, y = 0, s = 1, fill = '#F5C842', rot = 0, opacity = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`} fill={fill} opacity={opacity}>
      <ellipse cx="0" cy="4" rx="6.2" ry="5" />
      <ellipse cx="-7" cy="-3.5" rx="2.5" ry="3.2" transform="rotate(-18 -7 -3.5)" />
      <ellipse cx="-2.5" cy="-7.5" rx="2.5" ry="3.3" />
      <ellipse cx="2.8" cy="-7.5" rx="2.5" ry="3.3" />
      <ellipse cx="7.2" cy="-3.5" rx="2.5" ry="3.2" transform="rotate(18 7.2 -3.5)" />
    </g>
  )
}

/** El libro abierto del encabezado, con su órbita. */
export function ArteHero() {
  return (
    <svg viewBox="0 0 300 220" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="st-hoja" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" /><stop offset="1" stopColor="#DCE8FF" />
        </linearGradient>
        <linearGradient id="st-foto" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8FB4F5" /><stop offset="1" stopColor="#4D86E8" />
        </linearGradient>
        <linearGradient id="st-foto2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FBE08A" /><stop offset="1" stopColor="#F5C842" />
        </linearGradient>
      </defs>

      {/* Órbitas */}
      <g fill="none" stroke="rgba(255,255,255,.22)">
        <ellipse cx="150" cy="112" rx="138" ry="58" transform="rotate(-14 150 112)" strokeDasharray="2 7" strokeLinecap="round" strokeWidth="1.6" />
        <ellipse cx="150" cy="112" rx="104" ry="92" transform="rotate(20 150 112)" strokeWidth="1" opacity=".55" />
      </g>
      <g className="studio-orbita" style={{ transformOrigin: '150px 112px' }}>
        <circle cx="286" cy="98" r="5" fill="#F5C842" />
        <circle cx="286" cy="98" r="10" fill="#F5C842" opacity=".25" />
      </g>
      <g className="studio-orbita studio-orbita--lenta" style={{ transformOrigin: '150px 112px' }}>
        <circle cx="52" cy="60" r="3.2" fill="#fff" opacity=".9" />
      </g>

      {/* Libro */}
      <g className="studio-flota">
        <path d="M40 176 Q150 196 260 176 L260 184 Q150 204 40 184 Z" fill="#0B1D4F" opacity=".35" />
        <path d="M150 64 Q98 46 44 58 L44 172 Q98 160 150 178 Z" fill="url(#st-hoja)" />
        <path d="M150 64 Q202 46 256 58 L256 172 Q202 160 150 178 Z" fill="url(#st-hoja)" />
        <path d="M150 64 L150 178" stroke="#B9CBEE" strokeWidth="1.5" />
        <path d="M150 64 Q160 60 172 56 L172 168 Q160 172 150 178 Z" fill="#0B1D4F" opacity=".06" />

        {/* Página izquierda: una foto grande + texto */}
        <g transform="rotate(-4 97 106)">
          <rect x="60" y="72" width="74" height="60" rx="5" fill="#fff" />
          <rect x="64" y="76" width="66" height="46" rx="3" fill="url(#st-foto)" />
          <Huella x="97" y="100" s="1.35" fill="#fff" opacity=".9" />
        </g>
        <rect x="64" y="142" width="52" height="4" rx="2" fill="#B9CBEE" />
        <rect x="64" y="151" width="34" height="4" rx="2" fill="#D5E1F7" />

        {/* Página derecha: mosaico */}
        <rect x="166" y="70" width="38" height="38" rx="4" fill="url(#st-foto2)" />
        <rect x="209" y="72" width="34" height="26" rx="4" fill="#C9DAF8" />
        <rect x="209" y="103" width="34" height="40" rx="4" fill="url(#st-foto)" opacity=".8" />
        <rect x="166" y="113" width="38" height="30" rx="4" fill="#DCE8FF" />
        <rect x="166" y="151" width="46" height="4" rx="2" fill="#B9CBEE" />
      </g>

      {/* Chispas */}
      <g fill="#F5C842">
        <path d="M248 34 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" className="studio-chispa" />
        <path d="M36 150 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" className="studio-chispa studio-chispa--b" opacity=".8" />
      </g>
      <Huella x="268" y="160" s="1" fill="#F5C842" rot="24" opacity=".7" />
      <Huella x="284" y="138" s=".7" fill="#F5C842" rot="30" opacity=".45" />
    </svg>
  )
}

// La silueta y la posición de cada número siguen los espacios del PDF.
export function MuestraAfiche({ miniatura = false, color = '#166860' }) {
  const { w, h, marco, fotos, frase, nombre } = afiche
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={miniatura ? 'h-full w-full' : 'h-auto w-full'}
      aria-hidden={miniatura} role="img" aria-label="Afiche de ejemplo con cinco fotos en la huella y una en el corazón">
      <rect width={w} height={h} fill="#fff" />
      <rect x={marco.x} y={marco.y} width={marco.w} height={marco.h} fill="none"
        stroke={miniatura ? color : afiche.color} strokeWidth={marco.grosor} />
      <g textAnchor="middle" fontWeight="900" fill={afiche.color}>
        <text x={nombre.x} y={nombre.y} fontSize={nombre.size}>Luna</text>
        {fotos.map((f,i) => (
          <g key={f.id}>
            <path d={f.borde} fill={f.color} />
            <path d={f.clip} fill={i===5 ? '#B74954' : color} />
            {!miniatura && <text x={f.x+f.w/2} y={f.y+f.h*.56} dominantBaseline="central"
              fill="#fff" fontSize={Math.min(80,f.w*.44)}>{i+1}</text>}
          </g>
        ))}
        <text x={frase.x} y={frase.y} fontSize={frase.size}>{frase.texto}</text>
      </g>
    </svg>
  )
}

/** Miniatura de cada pieza. `c` = color principal, `s` = su versión suave. */
export function ArtePieza({ pieza, c = '#1A5CD8', s = '#DBEAFE' }) {
  const marco = { viewBox: '0 0 160 104', className: 'h-full w-full', 'aria-hidden': true }
  if (pieza === 'photobook') return (
    <svg {...marco}>
      <ellipse cx="80" cy="92" rx="56" ry="5" fill="#0B1D4F" opacity=".08" />
      <path d="M80 26 Q54 16 26 22 L26 82 Q54 76 80 86 Z" fill="#fff" stroke={s} strokeWidth="1.5" />
      <path d="M80 26 Q106 16 134 22 L134 82 Q106 76 80 86 Z" fill="#fff" stroke={s} strokeWidth="1.5" />
      <rect x="34" y="30" width="38" height="28" rx="3" fill={c} opacity=".85" transform="rotate(-3 53 44)" />
      <Huella x="53" y="45" s=".85" fill="#fff" rot="-3" />
      <rect x="36" y="65" width="28" height="3" rx="1.5" fill={s} />
      <rect x="88" y="28" width="18" height="18" rx="3" fill="#F5C842" />
      <rect x="110" y="29" width="16" height="13" rx="3" fill={s} />
      <rect x="110" y="46" width="16" height="22" rx="3" fill={c} opacity=".55" />
      <rect x="88" y="50" width="18" height="18" rx="3" fill={s} />
    </svg>
  )
  if (pieza === 'altar') return (
    <svg {...marco}>
      <rect x="22" y="78" width="116" height="7" rx="3.5" fill={c} opacity=".9" />
      <rect x="30" y="85" width="6" height="10" rx="2" fill={c} opacity=".5" />
      <rect x="124" y="85" width="6" height="10" rx="2" fill={c} opacity=".5" />
      {/* marco con foto */}
      <rect x="60" y="24" width="40" height="52" rx="5" fill="#fff" stroke={c} strokeWidth="2.5" />
      <rect x="66" y="30" width="28" height="34" rx="3" fill={s} />
      <Huella x="80" y="48" s=".9" fill={c} />
      {/* vela */}
      <rect x="112" y="54" width="12" height="24" rx="3" fill="#fff" stroke={s} strokeWidth="1.5" />
      <path d="M118 40 q5 7 0 12 q-5 -5 0 -12z" fill="#F5C842" className="studio-llama" style={{ transformOrigin: '118px 52px' }} />
      {/* planta */}
      <path d="M34 78 l3 -16 h12 l3 16z" fill="#F5C842" opacity=".9" />
      <path d="M43 62 q-10 -8 -6 -20 q8 6 6 20z M43 62 q10 -6 8 -18 q-9 4 -8 18z" fill="#4C9A6A" />
    </svg>
  )
  if (pieza === 'memopet') return (
    <svg {...marco}>
      <ellipse cx="80" cy="92" rx="48" ry="5" fill="#0B1D4F" opacity=".08" />
      <g transform={`translate(80 49) scale(1.16) translate(${-ANCHO/2} ${-ALTO/2})`}>
        <path d={CORAZON} fill={s} stroke={c} strokeWidth="8" />
        <path d={CORAZON} fill={s} stroke="#fff" strokeWidth="4" />
        <Huella x={ANCHO/2} y={ALTO/2 - 2} s="1.35" fill={c} />
      </g>
    </svg>
  )
  if (pieza === 'pin') return (
    <svg {...marco}>
      <ellipse cx="80" cy="94" rx="37" ry="4" fill="#0B1D4F" opacity=".08" />
      <circle cx="80" cy="49" r="41" fill={s} />
      <circle cx="80" cy="49" r="37" fill={c} stroke="white" strokeWidth="2" />
      <Huella x="80" y="40" s="1.6" fill={s} rot="-10" />
      <text x="80" y="74" fontSize="18" fontWeight="bold" fontStyle="italic" fontFamily="Georgia,serif"
        fill="white" stroke="#132333" strokeWidth="2" paintOrder="stroke" textAnchor="middle">Luna</text>
    </svg>
  )
  if (pieza === 'afiche') return <MuestraAfiche miniatura color={c} />
  if (pieza === 'postales') return (
    <svg {...marco}>
      <ellipse cx="80" cy="92" rx="52" ry="4.5" fill="#0B1D4F" opacity=".07" />
      <g transform="rotate(-9 80 54)">
        <rect x="34" y="22" width="92" height="62" rx="6" fill="#fff" stroke={s} strokeWidth="1.5" />
        <rect x="40" y="28" width="80" height="50" rx="3" fill={s} />
      </g>
      <g transform="rotate(6 80 54)">
        <rect x="34" y="22" width="92" height="62" rx="6" fill="#fff" stroke={s} strokeWidth="1.5" />
        <rect x="46" y="29" width="68" height="40" rx="7" fill={c} opacity=".85" />
        <Huella x="80" y="50" s="1.15" fill="#fff" />
        <rect x="67" y="72" width="26" height="3" rx="1.5" fill={c} />
        <rect x="54" y="77" width="52" height="2" rx="1" fill={s} />
      </g>
    </svg>
  )
  if (pieza === 'portarretrato') return (
    <svg {...marco}>
      <ellipse cx="82" cy="93" rx="46" ry="4.5" fill="#0B1D4F" opacity=".08" />
      <path d="M104 30 l22 60 h-10 l-16 -44z" fill={c} opacity=".35" />
      <rect x="42" y="14" width="64" height="78" rx="7" fill="#fff" stroke={c} strokeWidth="3" />
      <rect x="50" y="22" width="48" height="50" rx="4" fill={s} />
      <circle cx="74" cy="42" r="10" fill={c} opacity=".85" />
      <path d="M56 72 q18 -22 36 0z" fill={c} opacity=".85" />
      <rect x="56" y="78" width="36" height="3" rx="1.5" fill={s} />
      <rect x="62" y="84" width="24" height="3" rx="1.5" fill="#F5C842" />
      <path d="M46 20 l14 0 l-14 14z" fill="#fff" opacity=".7" />
    </svg>
  )
  return (
    <svg {...marco}>
      <rect x="40" y="22" width="80" height="62" rx="8" fill="#fff" stroke={s} strokeWidth="2" />
      <rect x="48" y="30" width="64" height="46" rx="4" fill={s} />
      <path d="M48 70 l20 -20 14 14 10 -8 20 18 v2 h-64z" fill={c} opacity=".7" />
      <circle cx="98" cy="42" r="6" fill="#F5C842" />
    </svg>
  )
}
