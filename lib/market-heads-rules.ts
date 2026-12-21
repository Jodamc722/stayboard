// MARKET HEADS (Jon, 2026-12-17: "I want to also build a Dashboard for each market head that Ops manager will be able
// to use to schedule, to plan and to review briefs"; then "Yoslenis Miami, Guillermo over Broward and North, and Oscar
// is floater for both markets"). Pure, so plain node can test it (lib/__tests__/market-heads.test.mjs).
// app_settings `market_heads` = { [email]: ['Miami' | 'Broward' | 'North', …] } or { [email]: { markets: […], name: 'First' } }.
// Who the heads are lives ONLY in that setting (Vic 12-17: the repo is public, so no staff emails or names in code).
export type DeskMarket = 'Miami' | 'Broward' | 'North'
export const DESK_MARKETS: DeskMarket[] = ['Miami', 'Broward', 'North']
export const MARKET_HEADS_KEY = 'market_heads'
export const DEFAULT_MARKET_HEADS: Record<string, DeskMarket[]> = {}
/** The brief that goes with each market. */
export const MARKET_PLAN: Record<DeskMarket, 'miami' | 'broward' | 'north'> = { Miami: 'miami', Broward: 'broward', North: 'north' }
export const marketLabel = (m: DeskMarket) => (m === 'North' ? 'North (Palm Beach)' : m)

const entriesOf = (v: unknown): [string, DeskMarket[], string][] => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return []
  const out: [string, DeskMarket[], string][] = []
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const email = String(k).trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) continue
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as any).markets) ? (raw as any).markets : null
    if (!list) continue
    const ms = DESK_MARKETS.filter(m => (list as unknown[]).includes(m))
    const name = raw && typeof raw === 'object' && !Array.isArray(raw) && typeof (raw as any).name === 'string' ? String((raw as any).name).trim().slice(0, 40) : ''
    if (ms.length) out.push([email, ms, name])
  }
  return out
}
export function cleanHeads(v: unknown): Record<string, DeskMarket[]> {
  const out: Record<string, DeskMarket[]> = {}
  for (const [e, ms] of entriesOf(v)) out[e] = ms
  return out
}
/** Display names from the same setting ({ markets, name }); a head without one shows as the start of their email. */
export function headNames(v: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [e, , n] of entriesOf(v)) if (n) out[e] = n
  return out
}
/** The markets this person runs. An admin (or anyone not on the list) sees every market. */
export function marketsFor(email: string | null | undefined, heads: Record<string, DeskMarket[]>, admin: boolean): { markets: DeskMarket[]; mine: boolean } {
  const e = String(email || '').trim().toLowerCase()
  const own = e && heads[e]
  if (own && own.length && !admin) return { markets: own, mine: true }
  return { markets: DESK_MARKETS.slice(), mine: !!(own && own.length) }
}
/** Who runs a market, for the header ("Guillermo · Oscar"). */
export function headsOf(m: DeskMarket, heads: Record<string, DeskMarket[]>, names: Record<string, string> = {}): string[] {
  return Object.entries(heads).filter(([, ms]) => ms.includes(m)).map(([e]) => names[e] || e.split('@')[0])
}
/** RETHINK (Jon 12-18 20:42Z: heads must see the KPI hours of their own market). True when this person is a market
 *  head for EVERY market in the scope. All markets (null scope) stays owner/admin only. */
export function headSeesKpi(email: string | null | undefined, heads: Record<string, DeskMarket[]>, scope: string[] | null): boolean {
  if (!scope || !scope.length) return false
  const own = heads[String(email || '').trim().toLowerCase()]
  return !!own && scope.every(m => (own as string[]).includes(m))
}
