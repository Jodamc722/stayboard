// The rows behind the booking window stat and view (lib/garden/booking-window adds them up on the page).
//   by 'arrival'  every booking arriving in [from, to]: what the rest of the report counts
//   by 'booked'   every booking MADE in [from, to], whenever it arrives
// Always all three sides, whichever one the page is looking at; the page's filters apply. Counted once per booking,
// however many rooms. Cancelled bookings and no-shows are counted apart and never averaged; owner stays and house rooms are not guest bookings and are left out; blocks are not reservations at all.
// NO GUEST NAMES leave here: the same rows go to the passcode link.
import 'server-only'
import { loadStays, loadBooked, narrow, filterActive, type SegStay, type StayFilter } from './segments'
import { channelName } from './revenue'
import type { BwRow } from './booking-window'

const add = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const NOT_GUESTS = ['Owner stay', 'Comp / house']
const MOVED = '2026-12-08'   // Botanica's bookings carry this creation date in Cloudbeds (lib/garden/booking-window)

export async function gardenBookingWindow(from: string, to: string, by: 'arrival' | 'booked', filter?: StayFilter | null) {
  let stays: SegStay[], partial: boolean, rooms: any[] = []
  if (by === 'arrival') {
    const all = await loadStays(from, to)
    rooms = all.rooms; partial = all.partial
    stays = all.stays.filter(x => x.checkIn >= from && x.checkIn <= to)
  } else {
    // A day wider each way (Guesty's stamps are UTC), plus the day Botanica's bookings were moved; then by the real day.
    const reads = await Promise.all([loadBooked(add(from, -1), add(to, 1)), ...(from <= MOVED && add(to, 1) < MOVED ? [loadBooked(MOVED, MOVED)] : [])])
    partial = reads.some(r => r.partial)
    const seen = new Map<string, SegStay>(); for (const r of reads) for (const x of r.stays) seen.set(x.id, x)
    stays = Array.from(seen.values()).filter(x => x.booked.d && x.booked.d >= from && x.booked.d <= to)
    if (filter?.types?.length || filter?.wings?.length) rooms = (await loadStays(from, from)).rooms
  }
  const N = narrow({ rooms, stays }, 'all', filterActive(filter) ? filter : null, channelName).stays
  const rows: BwRow[] = [], cancelled = { garden: 0, botanica: 0 }
  for (const x of N) {
    const side = x.parts[0].segment, c = channelName(x.source)
    if (NOT_GUESTS.includes(c)) continue
    if (x.status === 'canceled' || x.status === 'no_show') { cancelled[side]++; continue }
    rows.push({ s: side, a: x.checkIn, d: x.booked.d, m: x.booked.m, l: x.booked.lead, ...(x.booked.atLeast ? { x: 1 as const } : {}), c, n: x.nights, id: x.id })
  }
  return { from, to, by, rows, cancelled, partial }
}
