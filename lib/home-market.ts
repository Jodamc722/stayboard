// WHO IS ONLY PICKED AUTOMATICALLY AT HOME.
//
// Jon, 2026-12-23: the Broward maintenance lead kept turning up on tasks in Miami and West Palm Beach.
// He comes off those from now on "unless we manually assign it to him".
//
// So this is a rule about LIGHTHOUSE'S OWN CHOICES, never about a person's. A coordinator can still put
// anybody on any task, and nothing here takes an assignee off one. (lib/never-assign is the other kind
// of rule: that list refuses manual assignment too, and applies everywhere.)
//
// No imports on purpose, so the test runs this very module.

/** Breezeway names → the markets (lib/segments) where Lighthouse may pick them by itself. */
export const HOME_MARKETS: { who: RegExp; markets: string[] }[] = [
  { who: /^gehron\b/i, markets: ['Broward'] },
]

/**
 * May Lighthouse pick this person by itself for a task in this market? People with no home market: always.
 * An unknown market (null) never blocks: we do not guess where a home is.
 */
export function autoPickOk(name: unknown, market: string | null | undefined): boolean {
  if (!market) return true
  const n = String(name ?? '').replace(/\s+/g, ' ').trim()
  const rule = HOME_MARKETS.find(r => r.who.test(n))
  return !rule || rule.markets.indexOf(market) >= 0
}
