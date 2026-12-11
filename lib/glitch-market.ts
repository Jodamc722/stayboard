// WHICH MARKET A GUEST ISSUE BELONGS TO (Team Briefs audit, 2026-12-10): the day sheet dropped each
// glitch's listing id, so every market's Field Run showed every market's issues (Broward listed Miami
// units). A glitch with a listing id follows that listing; one without is matched by its unit name to a
// listing, then by the name's building. One that still can't be placed stays only on the all-markets view.
// Pure, so it is tested (lib/__tests__/glitch-market.test.mjs).
export type GlitchLike = { listing_id?: string | number | null; unit?: string | null }
export type ListingLike = { name: string; market: string }

const norm = (s: any) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function glitchMarket(g: GlitchLike, lmap: Record<string, ListingLike>): string | null {
  const lid = g.listing_id != null ? String(g.listing_id) : ''
  if (lid && lmap[lid]) return lmap[lid].market
  const u = norm(g.unit)
  if (!u) return null
  for (const id of Object.keys(lmap)) if (norm(lmap[id].name) === u) return lmap[id].market
  // The building is the name before the unit number ("Arya 1705/2" → "arya"): match it to a listing of that building.
  const bld = u.replace(/\s*\d.*$/, '').trim()
  if (bld) {
    const hits = new Set<string>()
    for (const id of Object.keys(lmap)) if (norm(lmap[id].name).replace(/\s*\d.*$/, '').trim() === bld) hits.add(lmap[id].market)
    if (hits.size === 1) return Array.from(hits)[0]
    if (hits.size > 1) return null
  }
  return null
}

export function glitchInMarket(g: GlitchLike, marketQ: string, lmap: Record<string, ListingLike>): boolean {
  if (marketQ === 'all') return true
  return glitchMarket(g, lmap) === marketQ
}
