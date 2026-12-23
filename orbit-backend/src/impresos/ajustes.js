import sharp from 'sharp'

// Muestra acotada del encuadre final. La luz y el color se miden antes del
// retoque para que una corrección nunca oculte una alerta de la foto recibida.
function medir(data, { width, height, channels }) {
  const dx = Math.ceil(width / 256), dy = Math.ceil(height / 256)
  let n = 0, luz = 0, croma = 0, altas = 0, bajas = 0, saturados = 0, sombras = 0, pico = 0
  for (let y = Math.floor(dy / 2); y < height; y += dy) {
    for (let x = Math.floor(dx / 2); x < width; x += dx) {
      const i = (y * width + x) * channels
      const r = data[i], g = channels < 3 ? r : data[i+1], b = channels < 3 ? r : data[i+2]
      const max = Math.max(r, g, b)
      const luma = .213 * r + .715 * g + .072 * b
      luz += luma
      pico = Math.max(pico, max)
      // Contar solo sombras con señal aprovechable. También detecta las
      // fotos a contraluz en las que el promedio queda dominado por el fondo.
      sombras += suave((luma-6)/25) * suave((88-luma)/52) * suave((225-max)/80)
      croma += max - Math.min(r, g, b)
      if (max >= 238) saturados++
      if (luma >= 249) altas++
      if (luma <= 6) bajas++
      n++
    }
  }
  return { luz: luz/n, croma: croma/n, altas: altas/n, bajas: bajas/n, saturados: saturados/n,
    sombras: sombras/n, pico }
}

// El óvalo se expresa sobre el recorte orientado que va al papel. Ponderar
// más el centro evita que el fondo, una ventana o las orejas falseen la luz.
function medirRostro(data, { width, height, channels }, cara) {
  if (!cara || ![cara.x, cara.y, cara.rx, cara.ry].every(v => Number.isFinite(v) && v >= 0 && v <= 1) ||
      !cara.rx || !cara.ry) return null
  const cx = cara.x * width, cy = cara.y * height, rx = cara.rx * width, ry = cara.ry * height
  const dx = Math.max(1, Math.ceil(rx / 96)), dy = Math.max(1, Math.ceil(ry / 96))
  let luz = 0, negros = 0, peso = 0
  for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(height, cy + ry); y += dy) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(width, cx + rx); x += dx) {
      const p = 1 - ((x+.5-cx)/rx)**2 - ((y+.5-cy)/ry)**2
      if (p <= 0) continue
      const i = (y * width + x) * channels
      const luma = .213 * data[i] + .715 * data[i+1] + .072 * data[i+2]
      luz += p * luma
      if (luma <= 6) negros += p
      peso += p
    }
  }
  return peso >= 12 ? { luz: luz/peso, negros: negros/peso, cx, cy, rx, ry } : null
}

function suave(t) {
  t = Math.max(0, Math.min(1, t))
  return t*t*(3-2*t)
}

// Aclarar los tonos medios de la cara y difuminar el cambio hacia fuera.
// La curva mantiene negros y luces. Usar el mismo factor para R, G y B
// preserva el tono del pelaje y limita la subida por el canal más brillante.
function levantarSombras(data, {width, height, channels}, intensidad, cara) {
  const {cx, cy, rx, ry} = cara || {cx:width/2, cy:height/2, rx:width, ry:height}
  const curva = Float32Array.from({length:256}, (_, v) =>
    intensidad * suave((v-6)/70) * suave((225-v)/149) / Math.max(1,v))
  for (let y = Math.max(0, Math.floor(cy - 2*ry)); y < Math.min(height, cy + 2*ry); y++) {
    const dy = ((y+.5-cy)/ry)**2
    for (let x = Math.max(0, Math.floor(cx - 2*rx)); x < Math.min(width, cx + 2*rx); x++) {
      const d2 = dy + ((x+.5-cx)/rx)**2
      if (d2 >= 4) continue
      const i = (y * width + x) * channels
      const max = Math.max(data[i], data[i+1], data[i+2])
      const ganancia = 1 + curva[max] * (cara ? suave((4-d2)/3.5) : 1)
      for (let c=0; c<3; c++) data[i+c] = Math.round(data[i+c] * ganancia)
    }
  }
}

// La entrada es un pipeline Sharp ya orientado, con fondo, recorte y tamaño de
// impresión. No se vuelve a comprimir la foto hasta codificar el JPG del PDF.
export async function ajustarFoto(pipeline, ajustes = {}, rostro) {
  if (!ajustes || typeof ajustes !== 'object' || Array.isArray(ajustes)) {
    throw new TypeError('Revisa los ajustes de la foto.')
  }
  const { auto = true, brillo = 0, color = 0, nitidez = 0 } = ajustes
  if (typeof auto !== 'boolean' || ![brillo, color, nitidez].every(v => Number.isInteger(v) && Math.abs(v) <= 100) || nitidez < 0) {
    throw new RangeError('Revisa los ajustes de luz, color y nitidez.')
  }

  // stats() sobre el pipeline leería el original, incluidos los bordes descartados.
  let { data, info } = await pipeline.clone().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  // greyscale() fuerza un único canal incluso en una salida raw sRGB.
  // Expandirlo una vez para que cada muestra corresponda a un solo píxel.
  if (info.channels < 3) {
    const rgb = await sharp(data, {raw:info}).toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
    data = rgb.data
    info = rgb.info
  }
  const { luz, croma, altas, bajas, saturados, sombras, pico } = medir(data, info)
  const cara = medirRostro(data, info, rostro)
  const avisos = []
  if (bajas > .25 || luz < 35) avisos.push('Foto muy oscura. Revisa el detalle en las sombras.')
  if (altas > .25 || luz > 220) avisos.push('Foto muy clara. Revisa el detalle en las luces.')

  // Límites de luz del altar. Proteger las altas luces y respetar grises
  // y colores ya intensos, en particular las marcas naturales del pelaje.
  let luzAuto = 100
  // Sin localización fiable, limitar el retoque a una curva más tenue
  // que solo actúa cuando hay suficientes píxeles oscuros recuperables.
  const rescate = auto && (cara ? Math.min(38, 116-cara.luz) : 22*suave((sombras-.05)/.24))
  if (rescate >= 2) levantarSombras(data, info, rescate, cara)
  if (auto && !cara && luz < 105 && pico <= 210) luzAuto += Math.min(13, Math.round((105 - luz) / 3.5))
  if (auto && luz > 177 && altas < .02 && (cara ? cara.luz > 150 : rescate < 2)) {
    luzAuto -= Math.min(6, Math.round((luz - 177) / 5.4))
  }
  const colorAuto = auto && croma >= 6 && croma < 60 && saturados < .02 ? 104 : 100
  const informe = {
    auto, avisos,
    ...(!cara && rescate >= 2 ? {sombras:true} : {}),
    brillo: Math.round(luzAuto * (1 + brillo * .003)),
    color: Math.round(colorAuto * (1 + color / 100)),
    nitidez: nitidez || (auto ? ((cara?.luz ?? luz) < 60 ? 20 : 40) : 0),
  }
  const { width, height, channels } = info
  const foto = sharp(data, { raw: { width, height, channels } })
  if (informe.brillo !== 100 || informe.color !== 100) {
    foto.modulate({ brightness: informe.brillo / 100, saturation: informe.color / 100 })
  }
  if (informe.nitidez) {
    // Enfoque en luminancia. Menor ganancia en zonas planas y halos limitados.
    const factor = informe.nitidez / 40
    foto.sharpen({ sigma: .8, m1: .3 * factor, m2: .65 * factor, x1: 2, y2: 5 * factor, y3: 8 * factor })
  }
  if (cara) {
    // Medir la copia tras todos los ajustes, incluidos los manuales. Reusar
    // los píxeles resultantes para no procesar dos veces ni recomprimir.
    const copia = await foto.raw().toBuffer()
    const final = medirRostro(copia, info, rostro)
    const antes = Math.round(cara.luz), despues = Math.round(final.luz)
    informe.luzRostro = { antes, despues, corregida: rescate >= 2 && despues >= antes+2 }
    if (final.luz < 60 || final.negros > .2) avisos.push('Rostro muy oscuro. Revisa los ojos y el detalle del pelaje.')
    return { foto: sharp(copia, {raw:{width,height,channels}}), informe }
  }
  return { foto, informe }
}
