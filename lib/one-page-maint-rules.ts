// Maintenance billed vs clocked hours — pure rules for /api/one-page/maint (Jon 2026-12-19). Node tests it.
export type MaintIn = { name: string; dept: string; market: string; hours: number; billable: number; tasks: number; noCharge: number }
export type MaintRow = { name: string; clockedH: number; billedH: number; pct: number | null; tasks: number; noCharge: number }
const r1 = (n: number) => Math.round(n * 10) / 10

/** Maintenance-crew people in `markets` (lowercase; null = every market), first names, most clocked first, plus a total. */
export function maintRows(people: MaintIn[], markets: string[] | null, rate: number): { rows: MaintRow[]; total: MaintRow | null } {
  const mine = people.filter(p => p.dept === 'maintenance' && (!markets || markets.includes(String(p.market || '').toLowerCase())) && (p.hours > 0 || p.billable > 0 || p.tasks > 0))
  const row = (name: string, hours: number, billable: number, tasks: number, noCharge: number): MaintRow => {
    const billedH = rate > 0 ? billable / rate : 0
    return { name, clockedH: r1(hours), billedH: r1(billedH), pct: hours > 0 ? Math.round((100 * billedH) / hours) : null, tasks, noCharge }
  }
  const rows = mine.map(p => row(String(p.name || '').trim().split(/\s+/)[0] || 'Unnamed', p.hours, p.billable, p.tasks, p.noCharge))
    .sort((a, b) => b.clockedH - a.clockedH || a.name.localeCompare(b.name))
  if (!rows.length) return { rows, total: null }
  const s = mine.reduce((a, p) => ({ h: a.h + p.hours, b: a.b + p.billable, t: a.t + p.tasks, n: a.n + p.noCharge }), { h: 0, b: 0, t: 0, n: 0 })
  return { rows, total: row('Team', s.h, s.b, s.t, s.n) }
}
