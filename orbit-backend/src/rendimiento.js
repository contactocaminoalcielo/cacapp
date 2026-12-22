import pg from 'pg'

// Sólo tiempos y tamaños del pool. Nunca SQL, argumentos, rutas, clientes
// ni errores de proveedor (pueden contener información sensible).
export class PoolMedido extends pg.Pool {
  constructor(opciones) {
    super(opciones)
    const inicio = new WeakMap()
    this.on('acquire', cliente => inicio.set(cliente, performance.now()))
    this.on('release', (_, cliente) => {
      const desde = inicio.get(cliente)
      inicio.delete(cliente)
      if (desde != null) this.registrar('uso', desde, 1000)
    })
  }

  registrar(fase, desde, umbral) {
    const ms = Math.round(performance.now() - desde)
    if (ms >= umbral) console.info('[rendimiento] ' + JSON.stringify({
      fase, ms, total: this.totalCount, libres: this.idleCount, esperando: this.waitingCount,
    }))
  }

  // pg.query usa la variante con callback. Los candados y las transacciones
  // usan promesas. Se respetan el cliente, la liberación y el error de pg.
  connect(callback) {
    const desde = performance.now()
    const medir = err => this.registrar(err ? 'adquisicion_error' : 'adquisicion', desde, err ? 0 : 100)
    if (typeof callback === 'function') {
      return super.connect((err, cliente, liberar) => {
        medir(err)
        callback(err, cliente, liberar)
      })
    }
    return super.connect().then(cliente => {
      medir()
      return cliente
    }, error => {
      medir(error)
      throw error
    })
  }
}

export async function medirEtapa(fase, ejecutar) {
  const inicio = performance.now()
  let ok = false
  try {
    const resultado = await ejecutar()
    ok = true
    return resultado
  } finally {
    console.info('[rendimiento] ' + JSON.stringify({ fase, ms: Math.round(performance.now() - inicio), ok }))
  }
}
