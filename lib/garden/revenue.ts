// GARDEN REVENUE & DISTRIBUTION (Jon, 2026-11-04: "understand rev, distributions"). Three reads:
//
//   on the books    reservations staying in the window: room nights, revenue, ADR, occupancy,
//                   by channel and by stay month — exact once bookings exist in Cloudbeds
//   forward         the next N days from the multi-calendar: units left to sell per date (→ the
//                   occupancy Cloudbeds itself implies), the rate on the shelf, closed dates — works
//                   with zero bookings, which is where the hotel is today
//   distribution    the 27 channels Cloudbeds sells through, and how bookings split across them:
//                   share, revenue, ADR, lead time, length of stay, cancellations
// Plus today's numbers straight from Cloudbeds' dashboard, and money collected (garden_payments).
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { cbGet, cloudbedsConfigured } from './cloudbeds'
import { loadStays, loadBooked, narrow, filterActive, type Scope, type StayFilter, roomNights, roomsOn, sellableRooms } from './segments'

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const addDays = (s: string, n: number) => ymd(new Date(Date.parse(s + 'T12:00:00Z') + n * 86400000))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const num = (v: any) => (v == null || isNaN(Number(v)) ? 0 : Number(v))

/** The booking channel, in a few names a person recognises. */
export function channelName(src: string | null | undefined): string {
  const s = String(src || '').toLowerCase()
  if (!s) return 'Website / direct'
  if (/airbnb/.test(s)) return 'Airbnb'
  // Before Booking.com: Cloudbeds calls the hotel's own site "Website/Booking Engine", and a bare
  // "booking" test filed those 51 direct stays under Booking.com (found 2026-11-23).
  if (/website|booking engine|be-api|^direct$|^manual$/.test(s)) return 'Website / direct'
  if (/booking\.?com/.test(s)) return 'Booking.com'
  if (/expedia|hotels\.com|orbitz|travelocity|hotwire/.test(s)) return 'Expedia group'
  if (/vrbo|homeaway/.test(s)) return 'Vrbo'
  if (/google/.test(s)) return 'Google'
  if (/agoda|priceline/.test(s)) return 'Agoda / Priceline'
  if (/hotel ?tonight/.test(s)) return 'HotelTonight'
  if (/hostel/.test(s)) return 'Hostelworld'
  if (/walk|front ?desk|phone|email/.test(s)) return 'Walk-in / phone'
  if (/^owner/.test(s)) return 'Owner stay'
  if (/comp|house/.test(s)) return 'Comp / house'
  return src as string
}

/** Nights, revenue and the rates a set of stays puts inside [from, to] — the same night-by-night split everywhere. */
function windowStats(live: any[], from: string, to: string, rooms: number) {
  const lo = Date.parse(from + 'T00:00:00Z'), hi = Date.parse(to + 'T00:00:00Z') + 86400000
  let nights = 0, revenue = 0, bookings = 0
  for (const r of live) {
    const units = Math.max(1, (r.room_ids || []).length)
    const stayN = Math.max(1, num(r.nights) || Math.round((Date.parse(r.check_out) - Date.parse(r.check_in)) / 86400000))
    const perNight = num(r.total) / (stayN * units)
    const a = Math.max(lo, Date.parse(r.check_in + 'T00:00:00Z')), b = Math.min(hi, Date.parse(r.check_out + 'T00:00:00Z'))
    const n = Math.max(0, Math.round((b - a) / 86400000))
    // Room nights: each room on its own nights (a room move is one room a night, not two).
    if (n > 0) { nights += Array.isArray(r.parts) ? roomNights({ checkIn: r.check_in, checkOut: r.check_out, parts: r.parts }, lo, hi) : n * units; revenue += perNight * units * n; bookings++ }
  }
  const days = Math.round((hi - lo) / 86400000)
  return { bookings, nights, revenue: Math.round(revenue), adr: nights ? Math.round(revenue / nights) : null, occupancy: rooms ? Math.round((nights / (rooms * days)) * 1000) / 10 : null, revpar: rooms ? Math.round(revenue / (rooms * days)) : null, days }
}

export async function gardenRevenue(opts: { from?: string; to?: string; ahead?: number; scope?: Scope; filter?: StayFilter } = {}) {
  const filter = filterActive(opts.filter) ? opts.filter! : null
  const scope: Scope = opts.scope === 'garden' || opts.scope === 'botanica' ? opts.scope : 'all'
  const db = supabaseAdmin()
  const t0 = todayET()
  // The period (Jon, 2026-11-20: "be able to select dates and time periods"). Default: this month.
  const from = opts.from || t0.slice(0, 8) + '01', to = opts.to && opts.to >= from ? opts.to : (opts.from ? from : ymd(new Date(Date.UTC(Number(t0.slice(0, 4)), Number(t0.slice(5, 7)), 0))))
  const spanDays = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
  const prevTo = addDays(from, -1), prevFrom = addDays(prevTo, -(spanDays - 1))
  const ahead = Math.min(120, Math.max(7, opts.ahead || 60))
  const fEnd = addDays(t0, ahead - 1)

  const [{ data: res }, { data: cal }, { data: chans }, { data: pays }, roomsQ] = await Promise.all([
    db.from('garden_sync_status').select('entity,last_sync_at,last_error').in('entity', ['reservations', 'totals']),
    db.from('garden_calendar').select('room_type_id,room_type,date,available,total,rate,min_stay,closed').gte('date', t0).lte('date', fEnd).limit(30000),
    db.from('garden_channels').select('id,name,kind,status').order('name'),
    db.from('garden_payments').select('kind,amount,paid_at').gte('paid_at', new Date(Date.now() - 30 * 86400000).toISOString()),
    db.from('garden_rooms').select('id,name,room_type_id,virtual:raw->isVirtual'),
  ])
  const [prevQ, bookedQ, payQ, covQ, { getSetting }] = await Promise.all([
    Promise.resolve(null),
    loadBooked(from, to),
    db.from('garden_payments').select('kind,amount,paid_at').gte('paid_at', from).lt('paid_at', addDays(to, 1)).limit(5000),
    db.from('garden_reservations').select('check_out').lt('nights', 30).order('check_out').limit(1),
    import('../app-settings'),
  ])
  const histSet = await getSetting<string | null>('garden_history_from', null).catch(() => null)
  const mirrorFrom = ((covQ.data || []) as any[])[0]?.check_out || null
  const coverageFrom = [histSet, mirrorFrom].filter(Boolean).sort()[0] || null
  // Botanica units still in Guesty count as rooms, and their stays as bookings (reporting only).
  // Every stay, Cloudbeds and Guesty, cut by room into Garden / Botanica (lib/garden/segments).
  const seg = await loadStays(prevFrom, to)
  const N = narrow(seg, scope, filter, channelName)
  const scoped = N.stays as any[]
  void prevQ
  const asRow = (x: any) => ({ id: x.id, status: x.status, check_in: x.checkIn, check_out: x.checkOut, nights: x.nights, total: x.total, balance: x.balance, source: x.source, room_ids: x.parts.map((p: any) => p.room), parts: x.parts, room_names: x.rooms, guest_name: x.guest, booked_at: x.bookedAt, origin: x.origin, basis: x.basis, rent: x.rent, fees: x.fees, other: x.other })
  // Sellable rooms per type: the physical (non-virtual) rooms Cloudbeds lists under it. The
  // calendar carries what is left per night, not the type's size, so the size comes from here.
  const RM = ((roomsQ.data || []) as any[]).filter(r => r.virtual !== true && r.virtual !== 'true')
  const segRooms = N.rooms
  // Sellable rooms (less the ones blocked in Cloudbeds): the hotel's one occupancy denominator, the same for every side.
  const rooms = sellableRooms(segRooms)
  const unitsOf: Record<string, number> = {}
  for (const r of RM) unitsOf[String(r.room_type_id)] = (unitsOf[String(r.room_type_id)] || 0) + 1

  // ── On the books ────────────────────────────────────────────────────────────────────────────
  // A stay counts in a period when at least one of its nights is in it (a check-out ON the first day is not).
  const R = scoped.filter(x => x.checkIn <= to && x.checkOut > from).map(asRow)
  const live = R.filter(r => r.status !== 'canceled' && r.status !== 'no_show')
  const cancelled = R.filter(r => r.status === 'canceled' || r.status === 'no_show')
  const lo = Date.parse(from + 'T00:00:00Z'), hi = Date.parse(to + 'T00:00:00Z') + 86400000
  type Ch = { channel: string; bookings: number; nights: number; revenue: number; leadSum: number; leadN: number; losSum: number; cancelled: number }
  const ch: Record<string, Ch> = {}
  const month: Record<string, { nights: number; revenue: number }> = {}
  const day: Record<string, { nights: number; revenue: number; arrivals: number; departures: number }> = {}
  for (let i = 0; i < Math.min(spanDays, 800); i++) day[addDays(from, i)] = { nights: 0, revenue: 0, arrivals: 0, departures: 0 }
  let nights = 0, revenue = 0, rentW = 0, feesW = 0, otherW = 0
  for (const r of live) {
    const units = Math.max(1, (r.room_ids || []).length)
    const stayN = Math.max(1, num(r.nights) || Math.round((Date.parse(r.check_out) - Date.parse(r.check_in)) / 86400000))
    const perNight = num(r.total) / (stayN * units)
    const c = ch[channelName(r.source)] = ch[channelName(r.source)] || { channel: channelName(r.source), bookings: 0, nights: 0, revenue: 0, leadSum: 0, leadN: 0, losSum: 0, cancelled: 0 }
    c.bookings++; c.losSum += stayN
    if (r.booked_at) { const lead = Math.round((Date.parse(r.check_in) - Date.parse(String(r.booked_at).slice(0, 10))) / 86400000); if (lead >= 0) { c.leadSum += lead; c.leadN++ } }
    // Nights and revenue counted only inside the window, night by night (a stay crossing the edge is split).
    for (let d = Date.parse(r.check_in + 'T00:00:00Z'); d < Date.parse(r.check_out + 'T00:00:00Z'); d += 86400000) {
      if (d < lo || d >= hi) continue
      const m = new Date(d).toISOString().slice(0, 7)
      const mm = month[m] = month[m] || { nights: 0, revenue: 0 }
      const u = Array.isArray(r.parts) ? roomsOn({ checkIn: r.check_in, checkOut: r.check_out, parts: r.parts }, d) : units
      const dd = day[new Date(d).toISOString().slice(0, 10)]; if (dd) { dd.nights += u; dd.revenue += perNight * units }
      mm.nights += u; mm.revenue += perNight * units
      c.nights += u; c.revenue += perNight * units
      nights += u; revenue += perNight * units; rentW += num(r.rent) / stayN; feesW += num(r.fees) / stayN; otherW += num(r.other) / stayN
    }
  }
  for (const r of live) { if (day[r.check_in]) day[r.check_in].arrivals++; if (day[r.check_out]) day[r.check_out].departures++ }
  for (const r of cancelled) { const k = channelName(r.source); (ch[k] = ch[k] || { channel: k, bookings: 0, nights: 0, revenue: 0, leadSum: 0, leadN: 0, losSum: 0, cancelled: 0 }).cancelled++ }
  const windowDays = Math.round((hi - lo) / 86400000)
  const byChannel = Object.values(ch).sort((a, b) => b.revenue - a.revenue).map(c => ({
    channel: c.channel, bookings: c.bookings, nights: c.nights, revenue: Math.round(c.revenue),
    share: revenue ? Math.round((c.revenue / revenue) * 100) : 0, adr: c.nights ? Math.round(c.revenue / c.nights) : null,
    lead: c.leadN ? Math.round(c.leadSum / c.leadN) : null, los: c.bookings ? Math.round((c.losSum / c.bookings) * 10) / 10 : null,
    cancelRate: c.bookings + c.cancelled ? Math.round((c.cancelled / (c.bookings + c.cancelled)) * 100) : 0,
  }))
  const pickup7 = live.filter(r => r.booked_at && Date.now() - Date.parse(r.booked_at) < 7 * 86400000)

  // ── Forward, from the multi-calendar ────────────────────────────────────────────────────────
  const C = ((cal || []) as any[])
  const byDate: Record<string, { units: number; left: number; rateW: number; rateUnits: number; closed: number; types: number }> = {}
  const byType: Record<string, { id: string; name: string; units: number; rates: number[]; closed: number; minStay: number[] }> = {}
  for (const c of C) {
    const left = num(c.available), units = Math.max(num(c.total) || unitsOf[String(c.room_type_id)] || 0, left)
    const d = byDate[c.date] = byDate[c.date] || { units: 0, left: 0, rateW: 0, rateUnits: 0, closed: 0, types: 0 }
    d.units += units; d.left += Math.min(left, units || left); d.types++
    if (c.closed) d.closed++
    if (c.rate != null && units) { d.rateW += num(c.rate) * units; d.rateUnits += units }
    const t = byType[c.room_type_id] = byType[c.room_type_id] || { id: c.room_type_id, name: c.room_type || c.room_type_id, units, rates: [], closed: 0, minStay: [] }
    t.units = Math.max(t.units, units)
    if (c.rate != null) t.rates.push(num(c.rate))
    if (c.closed) t.closed++
    if (c.min_stay) t.minStay.push(num(c.min_stay))
  }
  const forward = Object.entries(byDate).sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({
    date, units: d.units, left: d.left, sold: Math.max(0, d.units - d.left),
    occupancy: d.units ? Math.round(((d.units - d.left) / d.units) * 100) : null,
    rate: d.rateUnits ? Math.round(d.rateW / d.rateUnits) : null, closedTypes: d.closed,
  }))
  const types = Object.values(byType).map(t => {
    const r = t.rates.slice().sort((a, b) => a - b)
    return { id: t.id, name: t.name, units: t.units, rateLow: r.length ? Math.round(r[0]) : null, rateHigh: r.length ? Math.round(r[r.length - 1]) : null, rateAvg: r.length ? Math.round(r.reduce((a, b) => a + b, 0) / r.length) : null, closedDays: t.closed, minStay: t.minStay.length ? Math.max(...t.minStay) : null }
  }).sort((a, b) => b.units - a.units || String(a.name).localeCompare(String(b.name)))

  // ── Distribution: channels Cloudbeds sells through, joined to what they booked ─────────────
  const booked = new Map(byChannel.map(c => [c.channel, c]))
  const channels = ((chans || []) as any[]).map(c => ({ id: c.id, name: c.name, group: channelName(c.name), kind: c.kind, on: c.status !== 'off', bookings: booked.get(channelName(c.name))?.bookings || 0 }))

  // ── Money collected, last 30 days ──────────────────────────────────────────────────────────
  void pays
  const P = ((payQ.data || []) as any[])
  const collected = { charges: Math.round(P.filter(p => p.kind === 'charge' || p.kind === 'deposit').reduce((a, p) => a + num(p.amount), 0)), refunds: Math.round(P.filter(p => p.kind === 'refund').reduce((a, p) => a + num(p.amount), 0)), count: P.length }

  // ── Cloudbeds' own today (live) ─────────────────────────────────────────────────────────────
  let today: any = null
  if (cloudbedsConfigured()) {
    try { const { data } = await cbGet<any>('getDashboard'); const d = Array.isArray(data) ? data[0] : data; today = d ? { occupied: num(d.roomsOccupied), occupancy: num(d.percentageOccupied), arrivals: num(d.arrivals), departures: num(d.departures), inHouse: num(d.inHouse), guests: num(d.guestsInHouse), bookings: num(d.bookings), cancellations: num(d.cancellations), blocked: num(d.roomsBlocked), capacity: num(d.capacity) } : null } catch { today = null }
  }

  const fwdUnits = forward.reduce((a, d) => a + d.units, 0), fwdSold = forward.reduce((a, d) => a + d.sold, 0)
  return {
    from, to, ahead, rooms, today, collected, spanDays, coverageFrom,
    // When Cloudbeds was last read, what the money figure is, and whether any read stopped short.
    syncAt: (((res || []) as any[]).find(x => x.entity === 'reservations')?.last_sync_at) || null, totalsAt: (((res || []) as any[]).find(x => x.entity === 'totals')?.last_sync_at) || null,
    basis: { room: live.filter(r => r.basis === 'room').length, gross: live.filter(r => r.basis !== 'room').length },
    partial: !!seg.partial || !!(bookedQ as any).partial,
    filter: filter || {}, rentOnly: !!filter?.rentOnly,
    // What the filter bar can offer: every channel, room type and wing this side of the property has in the period.
    options: (() => { const base = narrow(seg, scope, null, channelName); const cs: Record<string, number> = {}; for (const x of base.stays) if (x.checkIn <= to && x.checkOut > from) cs[channelName(x.source)] = (cs[channelName(x.source)] || 0) + 1; const ty: Record<string, number> = {}, wg: Record<string, number> = {}; for (const r of base.rooms) { ty[r.type] = (ty[r.type] || 0) + 1; wg[r.wing] = (wg[r.wing] || 0) + 1 }
      return { channels: Object.entries(cs).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })), types: Object.entries(ty).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })), wings: Object.entries(wg).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([name, n]) => ({ name, n })) } })(),
    prev: { from: prevFrom, to: prevTo, ...windowStats(scoped.filter(x => x.status !== 'canceled' && x.status !== 'no_show' && x.checkIn <= prevTo && x.checkOut > prevFrom).map(asRow), prevFrom, prevTo, rooms) },
    booked: (() => { const B = narrow({ rooms: seg.rooms, stays: (bookedQ as any).stays }, scope, filter, channelName).stays; const L = B.filter(b => b.status !== 'canceled' && b.status !== 'no_show'); return { bookings: L.length, revenue: Math.round(L.reduce((a, b) => a + num(b.total), 0)), nights: L.reduce((a, b) => a + b.nights * b.parts.length, 0), cancelled: B.length - L.length } })(),
    byDay: Object.entries(day).sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, nights: v.nights, revenue: Math.round(v.revenue), occupancy: rooms ? Math.round((v.nights / rooms) * 1000) / 10 : null, adr: v.nights ? Math.round(v.revenue / v.nights) : null, arrivals: v.arrivals, departures: v.departures })),
    books: { bookings: live.length, cancelled: cancelled.length, nights, revenue: Math.round(revenue), rent: Math.round(rentW), fees: Math.round(feesW), other: Math.round(otherW), otherPct: rentW ? Math.round((otherW / rentW) * 1000) / 10 : null, feePct: rentW ? Math.round((feesW / rentW) * 1000) / 10 : null, adrRent: nights ? Math.round(rentW / nights) : null, adrAll: nights ? Math.round((rentW + feesW) / nights) : null, adr: nights ? Math.round(revenue / nights) : null, occupancy: rooms ? Math.round((nights / (rooms * windowDays)) * 1000) / 10 : null, revpar: rooms ? Math.round(revenue / (rooms * windowDays)) : null, pickup7: { bookings: pickup7.length, revenue: Math.round(pickup7.reduce((a, r) => a + num(r.total), 0)) } },
    byChannel, byMonth: Object.entries(month).sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => ({ month: m, nights: v.nights, revenue: Math.round(v.revenue), adr: v.nights ? Math.round(v.revenue / v.nights) : null })),
    forward, forwardSummary: { occupancy: fwdUnits ? Math.round((fwdSold / fwdUnits) * 100) : null, rate: forward.length ? Math.round(forward.filter(d => d.rate).reduce((a, d) => a + (d.rate || 0), 0) / Math.max(1, forward.filter(d => d.rate).length)) : null },
    types, channels,
    scope, segments: { all: seg.rooms.length, garden: seg.rooms.filter(r => r.segment === 'garden').length, botanica: seg.rooms.filter(r => r.segment === 'botanica').length, blocked: segRooms.filter(r => r.blocked).length },
    guesty: { units: 0, bookings: R.filter(r => r.origin === 'guesty' && r.status !== 'canceled').length, revenue: Math.round(R.filter(r => r.origin === 'guesty' && r.status !== 'canceled').reduce((a, r) => a + num(r.total), 0)) },
    bookings: live.slice().sort((a, b) => String(a.check_in).localeCompare(String(b.check_in))).slice(0, 1500).map(r => ({
      id: r.id, guest: r.guest_name || null, rooms: r.room_names || null, checkIn: r.check_in, checkOut: r.check_out, nights: num(r.nights) || null,
      channel: channelName(r.source), total: Math.round(num(r.total)), balance: r.balance != null ? Math.round(num(r.balance)) : null, status: r.status, bookedAt: r.booked_at || null, origin: r.origin,
    })),
    bookingsTotal: live.length,
  }
}
