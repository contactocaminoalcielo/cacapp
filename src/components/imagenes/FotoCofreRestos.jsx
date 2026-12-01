// La FOTO PARA EL COFRE CENIZARIO (restos cálcicos, migración 205) junto a las
// fotos de la mascota. Compartida por el Tablero (modal del servicio) y por
// Producción–Diseño (tarjeta y modal del ítem), para que las dos pantallas la
// muestren con la misma etiqueta y la misma descarga. Ver lib/fotoCofreRestos.js
// para el porqué (REPORTE ORBIT 2026-12-01).
//
// Solo lectura a propósito: la foto la manda la familia desde el portal de
// visita y no es de un recordatorio, así que «Cambiar» (migr. 058) no aplica.
import { useState } from 'react'
import { Download, Search } from 'lucide-react'
import { fmtDateTime } from '@/lib/utils'
import { descargarImagen, nombreArchivoImagen } from '@/lib/descargarImagen'
import { ETIQUETA_FOTO_COFRE, NOMBRE_ARCHIVO_COFRE } from '@/lib/fotoCofreRestos'

const AMBAR = { bg: '#FFFBEB', border: '#FCD34D', text: '#92400E' }

/**
 * @param {string}  url      la foto (planta_elecciones.restos_foto_url)
 * @param {string}  mascota  para el nombre del archivo descargado
 * @param {string}  en       cuándo la mandó la familia (opcional)
 * @param {boolean} compacta versión de una línea para la tarjeta del tablero
 */
export default function FotoCofreRestos({ url, mascota, en = null, compacta = false }) {
  const [bajando, setBajando] = useState(false)
  if (!url) return null

  async function descargar(ev) {
    ev?.stopPropagation()
    if (bajando) return
    setBajando(true)
    try {
      await descargarImagen(url, nombreArchivoImagen(mascota, NOMBRE_ARCHIVO_COFRE, 0, 1, url))
    } finally {
      setBajando(false)
    }
  }
  const abrir = ev => { ev?.stopPropagation(); window.open(url, '_blank', 'noopener') }

  if (compacta) return (
    <div className="flex items-center gap-2 rounded-lg border px-2 py-1.5"
      style={{ borderColor: AMBAR.border, background: AMBAR.bg }}>
      <button type="button" onClick={abrir} title="Abrir la foto en grande" className="shrink-0">
        <img src={url} alt={ETIQUETA_FOTO_COFRE} loading="lazy"
          className="w-9 h-9 rounded-md object-cover border border-white" />
      </button>
      <span className="flex-1 min-w-0 text-[10px] font-bold leading-tight" style={{ color: AMBAR.text }}>
        ⚱️ {ETIQUETA_FOTO_COFRE}
      </span>
      <button type="button" onClick={descargar} disabled={bajando} title="Descargar la foto del cofre"
        aria-label={`Descargar la ${ETIQUETA_FOTO_COFRE.toLowerCase()}`}
        className="shrink-0 w-7 h-7 rounded-full grid place-items-center bg-white border disabled:opacity-50"
        style={{ borderColor: AMBAR.border, color: AMBAR.text }}>
        <Download size={12} />
      </button>
    </div>
  )

  return (
    <div className="rounded-xl border-2 p-3" style={{ borderColor: AMBAR.border, background: AMBAR.bg }}>
      <div className="text-[11px] font-bold uppercase tracking-wide mb-2" style={{ color: AMBAR.text }}>
        ⚱️ {ETIQUETA_FOTO_COFRE}
      </div>
      <div className="flex items-start gap-3">
        <figure className="relative group shrink-0">
          <img src={url} alt={ETIQUETA_FOTO_COFRE} loading="lazy"
            className="w-24 h-24 object-cover rounded-lg border border-white bg-white" />
          <div className="absolute inset-0 rounded-lg bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center gap-2">
            <button type="button" onClick={abrir} title="Abrir"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity w-7 h-7 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow">
              <Search size={13} className="text-gray-700" />
            </button>
            <button type="button" onClick={descargar} disabled={bajando} title="Descargar"
              className="opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity w-7 h-7 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow">
              <Download size={13} className="text-gray-700" />
            </button>
          </div>
        </figure>
        <div className="min-w-0 text-[11px] space-y-1.5" style={{ color: AMBAR.text }}>
          <p>
            La mandó la familia para personalizar el cofre donde se entregan los restos cálcicos.
            No es foto de un recordatorio.
          </p>
          {en && <p className="font-semibold">Recibida {fmtDateTime(en)}</p>}
          <button type="button" onClick={descargar} disabled={bajando}
            className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-1 rounded-lg text-white disabled:opacity-60"
            style={{ background: '#B45309' }}>
            <Download size={11} /> {bajando ? 'Descargando…' : 'Descargar'}
          </button>
        </div>
      </div>
    </div>
  )
}
