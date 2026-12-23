import sharp from 'sharp'

// Muestra acotada del encuadre final. La luz y el color se miden antes del
// retoque para que una corrección nunca oculte una alerta de la foto recibida.
function medir(data, { width, height, channels }) {
  const dx = Math.ceil(width / 256), dy = Math.ceil(height / 256)
  let n = 0, luz = 0, croma = 0, altas = 0, bajas = 0, saturados = 0
  for (let y = Math.floor(dy / 2); y < height; y += dy) {
    for (let x = Math.floor(dx / 2); x < width; x += dx) {
      const i = (y * width + x) * channels
      const r = data[i], g = channels < 3 ? r : data[i+1], b = channels < 3 ? r : data[i+2]
      const max = Math.max(r, g, b)
      const luma = .213 * r + .715 * g + .072 * b
      luz += luma
      croma += max - Math.min(r, g, b)
      if (max >= 238) saturados++
      if (luma >= 249) altas++
      if (luma <= 6) bajas++
      n++
    }
  }
  return { luz: luz/n, croma: croma/n, altas: altas/n, bajas: bajas/n, saturados: saturados/n }
}

// La entrada es un pipeline Sharp ya orientado, con fondo, recorte y tamaño de
// impresión. No se vuelve a comprimir la foto hasta codificar el JPG del PDF.
export async function ajustarFoto(pipeline, ajustes = {}) {
  if (!ajustes || typeof ajustes !== 'object' || Array.isArray(ajustes)) {
    throw new TypeError('Revisa los ajustes de la foto.')
  }
  const { auto = true, brillo = 0, color = 0, nitidez = 0 } = ajustes
  if (typeof auto !== 'boolean' || ![brillo, color, nitidez].every(v => Number.isInteger(v) && Math.abs(v) <= 100) || nitidez < 0) {
    throw new RangeError('Revisa los ajustes de luz, color y nitidez.')
  }

  // stats() sobre el pipeline leería el original, incluidos los bordes descartados.
  const { data, info } = await pipeline.clone().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const { luz, croma, altas, bajas, saturados } = medir(data, info)
  const avisos = []
  if (bajas > .25 || luz < 35) avisos.push('Foto muy oscura. Revisa el detalle en las sombras.')
  if (altas > .25 || luz > 220) avisos.push('Foto muy clara. Revisa el detalle en las luces.')

  // Límites de luz del altar. Proteger las altas luces y respetar grises
  // y colores ya intensos, en particular las marcas naturales del pelaje.
  let luzAuto = 100
  if (auto && luz < 105 && saturados < .02) luzAuto += Math.min(13, Math.round((105 - luz) / 3.5))
  if (auto && luz > 177 && altas < .02) luzAuto -= Math.min(6, Math.round((luz - 177) / 5.4))
  const colorAuto = auto && croma >= 6 && croma < 60 && saturados < .02 ? 104 : 100
  const informe = {
    auto, avisos,
    brillo: Math.round(luzAuto * (1 + brillo * .003)),
    color: Math.round(colorAuto * (1 + color / 100)),
    nitidez: nitidez || (auto ? (luz < 60 ? 20 : 40) : 0),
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
  return { foto, informe }
}
