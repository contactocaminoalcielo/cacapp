import {render} from './herbario.mjs'
import {readFile} from 'node:fs/promises'
const photo=await readFile(new URL('./public/img/pet.jpg',import.meta.url))
const vertical=process.argv.includes('vertical')
try{
await render({name:vertical?'María Bonita':'Bruno',date:vertical?'2024-02-29':'2026-12-08',compositionId:vertical?'MemorialVertical':'Memorial',outPath:process.argv[2]},photo)
console.log('OK')
}catch(e){console.error(e.stderr?.toString()||e);process.exitCode=1}
