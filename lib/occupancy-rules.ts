// WHAT THE TASK DATE PICKER SHOWS FOR A UNIT ON A DAY — pure, tested (lib/__tests__/occupancy-picker.test.mjs).
//
// Jon, 2026-12-16: "when we click to assign a date to a task, it shows the checkouts (from /calendar) so we
// know when we can book the next activity. This needs to be accurate and exact." And the look he sent
// (Breezeway's own picker): a month grid, each stay a band across its nights, the check-in day cut on a
// diagonal in the second half of the cell, the checkout day cut in the first half, a same-day turn showing
// both diagonals meeting; vacant days white. Colours (Jon, same day): guest stays light green, owner and
// maintenance blocks red, open days white.
//
// NOTHING HERE DECIDES OCCUPANCY ON ITS OWN. The day's state is lib/multical-rules' dayState — the very
// function the multi-calendar's filters use — fed with the stays and blocks lib/multical-data loads for
// the calendar. The halves of each cell follow the calendar's bars exactly: a stay's bar runs from the
// middle of its check-in day to the middle of its checkout day; a block's from the middle of its first
// night to the middle of the day after its last night (components/ScheduleMultiCal xOf).
import { dayState, type DayState } from './multical-rules'

export type PickStay = { id: string; guest?: string; ci: string; co: string; source?: string | null; owner?: boolean; ciTime?: string | null; coTime?: string | null }
export type PickBlock = { from: string; to: string; kind?: 'owner' | 'hold'; label?: string; note?: string | null }
export type SegKind = 'guest' | 'owner' | 'block'
/** One half of a cell: which bar covers it. `ref` tells two different bars apart (a same-day turn). */
export type Seg = { kind: SegKind; ref: string }
export type Fit = 'best' | 'ok' | 'warn'
export type DayInfo = {
  day: string
  state: DayState
  am: Seg | null
  pm: Seg | null
  out: PickStay | null      // the stay that checks out this day
  arrive: PickStay | null   // the stay that checks in this day
  inHouse: PickStay | null  // the stay in all day
  block: PickBlock | null   // the block covering the day
  fit: Fit
  /** Short reason, the planner's "why": "checkout Dec 18 11am", "vacant". */
  why: string
  /** A warning to show when this day is picked, or null. */
  warn: string | null
}

export const plusDay = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const shortDay = (d: string) => MON[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10))

/**
 * A Guesty UTC timestamp ("2026-12-18T16:00:00.000Z") as the clock time in America/New_York ("11:00").
 * Only when its Eastern date is the reservation's own date — a timestamp that disagrees with the date
 * is not trusted for a time (no time beats a wrong one).
 */
export function etClock(iso: any, ymd?: string): string | null {
  const t = Date.parse(String(iso || ''))
  if (!Number.isFinite(t)) return null
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t))
  const g = (k: string) => (parts.find(p => p.type === k) || { value: '' }).value
  const date = g('year') + '-' + g('month') + '-' + g('day')
  if (ymd && date !== ymd) return null
  // MIDNIGHT IS "NO TIME SET". Direct and website bookings arrive with checkOut at 00:00 Eastern (seen in the
  // mirror, 2026-12-16): nobody checks out at midnight, so the picker shows the date without a time.
  const hm = g('hour') + ':' + g('minute')
  return hm === '00:00' ? null : hm
}

/** "11:00" → "11am", "15:30" → "3:30pm"; '' for nothing. */
export function clock12(t: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''))
  if (!m) return ''
  const h = Number(m[1]), mi = m[2]
  const ap = h >= 12 ? 'pm' : 'am'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return h12 + (mi === '00' ? '' : ':' + mi) + ap
}

const firstName = (g?: string) => String(g || 'Guest').trim().split(/\s+/)[0] || 'Guest'
const stayKind = (s: PickStay): SegKind => (s.owner ? 'owner' : 'guest')
const blockRef = (b: PickBlock) => 'b:' + b.from + ':' + b.to

/** Everything the picker (and the planner) says about one unit on one day. */
export function dayInfo(stays: readonly PickStay[] | null | undefined, blocks: readonly PickBlock[] | null | undefined, day: string): DayInfo {
  const ss = stays || [], bs = blocks || []
  const state = dayState(ss, bs, day)
  const prev = plusDay(day, -1)
  // The calendar's bars, half a day at a time. A block wins where both cover, as it does in dayState.
  const pmBlock = bs.find(b => b.from <= day && b.to >= day) || null
  const amBlock = bs.find(b => b.from <= prev && b.to >= prev) || null
  const pmStay = ss.find(s => s.ci <= day && s.co > day) || null
  const amStay = ss.find(s => s.ci < day && s.co >= day) || null
  const pm: Seg | null = pmBlock ? { kind: 'block', ref: blockRef(pmBlock) } : pmStay ? { kind: stayKind(pmStay), ref: pmStay.id } : null
  const am: Seg | null = amBlock ? { kind: 'block', ref: blockRef(amBlock) } : amStay ? { kind: stayKind(amStay), ref: amStay.id } : null
  const out = ss.find(s => s.co === day) || null
  const arrive = ss.find(s => s.ci === day) || null
  const inHouse = ss.find(s => s.ci < day && s.co > day) || null
  const block = pmBlock
  let fit: Fit = 'ok', why = '', warn: string | null = null
  const outT = out ? clock12(out.coTime) : '', inT = arrive ? clock12(arrive.ciTime) : ''
  switch (state) {
    case 'vacant':
      fit = 'best'; why = 'vacant'; break
    case 'out':
      fit = 'best'; why = 'checkout ' + shortDay(day) + (outT ? ' ' + outT : '')
      break
    case 'turn':
      fit = 'ok'; why = 'same-day turn ' + shortDay(day) + (outT || inT ? ' (out ' + (outT || '?') + ', in ' + (inT || '?') + ')' : '')
      warn = 'Same-day turn: ' + firstName(out?.guest) + ' leaves' + (outT ? ' at ' + outT : '') + ' and ' + firstName(arrive?.guest) + ' arrives' + (inT ? ' at ' + inT : '') + ' — the window is short and the cleaners are in.'
      break
    case 'in':
      fit = 'ok'; why = 'arrival ' + shortDay(day) + (inT ? ' ' + inT : '') + ' — free before'
      warn = firstName(arrive?.guest) + ' arrives' + (inT ? ' at ' + inT : '') + ' — finish before then.'
      break
    case 'stay':
      fit = 'warn'; why = 'occupied (' + firstName(inHouse?.guest) + ' until ' + (inHouse ? shortDay(inHouse.co) : '?') + ')'
      warn = 'Occupied: ' + (inHouse?.owner ? 'owner stay' : firstName(inHouse?.guest)) + ' is in the unit until ' + (inHouse ? shortDay(inHouse.co) + (inHouse.coTime ? ' ' + clock12(inHouse.coTime) : '') : 'later') + '.'
      break
    case 'blocked':
      if (block && block.kind === 'owner') { fit = 'warn'; why = 'owner block'; warn = 'Owner block (' + (block.label || 'owner') + ') — the owner may be in the unit.' }
      else { fit = 'ok'; why = 'blocked: ' + (block?.label || 'hold') + ' (no guest)'; warn = 'Blocked in Guesty (' + (block?.label || 'hold') + ') — no guest, but check why it is held.' }
      break
  }
  return { day, state, am, pm, out, arrive, inHouse, block, fit, why, warn }
}

/** The 42 days of a month grid (Sunday first) that contains `month` ("YYYY-MM"). */
export function monthGrid(month: string): string[] {
  const first = month.slice(0, 7) + '-01'
  const dow = new Date(first + 'T12:00:00Z').getUTCDay()
  const start = plusDay(first, -dow)
  return Array.from({ length: 42 }, (_, i) => plusDay(start, i))
}

/**
 * The CSS background for a cell's band, Breezeway style: a full band for a night either side of the
 * day that belongs to one bar; a diagonal cut where a bar starts (second half) or ends (first half);
 * both diagonals with a white gap where one bar ends and another begins.
 */
export const BAND_COLOR: Record<SegKind, string> = { guest: '#bfe6c8', owner: '#f3b4b4', block: '#f3b4b4' }
export function bandCss(am: Seg | null, pm: Seg | null): string {
  if (!am && !pm) return 'none'
  const A = am ? BAND_COLOR[am.kind] : 'transparent', P = pm ? BAND_COLOR[pm.kind] : 'transparent'
  if (am && pm && am.ref === pm.ref) return A
  if (am && pm) return `linear-gradient(110deg, ${A} 0 44%, transparent 44% 56%, ${P} 56% 100%)`
  if (am) return `linear-gradient(110deg, ${A} 0 46%, transparent 46% 100%)`
  return `linear-gradient(110deg, transparent 0 54%, ${P} 54% 100%)`
}

/**
 * THE PLANNER'S DAY (Jon: "next checkout-after-checkout-time or vacant day in the window"). The first
 * day in the window that is a checkout (task after the checkout time) or vacant; failing that the
 * first 'ok' day (arrival morning, same-day turn, a non-owner hold) with its warning; failing that
 * nothing, with the reason. Days before `today` are never picked.
 */
export function chooseDate(stays: readonly PickStay[], blocks: readonly PickBlock[], window: readonly string[], today: string, opts: { inspection?: boolean; checkoutOnly?: boolean } = {}): { date: string; info: DayInfo } | { date: null; reason: string } {
  const days = window.filter(d => d >= today)
  if (!days.length) return { date: null, reason: 'the window is in the past' }
  // INSPECTIONS NEVER ON A DAY SOMEONE IS IN THE UNIT (Jon, 2026-12-16) — those days are not candidates at all.
  // STRIPS LAND ON CHECKOUT DAYS (Jon, 2026-12-16): only a day a guest leaves (a same-day turn keeps its flag).
  const infos = days.map(d => dayInfo(stays, blocks, d)).filter(i => (!opts.inspection || !inspectionBlocked(i)) && (!opts.checkoutOnly || i.state === 'out' || i.state === 'turn'))
  const best = infos.find(i => i.fit === 'best')
  if (best) return { date: best.day, info: best }
  const ok = infos.find(i => i.fit === 'ok')
  if (ok) return { date: ok.day, info: ok }
  // Say when it frees up, when a stay runs past the window: "next checkout Dec 27 11am".
  const last = days[days.length - 1]
  const after = stays.filter(s => s.ci <= last && s.co > last).sort((a, b) => a.co.localeCompare(b.co))[0]
  const next = after ? ' (next checkout ' + shortDay(after.co) + (after.coTime ? ' ' + clock12(after.coTime) : '') + ')' : ''
  const span = shortDay(days[0]) + (days.length > 1 ? '–' + shortDay(last) : '')
  if (opts.checkoutOnly) return { date: null, reason: 'no checkout ' + span + next }
  if (opts.inspection) return { date: null, reason: 'guest or owner in the unit every day ' + span + ' — inspection not allowed' + next }
  return { date: null, reason: 'occupied or owner-blocked every day ' + span + next }
}

// ── NO INSPECTION WITH A GUEST IN THE UNIT (Jon, 2026-12-16: "It should show the plan, then assign. If there is
// a guest it should flag and not allow you to assign an inspection.") ───────────────────────────────────────────
// Not allowed: a day a guest or the owner is in the unit all day (a stayover, an owner reservation, an owner
// block) — and any day a live stay spans even when a Guesty hold also covers it. Allowed: the checkout day (after
// the checkout time), an arrival morning, a same-day turn (with its short-window flag), a maintenance hold with
// nobody in, and vacant days. Other task types keep warn-but-allow. Enforced in the picker, the planner and the
// create route (app/api/ops-today/add-task), all through this one function.
export const INSPECTION_BLOCK_MSG = 'Guest in unit — inspection not allowed'
export function isInspectionTask(title: string | null | undefined, department: string | null | undefined): boolean {
  return String(department || '').toLowerCase() === 'inspection' || /inspect|unit\s*check/i.test(String(title || ''))
}
/** Why an inspection may not go on this day, or null when it may. */
export function inspectionBlocked(i: DayInfo): string | null {
  if (i.inHouse) return (i.inHouse.owner ? 'Owner in unit' : 'Guest in unit') + ' (' + (i.inHouse.owner ? 'owner stay' : firstName(i.inHouse.guest)) + ' until ' + shortDay(i.inHouse.co) + (i.inHouse.coTime ? ' ' + clock12(i.inHouse.coTime) : '') + ') — inspection not allowed'
  if (i.state === 'blocked' && i.block && i.block.kind === 'owner') return 'Owner block (' + (i.block.label || 'owner') + ') — inspection not allowed'
  return null
}
/** The create route's check: null when the task may be created on `date`, else the message for the person. */
export function inspectionRefusal(input: { title: string; department: string; date: string; unit?: string | null; stays: readonly PickStay[]; blocks: readonly PickBlock[] }): string | null {
  if (!isInspectionTask(input.title, input.department)) return null
  const why = inspectionBlocked(dayInfo(input.stays, input.blocks, input.date))
  return why ? (input.unit ? input.unit.trim() + ' on ' : 'On ') + shortDay(input.date) + ': ' + why + '. Pick a checkout or vacant day.' : null
}

/**
 * THE SERVER'S WHOLE DECISION for an inspection being created or moved onto `date` (add-task and task-action):
 * not an inspection → null; no unit or an unreadable calendar → refused (we never assume the unit is empty);
 * otherwise inspectionRefusal on the calendar's own stays and blocks.
 */
export function guardInspectionDate(input: { title: string; department: string; date: string; listingId: string | null; calendar: { unit: string | null; stays: readonly PickStay[]; blocks: readonly PickBlock[] } | 'error' | null; verb?: 'created' | 'moved' }): string | null {
  if (!isInspectionTask(input.title, input.department)) return null
  const verb = input.verb || 'created'
  if (!input.listingId) return 'Could not tell which unit this inspection is for, so we cannot check whether a guest is in on ' + input.date + ' — not ' + verb + '.'
  if (!input.calendar || input.calendar === 'error') return 'Could not check whether a guest is in the unit on ' + input.date + ' — the inspection was not ' + verb + '. Try again.'
  return inspectionRefusal({ title: input.title, department: input.department, date: input.date, unit: input.calendar.unit, stays: input.calendar.stays, blocks: input.calendar.blocks })
}
