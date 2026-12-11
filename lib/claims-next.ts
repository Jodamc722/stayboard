// CLAIMS, READ AS WORK (Lighthouse revamp PR 6, 2026-12-10). Rules only, pure (type-only imports), tested in
// lib/__tests__/claims-next.test.mjs.
//
// The board said "41 open" while New and Pending read "Nothing": every open claim was further down, filed and
// waiting, or decided and waiting on us to close it. So: one section per open stage in work order, the counts
// add up to the header, every row says what happens next, and a number-guarded summary sits on top.
import type { Claim } from './claims'

export type SectionKey = 'new' | 'pending' | 'submitted' | 'decided' | 'settle' | 'denied' | 'closed'
/** Work order. Closed is not open work and sits behind its tabs. */
export const OPEN_SECTIONS: Exclude<SectionKey, 'closed'>[] = ['new', 'pending', 'submitted', 'decided', 'settle', 'denied']

const NOT_PAID = new Set(['denied', 'withdrawn', 'duplicate'])

export function sectionOf(c: Pick<Claim, 'stage' | 'outcome'>): SectionKey {
  const st = String(c.stage || 'draft')
  if (st === 'closed') return 'closed'
  if (st === 'decided' || st === 'settle') {
    if (NOT_PAID.has(String(c.outcome || ''))) return 'denied'
    return st === 'decided' ? 'decided' : 'settle'
  }
  if (st === 'submitted') return 'submitted'
  if (st === 'review' || st === 'ready') return 'pending'
  return 'new'
}

/** Open claims per section, plus the total. The total is the header count, so the sections always add up to it. */
export function sectionCounts(list: Pick<Claim, 'stage' | 'outcome'>[]): Record<Exclude<SectionKey, 'closed'>, number> & { open: number } {
  const n = { new: 0, pending: 0, submitted: 0, decided: 0, settle: 0, denied: 0, open: 0 }
  for (const c of list) { const s = sectionOf(c); if (s === 'closed') continue; n[s]++; n.open++ }
  return n
}

/** Whole days between an ISO timestamp (or date) and today (YYYY-MM-DD, Eastern). Null when unknown. */
export function daysSince(iso: string | null | undefined, today: string): number | null {
  const s = String(iso || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null
  return Math.max(0, Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(s + 'T00:00:00Z')) / 86400000))
}

/** "Airbnb", "VRBO", or "the channel" when the claim does not say. */
export function channelName(ch: string | null | undefined): string {
  const c = String(ch || '').trim()
  if (!c) return 'the channel'
  if (/airbnb/i.test(c)) return 'Airbnb'
  if (/vrbo|homeaway|expedia/i.test(c)) return /expedia/i.test(c) ? 'Expedia' : 'VRBO'
  if (/booking/i.test(c)) return 'Booking.com'
  return c
}

export const CHASE_AFTER_DAYS = 7

/** True when the claim has items and at least one has no receipt on file (Jon's real-invoices rule, after Airbnb's final warning). */
export function lacksReceipt(items: { receipt_url?: string | null }[] | null | undefined): boolean {
  const list = Array.isArray(items) ? items : []
  return list.length > 0 && list.some(i => !String(i.receipt_url || '').trim())
}

const dayWord = (n: number) => n + (n === 1 ? ' day' : ' days')
const shortDate = (ymd: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd)
  if (!m) return ymd
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1] + ' ' + Number(m[3])
}

export type NextLine = { text: string; tone: 'rose' | 'amber' | 'slate' }

/**
 * The one line under every claim. Rules from the PR 6 spec:
 *  submitted + quiet over 7 days → "Chase Airbnb, last touch N days ago"
 *  decided → "Record the payout or close it"
 *  settle with nobody waiting → "Settle or close"
 * deadline_on is the channel's FILING cutoff, so it only speaks on claims not filed yet.
 */
export function nextFor(c: Claim, today: string, missing?: string | null): NextLine {
  const noReceipt = lacksReceipt(c.items)
  const sec = sectionOf(c)
  const ch = channelName(c.channel)
  const quiet = daysSince(c.updated_at || c.submitted_on || c.created_at, today)
  const touch = quiet === null ? '' : ', last touch ' + (quiet === 0 ? 'today' : dayWord(quiet) + ' ago')
  const fileBy = String(c.deadline_on || '').slice(0, 10)
  const filePassed = /^\d{4}-\d{2}-\d{2}$/.test(fileBy) && fileBy < today
  const passed: NextLine = { text: 'Filing deadline (' + shortDate(fileBy) + ') passed: close it, or file only if the channel still accepts it', tone: 'rose' }
  switch (sec) {
    case 'new':
      if (filePassed) return passed
      if (noReceipt && missing === 'damage photos') return { text: 'Add photos and the real invoice, then send it for approval', tone: 'amber' }
      if (noReceipt) return { text: 'Add the real invoice and proof we paid it, then send it for approval', tone: 'amber' }
      if (missing === 'the guest call') return { text: 'Call the guest, then send it for approval', tone: 'amber' }
      return { text: missing ? 'Add ' + missing + ', then send it for approval' : 'Send it for approval', tone: 'amber' }
    case 'pending':
      if (filePassed) return passed
      if (String(c.stage) === 'review') return { text: 'Check the invoice and payment proof match, then approve filing or send it back', tone: 'amber' }
      return { text: 'File with ' + ch + (fileBy ? ' by ' + shortDate(fileBy) : ''), tone: 'amber' }
    case 'submitted':
      if (c.waiting_on === 'guest') return { text: 'Waiting on the guest' + touch, tone: quiet !== null && quiet > CHASE_AFTER_DAYS ? 'amber' : 'slate' }
      if (quiet !== null && quiet > CHASE_AFTER_DAYS) return { text: 'Chase ' + ch + touch, tone: 'amber' }
      return { text: 'Waiting on ' + ch + touch, tone: 'slate' }
    case 'decided':
      return { text: 'Record the payout or close it', tone: 'amber' }
    case 'settle':
      if (c.waiting_on === 'channel' && !(Number(c.amount_paid) > 0)) {
        return quiet !== null && quiet > CHASE_AFTER_DAYS ? { text: 'Chase ' + ch + ' for the payout' + touch, tone: 'amber' } : { text: 'Waiting on ' + ch + ' to pay' + touch, tone: 'slate' }
      }
      if (c.payment_verified !== true) return { text: 'Check the money landed, then close', tone: 'amber' }
      if (c.owner_adjusted !== true) return { text: 'Adjust the owner statement, then close', tone: 'amber' }
      return { text: 'Settle or close', tone: 'amber' }
    case 'denied':
      return { text: 'Close it out: ' + (c.outcome === 'denied' ? 'denied, nothing received' : 'nothing to collect'), tone: 'slate' }
    default:
      return { text: '', tone: 'slate' }
  }
}

// ── THE SUMMARY ON TOP ──────────────────────────────────────────────────────────────────────────
export type ClaimFacts = {
  open: number
  /** decided or settling with nobody waiting: likely closable */
  closable: number
  /** filed and waiting on the channel (submitted, or settle waiting on the payout) */
  waitingChannel: number
  /** days since the oldest of those was touched */
  oldestWaitDays: number
  /** waiting over CHASE_AFTER_DAYS */
  toChase: number
  /** not filed yet */
  unfiled: number
  /** HK damage reports to review */
  hkToReview: number
}
export function summaryFacts(list: Claim[], today: string, hkToReview = 0): ClaimFacts {
  let open = 0, closable = 0, waitingChannel = 0, oldestWaitDays = 0, toChase = 0, unfiled = 0
  for (const c of list) {
    const s = sectionOf(c)
    if (s === 'closed') continue
    open++
    const quiet = daysSince(c.updated_at || c.submitted_on || c.created_at, today) ?? 0
    const waiting = s === 'submitted' || (s === 'settle' && c.waiting_on === 'channel' && !(Number(c.amount_paid) > 0))
    if (waiting) { waitingChannel++; if (quiet > oldestWaitDays) oldestWaitDays = quiet; if (quiet > CHASE_AFTER_DAYS) toChase++ }
    else if (s === 'decided' || s === 'settle' || s === 'denied') closable++
    if (s === 'new' || s === 'pending') unfiled++
  }
  return { open, closable, waitingChannel, oldestWaitDays, toChase, unfiled, hkToReview }
}
const cl = (n: number) => n + (n === 1 ? ' claim' : ' claims')
export function plainSummary(f: ClaimFacts): string {
  if (!f.open) return f.hkToReview ? 'No open claims. ' + f.hkToReview + ' housekeeping damage ' + (f.hkToReview === 1 ? 'report is' : 'reports are') + ' waiting for review.' : 'No open claims.'
  const out: string[] = []
  if (f.closable) out.push(cl(f.closable) + ' ' + (f.closable === 1 ? 'has' : 'have') + " the channel's answer and no open step: likely ready to close.")
  if (f.waitingChannel) out.push(f.waitingChannel + ' ' + (f.waitingChannel === 1 ? 'is' : 'are') + ' waiting on the channel, the oldest untouched for ' + dayWord(f.oldestWaitDays) + (f.toChase ? ' (' + f.toChase + ' to chase).' : '.'))
  out.push(f.unfiled ? cl(f.unfiled) + ' still to file.' : 'Nothing is waiting to be filed.')
  if (f.hkToReview) out.push(f.hkToReview + ' housekeeping damage ' + (f.hkToReview === 1 ? 'report' : 'reports') + ' to review.')
  return out.join(' ')
}
/** Only numbers the facts carry, nothing harsh, short. */
export function summaryOk(text: string, f: ClaimFacts): boolean {
  const t = String(text || '').trim()
  if (!t || t.length > 480) return false
  if (/\b(fail|failed|terrible|awful|lazy|neglect\w*|blame\w*)\b/i.test(t)) return false
  const allowed = new Set(Object.values(f).map(String).concat(['1', String(CHASE_AFTER_DAYS)]))
  for (const n of t.match(/\d+/g) || []) if (!allowed.has(n)) return false
  return true
}
