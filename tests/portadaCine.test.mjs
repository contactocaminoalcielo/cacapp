import {test} from 'node:test'
import assert from 'node:assert/strict'
import {portadaCine} from '../src/pages/portadaCine.mjs'

function caso(){
  const video={duration:72,videoWidth:1920,videoHeight:1080,readyState:2,
    removeAttribute(){delete this.src},load(){this.released=true}}
  const canvas={getContext(){return {drawImage(v){canvas.origen=v.src}}},toDataURL(){return canvas.origen}}
  const result=[]
  const release=portadaCine('blob:prueba',s=>result.push(s),{createElement:k=>k==='video'?video:canvas})
  return {video,canvas,result,release}
}
test('la portada usa el mismo archivo a los tres segundos',()=>{
  const {video,canvas,result,release}=caso()
  video.onloadedmetadata()
  assert.equal(video.currentTime,3)
  video.onseeked()
  assert.deepEqual(result,['blob:prueba'])
  assert.deepEqual([canvas.width,canvas.height],[960,540])
  assert.ok(video.released)
  release()
})
test('cambiar de corte descarta cualquier fotograma pendiente',()=>{
  const {video,result,release}=caso()
  const tarde=video.onseeked
  release()
  tarde()
  assert.deepEqual(result,[])
  assert.equal(video.onseeked,null)
})
test('si falla la decodificación no se muestra una portada ajena',()=>{
  for(const trigger of ['onerror','onseeked']){
    const {video,result}=caso()
    video.readyState=0
    video[trigger]()
    assert.ok(video.released)
    assert.deepEqual(result,[])
  }
})
