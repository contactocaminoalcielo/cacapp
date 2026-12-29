// Un mismo lienzo para la revisión y para el PDF. El proveedor nunca escribe
// el nombre ni la dedicatoria. Coordenadas de diseño en milésimas del ancho.
const formatos = { cojin: [210, 297], cristal: [110, 160] }
const ancho = 1000
const pixeles = mm => Math.round(mm * 300 / 25.4)
const playfair = new URL('../../orbit-backend/pdf/fonts/PlayfairDisplay-italic.woff2', import.meta.url)
const fuentes = new Map()

async function cargarFuente(tipo) {
  if (!Object.hasOwn(formatos, tipo)) throw new Error('Formato de impresión desconocido.')
  if (!fuentes.has(tipo)) {
    const fuente = tipo === 'cojin'
      ? new FontFace('ArtePacifico', 'url(/fonts/pacifico-latin-400-normal.woff2)')
      : new FontFace('ArtePlayfair', `url("${playfair}")`, { style: 'italic', weight: '400 900' })
    fuentes.set(tipo, fuente.load().then(f => document.fonts.add(f)))
  }
  try {
    await fuentes.get(tipo)
  } catch {
    fuentes.delete(tipo)
    throw new Error('No se pudo cargar la tipografía de impresión. Revisa tu conexión y vuelve a intentarlo.')
  }
}

// Reservar la caja de tinta real, incluidos acentos, ascendentes y remates
// en cursiva. El avance de texto por sí solo no incluye los voladizos.
function medir(ctx, texto) {
  const m = ctx.measureText(texto)
  return {
    texto, ancho: m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
    centro: (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2,
    arriba: m.actualBoundingBoxAscent, abajo: m.actualBoundingBoxDescent,
  }
}

function envolver(ctx, texto, limite) {
  const lineas = []
  for (const parrafo of texto.split('\n')) {
    let linea = ''
    for (const palabra of parrafo.match(/\S+\s*/gu) || []) {
      const candidata = linea + palabra
      if (linea && medir(ctx, candidata).ancho > limite) {
        lineas.push(linea.trimEnd())
        linea = palabra
      } else linea = candidata
    }
    lineas.push(linea.trimEnd())
  }
  return lineas
}

function encajar(ctx, texto, fuente, anchoMax, altoMax, max, min, multilinea) {
  for (let px = max; px >= min; px--) {
    ctx.font = fuente(px)
    const renglones = multilinea ? envolver(ctx, texto, anchoMax) : [texto]
    const lineas = renglones.map(t => medir(ctx, t))
    const arriba = Math.max(...lineas.map(l => l.arriba))
    const abajo = Math.max(...lineas.map(l => l.abajo))
    const paso = Math.max(1.27 * px, arriba + abajo + .12 * px)
    const alto = arriba + abajo + (lineas.length - 1) * paso
    const ancho = Math.max(...lineas.map(l => l.ancho))
    if (ancho <= anchoMax && alto <= altoMax) return {
      alto, ancho, dibujar(c, y, contorno = false, centro = 500) {
        c.font = fuente(px)
        lineas.forEach((l, i) => {
          const x = centro - l.centro, base = y + arriba + paso * i
          if (contorno) c.strokeText(l.texto, x, base)
          c.fillText(l.texto, x, base)
        })
      },
    }
  }
}

async function componerTextos({ tipo, nombre, dedicatoria = '' }) {
  await cargarFuente(tipo)
  const ctx = document.createElement('canvas').getContext('2d')
  if (!nombre?.trim() || /[\r\n]/.test(nombre) || nombre.length > 80) {
    throw new Error('Escribe el nombre de la mascota en una línea de hasta 80 caracteres.')
  }
  const firma = tipo === 'cojin'
    ? px => `${px}px ArtePacifico, cursive`
    : px => `italic 700 ${px}px ArtePlayfair, serif`
  const w = tipo === 'cojin' ? 602 : 742
  const h = tipo === 'cojin' ? 123 : 96
  const titulo = encajar(ctx, nombre, firma, w, h, 136, 40, false)
    || encajar(ctx, nombre, firma, w, h, 46, 23, true)
  if (!titulo) throw new Error('El nombre no cabe de forma legible. Revisa la escritura antes de continuar.')
  if (tipo !== 'cristal' || !dedicatoria?.trim()) return { titulo }
  const texto = dedicatoria.trim().replace(/\r\n?/g, '\n')
  const mensaje = texto.length <= 600 && encajar(ctx, texto,
    px => `italic 600 ${px}px ArtePlayfair, serif`, 875, 355, 35, 23, true)
  if (!mensaje) {
    throw new Error('La dedicatoria no cabe de forma legible. Revisa su extensión, palabras largas o saltos de línea.')
  }
  return { titulo, mensaje }
}

// También se comprueba antes de solicitar una edición de pago.
export async function validarTextosArte(datos) {
  await componerTextos(datos)
}

function gradiente(c, y, alto, ...colores) {
  const g = c.createLinearGradient(0, y, 0, y + alto)
  colores.forEach((color, i) => g.addColorStop(i / (colores.length - 1), color))
  return g
}

function pintar(c, d, fondo, borde, grosor) {
  const trazo = new Path2D(d)
  if (fondo) {
    c.fillStyle = fondo
    c.fill(trazo)
  }
  if (borde) {
    c.lineWidth = grosor
    c.strokeStyle = borde
    c.stroke(trazo)
  }
}

function huella(c, x, y, tam, color, angulo = 0) {
  c.save()
  c.translate(x, y)
  c.rotate(angulo)
  c.scale(tam / 100, tam / 100)
  c.fillStyle = color
  for (const lado of [-1, 1]) {
    c.beginPath()
    c.ellipse(16 * lado, -28, 12, 17, .23 * lado, 0, 2 * Math.PI)
    c.fill()
    c.beginPath()
    c.ellipse(38 * lado, -5, 10, 15, .4 * lado, 0, 2 * Math.PI)
    c.fill()
  }
  pintar(c, 'M-31 15 Q0 -32 31 15 C48 42 28 49 10 41 Q0 37 -10 41 C-28 49 -48 42 -31 15Z', color)
  c.restore()
}

const corazon = 'M0 -27 C-28 -63 -77 -23 -35 13 L0 45 L35 13 C77 -23 28 -63 0 -27Z'
const oro = ['#f39309', '#fff7ba', '#ffa700', '#ffdd72', '#b95500']

function lazo(c, floral) {
  c.save()
  c.translate(500, floral ? 1146 : 1168)
  const [oscuro, medio, luz] = floral
    ? ['#901243', '#fa4483', '#ffc9df'] : ['#581700', '#b05127', '#ffc397']
  const saten = gradiente(c, -56, 114, medio, luz, medio, oscuro, medio)
  for (const lado of [-1, 1]) {
    c.save()
    c.scale(lado, 1)
    pintar(c, 'M18 20 C75 28 105 70 182 69 L137 90 L149 122 Q55 108 18 20Z',
      gradiente(c, 33, 95, oscuro, medio, luz, medio), oscuro, 2)
    pintar(c, 'M20 15 C145 -96 208 -59 175 47 Q162 88 20 24Z', saten, oscuro, 2)
    pintar(c, 'M23 20 Q161 -4 175 47 Q160 78 23 20Z', oscuro, luz, 2)
    pintar(c, 'M50 1 Q134 -58 159 -38 Q144 -51 50 1', luz)
    c.restore()
  }
  const metal = gradiente(c, -32, 122, ...oro)
  if (floral) {
    pintar(c, 'M-31 -8 Q-31 -46 0 -40 Q31 -46 31 -8 L26 20 Q0 36 -26 20Z', saten, oscuro, 2)
    pintar(c, 'M-9 36 A12 12 0 1 1 9 36 M-12 94 A13 13 0 1 0 12 94', metal, '#b65706', 3)
    pintar(c, 'M-57 93 Q-42 76 -41 62 C-36 18 36 18 41 62 Q42 76 57 93Z',
      gradiente(c, 32, 63, ...oro), '#bb6112', 3)
    huella(c, 0, 63, 44, '#833611')
  } else {
    c.translate(0, -8)
    c.scale(1.73, 1.73)
    pintar(c, corazon, gradiente(c, -40, 85, ...oro), '#a54e00', 2)
    c.scale(.81, .81)
    pintar(c, corazon, gradiente(c, -42, 80, medio, oscuro), '#ffe9a9', 2)
    huella(c, 0, -4, 47, '#fff9e7')
  }
  c.restore()
}

function cojin(c, foto, floral, { titulo }) {
  const k = 944 / Math.max(foto.width, foto.height)
  c.drawImage(foto, 500 - foto.width * k / 2, 1074 - foto.height * k, foto.width * k, foto.height * k)
  c.save()
  c.translate(500, 1020)
  for (const lado of [-1, 1]) {
    c.save()
    c.scale(lado, 1)
    pintar(c, 'M0 68 L321 17 Q390 82 350 215 Q262 147 103 175 L0 173Z',
      floral ? gradiente(c, 65, 150, '#8c094a', '#f5357c', '#ffafcb', '#ec1c68')
        : gradiente(c, 72, 146, '#581700', '#b05127', '#eb975e', '#762607'),
      floral ? '#ea4b8d' : gradiente(c, 150, 72, ...oro), 6)
    c.restore()
  }
  const placa = 'M-302 -92 Q-390 -158 -446 -86 Q-484 -39 -447 0 Q-484 45 -446 88 Q-391 150 -302 92 Q0 74 302 92 Q390 150 446 88 Q484 45 447 0 Q484 -39 446 -86 Q390 -158 302 -92 Q0 -114 -302 -92Z'
  const borde = gradiente(c, -118, 236, ...oro)
  pintar(c, placa, '#fffae8', floral ? '#d18a54' : '#b95c00', 21)
  pintar(c, placa, null, floral ? '#ffdfbd' : borde, 18)
  pintar(c, placa, gradiente(c, -118, 236, '#fbd79d', '#fffdfa', '#fff8ed', '#fff0d9', '#f4bd78'), '#fffff2', 4)
  if (floral) {
    c.save()
    c.scale(.97, .87)
    c.setLineDash([13, 11])
    pintar(c, placa, null, '#eb5993', 4)
    c.restore()
  }
  for (const lado of [-1, 1]) {
    huella(c, 366 * lado, 0, 92, gradiente(c, -50, 100, '#c16b25', '#5b1a03'), .32 * lado)
  }
  c.fillStyle = gradiente(c, -62, 112, '#4a1200', '#bb6320', '#692405', '#451403')
  c.strokeStyle = '#fff'
  c.lineWidth = 8
  c.shadowColor = '#7a290052'
  c.shadowBlur = 7
  c.shadowOffsetY = 6
  titulo.dibujar(c, -titulo.alto / 2 - 5, true, 0)
  c.restore()
  lazo(c, floral)
}

function cristal(c, foto, alto, { titulo, mensaje }) {
  // Ajuste proporcional completo. Al cambiar de relación de aspecto, sólo se
  // prolongan los píxeles del borde hacia fuera, sin sacrificar cola u orejas.
  const k = Math.min(ancho / foto.width, alto / foto.height)
  const w = foto.width * k, h = foto.height * k, x = (ancho - w) / 2, y = (alto - h) / 2
  c.filter = 'grayscale(1)'
  if (x > 0) {
    c.drawImage(foto, 0, 0, 1, foto.height, 0, 0, x + 1, alto)
    c.drawImage(foto, foto.width - 1, 0, 1, foto.height, x + w - 1, 0, x + 1, alto)
  }
  if (y > 0) {
    c.drawImage(foto, 0, 0, foto.width, 1, 0, 0, ancho, y + 1)
    c.drawImage(foto, 0, foto.height - 1, foto.width, 1, 0, y + h - 1, ancho, y + 1)
  }
  c.drawImage(foto, x, y, w, h)
  c.filter = 'none'
  const pie = alto - 75
  const yMensaje = pie - 43 - (mensaje?.alto || 0)
  const yTitulo = (mensaje ? yMensaje - 72 : pie - 64) - titulo.alto
  c.fillStyle = gradiente(c, yTitulo - 192, 288, '#0000', '#0005', '#000b', '#000d')
  c.fillRect(0, yTitulo - 192, ancho, alto - yTitulo + 192)
  const blanco = '#fff'
  c.fillStyle = blanco
  c.strokeStyle = blanco
  c.lineWidth = 1.4
  titulo.dibujar(c, yTitulo, true)
  const separador = yTitulo + titulo.alto + 36
  for (const lado of [-1, 1]) {
    huella(c, 500 + lado * (titulo.ancho / 2 + 52), yTitulo + titulo.alto / 2, 49, blanco, .1 * lado)
    c.save()
    c.translate(500, separador)
    c.scale(lado, 1)
    pintar(c, 'M44 -2 L242 0 L44 2Z', blanco)
    if (mensaje) {
      c.translate(0, pie - separador)
      pintar(c, 'M38 -2 L220 0 L38 2Z', blanco)
    }
    c.restore()
  }
  c.save()
  c.translate(500, separador)
  c.scale(.5, .5)
  pintar(c, corazon, null, blanco, 5)
  huella(c, 0, -4, 42, blanco)
  c.restore()
  if (mensaje) {
    mensaje.dibujar(c, yMensaje)
    huella(c, 500, pie, 40, blanco)
  }
}

export async function componerArte({ tipo, estilo, nombre, dedicatoria, imagen }) {
  const textos = await componerTextos({ tipo, nombre, dedicatoria })
  const canvas = document.createElement('canvas')
  const [w, h] = formatos[tipo]
  canvas.width = pixeles(w)
  canvas.height = pixeles(h)
  const c = canvas.getContext('2d', { alpha: false })
  c.fillStyle = '#fff'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.scale(canvas.width / ancho, canvas.width / ancho)
  c.lineJoin = c.lineCap = 'round'
  c.imageSmoothingQuality = 'high'
  const foto = new Image()
  foto.src = URL.createObjectURL(imagen)
  try {
    await foto.decode()
    if (tipo === 'cojin') cojin(c, foto, estilo === 'floral', textos)
    else cristal(c, foto, canvas.height * ancho / canvas.width, textos)
  } finally {
    URL.revokeObjectURL(foto.src)
  }
  return canvas
}

export async function descargarArte(canvas, { tipo, nombre }) {
  const [w, h] = formatos[tipo]
  if (canvas.width !== pixeles(w) || canvas.height !== pixeles(h)) {
    throw new Error('La vista previa no corresponde al tamaño de impresión. Vuelve a abrir la versión.')
  }
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', orientation: 'portrait', format: [w, h] })
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('No se pudo preparar la imagen para impresión.')
  pdf.addImage(new Uint8Array(await png.arrayBuffer()), 'PNG', 0, 0, w, h, undefined, 'FAST')
  pdf.save(`${tipo}-${nombre.replace(/[^\p{L}\p{M}\p{N} -]/gu, '_')}.pdf`)
}
