import {strict as assert} from 'node:assert'
import {auto,identify} from './rules.mjs'
const start='2026-12-17T18:00:00Z'
const urls=[1,2,3].map(n=>'https://db.orbitacac.com/storage/v1/object/public/fotos-clientes/S/I/'+n+'.jpg')
const row={service:'S',item:'I',name:'Prueba',urls,expected:3,copies:'1',received:start}
assert(auto(identify(row),start))
assert(!auto(identify({...row,received:'2026-12-16'}),start))
assert(!auto(identify(row),''))
for(const change of [{copies:2},{urls:urls.slice(1)},{item:'otro'},{service:'otro'},{name:''},{urls:[...urls.slice(1),urls[0]+'/../b']}])assert(!identify({...row,...change}).ok)
assert.notEqual(identify(row).id,identify({...row,urls:urls.toReversed()}).id)
console.log('OK fechas, aislamiento, selección, origen y orden')
