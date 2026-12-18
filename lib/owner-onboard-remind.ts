// SMART REMINDERS FOR OWNERS (Jon, 2026-11-13: "have reminder if they have not got started, if ACH and W-9 are not
// filled out etc. Be smart"). What an owner is nudged about, and when. Pure rules, no sending: the cron
// (/api/cron/owner-onboarding-reminders) and the report both read this, so what the team sees is what will happen.
//
// THE RULES
//   · An owner is reminded about two things only (Jon, 2026-11-13), one at a time:
//       start      invited, but has not opened the portal and created a password
//       paperwork  in the portal, but the W-9 and bank details are missing
//     ('home', 'supplies' and 'order' remain as names only so older log lines still read; nothing sends them.)
//   · NO LIMIT (Jon, 2026-12-02: "there should be no limit to the reminders"). The first three are spaced further
//     apart each time, counted from the last thing that happened (the invite, their last visit, the last reminder);
//     after the third they keep going at the third's spacing until the owner does it, or the team pauses them.
//   · Never two reminders to the same owner within two days, whatever they are about.
//   · After the third goes unanswered, the team is told once, so someone can call. The reminders carry on.
//   · No reminders when the link is archived, paused, already live, or the owner was never invited by email.
//     Live with the paperwork step still open is the exception: the W-9 and bank-details reminder only (Jon, 2026-12-16).
//   · THE CALLS, EVERY 36 HOURS (Jon, 2026-12-18: "every 36 hours Owner should get a reminder to schedule a intro call
//     with me and once the different stages pass along should be the same for the onboarding call once their listing is
//     up, meaning their photos and stuff like that, or live"). Two call reminders, for the main owner, one at a time:
//       call   the 15-minute intro call: from the welcome (or, with none on record, the owner-portal email) until it is
//              booked or the team marks it done. Every such owner, whatever day it went (the Dec 14 start date is gone).
//       ocall  the onboarding call: once the photos and listing are done, or the home is live, until it is booked or
//              the Onboarding call step is done. It takes over from the intro call (a home this far along needs the
//              onboarding call, not the intro).
//     36 hours apart, counted from the last one (the first from the welcome, or from the booking-link email for the
//     onboarding call). Either takes the place of the owner's other reminder while it runs: one email at a time.
//     When they go out (daytime, never on the host's days off) is the cron's business: app/api/cron/owner-onboarding-reminders.
// Isomorphic and pure, so it is tested (lib/__tests__/owner-onboard-remind.test.mjs).
import type { OORecord, OOAuth } from './owner-onboard'

export type RemindKind = 'start' | 'home' | 'supplies' | 'paperwork' | 'order' | 'call' | 'ocall'
export type RemindLog = { at: string; kind: RemindKind | 'escalate'; about?: RemindKind; owner: string; to?: string }
export const REMIND_LABEL: Record<RemindKind, string> = { start: 'Set up the portal', home: 'Fill in the home', supplies: 'Supplies check', paperwork: 'W-9 and bank details', order: 'Review the order list', call: 'Book the intro call', ocall: 'Book the onboarding call' }
/** Days to wait before the 1st, 2nd and 3rd reminder of each kind; every one after that waits the 3rd's. */
export const REMIND_GAPS: Record<RemindKind, [number, number, number]> = { start: [2, 3, 5], home: [3, 4, 7], supplies: [3, 4, 7], paperwork: [3, 4, 7], order: [2, 3, 5], call: [1.5, 1.5, 1.5], ocall: [1.5, 1.5, 1.5] }
/** The two call reminders: 36 hours apart (Jon, 2026-12-18). */
export const CALL_GAP_MS = 36 * 3_600_000
/** Room for the clock: the hourly run is "on time" up to this early, so a 36-hour gap never slips a whole run. */
export const CALL_SLACK_MS = 45 * 60_000
const MIN_BETWEEN_DAYS = 2, ESCALATE_AFTER_DAYS = 3, DAY = 86_400_000
const t = (s?: string | null) => { const n = s ? Date.parse(s) : NaN; return Number.isFinite(n) ? n : 0 }

export type RemindPlan = { owner: string; name: string; email: string; kind: RemindKind; /** 1 for the first, counting up with no ceiling */ n: number; dueAt: number; due: boolean }
export type RemindState = { on: boolean; why: string; plans: RemindPlan[]; escalate: { owner: string; name: string; kind: RemindKind }[] }

type Acct = { id: string; name: string; email: string; auth?: OOAuth | null }
const accts = (r: OORecord): Acct[] => [{ id: 'p', name: r.custom.ownerName, email: r.custom.ownerEmail, auth: r.auth }, ...(r.owners || []).map(o => ({ id: o.id, name: o.name, email: o.email, auth: o.auth }))]

// ONE EMAIL PER ADDRESS (Jon, 2026-12-15: Dr. Challa got 8 sign-in emails in 2 seconds). The same person can end up on
// a link twice: as the main owner and again as an added owner with the same email. Every email loop goes through
// this (the reminders here, the sign-in links in lib/owner-onboard-auth), so one inbox gets one email.
export type AcctLike = { id: string; email?: string | null; auth?: { pass?: unknown } | null }

/** One account per email address, in the original order. When two share an address, the one with a password wins
 *  (that is the one the owner actually uses), then the main owner ('p'), then the first. Accounts without an email
 *  are kept as they are (nothing is sent to them anyway). */
export function onePerEmail<T extends AcctLike>(list: T[]): T[] {
  const best = new Map<string, T>()
  const rank = (a: T) => (a.auth?.pass ? 2 : 0) + (a.id === 'p' ? 1 : 0)
  for (const a of list) {
    const k = String(a.email || '').trim().toLowerCase()
    if (!k) continue
    const cur = best.get(k)
    if (!cur || rank(a) > rank(cur)) best.set(k, a)
  }
  return list.filter(a => { const k = String(a.email || '').trim().toLowerCase(); return !k || best.get(k) === a })
}

/** What an owner already in the portal is reminded about. ONLY THE PAPERWORK (Jon, 2026-11-13: "only reminder for W-9
 *  and ACH and getting access to their portal"): the home, the supplies check and the order list are chased by the
 *  team, not by automatic email. */
export function ownerTask(r: OORecord): Exclude<RemindKind, 'start'> | null {
  return r.custom.askPayout !== false && payoutsMissing(r) ? 'paperwork' : null   // every LLC's, when there are several
}

type CallRec = Pick<OORecord, 'intro' | 'introCall' | 'call' | 'custom' | 'steps' | 'auth'> & { bookings?: { slug?: string }[]; archived?: boolean; completedAt?: string }
const stepDone = (r: Pick<OORecord, 'steps'>, k: string) => r.steps?.find(s => s.key === k)?.status === 'done'
const booked = (r: { bookings?: { slug?: string }[] }, slug: string) => (r.bookings || []).some(b => b?.slug === slug)

/** The listing is ready for the onboarding call (photos and listing done; lib/owner-onboard readyForCall), or the home
 *  is live, and the onboarding call is not booked and its step is not done. */
export function onboardingCallOwed(r: CallRec): boolean {
  if (r.custom?.paperworkOnly || r.archived || r.completedAt) return false
  const step = r.steps?.find(s => s.key === 'call')
  if (!step || step.status === 'done') return false
  if (!((stepDone(r, 'photos') && stepDone(r, 'listing')) || stepDone(r, 'live'))) return false
  if (r.call?.at) return false
  return !booked(r, 'onboarding-call')
}

/** When the owner was first asked: the welcome, or failing that the owner-portal email. '' when neither went. */
export const introAskedAt = (r: Pick<OORecord, 'intro' | 'auth'>) => String(r.intro?.at || r.auth?.invitedAt || '')

/** The intro call is still owed: the welcome or the owner-portal email has gone, any day, no intro call is booked or
 *  marked done, the onboarding call is not booked, the home is not live, and it is not yet time for the onboarding call. */
export function introCallOwed(r: CallRec): boolean {
  if (r.custom?.paperworkOnly || r.archived || r.completedAt) return false
  if (!introAskedAt(r)) return false
  if (r.introCall?.at || r.introCall?.doneAt || r.call?.at) return false
  if (stepDone(r, 'live') || (stepDone(r, 'photos') && stepDone(r, 'listing')) || stepDone(r, 'call')) return false
  return !booked(r, 'intro-call')
}

export function remindState(r: OORecord, now = Date.now(), opts: { introCallOn?: boolean; onboardingCallOn?: boolean } = {}): RemindState {
  const off = (why: string): RemindState => ({ on: false, why, plans: [], escalate: [] })
  if (r.archived) return off('This link is archived.')
  if (r.remind?.paused) return off('Reminders are paused for this owner.')
  // a paperwork-only owner is usually live already: the W-9 and ACH are still owed, so the reminders go on
  // LIVE, PAPERWORK STILL OWED (Jon, 2026-12-16: "Yes, if we still need W-9 and ACH, set those reminders up. Keep those
  // going, but you can still mark it live"). A home marked live (by hand, or by the two-week rule in
  // lib/owner-onboard-autolive) whose paperwork step is not done keeps the W-9 and bank-details reminder.
  // LIVE, ONBOARDING CALL NOT BOOKED (Jon, 2026-12-18: "...or live"): the onboarding-call reminder carries on too.
  // No intro-call or portal set-up email once live. Nothing owed → nothing.
  const liveDone = !r.custom?.paperworkOnly && r.steps?.find(s => s.key === 'live')?.status === 'done'
  const ocallOwed = opts.onboardingCallOn !== false && onboardingCallOwed(r as any)
  const callOwed = !liveDone && opts.introCallOn !== false && introCallOwed(r as any)
  if (liveDone && !ocallOwed && r.steps?.find(s => s.key === 'paperwork')?.status === 'done') return off('The home is live.')
  if (liveDone && !ocallOwed && !ownerTask(r)) return off('The home is live.')
  const log: RemindLog[] = r.remind?.log || []
  const plans: RemindPlan[] = [], escalate: RemindState['escalate'] = []
  const task = ownerTask(r)
  // one reminder per inbox, even when the same person is on the link twice (onePerEmail, above)
  for (const a of onePerEmail(accts(r))) {
    if (!a.email) continue
    const mine0 = log.filter(l => l.owner === a.id)
    // THE CALLS (Jon, 2026-12-18): the main owner, every 36 hours, the onboarding call before the intro call
    const ck: RemindKind | null = a.id !== 'p' ? null : ocallOwed ? 'ocall' : callOwed ? 'call' : null
    if (ck) {
      const calls = mine0.filter(l => l.kind === ck).sort((x, y) => t(x.at) - t(y.at))
      // the first: 36 hours after the email that asked (the welcome or portal email; the onboarding-call booking email), or now when
      // there was none on record
      const asked = ck === 'call' ? t(introAskedAt(r)) : t(r.callInvite?.at)
      const dueAt = calls.length ? t(calls[calls.length - 1].at) + CALL_GAP_MS : asked ? asked + CALL_GAP_MS : now
      // after three unanswered, the team hears once, as for the others; the reminders carry on
      if (calls.length >= 3 && now - t(calls[2].at) >= ESCALATE_AFTER_DAYS * DAY && !mine0.some(l => l.kind === 'escalate' && l.about === ck)) escalate.push({ owner: a.id, name: a.name, kind: ck })
      plans.push({ owner: a.id, name: a.name, email: a.email, kind: ck, n: calls.length + 1, dueAt, due: now >= dueAt - CALL_SLACK_MS })
      continue
    }
    if (liveDone && !task) continue
    const started = !!a.auth?.pass
    if (!started && !a.auth?.invitedAt) continue                      // never invited by email: nothing to remind about
    // live: the paperwork reminder even to an owner with no password yet (its button is their set-up link), never 'start'
    const kind: RemindKind | null = liveDone ? task : started ? task : 'start'
    if (!kind) continue
    const mine = log.filter(l => l.owner === a.id)
    const sent = mine.filter(l => l.kind === kind).sort((x, y) => t(x.at) - t(y.at))
    const anchor = kind === 'start' ? t(a.auth?.invitedAt) : kind === 'order' ? Math.max(t(r.order?.sentAt), t(a.auth?.lastSeenAt)) : !started ? t(a.auth?.invitedAt) : Math.max(t(a.auth?.lastSeenAt), t(a.auth?.activatedAt))
    if (!anchor) continue
    // three sent and still nothing: the team hears about it once. The owner keeps being reminded.
    if (sent.length >= 3 && now - t(sent[2].at) >= ESCALATE_AFTER_DAYS * DAY && !mine.some(l => l.kind === 'escalate' && l.about === kind)) escalate.push({ owner: a.id, name: a.name, kind })
    const since = sent.length ? Math.max(t(sent[sent.length - 1].at), anchor) : anchor
    const lastAny = Math.max(0, ...mine.filter(l => l.kind !== 'escalate').map(l => t(l.at)))
    const dueAt = Math.max(since + REMIND_GAPS[kind][Math.min(sent.length, 2)] * DAY, lastAny ? lastAny + MIN_BETWEEN_DAYS * DAY : 0)
    plans.push({ owner: a.id, name: a.name, email: a.email, kind, n: sent.length + 1, dueAt, due: now >= dueAt })
  }
  return { on: true, why: plans.length || escalate.length ? '' : 'Nothing is waiting on the owner right now.', plans, escalate }
}

/** Any LLC without payout details? The first LLC's live in r.payout (same rule as entityPayouts in
 *  owner-onboard.ts — kept here so this file stays loadable by the plain-node tests). */
function payoutsMissing(r: Pick<OORecord, 'payout' | 'entities'>): boolean {
  const es = r.entities || []
  if (es.length < 2) return !r.payout
  return es.some((e, i) => !(i === 0 ? r.payout : e.payout))
}
