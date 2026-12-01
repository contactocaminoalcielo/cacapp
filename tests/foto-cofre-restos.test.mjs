import test from 'node:test'
import assert from 'node:assert/strict'
import { fotoCofreVigente, mapaFotosCofre, ETIQUETA_FOTO_COFRE, NOMBRE_ARCHIVO_COFRE } from '../src/lib/fotoCofreRestos.js'
import { nombreArchivoImagen } from '../src/lib/descargarImagen.js'

// REPORTE ORBIT 2026-12-01: la foto del cofre cenizario (restos cálcicos) vive en
// planta_elecciones.restos_foto_url y no se veía junto a las fotos de la mascota.

const URL_FOTO = 'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/restos-calcicos/9EC52A68BF56/abc.jpg'

test('la etiqueta es la que pidió el reporte, textual', () => {
  assert.equal(ETIQUETA_FOTO_COFRE, 'Foto para el cofre cenizario (restos cálcicos)')
})

test('fotoCofreVigente: solo con restos contratados y foto', () => {
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: URL_FOTO }), URL_FOTO)
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: `  ${URL_FOTO} ` }), URL_FOTO)
  // Pidió los restos pero todavía no manda la foto
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: null }), null)
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: '' }), null)
  // Se retractó (migr. 208): la foto queda como historia, no se muestra
  assert.equal(fotoCofreVigente({ restos_calcicos: false, restos_foto_url: URL_FOTO, restos_cancelado_en: '2026-11-13T10:00:00Z' }), null)
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: URL_FOTO, restos_cancelado_en: '2026-11-13T10:00:00Z' }), null)
  // Elección cancelada entera: el endpoint de Producción la excluye; el Tablero igual
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: URL_FOTO, estado: 'CANCELADA' }), null)
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: URL_FOTO, estado: 'ELEGIDA' }), URL_FOTO)
  assert.equal(fotoCofreVigente({ restos_calcicos: true, restos_foto_url: URL_FOTO, estado: 'RESERVADA' }), URL_FOTO)
  // Sin fila (Compets que no pidió nada) o detalle aún cargando
  assert.equal(fotoCofreVigente(null), null)
  assert.equal(fotoCofreVigente(undefined), null)
  assert.equal(fotoCofreVigente({ restos_foto_url: URL_FOTO }), null)
})

test('mapaFotosCofre: indexa por servicio y omite las filas sin foto', () => {
  const filas = [
    { id: 'e1', servicio_id: 101, restos_foto_url: URL_FOTO, restos_foto_en: '2026-11-20T15:00:00Z', restos_cenizario_listo_en: null },
    { id: 'e2', servicio_id: 102, restos_foto_url: null },
    { id: 'e3', servicio_id: 'abc-uuid', restos_foto_url: URL_FOTO, restos_cenizario_listo_en: '2026-11-25T10:00:00Z' },
  ]
  const m = mapaFotosCofre(filas)
  assert.equal(m.size, 2)
  // La clave es texto: el tablero agrupa por String(servicio_id)
  assert.deepEqual(m.get('101'), { url: URL_FOTO, en: '2026-11-20T15:00:00Z', listo: false })
  assert.equal(m.get('102'), undefined)
  // Un cofre ya listo SIGUE mostrando su foto (sigue siendo la foto de la mascota)
  assert.deepEqual(m.get('abc-uuid'), { url: URL_FOTO, en: null, listo: true })
})

test('mapaFotosCofre: cargando (null) o lista caída (false) → mapa vacío, nunca revienta', () => {
  assert.equal(mapaFotosCofre(null).size, 0)
  assert.equal(mapaFotosCofre(false).size, 0)
  assert.equal(mapaFotosCofre(undefined).size, 0)
  assert.equal(mapaFotosCofre([null, { restos_foto_url: URL_FOTO }]).size, 0)
})

test('nombre del archivo descargado: legible, sin tildes y con la extensión real', () => {
  assert.equal(nombreArchivoImagen('LUNA', NOMBRE_ARCHIVO_COFRE, 0, 1, URL_FOTO), 'LUNA-Cofre_cenizario_restos_calcicos.jpg')
  assert.equal(nombreArchivoImagen('Ñoño', 'Memorial', 1, 3, 'https://x/y/z.PNG?v=2'), 'Nono-Memorial-2.png')
  assert.equal(nombreArchivoImagen('', '', 0, 1, 'https://x/sin-extension'), 'imagen.jpg')
})
