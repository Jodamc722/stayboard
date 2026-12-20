// THE OWNER ONBOARDING LIST, READ AS NEXT STEPS (Lighthouse revamp PR 4, 2026-12-10). Ten columns of dots and ticks
// become five: Owner · Home · Status · Progress · Next step. Rules only, the same pattern as lib/glitch-next.ts:
//   · Status      Live since <date> / N days late / Waiting on owner / On track
//   · Progress    "6 of 8", the hover names each step
//   · Next step   one line and who holds it (us, the owner, or nobody). Reminder timing is READ from the smart
//                 reminders (lib/owner-onboard-remind remindState, worked out on the server); nothing here sends.
//   · Talking points for a call: a short read-only brief from the record. It is never emailed.
// Pure (type-only imports), so lib/__tests__/owner-onboard-next.test.mjs runs it in node.

/** OO_STEPS order (lib/owner-onboard.ts): the index row's `steps` string has one letter per step, t/g/d. */
export const STEP_KEYS = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live'] as const
export const STEP_LABELS = ['Your home', 'Supplies check', 'Payouts and tax', 'Photos', 'Listing', 'Booking system', 'Onboarding call', 'Live']
/** What the team does next for each step (team-facing, short). The first three are the owner's to do. */
const STEP_NEXT = ["Waiting on the owner's home details", "Waiting on the owner's supplies check", "Waiting on the owner's W-9 and bank details", 'Book and shoot the photos', 'Write the listing', 'Set the unit up in Guesty', 'Hold the onboarding call', 'Turn the listing on']
const OWNER_STEPS = 3
/** The steps as said in a sentence (talking points; Hospitality 12-10). */
const STEP_WORDS = ['home details', 'supplies check', 'payouts and tax', 'photos', 'listing', 'booking system', 'onboarding call', 'live']
export const NO_AGREEMENT = 'No signed agreement yet: call the owner'

export type NextTrack = { owners?: number; invited?: number; signedIn?: number; w9?: boolean | 'na'; ach?: boolean | 'na' }
export type NextRemind = { kind: string; n: number; dueAt: string; due: boolean }
export type NextRow = {
  code: string; ownerName?: string; stage?: string; steps?: string; liveDate?: string; liveSince?: string; archived?: boolean
  /** the team marked it complete (day): Completed, whatever small items are left */
  completed?: string
  agreement?: boolean; walk?: string; callAt?: string; track?: NextTrack
  /** the next automatic reminder (remindState plans[0]), when reminders are on */
  remind?: NextRemind | null
  /** why reminders are off, when they are (remindState.why with on:false) */
  remindOff?: string
  /** three reminders went unanswered: the team was told to call */
  escalate?: boolean
  paperworkOnly?: boolean
  /** the team notes (never shown to the owner), trimmed, for the list (Jon 12-14: "easy to see") */
  notes?: string
  /** what happened on the link, newest first (oo record dates, read on the server; never stored) */
  events?: OOEvt[]
  property?: string; unitLabel?: string; units?: number
}
/** One thing that happened on an owner's link (Jon 12-14: "what's happened, email sent, etc."). */
export type OOEvtKind = 'welcome' | 'welcome_draft' | 'portal_invite' | 'signed_in' | 'home_in' | 'supplies_in' | 'paperwork_in' | 'agreement_in' | 'handoff' | 'call_invite' | 'call_booked' | 'call_held' | 'reminder' | 'linen_sent' | 'walk_done'
export type OOEvt = { at: string; kind: OOEvtKind }
export type StatusKey = 'live' | 'late' | 'waiting' | 'on-track' | 'archived'
export type Status = { key: StatusKey; label: string; daysLate?: number }
export type Who = 'us' | 'owner' | 'none'
export type Next = { text: string; who: Who; talk?: boolean }

const DAY = 86_400_000
const dayMs = (ymd: string) => Date.parse(ymd + 'T12:00:00Z')
/** "2026-11-01" → "Nov 1" */
export function shortDate(ymd: string): string {
  const t = dayMs(String(ymd || '').slice(0, 10))
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
}
/** When a reminder goes, said the way a person would: "today", "tomorrow", "Thu", or "Dec 18" beyond a week. */
export function whenLabel(iso: string, now: number): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const et = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms))
  const d = et(t), today = et(now)
  if (d <= today) return 'today'
  const diff = Math.round((dayMs(d) - dayMs(today)) / DAY)
  if (diff === 1) return 'tomorrow'
  if (diff < 7) return new Date(t).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' })
  return shortDate(d)
}

export function progressOf(steps?: string): { done: number; total: number; label: string; tip: string } {
  const s = String(steps || '')
  const done = STEP_KEYS.reduce((n, _k, i) => n + (s[i] === 'd' ? 1 : 0), 0)
  const word = (c: string) => (c === 'd' ? 'done' : c === 'g' ? 'in progress' : 'to do')
  return { done, total: STEP_KEYS.length, label: done + ' of ' + STEP_KEYS.length, tip: STEP_LABELS.map((l, i) => l + ': ' + word(s[i] || 't')).join('\n') }
}

const isLive = (r: NextRow) => r.stage === 'Live' || !!r.liveSince
const paperworkOwed = (r: NextRow) => !!r.track && (r.track.w9 === false || r.track.ach === false)
const REMIND_WHAT: Record<string, string> = { start: 'Portal setup', paperwork: 'W-9 and bank details', call: 'Intro call not booked' }

export function nextStep(r: NextRow, now: number): Next {
  if (r.archived) return { text: 'Archived', who: 'none' }
  const s = String(r.steps || '')
  const reminder = (rm: NextRemind) => (REMIND_WHAT[rm.kind] || 'Owner reminder') + ': reminder ' + rm.n + ' goes ' + whenLabel(rm.dueAt, now)
  if (isLive(r)) {
    if (paperworkOwed(r)) {
      if (r.remind) return { text: reminder(r.remind), who: 'owner' }
      return { text: 'W-9 and bank details still missing' + (r.remindOff ? '; reminders are off' : ''), who: 'us' }
    }
    const open = STEP_KEYS.length - progressOf(s).done
    return { text: r.stage === 'Live' || !open ? 'Done' : 'Live with guests, ' + open + (open === 1 ? ' setup step' : ' setup steps') + ' still open', who: 'none' }
  }
  if (r.escalate) return { text: 'Three reminders unanswered: call the owner', who: 'us', talk: true }
  // No agreement on file is common on links made before uploads (7 of 12 on 12-10), so it only leads once the
  // planned live date has passed: then it is the reason to call.
  const etToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(now))
  const late = !!r.liveDate && r.liveDate < etToday
  if (late && r.agreement === false) return { text: NO_AGREEMENT, who: 'us', talk: true }
  if (r.walk === 'needed') return { text: 'Book the walkthrough', who: 'us' }
  if (r.remind) return { text: reminder(r.remind), who: 'owner' }
  const t = r.track || {}
  if (!r.paperworkOnly && (t.owners || 0) > 0 && (t.invited || 0) === 0) return { text: 'Send the portal email', who: 'us' }
  if (r.remindOff && ((t.signedIn || 0) === 0 || paperworkOwed(r))) return { text: 'Reminders are off; follow up with the owner', who: 'us', talk: true }
  const callIdx = STEP_KEYS.indexOf('call')
  if (s[callIdx] !== 'd') {
    if (r.callAt && Date.parse(r.callAt) >= now - DAY) return { text: 'Onboarding call ' + shortDate(r.callAt.slice(0, 10)), who: 'none' }
    if (s[3] === 'd' && s[4] === 'd' && !r.callAt && !r.paperworkOnly) return { text: 'Send the booking link for the call', who: 'us' }
  }
  const i = STEP_KEYS.findIndex((_k, j) => s[j] !== 'd')
  if (i < 0) return { text: 'Turn the listing on', who: 'us', ...(late ? { talk: true } : {}) }
  return { text: STEP_NEXT[i], who: i < OWNER_STEPS ? 'owner' : 'us', ...(late ? { talk: true } : {}) }
}

export function statusOf(r: NextRow, today: string, next?: Next): Status {
  if (r.archived) return { key: 'archived', label: 'Archived' }
  if (r.liveSince) return { key: 'live', label: 'Live since ' + shortDate(r.liveSince) }
  if (r.stage === 'Live') return { key: 'live', label: 'Live' }
  if (r.liveDate && r.liveDate < today) {
    const n = Math.round((dayMs(today) - dayMs(r.liveDate)) / DAY)
    return { key: 'late', label: n + (n === 1 ? ' day' : ' days') + ' past live date', daysLate: n }
  }
  if (next && next.who === 'owner') return { key: 'waiting', label: 'Waiting on owner' }
  return { key: 'on-track', label: 'On track' }
}

/** The list's filters (Jon 12-14): the default "Open" view is every onboarding still in progress; a finished one
 *  leaves it and shows only under "Completed". */
export type Chip = 'open' | 'us' | 'owner' | 'live' | 'done'
export type Read = { row: NextRow; status: Status; next: Next; progress: ReturnType<typeof progressOf> }
/** COMPLETE AND ONBOARDED (Jon 12-20: "at the units live and everything is done they should be complete and on
 *  boarded"; they stay on the list, never archived, and the owner portal stays open). Finished when the team marked it
 *  complete, or when the home is live, all eight steps are ticked, the agreement is on file and no W-9 or bank details
 *  are owed. Leftovers that are not onboarding steps (a walkthrough flag, a second owner who has not signed in to the
 *  portal yet) do not hold a live, fully set up owner open. */
export const COMPLETE_LABEL = 'Complete · onboarded'
function finished(r: NextRow, status: Status, next: Next): boolean {
  if (status.key === 'archived') return false
  if (r.completed) return true
  return status.key === 'live' && next.text === 'Done' && progressOf(r.steps).done === STEP_KEYS.length && r.agreement !== false
}
export function readRow(r: NextRow, today: string, now: number): Read {
  const next = nextStep(r, now)
  const status = statusOf(r, today, next)
  if (finished(r, status, next)) return { row: r, status: { key: 'live', label: COMPLETE_LABEL }, next: { text: 'Done', who: 'none' }, progress: progressOf(r.steps) }
  return { row: r, status, next, progress: progressOf(r.steps) }
}
/** FINISHED: see finished() above. A complete owner sits in the Completed lane, which the list shows last. */
export function isComplete(x: Read): boolean {
  return x.status.key !== 'archived' && (x.status.label === COMPLETE_LABEL || finished(x.row, x.status, x.next))
}
/** Which chip a row sits under (exactly one of us / owner / live / done; Open = us + owner + live). */
export function chipOf(x: Read): Exclude<Chip, 'open'> | null {
  if (x.status.key === 'archived') return null
  if (isComplete(x)) return 'done'
  // A home taking guests sits under Live even when paperwork is still owed; the Next step still says so.
  if (x.status.key === 'live') return 'live'
  if (x.next.who === 'us' || x.status.key === 'late') return 'us'
  return 'owner'
}
export function chipCounts(xs: Read[]): Record<Chip, number> {
  const c: Record<Chip, number> = { open: 0, us: 0, owner: 0, live: 0, done: 0 }
  for (const x of xs) { const k = chipOf(x); if (!k) continue; c[k]++; if (k !== 'done') c.open++ }
  return c
}
export function inChip(x: Read, chip: Chip): boolean {
  const k = chipOf(x)
  return chip === 'open' ? !!k && k !== 'done' : k === chip
}
/** ALWAYS BY LIVE DATE (Jon 12-14): the live date (or the day it went live), soonest first; no date at the end.
 *  Completed reads newest first, so the most recent launches lead. */
export function byLive(a: Read, b: Read, newestFirst = false): number {
  const d = (x: Read) => x.row.liveSince || x.row.liveDate || ''
  const da = d(a), db = d(b)
  if (!da || !db) return (da ? 0 : 1) - (db ? 0 : 1) || String(a.row.ownerName || '').localeCompare(String(b.row.ownerName || ''))
  return (newestFirst ? db.localeCompare(da) : da.localeCompare(db)) || String(a.row.ownerName || '').localeCompare(String(b.row.ownerName || ''))
}

// ── THE SUMMARY ON TOP ─────────────────────────────────────────────────────────────────────────────
export type OOSumFacts = {
  active: number; late: { name: string; days: number; why: string }[]; paperwork: number; paperworkNext: string
  call: string; waiting: number; live: number
  /** last 7 days (Jon 12-14 brief): emails, calls, paperwork, home details, reminders */
  recent?: { welcome: number; calls: number; paperwork: number; homes: number; reminders: number }
  /** going live in the next 30 days: first name and "Dec 20" */
  soon?: { name: string; live: string }[]
}
export function summaryFacts(xs: Read[], now: number): OOSumFacts {
  const act = xs.filter(x => x.status.key !== 'archived' && !isComplete(x))
  const late = act.filter(x => x.status.key === 'late').sort((a, b) => (b.status.daysLate || 0) - (a.status.daysLate || 0))
  const paper = act.filter(x => x.row.remind && x.row.remind.kind === 'paperwork')
  const soonest = paper.map(x => x.row.remind!.dueAt).sort()[0] || ''
  const call = act.find(x => x.next.talk) || null
  return {
    active: act.length,
    late: late.slice(0, 3).map(x => ({ name: firstName(x.row.ownerName), days: x.status.daysLate || 0, why: x.next.text })),
    paperwork: paper.length, paperworkNext: soonest ? whenLabel(soonest, now) : '',
    call: call ? firstName(call.row.ownerName) : '', waiting: act.filter(x => chipOf(x) === 'owner').length, live: act.filter(x => chipOf(x) === 'live').length,
  }
}
const firstName = (s?: string) => String(s || '').trim().split(/\s+/)[0] || 'An owner'
export function plainSummary(f: OOSumFacts): string {
  // Wording from Hospitality (12-10): facts, not blame; "still needs to send", never "owes"; each owner named once.
  const out: string[] = []
  if (f.late.length) for (const l of f.late) out.push(l.name + ' is ' + l.days + (l.days === 1 ? ' day' : ' days') + ' past the live date' + (l.why === NO_AGREEMENT ? ' with no signed agreement yet.' : ' (next: ' + l.why.charAt(0).toLowerCase() + l.why.slice(1) + ').'))
  else out.push('No owner is past their live date.')
  if (f.call) out.push(f.late.some(l => l.name === f.call) ? 'A call is the next step for ' + (f.late.length > 1 ? f.call : 'them') + '.' : 'A call to ' + f.call + ' is the next step.')
  if (f.paperwork) out.push(f.paperwork + (f.paperwork === 1 ? ' owner still needs' : ' owners still need') + ' to send the W-9 and bank details' + (f.paperworkNext ? '; the next reminder goes ' + f.paperworkNext : '') + '.')
  return out.join(' ')
}
/** The number guard (as in PR 208): only numbers the facts carry, nothing harsh, short. */
export function summaryOk(text: string, f: OOSumFacts): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 640) return false
  if (/\b(fail|failed|lazy|forgot|ignored|ignoring|refus\w*)\b/i.test(t)) return false
  const r = f.recent
  const allowed = new Set([f.active, f.paperwork, f.waiting, f.live, ...f.late.map(l => l.days), 1, 2, 3, 7, 30, ...(r ? [r.welcome, r.calls, r.paperwork, r.homes, r.reminders] : []), (f.soon || []).length].map(String))
  for (const s of [f.paperworkNext, ...f.late.map(l => l.why), ...(f.soon || []).map(x => x.live)]) for (const d of String(s).match(/\d+/g) || []) allowed.add(d)
  for (const n of t.match(/\d+/g) || []) if (!allowed.has(n)) return false
  return true
}

// ── WHAT'S PENDING, ON HOVER (Jon, 2026-12-10: "I don't need talking points for owners, I should be able to hover
// over the name and see what's pending"). Read-only, from the list row; no model call. The same steps the Progress
// count reads, plus the portal track, W-9 and ACH, and the next reminder. Done steps fold into "N done".
export type PendingItem = { label: string; state: string }
export type Pending = { open: PendingItem[]; done: number; doneLabels: string[]; reminder: string | null }
export function pendingOf(r: NextRow, now: number): Pending {
  const s = String(r.steps || ''), t = r.track || {}
  const st = (i: number) => (s[i] === 'd' ? 'done' : s[i] === 'g' ? 'In progress' : 'Not started')
  const items: { label: string; state: string; done: boolean; skip?: boolean }[] = [
    { label: 'Agreement', state: r.agreement === false ? 'Not signed or not on file' : 'done', done: r.agreement !== false },
    { label: 'Intro and portal email', state: (t.owners || 0) > 0 && (t.invited || 0) === 0 ? 'Not sent' : (t.invited || 0) < (t.owners || 0) ? `Sent to ${t.invited} of ${t.owners}` : 'done', done: (t.owners || 0) === 0 || (t.invited || 0) >= (t.owners || 0), skip: !!r.paperworkOnly },
    { label: 'Signed in to the portal', state: (t.signedIn || 0) === 0 ? 'Not yet' : (t.signedIn || 0) < (t.owners || 0) ? `${t.signedIn} of ${t.owners} owners` : 'done', done: (t.owners || 0) === 0 || (t.signedIn || 0) >= (t.owners || 0) },
    { label: 'Home details', state: st(0), done: s[0] === 'd', skip: !!r.paperworkOnly },
    { label: 'Photos', state: st(3), done: s[3] === 'd', skip: !!r.paperworkOnly },
    { label: 'Inventory (supplies check)', state: st(1), done: s[1] === 'd', skip: !!r.paperworkOnly },
    { label: 'W-9', state: t.w9 === false ? 'Not received' : 'done', done: t.w9 !== false },
    { label: 'ACH (bank details)', state: t.ach === false ? 'Not received' : 'done', done: t.ach !== false },
    { label: 'Listing live', state: isLive(r) ? 'done' : r.liveDate ? 'Planned ' + shortDate(r.liveDate) : st(7), done: isLive(r), skip: !!r.paperworkOnly },
  ]
  const shown = items.filter(i => !i.skip)
  const open = shown.filter(i => !i.done).map(i => ({ label: i.label, state: i.state }))
  const reminder = r.archived ? null : r.remind ? (REMIND_WHAT[r.remind.kind] || 'Owner reminder') + ' reminder ' + r.remind.n + ' goes ' + whenLabel(r.remind.dueAt, now)
    : r.remindOff ? 'Reminders are off' : null
  return { open, done: shown.length - open.length, doneLabels: shown.filter(i => i.done).map(i => i.label), reminder }
}

// ── TALKING POINTS (read-only, for the person making the call) ──────────────────────────────────
export type TalkInput = {
  ownerName: string; property: string; liveDate?: string; liveSince?: string; steps: { key: string; status: string; date?: string }[]
  agreement: boolean; track?: NextTrack; remindLog?: { at: string; kind: string }[]; callAt?: string; walk?: string; units?: number
}
export function talkingPoints(x: TalkInput, today: string): string[] {
  const out: string[] = []
  const done = x.steps.filter(s => s.status === 'done').map(s => STEP_WORDS[STEP_KEYS.indexOf(s.key as any)] || s.key)
  const open = x.steps.filter(s => s.status !== 'done').map(s => STEP_WORDS[STEP_KEYS.indexOf(s.key as any)] || s.key)
  out.push("Start by asking how they're feeling about getting the home live.")
  out.push(firstName(x.ownerName) + ', ' + (x.property || 'their home') + ((x.units || 0) > 1 ? ' (' + x.units + ' units)' : '') + '.')
  if (x.liveSince) out.push('Already taking guests: first check-in ' + shortDate(x.liveSince) + '.')
  else if (x.liveDate) out.push(x.liveDate < today ? 'We planned to go live ' + shortDate(x.liveDate) + "; let's set a new date together." : 'Planned live date: ' + shortDate(x.liveDate) + '.')
  if (done.length) out.push('Done: ' + done.join(', ') + '.')
  if (open.length) out.push('Still open: ' + open.join(', ') + '.')
  if (!x.agreement) out.push('No signed agreement on file yet: ask whether they have questions about it.')
  const t = x.track || {}
  if ((t.owners || 0) > 0 && (t.invited || 0) === 0) out.push('The portal email has not gone out yet.')
  else if ((t.signedIn || 0) === 0) out.push('They have not set up the owner portal yet: offer to walk them through it.')
  if (t.w9 === false || t.ach === false) out.push('Still needed from them: ' + [t.w9 === false ? 'W-9' : '', t.ach === false ? 'bank details for payouts' : ''].filter(Boolean).join(' and ') + '.')
  const sent = (x.remindLog || []).filter(l => l.kind !== 'escalate')
  if (sent.length) out.push(sent.length + (sent.length === 1 ? ' reminder' : ' reminders') + ' sent, the last on ' + shortDate(String(sent.map(l => l.at).sort().pop()).slice(0, 10)) + '.')
  if (x.walk === 'needed') out.push('The walkthrough still needs a date.')
  if (x.callAt) out.push('Onboarding call ' + (Date.parse(x.callAt) < Date.parse(today + 'T00:00:00Z') ? 'was on ' : 'is booked for ') + shortDate(x.callAt.slice(0, 10)) + '.')
  return out
}


// ── THE BRIEF ON TOP (Jon 12-14: "an AI brief that gives me an overview of what's happened, email sent, etc., where
// we're at"; "I should be able to see the expected live date and the notes. Very easy to see."). Rules make the groups
// and the "last 7 days" lines; the model only phrases the top two or three sentences (summary route, number guard).
export const EVT_WORDS: Record<OOEvtKind, string> = {
  welcome: 'Welcome email sent', welcome_draft: 'Welcome email drafted for Jon', portal_invite: 'Portal invite sent', signed_in: 'Signed in to the portal',
  home_in: 'Home details in', supplies_in: 'Supplies check in', paperwork_in: 'W-9 and bank details in', agreement_in: 'Agreement on file',
  handoff: 'Handed to accounting', call_invite: 'Call booking link sent', call_booked: 'Onboarding call booked', call_held: 'Onboarding call held',
  reminder: 'Reminder sent', linen_sent: 'Linen ordered', walk_done: 'Walkthrough done',
}
export type BriefRow = { code: string; name: string; home: string; live: string; next: string; who: Who }
export type BriefGroupKey = 'late' | 'soon' | 'us' | 'owner' | 'live'
export type Brief = {
  groups: { key: BriefGroupKey; title: string; rows: BriefRow[] }[]
  recent: { at: string; code: string; name: string; text: string }[]
  counts: { welcome: number; calls: number; paperwork: number; homes: number; reminders: number }
}
const BRIEF_TITLES: Record<BriefGroupKey, string> = { late: 'Past the live date', soon: 'Going live in the next 30 days', us: 'In progress, with us', owner: 'Waiting on the owner', live: 'Live' }
/** Groups (each owner in one), newest-first activity over the last `days`, and counts for the model. Pure. */
export function briefOf(xs: Read[], today: string, now: number, days = 7): Brief {
  const act = xs.filter(x => x.status.key !== 'archived' && !isComplete(x))
  const homeOf = (r: NextRow) => [r.property, r.unitLabel].filter(Boolean).join(' · ') + ((r.units || 0) > 1 ? ' (' + r.units + ' units)' : '')
  const liveOf = (x: Read) => x.row.liveSince ? 'live since ' + shortDate(x.row.liveSince) : x.row.liveDate ? shortDate(x.row.liveDate) : 'no date'
  const toRow = (x: Read): BriefRow => ({ code: x.row.code, name: x.row.ownerName || '—', home: homeOf(x.row), live: liveOf(x), next: x.next.text, who: x.next.who })
  const soonEnd = new Date(dayMs(today) + 30 * DAY).toISOString().slice(0, 10)
  const keyOf = (x: Read): BriefGroupKey => {
    if (x.status.key === 'live') return 'live'
    if (x.status.key === 'late') return 'late'
    if (x.row.liveDate && x.row.liveDate <= soonEnd) return 'soon'
    return chipOf(x) === 'owner' ? 'owner' : 'us'
  }
  const order: BriefGroupKey[] = ['late', 'soon', 'us', 'owner', 'live']
  const byLive = (a: Read, b: Read) => String(a.row.liveDate || '9999').localeCompare(String(b.row.liveDate || '9999'))
  const groups = order.map(k => ({ key: k, title: BRIEF_TITLES[k], rows: act.filter(x => keyOf(x) === k).sort(byLive).map(toRow) })).filter(g => g.rows.length)
  const since = now - days * DAY
  const recent: Brief['recent'] = []
  for (const x of act) for (const e of x.row.events || []) {
    const t = Date.parse(e.at)
    if (Number.isFinite(t) && t >= since && t <= now) recent.push({ at: e.at, code: x.row.code, name: x.row.ownerName || '—', text: EVT_WORDS[e.kind] || e.kind })
  }
  recent.sort((a, b) => b.at.localeCompare(a.at))
  const n = (k: OOEvtKind[]) => act.reduce((c, x) => c + (x.row.events || []).filter(e => k.includes(e.kind) && Date.parse(e.at) >= since).length, 0)
  return { groups, recent: recent.slice(0, 40), counts: { welcome: n(['welcome', 'welcome_draft', 'portal_invite']), calls: n(['call_booked', 'call_held']), paperwork: n(['paperwork_in', 'agreement_in']), homes: n(['home_in']), reminders: n(['reminder']) } }
}
/** Dates on one record, as events. Takes the record loosely (no import of the server record type: this file stays pure). */
export function eventsOf(rec: any): OOEvt[] {
  const out: OOEvt[] = []
  const add = (at: unknown, kind: OOEvtKind) => { const s = String(at || ''); if (s && Number.isFinite(Date.parse(s))) out.push({ at: s, kind }) }
  add(rec?.intro?.at, 'welcome'); add(rec?.introDraft?.at, 'welcome_draft')
  add(rec?.auth?.invitedAt, 'portal_invite'); add(rec?.auth?.activatedAt, 'signed_in')
  for (const o of rec?.owners || []) { add(o?.auth?.invitedAt, 'portal_invite'); add(o?.auth?.activatedAt, 'signed_in') }
  const steps: any[] = rec?.steps || []
  const stepDone = (k: string) => steps.find(s => s?.key === k && s?.status === 'done')?.date
  add(stepDone('details'), 'home_in'); add(rec?.submittedAt, 'supplies_in')
  add(rec?.payout?.sign?.at, 'paperwork_in'); for (const e of rec?.entities || []) add(e?.payout?.sign?.at, 'paperwork_in')
  add(rec?.agreement?.at, 'agreement_in'); if (!rec?.handoff?.error) add(rec?.handoff?.at, 'handoff')
  add(rec?.callInvite?.error ? '' : rec?.callInvite?.at, 'call_invite')
  const callAt = String(rec?.call?.at || '')
  if (callAt && Date.parse(callAt) < Date.now()) add(callAt, 'call_held')
  for (const l of rec?.remind?.log || []) if (l?.kind !== 'escalate') add(l?.at, 'reminder')
  add(rec?.linen?.sentAt, 'linen_sent'); add(rec?.walk?.doneAt, 'walk_done')
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40)
}

/** The summary facts plus the brief's last-7-days counts and who goes live in the next 30 days. */
export function briefFacts(xs: Read[], b: Brief, now: number): OOSumFacts {
  const f = summaryFacts(xs, now)
  const soon = b.groups.find(g => g.key === 'soon')?.rows || []
  return { ...f, recent: b.counts, soon: soon.slice(0, 4).map(r => ({ name: firstName(r.name), live: r.live })) }
}
/** The plain brief (no model): the summary, then what happened this week, then who goes live soon. */
export function plainBrief(f: OOSumFacts): string {
  const out = [plainSummary(f)]
  const r = f.recent
  if (r) {
    const bits = [r.welcome ? r.welcome + (r.welcome === 1 ? ' welcome or portal email' : ' welcome or portal emails') : '', r.homes ? r.homes + (r.homes === 1 ? ' home filled in' : ' homes filled in') : '', r.paperwork ? r.paperwork + ' paperwork in' : '', r.calls ? r.calls + (r.calls === 1 ? ' onboarding call' : ' onboarding calls') : '', r.reminders ? r.reminders + (r.reminders === 1 ? ' reminder' : ' reminders') : ''].filter(Boolean)
    out.push(bits.length ? 'Last 7 days: ' + bits.join(', ') + '.' : 'Nothing new from owners in the last 7 days.')
  }
  if (f.soon?.length) out.push('Going live soon: ' + f.soon.map(x => x.name + ' (' + x.live + ')').join(', ') + '.')
  return out.join(' ')
}

// ── ONE PLACE TO SEE IT ALL (Jon 12-17: "hard to see, and the data is kind of all over the place… centralize the data
// and make it easier for me to see what's going on"). The list groups the Open view into lanes, each row carries an
// eight-step tracker, and the owner's page opens on an at-a-glance panel read by the same rules as the list. ──

/** The lanes of the Open view, most urgent first. Past the live date is pulled out of "Needs us" so it leads. */
export type Lane = 'late' | 'us' | 'owner' | 'live' | 'done'
export const LANE_ORDER: Lane[] = ['late', 'us', 'owner', 'live', 'done']
export const LANE_TITLES: Record<Lane, string> = { late: 'Past the live date', us: 'Needs us', owner: 'Waiting on the owner', live: 'Live, finishing up', done: 'Complete · onboarded' }
export function laneOf(x: Read): Lane | null {
  const k = chipOf(x)
  if (!k) return null
  return k === 'us' && x.status.key === 'late' ? 'late' : k
}

/** Each of the eight steps with its state, for the step tracker (list row and owner's page). */
export type StepState = 'done' | 'doing' | 'todo'
export function stepStates(steps?: string): { key: string; label: string; state: StepState }[] {
  const s = String(steps || '')
  return STEP_KEYS.map((k, i) => ({ key: k, label: STEP_LABELS[i], state: s[i] === 'd' ? 'done' : s[i] === 'g' ? 'doing' : 'todo' }))
}

/** The unit walkthrough: needed once supplies are in, then sent, then done. Never "needed" once the onboarding is
 *  finished (every step ticked, or marked complete): a live, set-up home is not waiting on a walkthrough (Jon 12-20). */
export function walkOf(rec: any, marks: number): 'needed' | 'sent' | 'done' | '' {
  if (rec?.walk?.doneAt) return 'done'
  if (rec?.walk?.sentAt) return 'sent'
  const steps: any[] = Array.isArray(rec?.steps) ? rec.steps : []
  if (rec?.completedAt || (steps.length > 0 && steps.every(x => x?.status === 'done'))) return ''
  return rec?.submittedAt || rec?.stock || marks ? 'needed' : ''
}
/** A full record read as a list row, so the owner's page says the same status and next step as the list.
 *  Mirrors lib/owner-onboard-server indexRow + lib/owner-onboard-list listWithNext (without liveSince, which needs
 *  Guesty). `rs` is remindState(rec) from lib/owner-onboard-remind, passed in to keep this file pure. */
export function rowOfRecord(rec: any, rs: { on: boolean; why: string; plans: { kind: string; n: number; dueAt: number; due: boolean }[]; escalate: unknown[] } | null): NextRow {
  const steps: any[] = Array.isArray(rec?.steps) ? rec.steps : []
  const st = steps.map(s => (s?.status === 'done' ? 'd' : s?.status === 'doing' ? 'g' : 't')).join('')
  const marks = Object.values(rec?.marks || {}).filter(Boolean).length
  const plan = rs ? rs.plans.slice().sort((a, b) => a.dueAt - b.dueAt)[0] || null : null
  const told = (rec?.remind?.log || []).some((l: any) => l?.kind === 'escalate' && (!plan || l.about === plan.kind))
  return {
    code: String(rec?.code || ''), ownerName: rec?.custom?.ownerName || '',
    stage: steps.length && steps.every(s => s?.status === 'done') ? 'Live' : '',
    steps: st, liveDate: rec?.deal?.liveDate || '', archived: !!rec?.archived,
    ...(rec?.completedAt ? { completed: String(rec.completedAt).slice(0, 10) } : {}),
    agreement: !!rec?.agreement,
    walk: walkOf(rec, marks),
    callAt: rec?.call?.at || '', track: rec?.track || undefined,
    remind: plan ? { kind: plan.kind, n: plan.n, dueAt: new Date(plan.dueAt).toISOString(), due: plan.due } : null,
    remindOff: rs && !rs.on ? rs.why : '',
    escalate: !!rs && (rs.escalate.length > 0 || (!!plan && plan.n > 3 && told)),
    paperworkOnly: !!rec?.custom?.paperworkOnly,
    property: rec?.attach?.property || '', unitLabel: rec?.attach?.unitLabel || '',
    units: rec?.home ? 1 + (Array.isArray(rec?.more) ? rec.more.length : 0) : 0,
  }
}
