import { useState, useEffect, useRef, useMemo } from 'react'
import { useConfirm } from '@/contexts/ConfirmContext'
import Topbar from '@/components/layout/Topbar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { FiltroChecklist, valoresParaConsulta } from '@/components/ui/filtro-checklist'
import { Textarea } from '@/components/ui/textarea'
import { Modal } from '@/components/ui/dialog'
import { TableWrap, Table, Th, Td, Tr } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { LocalidadSelect, LOCALIDADES_BOGOTA } from '@/components/ui/localidad-select'
import { HorarioEditor } from '@/components/ui/horario-editor'
import { db, dbTodo } from '@/lib/supabase'
import { agruparRefresco } from '@/lib/realtime'
import { useAuth } from '@/contexts/AuthContext'
import { fmt, parsearErrorDB, today } from '@/lib/utils'
import { aplicarRecalculoPorPeso, comisionInconsistente, COLS_CONSISTENCIA_COMISION } from '@/lib/precios'
import { edadALaFecha } from '@/lib/afiliaciones'
import { quitarItemServicio, precioSugeridoItem, recategorizacionesPorServicio, trazaValor, idsServiciosRecatPorValidar } from '@/lib/servicios'
import RecatBadges from '@/components/RecatBadges'
import { textoCambioRango } from '@/lib/recategorizacion'
import TabAutorizaciones from '@/components/gestion/TabAutorizaciones'
import { Plus, Search, Trash2, ArrowUpCircle, ArrowDownCircle, History, Upload, Download, CheckCircle2, XCircle, AlertTriangle, FileDown } from 'lucide-react'
import { ESTADO_COLOR, ESTADO_LABEL, FECHA_CORTE } from '@/lib/constants'
import FichaServicio from '@/components/servicio/FichaServicio'
import { ALIADOS_COLUMNAS } from '@/lib/aliados'

// Edad de la mascota para mostrar: no se guarda cruda sino declarada en una
// fecha (migración 056), así envejece sola. El fallback a `edad_anios` cubre
// filas viejas que quedaron sin la fecha de declaración.
const edadMostrada = m => {
  const e = edadALaFecha(m) ?? m.edad_anios
  return e == null ? '-' : `${e} año${e === 1 ? '' : 's'}`
}

// Convierte solo los campos indicados a null cuando están vacíos (para enums/FK opcionales)
const nullify = (obj, keys) => {
  const out = { ...obj }
  keys.forEach(k => { if (out[k] === '') out[k] = null })
  return out
}

function useSearch(data, fields) {
  const [q, setQ] = useState('')
  // Cada palabra debe aparecer en ALGÚN campo, sin importar tildes ni mayúsculas.
  // Antes se comparaba la frase entera contra cada campo por separado, así que
  // "Sandra Rodriguez" no encontraba a nombre=Sandra / apellido=Rodríguez.
  const norm = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const palabras = norm(q).split(/\s+/).filter(Boolean)
  const filtered = !palabras.length ? data : data.filter(item => {
    const texto = fields.map(f => norm(item[f])).join(' ')
    return palabras.every(p => texto.includes(p))
  })
  return { q, setQ, filtered }
}

// ─── CSV parser genérico ───────────────────────────────────────────────────────
function parsearCSV(texto) {
  const lineas = texto.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim())
  if (lineas.length < 2) return { headers: [], filas: [] }

  // Detectar delimitador automáticamente (coma o punto y coma)
  const delim = (lineas[0].split(';').length > lineas[0].split(',').length) ? ';' : ','

  function parsearLinea(linea) {
    const campos = []
    let dentro = false, campo = ''
    for (let i = 0; i < linea.length; i++) {
      const c = linea[i]
      if (c === '"') { dentro = !dentro }
      else if (c === delim && !dentro) { campos.push(campo.trim()); campo = '' }
      else { campo += c }
    }
    campos.push(campo.trim())
    return campos
  }

  const headers = parsearLinea(lineas[0]).map(h => h.toLowerCase().trim()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // quitar tildes
    .replace(/\s+/g, '_'))
  const filas = lineas.slice(1).map((l, i) => {
    const vals = parsearLinea(l)
    const obj = {}
    headers.forEach((h, j) => { obj[h] = vals[j] ?? '' })
    obj._linea = i + 2
    return obj
  }).filter(f => Object.values(f).some(v => v && v !== ''))

  return { headers, filas }
}

// ─── Importar CSV Aliados ──────────────────────────────────────────────────────
const ALIADO_HEADER_MAP = {
  nombre:             'nombre',
  nit_cedula:         'identificacion_nit',
  nit:                'identificacion_nit',
  identificacion_nit: 'identificacion_nit',
  cedula:             'identificacion_nit',
  contacto_nombre:    'contacto_nombre',
  contacto:           'contacto_nombre',
  whatsapp:           'whatsapp',
  telefono:           'telefono',
  ciudad:             'ciudad',
  localidad:          'localidad',
  barrio:             'barrio',
  direccion:          'direccion',
  modalidad_comision: 'modalidad_comision',
  modalidad:          'modalidad_comision',
  comision:           'modalidad_comision',
  vip:                'vip',
}

const MODALIDAD_MAP = {
  facturacion_mensual:  'FACTURACION_MENSUAL',
  facturacion:          'FACTURACION_MENSUAL',
  mensual:              'FACTURACION_MENSUAL',
  descuento_inmediato:  'DESCUENTO_INMEDIATO',
  descuento:            'DESCUENTO_INMEDIATO',
  inmediato:            'DESCUENTO_INMEDIATO',
  credito_acumulado:    'CREDITO_ACUMULADO',
  credito:              'CREDITO_ACUMULADO',
  acumulado:            'CREDITO_ACUMULADO',
}

function normalizarModalidad(val) {
  if (!val) return 'FACTURACION_MENSUAL'
  const key = val.toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '_')
  return MODALIDAD_MAP[key] || 'FACTURACION_MENSUAL'
}

function normalizarVip(val) {
  if (!val) return false
  const v = val.toLowerCase().trim()
  return ['si', 'sí', '1', 'true', 'verdadero', 'yes', 'vip'].includes(v)
}

function validarFilaAliado(fila, headers) {
  const mapped = {}
  headers.forEach(h => {
    const destino = ALIADO_HEADER_MAP[h]
    if (destino && fila[h] !== undefined) mapped[destino] = fila[h]
  })

  const errores = []
  if (!mapped.nombre?.trim()) errores.push('Nombre requerido')

  const modalidad = normalizarModalidad(mapped.modalidad_comision)
  const validas = ['FACTURACION_MENSUAL', 'DESCUENTO_INMEDIATO', 'CREDITO_ACUMULADO']
  if (mapped.modalidad_comision && !validas.includes(modalidad)) {
    errores.push(`Modalidad inválida: "${mapped.modalidad_comision}"`)
  }

  const row = {
    nombre:             (mapped.nombre || '').trim(),
    identificacion_nit: (mapped.identificacion_nit || '').trim() || null,
    contacto_nombre:    (mapped.contacto_nombre || '').trim() || null,
    whatsapp:           (mapped.whatsapp || '').trim() || null,
    telefono:           (mapped.telefono || '').trim() || null,
    ciudad:             (mapped.ciudad || '').trim() || 'Bogotá',
    localidad:          (mapped.localidad || '').trim() || null,
    barrio:             (mapped.barrio || '').trim() || null,
    direccion:          (mapped.direccion || '').trim() || null,
    modalidad_comision: modalidad,
    vip:                normalizarVip(mapped.vip),
    activo:             true,
  }

  return { row, errores, linea: fila._linea }
}

const TEMPLATE_CSV = `nombre;nit_cedula;contacto_nombre;whatsapp;telefono;ciudad;localidad;barrio;direccion;modalidad_comision;vip
Veterinaria El Bosque;900123456;Dr. Juan Pérez;3001234567;6012345678;Bogotá;Chapinero;El Bosque;Calle 72 # 14-20;FACTURACION_MENSUAL;NO
Clínica Veterinaria Norte;900654321;Dra. Ana López;3109876543;;Bogotá;Usaquén;Santa Bárbara;Carrera 15 # 118-30;DESCUENTO_INMEDIATO;SI
`

function descargarTemplate() {
  const blob = new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = 'plantilla_aliados.csv'
  a.click(); URL.revokeObjectURL(url)
}

function ImportarAliadosModal({ onClose, onImportado }) {
  const [fase, setFase]         = useState('upload')  // upload | preview | done
  const [filas, setFilas]       = useState([])
  const [headers, setHeaders]   = useState([])
  const [saving, setSaving]     = useState(false)
  const [resultado, setResultado] = useState(null)
  const [dragOver, setDragOver] = useState(false)

  function procesarArchivo(file) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = e => {
      const texto = e.target.result
      const { headers: hs, filas: fs } = parsearCSV(texto)
      const tieneNombre = hs.some(h => ALIADO_HEADER_MAP[h] === 'nombre')
      if (!tieneNombre) {
        alert('El archivo no tiene columna "nombre". Descarga la plantilla y úsala como base.')
        return
      }
      setHeaders(hs)
      setFilas(fs.map(f => validarFilaAliado(f, hs)))
      setFase('preview')
    }
    reader.readAsText(file, 'UTF-8')
  }

  const validas   = filas.filter(f => f.errores.length === 0)
  const invalidas = filas.filter(f => f.errores.length > 0)

  async function importar() {
    if (!validas.length) return
    setSaving(true)
    const rows  = validas.map(f => f.row)
    const okList = []
    const errList = []

    // Insertar en lotes de 50 para no sobrecargar
    for (let i = 0; i < rows.length; i += 50) {
      const batch = rows.slice(i, i + 50)
      const { error } = await db.from('aliados').insert(batch)
      if (error) {
        batch.forEach(r => errList.push({ nombre: r.nombre, msg: error.message }))
      } else {
        okList.push(...batch.map(r => r.nombre))
      }
    }

    setSaving(false)
    setResultado({ ok: okList.length, errores: errList })
    setFase('done')
    if (okList.length > 0) onImportado()
  }

  return (
    <Modal open onClose={onClose} title="Importar aliados desde CSV" maxWidth="max-w-2xl">
      {/* ── Fase upload ── */}
      {fase === 'upload' && (
        <div className="space-y-4">
          <div className="rounded-xl p-4 bg-blue-50 border border-blue-200 text-[12px] text-blue-800 space-y-1">
            <p className="font-semibold">Formato esperado del archivo CSV</p>
            <p>Columnas: <code className="bg-blue-100 px-1 rounded">nombre</code> (requerida), nit_cedula, contacto_nombre, whatsapp, telefono, ciudad, localidad, barrio, direccion, modalidad_comision, vip</p>
            <p>Delimitador: coma <strong>(,)</strong> o punto y coma <strong>(;)</strong> — se detecta automáticamente.</p>
            <p><strong>modalidad_comision</strong>: FACTURACION_MENSUAL / DESCUENTO_INMEDIATO / CREDITO_ACUMULADO</p>
            <p><strong>vip</strong>: SI / NO (o 1 / 0)</p>
          </div>

          <button
            onClick={descargarTemplate}
            className="flex items-center gap-2 text-[12px] font-medium text-[#1A5CD8] hover:underline"
          >
            <Download size={14} /> Descargar plantilla de ejemplo
          </button>

          <div
            className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer ${dragOver ? 'border-[#1A5CD8] bg-green-50' : 'border-gray-300 hover:border-[#1A5CD8] hover:bg-gray-50'}`}
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); setDragOver(false); procesarArchivo(e.dataTransfer.files[0]) }}
            onClick={() => document.getElementById('csv-input-aliados').click()}
          >
            <Upload size={28} className="mx-auto mb-2 text-gray-400" />
            <p className="font-semibold text-gray-600 text-[13px]">Arrastra tu archivo CSV aquí</p>
            <p className="text-[11px] text-gray-400 mt-1">o haz clic para seleccionar</p>
            <input
              id="csv-input-aliados"
              type="file"
              accept=".csv,.txt"
              className="hidden"
              onChange={e => procesarArchivo(e.target.files[0])}
            />
          </div>

          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          </div>
        </div>
      )}

      {/* ── Fase preview ── */}
      {fase === 'preview' && (
        <div className="space-y-4">
          {/* Resumen */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl p-3 text-center bg-green-50 border border-green-200">
              <p className="text-[22px] font-bold text-green-700">{validas.length}</p>
              <p className="text-[11px] text-green-600">Listos para importar</p>
            </div>
            <div className={`rounded-xl p-3 text-center border ${invalidas.length > 0 ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'}`}>
              <p className={`text-[22px] font-bold ${invalidas.length > 0 ? 'text-red-600' : 'text-gray-400'}`}>{invalidas.length}</p>
              <p className="text-[11px] text-gray-500">Con errores (se omitirán)</p>
            </div>
            <div className="rounded-xl p-3 text-center bg-gray-50 border border-gray-200">
              <p className="text-[22px] font-bold text-gray-700">{filas.length}</p>
              <p className="text-[11px] text-gray-500">Total en archivo</p>
            </div>
          </div>

          {/* Filas con error */}
          {invalidas.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-1 max-h-32 overflow-y-auto">
              <p className="text-[11px] font-bold text-red-700 mb-1">Filas con error — se omitirán:</p>
              {invalidas.map(f => (
                <p key={f.linea} className="text-[11px] text-red-600">
                  Línea {f.linea}: {f.row.nombre || '(sin nombre)'} — {f.errores.join(', ')}
                </p>
              ))}
            </div>
          )}

          {/* Preview de filas válidas */}
          {validas.length > 0 && (
            <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'rgba(30,80,40,0.12)' }}>
              <div className="px-4 py-2 bg-gray-50 border-b text-[11px] font-bold text-gray-500 uppercase tracking-wide" style={{ borderColor: 'rgba(30,80,40,0.1)' }}>
                Vista previa — primeras {Math.min(validas.length, 8)} filas
              </div>
              <div className="overflow-x-auto max-h-48 overflow-y-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-gray-50 sticky top-0">
                    <tr>
                      {['Nombre','NIT/Cédula','Contacto','WhatsApp','Ciudad','Modalidad','VIP'].map(h => (
                        <th key={h} className="text-left px-3 py-2 font-semibold text-gray-500">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {validas.slice(0, 8).map((f, i) => (
                      <tr key={i} className="border-t" style={{ borderColor: 'rgba(30,80,40,0.06)' }}>
                        <td className="px-3 py-2 font-medium text-gray-900">{f.row.nombre}</td>
                        <td className="px-3 py-2 text-gray-500">{f.row.identificacion_nit || '-'}</td>
                        <td className="px-3 py-2 text-gray-500">{f.row.contacto_nombre || '-'}</td>
                        <td className="px-3 py-2 text-gray-500">{f.row.whatsapp || '-'}</td>
                        <td className="px-3 py-2 text-gray-500">{f.row.ciudad}</td>
                        <td className="px-3 py-2 text-gray-500 text-[10px]">{f.row.modalidad_comision}</td>
                        <td className="px-3 py-2">
                          <span className={`px-1.5 py-0.5 rounded-full font-bold ${f.row.vip ? 'bg-[#FFF3DC] text-[#9A5500]' : 'bg-gray-100 text-gray-400'}`}>
                            {f.row.vip ? 'VIP' : 'No'}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {validas.length > 8 && (
                      <tr><td colSpan={7} className="px-3 py-2 text-center text-[11px] text-gray-400">… y {validas.length - 8} más</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {validas.length === 0 && (
            <div className="rounded-xl p-6 text-center border border-red-200 bg-red-50">
              <XCircle size={28} className="mx-auto mb-2 text-red-500" />
              <p className="font-semibold text-red-700">Ninguna fila válida para importar</p>
              <p className="text-[12px] text-red-500 mt-1">Revisa los errores arriba y corrige el archivo.</p>
            </div>
          )}

          <div className="flex justify-between">
            <Button variant="secondary" onClick={() => setFase('upload')}>← Cambiar archivo</Button>
            <Button onClick={importar} disabled={saving || validas.length === 0}>
              <Upload size={13} /> {saving ? 'Importando...' : `Importar ${validas.length} aliado${validas.length !== 1 ? 's' : ''}`}
            </Button>
          </div>
        </div>
      )}

      {/* ── Fase done ── */}
      {fase === 'done' && resultado && (
        <div className="space-y-4">
          {resultado.ok > 0 && (
            <div className="rounded-xl p-5 text-center bg-green-50 border border-green-200">
              <CheckCircle2 size={36} className="mx-auto mb-2 text-green-600" />
              <p className="text-[20px] font-bold text-green-700">{resultado.ok} aliado{resultado.ok !== 1 ? 's' : ''} importado{resultado.ok !== 1 ? 's' : ''}</p>
            </div>
          )}
          {resultado.errores.length > 0 && (
            <div className="rounded-xl p-4 bg-red-50 border border-red-200 space-y-1">
              <p className="text-[12px] font-bold text-red-700">{resultado.errores.length} error{resultado.errores.length !== 1 ? 'es' : ''} al insertar:</p>
              {resultado.errores.map((e, i) => (
                <p key={i} className="text-[11px] text-red-600">{e.nombre}: {e.msg}</p>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button onClick={onClose}>Cerrar</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

// --- CLIENTES TAB ---
function TabClientes({ isAdmin }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [data, setData] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const { q, setQ, filtered } = useSearch(data, ['nombre','apellido','cedula_nit','whatsapp','email'])

  const primeraCarga = useRef(true)
  useEffect(() => {
    cargar()
    const refrescar = agruparRefresco(() => cargar())
    const canal = db
      .channel('gestion-clientes-cambios')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clientes' }, refrescar)
      .subscribe()
    return () => { refrescar.cancelar(); db.removeChannel(canal) }
  }, [])
  // Solo la primera carga muestra "Cargando...": las recargas por realtime pasan
  // en segundo plano para no vaciar la tabla bajo los pies del usuario.
  async function cargar() {
    if (primeraCarga.current) setLoading(true)
    // Paginado: son mas de 1000 y el servidor corta ahi en silencio (ver dbTodo).
    const d = await dbTodo(() => db.from('clientes').select('*').order('nombre').order('id_cliente'))
    setData(d)
    primeraCarga.current = false
    setLoading(false)
  }
  function abrir(item) {
    setSelected(item || { nuevo: true })
    setForm(item ? {
      nombre: item.nombre || '', apellido: item.apellido || '',
      cedula_nit: item.cedula_nit || '', whatsapp: item.whatsapp || '',
      telefono: item.telefono || '', telefono2: item.telefono2 || '', email: item.email || '',
      direccion: item.direccion || '', ciudad: item.ciudad || 'Bogotá',
      tipo_cliente: item.tipo_cliente || 'NORMAL', activo: item.activo !== false,
    } : { nombre:'',apellido:'',cedula_nit:'',whatsapp:'',telefono:'',telefono2:'',email:'',direccion:'',ciudad:'Bogotá',tipo_cliente:'NORMAL',activo:true })
  }
  async function guardar() {
    if (!form.nombre?.trim()) { await showAlert('El nombre es requerido.', { title: 'Campo requerido', variant: 'warning' }); return }
    setSaving(true)
    const body = nullify(form, ['tipo_cliente'])
    const { error } = selected?.id_cliente
      ? await db.from('clientes').update(body).eq('id_cliente', selected.id_cliente)
      : await db.from('clientes').insert(body)
    setSaving(false)
    if (error) { await showAlert(parsearErrorDB(error), { title: 'Error al guardar' }); return }
    await cargar()
    setSelected(null)
  }
  async function eliminar(c) {
    if (!await confirm(`Esta acción no se puede deshacer.`, { title: `¿Eliminar a ${c.nombre} ${c.apellido || ''}?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('clientes').delete().eq('id_cliente', c.id_cliente)
    if (error) {
      if (error.code === '23503') {
        if (await confirm(`Tiene servicios o mascotas registradas y no se puede eliminar.\n¿Marcarlo como INACTIVO en su lugar?`, { title: 'No se puede eliminar', variant: 'warning', confirmLabel: 'Marcar inactivo', cancelLabel: 'Cancelar' })) {
          await db.from('clientes').update({ activo: false }).eq('id_cliente', c.id_cliente)
          await cargar()
        }
      } else {
        await showAlert(parsearErrorDB(error), { title: 'Error al eliminar' })
      }
      return
    }
    await cargar()
  }
  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8" placeholder="Buscar..." value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {isAdmin && <Button size="sm" onClick={() => abrir(null)}><Plus size={14} /> Nuevo</Button>}
      </div>
      {loading ? <div className="text-center py-8 text-ink3">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Nombre</Th><Th>Cédula</Th><Th>WhatsApp</Th><Th>Ciudad</Th><Th>Tipo</Th><Th>Activo</Th>{isAdmin && <Th></Th>}</tr></thead>
          <tbody>
            {filtered.map(c => (
              <Tr key={c.id_cliente}>
                <Td><div className="font-semibold text-ink">{c.nombre} {c.apellido}</div></Td>
                <Td className="text-ink3">{c.cedula_nit}</Td>
                <Td className="text-ink3">{c.whatsapp}</Td>
                <Td className="text-ink3">{c.ciudad}</Td>
                <Td className="text-ink3">{c.tipo_cliente}</Td>
                <Td><span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${c.activo ? 'bg-green-light text-primary-dark' : 'bg-[#F0F0F0] text-[#555]'}`}>{c.activo ? 'Sí' : 'No'}</span></Td>
                {isAdmin && (
                  <Td>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => abrir(c)}>Editar</Button>
                      <button onClick={() => eliminar(c)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table></TableWrap>
      )}
      {selected && (
        <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.id_cliente ? 'Editar cliente' : 'Nuevo cliente'} maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              {[['nombre','Nombre',80,true],['apellido','Apellido',80,true],['cedula_nit','Cédula/NIT',30,false],['whatsapp','WhatsApp',20,false],['telefono','2do contacto',20,false],['telefono2','3er contacto',20,false],['email','Email',null,false],['ciudad','Ciudad',80,true],['direccion','Dirección',null,true]].map(([k,l,ml,uc]) => (
                <div key={k} className={k === 'direccion' ? 'col-span-2' : ''}>
                  <label className="text-[11px] font-bold text-ink3 block mb-1">{l}</label>
                  <Input value={form[k] || ''} onChange={e => setForm(p => ({ ...p, [k]: uc ? e.target.value.toUpperCase() : e.target.value }))} {...(ml ? { maxLength: ml } : {})} />
                </div>
              ))}
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Tipo cliente</label>
                <Select value={form.tipo_cliente || 'NORMAL'} onChange={e => setForm(p => ({ ...p, tipo_cliente: e.target.value }))}>
                  <option value="NORMAL">Normal</option>
                  <option value="VIP">VIP</option>
                  <option value="RECURRENTE">Recurrente</option>
                </Select>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// --- MASCOTAS TAB ---
function TabMascotas({ isAdmin, canEdit }) {
  const { confirm, alert: showAlert } = useConfirm()
  // Autor de la recategorización (la novedad quedaba sin quién).
  const { personalData } = useAuth()
  const [data, setData] = useState([])
  const [especies, setEspecies] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const { q, setQ, filtered } = useSearch(data, ['nombre','raza'])

  const primeraCarga = useRef(true)
  useEffect(() => {
    cargar()
    const refrescar = agruparRefresco(() => cargar())
    const canal = db
      .channel('gestion-mascotas-cambios')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mascotas' }, refrescar)
      .subscribe()
    return () => { refrescar.cancelar(); db.removeChannel(canal) }
  }, [])
  async function cargar() {
    if (primeraCarga.current) setLoading(true)
    // 🩸 Paginado. Con 1.216 mascotas, el corte mudo del servidor en 1000 dejaba
    // fuera todo lo que empieza por T o mas: THONAS EMILIO existia, salia en
    // Historial y no habia forma de abrirlo aqui para corregirle el nombre.
    const [d, { data: esp }] = await Promise.all([
      dbTodo(() => db.from('mascotas')
        .select('*, especies(nombre), clientes(nombre,apellido)')
        .order('nombre').order('id_mascota')),
      db.from('especies').select('*').order('nombre'),
    ])
    setData(d)
    setEspecies(esp || [])
    primeraCarga.current = false
    setLoading(false)
  }
  function abrir(item) {
    setSelected(item || { nuevo: true })
    // `edad` es solo del formulario (en años cumplidos hoy); `edad_original`
    // guarda con qué llegó para no reescribir la fecha de declaración si el
    // coordinador vino a editar otra cosa. Ninguna de las dos es columna de la DB.
    const edadActual = item ? (edadALaFecha(item) ?? item.edad_anios) : null
    setForm(item ? {
      nombre: item.nombre || '', especie_id: item.especie_id || '',
      raza: item.raza || '', sexo: item.sexo || 'Macho',
      peso_kg: item.peso_kg || '', tamano: item.tamano || 'Mediano', notas: item.notas || '',
      edad: edadActual == null ? '' : String(edadActual),
      edad_original: edadActual == null ? '' : String(edadActual),
    } : { nombre:'',especie_id:'',raza:'',sexo:'Macho',peso_kg:'',tamano:'Mediano',notas:'',edad:'',edad_original:'' })
  }
  async function guardar() {
    if (!form.nombre?.trim()) { await showAlert('El nombre es requerido.', { title: 'Campo requerido', variant: 'warning' }); return }
    setSaving(true)
    const pesoNuevo  = parseFloat(form.peso_kg)       || 0
    const pesoPrevio = parseFloat(selected?.peso_kg)  || 0
    const especieId  = parseInt(form.especie_id || selected?.especie_id) || 0
    // `edad`/`edad_original` no son columnas: se traducen a edad_anios +
    // edad_declarada_en, y solo si el coordinador cambió el número (si no, se
    // dejan intactas para no correrle el cumpleaños a la mascota).
    const { edad, edad_original, ...campos } = form
    const edadNum = parseInt(edad)
    const edadCols = String(edad ?? '').trim() === String(edad_original ?? '').trim()
      ? {}
      : Number.isFinite(edadNum) && edadNum >= 0
        ? { edad_anios: edadNum, edad_declarada_en: today() }
        : { edad_anios: null, edad_declarada_en: null }
    const body = nullify({ ...campos, peso_kg: pesoNuevo, ...edadCols }, ['especie_id'])
    const { error } = selected?.id_mascota
      ? await db.from('mascotas').update(body).eq('id_mascota', selected.id_mascota)
      : await db.from('mascotas').insert(body)
    setSaving(false)
    if (error) { await showAlert(parsearErrorDB(error), { title: 'Error al guardar' }); return }

    // Si se editó el peso —o la ESPECIE, que decide si paga tarifa felino o
    // tarifa por peso de perro— verificar si los servicios activos cambian de
    // rango de precio. Antes solo miraba el peso: reclasificar una mascota
    // (p. ej. de "Hámster" a "Cobayo") dejaba el precio viejo.
    const especiePrevia = parseInt(selected?.especie_id) || 0
    const cambioEspecie = !!especieId && especieId !== especiePrevia
    if (selected?.id_mascota && (Math.abs(pesoNuevo - pesoPrevio) > 0.01 || cambioEspecie)) {
      await ofrecerRecalcularPrecio(selected.id_mascota, pesoPrevio, pesoNuevo, especieId, cambioEspecie ? 'especie' : 'peso', especiePrevia)
    }

    await cargar(); setSelected(null)
  }

  // Al cambiar el peso o la especie, el precio (y la comisión) de los servicios
  // activos se recalcula y actualiza AUTOMÁTICAMENTE si entró a otro rango. Solo
  // se informa del cambio aplicado (no se pregunta). Lógica en lib/precios.js.
  async function ofrecerRecalcularPrecio(mascotaId, pesoPrevio, pesoNuevo, especieId, motivo = 'peso', especiePrevia = null) {
    const porEspecie = motivo === 'especie'
    let cambios
    try {
      cambios = await aplicarRecalculoPorPeso(mascotaId, pesoNuevo, especieId, motivo, {
        pesoAnterior: pesoPrevio || null, especieAnterior: especiePrevia || null,
        origen: 'GESTION', registradoPor: personalData?.id || null,
      })
    } catch (e) {
      // Los datos ya quedaron guardados; si el recálculo falla debe verse, no morir en silencio
      await showAlert(`La mascota se guardó, pero no se pudo recalcular el precio del servicio: ${e.message}`, { title: 'Recálculo de precio falló', variant: 'warning' })
      return
    }
    if (!cambios.length) return

    const detalleCambios = cambios.map(c => {
      const lineas = [`${c.planNombre}: ${fmt(c.valorAntes)} → ${fmt(c.valorDespues)}`]
      // De qué rango a qué rango (REPORTE ORBIT 1-dic): es lo que hay que validar.
      const rango = textoCambioRango(c)
      if (rango) lineas.push(`Rango: ${rango}`)
      if (c.comisionDespues != null) lineas.push(`Comisión aliado: ${fmt(c.comisionAntes)} → ${fmt(c.comisionDespues)}`)
      return lineas.join('\n')
    }).join('\n\n')

    await showAlert(
      porEspecie
        ? `Se actualizó el precio según la especie corregida (${pesoNuevo} kg):\n\n${detalleCambios}`
        : `Se actualizó el precio según el nuevo peso (${pesoNuevo} kg):\n\n${detalleCambios}`,
      { title: porEspecie ? 'Precio actualizado por especie' : 'Precio actualizado por peso' }
    )
  }
  async function eliminar(m) {
    if (!await confirm(`Esta acción no se puede deshacer.`, { title: `¿Eliminar a ${m.nombre}?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('mascotas').delete().eq('id_mascota', m.id_mascota)
    if (error) {
      if (error.code === '23503') {
        await showAlert(`${m.nombre} tiene servicios registrados y no se puede eliminar.\nSi necesitas desactivarla, edita el registro del cliente.`, { title: 'No se puede eliminar', variant: 'warning' })
      } else {
        await showAlert(parsearErrorDB(error), { title: 'Error al eliminar' })
      }
      return
    }
    await cargar()
  }
  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8" placeholder="Buscar..." value={q} onChange={e => setQ(e.target.value)} />
        </div>
      </div>
      {loading ? <div className="text-center py-8 text-ink3">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Nombre</Th><Th>Especie</Th><Th>Raza</Th><Th>Peso</Th><Th>Edad</Th><Th>Cliente</Th>{(canEdit || isAdmin) && <Th></Th>}</tr></thead>
          <tbody>
            {filtered.map(m => (
              <Tr key={m.id_mascota}>
                <Td className="font-semibold text-ink">{m.nombre}</Td>
                <Td className="text-ink3">{m.especies?.nombre}</Td>
                <Td className="text-ink3">{m.raza || '-'}</Td>
                <Td className="text-ink3">{m.peso_kg}kg</Td>
                <Td className="text-ink3">{edadMostrada(m)}</Td>
                <Td className="text-ink3">{m.clientes?.nombre} {m.clientes?.apellido}</Td>
                {(canEdit || isAdmin) && (
                  <Td>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => abrir(m)}>Editar</Button>
                      {isAdmin && (
                        <button onClick={() => eliminar(m)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table></TableWrap>
      )}
      {selected && (
        <Modal open={!!selected} onClose={() => setSelected(null)} title="Editar mascota" maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Nombre</label><Input value={form.nombre||''} onChange={e => setForm(p => ({...p,nombre:e.target.value}))} /></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Especie</label>
              <Select value={form.especie_id||''} onChange={e => setForm(p => ({...p,especie_id:e.target.value}))}>
                <option value="">Seleccionar...</option>
                {especies.map(e => <option key={e.id} value={e.id}>{e.nombre}</option>)}
              </Select></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Raza</label><Input value={form.raza||''} onChange={e => setForm(p => ({...p,raza:e.target.value}))} /></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Peso (kg)</label><Input type="text" inputMode="decimal" placeholder="Ej: 28.5" value={form.peso_kg||''} onChange={e => setForm(p => ({...p,peso_kg:e.target.value.replace(',','.')}))} /></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Edad (años cumplidos hoy)</label><Input type="number" min="0" max="40" placeholder="Ej: 7" value={form.edad||''} onChange={e => setForm(p => ({...p,edad:e.target.value}))} /></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Sexo</label>
              <Select value={form.sexo||'Macho'} onChange={e => setForm(p => ({...p,sexo:e.target.value}))}>
                <option value="Macho">Macho</option><option value="Hembra">Hembra</option>
              </Select></div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Tamaño</label>
              <Select value={form.tamano||'Mediano'} onChange={e => setForm(p => ({...p,tamano:e.target.value}))}>
                <option value="Mini">Mini</option><option value="Pequeño">Pequeño</option><option value="Mediano">Mediano</option><option value="Grande">Grande</option><option value="Gigante">Gigante</option>
              </Select></div>
            <div className="col-span-2"><label className="text-[11px] font-bold text-ink3 block mb-1">Notas</label><Textarea value={form.notas||''} onChange={e => setForm(p => ({...p,notas:e.target.value}))} /></div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// --- ALIADOS TAB ---
// La localidad del aliado es texto libre (CSV, formularios viejos): se compara
// sin tildes ni mayúsculas contra el catálogo, igual que `normalizar_localidad`
// en la DB (migración 177), para que "ENGATIVA" y "Engativá" sean la misma.
const sinTildes = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
const ALIAS_LOCALIDAD = Object.fromEntries([
  ...LOCALIDADES_BOGOTA.map(l => [sinTildes(l), l]),
  ['candelaria', 'La Candelaria'], ['martires', 'Los Mártires'],
  ['rafael uribe', 'Rafael Uribe Uribe'], ['santafe', 'Santa Fe'],
])
function localidadAliado(a) {
  const ciudad = sinTildes(a.ciudad)
  if (ciudad && !ciudad.startsWith('bogota')) return 'Fuera de Bogotá'
  return ALIAS_LOCALIDAD[sinTildes(a.localidad)] || 'Sin localidad'
}
const OPCS_LOCALIDAD_ALIADO = [...LOCALIDADES_BOGOTA, 'Fuera de Bogotá', 'Sin localidad'].map(v => ({ v, label: v }))

// Meses a mostrar en "Servicios por mes": desde el corte del histórico (antes
// no hay datos confiables) y como mucho los últimos 12.
function mesesServiciosAliado() {
  const hoy = new Date()
  const fin = hoy.getFullYear() * 12 + hoy.getMonth()
  const [ac, mc] = FECHA_CORTE.split('-').map(Number)
  const ini = Math.max(ac * 12 + (mc - 1), fin - 11)
  const meses = []
  for (let k = ini; k <= fin; k++) {
    const y = Math.floor(k / 12), m = k % 12
    meses.push({
      clave: `${y}-${String(m + 1).padStart(2, '0')}`,
      label: new Date(y, m, 1).toLocaleDateString('es-CO', { month: 'short', year: '2-digit' }),
    })
  }
  return meses
}

function TabAliados({ isAdmin, canEdit }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [data, setData] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const [modalImport, setModalImport] = useState(false)
  const { q, setQ, filtered } = useSearch(data, ['nombre','contacto_nombre','ciudad'])
  const [filtroVip, setFiltroVip] = useState('TODOS')   // TODOS | VIP | NO_VIP
  const [filtroLocalidad, setFiltroLocalidad] = useState(() => new Set())  // vacío = todas
  const visibles = filtered
    .filter(a => filtroVip === 'TODOS' || !!a.vip === (filtroVip === 'VIP'))
    .filter(a => filtroLocalidad.size === 0 || filtroLocalidad.has(localidadAliado(a)))
  const nVip = data.filter(a => a.vip).length
  // Vista: directorio de aliados o conteo de servicios por mes
  const [vista, setVista] = useState('DIRECTORIO')     // DIRECTORIO | MESES
  const meses = useMemo(mesesServiciosAliado, [])
  const [porMes, setPorMes] = useState(null)           // { [id_aliado]: { [YYYY-MM]: n } }
  const [cargandoMes, setCargandoMes] = useState(false)

  // Servicios referidos por cada aliado (aliado_origen_id), sin cancelados.
  // Paginado con dbTodo: el servidor corta en 1000 filas sin avisar.
  async function cargarPorMes() {
    setCargandoMes(true)
    try {
      const filas = await dbTodo(() => db.from('servicios')
        .select('id, aliado_origen_id, fecha_ingreso')
        .not('aliado_origen_id', 'is', null)
        .neq('estado', 'CANCELADO')
        .gte('fecha_ingreso', `${meses[0].clave}-01`)
        .gte('fecha_ingreso', FECHA_CORTE)
        .order('id'))
      const acc = {}
      for (const f of filas) {
        const mes = String(f.fecha_ingreso || '').slice(0, 7)
        const fila = acc[f.aliado_origen_id] ||= {}
        fila[mes] = (fila[mes] || 0) + 1
      }
      setPorMes(acc)
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'No se pudo cargar el conteo' })
    } finally { setCargandoMes(false) }
  }
  useEffect(() => { if (vista === 'MESES' && !porMes) cargarPorMes() }, [vista])

  const totalAliado = id => meses.reduce((n, m) => n + (porMes?.[id]?.[m.clave] || 0), 0)
  const filasMes = vista === 'MESES' && porMes
    ? [...visibles].sort((a, b) => totalAliado(b.id_aliado) - totalAliado(a.id_aliado) || a.nombre.localeCompare(b.nombre))
    : []
  const totalMes = clave => visibles.reduce((n, a) => n + (porMes?.[a.id_aliado]?.[clave] || 0), 0)

  function exportarPorMes() {
    const headers = ['Aliado', 'Localidad', 'Ciudad', 'VIP', ...meses.map(m => m.clave), 'Total']
    const rows = filasMes.map(a => [a.nombre, localidadAliado(a), a.ciudad || '', a.vip ? 'Sí' : 'No',
      ...meses.map(m => porMes?.[a.id_aliado]?.[m.clave] || 0), totalAliado(a.id_aliado)])
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url; a.download = `servicios_por_aliado_${today()}.csv`
    a.click(); URL.revokeObjectURL(url)
  }

  const primeraCarga = useRef(true)
  useEffect(() => {
    cargar()
    const refrescar = agruparRefresco(() => cargar())
    const canal = db
      .channel('gestion-aliados-cambios')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'aliados' }, refrescar)
      .subscribe()
    return () => { refrescar.cancelar(); db.removeChannel(canal) }
  }, [])
  async function cargar() {
    if (primeraCarga.current) setLoading(true)
    const { data: d } = await db.from('aliados').select(ALIADOS_COLUMNAS).order('nombre')
    setData(d || [])
    primeraCarga.current = false
    setLoading(false)
  }
  function abrir(item) {
    setSelected(item || { nuevo: true })
    setForm(item ? {
      nombre: item.nombre || '', identificacion_nit: item.identificacion_nit || '',
      contacto_nombre: item.contacto_nombre || '', whatsapp: item.whatsapp || '',
      telefono: item.telefono || '', email: item.email || '',
      ciudad: item.ciudad || 'Bogotá', localidad: item.localidad || '',
      barrio: item.barrio || '', direccion: item.direccion || '',
      notas: item.notas || '', vip: item.vip || false,
      modalidad_comision: item.modalidad_comision || 'FACTURACION_MENSUAL',
      saldo_comision: item.saldo_comision || 0, activo: item.activo !== false,
      horario: item.horario || {},
    } : { nombre:'',identificacion_nit:'',contacto_nombre:'',whatsapp:'',telefono:'',email:'',ciudad:'Bogotá',localidad:'',barrio:'',direccion:'',notas:'',vip:false,modalidad_comision:'FACTURACION_MENSUAL',saldo_comision:0,activo:true,horario:{} })
  }
  async function guardar() {
    if (!form.nombre?.trim()) { await showAlert('El nombre es requerido.', { title: 'Campo requerido', variant: 'warning' }); return }
    setSaving(true)
    const body = nullify(form, ['modalidad_comision'])
    const { error } = selected?.id_aliado
      ? await db.from('aliados').update(body).eq('id_aliado', selected.id_aliado)
      : await db.from('aliados').insert(body)
    setSaving(false)
    if (error) { await showAlert(parsearErrorDB(error), { title: 'Error al guardar' }); return }
    await cargar(); setSelected(null)
  }
  async function eliminar(a) {
    if (!await confirm(`Esta acción no se puede deshacer.`, { title: `¿Eliminar a ${a.nombre}?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('aliados').delete().eq('id_aliado', a.id_aliado)
    if (error) {
      if (error.code === '23503') {
        if (await confirm(`Tiene servicios registrados y no se puede eliminar.\n¿Marcarlo como INACTIVO en su lugar?`, { title: 'No se puede eliminar', variant: 'warning', confirmLabel: 'Marcar inactivo', cancelLabel: 'Cancelar' })) {
          await db.from('aliados').update({ activo: false }).eq('id_aliado', a.id_aliado)
          await cargar()
        }
      } else {
        await showAlert(parsearErrorDB(error), { title: 'Error al eliminar' })
      }
      return
    }
    await cargar()
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="flex items-center gap-1 bg-[#F0F0F0] rounded-full p-0.5">
          {[['DIRECTORIO', 'Directorio'], ['MESES', 'Servicios por mes']].map(([v, l]) => (
            <button key={v} onClick={() => setVista(v)}
              className={`text-[11px] font-bold px-3 py-1 rounded-full transition-colors ${vista === v ? 'bg-white text-ink shadow-sm' : 'text-[#555] hover:text-ink'}`}>
              {l}
            </button>
          ))}
        </div>
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8" placeholder="Buscar..." value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <FiltroChecklist label="Todas las localidades" opciones={OPCS_LOCALIDAD_ALIADO} seleccion={filtroLocalidad} onChange={setFiltroLocalidad} className="w-44" />
        <div className="flex items-center gap-1">
          {[['TODOS', 'Todos', data.length], ['VIP', 'VIP', nVip], ['NO_VIP', 'No VIP', data.length - nVip]].map(([valor, etiqueta, n]) => (
            <button key={valor} onClick={() => setFiltroVip(valor)}
              className={`text-[11px] font-bold px-2.5 py-1 rounded-full transition-colors ${filtroVip === valor
                ? (valor === 'VIP' ? 'bg-[#FFF3DC] text-[#9A5500]' : 'bg-ink text-white')
                : 'bg-[#F0F0F0] text-[#555] hover:bg-[#E4E4E4]'}`}>
              {etiqueta} · {n}
            </button>
          ))}
        </div>
        {vista === 'MESES' && (
          <Button size="sm" variant="secondary" onClick={exportarPorMes} disabled={!porMes}>
            <FileDown size={14} /> Exportar CSV
          </Button>
        )}
        {vista === 'DIRECTORIO' && (canEdit || isAdmin) && (
          <>
            {isAdmin && (
              <Button size="sm" variant="secondary" onClick={() => setModalImport(true)}>
                <Upload size={14} /> Importar CSV
              </Button>
            )}
            <Button size="sm" onClick={() => abrir(null)}><Plus size={14} /> Nuevo aliado</Button>
          </>
        )}
      </div>
      {vista === 'MESES' ? (
        loading || cargandoMes || !porMes ? <div className="text-center py-8 text-ink3">Contando servicios...</div> : (
          <>
            <p className="text-[11px] text-ink3 mb-2">
              Servicios que refirió cada aliado, por mes de ingreso. No cuenta cancelados. El histórico arranca el {FECHA_CORTE.split('-').reverse().join('/')}.
            </p>
            <TableWrap><Table>
              <thead><tr>
                <Th>Aliado</Th><Th>Localidad</Th>
                {meses.map(m => <Th key={m.clave} className="text-right capitalize">{m.label}</Th>)}
                <Th className="text-right">Total</Th>
              </tr></thead>
              <tbody>
                {filasMes.map(a => (
                  <Tr key={a.id_aliado}>
                    <Td className="font-semibold text-ink">
                      {a.nombre}
                      {a.vip && <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-[#FFF3DC] text-[#9A5500]">VIP</span>}
                      {a.activo === false && <span className="ml-1.5 text-[9px] font-bold text-ink3">inactivo</span>}
                    </Td>
                    <Td className="text-[11px] text-ink3 whitespace-nowrap">{localidadAliado(a)}</Td>
                    {meses.map(m => {
                      const n = porMes[a.id_aliado]?.[m.clave] || 0
                      return <Td key={m.clave} className={`text-right tabular-nums ${n ? 'text-ink font-semibold' : 'text-gray-300'}`}>{n || '—'}</Td>
                    })}
                    <Td className="text-right tabular-nums font-bold text-ink">{totalAliado(a.id_aliado)}</Td>
                  </Tr>
                ))}
              </tbody>
              <tfoot><tr className="bg-gray-50 border-t border-gray-200">
                <Td className="font-bold text-ink">Total ({visibles.length} aliados)</Td><Td />
                {meses.map(m => <Td key={m.clave} className="text-right tabular-nums font-bold text-ink">{totalMes(m.clave)}</Td>)}
                <Td className="text-right tabular-nums font-bold text-ink">{meses.reduce((n, m) => n + totalMes(m.clave), 0)}</Td>
              </tr></tfoot>
            </Table></TableWrap>
          </>
        )
      ) : loading ? <div className="text-center py-8 text-ink3">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Nombre</Th><Th>Contacto</Th><Th>WhatsApp</Th><Th>Ciudad</Th><Th>Localidad</Th><Th>VIP</Th><Th>Saldo</Th>{(canEdit || isAdmin) && <Th></Th>}</tr></thead>
          <tbody>
            {visibles.map(a => (
              <Tr key={a.id_aliado}>
                <Td className="font-semibold text-ink">{a.nombre}</Td>
                <Td className="text-ink3">{a.contacto_nombre}</Td>
                <Td className="text-ink3">{a.whatsapp}</Td>
                <Td className="text-ink3">{a.ciudad}</Td>
                <Td className="text-ink3 text-[12px] whitespace-nowrap">{localidadAliado(a)}</Td>
                <Td><span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${a.vip ? 'bg-[#FFF3DC] text-[#9A5500]' : 'bg-[#F0F0F0] text-[#555]'}`}>{a.vip ? 'VIP' : 'No'}</span></Td>
                <Td className="font-semibold text-ink">{new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',minimumFractionDigits:0}).format(a.saldo_comision||0)}</Td>
                {(canEdit || isAdmin) && (
                  <Td>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => abrir(a)}>Editar</Button>
                      {isAdmin && (
                        <button onClick={() => eliminar(a)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table></TableWrap>
      )}
      {selected && (
        <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.id_aliado ? 'Editar aliado' : 'Nuevo aliado'} maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          <div className="space-y-4">
            {/* Establecimiento */}
            <div>
              <p className="text-[10px] font-bold text-ink3 uppercase tracking-wider mb-2">Establecimiento</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2"><label className="text-[11px] font-bold text-ink3 block mb-1">Nombre *</label><Input value={form.nombre||''} onChange={e => setForm(p=>({...p,nombre:e.target.value}))} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">NIT / Cédula</label><Input value={form.identificacion_nit||''} onChange={e => setForm(p=>({...p,identificacion_nit:e.target.value}))} maxLength={30} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Ciudad</label><Input value={form.ciudad||''} onChange={e => setForm(p=>({...p,ciudad:e.target.value.toUpperCase()}))} maxLength={80} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Barrio</label><Input value={form.barrio||''} onChange={e => setForm(p=>({...p,barrio:e.target.value.toUpperCase()}))} maxLength={80} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Localidad</label><LocalidadSelect value={form.localidad||''} onChange={v => setForm(p=>({...p,localidad:v}))} /></div>
                <div className="col-span-2"><label className="text-[11px] font-bold text-ink3 block mb-1">Dirección</label><Input value={form.direccion||''} onChange={e => setForm(p=>({...p,direccion:e.target.value.toUpperCase()}))} placeholder="CALLE, CARRERA, NÚMERO…" /></div>
              </div>
            </div>
            {/* Contacto */}
            <div className="border-t border-gray-100 pt-4">
              <p className="text-[10px] font-bold text-ink3 uppercase tracking-wider mb-2">Contacto</p>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Nombre contacto</label><Input value={form.contacto_nombre||''} onChange={e => setForm(p=>({...p,contacto_nombre:e.target.value}))} maxLength={80} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">WhatsApp</label><Input value={form.whatsapp||''} onChange={e => setForm(p=>({...p,whatsapp:e.target.value}))} maxLength={20} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Teléfono fijo</label><Input value={form.telefono||''} onChange={e => setForm(p=>({...p,telefono:e.target.value}))} maxLength={20} /></div>
                <div><label className="text-[11px] font-bold text-ink3 block mb-1">Email</label><Input type="email" value={form.email||''} onChange={e => setForm(p=>({...p,email:e.target.value}))} placeholder="contacto@vet.com" /></div>
                <div className="col-span-2"><label className="text-[11px] font-bold text-ink3 block mb-2">Horario de atención</label><HorarioEditor value={form.horario||{}} onChange={v => setForm(p=>({...p,horario:v}))} /></div>
                <div className="col-span-2"><label className="text-[11px] font-bold text-ink3 block mb-1">Notas internas</label><Input value={form.notas||''} onChange={e => setForm(p=>({...p,notas:e.target.value}))} placeholder="Observaciones, condiciones especiales..." /></div>
              </div>
            </div>
            {/* Comisiones */}
            <div className="border-t border-gray-100 pt-4">
              <p className="text-[10px] font-bold text-ink3 uppercase tracking-wider mb-2">Comisiones y configuración</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-ink3 block mb-1">Modalidad comisión</label>
                  <Select value={form.modalidad_comision||'FACTURACION_MENSUAL'} onChange={e => setForm(p=>({...p,modalidad_comision:e.target.value}))}>
                    <option value="FACTURACION_MENSUAL">Facturación mensual</option>
                    <option value="DESCUENTO_INMEDIATO">Descuento inmediato</option>
                    <option value="CREDITO_ACUMULADO">Crédito acumulado</option>
                  </Select>
                </div>
                <div className="flex flex-col gap-2 pt-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={!!form.vip} onChange={e => setForm(p=>({...p,vip:e.target.checked}))} className="w-4 h-4 accent-[#1A5CD8]" />
                    <span className="text-[12px] font-semibold text-ink2">Aliado VIP</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={form.activo !== false} onChange={e => setForm(p=>({...p,activo:e.target.checked}))} className="w-4 h-4 accent-[#1A5CD8]" />
                    <span className="text-[12px] font-semibold text-ink2">Activo</span>
                  </label>
                </div>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {modalImport && (
        <ImportarAliadosModal
          onClose={() => setModalImport(false)}
          onImportado={() => { cargar(); setModalImport(false) }}
        />
      )}
    </div>
  )
}

// --- PERSONAL TAB ---
function TabPersonal({ isAdmin }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [data, setData] = useState([])
  const [roles, setRoles] = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState({})
  const [saving, setSaving] = useState(false)
  const { q, setQ, filtered } = useSearch(data, ['nombre','apellido','cedula'])

  const primeraCarga = useRef(true)
  useEffect(() => {
    cargar()
    const refrescar = agruparRefresco(() => cargar())
    const canal = db
      .channel('gestion-personal-cambios')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'personal' }, refrescar)
      .subscribe()
    return () => { refrescar.cancelar(); db.removeChannel(canal) }
  }, [])
  async function cargar() {
    if (primeraCarga.current) setLoading(true)
    const [{ data: d }, { data: r }] = await Promise.all([
      db.from('personal').select('*, roles_personal(nombre)').order('nombre'),
      db.from('roles_personal').select('*').order('nombre'),
    ])
    setData(d || [])
    setRoles(r || [])
    primeraCarga.current = false
    setLoading(false)
  }
  function abrir(item) {
    setSelected(item || { nuevo: true })
    setForm(item ? {
      nombre: item.nombre || '', apellido: item.apellido || '',
      cedula: item.cedula || '', whatsapp: item.whatsapp || '',
      tipo_vehiculo: item.tipo_vehiculo || '', placa_vehiculo: item.placa_vehiculo || '',
      activo: item.activo !== false, rol_principal_id: item.rol_principal_id || '',
    } : { nombre:'',apellido:'',cedula:'',whatsapp:'',tipo_vehiculo:'',placa_vehiculo:'',activo:true,rol_principal_id:'' })
  }
  async function guardar() {
    if (!form.nombre?.trim())   { await showAlert('El nombre es requerido.',   { title: 'Campo requerido', variant: 'warning' }); return }
    if (!form.apellido?.trim()) { await showAlert('El apellido es requerido.', { title: 'Campo requerido', variant: 'warning' }); return }
    setSaving(true)
    const body = {
      nombre:          form.nombre.trim(),
      apellido:        form.apellido.trim(),
      cedula:          form.cedula?.trim()   || null,
      whatsapp:        form.whatsapp?.trim() || null,
      tipo_vehiculo:   form.tipo_vehiculo    || null,
      placa_vehiculo:  form.placa_vehiculo?.trim() || null,
      activo:          form.activo,
      rol_principal_id: form.rol_principal_id ? parseInt(form.rol_principal_id) : null,
    }
    const { error } = selected?.id
      ? await db.from('personal').update(body).eq('id', selected.id)
      : await db.from('personal').insert(body)
    setSaving(false)
    if (error) { await showAlert(parsearErrorDB(error), { title: 'Error al guardar' }); return }
    await cargar(); setSelected(null)
  }
  async function eliminar(p) {
    if (!await confirm(`Esta acción no se puede deshacer.`, { title: `¿Eliminar a ${p.nombre} ${p.apellido || ''}?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('personal').delete().eq('id', p.id)
    if (error) {
      if (error.code === '23503') {
        if (await confirm(`Tiene servicios registrados y no se puede eliminar.\n¿Marcarlo como INACTIVO en su lugar?`, { title: 'No se puede eliminar', variant: 'warning', confirmLabel: 'Marcar inactivo', cancelLabel: 'Cancelar' })) {
          await db.from('personal').update({ activo: false }).eq('id', p.id)
          await cargar()
        }
      } else {
        await showAlert(parsearErrorDB(error), { title: 'Error al eliminar' })
      }
      return
    }
    await cargar()
  }
  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8" placeholder="Buscar..." value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {isAdmin && <Button size="sm" onClick={() => abrir(null)}><Plus size={14} /> Nuevo</Button>}
      </div>
      {loading ? <div className="text-center py-8 text-ink3">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Nombre</Th><Th>Cédula</Th><Th>WhatsApp</Th><Th>Rol</Th><Th>Vehículo</Th><Th>Activo</Th>{isAdmin && <Th></Th>}</tr></thead>
          <tbody>
            {filtered.map(p => (
              <Tr key={p.id}>
                <Td className="font-semibold text-ink">{p.nombre} {p.apellido}</Td>
                <Td className="text-ink3">{p.cedula}</Td>
                <Td className="text-ink3">{p.whatsapp}</Td>
                <Td className="text-ink3">{p.roles_personal?.nombre || '-'}</Td>
                <Td className="text-ink3">{p.tipo_vehiculo} {p.placa_vehiculo}</Td>
                <Td><span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${p.activo ? 'bg-green-light text-primary-dark' : 'bg-[#F0F0F0] text-[#555]'}`}>{p.activo ? 'Sí' : 'No'}</span></Td>
                {isAdmin && (
                  <Td>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => abrir(p)}>Editar</Button>
                      <button onClick={() => eliminar(p)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table></TableWrap>
      )}
      {selected && (
        <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.id ? 'Editar personal' : 'Nuevo personal'} maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          <div className="grid grid-cols-2 gap-3">
            {[['nombre','Nombre *',80,true],['apellido','Apellido *',80,true],['cedula','Cédula',20,false],['whatsapp','WhatsApp',20,false],['placa_vehiculo','Placa vehículo',10,true]].map(([k,l,ml,uc]) => (
              <div key={k}><label className="text-[11px] font-bold text-ink3 block mb-1">{l}</label><Input value={form[k]||''} onChange={e => setForm(p=>({...p,[k]:uc ? e.target.value.toUpperCase() : e.target.value}))} {...(ml ? { maxLength: ml } : {})} /></div>
            ))}
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Tipo vehículo</label>
              <Select value={form.tipo_vehiculo||''} onChange={e => setForm(p=>({...p,tipo_vehiculo:e.target.value}))}>
                <option value="">Sin vehículo</option>
                <option value="moto_cajon">Moto cajón</option>
                <option value="moto_trailer">Moto tráiler</option>
                <option value="camioneta">Camioneta</option>
                <option value="bicicleta">Bicicleta</option>
                <option value="a_pie">A pie</option>
              </Select>
            </div>
            <div><label className="text-[11px] font-bold text-ink3 block mb-1">Rol</label>
              <Select value={form.rol_principal_id||''} onChange={e => setForm(p=>({...p,rol_principal_id:e.target.value}))}>
                <option value="">Seleccionar...</option>
                {roles.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </Select></div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// --- SERVICIOS (PLANES) TAB ---
function TabServicios({ canEdit }) {
  const { confirm, alert: showAlert } = useConfirm()
  const [data, setData]       = useState([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState(null)
  const [form, setForm]       = useState({})
  const [saving, setSaving]   = useState(false)
  const [formErr, setFormErr] = useState('')
  const { q, setQ, filtered } = useSearch(data, ['nombre', 'codigo', 'tipo_proceso'])

  useEffect(() => { cargar() }, [])

  async function cargar() {
    setLoading(true)
    const { data: d } = await db.from('planes').select('*').order('nombre')
    setData(d || []); setLoading(false)
  }

  function abrir(item) {
    setSelected(item || { _nuevo: true }); setFormErr('')
    setForm(item ? {
      codigo: item.codigo || '', nombre: item.nombre || '',
      categoria: item.categoria || '', tipo_proceso: item.tipo_proceso || '',
      requiere_imagenes: item.requiere_imagenes !== false,
      dias_entrega_prometidos: item.dias_entrega_prometidos ?? 8,
      precio_base: item.precio_base ?? 0,
      descripcion: item.descripcion || '', activo: item.activo !== false,
    } : {
      codigo: '', nombre: '', categoria: '', tipo_proceso: '',
      requiere_imagenes: true, dias_entrega_prometidos: 8,
      precio_base: 0, descripcion: '', activo: true,
    })
  }

  async function guardar() {
    if (!form.codigo?.trim()) return setFormErr('El código es requerido.')
    if (!form.nombre?.trim()) return setFormErr('El nombre es requerido.')
    setFormErr(''); setSaving(true)
    const body = nullify({
      ...form,
      codigo: form.codigo.trim().toUpperCase(),
      dias_entrega_prometidos: parseInt(form.dias_entrega_prometidos) || null,
      precio_base: parseFloat(form.precio_base) || 0,
    }, ['tipo_proceso', 'categoria'])
    const { error } = selected?.id
      ? await db.from('planes').update(body).eq('id', selected.id)
      : await db.from('planes').insert(body)
    setSaving(false)
    if (error) { setFormErr(parsearErrorDB(error)); return }
    await cargar(); setSelected(null)
  }

  async function eliminar(p) {
    if (!await confirm(`Esta acción no se puede deshacer.`, { title: `¿Eliminar "${p.nombre}"?`, variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('planes').delete().eq('id', p.id)
    if (error) {
      if (error.code === '23503') {
        if (await confirm('Este plan tiene servicios vinculados y no se puede eliminar.\n¿Marcarlo como INACTIVO?', { title: 'No se puede eliminar', variant: 'warning', confirmLabel: 'Marcar inactivo', cancelLabel: 'Cancelar' }))
          await db.from('planes').update({ activo: false }).eq('id', p.id)
      } else await showAlert(parsearErrorDB(error), { title: 'Error' })
    }
    await cargar()
  }

  const COP = v => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(v || 0)

  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div className="relative flex-1 max-w-xs">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8" placeholder="Buscar por nombre o código..." value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {canEdit && <Button size="sm" onClick={() => abrir(null)}><Plus size={14} /> Nuevo plan</Button>}
      </div>
      {loading ? <div className="text-center py-8 text-ink3">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Código</Th><Th>Nombre</Th><Th>Tipo proceso</Th><Th>Días</Th><Th>Precio base</Th><Th>Estado</Th>{canEdit && <Th></Th>}</tr></thead>
          <tbody>
            {filtered.map(p => (
              <Tr key={p.id}>
                <Td><span className="font-mono text-[11px] bg-[#F3F4F6] px-2 py-0.5 rounded">{p.codigo}</span></Td>
                <Td className="font-semibold text-ink">{p.nombre}</Td>
                <Td className="text-ink3 text-[12px]">{p.tipo_proceso?.replace(/_/g, ' ') || '—'}</Td>
                <Td className="text-ink3 text-[12px]">{p.dias_entrega_prometidos ?? '—'}</Td>
                <Td className="text-ink3 text-[12px]">{COP(p.precio_base)}</Td>
                <Td><span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${p.activo !== false ? 'bg-green-50 text-green-700' : 'bg-[#F0F0F0] text-[#555]'}`}>{p.activo !== false ? 'Activo' : 'Inactivo'}</span></Td>
                {canEdit && (
                  <Td>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => abrir(p)}>Editar</Button>
                      <button onClick={() => eliminar(p)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-colors"><Trash2 size={13} /></button>
                    </div>
                  </Td>
                )}
              </Tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={7} className="text-center py-10 text-ink3 text-sm">Sin planes registrados</td></tr>}
          </tbody>
        </Table></TableWrap>
      )}
      {selected && (
        <Modal open={!!selected} onClose={() => setSelected(null)}
          title={selected?.id ? `Editar — ${selected.nombre}` : 'Nuevo plan de servicio'} maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSelected(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          {formErr && <div className="mb-4 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px] font-medium">{formErr}</div>}
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Código *</label>
                <Input value={form.codigo || ''} onChange={e => setForm(p => ({ ...p, codigo: e.target.value.toUpperCase() }))} placeholder="BASICO" maxLength={60} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Nombre *</label>
                <Input value={form.nombre || ''} onChange={e => setForm(p => ({ ...p, nombre: e.target.value }))} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Tipo de proceso</label>
                <Select value={form.tipo_proceso || ''} onChange={e => setForm(p => ({ ...p, tipo_proceso: e.target.value }))}>
                  <option value="">Sin definir</option>
                  <option value="CREMACION_GRUPAL">Cremación grupal</option>
                  <option value="CREMACION_INDIVIDUAL">Cremación individual</option>
                  <option value="COMPOSTAJE_GRUPAL">Compostaje grupal</option>
                  <option value="COMPOSTAJE_INDIVIDUAL">Compostaje individual</option>
                </Select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Categoría</label>
                <Select value={form.categoria || ''} onChange={e => setForm(p => ({ ...p, categoria: e.target.value }))}>
                  <option value="">— Sin categoría —</option>
                  <option value="individual">Individual</option>
                  <option value="grupal">Grupal</option>
                  <option value="especial">Especial</option>
                </Select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Días de entrega</label>
                <Input type="number" min="1" value={form.dias_entrega_prometidos || ''} onChange={e => setForm(p => ({ ...p, dias_entrega_prometidos: e.target.value }))} />
              </div>
              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Precio base ($)</label>
                <Input type="number" min="0" value={form.precio_base || ''} onChange={e => setForm(p => ({ ...p, precio_base: e.target.value }))} />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-bold text-ink3 block mb-1">Descripción</label>
              <Textarea value={form.descripcion || ''} onChange={e => setForm(p => ({ ...p, descripcion: e.target.value }))} rows={2} />
            </div>
            <div className="flex gap-5">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={!!form.requiere_imagenes} onChange={e => setForm(p => ({ ...p, requiere_imagenes: e.target.checked }))} className="w-4 h-4 accent-[#1A5CD8]" />
                <span className="text-[12px] font-semibold text-ink2">Requiere imágenes</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.activo !== false} onChange={e => setForm(p => ({ ...p, activo: e.target.checked }))} className="w-4 h-4 accent-[#1A5CD8]" />
                <span className="text-[12px] font-semibold text-ink2">Activo</span>
              </label>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

// --- HISTORIAL DE SERVICIOS TAB ---
const PAGO_COLOR = {
  PENDIENTE: { bg: '#FEE8E8', text: '#C03030' },
  PARCIAL:   { bg: '#FFF3DC', text: '#9A5500' },
  COMPLETO:  { bg: '#E8F3EB', text: '#1D8A55' },
}

// La especie vive en `mascotas`, no en `servicios`, así que filtrarla obliga a
// un join INTERNO: sin `!inner`, PostgREST deja la fila y solo vacía el embed,
// o sea el filtro no filtraría nada.
// 🔑 El `!inner` se pone SOLO al filtrar por especie. Dejarlo fijo haría que un
// servicio sin mascota desapareciera del historial sin que nadie lo notara (hoy
// no hay ninguno, pero el día que lo haya el síntoma sería invisible).
const selectHistorial = (filtraEspecie = false) => `
  id, estado, fecha_ingreso, valor_pagado, estado_pago,
  canal_entrada, ciudad_recogida, punto_recogida, localidad_servicio,
  aliado_origen_id, ${COLS_CONSISTENCIA_COMISION},
  mascotas:mascota_id${filtraEspecie ? '!inner' : ''}(
    nombre, peso_kg, raza,
    especies(nombre),
    clientes:cliente_id(nombre, apellido, whatsapp, telefono, telefono2, email)
  ),
  planes:plan_id(nombre, codigo),
  aliados:aliado_origen_id(nombre, modalidad_comision),
  tecnico:tecnico_id(nombre, apellido),
  registrador:registrado_por(nombre, apellido)
`

function TabHistorialServicios({ canEdit }) {
  const { confirm, alert: showAlert } = useConfirm()
  const { personalData }              = useAuth()
  const [data, setData]               = useState([])
  const [recatMap, setRecatMap]       = useState({})     // recategorizaciones (plan/peso) por servicio_id
  const [loading, setLoading]         = useState(true)
  const [total, setTotal]             = useState(0)
  const [exporting, setExporting]     = useState(false)
  // edición de comisión: marcar "cobro en la veterinaria" (descontar comisión del recibo)
  const [editServ, setEditServ]       = useState(null)   // servicio en edición
  const [cobroVet, setCobroVet]       = useState(false)  // valor del interruptor
  const [savingCom, setSavingCom]     = useState(false)
  // editar lugar de recogida (mantiene servicios + recogidas consistentes)
  const [editRecog,   setEditRecog]   = useState(null)   // servicio cuya recogida se edita
  const [recogForm,   setRecogForm]   = useState({ tipo_lugar: 'DOMICILIO', ciudad: '', direccion: '', barrio: '', aliado_id: '' })
  const [recogCiudadOrig, setRecogCiudadOrig] = useState('')
  const [savingRecog, setSavingRecog] = useState(false)
  // ficha completa de la mascota/servicio (clic en la fila)
  const [fichaServId, setFichaServId]   = useState(null)
  // quitar ítems / ajuste por adicional no tomado
  const [itemsServ, setItemsServ]       = useState(null) // servicio cuyo modal de ítems está abierto
  const [itemsList, setItemsList]       = useState([])
  const [itemsLoading, setItemsLoading] = useState(false)
  const [savingItemId, setSavingItemId] = useState(null) // id de la fila que se está quitando ('__manual' para el ajuste)
  const [manualMonto, setManualMonto]   = useState('')
  const [manualMotivo, setManualMotivo] = useState('')
  // catálogos para dropdowns
  const [catPlanes,   setCatPlanes]   = useState([])
  const [catAliados,  setCatAliados]  = useState([])
  const [catPersonal, setCatPersonal] = useState([])
  const [catEspecies, setCatEspecies] = useState([])
  // filtros
  // Cada filtro es un Set con lo CHULEADO, como una columna de Excel.
  // 🔑 Set vacío = todas: "no he elegido nada" no es "no quiero ver nada".
  const [busqueda,      setBusqueda]      = useState('')
  const [filtroEstado,  setFiltroEstado]  = useState(() => new Set())
  const [filtroPago,    setFiltroPago]    = useState(() => new Set())
  const [filtroPlan,    setFiltroPlan]    = useState(() => new Set())
  const [filtroAliado,  setFiltroAliado]  = useState(() => new Set())
  const [filtroTecnico, setFiltroTecnico] = useState(() => new Set())
  const [filtroUsuario, setFiltroUsuario] = useState(() => new Set())  // ids de personal + '__none__'
  const [filtroEspecie, setFiltroEspecie] = useState(() => new Set())  // especies.id
  const [filtroLocalidad, setFiltroLocalidad] = useState(() => new Set())  // texto de `localidad_servicio`
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  // «⚖ Por validar» (migr. 241): servicios con una recategorización que nadie de
  // coordinación ha validado. Es adonde lleva el aviso de la campana. Los ids se
  // traen al encender el filtro (consulta aparte sobre novedades_servicio).
  const [filtroRecat, setFiltroRecat] = useState(null)   // null = apagado · { ids, truncado }
  const [cargandoRecat, setCargandoRecat] = useState(false)
  const PAGE_SIZE = 100
  // La búsqueda pega al SERVIDOR (no solo a la página cargada): sin esto, buscar
  // una mascota de junio no la encontraba porque solo estaban los ~100 más nuevos.
  const [busquedaDebounced, setBusquedaDebounced] = useState('')

  useEffect(() => {
    Promise.all([
      db.from('planes').select('id,nombre').order('nombre'),
      db.from('aliados').select('id_aliado,nombre').eq('activo', true).order('nombre'),
      db.from('personal').select('id,nombre,apellido').eq('activo', true).order('nombre'),
      db.from('especies').select('id,nombre').order('nombre'),
    ]).then(([{ data: pl }, { data: al }, { data: pe }, { data: es }]) => {
      setCatPlanes(pl || [])
      setCatAliados(al || [])
      setCatPersonal(pe || [])
      setCatEspecies(es || [])
    })
  }, [])

  // Cuántas opciones tiene cada lista: hace falta para saber si "está todo
  // chuleado", que es lo mismo que no filtrar (ver `valoresParaConsulta`).
  const opcsEstado  = useMemo(() => Object.entries(ESTADO_LABEL).map(([v, label]) => ({ v, label })), [])
  const opcsPago    = useMemo(() => ['PENDIENTE', 'PARCIAL', 'COMPLETO'].map(v => ({ v, label: v[0] + v.slice(1).toLowerCase() })), [])
  const opcsPlan    = useMemo(() => catPlanes.map(p => ({ v: p.id, label: p.nombre })), [catPlanes])
  const opcsAliado  = useMemo(() => catAliados.map(a => ({ v: a.id_aliado, label: a.nombre })), [catAliados])
  const opcsTecnico = useMemo(() => catPersonal.map(p => ({ v: p.id, label: `${p.nombre} ${p.apellido || ''}`.trim() })), [catPersonal])
  const opcsUsuario = useMemo(
    () => [...catPersonal.map(p => ({ v: p.id, label: `${p.nombre} ${p.apellido || ''}`.trim() })), { v: '__none__', label: '— Sin registrar —' }],
    [catPersonal]
  )
  const opcsEspecie = useMemo(() => catEspecies.map(e => ({ v: e.id, label: e.nombre })), [catEspecies])
  // `localidad_servicio` es un campo calculado en la DB (migración 177): siempre
  // responde una de estas, así que "Sin localidad" cabe en el mismo `in`.
  const opcsLocalidad = useMemo(
    () => [...LOCALIDADES_BOGOTA, 'Fuera de Bogotá', 'Sin localidad'].map(v => ({ v, label: v })),
    []
  )

  // El filtro por especie pega sobre la tabla embebida, y eso solo muerde si el
  // select lleva `!inner`. Se calcula una vez y se usa en los dos sitios que
  // arman el select (la tabla y el CSV): si divergen, el CSV sale sin filtrar.
  const especieFiltrada = valoresParaConsulta(filtroEspecie, opcsEspecie.length)

  function buildQuery(base) {
    // Corte de datos: el histórico arranca en FECHA_CORTE. Si el usuario elige un
    // "desde" anterior, ambos gte se combinan con AND y gana el más estricto.
    base = base.gte('fecha_ingreso', FECHA_CORTE)
    // `valoresParaConsulta` devuelve null cuando no hay nada marcado O cuando
    // está todo marcado. Lo segundo importa: mandar los ~100 uuids de todos los
    // aliados revienta la URL de PostgREST (414) y la consulta se cae entera.
    const vEstado  = valoresParaConsulta(filtroEstado,  opcsEstado.length)
    const vPago    = valoresParaConsulta(filtroPago,    opcsPago.length)
    const vPlan    = valoresParaConsulta(filtroPlan,    opcsPlan.length)
    const vAliado  = valoresParaConsulta(filtroAliado,  opcsAliado.length)
    const vTecnico = valoresParaConsulta(filtroTecnico, opcsTecnico.length)
    const vUsuario = valoresParaConsulta(filtroUsuario, opcsUsuario.length)
    const vLocalidad = valoresParaConsulta(filtroLocalidad, opcsLocalidad.length)
    if (vEstado)  base = base.in('estado', vEstado)
    if (vPago)    base = base.in('estado_pago', vPago)
    if (vPlan)    base = base.in('plan_id', vPlan)
    if (vAliado)  base = base.in('aliado_origen_id', vAliado)
    if (vTecnico) base = base.in('tecnico_id', vTecnico)
    if (vLocalidad) base = base.in('localidad_servicio', vLocalidad)
    // "Sin registrar" es un NULL, no un id: no cabe dentro del `in` y hay que
    // pedirlo aparte. Marcado junto con personas, las dos condiciones van en OR.
    if (vUsuario) {
      const ids = vUsuario.filter(v => v !== '__none__')
      const sinRegistrar = vUsuario.includes('__none__')
      if (sinRegistrar && ids.length) base = base.or(`registrado_por.is.null,registrado_por.in.(${ids.join(',')})`)
      else if (sinRegistrar)          base = base.is('registrado_por', null)
      else                            base = base.in('registrado_por', ids)
    }
    if (especieFiltrada) base = base.in('mascotas.especie_id', especieFiltrada)
    if (desde)           base = base.gte('fecha_ingreso', desde)
    if (hasta)           base = base.lte('fecha_ingreso', hasta)
    // Sin pendientes, un uuid que no existe: la lista sale vacía, que es la verdad.
    if (filtroRecat) base = base.in('id', filtroRecat.ids.length ? filtroRecat.ids : ['00000000-0000-0000-0000-000000000000'])
    return base
  }

  async function alternarFiltroRecat() {
    if (filtroRecat) { setFiltroRecat(null); return }
    setCargandoRecat(true)
    try {
      setFiltroRecat(await idsServiciosRecatPorValidar())
    } catch (e) {
      console.error('[recategorización] pendientes por validar:', e?.message)
    } finally { setCargandoRecat(false) }
  }

  // Validada desde la ficha: se relee la etiqueta de ESE servicio para que la
  // chapa «Por validar» se apague sin recargar la lista.
  async function refrescarRecat(servicioId) {
    if (!servicioId) return
    const r = await recategorizacionesPorServicio([servicioId])
    setRecatMap(prev => ({ ...prev, [servicioId]: r[servicioId] }))
  }

  async function cargar(offsetInicial = 0) {
    setLoading(true)
    const buscando = busqueda.trim().length > 0
    // El desempate por `id` NO es decorativo: `fecha_ingreso` empata a diario y
    // sin él dos páginas de "Cargar más" pueden repetir un servicio y saltarse
    // otro, porque el orden de las filas empatadas no está garantizado.
    const construir = () => buildQuery(
      db.from('servicios')
        .select(selectHistorial(!!especieFiltrada), { count: 'exact' })
        .order('fecha_ingreso', { ascending: false })
        .order('id', { ascending: false })
    )
    // Con búsqueda cargamos TODO el histórico filtrado —el filtro por
    // cliente/mascota/plan es en el navegador y debe cubrir junio, no solo la
    // página visible— y para eso hay que PAGINAR: el `.limit(5000)` de antes
    // pedía de más pero el servidor lo recortaba a 1000 igual (ver `dbTodo`).
    // Sin búsqueda, paginamos de a PAGE_SIZE con "Cargar más".
    let d, count
    if (buscando) {
      d = await dbTodo(construir)
      count = d.length
    } else {
      const r = await construir().range(offsetInicial, offsetInicial + PAGE_SIZE - 1)
      d = r.data || []
      count = r.count || 0
    }
    setData(prev => (buscando || offsetInicial === 0) ? d : [...prev, ...d])
    setTotal(count)
    setLoading(false)
    // Etiquetas de recategorización (plan/peso) — best-effort, acumula por página.
    try {
      const recat = await recategorizacionesPorServicio((d || []).map(s => s.id))
      setRecatMap(prev => (buscando || offsetInicial === 0) ? recat : { ...prev, ...recat })
    } catch { /* opcional */ }
  }

  // Debounce de la búsqueda: dispara la recarga al servidor sin pegar en cada tecla.
  useEffect(() => {
    const t = setTimeout(() => setBusquedaDebounced(busqueda.trim()), 350)
    return () => clearTimeout(t)
  }, [busqueda])

  useEffect(() => { cargar(0) }, [filtroEstado, filtroPago, filtroPlan, filtroAliado, filtroTecnico, filtroUsuario, filtroEspecie, filtroLocalidad, desde, hasta, busquedaDebounced, filtroRecat])

  async function exportarCSV() {
    setExporting(true)
    // Paginado, no `.limit(5000)`: el servidor recorta en 1000 sin avisar y el
    // CSV salía mocho — el peor sitio para un corte mudo, porque nadie cuenta
    // las filas de un export antes de cuadrar con él.
    const filas = await dbTodo(() => buildQuery(
      db.from('servicios').select(selectHistorial(!!especieFiltrada))
        .order('fecha_ingreso', { ascending: false })
        .order('id', { ascending: false })
    ))
    const headers = ['Fecha','Cliente','WhatsApp','Tel 2','Tel 3','Email','Mascota','Especie','Raza','Peso kg','Plan','Aliado','Ciudad','Localidad','Técnico','Registró','Estado','Estado pago','Valor total','Valor pagado']
    const rows = filas.map(s => {
      const cli = s.mascotas?.clientes || {}
      const tec = s.tecnico
      return [
        s.fecha_ingreso || '',
        `${cli.nombre || ''} ${cli.apellido || ''}`.trim(),
        cli.whatsapp || '', cli.telefono || '', cli.telefono2 || '', cli.email || '',
        s.mascotas?.nombre || '',
        s.mascotas?.especies?.nombre || '',
        s.mascotas?.raza || '',
        s.mascotas?.peso_kg ?? '',
        s.planes?.nombre || '',
        s.aliados?.nombre || '',
        s.ciudad_recogida || '',
        s.localidad_servicio || '',
        tec ? `${tec.nombre} ${tec.apellido || ''}`.trim() : '',
        s.registrador ? `${s.registrador.nombre} ${s.registrador.apellido || ''}`.trim() : '',
        ESTADO_LABEL[s.estado] || s.estado || '',
        s.estado_pago || '',
        s.valor_total ?? 0,
        s.valor_pagado ?? 0,
      ]
    })
    const csv = [headers, ...rows]
      .map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `servicios_${today()}.csv`
    a.click(); URL.revokeObjectURL(url)
    setExporting(false)
  }

  // Un servicio puede descontar comisión en el recibo solo si viene de un aliado con comisión registrada
  const tieneComision = s => (s.comision_aliado || 0) > 0 && !!s.aliado_origen_id

  function abrirEdicionComision(s) {
    setEditServ(s)
    setCobroVet(s.comision_descontada === true)
  }

  async function guardarComision() {
    if (!editServ) return
    const com         = editServ.comision_aliado || 0
    const currentDesc = editServ.comision_descontada === true
    if (cobroVet === currentDesc) { setEditServ(null); return }  // sin cambios

    // Reconstruir el bruto y calcular el nuevo total según el destino del interruptor
    const bruto      = currentDesc ? (editServ.valor_total || 0) + com : (editServ.valor_total || 0)
    const nuevoTotal = cobroVet ? bruto - com : bruto
    if (nuevoTotal < 0) {
      await showAlert('La comisión es mayor que el valor del servicio. Revisa los montos antes de descontar.', { title: 'No se puede descontar', variant: 'warning' })
      return
    }
    // Recalcular estado_pago para que quede consistente con el nuevo total
    const pagado = editServ.valor_pagado || 0
    const nuevoEstadoPago = nuevoTotal > 0 && pagado >= nuevoTotal ? 'COMPLETO'
                          : pagado > 0 ? 'PARCIAL' : 'PENDIENTE'

    setSavingCom(true)
    const { error } = await db.from('servicios').update({
      valor_total:         nuevoTotal,
      comision_descontada: cobroVet,
      estado_pago:         nuevoEstadoPago,
    }).eq('id', editServ.id)
    setSavingCom(false)
    if (error) { await showAlert(parsearErrorDB(error), { title: 'Error al guardar' }); return }

    // Este interruptor mueve el valor a cobrar y hasta ahora no dejaba NINGÚN
    // rastro: el precio del servicio cambiaba en silencio y después no había
    // cómo saber quién ni cuándo. Best-effort, el cambio ya quedó guardado.
    try {
      await db.from('novedades_servicio').insert({
        servicio_id:    editServ.id,
        tipo_novedad:   'NOTA',
        descripcion:    cobroVet
          ? `Se marcó que el cobro se hace en la veterinaria: la comisión de ${fmt(com)} se descuenta del valor a cobrar.`
          : `Se quitó la marca de cobro en la veterinaria: el cliente paga el valor completo y la comisión de ${fmt(com)} queda pendiente de cuadrar con el aliado.`,
        registrado_por: personalData?.id || null,
        ...trazaValor(editServ.valor_total, nuevoTotal, 'COMISION'),
      })
    } catch (_) { /* best-effort */ }

    setEditServ(null)
    cargar(0)
  }

  // ── Editar lugar de recogida (servicios + recogidas consistentes) ─────────
  // El lugar de recogida vive en dos tablas: `servicios` (lo que ve el cuadre y
  // el historial) y `recogidas` (lo que ve el técnico en la app de campo). Se
  // actualizan ambas juntas para no desincronizarlas. NO se toca la comisión
  // del aliado (eso vive en aliado_origen_id/comision y se edita aparte).
  async function abrirRecogida(s) {
    setEditRecog(s)
    const { data: rec } = await db.from('recogidas')
      .select('tipo_lugar, ciudad, direccion_recogida, barrio, aliado_id')
      .eq('servicio_id', s.id).maybeSingle()
    const ciudad = rec?.ciudad || s.ciudad_recogida || ''
    setRecogForm({
      tipo_lugar: rec?.tipo_lugar || s.punto_recogida || 'DOMICILIO',
      ciudad,
      direccion:  rec?.direccion_recogida || '',
      barrio:     rec?.barrio || '',
      aliado_id:  rec?.aliado_id || s.aliado_origen_id || '',
    })
    setRecogCiudadOrig(ciudad)
  }

  async function guardarRecogida() {
    if (!editRecog) return
    const f = recogForm
    if (!f.tipo_lugar) { await showAlert('Selecciona el tipo de lugar.', { title: 'Falta el tipo de lugar' }); return }
    if (f.tipo_lugar === 'CLINICA_ALIADA' && !f.aliado_id) {
      await showAlert('Selecciona la veterinaria aliada de la recogida.', { title: 'Falta la veterinaria' }); return
    }
    const ciudad    = f.ciudad.trim() || null
    const direccion = f.direccion.trim() || null
    const barrio    = f.barrio.trim() || null
    const aliadoId  = f.tipo_lugar === 'CLINICA_ALIADA' ? (f.aliado_id || null) : null
    setSavingRecog(true)
    try {
      const { error: eS } = await db.from('servicios').update({
        punto_recogida:     f.tipo_lugar,
        ciudad_recogida:    ciudad,
        direccion_recogida: direccion,
        barrio_recogida:    barrio,
      }).eq('id', editRecog.id)
      if (eS) throw eS
      const { error: eR } = await db.from('recogidas').update({
        tipo_lugar:         f.tipo_lugar,
        ciudad,
        direccion_recogida: direccion,
        barrio,
        aliado_id:          aliadoId,
      }).eq('servicio_id', editRecog.id)
      if (eR) throw eR
      setEditRecog(null)
      cargar(0)
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'Error al guardar la recogida' })
    } finally { setSavingRecog(false) }
  }

  // ── Quitar ítems / ajustar cobro por adicional no tomado ──────────────────
  async function abrirItems(s) {
    setItemsServ(s); setItemsLoading(true); setItemsList([]); setManualMonto(''); setManualMotivo('')
    const { data: rows } = await db.from('servicio_recordatorios')
      .select('*, recordatorios(nombre, precio_base)')
      .eq('servicio_id', s.id).neq('origen', 'REMOVIDO')
    setItemsList((rows || []).map(it => ({ ...it, _monto: String(precioSugeridoItem(it)), _motivo: '' })))
    setItemsLoading(false)
  }

  function aplicarResultado(res) {
    // Refrescar el servicio en el modal y en la tabla principal
    setItemsServ(prev => prev ? { ...prev, valor_total: res.nuevoTotal, estado_pago: res.nuevoEstadoPago } : prev)
    setData(prev => prev.map(s => s.id === itemsServ?.id
      ? { ...s, valor_total: res.nuevoTotal, estado_pago: res.nuevoEstadoPago } : s))
  }

  async function quitarFila(it) {
    if (!itemsServ) return
    const monto = Math.max(0, parseFloat(it._monto) || 0)
    const ok = await confirm(
      `¿Quitar "${it.recordatorios?.nombre || 'ítem'}"${monto > 0 ? ` y descontar ${fmt(monto)}` : ''} del servicio?`,
      { title: 'Quitar ítem', variant: 'warning', confirmLabel: 'Quitar', cancelLabel: 'Volver' })
    if (!ok) return
    setSavingItemId(it.id)
    try {
      const res = await quitarItemServicio({ servicio: itemsServ, item: it, monto: it._monto, motivo: it._motivo, personalId: personalData?.id || null })
      setItemsList(prev => prev.filter(x => x.id !== it.id))
      aplicarResultado(res)
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'Error al quitar el ítem' })
    } finally {
      setSavingItemId(null)
    }
  }

  async function ajusteManual() {
    if (!itemsServ) return
    const monto = Math.max(0, parseFloat(manualMonto) || 0)
    if (monto <= 0) { await showAlert('Ingresa un monto mayor a 0 para el ajuste.', { title: 'Monto requerido', variant: 'warning' }); return }
    const ok = await confirm(`¿Descontar ${fmt(monto)} por un adicional que el cliente no tomó?`,
      { title: 'Ajustar cobro', variant: 'warning', confirmLabel: 'Descontar', cancelLabel: 'Volver' })
    if (!ok) return
    setSavingItemId('__manual')
    try {
      const res = await quitarItemServicio({ servicio: itemsServ, item: null, monto: manualMonto, motivo: manualMotivo, personalId: personalData?.id || null })
      setManualMonto(''); setManualMotivo('')
      aplicarResultado(res)
    } catch (e) {
      await showAlert(parsearErrorDB(e), { title: 'Error al ajustar el cobro' })
    } finally {
      setSavingItemId(null)
    }
  }

  const filtrados = busqueda.trim()
    ? data.filter(s => {
        const txt = busqueda.toLowerCase()
        const cli = s.mascotas?.clientes || {}
        return (
          `${cli.nombre || ''} ${cli.apellido || ''}`.toLowerCase().includes(txt) ||
          (cli.whatsapp || '').includes(txt) ||
          (cli.email || '').toLowerCase().includes(txt) ||
          (s.mascotas?.nombre || '').toLowerCase().includes(txt) ||
          (s.aliados?.nombre || '').toLowerCase().includes(txt) ||
          (s.planes?.nombre || '').toLowerCase().includes(txt)
        )
      })
    : data

  const COP = v => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 0 }).format(v || 0)
  const fmtFecha = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'

  // Un Set vacío es falsy… no lo es: `new Set()` es un objeto y siempre da true.
  // Hay que mirar el `.size` o "Limpiar filtros" quedaría puesto para siempre.
  const marcados = [filtroEstado, filtroPago, filtroPlan, filtroAliado, filtroTecnico, filtroUsuario, filtroEspecie, filtroLocalidad]
    .reduce((a, s) => a + s.size, 0)
  const hayFiltros = marcados > 0 || desde || hasta || busqueda || filtroRecat
  function limpiarFiltros() {
    setBusqueda(''); setFiltroRecat(null)
    setFiltroEstado(new Set()); setFiltroPago(new Set()); setFiltroPlan(new Set())
    setFiltroAliado(new Set()); setFiltroTecnico(new Set()); setFiltroUsuario(new Set())
    setFiltroEspecie(new Set()); setFiltroLocalidad(new Set()); setDesde(''); setHasta('')
  }

  return (
    <div>
      {/* Filtros — fila 1 */}
      <div className="flex flex-wrap items-end gap-2 mb-2">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink3" />
          <Input className="pl-8 w-52" placeholder="Cliente, mascota..." value={busqueda} onChange={e => setBusqueda(e.target.value)} />
        </div>
        <FiltroChecklist label="Todos los planes"   opciones={opcsPlan}    seleccion={filtroPlan}    onChange={setFiltroPlan}    className="w-44" />
        <FiltroChecklist label="Todos los aliados"  opciones={opcsAliado}  seleccion={filtroAliado}  onChange={setFiltroAliado}  className="w-44" />
        <FiltroChecklist label="Todos los técnicos" opciones={opcsTecnico} seleccion={filtroTecnico} onChange={setFiltroTecnico} className="w-40" />
        <FiltroChecklist label="Registrado por (todos)" opciones={opcsUsuario} seleccion={filtroUsuario} onChange={setFiltroUsuario} className="w-44" />
      </div>
      {/* Filtros — fila 2 */}
      <div className="flex flex-wrap items-end gap-2 mb-4">
        <FiltroChecklist label="Todos los estados"  opciones={opcsEstado}  seleccion={filtroEstado}  onChange={setFiltroEstado}  className="w-40" />
        <FiltroChecklist label="Todo pago"          opciones={opcsPago}    seleccion={filtroPago}    onChange={setFiltroPago}    className="w-36" />
        <FiltroChecklist label="Todas las especies" opciones={opcsEspecie} seleccion={filtroEspecie} onChange={setFiltroEspecie} className="w-40" />
        <FiltroChecklist label="Todas las localidades" opciones={opcsLocalidad} seleccion={filtroLocalidad} onChange={setFiltroLocalidad} className="w-44" />
        <button type="button" onClick={alternarFiltroRecat} disabled={cargandoRecat}
          title="Servicios con una recategorización por peso o especie que coordinación aún no ha validado (se valida en la ficha, «Cómo cambió el valor a cobrar»)."
          className={`text-[11px] font-bold px-2.5 py-1.5 rounded-lg border whitespace-nowrap transition-colors disabled:opacity-60 ${
            filtroRecat ? 'bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]' : 'bg-white text-ink3 border-gray-200 hover:bg-gray-50'}`}>
          {cargandoRecat ? 'Buscando…' : `⚖ Por validar${filtroRecat ? ` (${filtroRecat.ids.length}${filtroRecat.truncado ? '+' : ''})` : ''}`}
        </button>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold text-ink3 whitespace-nowrap">Desde</span>
          <Input type="date" value={desde} onChange={e => setDesde(e.target.value)} className="w-36" />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold text-ink3 whitespace-nowrap">Hasta</span>
          <Input type="date" value={hasta} onChange={e => setHasta(e.target.value)} className="w-36" />
        </div>
        {hayFiltros && (
          <button onClick={limpiarFiltros} className="text-[11px] font-semibold text-red-500 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 transition-colors">
            × Limpiar filtros
          </button>
        )}
        <div className="ml-auto">
          <Button size="sm" variant="secondary" onClick={exportarCSV} disabled={exporting}>
            <FileDown size={14} /> {exporting ? 'Exportando...' : 'Exportar CSV'}
          </Button>
        </div>
      </div>

      {/* Conteo */}
      {!loading && total > 0 && (
        <p className="text-[12px] text-ink3 mb-3">
          {data.length < total ? `${data.length} de ${total}` : total} servicios
          {busqueda && filtrados.length !== data.length && ` · ${filtrados.length} coinciden`}
        </p>
      )}

      {loading && data.length === 0 ? (
        <div className="text-center py-12 text-ink3">Cargando historial...</div>
      ) : (
        <>
          <TableWrap>
            <Table>
              <thead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Cliente</Th>
                  <Th>Contacto</Th>
                  <Th>Mascota</Th>
                  <Th>Plan</Th>
                  <Th>Aliado</Th>
                  <Th>Ciudad</Th>
                  <Th>Técnico</Th>
                  <Th>Registró</Th>
                  <Th>Estado</Th>
                  <Th>Pago</Th>
                  <Th>Valor</Th>
                  {canEdit && <Th>Comisión vet</Th>}
                </tr>
              </thead>
              <tbody>
                {filtrados.map(s => {
                  const cli = s.mascotas?.clientes || {}
                  const ec  = ESTADO_COLOR[s.estado] || {}
                  const pc  = PAGO_COLOR[s.estado_pago] || {}
                  const tec = s.tecnico
                  return (
                    <Tr key={s.id} onClick={() => setFichaServId(s.id)}>
                      <Td className="text-[11px] text-ink3 whitespace-nowrap">{fmtFecha(s.fecha_ingreso)}</Td>
                      <Td>
                        <div className="font-semibold text-ink text-[12px] whitespace-nowrap">{cli.nombre} {cli.apellido}</div>
                        {cli.email && <div className="text-[10px] text-ink3 max-w-[140px] truncate">{cli.email}</div>}
                      </Td>
                      <Td className="text-[11px] text-ink3 space-y-0.5">
                        {cli.whatsapp  && <div>{cli.whatsapp}</div>}
                        {cli.telefono  && <div>{cli.telefono}</div>}
                        {cli.telefono2 && <div>{cli.telefono2}</div>}
                      </Td>
                      <Td>
                        <div className="font-medium text-ink text-[12px]">{s.mascotas?.nombre}</div>
                        <RecatBadges recat={recatMap[s.id]} size="xs" className="my-0.5" />
                        <div className="text-[10px] text-ink3">
                          {s.mascotas?.especies?.nombre}
                          {s.mascotas?.peso_kg ? ` · ${s.mascotas.peso_kg} kg` : ''}
                        </div>
                        {s.mascotas?.raza && <div className="text-[10px] text-ink3">{s.mascotas.raza}</div>}
                      </Td>
                      <Td className="text-[12px] text-ink2 whitespace-nowrap">{s.planes?.nombre || '—'}</Td>
                      <Td className="text-[11px] text-ink3">{s.aliados?.nombre || '—'}</Td>
                      <Td className="text-[11px] text-ink3 whitespace-nowrap">
                        <div>{s.ciudad_recogida || '—'}</div>
                        {s.localidad_servicio && s.localidad_servicio !== 'Sin localidad' && s.localidad_servicio !== 'Fuera de Bogotá' &&
                          <div className="text-[10px]">{s.localidad_servicio}</div>}
                      </Td>
                      <Td className="text-[11px] text-ink3 whitespace-nowrap">{tec ? `${tec.nombre} ${tec.apellido || ''}`.trim() : '—'}</Td>
                      <Td className="text-[11px] text-ink3 whitespace-nowrap">{s.registrador ? `${s.registrador.nombre} ${s.registrador.apellido || ''}`.trim() : '—'}</Td>
                      <Td>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
                          style={{ background: ec.bg, color: ec.text, border: `1px solid ${ec.border || ec.bg}` }}>
                          {ESTADO_LABEL[s.estado] || s.estado}
                        </span>
                      </Td>
                      <Td>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap"
                          style={{ background: pc.bg, color: pc.text }}>
                          {s.estado_pago || '—'}
                        </span>
                      </Td>
                      <Td className="text-[12px] font-semibold text-ink whitespace-nowrap">{COP(s.valor_total)}</Td>
                      {canEdit && (
                        <Td className="whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {tieneComision(s) ? (
                              <button
                                onClick={e => { e.stopPropagation(); abrirEdicionComision(s) }}
                                className="text-[10px] font-bold px-2 py-0.5 rounded-full border transition-colors"
                                style={s.comision_descontada
                                  ? { background: '#E8F3EB', color: '#1D8A55', borderColor: '#BFE3CC' }
                                  : { background: '#FFF3DC', color: '#9A5500', borderColor: '#F3D9A6' }}
                                title="Marcar si el cobro se hace en la veterinaria (descuenta la comisión del recibo)">
                                {s.comision_descontada ? '✓ Descuenta' : 'Cobra completo'}
                              </button>
                            ) : null}
                            {/* El valor guardado contradice la bandera: dice "ya
                                neto" pero trae el bruto → el recibo del técnico
                                sumaría la comisión en vez de descontarla. */}
                            {comisionInconsistente(s) && (
                              <span
                                className="text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap cursor-help"
                                style={{ background: '#FEF3C7', color: '#92400E', borderColor: '#FCD34D' }}
                                title={`El valor guardado (${COP(s.valor_total)}) es el precio completo, pero el servicio está marcado como comisión ya descontada. El neto debería ser ${COP((Number(s.valor_total) || 0) - (Number(s.comision_aliado) || 0))}. Revísalo antes de que se emita el recibo.`}>
                                ⚠ Valor sin descontar
                              </span>
                            )}
                            <button
                              onClick={e => { e.stopPropagation(); abrirItems(s) }}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-gray-200 text-ink2 hover:bg-gray-50 transition-colors"
                              title="Quitar ítems / ajustar cobro por adicional no tomado">
                              Ítems
                            </button>
                            <button
                              onClick={e => { e.stopPropagation(); abrirRecogida(s) }}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full border border-gray-200 text-ink2 hover:bg-gray-50 transition-colors"
                              title="Cambiar el lugar de recogida (tipo, ciudad, dirección)">
                              Recogida
                            </button>
                          </div>
                        </Td>
                      )}
                    </Tr>
                  )
                })}
                {filtrados.length === 0 && !loading && (
                  <tr><td colSpan={canEdit ? 13 : 12} className="text-center py-10 text-ink3 text-sm">Sin servicios para los filtros aplicados</td></tr>
                )}
              </tbody>
            </Table>
          </TableWrap>

          {data.length < total && (
            <div className="flex justify-center mt-5">
              <Button variant="secondary" onClick={() => cargar(data.length)} disabled={loading}>
                {loading ? 'Cargando...' : `Cargar más — ${total - data.length} restantes`}
              </Button>
            </div>
          )}
        </>
      )}

      {/* Ficha completa de la mascota/servicio (clic en la fila) */}
      {fichaServId && (
        <FichaServicio servicioId={fichaServId} onClose={() => setFichaServId(null)}
          onRecatValidada={() => refrescarRecat(fichaServId)} />
      )}

      {editServ && (() => {
        const com         = editServ.comision_aliado || 0
        const currentDesc = editServ.comision_descontada === true
        const bruto       = currentDesc ? (editServ.valor_total || 0) + com : (editServ.valor_total || 0)
        const neto        = bruto - com
        const totalPreview = cobroVet ? neto : bruto
        const pagado      = editServ.valor_pagado || 0
        return (
          <Modal open onClose={() => setEditServ(null)} title="Comisión del aliado en el recibo" maxWidth="max-w-md"
            footer={<><Button variant="secondary" onClick={() => setEditServ(null)}>Cancelar</Button><Button onClick={guardarComision} disabled={savingCom}>{savingCom ? 'Guardando...' : 'Guardar'}</Button></>}>
            <div className="space-y-4">
              <div className="text-[12px] text-ink2 leading-relaxed">
                <div><strong>{editServ.mascotas?.nombre || '—'}</strong> · {editServ.aliados?.nombre || 'aliado'}</div>
                <div className="text-ink3 text-[11px] mt-0.5">
                  Modalidad: {(editServ.aliados?.modalidad_comision || '—').replace(/_/g, ' ').toLowerCase()} · Recogida: {(editServ.punto_recogida || '—').replace(/_/g, ' ').toLowerCase()}
                </div>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-gray-200 p-3 hover:bg-gray-50 transition-colors">
                <input type="checkbox" checked={cobroVet} onChange={e => setCobroVet(e.target.checked)} className="w-4 h-4 mt-0.5 accent-[#1A5CD8]" />
                <span className="text-[12px] text-ink2">
                  <span className="font-semibold text-ink">El cobro se hace en la veterinaria</span>
                  <span className="block text-ink3 text-[11px] mt-0.5">Descuenta la comisión del recibo (la vet recibe el neto). Si está desmarcado, se cobra el valor completo y la comisión se cuadra aparte.</span>
                </span>
              </label>

              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 space-y-1">
                <div className="flex justify-between text-[12px]"><span className="text-amber-700">Valor bruto del servicio</span><span className="font-semibold text-ink">{COP(bruto)}</span></div>
                <div className="flex justify-between text-[12px]"><span className="text-amber-700">Comisión aliado</span><span className="font-semibold text-red-600">{cobroVet ? `– ${COP(com)}` : COP(com)}</span></div>
                <div className="flex justify-between text-[13px] border-t border-amber-200 pt-1.5 mt-1.5">
                  <span className="font-bold text-amber-900">Total a cobrar en el recibo</span>
                  <span className="font-extrabold text-amber-900">{COP(totalPreview)}</span>
                </div>
                <div className="text-[10px] text-amber-700 pt-0.5">
                  {cobroVet
                    ? 'El recibo de la veterinaria mostrará el neto (con la comisión descontada).'
                    : 'El recibo mostrará el valor completo; la comisión se gestiona por separado con la veterinaria.'}
                </div>
              </div>

              {pagado > 0 && (
                <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  ⚠️ Este servicio ya tiene {COP(pagado)} pagados. Al cambiar el total revisa que el recibo y el pago sigan cuadrando.
                </div>
              )}
            </div>
          </Modal>
        )
      })()}

      {editRecog && (() => {
        const cambioCiudad = (recogForm.ciudad || '').trim().toLowerCase() !== (recogCiudadOrig || '').trim().toLowerCase()
        const yaRecogido   = !['INGRESADO', 'EN_RECOGIDA'].includes(editRecog.estado)
        return (
          <Modal open onClose={() => setEditRecog(null)} title="Cambiar lugar de recogida" maxWidth="max-w-md"
            footer={<><Button variant="secondary" onClick={() => setEditRecog(null)}>Cancelar</Button><Button onClick={guardarRecogida} disabled={savingRecog}>{savingRecog ? 'Guardando…' : 'Guardar'}</Button></>}>
            <div className="space-y-4">
              <div className="text-[12px] text-ink2">
                <strong>{editRecog.mascotas?.nombre || '—'}</strong> · {editRecog.planes?.nombre || '—'}
              </div>

              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Tipo de lugar</label>
                <Select value={recogForm.tipo_lugar} onChange={e => setRecogForm(p => ({ ...p, tipo_lugar: e.target.value }))}>
                  <option value="DOMICILIO">Domicilio</option>
                  <option value="CLINICA_ALIADA">Clínica / Veterinaria aliada</option>
                  <option value="OTRO">Otro</option>
                </Select>
              </div>

              {recogForm.tipo_lugar === 'CLINICA_ALIADA' && (
                <div>
                  <label className="text-[11px] font-bold text-ink3 block mb-1">Veterinaria aliada</label>
                  <Select value={recogForm.aliado_id} onChange={e => setRecogForm(p => ({ ...p, aliado_id: e.target.value }))}>
                    <option value="">Selecciona la veterinaria…</option>
                    {catAliados.map(a => <option key={a.id_aliado} value={a.id_aliado}>{a.nombre}</option>)}
                  </Select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-ink3 block mb-1">Ciudad / Municipio</label>
                  <Input value={recogForm.ciudad} onChange={e => setRecogForm(p => ({ ...p, ciudad: e.target.value }))} placeholder="Ej: Bogotá" />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-ink3 block mb-1">Barrio</label>
                  <Input value={recogForm.barrio} onChange={e => setRecogForm(p => ({ ...p, barrio: e.target.value }))} />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-ink3 block mb-1">Dirección</label>
                <Input value={recogForm.direccion} onChange={e => setRecogForm(p => ({ ...p, direccion: e.target.value }))} />
              </div>

              {cambioCiudad && (
                <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  ⚠️ Cambiaste la ciudad/municipio. El <strong>recargo de transporte</strong> NO se recalcula solo — si cruzaste entre Bogotá y otro municipio, ajusta el valor del servicio aparte.
                </div>
              )}
              {yaRecogido && (
                <div className="text-[11px] text-ink3 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                  Este servicio ya está en <strong>{ESTADO_LABEL[editRecog.estado] || editRecog.estado}</strong>: la recogida física ya ocurrió; este cambio es solo corrección de datos.
                </div>
              )}
              <p className="text-[10px] text-ink3">Actualiza el servicio y lo que ve el técnico en campo. La comisión del aliado no cambia aquí (usa el botón de comisión).</p>
            </div>
          </Modal>
        )
      })()}

      {itemsServ && (
        <Modal open onClose={() => { if (!savingItemId) setItemsServ(null) }}
          title="Ítems del servicio — quitar / ajustar cobro" maxWidth="max-w-lg"
          footer={<Button variant="secondary" onClick={() => setItemsServ(null)} disabled={!!savingItemId}>Cerrar</Button>}>
          <div className="space-y-4">
            <div className="text-[12px] text-ink2">
              <strong>{itemsServ.mascotas?.nombre || '—'}</strong>
              <span className="text-ink3"> · Valor a cobrar actual: </span>
              <strong className="text-ink">{fmt(itemsServ.valor_total || 0)}</strong>
              <span className="text-ink3"> · {itemsServ.estado_pago || '—'}</span>
            </div>

            {(itemsServ.valor_pagado || 0) > 0 && (
              <div className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                ⚠️ Ya tiene {fmt(itemsServ.valor_pagado)} pagados. Al bajar el total revisa que el recibo y el pago sigan cuadrando.
              </div>
            )}

            <div>
              <div className="text-[11px] font-bold text-ink3 uppercase tracking-wide mb-1.5">Ítems del servicio</div>
              {itemsLoading
                ? <p className="text-[12px] text-ink3 py-2">Cargando ítems…</p>
                : itemsList.length === 0
                  ? <p className="text-[12px] text-ink3 py-2">Este servicio no tiene ítems en lista. Usa el ajuste manual de abajo si el adicional se registró al inicio.</p>
                  : (
                    <div className="space-y-2">
                      {itemsList.map(it => (
                        <div key={it.id} className="flex items-center gap-2 rounded-lg border border-gray-200 px-2.5 py-2">
                          <div className="flex-1 min-w-0">
                            <div className="text-[12px] font-semibold text-ink truncate">{it.recordatorios?.nombre || 'Ítem'}</div>
                            <div className="text-[10px] text-ink3">{(it.origen || '').toLowerCase()} · {(it.estado || '').replace(/_/g, ' ').toLowerCase()}</div>
                          </div>
                          <div className="relative w-28 shrink-0">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-[12px]">$</span>
                            <Input type="number" min={0} className="pl-6 text-[12px]"
                              value={it._monto}
                              onChange={e => setItemsList(prev => prev.map(x => x.id === it.id ? { ...x, _monto: e.target.value } : x))} />
                          </div>
                          <button onClick={() => quitarFila(it)} disabled={!!savingItemId}
                            className="text-[11px] font-bold px-2.5 py-1.5 rounded-lg text-white disabled:opacity-50 transition-all hover:opacity-90 shrink-0"
                            style={{ background: '#DC2626' }}>
                            {savingItemId === it.id ? '…' : 'Quitar'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
              <p className="text-[10px] text-ink3 mt-1.5">El monto se prellena con el precio del ítem y es editable. Pon 0 si no cambia el valor a cobrar.</p>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <div className="text-[11px] font-bold text-amber-800 uppercase tracking-wide">Ajuste manual (adicional no listado)</div>
              <p className="text-[11px] text-amber-700">Para adicionales registrados al inicio que no figuran como ítem y el cliente no tomó.</p>
              <div className="flex items-center gap-2">
                <div className="relative w-32 shrink-0">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400 text-[12px]">$</span>
                  <Input type="number" min={0} className="pl-6 text-[12px]" placeholder="Monto"
                    value={manualMonto} onChange={e => setManualMonto(e.target.value)} />
                </div>
                <Input className="flex-1 text-[12px]" placeholder="Motivo (opcional)"
                  value={manualMotivo} onChange={e => setManualMotivo(e.target.value)} />
                <button onClick={ajusteManual} disabled={!!savingItemId}
                  className="text-[11px] font-bold px-3 py-1.5 rounded-lg text-white disabled:opacity-50 transition-all hover:opacity-90 shrink-0"
                  style={{ background: '#D97706' }}>
                  {savingItemId === '__manual' ? '…' : 'Descontar'}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default function Gestion() {
  const { personalData } = useAuth()
  // COORDINADOR tiene los mismos permisos que ADMIN
  const isAdmin = ['ADMIN', 'COORDINADOR'].includes(personalData?.rol)
  const isCoord = personalData?.rol === 'COORDINADOR'
  const canEdit = isAdmin || isCoord

  return (
    <div>
      <Topbar />
      <div className="p-7">
        <Tabs defaultValue="historial">
          <TabsList className="mb-6">
            <TabsTrigger value="historial">Historial</TabsTrigger>
            <TabsTrigger value="clientes">Clientes</TabsTrigger>
            <TabsTrigger value="mascotas">Mascotas</TabsTrigger>
            <TabsTrigger value="aliados">Aliados</TabsTrigger>
            <TabsTrigger value="personal">Personal</TabsTrigger>
            <TabsTrigger value="planes">Planes</TabsTrigger>
            <TabsTrigger value="autorizaciones">Autorizaciones</TabsTrigger>
          </TabsList>
          <TabsContent value="historial"><TabHistorialServicios canEdit={canEdit} /></TabsContent>
          <TabsContent value="clientes"><TabClientes isAdmin={isAdmin} /></TabsContent>
          <TabsContent value="mascotas"><TabMascotas isAdmin={isAdmin} canEdit={canEdit} /></TabsContent>
          <TabsContent value="aliados"><TabAliados isAdmin={isAdmin} canEdit={canEdit} /></TabsContent>
          <TabsContent value="personal"><TabPersonal isAdmin={isAdmin} /></TabsContent>
          <TabsContent value="planes"><TabServicios canEdit={canEdit} /></TabsContent>
          <TabsContent value="autorizaciones"><TabAutorizaciones /></TabsContent>
        </Tabs>
      </div>
    </div>
  )
}
