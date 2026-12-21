// lib/homebase-weeks.ts: pure helpers for the shared Homebase week cache (lib/homebase-labor). No imports, so tests run them.
type Json = any
const pick = (o: Json, ...ks: string[]) => { for (const k of ks) if (o?.[k] != null && o[k] !== '') return o[k]; return null }
const etDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const addDaysIso = (iso: string, n: number) => new Date(new Date(iso + 'T12:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10)
/** Calendar weeks (Mon..Sun) that cover [from, to]. */
export function calendarWeeks(from: string, to: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const dow = new Date(from + 'T12:00:00Z').getUTCDay()          // 0 Sun .. 6 Sat
  let a = addDaysIso(from, -((dow + 6) % 7))
  while (a <= to && out.length < 60) { out.push([a, addDaysIso(a, 6)]); a = addDaysIso(a, 7) }
  return out
}
/** The row's work day (ET), as the card mapper reads it. */
export function rowDay(t: any): string | null {
  const d = pick(t, 'date', 'shift_date')
  if (d) return String(d).slice(0, 10)
  const ci = pick(t, 'clock_in', 'clock_in_at', 'start_at', 'clockIn')
  if (!ci) return null
  const dt = new Date(ci)
  return isNaN(dt.getTime()) ? String(ci).slice(0, 10) : etDay(dt)
}
/** Missing dates of a range, as short spans: the failed weeks clipped to [from, to]. */
export function missingSpans(failed: Array<[string, string]>, from: string, to: string): string[] {
  return failed.map(([a, b]) => [a < from ? from : a, b > to ? to : b]).filter(([a, b]) => a <= b).map(([a, b]) => a === b ? a : a + '..' + b)
}
