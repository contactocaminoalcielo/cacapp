import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {MARCO,recorte,normalizarAjuste,filtroFoto} from '../orbit-backend/memorial/encuadre.mjs'

test('El marco de Herbario se llena sin deformar ni agregar un zoom oculto',()=>{
  assert.deepEqual(recorte(590,562,{}),{w:590,h:562,x:0,y:0})
  assert.deepEqual(recorte(590,1300,{}),{w:590,h:562,x:0,y:244})
  assert.deepEqual(recorte(590,1300,{posY:50}),{w:590,h:562,x:0,y:369})
  assert.deepEqual(recorte(1350,562,{posX:100}),{w:590,h:562,x:760,y:0})
  assert.deepEqual(recorte(1180,1124,{zoom:2,posX:0,posY:100}),{w:590,h:562,x:0,y:562})
  assert.equal(filtroFoto({}).includes('gblur'),false)
  assert.equal(filtroFoto({modo:'completa'}).includes('gblur'),true)
})
test('Admite los ajustes anteriores y no concatena texto libre en FFmpeg',()=>{
  assert.equal(normalizarAjuste(null),null)
  assert.deepEqual(normalizarAjuste({zoom:9,posY:-1,posX:0}),{zoom:3,posX:0,posY:0})
  const a=normalizarAjuste({zoom:'2.5',posX:'100',posY:'0',fotoVista:'privada'})
  assert.deepEqual(a,{zoom:2.5,posX:100,posY:0})
  assert.equal(filtroFoto({posX:"-bad-filter"}),filtroFoto({}))
  assert.deepEqual(normalizarAjuste({modo:'completa',posX:100,zoom:2}),{modo:'completa',zoom:1,posX:50,posY:50})
})
const ffmpeg=spawnSync('ffmpeg',['-version']).status===0
test('Las coordenadas del editor corresponden a píxeles reales en FFmpeg', {skip:!ffmpeg},()=>{
  const {ancho,alto}=MARCO
  for(const [w,h,a] of [[455,1001,{}],[1201,499,{posX:10}],[810,1080,{zoom:1.65,posX:0,posY:100}],
    [755,847,{zoom:2.2,posX:100,posY:5}],[800,1500,{posY:0}],[992,477,{posX:100}]]){
    const image=Buffer.alloc(w*h*3)
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      image[3*(y*w+x)]=Math.round(255*x/(w-1))
      image[3*(y*w+x)+1]=Math.round(255*y/(h-1))
    }
    const result=spawnSync('ffmpeg',['-v','error','-filter_complex_threads','1',
      '-f','rawvideo','-pix_fmt','rgb24','-s',w+'x'+h,'-i','pipe:0',
      '-filter_complex',filtroFoto(a),'-map','[pic]','-frames:v','1','-threads','1','-f','rawvideo','pipe:1'],
      {input:image,maxBuffer:2000000,timeout:20000})
    assert.equal(result.status,0,result.stderr?.toString())
    assert.equal(result.stdout.length,ancho*alto*3)
    const c=recorte(w,h,a)
    for(const x of [4,295,585])for(const y of [4,281,557]){
      const offset=(y*ancho+x)*3
      assert.ok(Math.abs(result.stdout[offset]-255*(c.x+x*c.w/ancho)/w)<=2)
      assert.ok(Math.abs(result.stdout[offset+1]-255*(c.y+y*c.h/alto)/h)<=2)
    }
  }
})
