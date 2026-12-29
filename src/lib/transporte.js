// src/lib/transporte.js — corregir el transporte de un servicio YA creado.
// Solo cuentas y texto (sin imports) para poder probarlo con node.

const norm = s => String(s || '').trim().toLowerCase()
  .replace(/[áàä]/g, 'a').replace(/[éèë]/g, 'e').replace(/[íìï]/g, 'i')
  .replace(/[óòö]/g, 'o').replace(/[úùü]/g, 'u')

// La línea que dejan Registro y la conversión del Kanban en las notas:
// «Recargo transporte moto Soacha: $ 18.000». `fmt` mete un espacio duro (U+00A0).
const RE_NOTA = /Recargo transporte (moto|camioneta) ([^:\n]+): \$[\s\u00a0]*\d+(?:[.,]\d+)*/i

/** Vehículo y tarifa con que se cobró, según las notas. null si no hay línea. */
export function leerNotaTransporte(notas) {
  const m = RE_NOTA.exec(String(notas || ''))
  return m ? { vehiculo: m[1].toUpperCase(), ciudad: m[2].trim() } : null
}

/** Cambia la línea del transporte en su sitio; `linea` vacía la quita. */
export function notasConTransporte(notas, linea) {
  const txt = String(notas || '')
  if (RE_NOTA.test(txt)) {
    if (linea) return txt.replace(RE_NOTA, () => linea)
    return txt.replace(new RegExp(RE_NOTA.source + '\\.?[ \\t]*', 'i'), '').trim() || null
  }
  return [txt.trim(), linea ? `${linea}.` : ''].filter(Boolean).join(' ') || null
}

export function tarifaDeCiudad(tarifas, ciudad) {
  return (tarifas || []).find(t => norm(t.ciudad) === norm(ciudad)) || null
}

export function montoTarifa(tarifa, vehiculo) {
  if (!tarifa) return 0
  return Number(vehiculo === 'MOTO' ? tarifa.tarifa_moto : vehiculo === 'CAMIONETA' ? tarifa.tarifa_camioneta : 0) || 0
}

/**
 * El total se mueve SOLO por la diferencia del transporte: plan, adicionales y
 * comisión quedan igual, venga el total neto o bruto de comisión.
 */
export function calcularCorreccion(sv, nuevo) {
  const antes        = Number(sv?.valor_transporte) || 0
  const totalAntes   = Number(sv?.valor_total) || 0
  const totalDespues = Math.round(totalAntes + nuevo - antes)
  return { antes, totalAntes, totalDespues, saldo: Math.round(totalDespues - (Number(sv?.valor_pagado) || 0)) }
}
