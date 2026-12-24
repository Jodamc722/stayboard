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
