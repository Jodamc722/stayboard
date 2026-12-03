// VENDOR TAGS (Jon, 2026-12-02: "our vendors should be tagged, also Lighthouse searched vendors should
// be flagged as new", "we should have a favorites and market selection for vendors, like a tag system",
// "new would mean never used"). Pure, so plain node can test it (lib/__tests__/vendor-tags.test.mjs).
//
// Three tags, each answering one question a person has before they dial:
//   OURS or NEW   have we used them. "Ours" is a vendor we use; "New" has never been used by us (found
//                 by a search, or offered to us). A vendor is one or the other, or not said yet.
//   MARKET        where they work: Miami, Broward, Palm Beach. More than one is allowed.
//   FAVORITE      the one we call first. This is the vendor's existing `regular` flag, so a favorite is
//                 also first in every vendor picker on projects, guest issues and work orders.
//
// Ours/New and the markets are kept in one setting (`vendor_tags`), by vendor key, so no table change
// is needed. A vendor with no market saved gets its market read off its area line ("Fort Lauderdale"
// is Broward) until somebody picks one.
export const VENDOR_TAGS_KEY = 'vendor_tags'

export const MARKETS = [
  { key: 'miami', label: 'Miami' },
  { key: 'broward', label: 'Broward' },
  { key: 'palm-beach', label: 'Palm Beach' },
] as const
export type MarketKey = typeof MARKETS[number]['key']
const MARKET_KEYS = MARKETS.map(m => m.key) as readonly string[]
export const marketLabel = (k: string): string => MARKETS.find(m => m.key === k)?.label || k

export type VendorUse = 'ours' | 'new' | ''
export const USE_LABEL: Record<string, string> = { ours: 'Ours', new: 'New' }
export const USE_TITLE: Record<string, string> = { ours: 'A vendor we use', new: 'Never used by us yet' }

/** What is saved for one vendor. `markets` absent means "not picked yet": read it off the area line. */
export type VendorTagRow = { use?: VendorUse; markets?: string[] }
export type VendorTagMap = Record<string, VendorTagRow>

const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Places and buildings that say which market an area line is in. Longest first inside each market does not matter: any hit counts. */
const MARKET_WORDS: Record<MarketKey, string[]> = {
  miami: ['miami', 'brickell', 'south beach', 'wynwood', 'edgewater', 'coconut grove', 'coral gables', 'doral', 'dade', 'elser', 'arya', '17 west', '17west', 'nomad', 'crosby', 'icon brickell'],
  broward: ['broward', 'fort lauderdale', 'ft lauderdale', 'lauderdale', 'pompano', 'davie', 'plantation', 'coral springs', 'oakland park', 'hollywood', 'deerfield', 'lauderhill', 'tamarac', 'sunrise', 'salato', 'eden', 'rustic', 'hendricks', 'pelican', 'botanica'],
  'palm-beach': ['palm beach', 'boynton', 'lake worth', 'riviera beach', 'delray', 'boca raton', 'jupiter', 'amrit', 'capri'],
}

/** The markets an area line names. "Fort Lauderdale / Miami" is Broward and Miami; "" is none. */
export function inferMarkets(area: unknown): string[] {
  const t = ' ' + fold(area).replace(/[^a-z0-9]+/g, ' ').trim() + ' '
  if (t.trim() === '') return []
  return MARKETS.map(m => m.key).filter(k => MARKET_WORDS[k].some(w => t.indexOf(' ' + w + ' ') >= 0))
}

const cleanMarkets = (v: unknown): string[] => {
  const out: string[] = []
  for (const x of Array.isArray(v) ? v : []) { const k = fold(x).trim().replace(/\s+/g, '-'); if (MARKET_KEYS.indexOf(k) >= 0 && out.indexOf(k) < 0) out.push(k) }
  // Always in the order a person reads them: Miami, Broward, Palm Beach.
  return MARKET_KEYS.filter(k => out.indexOf(k) >= 0)
}
export const cleanUse = (v: unknown): VendorUse => { const s = fold(v).trim(); return s === 'ours' || s === 'new' ? s : '' }

/** Whatever is in the setting, made safe to read. */
export function cleanTags(raw: unknown): VendorTagMap {
  const out: VendorTagMap = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const key of Object.keys(raw as any)) {
    const r = (raw as any)[key]
    if (!key || !r || typeof r !== 'object') continue
    const row: VendorTagRow = {}
    const use = cleanUse(r.use); if (use) row.use = use
    if (Array.isArray(r.markets)) row.markets = cleanMarkets(r.markets)
    if (row.use || row.markets) out[key] = row
  }
  return out
}

/** The tags one vendor shows: the saved ones, with the market read off the area when none is saved. */
export function tagsOf(map: VendorTagMap, key: string, area: unknown): { use: VendorUse; markets: string[] } {
  const r = map[key]
  return { use: r?.use || '', markets: r && Array.isArray(r.markets) ? r.markets.slice() : inferMarkets(area) }
}

/**
 * The map after one vendor's tags change. Only what was sent changes: `use` undefined leaves Ours/New
 * alone, `markets` undefined leaves the markets alone. Returns the SAME map when nothing changed, so
 * the caller can skip the write.
 */
export function withTags(map: VendorTagMap, key: string, patch: { use?: unknown; markets?: unknown }): VendorTagMap {
  if (!key) return map
  const cur = map[key] || {}
  const next: VendorTagRow = { ...cur }
  if (patch.use !== undefined) { const u = cleanUse(patch.use); if (u) next.use = u; else delete next.use }
  if (patch.markets !== undefined && Array.isArray(patch.markets)) next.markets = cleanMarkets(patch.markets)
  if (JSON.stringify(next) === JSON.stringify(cur)) return map
  const out = { ...map }
  if (next.use || next.markets) out[key] = next; else delete out[key]
  return out
}

/** Who comes first on a list: favorites, then ours, then not said, then new. Lower is earlier. */
export function tagRank(v: { regular?: boolean; use?: string | null }): number {
  return v.regular ? 0 : v.use === 'ours' ? 1 : v.use === 'new' ? 3 : 2
}
