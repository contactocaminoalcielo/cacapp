// Festivos de ley en Colombia, calculados (Ley Emiliani + Semana Santa).
//
// La tabla `festivos` no basta para saber si un día es festivo DE VERDAD: el modo
// ausencia (migr. 254) también mete ahí las vacaciones, y si un festivo real no estaba
// cargado queda marcado solo como «Ausencia» (1 y 11 de enero de 2027).
const DIA = 86400000
const FIJOS = ['01-01', '05-01', '07-20', '08-07', '12-08', '12-25']
const AL_LUNES = ['01-06', '03-19', '06-29', '08-15', '10-12', '11-01', '11-11']
const DESDE_PASCUA = [-3, -2, 43, 64, 71]

function pascua(a) {
  const c = Math.floor(a / 100), n = a % 19
  const h = (c - Math.floor(c / 4) - Math.floor((8 * c + 13) / 25) + 19 * n + 15) % 30
  const i = h - Math.floor(h / 28) * (1 - Math.floor(29 / (h + 1)) * Math.floor((21 - n) / 11))
  const j = (a + Math.floor(a / 4) + i + 2 - c + Math.floor(c / 4)) % 7
  const l = i - j, mes = 3 + Math.floor((l + 40) / 44)
  return Date.UTC(a, mes - 1, l + 28 - 31 * Math.floor(mes / 4))
}

/** Los festivos de un año, como 'YYYY-MM-DD'. */
export function festivosColombia(anio) {
  const ms = md => Date.parse(`${anio}-${md}T00:00:00Z`)
  const p = pascua(anio)
  return new Set([
    ...FIJOS.map(ms),
    ...AL_LUNES.map(ms).map(d => d + ((8 - new Date(d).getUTCDay()) % 7) * DIA),
    ...DESDE_PASCUA.map(n => p + n * DIA),
  ].map(d => new Date(d).toISOString().slice(0, 10)))
}

export const esFestivoColombia = fecha => festivosColombia(Number(fecha.slice(0, 4))).has(fecha)
