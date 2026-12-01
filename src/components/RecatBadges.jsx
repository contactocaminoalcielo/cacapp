import { lineasRecategorizacion, textoCortoRango } from '@/lib/recategorizacion'

// Etiquetas de alerta para mascotas RECATEGORIZADAS (cambio de plan o de precio
// por peso). Reutilizable en Finanzas (cuadre), Kanban y Gestión. Recibe el
// objeto `recat` = { plan, peso, detallePlan, detallePeso, info, porValidar } de
// `recategorizacionesPorServicio` (lib/servicios). Si no hay cambios, no renderiza.
//
// REPORTE ORBIT 1-dic-2026: la etiqueta de peso dice DE QUÉ rango a QUÉ rango
// («⚖ 1-10 → 11-20 kg») cuando la novedad lo trae (migr. 241), y la chapa
// «Por validar» queda hasta que coordinación la valida en el historial de valor.
// Las recategorizaciones viejas no traen el rango: siguen con el texto de antes.
export default function RecatBadges({ recat, size = 'sm', className = '' }) {
  if (!recat || (!recat.plan && !recat.peso)) return null
  const px = size === 'xs' ? 'text-[9px] px-1 py-0.5' : 'text-[10px] px-1.5 py-0.5'
  const rangoCorto = !recat.soloComision ? textoCortoRango(recat.info) : null
  const lineas     = !recat.soloComision ? lineasRecategorizacion(recat.info) : []
  const tituloPeso = recat.soloComision
    ? (recat.detallePeso || 'Cambió la comisión del aliado; el precio del plan no se movió.')
    : [
        lineas.length ? lineas.join('\n') : null,
        recat.detallePeso || (lineas.length ? null : 'El precio se recalculó por un cambio de peso.'),
        recat.porValidar ? 'Pendiente de validar por coordinación (historial de valor del servicio).' : null,
      ].filter(Boolean).join('\n\n')
  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      {recat.plan && (
        <span
          title={recat.detallePlan || 'Este servicio cambió de plan — verifica el valor y la comisión.'}
          className={`${px} font-bold rounded-full bg-[#EEF2FF] text-[#3730A3] whitespace-nowrap cursor-help`}>
          ↔ Plan cambiado
        </span>
      )}
      {recat.peso && (
        <span
          title={tituloPeso}
          className={`${px} font-bold rounded-full whitespace-nowrap cursor-help ${
            recat.soloComision ? 'bg-[#FEF3C7] text-[#92400E]' : 'bg-[#ECFEFF] text-[#0E7490]'}`}>
          {recat.soloComision
            ? '💼 Comisión recalculada'
            : !rangoCorto ? '⚖ Recategorizado por peso'
              // Con los dos rangos la flecha ya dice todo; con uno solo hace falta la palabra.
              : !rangoCorto.startsWith('→') && rangoCorto.includes('→') ? `⚖ ${rangoCorto}`
              : `⚖ Recategorizado ${rangoCorto}`}
        </span>
      )}
      {recat.peso && !recat.soloComision && recat.porValidar && (
        <span
          title="Nadie de coordinación ha validado esta recategorización. Se valida en «Cómo cambió el valor a cobrar», en el detalle del servicio."
          className={`${px} font-bold rounded-full whitespace-nowrap cursor-help bg-[#FEF3C7] text-[#92400E] border border-[#FCD34D]`}>
          Por validar
        </span>
      )}
    </span>
  )
}
