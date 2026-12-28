// Cómo se ve una plantilla YA ENVIADA, para la bandeja de Orbit (puro, con pruebas).
//
// En `whatsapp_mensajes.texto` solo queda «[plantilla nombre] valor · valor», y con
// eso el equipo no sabe qué leyó la familia ni qué botones le llegaron. Aquí se arma
// el mensaje completo con la definición aprobada y los mismos valores del envío; se
// guarda en `payload.vista` en ese momento, porque la plantilla puede editarse luego.
const HUECO = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g
const TIPOS = { URL: 'enlace', QUICK_REPLY: 'respuesta', PHONE_NUMBER: 'llamada', COPY_CODE: 'codigo' }

/** `dados` usa las mismas claves del envío: «BODY:1», «BUTTON:1», «CARD:0:BODY:1»… */
export function vistaDePlantilla(plantilla, dados = {}) {
  const limpio = v => String(v ?? '').replace(/\s+/g, ' ').trim()
  const rellenar = (destino, texto) =>
    String(texto || '').replace(HUECO, (_, h) => limpio(dados[`${destino}:${h}`]))
  const parte = (componentes, tipo) => (componentes || []).find(c => c.type === tipo)
  const armar = (componentes, prefijo = '') => {
    const cab = parte(componentes, 'HEADER')
    return {
      cabecera: cab?.format === 'TEXT' ? rellenar(`${prefijo}HEADER`, cab.text) || null : null,
      cuerpo: rellenar(`${prefijo}BODY`, parte(componentes, 'BODY')?.text),
      pie: parte(componentes, 'FOOTER')?.text || null,
      botones: (parte(componentes, 'BUTTONS')?.buttons || []).map((b, i) => ({
        tipo: TIPOS[b.type] || 'otro',
        texto: b.text || '',
        // En las tarjetas cada botón lleva sus propios valores; fuera, todos los mismos.
        url: b.type === 'URL' ? rellenar(prefijo ? `${prefijo}BUTTON:${i}` : 'BUTTON', b.url) : null,
      })),
    }
  }
  const tarjetas = (parte(plantilla?.components, 'CAROUSEL')?.cards || [])
    .map((t, i) => armar(t.components, `CARD:${i}:`))
  return { ...armar(plantilla?.components), ...(tarjetas.length ? { tarjetas } : {}) }
}
