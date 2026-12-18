// Configuración → Ausencias (migración 254).
//
// Vacaciones y cierres programados. Se define el periodo UNA vez y todo se
// gobierna por fechas: al terminar, cada cosa vuelve sola a la normalidad.
//
// Qué hace un periodo activo:
//   · Desde "avisar desde": banner en los portales de la familia (fotos, visita).
//   · Entre "desde" y "hasta": el agente de familias contesta con un mensaje
//     fijo, la agenda de visitas no ofrece esos días y los días cuentan como
//     NO hábiles (plazos, seguimientos y avisos automáticos se corren solos).
//   · La toma de servicios NO se detiene.
import { useState, useEffect } from 'react'
import { db } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Modal } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { TableWrap, Table, Th, Td, Tr } from '@/components/ui/table'
import { useConfirm } from '@/contexts/ConfirmContext'
import { parsearErrorDB } from '@/lib/utils'
import { Plus, Pencil, Trash2, AlertCircle, CalendarClock } from 'lucide-react'

const LBL = 'text-[11px] font-bold uppercase tracking-wider text-gray-400 block mb-1'
const VACIA = { nombre: '', desde: '', hasta: '', aviso_desde: '', telefono_servicios: '', texto_banner: '', mensaje_agente: '' }

const fmtF = f => f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'
const hoyIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const restarDias = (iso, n) => {
  const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function estadoDe(a) {
  const hoy = hoyIso()
  if (!a.activo)            return { txt: 'Apagada',     bg: '#F3F4F6', fg: '#6B7280' }
  if (hoy > a.hasta)        return { txt: 'Terminada',   bg: '#F3F4F6', fg: '#6B7280' }
  if (hoy >= a.desde)       return { txt: 'En curso',    bg: '#FEF3C7', fg: '#92400E' }
  if (hoy >= a.aviso_desde) return { txt: 'Anunciándose', bg: '#E0F2FE', fg: '#075985' }
  return                           { txt: 'Programada',  bg: '#ECFDF5', fg: '#065F46' }
}

export default function TabAusencias() {
  const { confirm, alert: showAlert } = useConfirm()
  const [data, setData]       = useState([])
  const [loading, setLoading] = useState(true)
  const [sel, setSel]         = useState(null)   // null | { _nuevo } | fila
  const [form, setForm]       = useState(VACIA)
  const [saving, setSaving]   = useState(false)
  const [err, setErr]         = useState('')
  const [visitas, setVisitas] = useState([])     // visitas ya agendadas dentro del rango del formulario

  useEffect(() => { cargar() }, [])

  async function cargar() {
    setLoading(true)
    const { data: d, error } = await db.from('ausencias').select('*').order('desde', { ascending: false })
    if (error) setErr(parsearErrorDB(error))
    setData(d || []); setLoading(false)
  }

  function abrir(a = null) {
    setErr('')
    setSel(a || { _nuevo: true })
    setForm(a ? {
      nombre: a.nombre, desde: a.desde, hasta: a.hasta, aviso_desde: a.aviso_desde,
      telefono_servicios: a.telefono_servicios || '', texto_banner: a.texto_banner || '', mensaje_agente: a.mensaje_agente || '',
    } : VACIA)
  }

  // Visitas que ya están en la agenda dentro del rango: hay que reprogramarlas a mano.
  useEffect(() => {
    if (!sel || !form.desde || !form.hasta || form.hasta < form.desde) { setVisitas([]); return }
    let vivo = true
    db.from('visitas_tenjo').select('id, fecha_visita, estado')
      .gte('fecha_visita', form.desde).lte('fecha_visita', form.hasta)
      .in('estado', ['SOLICITADA', 'PROGRAMADA'])
      .then(({ data: v }) => { if (vivo) setVisitas(v || []) })
    return () => { vivo = false }
  }, [sel, form.desde, form.hasta])

  async function guardar() {
    if (!form.nombre.trim())       return setErr('Ponle un nombre (ej: Vacaciones de fin de año).')
    if (!form.desde || !form.hasta) return setErr('Las fechas de inicio y fin son requeridas.')
    if (form.hasta < form.desde)   return setErr('La fecha final no puede ser anterior a la inicial.')
    const aviso = form.aviso_desde || restarDias(form.desde, 10)
    if (aviso > form.desde)        return setErr('El aviso debe empezar antes del primer día de ausencia (o el mismo día).')
    setErr(''); setSaving(true)
    const fila = {
      nombre: form.nombre.trim(), desde: form.desde, hasta: form.hasta, aviso_desde: aviso,
      telefono_servicios: form.telefono_servicios.trim() || null,
      texto_banner: form.texto_banner.trim() || null,
      mensaje_agente: form.mensaje_agente.trim() || null,
    }
    const { error } = sel._nuevo
      ? await db.from('ausencias').insert(fila)
      : await db.from('ausencias').update(fila).eq('id', sel.id)
    setSaving(false)
    if (error) { setErr(parsearErrorDB(error)); return }
    setSel(null); await cargar()
  }

  async function alternar(a) {
    const { error } = await db.from('ausencias').update({ activo: !a.activo }).eq('id', a.id)
    if (error) await showAlert(parsearErrorDB(error), { title: 'Error' })
    await cargar()
  }

  async function eliminar(a) {
    if (!await confirm(`${a.nombre} — ${fmtF(a.desde)} a ${fmtF(a.hasta)}. Sus días dejan de contar como no hábiles. Los plazos que ya se corrieron no se devuelven.`,
      { title: '¿Eliminar esta ausencia?', variant: 'danger', confirmLabel: 'Eliminar' })) return
    const { error } = await db.from('ausencias').delete().eq('id', a.id)
    if (error) await showAlert(parsearErrorDB(error), { title: 'Error' })
    await cargar()
  }

  const set = k => e => setForm(p => ({ ...p, [k]: e.target.value }))

  return (
    <div>
      <p className="text-[12px] text-gray-500 mb-4 max-w-2xl leading-relaxed">
        Vacaciones y cierres programados. Durante el periodo paran diseño, producción, cremación individual y visitas;
        la toma de servicios sigue. Todo se activa y se desactiva solo por fecha: el banner en los enlaces de la familia,
        el mensaje fijo del agente de familias, el bloqueo de la agenda de visitas y los días no hábiles.
      </p>
      <div className="flex mb-4">
        <Button size="sm" className="ml-auto" onClick={() => abrir()}><Plus size={14} /> Nueva ausencia</Button>
      </div>

      {err && !sel && <div className="mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px] font-medium">{err}</div>}

      {loading ? <div className="text-center py-8 text-gray-400">Cargando...</div> : (
        <TableWrap><Table>
          <thead><tr><Th>Ausencia</Th><Th>Sin operar</Th><Th>Se anuncia desde</Th><Th>Estado</Th><Th></Th></tr></thead>
          <tbody>
            {data.map(a => {
              const e = estadoDe(a)
              return (
                <Tr key={a.id}>
                  <Td>
                    <p className="font-semibold text-gray-900">{a.nombre}</p>
                    {a.plazos_corridos > 0 && <p className="text-[11px] text-gray-400">Se corrió el plazo de {a.plazos_corridos} servicio{a.plazos_corridos === 1 ? '' : 's'} en curso</p>}
                  </Td>
                  <Td className="text-gray-700">{fmtF(a.desde)} → {fmtF(a.hasta)}</Td>
                  <Td className="text-gray-600">{fmtF(a.aviso_desde)}</Td>
                  <Td><span className="px-2 py-0.5 rounded-full text-[11px] font-bold" style={{ background: e.bg, color: e.fg }}>{e.txt}</span></Td>
                  <Td>
                    <div className="flex items-center gap-1 justify-end">
                      <button onClick={() => alternar(a)} className="px-2 h-7 rounded-lg text-[11px] font-semibold text-gray-500 hover:bg-gray-100">{a.activo ? 'Apagar' : 'Encender'}</button>
                      <button onClick={() => abrir(a)} title="Editar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><Pencil size={13} /></button>
                      <button onClick={() => eliminar(a)} title="Eliminar" className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50"><Trash2 size={13} /></button>
                    </div>
                  </Td>
                </Tr>
              )
            })}
            {data.length === 0 && <tr><td colSpan={5} className="text-center py-10 text-gray-400 text-sm"><CalendarClock size={18} className="inline mr-1.5 -mt-0.5" />Sin ausencias programadas</td></tr>}
          </tbody>
        </Table></TableWrap>
      )}

      {sel && (
        <Modal open onClose={() => setSel(null)} title={sel._nuevo ? 'Nueva ausencia' : 'Editar ausencia'} maxWidth="max-w-lg"
          footer={<><Button variant="secondary" onClick={() => setSel(null)}>Cancelar</Button><Button onClick={guardar} disabled={saving}>{saving ? 'Guardando...' : 'Guardar'}</Button></>}>
          {err && <div className="mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-red-700 text-[12px] font-medium">{err}</div>}
          <div className="space-y-3">
            <div>
              <label className={LBL}>Nombre (interno) *</label>
              <Input value={form.nombre} onChange={set('nombre')} placeholder="Ej: Vacaciones de fin de año" maxLength={80} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LBL}>Primer día sin operar *</label>
                <Input type="date" value={form.desde} onChange={set('desde')} />
              </div>
              <div>
                <label className={LBL}>Último día sin operar *</label>
                <Input type="date" value={form.hasta} min={form.desde || undefined} onChange={set('hasta')} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LBL}>Anunciar desde</label>
                <Input type="date" value={form.aviso_desde} max={form.desde || undefined} onChange={set('aviso_desde')} />
                <p className="text-[11px] text-gray-400 mt-1">Vacío = 10 días antes.</p>
              </div>
              <div>
                <label className={LBL}>Número para servicios</label>
                <Input value={form.telefono_servicios} onChange={set('telefono_servicios')} placeholder="Ej: 315 000 0000" maxLength={30} />
                <p className="text-[11px] text-gray-400 mt-1">Va en el mensaje del agente.</p>
              </div>
            </div>
            <div>
              <label className={LBL}>Texto del banner (opcional)</label>
              <Textarea rows={3} value={form.texto_banner} onChange={set('texto_banner')} placeholder="Vacío = texto por defecto con las fechas." />
            </div>
            <div>
              <label className={LBL}>Mensaje del agente de familias (opcional)</label>
              <Textarea rows={4} value={form.mensaje_agente} onChange={set('mensaje_agente')} placeholder="Vacío = mensaje por defecto con las fechas y el número de servicios." />
              <p className="text-[11px] text-gray-400 mt-1">En ambos textos puedes usar {'{desde}'}, {'{hasta}'}, {'{regreso}'} y {'{telefono}'}.</p>
            </div>

            {visitas.length > 0 && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[12px]">
                <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                <span>
                  Hay <strong>{visitas.length}</strong> visita{visitas.length === 1 ? '' : 's'} ya agendada{visitas.length === 1 ? '' : 's'} en esas fechas
                  ({[...new Set(visitas.map(v => v.fecha_visita))].sort().map(f => fmtF(f).replace(/ de \d{4}$/, '')).join(', ')}).
                  No se cancelan solas: reprográmalas en Tenjo → Visitas.
                </span>
              </div>
            )}
            {sel._nuevo && (
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Al guardar, a los servicios en curso se les corre la fecha límite de entrega los días hábiles que caen en la ausencia.
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
