// WHAT THE CALENDAR AND THE LISTING ALREADY SAY ABOUT A STAY (2026-12-03).
//
// The first live practice round (lib/eve/practice.ts, 29 real guest questions): 2 matched the team.
// In most of the misses she said "a teammate will confirm" where the team simply answered, and three
// kinds of answer were sitting in the records the whole time:
//   - THE UNIT'S OWN TIMES. 96 of 323 listings check out at 10:00 or 10:30, not 11:00. She told a
//     guest at one of them that 11:00 was standard and they were all set; the team had to decline.
//   - THE SAME-DAY TURN. The team declines an early check-in when someone checks out of the unit that
//     morning, and a late checkout when someone arrives that afternoon. Both are on the calendar.
//   - WHAT IS OPEN AFTER THE STAY. "Can I extend one night?" is answered by the next booking's date.
// These are read here and handed to the draft as FACTS. Nothing is decided here: the lines say what
// the calendar shows, and the house answers say what the team does about it.
//
// One listing's own calendar only. A unit that is also sold as part of a combined listing can be
// taken on the other listing's calendar, so every line says "on this listing's calendar".
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { scrubStoredText } from './eve/redact'

import { clock, calendarLines, inquiryLine, addDays, day } from './guest-stay-rules'

const str = (v: any) => (v == null ? '' : String(v))

/** Facts for a draft about one reservation: the listing's own times and what its calendar shows around the stay. Never throws. */
export async function stayFacts(res: { id?: any; listing_id?: any; check_in?: any; check_out?: any; status?: any } | null, today: string, opts: { replay?: boolean } = {}): Promise<string[]> {
  const listingId = str(res?.listing_id)
  if (!res || !listingId) return []
  const out: string[] = []
  try {
    const db = supabaseAdmin()
    const ci = day(res.check_in), co = day(res.check_out)
    const [{ data: l }, { data: rs }, { data: bk }] = await Promise.all([
      db.from('guesty_listings').select('raw->>defaultCheckInTime,raw->>defaultCheckOutTime').eq('id', listingId).maybeSingle(),
      ci && co
        ? db.from('guesty_reservations').select('id,check_in,check_out').eq('listing_id', listingId).eq('status', 'confirmed').gte('check_out', addDays(ci, -1)).lte('check_in', addDays(co, 45)).order('check_in', { ascending: true }).limit(60)
        : Promise.resolve({ data: [] as any[] }),
      // THE GUEST'S OWN GUIDEBOOK (2026-12-03). "I never received the Wi-Fi information" and "where do
      // I park?" were answered by the team from the unit's book while she said the team would follow up.
      db.from('guidebooks').select('status,sections->wifi,sections->arrival,updated_at').eq('listing_id', listingId).order('updated_at', { ascending: false }).limit(1),
    ])
    const tin = clock((l as any)?.defaultCheckInTime), tout = clock((l as any)?.defaultCheckOutTime)
    if (tin && tout) out.push(`This unit's own check-in time is ${tin} and its checkout time is ${tout}. These are the listing's times and they win over any general time in the house answers.`)
    const book: any = ((bk as any[]) || [])[0]
    if (book) {
      const parking = scrubStoredText(str(book.arrival?.parking).replace(/\s+/g, ' ').trim()).slice(0, 320)
      if (parking.length > 12) out.push(`This unit's guidebook says about parking: "${parking}"`)
      const net = str(book.wifi?.network).trim(), pw = str(book.wifi?.password).trim()
      // The password only for a guest with a confirmed stay who is in the unit or arrives today.
      const staying = /^confirm/i.test(str(res.status)) && ci && co && ci <= today && co >= today
      if (net) out.push(staying && pw ? `This unit's Wi-Fi network is "${net}" and the password is "${pw}".` : `This unit's Wi-Fi network is "${net}" (the password is in the guest's check-in details).`)
    }
    const others = ((rs as any[]) || []).filter(r => str(r.id) !== str(res.id))
    // Someone asking before they book gets one line: are the nights they asked about open.
    // IN PRACTICE THE CALENDAR IS TODAY'S, NOT THE DAY'S (2026-12-03). Replaying an old inquiry, the
    // nights were "taken by a confirmed stay" three times in one round: the stay was the very booking
    // the inquiry turned into, or one made after. An inquiry replayed gets no calendar line.
    if (opts.replay && /inquir/i.test(str(res.status))) return out
    if (/inquir/i.test(str(res.status))) { const l1 = inquiryLine({ checkIn: ci, checkOut: co }, others, today); return l1 ? out.concat([l1]) : out }
    return out.concat(calendarLines({ checkIn: ci, checkOut: co }, others, today))
  } catch { return out }
}
