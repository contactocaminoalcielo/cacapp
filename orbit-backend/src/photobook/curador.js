// El Curador: mira cada foto y dice dónde está la mascota, de qué va y qué tan
// buena es. Con eso el motor encuadra sin cortar caras y arma los capítulos.
//
// La IA solo SUGIERE: su lectura se valida número por número y, si una foto
// viene sin respuesta o con datos imposibles, se usa un encuadre neutro
// (centrado) en vez de fallar. Un libro nunca deja de generarse por la IA; lo
// que cambia es qué tan fino queda el encuadre, y el trabajo lo deja anotado.
import { llamarClaude } from '../ia.js'
import { log } from '../db.js'

const MOD = '[photobook/curador]'
const LOTE = 6
export const CAPS = ['retratos', 'juguetes', 'casa', 'amigos', 'familia', 'paseos']

// El nivel lo elige el equipo en Orbit Studio › Agentes (rápido / equilibrado / máximo).
const MODELOS = {
  rapido:      process.env.STUDIO_MODELO_RAPIDO      || 'claude-haiku-5-5',
  equilibrado: process.env.STUDIO_MODELO_EQUILIBRADO || 'claude-sonnet-5-5',
  maximo:      process.env.STUDIO_MODELO_MAXIMO      || 'claude-opus-5-5',
}

const SISTEMA = `Eres el curador de fotos de un estudio que arma álbumes de recuerdo de mascotas para sus familias. Recibes fotos numeradas de una misma mascota y describes cada una para que un programa pueda encuadrarla y ordenarla sin cortar nada importante.

Para cada foto entrega:
- "caja": el rectángulo [x0, y0, x1, y1] en PÍXELES de esa imagen (origen arriba a la izquierda) que contiene todo lo que no se puede cortar: la mascota completa y, si aparecen personas u otros animales junto a ella, también sus caras. No incluyas fondo de más.
- "foco": el punto [x, y] en píxeles del centro de la cara de la mascota protagonista (entre los ojos). Si no se le ve la cara, el centro de su cuerpo.
- "cap": de qué va la foto, uno de: "retratos" (la mascota sola, de cerca, mirando o posando), "juguetes" (con juguetes o jugando), "casa" (descansando o en su cama, sofá o rincón), "amigos" (con otros animales), "familia" (con personas), "paseos" (al aire libre, de viaje o fuera de casa). Si dudas entre dos, elige lo que más destaca en la foto.
- "nota": de 1 a 5, qué tan buena es para un álbum: 5 es una foto nítida y expresiva, digna de portada; 3 es una foto normal; 1 es borrosa, muy oscura o la mascota casi no se ve.

Responde solo con JSON válido, sin texto antes ni después, con esta forma exacta:
{"fotos":[{"n":1,"caja":[x0,y0,x1,y1],"foco":[x,y],"cap":"retratos","nota":4}]}
Incluye una entrada por cada foto recibida, con su mismo número.`

/** Lo que se usa cuando la IA no dice nada útil de una foto: encuadre centrado. */
export const neutro = () => ({ caja: [18, 15, 82, 88], foco: [50, 45], cap: 'momentos', nota: 3, origen: 'neutro' })

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Valida una lectura de la IA y la pasa de píxeles a % de la imagen. */
export function validar(item, w, h) {
  if (!item || !Array.isArray(item.caja) || item.caja.length !== 4) return null
  const c = item.caja.map(num)
  if (c.some(v => v === null)) return null
  let x0 = Math.max(0, Math.min(c[0], c[2])), x1 = Math.min(w, Math.max(c[0], c[2]))
  let y0 = Math.max(0, Math.min(c[1], c[3])), y1 = Math.min(h, Math.max(c[1], c[3]))
  if (x1 - x0 < w * 0.06 || y1 - y0 < h * 0.06) return null
  const f = Array.isArray(item.foco) ? item.foco.map(num) : []
  let fx = f[0] ?? (x0 + x1) / 2, fy = f[1] ?? (y0 + y1) / 2
  // Un foco fuera de la caja es una lectura incoherente: manda el centro de la caja.
  if (fx < x0 || fx > x1 || fy < y0 || fy > y1) { fx = (x0 + x1) / 2; fy = (y0 + y1) / 2 }
  const pct = (v, t) => Math.round((v / t) * 1000) / 10
  const nota = Math.round(num(item.nota) ?? 3)
  return {
    caja: [pct(x0, w), pct(y0, h), pct(x1, w), pct(y1, h)],
    foco: [pct(fx, w), pct(fy, h)],
    cap: CAPS.includes(item.cap) ? item.cap : 'momentos',
    nota: Math.max(1, Math.min(5, nota)),
    origen: 'ia',
  }
}

export function leerJson(texto) {
  const i = texto.indexOf('{'), j = texto.lastIndexOf('}')
  if (i < 0 || j <= i) return null
  try { return JSON.parse(texto.slice(i, j + 1)) } catch { return null }
}

async function curarLote(lote, { modelo, mascota, especie, instrucciones }) {
  const content = []
  for (const f of lote) {
    content.push({ type: 'text', text: `Foto ${f.n} — mide ${f.vision.w} × ${f.vision.h} píxeles:` })
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.vision.base64 } })
  }
  content.push({
    type: 'text',
    text: `La mascota del álbum se llama ${mascota || 'la mascota'}${especie ? ` y es ${especie}` : ''}. ` +
          `Son ${lote.length} fotos, numeradas ${lote.map(f => f.n).join(', ')}.` +
          (instrucciones ? `\n\nIndicaciones del equipo del estudio:\n${instrucciones}` : ''),
  })
  const texto = await llamarClaude({ system: SISTEMA, content, maxTokens: 6000, model: modelo, canal: 'STUDIO',
    signal: AbortSignal.timeout(90000) })
  const json = leerJson(texto)
  return new Map((json?.fotos || []).map(it => [Number(it?.n), it]))
}

/**
 * @param fotos  [{ vision: { base64, w, h } }]  en el orden del cliente
 * @param o      { activo, nivel, instrucciones, mascota, especie, alAvanzar }
 * @returns      [{ caja, foco, cap, nota, origen }]  uno por foto, mismo orden
 */
export async function curar(fotos, o = {}) {
  if (o.activo === false) return fotos.map(neutro)
  const modelo = MODELOS[o.nivel] || MODELOS.equilibrado
  const numeradas = fotos.map((f, i) => ({ ...f, n: i + 1 }))
  const salida = fotos.map(neutro)
  for (let i = 0; i < numeradas.length; i += LOTE) {
    const lote = numeradas.slice(i, i + LOTE)
    try {
      const lecturas = await curarLote(lote, { ...o, modelo })
      for (const f of lote) {
        const v = validar(lecturas.get(f.n), f.vision.w, f.vision.h)
        if (v) salida[f.n - 1] = v
      }
    } catch (e) {
      // Un lote que falla no tumba el libro: esas fotos quedan con encuadre neutro.
      log(MOD, `lote ${i / LOTE + 1} falló:`, e.code || e.name)
    }
    await o.alAvanzar?.(Math.min(i + LOTE, numeradas.length), numeradas.length)
  }
  return salida
}
