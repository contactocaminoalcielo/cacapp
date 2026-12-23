import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// La clasificación de la cola y el catálogo no necesita iniciar una sesión.
const sustitutos = new Map([
  ['@/lib/supabase', 'export const db = {}'],
  ['@/lib/orbitApi', 'export const orbitApi = null, orbitApiBlob = null'],
  ['@/lib/constants', "export const FECHA_CORTE = '2026-01-01'"],
  ['lucide-react', 'export const Images=null, Palette=null, LayoutTemplate=null, Feather=null, ShieldCheck=null, Printer=null'],
])
const modulos = registerHooks({
  resolve(id, contexto, siguiente) {
    if (sustitutos.has(id)) return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent(sustitutos.get(id)) }
    return siguiente(id, contexto)
  },
})
const { PIEZAS, armarPiezas, piezaDeFila } = await import('../src/lib/studio.js')
modulos.deregister()

test('Studio habilita postales y afiches por nombre interno o nombre de cliente', () => {
  for (const [clave, nombres] of [
    ['postales', ['Postal', 'POSTALES PERSONALIZADAS', 'Par de postales (dorado)', 'Postal-promoción']],
    ['afiche', ['Afiche de Mono', 'AFICHES', 'Huella (afiche)', 'Dos afiches de regalo']],
  ]) {
    assert.equal(PIEZAS.find(p => p.clave===clave)?.etapa,'disponible')
    for (const nombre of nombres) {
      assert.equal(piezaDeFila({recordatorios:{nombre}}),clave)
      assert.equal(piezaDeFila({recordatorios:{nombre:'Recuerdo',nombre_cliente:nombre}}),clave)
    }
  }
})

test('Los fragmentos de palabra y otros recordatorios conservan su clasificación', () => {
  for (const nombre of ['Afichetera','Miniafiche','Postalero','Épostal','Postales2','postal_adicional','Aficheñito']) {
    assert.equal(piezaDeFila({recordatorios:{nombre}}),'otra')
  }
  assert.equal(piezaDeFila({recordatorios:{nombre:'Memopet',nombre_cliente:'Afiche'}}),'memopet')
  assert.equal(piezaDeFila({recordatorios:{nombre:'Portarretrato',nombre_cliente:'Cristal'}}),'portarretrato')
})

test('El catálogo calcula fotos y pendientes por pieza sin duplicar pedidos ni incluir productos sin imagen', () => {
  const catalogo = [
    {id:1,nombre:'Postales personalizadas',max_fotos:2,requiere_imagen:true},
    {id:2,nombre:'Recuerdo',nombre_cliente:'Afiche',max_fotos:6,requiere_imagen:true},
    {id:3,nombre:'Postal',nombre_cliente:'Postales',max_fotos:1,requiere_imagen:true},
    {id:4,nombre:'Afiche',max_fotos:12,requiere_imagen:true,solo_nombre:true},
    {id:5,nombre:'Postal',max_fotos:9,requiere_imagen:false},
  ]
  const cola = [
    {recordatorios:catalogo[0],imagenes_cliente_urls:['uno.jpg','dos.jpg']},
    {recordatorios:catalogo[1],imagenes_cliente_urls:['tres.jpg']},
    {recordatorios:catalogo[2]},
  ]
  const piezas = armarPiezas(catalogo,cola)
  for (const [clave,esperado] of [['postales',[2,2,1]],['afiche',[6,1,1]]]) {
    const p = piezas.find(p => p.clave===clave)
    assert.deepEqual([p.fotos,p.pendientes,p.conFotos],esperado)
  }
  assert.equal(piezas.reduce((total,p) => total+p.pendientes,0),cola.length)
})
