// Altar de vida. El único contenido variable es la fotografía, el nombre y la fecha.
import { readFileSync } from 'node:fs'
import { calcularEncuadre } from '../altar-foto.js'
import { renderPdf } from '../pdf.js'
import { esc, fechaLarga, FUENTES_CSS } from '../pdf-recursos.js'
import { puestoReverso } from '../cedula-arte.js'

export const ESTILO_INICIAL = 'azahar'

const mesAnio = new Intl.DateTimeFormat('es-CO', { month:'long', year:'numeric', timeZone:'UTC' })
export function mesAnioAltar(fecha) {
  const dia = new Date(fecha + 'T12:00:00Z')
  return Number.isFinite(+dia) ? mesAnio.format(dia) : null
}

function fechaAltar({fecha, fechaCompleta}) {
  return fechaCompleta ? fechaLarga(fecha) : mesAnioAltar(fecha)
}

// Rectángulos de recorte de Altar.ai, en puntos desde la esquina superior izquierda.
export const PUESTOS = [[88.060,24.597,337.211,188.094], [86.726,198.261,335.516,359.927]]
const fondos = new Map()
function fondo(nombre) {
  if (!fondos.has(nombre)) {
    const png = readFileSync(new URL(`../../pdf/altar/${nombre}.png`, import.meta.url))
    fondos.set(nombre, 'data:image/png;base64,' + png.toString('base64'))
  }
  return fondos.get(nombre)
}

// Ramitas, luz y huella vectoriales. Sin fuentes ni recursos remotos.
function rama(x, y, giro, escala) {
  return `<g transform="translate(${x} ${y}) rotate(${giro}) scale(${escala})">
    <path d="M0 0Q56 -53 64 -178" stroke="#69825e" fill="none" stroke-width="2.2"/>
    ${[[19,-26,-70],[31,-44,42],[43,-69,-54],[51,-94,46],[57,-117,-42],[61,-142,36],[63,-160,-4]].map(([a,b,r],i) =>
      `<g transform="translate(${a} ${b}) rotate(${r}) scale(${1.08-i*.06})">
       <path d="M0 0Q-25 -27 0 -61Q23 -29 0 0" fill="${['#769579','#9db499','#527e66'][i%3]}" opacity=".9"/>
       <path d="M0 0Q-3 -21 0 -49" stroke="#f8f5db" stroke-width="1.2" fill="none"/></g>`).join('')}
  </g>`
}
const adorno = `<svg viewBox="0 0 880 576" class="ornamento" xmlns="http://www.w3.org/2000/svg">
  <g fill="#b68b41" transform="translate(640 163)">
    <ellipse cx="-11" cy="-12" rx="8" ry="12" transform="rotate(-12 -11 -12)"/>
    <ellipse cx="11" cy="-12" rx="8" ry="12" transform="rotate(12 11 -12)"/>
    <ellipse cx="-28" cy="1" rx="7" ry="10" transform="rotate(-24 -28 1)"/>
    <ellipse cx="28" cy="1" rx="7" ry="10" transform="rotate(24 28 1)"/>
    <path d="M-20 14 Q0 -18 20 14 C32 34 9 26 0 25 C-9 26 -32 34 -20 14"/>
    ${Array.from({length:15},(_,i)=>`<path d="M0 -43v-${i%2?14:6}" transform="rotate(${(i-7)*12})" stroke="#b68b41" stroke-width="2" stroke-linecap="round"/>`).join('')}
  </g>
  <g fill="#ad8039"><path d="M532 323 H618 M662 323 H748" stroke="#bd995c" stroke-width="1.6"/>
    <path d="M640 311Q642 321 652 323Q642 325 640 335Q638 325 628 323Q638 321 640 311"/>
    <circle cx="627" cy="323" r="2"/><circle cx="653" cy="323" r="2"/>
  </g>
  ${rama(7,579,1,1.06)}${rama(3,582,58,.81)}${rama(879,579,-40,.82)}${rama(872,587,-83,.96)}
  <g fill="#c39c52"><circle cx="84" cy="454" r="6"/><circle cx="99" cy="462" r="4"/>
  <circle cx="72" cy="469" r="4"/><circle cx="799" cy="489" r="6"/><circle cx="787" cy="475" r="4"/></g>
</svg>`

const estrella = `<path d="M0 -14 Q1.2 -2.2 11 0Q1.4 1.8 0 14 Q-1.5 2 -11 0 Q-1.6 -1.6 0 -14Z"/>`
const azahar = `<svg class="ornamento" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 576"
    fill="#b18940" stroke-linecap="round">
  <path class="filete" d="M70 126 Q135 29 245 30 Q355 29 420 126" fill="none" stroke="#b18940" stroke-width="1.35"/>
  <g transform="translate(640 157) scale(1.04)">
    <g transform="scale(1.03)">
      <ellipse cx="-10" cy="-13" rx="7.6" ry="11.3" transform="rotate(-13 -10 -13)"/>
      <ellipse cx="10" cy="-13" rx="7.6" ry="11.3" transform="rotate(13 10 -13)"/>
      <ellipse cx="-26" cy="0" rx="7" ry="10" transform="rotate(-25 -26 0)"/>
      <ellipse cx="26" cy="0" rx="7" ry="10" transform="rotate(25 26 0)"/>
      <path d="M-20 13 C-14 5 -10 -5 0 -5 C10 -5 14 5 20 13 C28 24 18 32 7 28 Q0 25 -7 28 C-18 32 -28 24 -20 13Z"/>
    </g>
    ${Array.from({length:21},(_,i) => `<g transform="rotate(${9*i-90})">${i%2
      ? '<circle cy="-47" r="1.85"/>'
      : `<path d="M0 -44v-${i%4 ? 9.9 : 18}" stroke="#b18940" stroke-width="1.9"/>`}</g>`).join('')}
    <g transform="translate(-65 -16) scale(.5)">${estrella}</g>
    <g transform="translate(65 -16) scale(.5)">${estrella}</g>
  </g>
  <g transform="translate(640 323)">
    <path d="M-26 0H-106 M26 0H106" stroke="#b18940" stroke-width="1.6"/>
    <g transform="scale(.75)">${estrella}</g>
    <circle cx="-15" r="1.8"/><circle cx="15" r="1.8"/>
  </g>
</svg>
<div class="flor izquierda"></div><div class="flor derecha"></div>`

const herbario = `<svg viewBox="0 0 880 576" class="ornamento" xmlns="http://www.w3.org/2000/svg">
  <g fill="none" stroke="#a58851" stroke-width="1.7">
    <path d="M469 30V546 M509 306H570"/>
    <g transform="translate(138 116) scale(.8)">
    <path d="M634 583Q750 538 810 390 M715 536Q692 501 701 453 M777 461Q808 453 842 459"/>
    ${[[683,559,-62],[704,545,65],[737,518,-32],[751,500,79],[775,463,-28],[807,399,16],[699,502,-58],[701,454,-14],[788,447,61],[828,458,101]].map(([x,y,r],i) =>
      `<g transform="translate(${x} ${y}) rotate(${r}) scale(${i<6 ? 1 : .72})">
        <path d="M0 0C-20 -16 -18 -50 5 -76C11 -53 26 -27 0 0Z" fill="${i%3===1 ? '#eff1e6' : '#f9f6ea'}"/>
        <path d="M0 0Q7 -29 5 -76 M3 -17L-9 -37 M5 -32L13 -46 M5 -43L-2 -60" stroke-width="1.2"/>
      </g>`).join('')}
    <circle cx="744" cy="468" r="6" fill="#b69c66"/><circle cx="732" cy="456" r="5"/>
    </g>
  </g></svg>`

const horizonte = `<svg viewBox="0 0 880 576" class="ornamento" xmlns="http://www.w3.org/2000/svg">
  <path d="M0 410H880" stroke="#aa864b" stroke-width="4"/>
  <path d="M76 479H161 M719 479H804" stroke="#aa864b" stroke-width="1.6"/>
  <path d="M177 468Q179 477 188 479Q179 481 177 490Q175 481 166 479Q175 477 177 468
     M703 468Q705 477 714 479Q705 481 703 490Q701 481 692 479Q701 477 703 468" fill="#aa864b"/>
</svg>`

function frente({ foto, nombre, fecha, fechaCompleta, estilo }) {
  const detalles = estilo === 'herbario' ? herbario + '<div class="leyenda">En memoria de</div>'
    : estilo === 'horizonte' ? horizonte : estilo === 'azahar' ? azahar : adorno
  return `<img class="base papel" src="${fondo('papel')}">
    <div class="arco"><img class="foto" ${foto ? `src="${foto}"` : ''}></div>
    ${detalles}
    <div class="nombre"><span>${esc(nombre)}</span></div>
    <div class="fecha">${esc(fechaAltar({fecha, fechaCompleta}))}</div>`
}

function tarjeta(i, contenido) {
  const [x,y,x1,y1] = PUESTOS[i]
  return `<div class="puesto" style="left:${x}pt;top:${y}pt;width:${x1-x}pt;height:${y1-y}pt">
    <div class="arte" style="transform:scale(${(x1-x)*4/3/880},${(y1-y)*4/3/576})">${contenido}</div></div>`
}

export function htmlAltar(datos) {
  const estilo = datos.estilo || ESTILO_INICIAL
  const arte = frente({...datos, estilo})
  const copia = datos.cantidad > 1 ? frente({...datos, estilo, foto:null}) : null
  let hojas = ''
  for (let n = 0; n < datos.cantidad; n += 2) {
    const indices = n + 1 < datos.cantidad ? [0,1] : [0]
    hojas += '<section>' + indices.map(i => tarjeta(i, n+i === 0 ? arte : copia)).join('') + '</section>'
    hojas += '<section>' + indices.map(i => {
      const j = puestoReverso(2, i)
      return tarjeta(j, `<img class="base" src="${fondo('reverso-'+j)}">`)
    }).join('') + '</section>'
  }
  return `<!doctype html><html lang="es"><meta charset="utf-8"><title>Altar de vida</title><style>
    ${FUENTES_CSS}
    @page{size:A4;margin:0} *{box-sizing:border-box} body{margin:0}
    section{width:210mm;height:296.5mm;position:relative;overflow:hidden;break-after:page}
    section:last-child{break-after:auto}
    .puesto,.arte,.base,.arco,.ornamento,.nombre,.fecha{position:absolute}
    .puesto{overflow:hidden}.arte{width:880px;height:576px;transform-origin:0 0}
    .base,.ornamento{inset:0;width:100%;height:100%}
    .arco{left:54px;top:48px;width:382px;height:480px;border-radius:195px 195px 12px 12px;
      outline:2px solid #bd995c;outline-offset:10px;overflow:hidden;background:#f8f6ed}
    .foto{display:block;width:100%;height:100%;object-fit:cover}
    .nombre,.fecha{left:454px;width:372px;text-align:center;white-space:nowrap;color:#1f493d}
    .nombre{top:194px;height:108px;line-height:1;display:flex;align-items:center;justify-content:center;
      font:italic 600 82px/1 'Playfair Display',serif}
    .fecha{top:359px;font:650 26px/1.3 Nunito,sans-serif;letter-spacing:.6px}
    .azahar section:nth-of-type(odd) .arte{background:#f4f6e9;overflow:hidden}
    .azahar .papel{opacity:.82}
    .azahar .arco{left:58px;top:52px;width:374px;height:474px;border-radius:190px 190px 14px 14px;outline-offset:6px}
    .azahar .nombre{font-size:90px}
    .azahar .fecha{font-size:25px;letter-spacing:.3px}
    /* El azahar ocupa el cuadrante superior izquierdo de la lámina botánica. */
    .flor{position:absolute;aspect-ratio:1;background:no-repeat 0 0/200% 200%;
      background-image:${estilo === 'azahar' ? `url('${fondo('flores')}')` : 'none'}}
    .flor.izquierda{width:293px;left:-9px;bottom:-7px}
    .flor.derecha{width:230px;right:-8px;bottom:-8px;transform:scaleX(-1)}
    .completa .filete{display:none}
    .azahar.completa .arco{z-index:1}
    .herbario .arte,.horizonte .arte{background:#fbf8ef}
    .herbario .papel{opacity:.24}
    .herbario .arco{left:30px;top:30px;width:420px;height:516px;outline:0;border-radius:0}
    .herbario .nombre,.herbario .fecha,.leyenda{position:absolute;left:506px;width:348px;text-align:left}
    .leyenda{top:124px;font:700 20px/1.4 Nunito;letter-spacing:4px;color:#667663;text-transform:uppercase}
    .herbario .nombre{top:165px;justify-content:flex-start;font:500 88px/1 'Playfair Display',serif}
    .herbario .fecha{top:337px;font:600 24px/1.3 Nunito;letter-spacing:.3px}
    .horizonte .papel{opacity:.32}
    .horizonte .arco{inset:0 0 auto;width:880px;height:410px;outline:0;border-radius:0}
    .horizonte .nombre,.horizonte .fecha{left:205px;width:470px}
    .horizonte .nombre{top:402px;font:italic 500 71px/1 'Playfair Display',serif}
    .horizonte .fecha{top:508px;font:650 23px/1.3 Nunito;letter-spacing:2px}
  </style><body class="${esc(estilo)}">${hojas}</body></html>`
}

// Se ejecuta dentro de Chromium, después de cargar fuentes e imágenes.
// Si el primer plano no cabe en el arco, mostrar la foto entera en un marco recto.
async function ajustar({ encuadre, nombre, fecha, cantidad }) {
  const fotos = [...document.querySelectorAll('.foto')]
  for (const img of fotos.slice(1)) img.src = fotos[0].src
  await Promise.all(Array.from(document.images, img => img.decode()))
  if (fotos.length !== cantidad || document.querySelectorAll('section').length !== Math.ceil(cantidad/2)*2 ||
      document.querySelectorAll('.base:not(.papel)').length !== cantidad ||
      [...document.querySelectorAll('.base')].some(img => img.naturalWidth < 1040) ||
      [...document.querySelectorAll('.nombre span')].some(el => el.textContent !== nombre) ||
      [...document.querySelectorAll('.fecha')].some(el => el.textContent !== fecha || el.scrollWidth > el.clientWidth))
    throw Error('PREPRENSA')
  const {naturalWidth:w, naturalHeight:h} = document.querySelector('.foto')
  const marco = document.querySelector('.arco')
  const mw = marco.offsetWidth, mh = marco.offsetHeight
  const {completa,x,y,zoom} = encuadre
  const primera = document.querySelector('.nombre span')
  const espacio = primera.parentElement.clientWidth - 24
  let px = parseFloat(getComputedStyle(primera).fontSize)
  while (primera.offsetWidth > espacio && px > 32) primera.style.fontSize = (--px)+'px'
  if (primera.offsetWidth > espacio) throw Error('NOMBRE_LARGO')
  for (const el of document.querySelectorAll('.nombre span')) el.style.fontSize = px+'px'
  if (completa) document.body.classList.add('completa')
  for (const img of document.querySelectorAll('.foto')) {
    if (completa) {
      img.parentElement.style.borderRadius = '0'
      img.style.objectFit = 'contain'
    } else {
      img.style.objectPosition = x+'% '+y+'%'
      img.style.transformOrigin = x+'% '+y+'%'
      img.style.transform = 'scale('+zoom+')'
    }
  }
  // Medida física del puesto mayor. Usar los píxeles originales, sin inflar la cifra.
  const ppp = Math.floor((completa ? Math.max : Math.min)(w/(mw/880*249.151/72),h/(mh/576*163.497/72))/zoom)
  return {ancho:w, alto:h, ppp, completa, tamano:px, encuadre}
}

export async function imprimirAltar(datos, encuadre = { completa:false }) {
  let medidas, prueba
  const pdf = await renderPdf({
    html: htmlAltar(datos), formato:'A4',
    preparar: async page => {
      await page.setViewport({width:810,height:1130,deviceScaleFactor:3})
      const dimensiones = await page.evaluate(async () => {
        const foto = document.querySelector('.foto')
        await foto.decode()
        return {w:foto.naturalWidth,h:foto.naturalHeight,mw:foto.parentElement.offsetWidth,mh:foto.parentElement.offsetHeight}
      })
      const ventana = calcularEncuadre(dimensiones,datos.estilo || ESTILO_INICIAL,encuadre)
      medidas = await page.evaluate(ajustar, {encuadre:ventana, nombre:datos.nombre,
        fecha:fechaAltar(datos), cantidad:datos.cantidad})
      const elemento = await page.$('.puesto')
      prueba = Buffer.from(await elemento.screenshot({type:'jpeg',quality:92}))
    },
  })
  return {pdf, prueba, medidas}
}
