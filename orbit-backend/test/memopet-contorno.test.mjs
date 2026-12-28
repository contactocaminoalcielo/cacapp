import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { ajustarCabeza, medirCabeza } from '../src/memopet-contorno.js'
import { cabezaEnMarco, dentroDeAbertura, completaMemopet } from '../src/memopet-geometria.js'
import { rectanguloOriginal } from '../src/memopet-rescate.js'
import { elaborarMemopet, reglasMemopet } from '../src/memopet.js'

const imagen=await sharp({create:{width:960,height:1200,channels:3,background:'#dcc39e'}}).png().toBuffer()
const centro=[[.57,.33],[.43,.33],[.5,.42]]
const perfil=[[.56,.34],[.46,.33],[.30,.39]]
function vision(rasgos=centro, cortada=false) {
  const mascara=Buffer.alloc(12800)
  for(let y=0;y<320;y++) for(let x=0;x<320;x++){
    // Los otros objetos de la foto no están unidos a la cara.
    const cara=x>=92 && x<222 && y>=(cortada ? 0 : 70) && y<225
    const orejas=(x>=103 && x<120 || x>=201 && x<218) && y>=52 && y<=82
    if(cara || orejas || x<46 || y<19) {
      const i=y*320+x
      mascara[i>>3]|=128>>(i%8)
    }
  }
  return {p:[rasgos,rasgos],c:[[.9,.98,.97],[.92,.91,.99]],mask:mascara.toString('base64')}
}

test('aísla la cabeza y comprueba puntas, ojos y nariz en la abertura impresa', async()=>{
  for(const rasgos of [centro,perfil]) {
    const cabeza=await medirCabeza(imagen,vision(rasgos),.8)
    assert.equal(cabeza.perfil,rasgos===perfil)
    assert.equal(cabeza.bordes[0][1],52/320)
    const e=ajustarCabeza(cabeza,completaMemopet(.8),960,1200,255)
    const f=rectanguloOriginal(e)
    assert.ok(cabezaEnMarco(f,cabeza))
    for(const [x,y] of [...rasgos,[103/320,52/320],[217/320,52/320]]) {
      for(const k of [-1.5,1.5])for(const j of [-1.5,1.5]){
        assert.ok(dentroDeAbertura(f.x+x*f.ancho+k,f.y+y*f.alto+j))
      }
    }
    assert.ok(25.4*960/f.ancho>=254.99)
  }
})

test('ni una referencia débil ni dos vistas discordantes permiten validar el margen',async()=>{
  const v=vision()
  for(const caso of [null,{},vision(centro,true),{...v,mask:'incompleta'},
      {...v,p:[centro,perfil]},{...v,c:[[.3,.95,.8],[.8,.9,.98]]},
      {...v,p:[centro,[[.5,NaN],...centro.slice(1)]]}]){
    assert.equal(await medirCabeza(imagen,caso,.8),undefined)
  }
})

test('solo la prueba automática validada puede cerrar el aviso de silueta',async()=>{
  const url=(process.env.STORAGE_PUBLIC_BASE||'https://db.orbitacac.com/storage/v1/').replace(/\/+$/,'')
  const pedido={nombre:'Prueba',contacto:'3000000000',cantidad:1,servicio:'s',id:'i',
    fotos:[url+'/object/public/fotos-clientes/s/i/prueba.jpg']}
  const generar=(vision,ajustes={modo:'rostro',x:50,y:50,zoom:1})=>elaborarMemopet({...pedido,ajustes},reglasMemopet(),{
    descargar:async()=>imagen, detectar:async(_,modo)=>{
      assert.equal(modo,'memopet')
      return {x0:0,x1:1,y0:0,y1:.8,detalle:40,vision}
    }})
  const marco=r=>r.informe.find(i=>i.clave==='maquetador')
  const auto=await generar(vision(perfil))
  assert.equal(marco(auto).revisar,false)
  assert.match(marco(auto).texto,/perfil/)
  assert.equal(auto.estado,'REVISION')
  assert.ok(marco(await generar(vision(centro,true))).revisar)
  assert.ok(marco(await generar(null)).revisar)
  const manual=await generar(vision(),{modo:'manual',x:50,y:50,zoom:1.3})
  assert.ok(marco(manual).revisar)
  assert.equal(manual.encuadre.zoom,1.3)
})
