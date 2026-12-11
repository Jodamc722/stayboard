// CALLS DESK, READ AS WORK (Lighthouse revamp PR 6, 2026-12-10). Rules only, pure, tested in lib/__tests__/calls-next.test.mjs.
// One "Next:" line per call: the line to open with, from what the reservation already tells us. First stay or
// returning, a recovery unit, an early check-in ask in the notes, a balance, an issue logged during the stay.

export type WelcomeFacts = {
  repeat?: number | null
  notes?: string | null
  recovery?: boolean
  owes?: number | null
  parkingBooked?: boolean
  sensitive?: boolean
}
export type PostFacts = { repeat?: number | null; glitches?: number; recovery?: boolean }

const EARLY = /early\s*(check|arriv|in\b)/i
const LATE = /late\s*check/i

/** The line to open a welcome call with. The most specific fact wins. */
export function welcomeNext(f: WelcomeFacts): string {
  const notes = String(f.notes || '')
  if (f.sensitive) return 'Read the booking notes before you dial: this stay is marked sensitive'
  if (f.recovery) return 'Open with: we have made changes at this home and want the stay right from the first minute'
  if (EARLY.test(notes)) return 'Open with: an answer on the early check-in they asked about'
  if (LATE.test(notes)) return 'Open with: an answer on the late check-out they asked about'
  const back = Number(f.repeat || 0) >= 2
  if (back) return 'Open with: welcome back (stay ' + Number(f.repeat) + ' with us), then confirm the arrival time'
  if (Number(f.owes || 0) > 0) return 'Confirm the arrival time, then the balance still due'
  return 'Open with: first stay with us, so confirm the arrival time and how they get in'
}

/** The line to open a follow-up (after checkout) call with. */
export function postNext(f: PostFacts): string {
  const n = Number(f.glitches || 0)
  if (n > 0) return 'Open with: the ' + (n === 1 ? 'issue' : n + ' issues') + ' logged during the stay, and whether it was put right'
  if (f.recovery) return 'Open with: how the stay went, since this home is coming back from a low review'
  if (Number(f.repeat || 0) >= 2) return 'Open with: thanks for staying with us again, and how it went'
  return 'Open with: how the stay went'
}

/** When a call is due, for one list ordered by due time: a welcome call by arrival day, a follow-up two days after checkout. */
export function dueOf(kind: 'welcome' | 'post', day: string): string {
  if (kind === 'welcome') return day
  const t = Date.parse(String(day).slice(0, 10) + 'T00:00:00Z')
  return Number.isFinite(t) ? new Date(t + 2 * 86400000).toISOString().slice(0, 10) : day
}
