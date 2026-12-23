// CLEANS LEFT BEHIND BY A BOOKING THAT CHANGED, pure rules (Jon, 2026-12-23: "if there's canceled reservations and there
// is a clean ... scheduled during a day that you move it to the next checkout and make sure there's no duplicate").
// Server side (reads, writes, record, Slack): lib/clean-fix.ts. Tested in lib/__tests__/clean-fix.test.mjs.
//
// WHY IT HAPPENS. Breezeway makes one departure clean per booking, two weeks out. It takes the clean away itself when a
// booking is canceled before arrival, but not after check-in, and not once somebody has moved the clean by hand. The clean
// then sits on a day the next guest is still in the unit, or next to the clean of the booking that replaced it.
//
// WHAT IT MAY TOUCH. Only a departure clean BREEZEWAY made for a booking (`auto`: the standard name, no author, a linked
// booking on the same unit) that nobody has started. A clean a person made or renamed (mid-stay, long stay, onboarding,
// deep), a finished or running one, and a connected unit's own clean are never moved or removed; at most they are flagged.
//
// WHEN IT IS NOT SURE IT ASKS. The same guest booked twice in a row, a unit that may be dirty after a guest canceled during
// the stay, a clean a person put back after a move: all flagged for a person, never changed.
export type FixStay = { id: string; listingId: string; checkIn: string; checkOut: string; live: boolean; guestId?: string | null; phone?: string | null; name?: string | null
  /** The New York day the booking was canceled, when known. */
  canceledDay?: string | null }
export type FixClean = { id: string; listingId: string; homeId: number | null; date: string; name: string; status: string; reservationId: string | null
  auto: boolean; cleaners: string[]; started: boolean; finished: boolean; hasNote: boolean }
export type FixAction = { key: string; kind: 'move' | 'remove'; taskId: string; homeId: number | null; listingId: string; from: string; to: string; keepTaskId: string | null; why: FixWhy; cleaners: string[]; reservationIds: string[] }
export type FixFlag = { key: string; taskId: string; listingId: string; date: string; why: FlagWhy; until?: string | null; cleaners: string[] }
export type FixWhy = 'canceled' | 'dates_changed' | 'guest_in_unit' | 'duplicate'
export type FlagWhy = 'same_guest' | 'maybe_dirty' | 'no_checkout' | 'has_note' | 'put_back' | 'duplicate_check' | 'keeps_coming_back' | 'missed'
export type FixLog = { taskId: string; kind: 'move' | 'remove'; listingId: string; unit: string; from: string; to: string; why: FixWhy; keepTaskId: string | null; cleaners: string[]; at: string; ok: boolean; error?: string }
export type FixState = { pending: Record<string, string>; said: Record<string, string>; log: FixLog[]; lastRun: string | null }
type SameGuest = (a: FixStay, b: FixStay) => boolean

export const CLEAN_FIX_KEY = 'clean_fix'
/** A wrong clean must still be wrong this long after it was first seen: Breezeway and the team get the first chance. */
export const GRACE_MIN = 25
/** More than this in one run means the data is wrong, not the cleans: nothing is changed. */
export const SANITY_MAX = 25
export const MAX_PER_RUN = 12
const KEEP_DAYS = 60
const YMD = /^\d{4}-\d{2}-\d{2}$/

/** The name Breezeway's own template gives, with or without the Scheduler's same-day mark. Anything added = a person's. */
export const isStandardCleanName = (n: unknown) => /^\s*departure clean checklist\s*(⚠\s*same-day turn)?\s*$/i.test(String(n ?? ''))
export const withoutTurnMark = (n: string) => n.replace(/\s*⚠ SAME-DAY TURN\s*$/i, '').trimEnd()

export function cleanFixState(v: unknown): FixState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const strMap = (o: any) => { const out: Record<string, string> = {}; if (o && typeof o === 'object') for (const [k, d] of Object.entries(o)) if (typeof d === 'string' && Number.isFinite(Date.parse(d))) out[k] = d; return out }
  return { pending: strMap(x.pending), said: strMap(x.said), log: Array.isArray(x.log) ? x.log.filter((l: any) => l && l.taskId && l.at) : [], lastRun: typeof x.lastRun === 'string' ? x.lastRun : null }
}

const byOut = (a: FixStay, b: FixStay) => a.checkOut < b.checkOut ? -1 : a.checkOut > b.checkOut ? 1 : 0

/**
 * What to change and what to ask about. `cleans`: every departure clean on these units from the earliest stay on, any
 * maker, any status but deleted. `stays`: every booking on them, dead ones included (that is how a cancel is seen).
 */
export function planCleanFixes(cleans: FixClean[], stays: FixStay[], today: string, log: FixLog[], sameGuest: SameGuest): { actions: FixAction[]; flags: FixFlag[] } {
  const actions: FixAction[] = [], flags: FixFlag[] = []
  const stayById = new Map(stays.map(s => [s.id, s]))
  const group = <T extends { listingId: string }>(xs: T[]) => { const m = new Map<string, T[]>(); for (const x of xs) { const l = m.get(x.listingId); if (l) l.push(x); else m.set(x.listingId, [x]) } return m }
  const cleansOf = group(cleans), liveOf = group(stays.filter(s => s.live && YMD.test(s.checkIn) && YMD.test(s.checkOut)))

  for (const [listingId, all] of Array.from(cleansOf)) {
    const live = (liveOf.get(listingId) || []).slice().sort(byOut)
    // Where each clean stands once this run is done, so two strays never land on the same checkout.
    const day = new Map(all.map(c => [c.id, c.date]))
    const gone = new Set<string>()
    const cleanOn = (d: string, not: string) => all.find(c => c.id !== not && !gone.has(c.id) && day.get(c.id) === d) || null
    const flag = (c: FixClean, why: FlagWhy, until: string | null = null) => flags.push({ key: why + ':' + c.id + ':' + c.date, taskId: c.id, listingId, date: c.date, why, until, cleaners: c.cleaners })
    const next = (s: FixStay) => live.find(x => x.id !== s.id && x.checkIn === s.checkOut && sameGuest(s, x)) || null
    const mine = all.filter(c => c.auto && !c.started && !c.finished && c.date >= today && YMD.test(c.date))
      .sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)

    // 1. CLEANS ON A DAY NOBODY LEAVES.
    for (const c of mine) {
      const booking = c.reservationId ? stayById.get(c.reservationId) || null : null
      const leaver = live.find(s => s.checkOut === c.date)
      if (leaver) {
        const again = next(leaver)
        if (again) flag(c, 'same_guest', again.checkOut)
        continue
      }
      if (!booking || booking.listingId !== listingId) continue            // not provably this unit's booking
      const inHouse = live.find(s => s.checkIn < c.date && s.checkOut > c.date) || null
      let target: FixStay | null = null, why: FixWhy = 'dates_changed'
      if (booking.live && booking.checkOut < c.date) {
        // The booking ends earlier than its clean. A clean a day or two late in an empty unit is planned that way on purpose.
        const covered = all.some(x => x.id !== c.id && !gone.has(x.id) && (day.get(x.id) as string) >= booking.checkOut && (day.get(x.id) as string) < c.date)
        const someoneCame = live.some(s => s.id !== booking.id && s.checkIn >= booking.checkOut && s.checkIn < c.date)
        if (!covered) {
          if (!someoneCame) continue
          if (booking.checkOut >= today) target = booking
          else if (inHouse && inHouse.checkIn < today) { target = inHouse; why = 'guest_in_unit' }   // too late for that checkout: the next guest is in
          else { flag(c, 'missed', booking.checkOut); continue }
        } else { if (!inHouse) continue; target = inHouse; why = 'guest_in_unit' }
      } else if (booking.live) {
        target = booking                                                   // extended, or moved to later dates
      } else {
        why = 'canceled'
        // Canceled during the stay: the guest was there, so the unit may still need this clean before the next arrival.
        const stayed = booking.checkIn <= today && !(booking.canceledDay && booking.canceledDay < booking.checkIn)
        const cleanedSince = all.some(x => x.finished && x.date >= booking.checkIn)
        const someoneSince = live.some(s => s.id !== booking.id && s.checkIn >= booking.checkIn && s.checkIn < today)
        if (stayed && !cleanedSince && !someoneSince) { flag(c, 'maybe_dirty'); continue }
        target = inHouse || live.find(s => s.checkOut > c.date) || null
        if (!target) { flag(c, 'no_checkout'); continue }
      }
      if (target.checkOut < today || target.checkOut === c.date) continue
      const again = next(target)
      if (again) { flag(c, 'same_guest', again.checkOut); continue }       // which checkout is the real one is a person's call
      if (c.hasNote) { flag(c, 'has_note', target.checkOut); continue }
      if (log.some(l => l.taskId === c.id && l.ok && l.kind === 'move' && l.from === c.date)) { flag(c, 'put_back', target.checkOut); continue }
      const there = cleanOn(target.checkOut, c.id)
      const ids = [booking.id, target.id].filter((x, i, a) => a.indexOf(x) === i)
      actions.push({ key: (there ? 'remove:' : 'move:') + c.id + ':' + c.date + ':' + target.checkOut, kind: there ? 'remove' : 'move', taskId: c.id, homeId: c.homeId, listingId, from: c.date, to: target.checkOut, keepTaskId: there ? there.id : null, why, cleaners: c.cleaners, reservationIds: ids })
      if (there) gone.add(c.id); else day.set(c.id, target.checkOut)
    }

    // 2. MORE THAN ONE CLEAN FOR THE SAME CHECKOUT. Only the empty extra goes; two with work on them is a question.
    const byDay = new Map<string, FixClean[]>()
    for (const c of all) if (!gone.has(c.id) && day.get(c.id) === c.date && c.date >= today) { const l = byDay.get(c.date); if (l) l.push(c); else byDay.set(c.date, [c]) }
    for (const [date, list] of Array.from(byDay)) {
      if (list.length < 2) continue
      const leaver = live.find(s => s.checkOut === date) || null
      const worth = (c: FixClean) => (c.finished ? 32 : 0) + (c.started ? 16 : 0) + (c.hasNote ? 8 : 0) + (c.cleaners.length ? 4 : 0) + (c.auto ? 0 : 2) + (leaver && c.reservationId === leaver.id ? 1 : 0)
      const sorted = list.slice().sort((a, b) => worth(b) - worth(a) || (Number(a.id) || 0) - (Number(b.id) || 0))
      const keep = sorted[0]
      const rounds = new Set(log.filter(l => l.ok && l.kind === 'remove' && l.listingId === listingId && l.to === date).map(l => l.at)).size
      for (const c of sorted.slice(1)) {
        if (!keep.auto || !c.auto || c.started || c.finished || c.hasNote || c.cleaners.length) { if (!(c.finished && keep.finished)) flag(c, 'duplicate_check'); continue }
        if (rounds >= 3) { flag(c, 'keeps_coming_back'); continue }
        actions.push({ key: 'remove:' + c.id + ':' + date + ':' + date, kind: 'remove', taskId: c.id, homeId: c.homeId, listingId, from: date, to: date, keepTaskId: keep.id, why: 'duplicate', cleaners: [], reservationIds: [c.reservationId, leaver && leaver.id].filter((x): x is string => !!x) })
        gone.add(c.id)
      }
    }
  }
  // Nothing is asked about a clean that is going, and one question is enough for one unit and day.
  const going = new Set(actions.filter(a => a.kind === 'remove').map(a => a.taskId)), asked = new Set<string>()
  const ask = flags.filter(f => { const k = f.why + f.listingId + f.date; return !going.has(f.taskId) && !(f.why === 'same_guest' && asked.has(k)) && !!asked.add(k) })
  // Moves first: a removal can rest on a clean that was just moved onto its day.
  return { actions: actions.sort((a, b) => (a.kind === 'move' ? 0 : 1) - (b.kind === 'move' ? 0 : 1)), flags: ask }
}

/** The actions seen long enough ago to act on, and what to remember as pending. */
export function ripe(actions: FixAction[], pending: Record<string, string>, nowIso: string, graceMin = GRACE_MIN): { ready: FixAction[]; pending: Record<string, string> } {
  const next: Record<string, string> = {}, ready: FixAction[] = []
  for (const a of actions) {
    const since = pending[a.key] || nowIso
    next[a.key] = since
    if (Date.parse(nowIso) - Date.parse(since) >= graceMin * 60_000) ready.push(a)
  }
  return { ready, pending: next }
}

export function nextFixState(prev: FixState, pending: Record<string, string>, said: string[], done: FixLog[], nowIso: string): FixState {
  const cut = new Date(Date.parse(nowIso) - KEEP_DAYS * 86400_000).toISOString()
  const keptSaid: Record<string, string> = {}
  for (const [k, at] of Object.entries(prev.said)) if (at >= cut) keptSaid[k] = at
  for (const k of said) keptSaid[k] = nowIso
  return { pending, said: keptSaid, log: done.concat(prev.log.filter(l => l.at >= cut)).slice(0, 400), lastRun: nowIso }
}

const shortDay = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
const WHY: Record<FixWhy, string> = { canceled: 'the booking was canceled', dates_changed: 'the booking changed dates', guest_in_unit: 'a guest is staying that day', duplicate: 'that checkout had two' }

/** The Slack line for a change. Unit, days and cleaner only: no guest names, no codes. */
export function fixMessage(l: Pick<FixLog, 'kind' | 'from' | 'to' | 'why' | 'cleaners' | 'unit'>): string {
  const who = l.cleaners.join(', ')
  if (l.why === 'duplicate') return ':broom: *Duplicate clean removed* — *' + l.unit + '*, ' + shortDay(l.from) + '. One clean is left for that checkout.'
  if (l.kind === 'remove') return ':broom: *Clean removed* — *' + l.unit + '*, ' + shortDay(l.from) + ': ' + WHY[l.why] + '. The checkout on ' + shortDay(l.to) + ' already has its own clean.' + (who ? ' ' + who + ' no longer has this clean.' : '')
  return ':arrow_right: *Clean moved* — *' + l.unit + '* from ' + shortDay(l.from) + ' to ' + shortDay(l.to) + ': ' + WHY[l.why] + '.' + (who ? ' ' + who + ' was taken off it; assign it again for ' + shortDay(l.to) + '.' : '')
}
/** The Slack line for something a person has to decide. */
export function flagMessage(f: FixFlag, unit: string): string {
  const u = '*' + unit + '*', d = shortDay(f.date), until = f.until ? shortDay(f.until) : ''
  const says: Record<FlagWhy, string> = {
    same_guest: u + ' has a clean on ' + d + ', but the same guest booked the unit again until ' + until + '. Ask CCS if the guest is leaving; if not, take the clean off.',
    maybe_dirty: u + ' has a clean on ' + d + ' for a booking that was canceled after check-in, and no clean since. Check if the unit needs it sooner.',
    no_checkout: u + ' has a clean on ' + d + ' for a canceled booking, and no checkout is coming up. Remove it if it is not needed.',
    has_note: u + ' has a clean on ' + d + ' with a note or work on it, but nobody checks out that day. The next checkout is ' + until + '.',
    put_back: u + ' has a clean on ' + d + ' again after it was moved to a checkout day. Nobody checks out that day; the next checkout is ' + until + '.',
    duplicate_check: u + ' has more than one clean on ' + d + ', and each has something on it. Pick the one to keep.',
    keeps_coming_back: u + ' keeps getting a second clean on ' + d + '. Remove it in Breezeway and check the booking there.',
    missed: u + ' had a checkout on ' + until + ' with no clean, and its clean is on ' + d + ' with a new guest in between. Check the unit.',
  }
  return ':eyes: *Check this clean* — ' + says[f.why]
}

/** A guest who sleeps in the unit the night before AND the night of `date`, when nobody leaves that day. Their checkout, or null. */
export function guestStaysPast(date: string, stays: { checkIn: string; checkOut: string }[]): string | null {
  if (!YMD.test(date) || stays.some(s => s.checkOut === date)) return null
  const s = stays.find(x => x.checkIn < date && x.checkOut > date)
  return s ? s.checkOut : null
}
export const occupiedWarning = (until: string) => 'A guest is in this unit until ' + shortDay(until) + ', so nobody checks out that day.'
