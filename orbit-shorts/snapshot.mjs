import {pool} from '../src/db.js'
import {identify,sql} from './rules.mjs'
const entries=(await pool.query(sql)).rows.map(identify)
await pool.end()
if(entries.length!==5 || entries.some(p=>!p.ok) || new Set(entries.map(p=>p.id)).size!==5)throw Error('Verificar de nuevo el lote solicitado.')
console.log("SHORTS_INICIALES='"+JSON.stringify(entries.map(p=>p.id))+"'")
console.log('SHORTS_DESDE='+new Date().toISOString())
