// THE SCHEDULER'S PUSH NOTE (moved out of components/ScheduleBoard so the ops desk's Push writes the exact same text,
// RETHINK piece 3, Jon 12-18: "it should add the same notes and tags like it would in the normal schedule").
// See the ScheduleBoard comment above its old home for why each line is (or is not) here.
export type DescClean = { unit: string; vendor?: string | null; rebook?: boolean; doorCode?: string | null; guestOut?: string | null }
export function descFor(c: DescClean): string {
  const parts = [`${c.unit}`]
  if (c.vendor) parts.push(`VENDOR CLEAN — ${c.vendor} hotel staff`)
  // The cleaner needs this before they travel, not after they knock.
  if (c.rebook) parts.push(`RE-BOOK — ${c.guestOut || 'the same guest'} checks out and straight back in today. Nobody leaves. Do NOT strip the unit — knock and ask before doing anything.`)
  if (c.doorCode) parts.push(`Door code: ${c.doorCode}`)
  // Generated "new code to set" removed from pushes (Jon 2026-07-09) — it was a suggestion, not a
  // real lock code. TODO: include the real PROGRAMMING CODE here once we know its Guesty field.
  if (c.guestOut) parts.push(`Guest out: ${c.guestOut}`)
  return parts.join(' | ')
}
