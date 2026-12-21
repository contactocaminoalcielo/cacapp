export class FalloCanal extends Error {
  constructor(mensaje, estado='FALLIDO') { super(mensaje); this.estado=estado }
}

// Jamás registrar cuerpos, encabezados o tokens. Si no sabemos si se publicó,
// no volvemos a enviar automáticamente.
export async function api(url, token, {method='GET', datos, formulario} = {}) {
  const headers = token ? {Authorization:'Bearer '+token} : {}
  if (datos) headers['Content-Type']='application/json'
  const escritura = !!datos
  let r
  try {
    r = await fetch(url, {method, headers, redirect:'error', signal:AbortSignal.timeout(12000),
      body:formulario || (datos && JSON.stringify(datos))})
  } catch {
    throw new FalloCanal('Sin confirmación del proveedor.', escritura ? 'VERIFICAR':'FALLIDO')
  }
  const j = await r.json().catch(()=>null)
  if (!r.ok || !j || j.error) {
    throw new FalloCanal('El proveedor no confirmó la operación (HTTP '+r.status+').',
      escritura && (!j || r.status>=500 || r.status===408) ? 'VERIFICAR':'FALLIDO')
  }
  return j
}
