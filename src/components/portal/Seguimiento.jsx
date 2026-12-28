// La piel de la LÍNEA DE TIEMPO (/#/recordatorios/CODIGO). David la pidió como una
// app moderna de seguimiento de pedidos, «con elementos de la funeraria» y sin que
// se vea hecha por IA (28-dic-2026).
//
// Los colores salen del LOGO, no de una paleta: el petróleo del trazo y el amarillo
// del halo. El amarillo nunca es texto (sobre blanco no se lee): es relleno, línea o
// aro. Dos cosas son solo de aquí: el halo sobre la foto y la caja de recuerdos de la
// que asoma su retrato. Lo demás se queda quieto.
import { useEffect } from 'react'
import afiche from '@/assets/recordatorios/afiche.webp'
import altar from '@/assets/recordatorios/altar.webp'
import bonsai from '@/assets/recordatorios/bonsai.webp'
import cenizario from '@/assets/recordatorios/cenizario.webp'
import cojin from '@/assets/recordatorios/cojin.webp'
import huella3d from '@/assets/recordatorios/huella3d.webp'
import memopet from '@/assets/recordatorios/memopet.webp'
import photobook from '@/assets/recordatorios/photobook.webp'
import placa from '@/assets/recordatorios/placa.webp'
import postal from '@/assets/recordatorios/postal.webp'

export const PETROLEO = '#053132'
export const HALO = '#F6E258'

const FUENTES = 'https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@500;600;700&family=Red+Hat+Text:wght@400;500;600&display=swap'

/** Las fuentes son de esta página: Orbit no las usa y no tiene por qué cargarlas. */
export function useFuentesSeguimiento() {
  useEffect(() => {
    if (document.getElementById('sg-fuentes')) return
    const l = document.createElement('link')
    l.id = 'sg-fuentes'; l.rel = 'stylesheet'; l.href = FUENTES
    document.head.appendChild(l)
  }, [])
}

// Contrastes sobre su fondo real: --gris 6.0:1 en la tarjeta y 6.8:1 en blanco;
// estados entre 5.2:1 y 7:1 sobre su píldora blanca.
export const ESTILOS_SEGUIMIENTO = `
.sg { --petroleo:${PETROLEO}; --halo:${HALO}; --tarjeta:#EFF3F2; --gris:#4E6061; --linea:#C6D1D0;
  min-height:100dvh; background:#fff; color:var(--petroleo);
  font-family:'Red Hat Text',system-ui,sans-serif; font-size:15px; line-height:1.45; }
.sg h1,.sg h2,.sg h3,.sg .sg-disp { font-family:'Red Hat Display',system-ui,sans-serif; letter-spacing:-.012em; }
.sg-ancho { width:100%; max-width:30rem; margin:0 auto; padding:22px 18px 128px; }
.sg-gris { color:var(--gris); }
.sg-foco:focus-visible { outline:3px solid var(--petroleo); outline-offset:3px; }

.sg-cab { display:flex; align-items:center; gap:14px; }
.sg-cab h1 { font-size:24px; font-weight:700; line-height:1.12; overflow-wrap:anywhere; }
.sg-redondo { width:48px; height:48px; border-radius:50%; background:var(--petroleo); color:#fff;
  display:grid; place-items:center; flex:none; }

.sg-tarjeta { position:relative; background:var(--tarjeta); border-radius:28px; padding:20px 20px 0; overflow:hidden; }
.sg-tarjeta h2 { font-size:23px; font-weight:700; line-height:1.15; }
.sg-pildora { flex:none; background:#fff; border-radius:99px; padding:6px 13px; font-size:13px; font-weight:600; white-space:nowrap; }

.sg-pasos { display:flex; align-items:center; margin:22px 0 0; }
.sg-paso { flex:none; width:20px; height:20px; border-radius:50%; display:grid; place-items:center; }
.sg-paso.hecha { background:var(--halo); }
.sg-paso.pendiente { border:2px solid var(--linea); background:#fff; width:16px; height:16px; }
.sg-paso.actual { width:50px; height:50px; background:#fff; border:3px solid var(--halo); box-shadow:0 6px 16px -6px rgba(5,49,50,.45); }
.sg-tramo { flex:1; min-width:5px; height:0; border-top:2px dashed var(--linea); margin:0 3px; }
.sg-tramo.hecha { border-top-style:solid; border-color:var(--halo); }

.sg-pie { display:flex; align-items:flex-end; justify-content:space-between; gap:6px; margin-top:14px; min-height:168px; }
.sg-pie dl { padding-bottom:22px; display:grid; gap:14px; min-width:0; }
.sg-pie dt { font-size:13px; color:var(--gris); }
.sg-pie dd { font-size:15.5px; font-weight:600; line-height:1.3; }
.sg-caja { flex:none; width:172px; margin:0 -14px -14px 0; }

.sg-receso { display:flex; gap:10px; align-items:flex-start; background:#fff; border-radius:16px; padding:11px 14px; margin-top:20px; font-size:14px; line-height:1.4; }
.sg-receso svg { flex:none; margin-top:1px; }
.sg-panel > div > .sg-receso { background:var(--tarjeta); margin-top:12px; }
.sg-promesa { display:flex; flex-direction:column; margin:-4px 0 14px; line-height:1.35; }
.sg-promesa strong { font-family:'Red Hat Display',system-ui,sans-serif; font-size:19px; font-weight:700; }
.sg-entrega { display:block; border-radius:18px; overflow:hidden; margin-top:18px; min-height:0; }
.sg-entrega img { display:block; width:100%; height:100%; max-height:240px; object-fit:cover; }
.sg-ruta .sg-entrega { margin-top:10px; max-width:240px; }

.sg-titulo { display:flex; align-items:center; justify-content:space-between; gap:12px; margin:30px 0 12px; }
.sg-titulo h2 { font-size:20px; font-weight:700; }
.sg-boton { background:var(--petroleo); color:#fff; border-radius:99px; min-height:44px; padding:0 19px; font-weight:600; font-size:14.5px; cursor:pointer; }

.sg-fila { display:flex; align-items:center; gap:13px; background:var(--tarjeta); border-radius:20px; padding:11px 13px 11px 11px; }
.sg-fila + .sg-fila { margin-top:9px; }
.sg-mini { flex:none; width:54px; height:54px; border-radius:50%; overflow:hidden; background:#fff; display:grid; place-items:center; }
.sg-mini img { width:100%; height:100%; object-fit:cover; }
.sg-fila h3 { font-size:16px; font-weight:600; line-height:1.25; overflow-wrap:anywhere; }
.sg-por_comenzar { color:var(--gris); } .sg-en_elaboracion { color:#7A5500; }
.sg-listo,.sg-entregado,.sg-en_proceso { color:#0A6A48; } .sg-en_camino { color:#0B5C8A; }

.sg-ruta { background:var(--tarjeta); border-radius:28px; padding:22px 20px 4px; }
.sg-ruta li { position:relative; display:flex; gap:14px; padding-bottom:16px; }
.sg-ruta li:not(:last-child)::before { content:''; position:absolute; left:18px; top:38px; bottom:0; border-left:2px dashed var(--linea); }
.sg-ruta li.hecha:not(:last-child)::before { border-left:2px solid var(--halo); }
.sg-punto { flex:none; width:38px; height:38px; border-radius:50%; display:grid; place-items:center; background:#fff; color:var(--gris); }
.sg-ruta .hecha .sg-punto { background:var(--halo); color:var(--petroleo); }
.sg-ruta .actual .sg-punto { background:var(--petroleo); color:var(--halo); }
.sg-ruta h3 { font-size:16px; font-weight:600; line-height:1.3; }
.sg-ruta .actual h3 { font-size:18px; font-weight:700; }
.sg-ruta .pendiente h3 { color:var(--gris); font-weight:500; }

.sg-barra { position:fixed; left:50%; bottom:max(16px,env(safe-area-inset-bottom)); transform:translateX(-50%); z-index:10;
  display:flex; gap:5px; padding:6px; border-radius:99px; background:var(--petroleo); box-shadow:0 16px 34px -12px rgba(5,49,50,.6); }
.sg-barra button { display:flex; align-items:center; justify-content:center; gap:8px; height:48px; min-width:48px; padding:0 13px;
  border-radius:99px; background:#fff; color:var(--petroleo); font-weight:600; font-size:15px; cursor:pointer; }
.sg-barra [aria-pressed=true] { background:var(--halo); padding:0 19px; }
.sg-barra .sg-foco:focus-visible { outline-color:#fff; outline-offset:-5px; box-shadow:0 0 0 3px var(--petroleo) inset; }

@media (max-width:1023px) { .sg-panel[data-activo=false] { display:none; } }
@media (min-width:1024px) {
  .sg-ancho { max-width:88rem; padding:24px 32px; }
  .sg-rejilla { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,.92fr) minmax(0,1.12fr); gap:22px; margin-top:18px; }
  .sg-rejilla.sin-lista { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .sg-panel { display:flex; flex-direction:column; min-height:0; }
  .sg-titulo { margin:0 0 10px; min-height:28px; }
  .sg-tarjeta { flex:1; display:flex; flex-direction:column; padding:26px 26px 0; }
  .sg-tarjeta h2 { font-size:26px; }
  .sg-tarjeta .sg-entrega { flex:0 1 220px; }
  .sg-pie { margin-top:auto; } .sg-caja { width:clamp(150px,18vw,270px); max-width:62%; }
  .sg-ruta { flex:1; display:flex; flex-direction:column; padding:18px 20px 6px; min-height:0; overflow-y:auto; }
  .sg-ruta li { flex:1 0 auto; padding-bottom:12px; } .sg-ruta li:last-child { flex:none; }
  .sg-lista { min-height:0; overflow-y:auto; }
  /* Muchos recordatorios: en dos columnas, con el estado debajo del nombre. */
  .sg-lista.densa { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; align-content:start; }
  .sg-lista.densa .sg-fila { margin:0; padding:8px 10px 8px 8px; border-radius:16px; gap:0 10px; display:grid;
    grid-template-columns:42px minmax(0,1fr); grid-template-rows:auto auto; align-content:center; }
  .sg-lista.densa .sg-mini { width:42px; height:42px; grid-row:span 2; align-self:center; }
  .sg-lista.densa h3 { font-size:14px; line-height:1.2; }
  .sg-lista.densa .sg-pildora { background:none; padding:0; justify-self:start; font-size:12.5px; }
  .sg-barra,.sg-solo-movil { display:none; }
}
/* En computador todo cabe en la pantalla, sin bajar (David, 28-dic-2026). Si la ventana es
   demasiado baja para eso, la página vuelve a crecer en vez de encimar las cosas. */
@media (min-width:1024px) and (min-height:560px) {
  .sg-ancho { height:100dvh; display:flex; flex-direction:column; overflow:hidden; }
  .sg-ancho > .sg-cab { flex:none; }
  .sg-ancho { justify-content:center; } .sg-rejilla { flex:0 1 660px; min-height:0; }
}
@media (min-width:1024px) and (max-height:700px) {
  .sg-ancho { padding-top:12px; padding-bottom:16px; } .sg-rejilla { margin-top:10px; }
  .sg-tarjeta { padding-top:20px; } .sg-pasos { margin-top:14px; } .sg-pie { min-height:150px; }
  .sg-punto { width:34px; height:34px; } .sg-ruta li:not(:last-child)::before { left:16px; top:34px; }
  .sg-ruta { padding-top:14px; } .sg-ruta li { padding-bottom:6px; } .sg-ruta h3 { font-size:15px; } .sg-ruta li > div { padding-top:4px; }
  .sg-lista.densa { gap:6px; } .sg-lista.densa .sg-fila { padding:5px 8px 5px 6px; }
}
@media (max-width:350px) { .sg-caja { width:140px; } .sg-fila { gap:10px; } }
@media (prefers-reduced-motion:no-preference) {
  .sg-retrato { animation:sg-asoma .9s cubic-bezier(.22,.8,.3,1) both .15s; }
  @keyframes sg-asoma { from { transform:translateY(46px); } }
}
`

/** La huella del logo de Orbit, en 24×24. */
export const Huella = ({ color = 'currentColor', ...p }) => (
  <g fill={color} {...p}>
    <ellipse cx="12" cy="16" rx="5" ry="4.1" />
    <ellipse cx="5.6" cy="11" rx="2.3" ry="2.9" /><ellipse cx="9.6" cy="7.6" rx="2.3" ry="3" />
    <ellipse cx="14.4" cy="7.6" rx="2.3" ry="3" /><ellipse cx="18.4" cy="11" rx="2.3" ry="2.9" />
  </g>
)

/** La moto del mensajero, con su caja. Misma firma que los íconos de lucide. */
export const Moto = ({ size = 24, strokeWidth = 2, ...p }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={strokeWidth}
    strokeLinecap="round" strokeLinejoin="round" {...p}>
    <circle cx="5.5" cy="18.5" r="2.5" /><circle cx="19" cy="18.5" r="2.5" />
    <path d="M13.5 4H16l3 12" /><path d="M8 18.5h5.5c.3-2.8 1.7-4.7 4.3-5.5" />
    <path d="M2.5 15.2c.6-1.5 1.7-2.2 3.3-2.2h5.7" /><rect x="2.5" y="4.5" width="6.5" height="5.5" rx="1" />
  </svg>
)

/** Su foto con el halo del logo encima. */
export function Retrato({ foto }) {
  return (
    <svg viewBox="0 0 72 82" width="68" height="78" className="shrink-0" aria-hidden="true">
      <defs><clipPath id="sg-ret"><circle cx="36" cy="49" r="31" /></clipPath></defs>
      <circle cx="36" cy="49" r="31" fill={PETROLEO} />
      {/* La huella queda debajo: si la foto no carga, no se ve un hueco. */}
      <Huella color={HALO} transform="translate(17 29) scale(1.6)" />
      {foto && <image href={foto} x="5" y="18" width="62" height="62" clipPath="url(#sg-ret)" preserveAspectRatio="xMidYMid slice" />}
      <ellipse cx="36" cy="8.5" rx="19" ry="5.6" fill="none" stroke={HALO} strokeWidth="4" />
    </svg>
  )
}

/**
 * La caja de recuerdos. Abierta con su retrato mientras se elabora y cuando ya llegó
 * a casa; cerrada y con su cinta cuando está lista y viaja.
 */
export function PlantaMemoria() {
  const hojas = [[100, 96, -52], [100, 96, 52], [100, 72, -38], [100, 72, 38], [100, 50, 0]]
  return (
    <svg viewBox="0 0 200 196" className="sg-caja" aria-hidden="true">
      <defs>
        <linearGradient id="sg-maceta" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#DDB584" /><stop offset="1" stopColor="#B98A55" /></linearGradient>
      </defs>
      <ellipse cx="100" cy="180" rx="74" ry="13" fill={PETROLEO} opacity=".12" />
      <path d="M100 120V46" stroke={PETROLEO} strokeWidth="4" strokeLinecap="round" />
      {hojas.map(([x, y, g], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${g})`}>
          <path d="M0 0C-17-13-15-36 0-48 15-36 17-13 0 0Z" fill={i % 2 ? '#2F7A5B' : '#0E5A4B'} />
          <path d="M0-3V-36" stroke="#fff" strokeWidth="1.4" opacity=".35" strokeLinecap="round" />
        </g>
      ))}
      <path d="M52 117 62 174a38 8 0 0 0 76 0L148 117Z" fill="url(#sg-maceta)" />
      <ellipse cx="100" cy="117" rx="48" ry="9.5" fill="#5B3F22" />
      <Huella color={PETROLEO} opacity=".82" transform="translate(82 134) scale(1.5)" />
    </svg>
  )
}

export function CajaRecuerdos({ foto, cerrada }) {
  return (
    <svg viewBox="0 0 200 196" className="sg-caja" aria-hidden="true">
      <defs>
        <linearGradient id="sg-izq" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#DDB584" /><stop offset="1" stopColor="#C99C67" /></linearGradient>
        <linearGradient id="sg-der" x1="1" y1="0" x2="0" y2="1"><stop stopColor="#BC8E59" /><stop offset="1" stopColor="#A67A48" /></linearGradient>
        <linearGradient id="sg-tapa" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#EFCFA2" /><stop offset="1" stopColor="#E0BA8A" /></linearGradient>
        <clipPath id="sg-foto"><rect x="66" y="21" width="68" height="74" rx="2" /></clipPath>
      </defs>
      <ellipse cx="100" cy="176" rx="92" ry="17" fill={PETROLEO} opacity=".12" />
      {cerrada ? (
        <>
          <path d="M100 58 184 88 100 121 16 88Z" fill="url(#sg-tapa)" />
          <path d="M47.5 76.7 68.5 69.2 152.5 100.4 131.5 108.600Z" fill={HALO} />
        </>
      ) : (
        <>
          <path d="M24 104 100 78 86 58 6 84Z" fill="#D2A671" /><path d="M176 104 100 78 114 58 194 84Z" fill="#C29560" />
          <path d="M100 78 176 104 100 134 24 104Z" fill="#6E4C28" />
          <g className="sg-retrato"><g transform="rotate(-5 100 70)">
            <rect x="58" y="13" width="84" height="112" rx="5" fill={PETROLEO} />
            <rect x="61.5" y="16.5" width="77" height="104" rx="3" fill="none" stroke={HALO} strokeWidth="1.5" />
            <rect x="66" y="21" width="68" height="74" rx="2" fill="#0E4A4B" />
            <Huella color={HALO} transform="translate(76 34) scale(2)" />
            {foto && <image href={foto} x="63" y="21" width="74" height="74" clipPath="url(#sg-foto)" preserveAspectRatio="xMidYMid slice" />}
          </g></g>
        </>
      )}
      {cerrada ? (
        <>
          <path d="M16 88 100 121 100 186 16 150Z" fill="url(#sg-izq)" /><path d="M184 88 100 121 100 186 184 150Z" fill="url(#sg-der)" />
          <path d="M131.5 108.6 152.5 100.4 152.5 163.5 131.5 172.500Z" fill="#DDC93F" />
          <Huella color={PETROLEO} opacity=".82" transform="matrix(1.7 .68 0 1.75 36 100)" />
        </>
      ) : (
        <>
          <path d="M24 104 100 134 100 188 24 154Z" fill="url(#sg-izq)" /><path d="M176 104 100 134 100 188 176 154Z" fill="url(#sg-der)" />
          <path d="M24 104 100 134 88 157 8 124Z" fill="#EBC797" /><path d="M176 104 100 134 112 157 192 124Z" fill="#D3A873" />
          <Huella color={PETROLEO} opacity=".82" transform="matrix(.98 .42 0 1 37 142)" />
        </>
      )}
    </svg>
  )
}

const FOTOS = [
  [/afiche/, afiche], [/altar/, altar], [/bons[aá]i/, bonsai], [/cenizario/, cenizario], [/coj[ií]n/, cojin],
  [/huella.*3d/, huella3d], [/memopet/, memopet], [/photobook/, photobook], [/placa/, placa], [/postal/, postal],
]
// Para los que todavía no tienen foto en el catálogo: un dibujo propio, 32×32.
const P = PETROLEO, H = HALO
const DIBUJOS = [
  [/l[aá]mpara/, <><path d="M9 14a7 7 0 0 1 14 0c0 4-2 5-2 8H11c0-3-2-4-2-8Z" fill={H} stroke={P} strokeWidth="1.8" /><rect x="8" y="23" width="16" height="4.5" rx="1.5" fill={P} /></>],
  [/llavero/, <><circle cx="16" cy="8" r="4.5" fill="none" stroke={P} strokeWidth="2.2" /><path d="M16 12v3" stroke={P} strokeWidth="2.2" /><rect x="9" y="15" width="14" height="13" rx="3.5" fill={H} stroke={P} strokeWidth="1.8" /><Huella color={P} transform="translate(10.5 16) scale(.46)" /></>],
  [/medall[oó]n/, <><path d="M9 3l7 11 7-11" fill="none" stroke={P} strokeWidth="2.2" /><circle cx="16" cy="20" r="8" fill={H} stroke={P} strokeWidth="1.8" /><Huella color={P} transform="translate(10 14) scale(.5)" /></>],
  [/pin\b/, <><path d="M16 27C7 21 5 16 6.5 11.5 8.3 7 14 7 16 11.5 18 7 23.7 7 25.5 11.5 27 16 25 21 16 27Z" fill={H} stroke={P} strokeWidth="1.8" /></>],
  [/planta|matera|eco/, <><path d="M16 18C16 11 11 8 6 8c0 6 4 10 10 10Z" fill={H} stroke={P} strokeWidth="1.8" /><path d="M16 15c0-6 4-9 9-9 0 6-3 9-9 9Z" fill={P} /><path d="M16 14v7" stroke={P} strokeWidth="1.8" /><path d="M9 20h14l-2 8H11Z" fill={P} /></>],
  [/cristal|portarretrato|cofre|retablo|c[eé]dula/, <><rect x="6" y="4" width="20" height="24" rx="2.5" fill={P} /><rect x="9" y="7" width="14" height="18" rx="1" fill={H} /><Huella color={P} transform="translate(9.5 9) scale(.54)" /></>],
]

/** La imagen de un recordatorio: su foto del catálogo, su dibujo o la huella. */
export function MiniRecordatorio({ nombre }) {
  const n = nombre.toLowerCase()
  const foto = FOTOS.find(([re]) => re.test(n))?.[1]
  return (
    <span className="sg-mini" aria-hidden="true">
      {foto ? <img src={foto} alt="" width="54" height="54" />
        : <svg viewBox="0 0 32 32" width="32" height="32">
            {DIBUJOS.find(([re]) => re.test(n))?.[1] || <Huella color={P} transform="translate(2 2) scale(1.17)" />}
          </svg>}
    </span>
  )
}
