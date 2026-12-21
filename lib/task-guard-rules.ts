// THE TASK GUARD, pure rules (Jon, 2026-12-17: "if we need to strip units, you don't strip units that have
// guests in them, we don't do stayover clean... make it smart"). One judge for every path that files a
// task on a unit: the one-page bulk bar, Ask AI drafts, drag/assign and Eve's board-route task creation.
// Server side (reads the reservations): lib/task-guard.ts. Tested in lib/__tests__/task-guard.test.mjs.
export const GUARD_TYPES = ['strip', 'deep_clean', 'hk_audit', 'pm_vacant', 'stayover', 'departure', 'unit_check', 'inspection', 'maintenance', 'onboarding', 'other'] as const
export type GuardType = typeof GUARD_TYPES[number]
export type GuardVerdict = { level: 'ok' | 'warn' | 'block'; reason: string }
/** A confirmed stay on the unit: dates are YYYY-MM-DD, check-out is the morning the guest leaves. */
export type GuardStay = { checkIn: string; checkOut: string }
/** A Breezeway task on the unit (the mirror): only what the day-state needs. */
export type GuardTask = { name: string; date: string; done: boolean; department?: string | null }

/** Read a free task name or preset id as a guard type. Work that isn't a planned type is 'other' ("to check"). */
export function guardTypeOf(nameOrId: string): GuardType {
  const s = String(nameOrId || '').toLowerCase()
  if (/onboard/.test(s)) return 'onboarding'
  if (/strip/.test(s)) return 'strip'
  if (/deep\s*clean/.test(s)) return 'deep_clean'
  if (/hk\s*audit|audit\s*hk|housekeeping audit/.test(s)) return 'hk_audit'
  if (/stay\s*-?\s*over|mid[-\s]?stay/.test(s)) return 'stayover'
  if (/departure|check\s*-?\s*out clean|turnover/.test(s)) return 'departure'
  if (/unit\s*check|walk\s*-?\s*through/.test(s)) return 'unit_check'
  if (/inspect/.test(s)) return 'inspection'
  if (/vacant|prevent(a)?tive maint|\bpm\b/.test(s)) return 'pm_vacant'
  if (/maintenance|^maint\b/.test(s)) return 'maintenance'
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

const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const isDepClean = (n: string) => /departure|turnover|check\s*-?\s*out clean/i.test(n)
const isClean = (t: GuardTask) => /clean/i.test(t.name) || String(t.department || '') === 'housekeeping'

/** EVERYTHING THE WHITELIST NEEDS ABOUT ONE UNIT ON ONE DAY (Jon 2026-12-17 6:10 PM: each task type only on its day-state). */
export type DayFacts = {
  inHouse: boolean; arriving: boolean; departing: boolean; ownerBlock: boolean
  /** Empty nights starting tonight (0 when a guest sleeps here tonight), capped at 30. */
  gapNights: number
  /** Today's departure clean in Breezeway: none, open, done. Unknown tasks read as 'open' on a checkout day. */
  depClean: 'none' | 'open' | 'done'
  /** Yesterday's checkout whose departure clean was missed or removed and is not done yet. */
  carryOver: boolean
  cleanToday: boolean; cleanDoneToday: boolean
  /** Has the unit had a guest before? null when not read. Onboarding work only goes on units not live yet. */
  live: boolean | null
}
export function factsOf(date: string, stays: GuardStay[], opts: { tasks?: GuardTask[] | null; ownerBlock?: boolean; live?: boolean | null } = {}): DayFacts {
  const d = dayState(date, stays)
  const tasks = opts.tasks
  let gap = 0
  if (!d.inHouse) {
    const nextIn = stays.filter(s => s && s.checkIn >= date).map(s => s.checkIn).sort()[0]
    gap = nextIn ? Math.min(30, Math.round((Date.parse(nextIn) - Date.parse(date)) / 86400000)) : 30
  }
  let depClean: DayFacts['depClean'] = 'none', carryOver = false, cleanToday = false, cleanDoneToday = false
  if (tasks) {
    const today = tasks.filter(t => t.date === date)
    const dep = today.filter(t => isDepClean(t.name))
    depClean = dep.some(t => t.done) ? 'done' : dep.length ? 'open' : 'none'
    cleanToday = today.some(isClean); cleanDoneToday = today.some(t => isClean(t) && t.done)
    const y = addDays(date, -1)
    const leftYesterday = stays.some(s => s.checkOut === y)
    const yDone = tasks.some(t => (t.date === y || t.date === date) && isDepClean(t.name) && t.done)
    carryOver = leftYesterday && !yDone && depClean === 'none'
  } else if (d.departing) { depClean = 'open'; cleanToday = true }
  return { ...d, ownerBlock: !!opts.ownerBlock, gapNights: gap, depClean, carryOver, cleanToday, cleanDoneToday, live: opts.live ?? null }
}

const OK = (reason = ''): GuardVerdict => ({ level: 'ok', reason })
const CHECK = (reason: string): GuardVerdict => ({ level: 'warn', reason })
const NO = (reason: string): GuardVerdict => ({ level: 'block', reason })

/** THE WHITELIST: each type is allowed only on its day-state; anything else is skipped. Unplanned work is "to check". */
export function judgeFacts(type: GuardType, f: DayFacts): GuardVerdict {
  const vacantAllDay = !f.inHouse && !f.arriving && !f.departing && !f.ownerBlock
  switch (type) {
    case 'strip':
      if (f.carryOver) return OK('carry-over: yesterday\'s departure clean not done')
      if (f.departing || f.depClean !== 'none') return f.arriving ? CHECK('turn day: strip after checkout, before arrival') : OK('after checkout')
      return NO('no departure clean today')
    case 'departure':
      if (f.carryOver) return OK('carry-over: yesterday\'s departure clean not done')
      if (f.departing) return f.arriving ? CHECK('turn day: done before arrival') : OK()
      return NO('no checkout today')
    case 'stayover':
      return f.inHouse && !f.departing ? OK() : NO(f.departing ? 'checkout today, not a stayover' : 'no guest staying through today')
    case 'unit_check':
      if (vacantAllDay) return OK()
      if (f.departing && !f.arriving && !f.inHouse) return f.depClean === 'done' ? OK('after the departure clean') : CHECK('only after the departure clean is finished')
      return NO(f.inHouse ? 'guest in house' : f.ownerBlock ? 'owner block' : 'not vacant today')
    case 'deep_clean':
      if (f.inHouse) return NO('guest in house')
      if (f.ownerBlock) return NO('owner block')
      if (f.arriving || f.gapNights < 1) return NO('needs 1+ empty night')
      return f.departing ? CHECK('after checkout; ' + f.gapNights + ' empty night' + (f.gapNights === 1 ? '' : 's')) : OK()
    case 'inspection':
      if (f.inHouse) return CHECK('guest in house: needs CCS permission to enter')
      if (f.ownerBlock) return CHECK('owner block: check with the owner first')
      if (f.departing && f.arriving) return CHECK('turn day: after the departure clean, before arrival')
      if (f.departing) return f.depClean === 'done' ? OK('after the departure clean') : CHECK('after the departure clean')
      return OK()
    case 'maintenance':
      // Jon 12-14: maintenance in an occupied unit needs the guest's permission to enter (PTE) through CCS first.
      if (f.inHouse) return CHECK('guest in house: needs CCS permission to enter')
      if (f.ownerBlock) return CHECK('owner block: check with the owner first')
      if (f.departing && f.arriving) return CHECK('turn day: after checkout, before arrival')
      if (f.departing) return CHECK('after checkout')
      if (f.arriving) return CHECK('finish before check-in')
      return OK()
    case 'hk_audit':
      if (f.cleanDoneToday) return OK()
      if (f.cleanToday) return CHECK('after today\'s clean is finished')
      return NO('no clean today')
    case 'pm_vacant':
      if (f.inHouse) return NO('guest in house')
      if (f.ownerBlock) return NO('owner block')
      if (f.departing || f.arriving) return CHECK(f.departing && f.arriving ? 'turn day: short window' : f.departing ? 'after checkout' : 'finish before check-in')
      return OK()
    case 'onboarding':
      if (f.live === false) return OK()
      if (f.live === true) return NO('unit is already live')
      return CHECK('could not tell if the unit is live')
    default:
      return CHECK('not a planned type: check the unit')
  }
}

/** The old entry point (add-task): judged from the stays alone. */
export function judgeTask(type: GuardType, date: string, stays: GuardStay[]): GuardVerdict {
  return judgeFacts(type, factsOf(date, stays))
}

const LABEL: Record<GuardType, string> = { strip: 'Strip', deep_clean: 'Deep clean', hk_audit: 'HK audit', pm_vacant: 'This work', stayover: 'Stayover clean', departure: 'Departure clean', unit_check: 'Unit check', inspection: 'Inspection', maintenance: 'Maintenance', onboarding: 'Onboarding work', other: 'Task' }

/** The rule table as built, for the people who check it. */
export const GUARD_RULES: { type: GuardType; allowed: string }[] = [
  { type: 'strip', allowed: 'a checkout today (after checkout), or a carry-over: yesterday\'s departure clean missed or removed and not done. Turn day = check.' },
  { type: 'departure', allowed: 'checkout today, or the same carry-over. Turn day = check.' },
  { type: 'stayover', allowed: 'guest in house and not leaving today.' },
  { type: 'unit_check', allowed: 'vacant all day; or a checkout day with no arrival once the departure clean is done (check until then).' },
  { type: 'deep_clean', allowed: 'vacant with 1+ empty night ahead (checkout day = check).' },
  { type: 'inspection', allowed: 'vacant, or after today\'s departure clean and before arrival. Occupied or owner block = check (CCS entry).' },
  { type: 'hk_audit', allowed: 'a clean finished today (a clean still open = check).' },
  { type: 'pm_vacant', allowed: 'vacant; arrival or checkout day = check.' },
  { type: 'maintenance', allowed: 'vacant; occupied or owner block = check (CCS entry first); arrival day = check (finish before check-in).' },
  { type: 'onboarding', allowed: 'unit not live yet (never had a guest).' },
  { type: 'other', allowed: 'anything else is "to check".' },
]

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
  if (type === 'other') return { level: 'warn', reason: 'not a planned type: check the unit' }
  if (type === 'inspection') return { level: 'warn', reason: 'bookings are in Cloudbeds: check who is in house' }
  if (type === 'maintenance') return { level: 'warn', reason: 'bookings are in Cloudbeds: check who is in house, CCS permission to enter' }
  return { level: 'block', reason: 'bookings are in Cloudbeds: Lighthouse can\'t see if a guest is in house' }
}
export const guardLabel = (t: GuardType) => LABEL[t]
