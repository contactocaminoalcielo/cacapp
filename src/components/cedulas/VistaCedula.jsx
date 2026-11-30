// Vista previa de la cédula con el ARTE REAL de Camino al Cielo (migr. 229).
//
// Para qué existe: con Google Forms la familia confirmaba «sin saber qué había
// enviado» y el error salía impreso. Aquí ve su cédula como va a quedar, con
// sus datos y su foto, antes de enviar.
//
// El fondo es el diseño de Illustrator sin datos (`src/assets/cedulas/`); lo
// único que se pone encima es lo que cambia: datos y foto. Las posiciones
// viven en `src/lib/cedulaArte.js`, leídas del mismo archivo de diseño.
//
// La usan dos pantallas:
// - El formulario público (`SolicitudCedula`): le pasa `datos` tal como los va
//   escribiendo la familia.
// - El editor de Orbit (`EditorCedula`): le pasa `valores` ya armados por el
//   backend (lo mismo que se imprime), los `ajustes` hechos a mano, el `qr` de
//   verdad y `editor`, que deja escoger y arrastrar cada cosa.
//
// ⚠️ Dos cosas que todavía NO son idénticas al impreso:
// - La letra: el diseño usa Myriad Pro (de Adobe, con licencia). Aquí se usa
//   Source Sans 3, que es su pariente libre, hasta tener el archivo de la letra.
// - La foto: en el diseño va RECORTADA (solo la carita, sin fondo). Si el
//   recorte automático ya llegó (`datos.recorte`) se muestra ese; si no, la
//   foto tal como llega, difuminada en los bordes.
import { useRef } from 'react'
import frenteG from '@/assets/cedulas/grande-frente.webp'
import reversoG from '@/assets/cedulas/grande-reverso.webp'
import frenteMG from '@/assets/cedulas/mini-grande-frente.webp'
import reversoMG from '@/assets/cedulas/mini-grande-reverso.webp'
import frenteMP from '@/assets/cedulas/mini-pequena-frente.webp'
import reversoMP from '@/assets/cedulas/mini-pequena-reverso.webp'
import huellaDiseno from '@/assets/cedulas/huella.png'
import { ARTE, numeroId, fechaCorta, encoger, arteAjustado, valoresAjustados, filtroDe, corteDe } from '@/lib/cedulaArte'

// Brillo y corte de una imagen, tal como se dejaron en Ajustar (lo mismo que hace el PDF).
const retoque = caja => ({ ...(filtroDe(caja) ? { filter: filtroDe(caja) } : {}), ...(corteDe(caja) ? { clipPath: corteDe(caja) } : {}) })

const FONDO = {
  'grande-frente': frenteG, 'grande-reverso': reversoG,
  'mini-grande-frente': frenteMG, 'mini-grande-reverso': reversoMG,
  'mini-pequena-frente': frenteMP, 'mini-pequena-reverso': reversoMP,
}
export const NOMBRE_CARA = {
  'grande-frente': 'Cédula grande · frente', 'grande-reverso': 'Cédula grande · reverso',
  'mini-grande-frente': 'Mini raza grande · frente', 'mini-grande-reverso': 'Mini raza grande · reverso',
  'mini-pequena-frente': 'Mini raza pequeña · frente', 'mini-pequena-reverso': 'Mini raza pequeña · reverso',
}
const LETRA = '"Myriad Pro", "Source Sans 3", "Segoe UI", Arial, sans-serif'
const MAY = v => String(v || '').trim().toLocaleUpperCase('es')

function Texto({ pos, children, agarre }) {
  if (!children) return null
  const k = encoger(children, pos.cabe, pos.min)
  const lado = pos.al === 'd'
    ? { right: `${pos.x}%`, textAlign: 'right' }
    : pos.al === 'c'
      ? { left: `${pos.x}%`, transform: `translate(-50%, ${pos.cy ? '-50%' : '0'})`, textAlign: 'center' }
      : { left: `${pos.x}%` }
  const { style: extra, ...eventos } = agarre || {}
  return (
    <div {...eventos} style={{
      position: 'absolute', top: `${pos.y}%`, ...lado, whiteSpace: 'nowrap', color: '#000',
      fontFamily: LETRA, fontSize: `${(pos.t * k).toFixed(2)}cqw`, lineHeight: 1.2, ...extra,
    }}>{children}</div>
  )
}

/**
 * `datos`: { nombre, especie, raza, sexo, color, ciudad, nacimientoISO, chip,
 *            responsable, contacto, adicional, foto (url), recorte (url del PNG
 *            sin fondo), recortando, hoyISO }.
 * `cara`: una de las llaves de `ARTE` (ver `carasDe`).
 * `valores`: los textos ya armados ({ nombre, raza, …, id, nacimiento, … }); si
 *            vienen, mandan sobre los que se calculan de `datos`.
 * `ajustes`: lo movido o cambiado a mano (ver `limpiarAjustes`).
 * `qr`: el SVG del código (del backend). Sin él se muestra el recuadro.
 * `editor`: { seleccion, onElegir(clave), onMover(clave, dx, dy) } — `dx`/`dy`
 *           en % de la tarjeta, lo que se arrastró desde el último aviso.
 * `imagenes`: las fotos por ranura, cada una `{ url, recortada }` o nada:
 *           `cara` (si falta, sale de `datos.recorte` / `datos.foto`), `mini`
 *           (otra foto solo para la mini; si falta, usa la de la cara), `huella`
 *           (si falta, la del diseño) y `qr` (la foto del QR; si falta, `qr`).
 */
export default function VistaCedula({ datos = {}, cara = 'grande-frente', valores: dados = null, ajustes = null, qr = null, editor = null, imagenes = null }) {
  const d = datos
  const deCara = imagenes?.cara || (d.recorte ? { url: d.recorte, recortada: true } : d.foto ? { url: d.foto, recortada: false } : null)
  const laFoto = (String(cara).startsWith('mini-') && imagenes?.mini) || deCara
  const a = arteAjustado(cara, ajustes) || ARTE['grande-frente'], t = a.textos
  const valores = valoresAjustados(dados || {
    nombre: MAY(d.nombre), raza: MAY(d.raza), especie: MAY(d.especie), sexo: MAY(d.sexo),
    responsable: MAY(d.responsable), color: MAY(d.color), ciudad: MAY(d.ciudad),
    id: numeroId({ chip: d.chip, nacimiento: d.nacimientoISO, responsable: d.responsable }),
    nacimiento: fechaCorta(d.nacimientoISO), expedicion: fechaCorta(d.hoyISO),
    contacto: d.contacto, adicional: d.adicional,
  }, ajustes)

  // Editor: cada cosa se escoge con un clic y se arrastra. Fuera del editor
  // (formulario público) no se agrega nada.
  const caja = useRef(null), arrastre = useRef(null)
  const agarre = clave => {
    if (!editor) return undefined
    const soltar = () => { arrastre.current = null }
    return {
      onPointerDown: e => {
        e.preventDefault()
        editor.onElegir?.(clave)
        arrastre.current = { clave, x: e.clientX, y: e.clientY }
        e.currentTarget.setPointerCapture?.(e.pointerId)
      },
      onPointerMove: e => {
        const s = arrastre.current, r = caja.current?.getBoundingClientRect()
        if (!s || s.clave !== clave || !r?.width) return
        editor.onMover?.(clave, ((e.clientX - s.x) / r.width) * 100, ((e.clientY - s.y) / r.height) * 100)
        arrastre.current = { clave, x: e.clientX, y: e.clientY }
      },
      onPointerUp: soltar, onPointerCancel: soltar,
      style: {
        cursor: 'move', touchAction: 'none', userSelect: 'none',
        outline: editor.seleccion === clave ? '0.5cqw dashed #1A5CD8' : '0.3cqw dotted rgba(26,92,216,0.35)',
        outlineOffset: '0.4cqw',
      },
    }
  }
  const { style: estiloFoto, ...eventosFoto } = agarre('foto') || {}
  const { style: estiloQr, ...eventosQr } = agarre('qr') || {}
  const { style: estiloHuella, ...eventosHuella } = agarre('huella') || {}

  return (
    <figure style={{ margin: 0 }}>
      <div ref={caja} role="img" aria-label={NOMBRE_CARA[cara]}
        style={{ position: 'relative', containerType: 'inline-size', width: '100%', filter: 'drop-shadow(0 4px 10px rgba(60,50,20,0.18))' }}>
        <img src={FONDO[cara]} alt="" draggable={false} style={{ display: 'block', width: '100%', height: 'auto' }} />
        {a.huella && (
          <div {...eventosHuella} style={{ position: 'absolute', left: `${a.huella.x}%`, top: `${a.huella.y}%`, width: `${a.huella.w}%`, height: `${a.huella.h}%`, ...estiloHuella }}>
            <img src={imagenes?.huella?.url || huellaDiseno} alt="" draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', ...retoque(a.huella) }} />
          </div>
        )}
        {a.foto && (
          <div {...eventosFoto} style={{ position: 'absolute', left: `${a.foto.x}%`, top: `${a.foto.y}%`, width: `${a.foto.w}%`, height: `${a.foto.h}%`, ...estiloFoto }}>
            {laFoto?.recortada
              ? <img src={laFoto.url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: '50% 100%', display: 'block', ...retoque(a.foto) }} />
              : laFoto
              ? <img src={laFoto.url} alt="" draggable={false} style={{
                  opacity: d.recortando ? 0.55 : 1,
                  width: '100%', height: '100%', objectFit: 'cover', display: 'block',
                  WebkitMaskImage: 'radial-gradient(ellipse 50% 50% at 50% 50%, #000 78%, transparent 100%)',
                  maskImage: 'radial-gradient(ellipse 50% 50% at 50% 50%, #000 78%, transparent 100%)',
                  ...retoque(a.foto),
                }} />
              : <div style={{
                  width: '100%', height: '100%', borderRadius: '50%', border: '0.5cqw dashed rgba(0,0,0,0.35)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
                  fontFamily: LETRA, fontSize: '2.6cqw', color: 'rgba(0,0,0,0.55)', padding: '0 2cqw',
                }}>{editor ? 'Sin foto' : 'Aquí va su foto'}</div>}
          </div>
        )}
        {a.qr && (
          <div {...eventosQr} style={{
            position: 'absolute', left: `${a.qr.x}%`, top: `${a.qr.y}%`, width: `${a.qr.w}%`, aspectRatio: '1 / 1',
            background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center',
            fontFamily: LETRA, fontSize: '3.2cqw', lineHeight: qr ? 0 : 1.15, color: 'rgba(0,0,0,0.6)', ...estiloQr,
          }}>
            {/* El SVG lo arma nuestro backend (librería qrcode), no viene de la gente. */}
            {imagenes?.qr?.url
              ? <img src={imagenes.qr.url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', ...retoque(a.qr) }} />
              : qr
              ? <div style={{ width: '100%', height: '100%', pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: qr }} />
              : editor ? 'Sin QR: el número no es un celular' : 'Código QR a tu WhatsApp'}
          </div>
        )}
        {Object.keys(t).map(k => <Texto key={k} pos={t[k]} agarre={agarre(k)}>{valores[k]}</Texto>)}
      </div>
      <figcaption style={{ fontSize: 11, marginTop: 4, color: '#8A8275', textAlign: 'center' }}>{NOMBRE_CARA[cara]}</figcaption>
    </figure>
  )
}
