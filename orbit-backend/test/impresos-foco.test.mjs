import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { focoVisual } from '../src/impresos/foco.js'

function escena(cx,cy) {
  const width=640, height=480, pixeles=Buffer.alloc(width*height,150)
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    if (Math.hypot(x-cx*width,y-cy*height)<55) {
      pixeles[y*width+x]=(Math.floor(x/7)+Math.floor(y/7))%2 ? 230 : 20
    }
  }
  return sharp(pixeles,{raw:{width,height,channels:1}})
}

function cerca(foco,x,y) {
  assert.ok(foco && Math.hypot(foco.x-x,foco.y-y)<.06,JSON.stringify(foco))
}

test('Busca detalle tanto a la izquierda como a la derecha sin forzar el centro',async()=>{
  for (const [x,y] of [[.20,.26],[.72,.32],[.56,.61]]) {
    const imagen=await escena(x,y).png().toBuffer()
    cerca(await focoVisual(imagen),x,y)
  }
})

test('La guía comparte las coordenadas de impresión tras la orientación EXIF',async()=>{
  const foto=await escena(.26,.30).withMetadata({orientation:6}).jpeg().toBuffer()
  cerca(await focoVisual(foto),.70,.26)
})

test('Sin contraste útil o con muy pocos píxeles evita proponer un foco',async()=>{
  for (const background of ['#fafafa','#242424',{r:0,g:0,b:0,alpha:0}]) {
    const plana=await sharp({create:{width:640,height:480,channels:4,background}}).png().toBuffer()
    assert.equal(await focoVisual(plana),null)
  }
  const pequena=await escena(.22,.33).resize(12).png().toBuffer()
  assert.equal(await focoVisual(pequena),null)
})
