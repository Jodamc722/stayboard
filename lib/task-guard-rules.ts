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
/** One line with three counts (Mia 2026-12-17): "5 ready · 1 to check · 2 skipped". Ready = goes through as is;
 *  to check = goes through with a note (turn day, occupied inspection); skipped = blocked, never created. */
export function guardSummary(rows: { unit: string; v: GuardVerdict }[]): string {
  const n = (lv: GuardVerdict['level']) => rows.filter(r => r.v.level === lv).length
  return [n('ok') + ' ready', n('warn') ? n('warn') + ' to check' : '', n('block') ? n('block') + ' skipped' : ''].filter(Boolean).join(' · ')
}
/** The unit names behind each count, for the tap/hover detail: "skipped: guest in house (Eden 1101, Eden 1102)". */
export function guardDetail(rows: { unit: string; v: GuardVerdict }[]): string[] {
  const out: string[] = []
  for (const lv of ['warn', 'block'] as const) {
    const by: Record<string, string[]> = {}
    for (const r of rows) if (r.v.level === lv) (by[r.v.reason.split(':')[0]] = by[r.v.reason.split(':')[0]] || []).push(r.unit)
    for (const [why, us] of Object.entries(by)) out.push((lv === 'block' ? 'Skipped' : 'To check') + ': ' + why + ' (' + us.join(', ') + ')')
  }
  return out
}
/** The guard's type: from the task name, and when the name says nothing (e.g. "Prep unit") from the preset it
 *  came from or its team (Vic 2026-12-17). The name wins when it names a type, so a preset can't soften it. */
export function resolveGuardType(name: string, preset?: { id?: string; name?: string } | null): GuardType {
  const byName = guardTypeOf(name)
  if (byName !== 'other' || !preset) return byName
  return guardTypeOf(String(preset.id || '') + ' ' + String(preset.name || ''))
}
/** Units whose bookings live outside Guesty (Botanica/Garden are in Cloudbeds, Jon 12-10). Lighthouse can't see
 *  those stays, so work that needs an empty unit is blocked there and an inspection is a "check". */
export const CLOUDBEDS_BUILDINGS_KEY = 'guard_cloudbeds_buildings'
export const CLOUDBEDS_BUILDINGS_DEFAULT = ['Botanica', 'Garden']
export function isOutsideGuesty(building: string, nickname: string, list: string[]): boolean {
  const s = (String(building || '') + ' ' + String(nickname || '')).toLowerCase()
  return list.some(b => b && s.includes(String(b).toLowerCase()))
}
export function judgeOutsideGuesty(type: GuardType): GuardVerdict {
  if (type === 'other') return { level: 'ok', reason: '' }
  if (type === 'inspection') return { level: 'warn', reason: 'bookings are in Cloudbeds: check who is in house' }
  return { level: 'block', reason: 'bookings are in Cloudbeds: Lighthouse can\'t see if a guest is in house' }
}
export const guardLabel = (t: GuardType) => LABEL[t]
