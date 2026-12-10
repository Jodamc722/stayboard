// THE NEXT STEP ON EVERY GLITCH CARD (Lighthouse revamp PR 1, Jon approved 2026-12-10).
// One line on each open card: "Next: <action>. <role or person>." Deterministic: it reads only the
// card (lane, Breezeway task and its state, guest in house, due date, refund state), so the same card
// always says the same thing and the test pins every branch. Every lane is covered, so no model call is
// needed to write it. Problems are stated as facts with a role; no blame words.

export type NextCard = {
  status: string | null
  breezeway_task_id?: string | null
  task_status?: string | null
  check_in?: string | null
  check_out?: string | null
  due_date?: string | null
  assignee?: string | null
  vendor_name?: string | null
  refund_recommended?: number | null
  refund_approved?: number | null
  refund_needs_approval?: boolean | null
  refund_approved_by?: string | null
}
export type NextStep = { text: string; who: string; kind: 'task' | 'crew' | 'guest' | 'refund' | 'approve' | 'close' | 'wait'; refundAmount?: number | null; canSignOff?: boolean }

const LANE: Record<string, string> = { pool: 'open', '': 'open', ops: 'ops', incident: 'ops', guest_followup: 'followup', refund: 'refund', manager_review: 'review', closed: 'closed', done: 'closed', resolved: 'closed' }
export const laneKey = (s: string | null | undefined) => LANE[String(s || '')] || 'open'

const first = (n?: string | null) => String(n || '').trim().split(/\s+/)[0] || ''
const md = (ymd: string) => { try { return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(ymd.slice(0, 10) + 'T12:00:00Z')) } catch { return ymd } }
const days = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10) + 'T12:00:00Z') - Date.parse(a.slice(0, 10) + 'T12:00:00Z')) / 86400000)
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')

export function inHouse(c: NextCard, today: string): boolean {
  return !!c.check_in && !!c.check_out && c.check_in.slice(0, 10) <= today && today < c.check_out.slice(0, 10)
}

export function nextStep(c: NextCard, today: string): NextStep | null {
  const lane = laneKey(c.status)
  if (lane === 'closed') return null
  const owner = first(c.assignee)
  const task = c.breezeway_task_id ? String(c.task_status || 'created').toLowerCase() : null
  const house = inHouse(c, today)
  const pastDue = !!c.due_date && c.due_date.slice(0, 10) < today
  const gone = c.check_out && c.check_out.slice(0, 10) <= today ? c.check_out.slice(0, 10) : null
  const goneDays = gone ? days(gone, today) : 0

  if (lane === 'review') return { text: 'approve the close, or send it back with a note', who: 'Manager', kind: 'approve' }

  if (lane === 'refund') {
    const pending = Number(c.refund_approved) || 0
    if (c.refund_needs_approval && pending > 0) return { text: 'sign off the ' + money(pending) + ' refund (over the cap)', who: 'Manager', kind: 'refund', refundAmount: pending, canSignOff: true }
    if (c.refund_recommended != null && Number.isFinite(Number(c.refund_recommended))) {
      const r = Number(c.refund_recommended)
      return { text: r > 0 ? 'the advisor suggests ' + money(r) + '; approve it or change it' : 'the advisor suggests no refund; confirm or change it', who: 'Manager', kind: 'refund', refundAmount: r }
    }
    return { text: 'run the refund advisor, then decide the refund', who: owner || 'Guest team', kind: 'refund' }
  }

  if (lane === 'followup') {
    if (gone && goneDays >= 2) return { text: 'guest checked out ' + md(gone) + ', likely safe to close after a last note', who: owner || 'Guest team', kind: 'close' }
    return { text: 'send the guest the follow-up, then close', who: owner || 'Guest team', kind: 'guest' }
  }

  // open and ops: the crew's work
  if (!task) {
    if (c.vendor_name) return { text: 'confirm the ' + c.vendor_name + ' visit with the vendor', who: owner || 'Ops', kind: 'crew' }
    return { text: house ? 'guest is in house: open a Breezeway task now' : 'open a Breezeway task for the crew', who: lane === 'open' ? 'Guest team' : owner || 'Ops', kind: 'task' }
  }
  if (task === 'deleted') return { text: 'the Breezeway task was deleted; reopen it or close the card', who: owner || (lane === 'open' ? 'Guest team' : 'Ops'), kind: 'task' }
  if (task === 'completed' || task === 'finished' || task === 'closed') return { text: 'crew finished; tell the guest, then move it to Guest follow-up', who: owner || 'Guest team', kind: 'guest' }
  if (lane === 'open') return { text: owner ? 'move it to With ops' : 'pick an owner and move it to With ops', who: owner || 'Guest team', kind: 'crew' }
  if (task === 'in_progress' || task === 'started') return { text: house ? 'crew is on it; update the guest when it is done' : 'crew is on it; check back when the task finishes', who: owner || 'Ops', kind: 'wait' }
  if (pastDue) return { text: 'past its due date (' + md(String(c.due_date)) + '); nudge the crew or set a new date', who: owner || 'Ops', kind: 'crew' }
  return { text: c.due_date ? 'crew to start the task by ' + md(c.due_date) : 'set a due date so the crew can plan it', who: owner || 'Ops', kind: 'crew' }
}

/** The whole line as shown on the card. */
export const nextLine = (n: NextStep) => 'Next: ' + n.text + '. ' + n.who + '.'

// ── THE GLITCHES SUMMARY (Lighthouse revamp PR 1, 2026-12-10): the facts and the plain line, pure so the
// test pins them. The route asks a model to say the same thing in 2-3 sentences and keeps that only if
// every number in it is one of ours (summaryOk); otherwise this plain line shows.

export type SumCard = NextCard & { id: string; unit?: string | null; created_at?: string | null }
export type SumFacts = {
  open: number; pastDue: number
  inHouse: number; inHouseUnits: string[]
  likelyClose: number; likelyCloseUnits: string[]
  refundsWaiting: number
  heard: number
}
const isOpen = (s: string | null | undefined) => !['done', 'resolved', 'closed'].includes(String(s || ''))
const shortUnit = (u?: string | null) => String(u || 'a unit').replace(/\s+-\s+.*$/, '').slice(0, 28)

export function summaryFacts(cards: SumCard[], today: string, heard: number): SumFacts {
  const open = cards.filter(c => isOpen(c.status))
  const house = open.filter(c => inHouse(c, today))
  const closeable = open.filter(c => { const n = nextStep(c, today); return !!n && (n.kind === 'close' || /crew finished/.test(n.text)) })
  return {
    open: open.length,
    pastDue: open.filter(c => !!c.due_date && c.due_date.slice(0, 10) < today).length,
    inHouse: house.length, inHouseUnits: house.slice(0, 3).map(c => shortUnit(c.unit)),
    likelyClose: closeable.length, likelyCloseUnits: closeable.slice(0, 2).map(c => shortUnit(c.unit)),
    refundsWaiting: cards.filter(c => !!c.refund_needs_approval && (Number(c.refund_approved) || 0) > 0).length,
    heard: Math.max(0, Math.min(999, Math.floor(Number(heard) || 0))),
  }
}

export const heardLine = (n: number) => 'Eve heard ' + s(n, 'issue', 'issues') + ' in calls and messages that ' + (n === 1 ? 'is' : 'are') + ' not on the board.'
const s = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)
export function plainSummary(f: SumFacts): string {
  const parts: string[] = []
  parts.push(s(f.open, 'glitch open', 'glitches open') + (f.pastDue ? ', ' + f.pastDue + ' past due' : '') + '.')
  if (f.inHouse) parts.push(s(f.inHouse, 'guest is', 'guests are') + ' in house with an open issue (' + f.inHouseUnits.join(', ') + (f.inHouse > f.inHouseUnits.length ? ', …' : '') + ').')
  if (f.likelyClose) parts.push(s(f.likelyClose, 'card looks', 'cards look') + ' ready to close' + (f.likelyCloseUnits.length ? ' (' + f.likelyCloseUnits.join(', ') + ')' : '') + '.')
  if (f.refundsWaiting) parts.push(s(f.refundsWaiting, 'refund is', 'refunds are') + ' waiting on a sign-off.')
  if (f.heard) parts.push(heardLine(f.heard))
  return parts.join(' ')
}

/** The model's version stands only if it is short, has no blame words, and every number in it is one we gave. */
export function summaryOk(text: string, f: SumFacts): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 480) return false
  if (/\b(fail|failed|missed|overdue|lazy|forgot|nobody)\b/i.test(t)) return false
  const allowed = new Set([f.open, f.pastDue, f.inHouse, f.likelyClose, f.refundsWaiting, f.heard].map(String))
  for (const u of [...f.inHouseUnits, ...f.likelyCloseUnits]) for (const d of u.match(/\d+/g) || []) allowed.add(d)
  for (const n of t.match(/\d+/g) || []) if (!allowed.has(n)) return false
  return true
}
