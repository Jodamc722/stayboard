// Big dates (Jon 12-11 "big dates tracker: holiday dates bookings, revenue uptick"). Server reads shared by the
// team-safe screensaver read (/api/command/bulletin/extras: % booked only) and the owner-only forecast read
// (rate per night and the multiple vs a normal weekday). Rules: lib/bulletin-saver.ts.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { getSetting } from './app-settings'
import { bigDatesFrom, baseExcludeFrom, upcomingBigDates, nightsOf, eligibleListing, homeMap, bookedPct, rangeLabel } from './bulletin-saver'

const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
export type BigDateRow = { label: string; start: string; end: string; range: string; nights: string[]; pct: number | null }
export type ResvRow = { listing_id: string; check_in: string; check_out: string; nights: number | null; fare: string | null }

/** Booked base and unit-nights for the upcoming big dates. Shared with the owner-only forecast read. */
export async function bigDatesBooked(today: string, extraNights: string[] = []): Promise<{ base: number; dates: BigDateRow[]; resv: ResvRow[]; covers: Record<string, string[]> }> {
  const sb: any = supabaseAdmin()
  const setting = await getSetting<unknown>('big_dates', null)
  const dates = upcomingBigDates(bigDatesFrom(setting), today)
  const exclude = baseExcludeFrom(setting)
  if (!dates.length) return { base: 0, dates: [] as BigDateRow[], resv: [] as ResvRow[], covers: {} }
  const { data: ls } = await safe(sb.from('guesty_listings').select('id,nickname,building,status').eq('status', 'active').limit(2000), { data: [] } as any)
  const hm = homeMap(((ls || []) as any[]).filter(l => eligibleListing(l, exclude)).map(l => ({ id: String(l.id), nickname: l.nickname })))
  const base = new Set(Object.keys(hm.covers).filter(id => hm.covers[id].length))
  const first = dates[0].start < today ? today : dates[0].start
  const last = [...dates.map(d => d.end), ...extraNights].reduce((m, d) => d > m ? d : m, first)
  const { rows } = await safe(pageRows<any>((a, b) => sb.from('guesty_reservations').select('id,listing_id,check_in,check_out,nights,fare:raw->money->>fareAccommodation')
    .in('status', ['confirmed', 'checked_in']).gt('check_out', first).lte('check_in', last).order('id').range(a, b), 10), { rows: [] } as any)
  const resv = ((rows || []) as any[]).filter(r => base.has(String(r.listing_id)))
  const needed = new Set<string>(extraNights)
  for (const d of dates) for (const n of nightsOf(d.start < today ? today : d.start, d.end)) needed.add(n)
  const byNight = homesBooked(resv, hm.covers, Array.from(needed))
  const out = dates.map(d => {
    const nights = nightsOf(d.start < today ? today : d.start, d.end)
    return { label: d.label, start: d.start, end: d.end, range: rangeLabel(d.start, d.end), nights, pct: bookedPct(byNight, nights, hm.base.length) }
  })
  return { base: hm.base.length, dates: out, resv, covers: hm.covers }
}


/** Per night: homes booked (one per listing), the average nightly accommodation fare (fare / nights) and their sum. */
export function nightStats(resv: ResvRow[], nights: string[]): { booked: Record<string, number>; rate: Record<string, number | null>; rev: Record<string, number> } {
  const booked: Record<string, number> = {}, rate: Record<string, number | null> = {}, rev: Record<string, number> = {}
  for (const d of nights) {
    const seen = new Set<string>(); let t = 0, n = 0
    for (const r of resv) {
      if (!(String(r.check_in) <= d && d < String(r.check_out)) || seen.has(String(r.listing_id))) continue
      seen.add(String(r.listing_id))
      const fare = Number(r.fare), nn = Number(r.nights)
      if (Number.isFinite(fare) && fare > 0 && nn > 0) { t += fare / nn; n++ }
    }
    booked[d] = seen.size; rate[d] = n ? Math.round(t / n) : null; rev[d] = Math.round(t)
  }
  return { booked, rate, rev }
}

/** Per night: homes booked, where a booking on a whole listing (Full, combo) fills every home it covers. */
export function homesBooked(resv: ResvRow[], covers: Record<string, string[]>, nights: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const d of nights) {
    const homes = new Set<string>()
    for (const r of resv) if (String(r.check_in) <= d && d < String(r.check_out)) for (const h of covers[String(r.listing_id)] || []) homes.add(h)
    out[d] = homes.size
  }
  return out
}
