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

/** Breezeway text that leaves by email (the accounting CSV): door codes masked, stored-text scrub applied (Vic, PR 668). */
export const maskOut = (v: unknown) => noCodes(cleanText(String(v == null ? '' : v)) || '')
