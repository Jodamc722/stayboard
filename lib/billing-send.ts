// WHAT GOES ON THE OWNER'S BILLABLES (Jon, 2026-12-30: "even if I don't approve it, it shows up on the
// billable. The approval should just be confirming that I've audited it … charge the owner for the work
// and reimburse it later").
//
// The statement set is every FINISHED line that is not excluded, bills more than $0 and, under the simple
// rules (2026-12-15), sits in Ready. Needs team and Not billed stay home, as before. The GM's sign-off
// (review_state 'gm_approved') no longer gates anything: it only marks the line "Audited by GM".
// Pure (only the text maskers), so node tests it and the browser can use it.

import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { stripContacts } from './gm-safety-rules'

export type SendTask = {
  excluded: boolean
  billedAmount: number
  status: string
  finishedAt: string | null
  overrideAmount: number | null
  reviewState: string
  gmBy?: string | null
  rule: { bucket: string } | null
}

/** Finished in Breezeway (the same test as the board's "completed only"), or priced by hand. */
export const isFinished = (t: Pick<SendTask, 'status' | 'finishedAt' | 'overrideAmount'>) =>
  /complet|close|approv|finish/i.test(String(t.status || '')) || !!t.finishedAt || t.overrideAmount != null

/** Goes on the owner's billables, audited or not. */
export const onStatement = (t: SendTask) =>
  !t.excluded && t.billedAmount > 0 && (!t.rule || t.rule.bucket === 'ready') && isFinished(t)

/** The GM has looked at it. An automatic $0 sign-off never reaches a statement, so it never shows here. */
export const isAudited = (t: Pick<SendTask, 'reviewState'>) => t.reviewState === 'gm_approved'

export const auditedLabel = (t: Pick<SendTask, 'reviewState'>) => isAudited(t) ? 'yes' : 'no'

/** The send's counts: what goes, and how much of it the GM has audited. */
export function statementCounts<T extends SendTask>(tasks: T[]) {
  const lines = tasks.filter(onStatement)
  const audited = lines.filter(isAudited)
  const r2 = (n: number) => Math.round(n * 100) / 100
  return {
    lines,
    total: r2(lines.reduce((s, t) => s + t.billedAmount, 0)),
    audited: audited.length,
    auditedAmt: r2(audited.reduce((s, t) => s + t.billedAmount, 0)),
    notAudited: lines.length - audited.length,
    notAuditedAmt: r2(lines.reduce((s, t) => s + (isAudited(t) ? 0 : t.billedAmount), 0)),
  }
}

// ── REIMBURSE (Jon, 2026-12-30: "charge the owner for the work and reimburse it later") ─────────────────
// A wrong charge is never edited out of a month that has gone to accounting. It comes back as a credit:
// a negative line on the owner's first month AFTER the line's month that has not been sent yet.

/** app_settings key holding every credit (an array of BillingCredit). */
export const BILLING_CREDITS_KEY = 'billing_credits'

export type BillingCredit = {
  id: string
  taskId: string
  ownerId: string | null
  ownerName: string
  unit: string
  title: string
  fromMonth: string        // the month the charge was billed in
  toMonth: string          // the month the credit lands on
  amount: number           // positive; shown and summed as a minus
  reason: string
  by: string
  at: string
}

export const nextMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** The first month after `fromMonth` that has not gone to accounting. */
export function creditMonth(fromMonth: string, sent: Record<string, unknown>): string {
  let m = nextMonth(fromMonth)
  for (let i = 0; i < 36 && sent && sent[m]; i++) m = nextMonth(m)
  return m
}

/** Why this credit can't be made ('' = it can). Credits already on the line count against the charge. */
export function creditProblem(t: SendTask | null, fromMonth: string, amount: number, reason: string, sent: Record<string, unknown>, already: number): string {
  if (!/^\d{4}-\d{2}$/.test(fromMonth)) return 'Pick the month the charge was billed in.'
  if (!t) return 'That job is not in that month.'
  if (!onStatement(t)) return 'That job is not on the billables, so there is nothing to credit.'
  if (!isAudited(t) && !(sent && sent[fromMonth])) return 'Only an audited or sent job can be credited. Change the price instead.'
  if (!(amount > 0)) return 'The credit must be more than $0.'
  if (Math.round((amount + already) * 100) > Math.round(t.billedAmount * 100)) return 'That is more than what is left of the charge (' + (Math.round((t.billedAmount - already) * 100) / 100).toFixed(2) + ').'
  if (String(reason || '').trim().length < 3) return 'Say why, in a few words.'
  return ''
}

/** The credits that land on a month, for one owner or all. */
export const creditsFor = (credits: BillingCredit[], month: string, ownerId?: string) =>
  (credits || []).filter(c => c.toMonth === month && (!ownerId || String(c.ownerId || '') === ownerId))
/** Breezeway text that leaves by email (the accounting CSV): door codes masked, stored-text scrub applied (Vic, PR 668). */
export const maskOut = (v: unknown) => noCodes(cleanText(String(v == null ? '' : v)) || '')

/** Text that goes on an owner's statement (a credit's reason and title): codes masked, phones and emails out (Vic, PR 669). */
export const ownerText = (v: unknown, max = 200) => stripContacts(maskOut(v)).replace(/\s+/g, ' ').trim().slice(0, max)
