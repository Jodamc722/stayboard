// LIVE FOR TWO WEEKS MEANS ONBOARDED (Jon, 2026-12-16: "If unit is live meaning booked, mark onboarding complete if it's
// been live for two weeks or more, even if call not booked or marked done"). Earlier the same day: live units are marked
// complete "unless you don't have W9 or ACH". So:
//   · "Live" is the first check-in on any of the record's Guesty listings (lib/owner-onboard-list liveSinceFor: the
//     attached listing, the first home's and every other unit's; confirmed, checked in or checked out; on or before today).
//   · Once that first check-in is 14 days ago or more, every step but the paperwork is marked done: today's date, and the
//     note "Auto: live since <date>, 2+ weeks" on each step this changed. Steps already done keep their date and note.
//   · The paperwork step is never touched here. If it is still open, the stage reads "Payouts and tax", which is what
//     Jon wants to see: the home is running and the W-9 / ACH are what is left.
// Pure and isomorphic, tested by lib/__tests__/owner-onboard-autolive.test.mjs. The daily pass that reads the check-ins
// and saves is lib/owner-onboard-autolive-run.ts (run from /api/cron/owner-onboarding-reminders).
import type { OOStep, OOStepKey } from './owner-onboard'

/** How long a unit has to have been taking guests before its onboarding is closed out. */
export const AUTO_LIVE_DAYS = 14
/** The one step this never completes (Jon, 2026-12-16: "unless you don't have W9 or ACH"). */
export const AUTO_LIVE_KEEP: OOStepKey = 'paperwork'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
/** Whole days from one YYYY-MM-DD to another (b - a); NaN when either is not a date. */
export function daysFrom(a: string, b: string): number {
  if (!DAY_RE.test(String(a || '')) || !DAY_RE.test(String(b || ''))) return NaN
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)
}

export const autoLiveNote = (firstCheckIn: string) => `Auto: live since ${firstCheckIn}, 2+ weeks`

/**
 * The steps after the two-week rule. `firstCheckIn` and `today` are Eastern dates (YYYY-MM-DD). Returns the steps
 * unchanged (the same array) when the unit has not been live for 14 days, or when nothing is left to mark; otherwise a
 * new array with every step except the paperwork done, and `changed` naming the steps it moved.
 */
export function autoLiveSteps(steps: OOStep[], firstCheckIn: string, today: string): { steps: OOStep[]; changed: OOStepKey[] } {
  const first = String(firstCheckIn || '').slice(0, 10)
  const days = daysFrom(first, today)
  if (!Number.isFinite(days) || days < AUTO_LIVE_DAYS) return { steps, changed: [] }
  const changed: OOStepKey[] = []
  const out = steps.map(s => {
    if (s.key === AUTO_LIVE_KEEP || s.status === 'done') return s
    changed.push(s.key)
    return { ...s, status: 'done' as const, date: today, note: autoLiveNote(first) }
  })
  return changed.length ? { steps: out, changed } : { steps, changed }
}
