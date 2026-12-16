// VENDOR STATUS AND MARKET (Jon, 2026-12-16: "a section in Lighthouse: a list of vendors we can contact
// in the market areas, but separated as 'never used / never contacted' vs vendors that are approved and
// used, to delineate vendors that are approved and used versus vendors we just filled in so our team has
// people to contact"). Pure, so plain node can test it (lib/__tests__/vendor-status.test.mjs).
//
// THREE STATUSES, one question each: can I send them to a unit?
//   approved       Approved & used. We have used them (work on record, a favorite, or tagged Ours).
//   contacted      Contacted, awaiting reply. We reached out; they have not done a job for us yet.
//   not_contacted  Not contacted / never used. Listed for reference only, not vetted.
//
// ONE MARKET per vendor for the list: Palm Beach, Broward or Miami-Dade (null = Unassigned). This is the
// group the vendor sits under on the Local vendor list. The older multi-market tags (lib/vendor-tags-rules,
// "you can tag multiple markets") are left as they are; they still drive the market filter on All vendors.
//
// BEFORE AND AFTER MIGRATION 241. The columns `vendors.status` and `vendors.market` come from
// supabase/migrations/241_vendor_status_market.sql. Until it is run, both are missing and everything here
// DERIVES them from what is already known, with the same rules the migration's backfill uses. After it is
// run, a saved value wins and the derivation only fills a null.
export const VENDOR_STATUSES = ['approved', 'contacted', 'not_contacted'] as const
export type VendorStatus = typeof VENDOR_STATUSES[number]
export const STATUS_LABEL: Record<VendorStatus, string> = {
  approved: 'Approved & used',
  contacted: 'Contacted, awaiting reply',
  not_contacted: 'Not contacted / never used',
}
export const STATUS_SHORT: Record<VendorStatus, string> = { approved: 'Approved', contacted: 'Contacted', not_contacted: 'Not contacted' }
export const STATUS_TITLE: Record<VendorStatus, string> = {
  approved: 'We have used them and would send them again',
  contacted: 'We reached out; no job with them yet',
  not_contacted: 'Listed for reference only, not vetted',
}

/** The market values the column holds, in the order the list shows them. */
export const VENDOR_MARKETS = ['Palm Beach', 'Broward', 'Miami-Dade'] as const
export type VendorMarket = typeof VENDOR_MARKETS[number]
export const UNASSIGNED = 'Unassigned'

const fold = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function cleanStatus(v: unknown): VendorStatus | '' {
  const s = fold(v).trim().replace(/[\s-]+/g, '_')
  return (VENDOR_STATUSES as readonly string[]).indexOf(s) >= 0 ? (s as VendorStatus) : ''
}

/** "Miami-Dade", "miami", "palm-beach" (the tag keys) and "Palm Beach" all read as one of the three. */
export function cleanMarket(v: unknown): VendorMarket | '' {
  const s = fold(v).replace(/[^a-z]+/g, ' ').trim()
  if (!s) return ''
  if (s === 'palm beach') return 'Palm Beach'
  if (s === 'broward') return 'Broward'
  if (s === 'miami dade' || s === 'miami') return 'Miami-Dade'
  return ''
}

/**
 * The words that put an area line in a market. The migration's backfill carries the SAME list (the test
 * checks every word here appears in the SQL). Jon's towns first, then the neighbours and our buildings.
 * Matched as whole words on a line folded to lower-case letters and digits.
 */
export const MARKET_WORDS: Record<VendorMarket, string[]> = {
  'Palm Beach': ['lake worth', 'lantana', 'west palm', 'boynton', 'palm springs', 'greenacres', 'palm beach', 'riviera beach', 'delray', 'boca raton', 'jupiter', 'capri', 'lucerne', 'amrit'],
  Broward: ['fort lauderdale', 'ft lauderdale', 'lauderdale', 'hollywood', 'pompano', 'broward', 'davie', 'plantation', 'coral springs', 'oakland park', 'deerfield', 'lauderhill', 'tamarac', 'sunrise', 'salato', 'rustic'],
  'Miami-Dade': ['miami', 'dade', 'brickell', 'wynwood', 'doral', 'coral gables', 'coconut grove', 'edgewater', 'elser', 'arya', '17 west'],
}

const pad = (s: unknown) => ' ' + fold(s).replace(/[^a-z0-9]+/g, ' ').trim() + ' '

/**
 * The market a line of text names FIRST. "Miami / Palm Beach" is Miami-Dade (the first one said is
 * where they are based); "South Florida (serves Lake Worth, Lantana)" is Palm Beach; "" is none.
 */
export function marketOfText(text: unknown): VendorMarket | '' {
  const t = pad(text)
  if (!t.trim()) return ''
  let best: VendorMarket | '' = '', at = Infinity
  for (const m of VENDOR_MARKETS) {
    for (const w of MARKET_WORDS[m]) {
      const i = t.indexOf(' ' + w + ' ')
      if (i >= 0 && i < at) { at = i; best = m }
    }
  }
  return best
}

export type StatusInput = {
  status?: unknown; regular?: boolean | null; worked?: boolean | null
  use?: string | null; notes?: string | null
}

/** The notes say we reached out, and not "Not contacted": "Contacted Dec 16, 2026 by email; awaiting reply". */
export function notesSayContacted(notes: unknown): boolean {
  const n = fold(notes)
  if (/\b(not|never) contacted\b/.test(n)) return false
  return /\bcontacted (on )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(n)
}

/**
 * A vendor's status. A saved status wins. Otherwise: used by us (work on record, a favorite, or tagged
 * Ours) is Approved; notes that say we contacted them is Contacted; everything else is Not contacted.
 */
export function deriveStatus(v: StatusInput): VendorStatus {
  const saved = cleanStatus(v.status)
  if (saved) return saved
  if (v.regular || v.worked || v.use === 'ours') return 'approved'
  if (notesSayContacted(v.notes)) return 'contacted'
  return 'not_contacted'
}

export type MarketInput = { market?: unknown; address?: string | null; buildings?: string[] | null; notes?: string | null; tagMarkets?: string[] | null }

/**
 * A vendor's market. A saved market wins. Otherwise the area line, then the buildings, then the notes,
 * then a single market saved in the older tags. Null when nothing says (the Unassigned group).
 */
export function deriveMarket(v: MarketInput): VendorMarket | null {
  const saved = cleanMarket(v.market)
  if (saved) return saved
  const fromText = marketOfText(v.address) || marketOfText((v.buildings || []).join(' / ')) || marketOfText(v.notes)
  if (fromText) return fromText
  const tags = (v.tagMarkets || []).map(cleanMarket).filter(Boolean)
  return tags.length === 1 ? (tags[0] as VendorMarket) : null
}

/** The older Ours/New tag that matches a status, so Eve and the pickers agree with the list. */
export const useForStatus = (s: VendorStatus): 'ours' | 'new' => (s === 'approved' ? 'ours' : 'new')

export type Groupable = { key: string; label: string; status?: string | null; market?: string | null; trade?: string | null; regular?: boolean }
export type MarketGroup<T> = { market: string; groups: { status: VendorStatus; vendors: T[] }[]; n: number }

/**
 * The Local vendor list: Palm Beach, Broward, Miami-Dade, then Unassigned; inside each, Approved first,
 * then Contacted, then Not contacted. Favorites first inside a group, then by name. A market with nobody
 * in it is left out; a status group with nobody in it is kept (empty), so the three headings always read
 * the same way.
 */
export function groupByMarket<T extends Groupable>(vendors: T[]): MarketGroup<T>[] {
  const order = (VENDOR_MARKETS as readonly string[]).concat(UNASSIGNED)
  const out: MarketGroup<T>[] = []
  for (const m of order) {
    const here = vendors.filter(v => (cleanMarket(v.market) || UNASSIGNED) === m)
    if (!here.length) continue
    const groups = VENDOR_STATUSES.map(s => ({
      status: s,
      vendors: here.filter(v => (cleanStatus(v.status) || 'not_contacted') === s)
        .sort((a, b) => Number(!!b.regular) - Number(!!a.regular) || a.label.localeCompare(b.label)),
    }))
    out.push({ market: m, groups, n: here.length })
  }
  return out
}
