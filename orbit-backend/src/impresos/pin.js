// Unidades en puntos de PDF, con origen arriba a la izquierda. El visor
// y el taller usan el mismo orden de lectura, de izquierda a derecha.
const mm = 72 / 25.4
const ancho = 210 * mm, alto = 297 * mm
// El diámetro de la imagen en el documento original es 2 332 990 EMU.
// Las nueve fotos se alinean con un paso uniforme de 67 mm.
const columnas = 3, filas = 3, lado = 2332990 / 12700, paso = 67 * mm
const porHoja = columnas * filas

function puesto(n) {
  const i = n % porHoja
  return {
    x:(ancho-lado)/2 + (i%columnas-1)*paso,
    y:(alto-lado)/2 + (Math.floor(i/columnas)-1)*paso,
    ancho:lado, alto:lado,
  }
}

export const PIN = {
  version:'esperanza-1',
  hoja:{ancho, alto, porHoja, puesto},
  radio:lado/2,
  marco:{id:'pin', x:0, y:0, w:lado, h:lado, radio:lado/2},
}
