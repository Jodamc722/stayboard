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
  agreement?: boolean; walk?: string; callAt?: string; track?: NextTrack
  /** the next automatic reminder (remindState plans[0]), when reminders are on */
  remind?: NextRemind | null
  /** why reminders are off, when they are (remindState.why with on:false) */
  remindOff?: string
  /** three reminders went unanswered: the team was told to call */
  escalate?: boolean
  paperworkOnly?: boolean
}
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
const REMIND_WHAT: Record<string, string> = { start: 'Portal setup', paperwork: 'W-9 and bank details' }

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

export type Chip = 'us' | 'owner' | 'live' | 'all'
export type Read = { row: NextRow; status: Status; next: Next; progress: ReturnType<typeof progressOf> }
export function readRow(r: NextRow, today: string, now: number): Read {
  const next = nextStep(r, now)
  return { row: r, status: statusOf(r, today, next), next, progress: progressOf(r.steps) }
}
/** Which chip a row sits under (a row is in exactly one of us / owner / live; All is every one shown). */
export function chipOf(x: Read): Exclude<Chip, 'all'> | null {
  if (x.status.key === 'archived') return null
  // A home taking guests sits under Live even when paperwork is still owed; the Next step still says so.
  if (x.status.key === 'live') return 'live'
  if (x.next.who === 'us' || x.status.key === 'late') return 'us'
  return 'owner'
}
export function chipCounts(xs: Read[]): Record<Chip, number> {
  const c: Record<Chip, number> = { us: 0, owner: 0, live: 0, all: 0 }
  for (const x of xs) { const k = chipOf(x); if (!k) continue; c[k]++; c.all++ }
  return c
}

// ── THE SUMMARY ON TOP ─────────────────────────────────────────────────────────────────────────────
export type OOSumFacts = {
  active: number; late: { name: string; days: number; why: string }[]; paperwork: number; paperworkNext: string
  call: string; waiting: number; live: number
}
export function summaryFacts(xs: Read[], now: number): OOSumFacts {
  const act = xs.filter(x => x.status.key !== 'archived')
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
  if (!t || t.length > 480) return false
  if (/\b(fail|failed|lazy|forgot|ignored|ignoring|refus\w*)\b/i.test(t)) return false
  const allowed = new Set([f.active, f.paperwork, f.waiting, f.live, ...f.late.map(l => l.days), 1, 2, 3].map(String))
  for (const s of [f.paperworkNext, ...f.late.map(l => l.why)]) for (const d of String(s).match(/\d+/g) || []) allowed.add(d)
  for (const n of t.match(/\d+/g) || []) if (!allowed.has(n)) return false
  return true
}

// ── WHAT'S PENDING, ON HOVER (Jon, 2026-12-10: "I don't need talking points for owners, I should be able to hover
// over the name and see what's pending"). Read-only, from the list row; no model call. The same steps the Progress
// count reads, plus the portal track, W-9 and ACH, and the next reminder. Done steps fold into "N done".
export type PendingItem = { label: string; state: string }
export type Pending = { open: PendingItem[]; done: number; reminder: string | null }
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
  return { open, done: shown.length - open.length, reminder }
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
