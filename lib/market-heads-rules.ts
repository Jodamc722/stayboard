// MARKET HEADS (Jon, 2026-12-17: "I want to also build a Dashboard for each market head that Ops manager will be able
// to use to schedule, to plan and to review briefs"; then "Yoslenis Miami, Guillermo over Broward and North, and Oscar
// is floater for both markets"). Pure, so plain node can test it (lib/__tests__/market-heads.test.mjs).
// app_settings `market_heads` = { [email]: ['Miami' | 'Broward' | 'North', …] } overrides the default below.
export type DeskMarket = 'Miami' | 'Broward' | 'North'
export const DESK_MARKETS: DeskMarket[] = ['Miami', 'Broward', 'North']
export const MARKET_HEADS_KEY = 'market_heads'
export const DEFAULT_MARKET_HEADS: Record<string, DeskMarket[]> = {
  'rhyosenis575@gmail.com': ['Miami'],                                  // Yoslenis
  'guillermo.stayhospitality@gmail.com': ['Broward', 'North'],          // Guillermo
  'oscararciniegasu@gmail.com': ['Miami', 'Broward', 'North'],          // Oscar, floater
}
/** The brief that goes with each market. */
export const MARKET_PLAN: Record<DeskMarket, 'miami' | 'broward' | 'north'> = { Miami: 'miami', Broward: 'broward', North: 'north' }
export const marketLabel = (m: DeskMarket) => (m === 'North' ? 'North (Palm Beach)' : m)

export function cleanHeads(v: unknown): Record<string, DeskMarket[]> {
  const out: Record<string, DeskMarket[]> = {}
  if (!v || typeof v !== 'object') return { ...DEFAULT_MARKET_HEADS }
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    const email = String(k).trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+$/.test(email) || !Array.isArray(list)) continue
    const ms = DESK_MARKETS.filter(m => (list as unknown[]).includes(m))
    if (ms.length) out[email] = ms
  }
  return Object.keys(out).length ? out : { ...DEFAULT_MARKET_HEADS }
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
