// Pure: which Breezeway home is a building's own (lib/site-programs resolvePlace). Tested in lib/__tests__/building-home.test.mjs.
/** A Breezeway home that is the building's own (not a unit): named Exterior / Building / Common /
 *  Property AND naming the building. Spaces inside the ref are optional, so ref 17WEST matches the
 *  home "17 West Property" (Gus, 2026-12-17: the garage water check landed on a unit otherwise). */
export function isBuildingHome(name: string, ref: string, label?: string | null): boolean {
  if (!/exterior|building|common|property/i.test(name)) return false
  const esc = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pat = (w: string) => new RegExp('\\b' + w.replace(/\s+/g, '').split('').map(esc).join('\\s*') + '\\b', 'i')
  return [ref, label].filter(Boolean).some(w => pat(String(w)).test(name))
}
