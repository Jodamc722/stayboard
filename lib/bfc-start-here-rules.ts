// START HERE — the pure half (lib/bfc-start-here.ts writes). Import-free so its test runs under node.
//
// Jon, 2026-12-15: "Show units vacant like a BFC, meaning guest checked out day before … So start here note and add
// to breezeway tasks." A BFC (blocked for clean) unit: the guest checked out on an EARLIER day, nobody stayed last
// night, and today's departure clean is still open. Those doors are empty and waiting, so the cleaner starts there.

export const START_MARK = 'START HERE'
export type OpenClean = { id: string; listingId: string; unit: string; description: string }
export type Stay = { listingId: string; checkIn: string; checkOut: string }   // YYYY-MM-DD, live stays only

/** The last checkout before today for a listing when nobody stayed last night; null when it isn't a BFC unit. */
export function vacantSince(listingId: string, today: string, stays: Stay[]): string | null {
  const mine = stays.filter(s => s.listingId === listingId)
  // Someone slept there last night (checked in before today, leaves today or later): not vacant.
  if (mine.some(s => s.checkIn < today && s.checkOut >= today)) return null
  const outs = mine.map(s => s.checkOut).filter(d => d < today).sort()
  return outs.length ? outs[outs.length - 1] : null
}

const dayLabel = (ymd: string, lang: 'en' | 'es') =>
  new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(ymd + 'T12:00:00Z'))

export function startHereNote(since: string): string {
  return `${START_MARK}: vacant since ${dayLabel(since, 'en')} (guest checked out). Clean this unit first.\n` +
    `EMPIECE AQUÍ: vacía desde ${dayLabel(since, 'es')} (el huésped ya salió). Limpie esta unidad primero.`
}

/** Which open cleans get the note: BFC units only, never twice (the mark is already there), vendor units skipped. */
export function pickStartHere(o: { today: string; cleans: OpenClean[]; stays: Stay[]; isVendor: (unit: string) => boolean; max: number }):
  { notes: { id: string; unit: string; since: string; description: string }[]; skipped: { marked: number; vendor: number; overCap: number } } {
  const skipped = { marked: 0, vendor: 0, overCap: 0 }
  const notes: { id: string; unit: string; since: string; description: string }[] = []
  const seen = new Set<string>()
  for (const c of o.cleans) {
    if (seen.has(c.listingId)) continue
    const since = vacantSince(c.listingId, o.today, o.stays)
    if (!since) continue
    seen.add(c.listingId)
    if (o.isVendor(c.unit)) { skipped.vendor++; continue }
    if (c.description.includes(START_MARK)) { skipped.marked++; continue }
    if (notes.length >= o.max) { skipped.overCap++; continue }
    notes.push({ id: c.id, unit: c.unit, since, description: (startHereNote(since) + (c.description ? '\n' + c.description : '')).slice(0, 4000) })
  }
  return { notes, skipped }
}
