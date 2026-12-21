// Vista previa del photobook. Dibuja el libro con el diseño que se está
// configurando: formato, estilo, paleta, tipografía y guías de imprenta.
//
// Todo se mide en `cqw` (porcentaje del ancho de LA PÁGINA), así la misma
// vista sirve en grande a la derecha y en miniatura dentro de cada tarjeta de
// estilo, sin un solo tamaño fijo.
//
// Las fotos son manchas de color a propósito: esto muestra el DISEÑO, no un
// libro de nadie. Cuando exista el motor, aquí entran las fotos reales.
import { PawPrint } from 'lucide-react'
import { FORMATOS, PALETAS, TIPOGRAFIAS } from '@/lib/studio'

export const VISTAS = [
  ['portada',  'Portada'],
  ['apertura', 'Dedicatoria'],
  ['interior', 'Interior'],
  ['mosaico',  'Mosaico'],
  ['cierre',   'Cierre'],
]

const por = (a, b) => `${(a / b * 100).toFixed(3)}%`

function Foto({ pal, estilo, n = 0, rot = 0, arco = false, style }) {
  const fondo = `linear-gradient(${135 + n * 35}deg, ${pal.foto[n % 2]}, ${pal.foto[(n + 1) % 2]})`
  const huella = (
    <PawPrint aria-hidden style={{ width: '22%', height: 'auto', maxHeight: '46%', color: '#fff', opacity: .6 }} strokeWidth={1.6} />
  )
  const centro = { display: 'grid', placeItems: 'center', background: fondo, width: '100%', height: '100%' }

  if (estilo === 'aventura') return (
    <div style={{ position: 'relative', display: 'flex', minHeight: 0, transform: `rotate(${rot}deg)`, background: '#fff', padding: '1.6cqw 1.6cqw 4cqw',
      boxShadow: '0 .6cqw 2cqw rgba(11,29,79,.16)', ...style }}>
      <div style={{ ...centro, height: 'auto', flex: 1, borderRadius: '.4cqw' }}>{huella}</div>
      <span aria-hidden style={{ position: 'absolute', top: '-1.6cqw', left: '50%', width: '18%', height: '3.4cqw',
        transform: `translateX(-50%) rotate(${-rot * 1.5 - 3}deg)`, background: pal.detalle, opacity: .75 }} />
    </div>
  )
  if (estilo === 'album') {
    const esquina = pos => (
      <span aria-hidden style={{ position: 'absolute', width: '9%', aspectRatio: '1', background: pal.tinta, opacity: .82, ...pos }} />
    )
    return (
      <div style={{ position: 'relative', display: 'flex', minHeight: 0, padding: '1.2cqw', border: `.3cqw solid ${pal.detalle}`, background: '#fff', ...style }}>
        <div style={{ ...centro, height: 'auto', flex: 1 }}>{huella}</div>
        {esquina({ top: 0, left: 0, clipPath: 'polygon(0 0, 100% 0, 0 100%)' })}
        {esquina({ top: 0, right: 0, clipPath: 'polygon(0 0, 100% 0, 100% 100%)' })}
        {esquina({ bottom: 0, left: 0, clipPath: 'polygon(0 0, 0 100%, 100% 100%)' })}
        {esquina({ bottom: 0, right: 0, clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' })}
      </div>
    )
  }
  const radio = estilo === 'jardin' ? (arco ? '999px 999px 2cqw 2cqw' : '3.5cqw') : '1cqw'
  return <div style={{ ...centro, minHeight: 0, borderRadius: radio, overflow: 'hidden', ...style }}>{huella}</div>
}

function Hojas({ pal, lado = 'izq' }) {
  return (
    <svg aria-hidden viewBox="0 0 40 80" style={{ position: 'absolute', bottom: '6%', [lado === 'izq' ? 'left' : 'right']: '5%', width: '14%',
      transform: lado === 'der' ? 'scaleX(-1)' : undefined }}>
      <path d="M20 80 Q18 40 26 4" fill="none" stroke={pal.acento} strokeWidth="1.6" />
      <path d="M21 62 q-16 -4 -18 -20 q14 2 18 20z M22 44 q14 -6 14 -22 q-13 5 -14 22z M23 26 q-12 -5 -11 -18 q10 4 11 18z" fill={pal.acento} opacity=".75" />
    </svg>
  )
}

function Rastro({ pal }) {
  return (
    <div aria-hidden style={{ display: 'flex', gap: '2.2cqw', justifyContent: 'center', color: pal.detalle }}>
      {[-14, 10, -8].map((r, i) => (
        <PawPrint key={i} style={{ width: '4.4cqw', height: '4.4cqw', transform: `rotate(${r}deg) translateY(${i % 2 ? '-.8cqw' : 0})` }} fill="currentColor" strokeWidth={0} />
      ))}
    </div>
  )
}

const Linea = ({ pal, w = '60%' }) => (
  <span aria-hidden style={{ display: 'block', width: w, height: '.9cqw', borderRadius: 99, background: pal.tinta, opacity: .16 }} />
)

function Pagina({ d, fmt, pal, lado, guias, sinMargen = false, children }) {
  const mx = por(d.margen_mm, fmt.ancho), my = por(d.margen_mm, fmt.alto)
  const sx = por(d.sangrado_mm, fmt.ancho), sy = por(d.sangrado_mm, fmt.alto)
  return (
    <div className={`studio-pagina ${lado === 'izq' ? 'studio-lomo-izq' : lado === 'der' ? 'studio-lomo-der' : ''}`}
      style={{ position: 'relative', flex: 1, minWidth: 0, aspectRatio: `${fmt.ancho} / ${fmt.alto}`, background: pal.papel, color: pal.tinta, containerType: 'inline-size' }}>
      <div style={{ position: 'absolute', inset: sinMargen ? 0 : `${my} ${mx}`, display: 'flex', flexDirection: 'column', gap: '3cqw' }}>
        {children}
      </div>
      {guias && <>
        <span aria-hidden style={{ position: 'absolute', inset: `-${sy} -${sx}`, border: '1px dashed #E11D74', pointerEvents: 'none' }} />
        <span aria-hidden style={{ position: 'absolute', inset: `${my} ${mx}`, border: '1px dashed #0891B2', pointerEvents: 'none' }} />
      </>}
    </div>
  )
}

export default function VistaLibro({ diseno: d, vista = 'portada', mascota = 'Luna', guias = false }) {
  const fmt = FORMATOS.find(f => f.clave === d.formato) || FORMATOS[0]
  const pal = PALETAS.find(p => p.clave === d.paleta) || PALETAS[0]
  const tip = TIPOGRAFIAS.find(t => t.clave === d.tipografia) || TIPOGRAFIAS[0]
  const e = d.estilo
  const titulo = { fontFamily: tip.titulo, fontStyle: tip.cursiva ? 'italic' : 'normal', fontWeight: tip.peso, lineHeight: 1.05, margin: 0 }
  const menor = { fontSize: '3cqw', letterSpacing: '.22em', textTransform: 'uppercase', fontWeight: 700, opacity: .7 }
  const comunes = { d, fmt, pal, guias }
  const nombre = mascota.trim() || 'Luna'

  if (vista === 'portada') {
    const sereno = e === 'sereno'
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: guias ? '4%' : 0 }}>
        <div style={{ width: fmt.ancho >= fmt.alto ? '72%' : '52%', display: 'flex', boxShadow: '0 18px 40px rgba(11,29,79,.22), 0 2px 6px rgba(11,29,79,.12)', borderRadius: 3 }}>
          <Pagina {...comunes} lado="der">
            {e === 'album' && <span aria-hidden style={{ position: 'absolute', inset: '-4cqw', border: `.5cqw double ${pal.detalle}` }} />}
            {e === 'jardin' && <><Hojas pal={pal} /><Hojas pal={pal} lado="der" /></>}
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: sereno ? 'flex-start' : 'center', justifyContent: 'center', gap: '3.2cqw', textAlign: sereno ? 'left' : 'center' }}>
              <Foto pal={pal} estilo={e} rot={-4} arco style={{ flex: '1 1 0', width: sereno ? '100%' : e === 'jardin' ? '56%' : '70%' }} />
              <div>
                <h3 style={{ ...titulo, fontSize: '11cqw' }}>{nombre}</h3>
                {d.subtitulo && <p style={{ ...menor, marginTop: '1.6cqw' }}>{d.subtitulo}</p>}
                {d.con_fechas && <p style={{ fontSize: '3.2cqw', marginTop: '1.2cqw', opacity: .6, fontWeight: 600 }}>2014 · 2026</p>}
              </div>
              {d.con_huellas && <Rastro pal={pal} />}
            </div>
          </Pagina>
        </div>
      </div>
    )
  }

  let izq, der
  if (vista === 'apertura') {
    izq = d.con_dedicatoria ? (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', gap: '3.5cqw', padding: '0 4cqw' }}>
        <span aria-hidden style={{ fontFamily: "'Playfair Display', serif", fontSize: '14cqw', lineHeight: .6, color: pal.detalle }}>“</span>
        <p style={{ fontFamily: "'Playfair Display', serif", fontStyle: 'italic', fontSize: '4.6cqw', lineHeight: 1.45, margin: 0 }}>
          Gracias por cada paseo, cada siesta al sol y cada bienvenida en la puerta.
        </p>
        <span style={menor}>Tu familia</span>
        {d.con_huellas && <Rastro pal={pal} />}
      </div>
    ) : (
      <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>
        <Foto pal={pal} estilo={e} n={1} rot={3} style={{ width: '62%', aspectRatio: '1' }} />
      </div>
    )
    der = <>
      <Foto pal={pal} estilo={e} rot={2} arco style={{ flex: '1 1 0' }} />
      <Linea pal={pal} w="46%" />
    </>
  } else if (vista === 'interior') {
    izq = <>
      <Foto pal={pal} estilo={e} rot={-2} style={{ flex: '2 1 0' }} />
      <div style={{ flex: '1 1 0', minHeight: 0, display: 'flex', gap: '3cqw' }}>
        <Foto pal={pal} estilo={e} n={1} rot={3} style={{ flex: 1 }} />
        <Foto pal={pal} estilo={e} n={2} rot={-3} style={{ flex: 1 }} />
      </div>
    </>
    der = <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.8cqw' }}>
        <h4 style={{ ...titulo, fontSize: '6.4cqw' }}>Sus lugares favoritos</h4>
        <Linea pal={pal} w="78%" /><Linea pal={pal} w="52%" />
      </div>
      <Foto pal={pal} estilo={e} n={3} rot={2} arco style={{ flex: '1 1 0' }} />
    </>
  } else if (vista === 'mosaico') {
    izq = (
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr', gap: '3cqw' }}>
        {[0, 1, 2, 3].map(i => <Foto key={i} pal={pal} estilo={e} n={i} rot={i % 2 ? 2.5 : -2.5} />)}
      </div>
    )
    der = (
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1.25fr 1fr', gridTemplateRows: '1fr 1fr', gap: '3cqw' }}>
        <Foto pal={pal} estilo={e} n={1} rot={-2} arco style={{ gridRow: '1 / 3' }} />
        <Foto pal={pal} estilo={e} n={2} rot={3} />
        <Foto pal={pal} estilo={e} n={3} rot={-3} />
      </div>
    )
  } else {
    izq = <Foto pal={pal} estilo={e} n={2} rot={-2} arco style={{ flex: '1 1 0' }} />
    der = (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', gap: '3.5cqw' }}>
        {d.con_huellas && <Rastro pal={pal} />}
        <h4 style={{ ...titulo, fontSize: '8cqw' }}>Siempre con nosotros</h4>
        <span style={menor}>{nombre}</span>
        <span style={{ marginTop: '6cqw', fontSize: '2.6cqw', letterSpacing: '.18em', textTransform: 'uppercase', opacity: .45, fontWeight: 700 }}>Camino al Cielo</span>
      </div>
    )
  }

  return (
    <div style={{ padding: guias ? '3%' : 0 }}>
      <div style={{ display: 'flex', boxShadow: '0 18px 40px rgba(11,29,79,.20), 0 2px 6px rgba(11,29,79,.10)', borderRadius: 3 }}>
        <Pagina {...comunes} lado="izq">{izq}</Pagina>
        <Pagina {...comunes} lado="der">{der}</Pagina>
      </div>
    </div>
  )
}
