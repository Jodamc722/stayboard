// DATE RANGES FOR THE READ API (Eric's DRR KPI tab, 2026-12-09: "GET /cleans?from=&to="). Pure.
// `date` alone = one day (the original shape). `from`/`to` = a range, at most 31 days, oldest first.
const YMD = /^\d{4}-\d{2}-\d{2}$/
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000)
export const MAX_RANGE_DAYS = 31

export function dayRange(p: { date?: string | null; from?: string | null; to?: string | null }, today: string): { from: string; to: string } | { error: string } {
  const d = String(p.date || ''), f = String(p.from || ''), t = String(p.to || '')
  if (!f && !t) { const one = YMD.test(d) ? d : today; return { from: one, to: one } }
  const from = YMD.test(f) ? f : YMD.test(t) ? t : today
  const to = YMD.test(t) ? t : from
  if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) return { error: 'from and to are YYYY-MM-DD.' }
  if (days(from, to) < 0) return { error: 'from is after to.' }
  if (days(from, to) + 1 > MAX_RANGE_DAYS) return { error: `At most ${MAX_RANGE_DAYS} days per call. Page by month.` }
  return { from, to }
}

/** Breezeway's department as the read API names it: housekeeping → clean, maintenance, inspection, … */
export function taskKind(department: string | null | undefined, name: string | null | undefined): string {
  const d = String(department || '').toLowerCase(), n = String(name || '').toLowerCase()
  if (/inspect/.test(d) || /inspect/.test(n)) return 'inspection'
  if (/housekeep|clean/.test(d)) return 'clean'
  if (/maint/.test(d)) return 'maintenance'
  return d || 'other'
}
