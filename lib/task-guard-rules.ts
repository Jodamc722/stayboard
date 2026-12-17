// THE TASK GUARD, pure rules (Jon, 2026-12-17: "if we need to strip units, you don't strip units that have
// guests in them, we don't do stayover clean... make it smart"). One judge for every path that files a
// task on a unit: the one-page bulk bar, Ask AI drafts, drag/assign and Eve's board-route task creation.
// Server side (reads the reservations): lib/task-guard.ts. Tested in lib/__tests__/task-guard.test.mjs.
export type GuardType = 'strip' | 'deep_clean' | 'hk_audit' | 'pm_vacant' | 'stayover' | 'departure' | 'inspection' | 'onboarding' | 'other'
export type GuardVerdict = { level: 'ok' | 'warn' | 'block'; reason: string }
/** A confirmed stay on the unit: dates are YYYY-MM-DD, check-out is the morning the guest leaves. */
export type GuardStay = { checkIn: string; checkOut: string }

/** Read a free task name or preset id as a guard type. Unknown work is 'other' (never blocked). */
export function guardTypeOf(nameOrId: string): GuardType {
  const s = String(nameOrId || '').toLowerCase()
  if (/onboard/.test(s)) return 'onboarding'
  if (/strip/.test(s)) return 'strip'
  if (/deep\s*clean/.test(s)) return 'deep_clean'
  if (/hk\s*audit|audit\s*hk|housekeeping audit/.test(s)) return 'hk_audit'
  if (/stay\s*-?\s*over|mid[-\s]?stay/.test(s)) return 'stayover'
  if (/departure|check\s*-?\s*out clean|turnover/.test(s)) return 'departure'
  if (/inspect/.test(s)) return 'inspection'
  if (/vacant|prevent(a)?tive maint|\bpm\b/.test(s)) return 'pm_vacant'
  return 'other'
}

export function dayState(date: string, stays: GuardStay[]): { inHouse: boolean; arriving: boolean; departing: boolean } {
  let inHouse = false, arriving = false, departing = false
  for (const s of stays) {
    if (!s || !s.checkIn || !s.checkOut) continue
    if (s.checkIn < date && s.checkOut > date) inHouse = true
    if (s.checkIn === date) arriving = true
    if (s.checkOut === date) departing = true
  }
  return { inHouse, arriving, departing }
}

const NEEDS_VACANT: GuardType[] = ['strip', 'deep_clean', 'hk_audit', 'pm_vacant']
const LABEL: Record<GuardType, string> = { strip: 'Strip', deep_clean: 'Deep clean', hk_audit: 'HK audit', pm_vacant: 'This work', stayover: 'Stayover clean', departure: 'Departure clean', inspection: 'Inspection', onboarding: 'Onboarding work', other: 'Task' }

export function judgeTask(type: GuardType, date: string, stays: GuardStay[]): GuardVerdict {
  const d = dayState(date, stays)
  if (NEEDS_VACANT.includes(type)) {
    if (d.inHouse) return { level: 'block', reason: 'guest in house' }
    if (d.departing && d.arriving) return { level: 'warn', reason: 'turn day: only after checkout and before the next arrival' }
    if (d.departing) return { level: 'warn', reason: 'departure day: only after checkout' }
    if (d.arriving) return { level: 'warn', reason: 'arrival day: finish before check-in' }
    return { level: 'ok', reason: '' }
  }
  if (type === 'stayover') {
    if (d.departing && !d.inHouse) return { level: 'block', reason: 'departure day, not a stayover' }
    if (!d.inHouse) return { level: 'block', reason: 'no guest in house' }
    return { level: 'ok', reason: '' }
  }
  if (type === 'departure') return d.departing ? { level: 'ok', reason: '' } : { level: 'block', reason: 'no checkout that day' }
  if (type === 'inspection') return d.inHouse ? { level: 'warn', reason: 'guest in house: needs CCS permission to enter' } : { level: 'ok', reason: '' }
  if (type === 'onboarding') return (d.inHouse || d.arriving || d.departing) ? { level: 'block', reason: 'unit is live with a booking that day' } : { level: 'ok', reason: '' }
  return { level: 'ok', reason: '' }
}

/** "12 OK · 3 skipped: guest in house (Eden 1101, Eden 1102) · 1 to check: turn day (Arya 906)". */
export function guardSummary(rows: { unit: string; v: GuardVerdict }[]): string {
  const ok = rows.filter(r => r.v.level !== 'block').length
  const group = (lv: 'block' | 'warn') => {
    const by: Record<string, string[]> = {}
    for (const r of rows) if (r.v.level === lv) (by[r.v.reason] = by[r.v.reason] || []).push(r.unit)
    return Object.entries(by).map(([why, us]) => why.split(':')[0] + ' (' + us.slice(0, 4).join(', ') + (us.length > 4 ? ', +' + (us.length - 4) : '') + ')').join('; ')
  }
  const nb = rows.filter(r => r.v.level === 'block').length, nw = rows.filter(r => r.v.level === 'warn').length
  return [ok + ' OK', nb ? nb + ' skipped: ' + group('block') : '', nw ? nw + ' to check: ' + group('warn') : ''].filter(Boolean).join(' · ')
}
export const guardLabel = (t: GuardType) => LABEL[t]
