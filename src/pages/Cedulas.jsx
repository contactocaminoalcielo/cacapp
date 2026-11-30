// Cédulas — el tablero propio dentro de Orbit (David, 30-nov-2026): «que pueda
// llevar el seguimiento de pagos y todo bien organizado».
//
// Una fila por CÉDULA, venga de donde venga: el formulario de familias, el de
// una veterinaria, el catálogo, la oferta posterior o una compra registrada a
// mano. De cada una se ve cómo va (por hacer → lista → entregada), si le falta
// la foto o el recorte, y cómo va su pago.
//
// Qué se hace desde aquí:
//   · «Ajustar»  → el editor de esa cédula (mover un dato, cambiar un texto).
//   · «PDF»      → la hoja de impresión.
//   · clic en la fila → la compra completa: registrar el pago, programar la
//     entrega, cambiar el estado. Es el MISMO detalle de Compras de
//     recordatorios; aquí no hay otra manera de cobrar.
//   · «Cartera de veterinarias» → cuánto debe cada una; un clic filtra lo suyo.
import { useEffect, useRef, useState } from 'react'
import Topbar from '@/components/layout/Topbar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { StatCard } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { TableWrap, Table, Th, Td, Tr } from '@/components/ui/table'
import { useConfirm } from '@/contexts/ConfirmContext'
import { useAuth } from '@/contexts/AuthContext'
import { fmt, petEmoji } from '@/lib/utils'
import { listarCedulas, NOMBRE_TIPO } from '@/lib/cedulasOrbit'
import {
  cargarCatalogos, descargarCedula, ESTADOS_ITEM, ESTADO_ITEM_META, ESTADO_PAGO, textoPagoDeclarado,
} from '@/lib/comprasRecordatorios'
import { ModalDetalle } from '@/pages/ComprasRecordatorios'
import EditorCedula from '@/components/cedulas/EditorCedula'
import { Search, Loader2, CreditCard, PackageCheck, Wallet, Building2, SlidersHorizontal, FileDown, X } from 'lucide-react'

const fecha = ts => ts ? new Date(ts).toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const saldoDe = c => Math.max(0, Number(c.total) - Number(c.valor_pagado))

function Pastilla({ estado }) {
  const m = ESTADO_ITEM_META[estado] || ESTADO_ITEM_META.PENDIENTE
  return (
    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap"
      style={{ background: m.bg, color: m.text, border: `1.5px solid ${m.border}` }}>{m.label}</span>
  )
}

export default function Cedulas() {
  const { alert: showAlert } = useConfirm()
  const { personalData } = useAuth()
  const esCoordinador = personalData?.rol === 'ADMIN' || personalData?.rol === 'COORDINADOR'

  const [cedulas, setCedulas] = useState([])
  const [resumen, setResumen] = useState(null)
  const [cartera, setCartera] = useState([])
  const [loading, setLoading] = useState(true)
  const [personal, setPersonal] = useState([])

  const [q, setQ]           = useState('')
  const [estado, setEstado] = useState('')
  const [pago, setPago]     = useState('')
  const [quien, setQuien]   = useState('')
  const [aliado, setAliado] = useState(null)      // { aliado_id, nombre, saldo }

  const [verCompra, setVerCompra] = useState(null)   // id de la compra
  const [editar, setEditar]       = useState(null)   // { compraId, itemId, titulo }
  const [bajando, setBajando]     = useState(null)   // item_id del PDF en curso
  const [enlaceCopiado, setEnlaceCopiado] = useState(false)
  const debounceRef = useRef(null)

  useEffect(() => { cargarCatalogos().then(c => setPersonal(c.personal)).catch(() => {}) }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(cargar, q ? 350 : 0)
    return () => clearTimeout(debounceRef.current)
  }, [q, estado, pago, quien, aliado?.aliado_id]) // eslint-disable-line react-hooks/exhaustive-deps

  async function cargar() {
    setLoading(true)
    try {
      const r = await listarCedulas({ q: q.trim(), estado, pago, quien, aliado: aliado?.aliado_id })
      setCedulas(r.cedulas || []); setResumen(r.resumen || null); setCartera(r.cartera || [])
      // La tarjeta de la veterinaria escogida sigue al día (o desaparece si ya pagó).
      if (aliado) setAliado(a => a && ((r.cartera || []).find(v => v.aliado_id === a.aliado_id) || { ...a, saldo: 0 }))
    } catch (e) {
      await showAlert(e.message, { title: 'No se pudieron cargar las cédulas' })
    } finally { setLoading(false) }
  }

  async function pdf(c) {
    setBajando(c.item_id)
    try { await descargarCedula(c.compra_id, c.item_id, null) }
    catch (e) { await showAlert(e.message, { title: 'No se pudo generar la cédula' }) }
    finally { setBajando(null) }
  }

  const hayFiltro = q || estado || pago || quien || aliado
  const limpiar = () => { setQ(''); setEstado(''); setPago(''); setQuien(''); setAliado(null) }
  const porCobrar = Number(resumen?.por_cobrar_familias || 0) + Number(resumen?.por_cobrar_aliados || 0)

  return (
    <>
      <Topbar />
      <div className="p-4 sm:p-6 space-y-5">

        {/* Cifras */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard label="Por hacer" value={resumen ? resumen.por_hacer + resumen.en_proceso : '—'}
            sub={resumen ? `${resumen.por_hacer} sin empezar · ${resumen.en_proceso} en proceso` : ''} icon={CreditCard} />
          <StatCard label="Listas para entregar" value={resumen?.listas ?? '—'} icon={PackageCheck} delay={0.05}
            valueColor={resumen?.listas ? '#059669' : undefined} />
          <StatCard label="Por cobrar a familias" value={resumen ? fmt(resumen.por_cobrar_familias) : '—'} icon={Wallet} delay={0.1}
            valueColor={Number(resumen?.por_cobrar_familias) > 0 ? '#B45309' : undefined} />
          <StatCard label="Por cobrar a veterinarias" value={resumen ? fmt(resumen.por_cobrar_aliados) : '—'} icon={Building2} delay={0.15}
            sub={resumen ? `Este mes: ${resumen.pedidos_mes} pedido${resumen.pedidos_mes !== 1 ? 's' : ''} · ${fmt(resumen.vendido_mes)}` : ''}
            valueColor={Number(resumen?.por_cobrar_aliados) > 0 ? '#B45309' : undefined} />
        </div>

        {/* Cartera de veterinarias */}
        {cartera.length > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-3 sm:p-4">
            <div className="flex items-baseline justify-between gap-2 mb-2">
              <h2 className="text-[13px] font-bold text-amber-900">Cartera de veterinarias</h2>
              <span className="text-[11px] text-amber-800">Toca una para ver lo que debe</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
              {cartera.map(v => {
                const on = aliado?.aliado_id === v.aliado_id
                return (
                  <button key={v.aliado_id} type="button" aria-pressed={on}
                    onClick={() => { if (on) setAliado(null); else { setAliado(v); setQuien('') } }}
                    className={`text-left rounded-xl border px-3 py-2 transition-all ${on ? 'border-[#1A5CD8] bg-white shadow-sm' : 'border-amber-200 bg-white hover:border-amber-400'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-gray-900 text-[13px] truncate">{v.nombre}</span>
                      <span className="font-bold text-amber-800 text-[13px] whitespace-nowrap">{fmt(v.saldo)}</span>
                    </div>
                    <div className="text-[11px] text-gray-500">
                      {v.pedidos} pedido{v.pedidos !== 1 ? 's' : ''} sin terminar de pagar · desde {fecha(v.desde)}
                      {Number(v.pagado) > 0 ? ` · abonado ${fmt(v.pagado)}` : ''}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Filtros */}
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[220px]">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <Input className="pl-9" placeholder="Buscar por mascota, dueño, veterinaria, WhatsApp o número…"
              value={q} onChange={e => setQ(e.target.value)} />
          </div>
          <Select value={estado} onChange={e => setEstado(e.target.value)} className="w-auto" aria-label="Estado de la cédula">
            <option value="">Todos los estados</option>
            {ESTADOS_ITEM.map(e => <option key={e.valor} value={e.valor}>{e.label}</option>)}
          </Select>
          <Select value={pago} onChange={e => setPago(e.target.value)} className="w-auto" aria-label="Pago">
            <option value="">Pago: todos</option>
            {Object.entries(ESTADO_PAGO).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
          <Select value={aliado ? 'ALIADO' : quien} onChange={e => { setQuien(e.target.value); setAliado(null) }} className="w-auto" aria-label="Quién la pidió">
            <option value="">Familias y veterinarias</option>
            <option value="FAMILIA">Solo familias</option>
            <option value="ALIADO">Solo veterinarias</option>
          </Select>
          {hayFiltro && <Button variant="ghost" onClick={limpiar}><X size={14} /> Quitar filtros</Button>}
          {/* Dos enlaces (David, 30-nov): uno para particulares y uno ÚNICO para veterinarias. */}
          {esCoordinador && [
            ['familias', '/#/cedula', '🪪 Enlace particulares', 'Para familias: precio completo, con envío y pago.'],
            ['vets', '/#/cedula?vet=1', '🏥 Enlace veterinarias', 'Uno solo para todas las veterinarias: escogen la suya de una lista (o se registran) y tienen precio de aliado.'],
          ].map(([cual, ruta, texto, ayuda]) => (
            <Button key={cual} variant="secondary" title={`${ayuda} Copia el enlace para enviarlo por WhatsApp.`}
              onClick={async () => {
                const enlace = `${window.location.origin}${ruta}`
                try { await navigator.clipboard.writeText(enlace); setEnlaceCopiado(cual); setTimeout(() => setEnlaceCopiado(false), 2500) }
                catch { await showAlert(enlace, { title: texto }) }
              }}>
              {enlaceCopiado === cual ? '✓ Enlace copiado' : texto}
            </Button>
          ))}
        </div>
        {aliado && (
          <div className="text-[12px] text-gray-600 -mt-2">
            Viendo las cédulas de <strong>{aliado.nombre}</strong> · debe <strong className="text-amber-800">{fmt(aliado.saldo)}</strong>.
            {' '}El pago se registra en cada cédula (clic en la fila).
          </div>
        )}

        {/* Lista */}
        <TableWrap>
          <Table>
            <thead>
              <tr>
                <Th>#</Th><Th>Fecha</Th><Th>Mascota</Th><Th>Cédula</Th><Th>La pidió</Th>
                <Th>Estado</Th><Th>Pago</Th><Th className="text-right">Acciones</Th>
              </tr>
            </thead>
            <tbody>
              {loading && cedulas.length === 0 && (
                <tr><Td colSpan={8} className="text-center text-gray-400 py-10">
                  <Loader2 size={16} className="inline animate-spin mr-2" />Cargando…</Td></tr>
              )}
              {!loading && cedulas.length === 0 && (
                <tr><Td colSpan={8} className="text-center text-gray-400 py-10">
                  {hayFiltro ? 'Ninguna cédula coincide con el filtro.'
                    : 'Todavía no hay cédulas. Llegan solas cuando alguien llena el formulario (botones «Enlace particulares» y «Enlace veterinarias»).'}
                </Td></tr>
              )}
              {cedulas.map(c => {
                const saldo = saldoDe(c), anulada = !!c.anulada_en
                const pagoMeta = ESTADO_PAGO[c.estado_pago] || { label: c.estado_pago, variant: 'gray' }
                return (
                  <Tr key={c.item_id} onClick={() => setVerCompra(c.compra_id)} className={anulada ? 'opacity-60' : ''}>
                    <Td className="font-mono text-[12px] text-gray-500 whitespace-nowrap">CR-{c.numero}</Td>
                    <Td className="text-[12px] text-gray-500 whitespace-nowrap">{fecha(c.created_at)}</Td>
                    <Td className="text-[13px] font-semibold text-gray-900 whitespace-nowrap">{petEmoji(c.especie_nombre)} {c.mascota_nombre}</Td>
                    <Td>
                      <div className="text-[13px] text-gray-900">
                        {NOMBRE_TIPO[c.cedula_tipo] || c.producto}{c.cantidad > 1 && <span className="text-gray-400"> ×{c.cantidad}</span>}
                      </div>
                      <div className="text-[11px] text-gray-500 flex flex-wrap gap-x-2">
                        {c.tamano && <span>{c.tamano}</span>}
                        {!anulada && c.fotos === 0 && <span className="font-semibold text-red-600">sin foto</span>}
                        {!anulada && c.fotos > 0 && !c.recortada && <span className="font-semibold text-amber-700">foto sin recortar</span>}
                        {c.ajustada && <span className="font-semibold text-[#1A5CD8]">con ajustes</span>}
                      </div>
                    </Td>
                    <Td>
                      {c.aliado_nombre
                        ? <><div className="text-[13px] font-semibold text-gray-900">🏥 {c.aliado_nombre}</div>
                            <div className="text-[11px] text-gray-500">para {c.cliente_nombre} {c.cliente_apellido}</div></>
                        : <><div className="text-[13px] font-semibold text-gray-900">{c.cliente_nombre} {c.cliente_apellido}</div>
                            <div className="text-[11px] text-gray-400">{c.cliente_whatsapp}</div></>}
                    </Td>
                    <Td>{anulada ? <Badge variant="red">Anulada</Badge> : <Pastilla estado={c.estado_item} />}</Td>
                    <Td>
                      <Badge variant={pagoMeta.variant}>{pagoMeta.label}</Badge>
                      <div className="text-[11px] mt-0.5 whitespace-nowrap">
                        {saldo > 0 && !anulada
                          ? <span className="font-semibold text-amber-800">debe {fmt(saldo)}</span>
                          : <span className="text-gray-400">{fmt(c.total)}</span>}
                        {c.lineas > 1 && <span className="text-gray-400" title="La compra trae más recordatorios: el valor es de toda la compra"> · compra completa</span>}
                      </div>
                      {saldo > 0 && !anulada && c.pago_cliente && !c.pago_cliente.revisado_en && (
                        <div className="text-[10px] font-bold text-green-700">{textoPagoDeclarado(c.pago_cliente.modo)}</div>
                      )}
                    </Td>
                    <Td className="text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                      <div className="inline-flex gap-1.5">
                        <Button size="sm" variant="secondary"
                          onClick={() => setEditar({ compraId: c.compra_id, itemId: c.item_id, titulo: c.mascota_nombre })}>
                          <SlidersHorizontal size={12} /> Ajustar
                        </Button>
                        <Button size="sm" variant="secondary" disabled={bajando === c.item_id} onClick={() => pdf(c)}
                          title="Descargar la hoja de impresión">
                          {bajando === c.item_id ? <Loader2 size={12} className="animate-spin" /> : <FileDown size={12} />} PDF
                        </Button>
                      </div>
                    </Td>
                  </Tr>
                )
              })}
            </tbody>
          </Table>
        </TableWrap>
        {cedulas.length >= 500 && (
          <p className="text-[11px] text-gray-500">Se muestran las 500 más recientes. Usa la búsqueda o los filtros para ver las demás.</p>
        )}
        {porCobrar > 0 && !hayFiltro && (
          <p className="text-[11px] text-gray-500">
            Para registrar un pago: clic en la cédula → «Registrar abono». Queda en la compra, con su comprobante y quién lo registró.
          </p>
        )}
      </div>

      {verCompra && (
        <ModalDetalle id={verCompra} personal={personal} esCoordinador={esCoordinador}
          onClose={() => setVerCompra(null)} onCambio={cargar} />
      )}
      {editar && (
        <EditorCedula compraId={editar.compraId} itemId={editar.itemId} titulo={editar.titulo}
          onClose={() => setEditar(null)} onGuardado={cargar} />
      )}
    </>
  )
}
