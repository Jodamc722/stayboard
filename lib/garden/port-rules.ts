/** Pure rules for porting Guesty bookings into Cloudbeds (lib/garden/port.ts). */

/**
 * How much a rate adjustment moves the grand total per dollar (Adam 12-24, 6103: Cloudbeds also takes the tax off a
 * rate adjustment, so a $76.39 cut lowered the total by about $86). 1 + taxes / room revenue, from the reservation's
 * own balanceDetailed. Unknown or odd numbers give 1 (the old behaviour), and the read-back corrects the rest.
 */
export function settleFactor(subTotal: number, taxesFees: number): number {
  if (!Number.isFinite(subTotal) || !Number.isFinite(taxesFees) || subTotal <= 0 || taxesFees < 0) return 1
  const f = 1 + taxesFees / subTotal
  return f > 1.5 ? 1 : Math.round(f * 10000) / 10000
}

/**
 * The one read-back correction after the first adjustment (Vic, PR 627). k = how much the total moved per dollar of the
 * first cut, used only when it is believable (0.9-1.5), else the estimate f. A correction bigger than the original gap
 * is never posted: the folio needs a person's look instead.
 */
export function settleFix(x: { gap: number; cut: number; moved: number; after: number; payout: number; f: number }): { fix: number } | { needsLook: true } {
  const kRaw = Math.abs(x.cut) >= 0.01 ? x.moved / x.cut : NaN
  const k = Number.isFinite(kRaw) && kRaw >= 0.9 && kRaw <= 1.5 ? kRaw : x.f
  const fix = Math.round((x.after - x.payout) / k * 100) / 100
  if (!Number.isFinite(fix) || Math.abs(fix) > Math.abs(x.gap)) return { needsLook: true }
  return { fix }
}
