// CARRY-OVER AND MARKETS for the billables (Jon, 2027-01-01). Pure: node tests it.
//   · A send to accounting records its billed line ids (billing_sent[month].ids). A finished job from a SENT month that
//     bills under today's rules and was not on that send carries onto the first unsent month after it.
//   · A month sent before ids were recorded carries nothing automatically (it is audited by hand), and nothing before
//     CARRY_FLOOR ever carries. A carried job brings only its typed-in labor: its cost and supply lines were sent
//     separately, so they never carry (Jon 1-1: no owner is ever billed twice).
//   · Markets: Broward (North folds in, the same team reviews it) and Miami.

export const BILLING_SENT_KEY = 'billing_sent'
export const CARRY_LOOKBACK = 6
/** Nothing before this month ever carries (Penny 1-1: July and October went out by email with no recorded ids). */
export const CARRY_FLOOR = '2026-11'
const isMonth = (m: unknown) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m)
export const nextMonthOf = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return m === 12 ? (y + 1) + '-01' : y + '-' + String(m + 1).padStart(2, '0')
}
/** The first month after `from` that has not been sent. */
export function landingMonth(from: string, sent: Record<string, any>): string {
  let m = nextMonthOf(from)
  for (let i = 0; i < 36 && sent && sent[m]; i++) m = nextMonthOf(m)
  return m
}
/** The sent months (with recorded ids) whose missed jobs land on `month`. A sent month itself takes none. */
export function carryTargets(sent: Record<string, any>, month: string): string[] {
  if (!isMonth(month) || !sent || sent[month]) return []
  return Object.keys(sent).filter(isMonth).filter(m => m >= CARRY_FLOOR && m < month && Array.isArray(sent[m]?.ids))
    .filter(m => landingMonth(m, sent) === month).sort().slice(-CARRY_LOOKBACK)
}
/** Every task id that has been on any send. */
export function sentIdsOf(sent: Record<string, any>): Set<string> {
  const out = new Set<string>()
  for (const m of Object.keys(sent || {})) {
    const ids = sent[m]?.ids
    if (Array.isArray(ids)) for (const x of ids) if (/^\d{1,15}$/.test(String(x))) out.add(String(x))
  }
  return out
}
/** Ids for a send stamp: billed lines only, digits, deduped. */
export function stampIds(tasks: { id: string; billedAmount: number }[]): string[] {
  return Array.from(new Set(tasks.filter(t => t.billedAmount > 0).map(t => String(t.id)).filter(x => /^\d{1,15}$/.test(x))))
}
export type BillingMarket = 'Broward' | 'Miami'
export function billingMarketOf(m: string | null | undefined): BillingMarket | null {
  if (m === 'Broward' || m === 'North') return 'Broward'
  if (m === 'Miami') return 'Miami'
  return null
}
/** ?market= on the billables page: Broward / Miami (any case), else null (all). */
export function readMarketParam(v: unknown): BillingMarket | null {
  const s = String(v || '').trim().toLowerCase()
  return s === 'broward' ? 'Broward' : s === 'miami' ? 'Miami' : null
}
