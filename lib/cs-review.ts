// CUSTOMER SERVICE REVIEW OF CLAIMS AND GLITCHES (Jon via the Customer Service Manager, 2026-12-09: "you are the
// head... involved in the glitches, you can share brief in the claim or glitch, you can flag or deny and have a chat
// feature in the process"; then "the team can override her but she should make suggestions").
//
// Customer Service writes a brief and a SUGGESTION (OK / Flag / Deny) on every claim and glitch (table cs_reviews,
// migration 197). The suggestion never decides anything on its own:
//   · a claim whose suggestion is Flag or Deny asks for an override before it moves to Submitted (a soft gate:
//     any teammate who can edit claims overrides it with a one-line reason, logged in history and in the chat);
//   · a glitch refund logged while the suggestion is Flag or Deny goes to the existing manager sign-off.
// Pure, no imports, so the client panel, the routes and the plain-node tests agree.

export type CsEntity = 'claim' | 'glitch'
export type CsVerdict = 'open' | 'ok' | 'flagged' | 'denied'

export const CS_VERDICTS: { key: CsVerdict; label: string; tone: string }[] = [
  { key: 'open', label: 'Not reviewed yet', tone: 'slate' },
  { key: 'ok', label: 'CS suggests: OK', tone: 'emerald' },
  { key: 'flagged', label: 'CS suggests: Flag', tone: 'amber' },
  { key: 'denied', label: 'CS suggests: Deny', tone: 'rose' },
]
export const CS_VERDICT_LABEL: Record<string, string> = CS_VERDICTS.reduce((m, v) => { m[v.key] = v.label; return m }, {} as Record<string, string>)
export const isCsVerdict = (v: unknown): v is CsVerdict => v === 'open' || v === 'ok' || v === 'flagged' || v === 'denied'
/** Which queue rows a signed-in teammate may see: claims with view on Claims, glitches with view on Glitches. */
export function csQueueKinds(claims: boolean, glitches: boolean): CsEntity[] {
  return [...(claims ? ['claim' as CsEntity] : []), ...(glitches ? ['glitch' as CsEntity] : [])]
}
export const isCsEntity = (v: unknown): v is CsEntity => v === 'claim' || v === 'glitch'

/** The claim checklist Customer Service fills in. Values: true (met), false (not met), null (not checked). */
export const CS_CLAIM_CHECKS: { key: string; label: string }[] = [
  { key: 'invoice', label: 'Real vendor invoice' },
  { key: 'payment_proof', label: 'Matching payment proof' },
  { key: 'dated_photos', label: 'Dated photos' },
  { key: 'guest_contacted', label: 'Guest contacted in the Resolution Center' },
  { key: 'proportion', label: 'Amount in proportion to the stay' },
]
const CHECK_KEYS = new Set(CS_CLAIM_CHECKS.map(c => c.key))

/** A checklist as stored: known keys only, each true, false or null. */
export function cleanChecklist(v: unknown): Record<string, boolean | null> {
  const out: Record<string, boolean | null> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (!CHECK_KEYS.has(k)) continue
    out[k] = x === true ? true : x === false ? false : null
  }
  return out
}

/** Reasons as stored: short lines, at most 8. */
export function cleanReasons(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? [v] : []
  return list.map(x => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 8)
}

export type CsReview = {
  entity_type: CsEntity; entity_id: string; brief: string | null; verdict: CsVerdict; reasons: string[]
  checklist: Record<string, boolean | null>; reviewed_by: string | null; reviewed_at: string | null
  decided_by: string | null; decided_at: string | null; decision: string | null; decision_note: string | null
}

/** Does the suggestion hold this up until someone overrides it? Flag or Deny, with no override yet. */
export function csHolds(r: Pick<CsReview, 'verdict' | 'decision'> | null | undefined): boolean {
  if (!r) return false
  return (r.verdict === 'flagged' || r.verdict === 'denied') && r.decision !== 'overridden'
}

/**
 * What asks for an override before a claim moves to Submitted. Shaped like lib/claims gatesFor so the claim page
 * shows it in the same list. `requireReceipts` is the app setting cs_claims_require_receipts (off until Jon turns it
 * on: almost no claim item carries a receipt today, so it would hold up nearly every claim).
 */
export function csClaimGates(r: Pick<CsReview, 'verdict' | 'decision' | 'reasons'> | null | undefined, items: { receipt_url?: string | null }[], requireReceipts: boolean): { key: string; label: string; ok: boolean; detail?: string }[] {
  const out: { key: string; label: string; ok: boolean; detail?: string }[] = []
  const overridden = !!r && r.decision === 'overridden'
  if (csHolds(r)) {
    out.push({ key: 'cs', label: CS_VERDICT_LABEL[r!.verdict] + (r!.reasons?.length ? ': ' + r!.reasons.join('; ') : ''), ok: false,
      detail: 'Customer Service suggests not filing as is. Override it in the CS review panel at the top with a one-line reason.' })
  }
  if (requireReceipts && !overridden) {
    const missing = (Array.isArray(items) ? items : []).filter(i => !String(i?.receipt_url || '').trim()).length
    if (missing) out.push({ key: 'cs-receipts', label: 'Every item has a receipt', ok: false,
      detail: missing + ' item(s) with no receipt. Add them, or override in the CS review panel with a one-line reason.' })
  }
  return out
}

/** The line written to history and to the chat when a teammate overrides the suggestion. */
/**
 * A STAY MANAGER SIGNS OFF BEFORE FILING (Jon 12-11, claims standard after Airbnb's final warning). Someone outside
 * Stay (the outsourced CCS team) cannot move a claim to Submitted unless a Stay person approved it: a Stay login
 * moved it to Ready since it last went back to Draft or Review, and nobody outside Stay changed the items or the
 * amount after that (history 'items_changed'). A Stay login filing it is its own sign-off. `stay`
 * says who counts (the stay-hospitality.com domain and the owner logins). `force` does not skip this.
 */
export function staySignoff(mover: string, history: any[] | null | undefined, stay: (email: string) => boolean, changingNow = false): { ok: boolean; by?: string } {
  if (stay(String(mover || '').toLowerCase())) return { ok: true, by: String(mover || '').toLowerCase() }
  // The same request changes the amount or items while filing: no earlier sign-off covers the new numbers.
  if (changingNow) return { ok: false }
  const h = Array.isArray(history) ? history : []
  for (let i = h.length - 1; i >= 0; i--) {
    const e = h[i] || {}
    // Items or the amount changed after Ready by someone outside Stay: the earlier sign-off no longer covers it.
    if (e.action === 'items_changed' && !stay(String(e.by || '').toLowerCase())) break
    if (e.action !== 'stage') continue
    if (e.to === 'ready' && stay(String(e.by || '').toLowerCase())) return { ok: true, by: String(e.by).toLowerCase() }
    if (e.to === 'draft' || e.to === 'review') break
  }
  return { ok: false }
}
export const isStayLogin = (email: string, owners: string[] = []) => /@stay-hospitality\.com$/i.test(String(email || '').trim()) || owners.includes(String(email || '').trim().toLowerCase())

export function overrideLine(verdict: string, reason: string): string {
  return 'Overrode ' + (CS_VERDICT_LABEL[verdict] || 'the CS suggestion') + '. Reason: ' + String(reason || '').trim()
}
