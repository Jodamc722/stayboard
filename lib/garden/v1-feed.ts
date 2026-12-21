// GARDEN / BOTANICA FEEDS FOR THE READ API (Jon 12-11: "Do it, he needs it": Eric's DRR app could not read the Garden).
// Pure, no imports, so the plain-node tests load it. The routes under app/api/v1/garden read the rows and call these.
// Security (Vic 12-11): an explicit column allowlist. Never a guest name, email, phone, note, raw payload, payment or
// card field, or a Cloudbeds guest id. The booking id is an opaque id. Free text goes through the caller's cleanText.

export const GARDEN_MAX_DAYS = 366
export const GARDEN_PAGE = 2000

/** The Cloudbeds columns a feed may read. Nothing else is selected, so nothing else can leak. */
export const GARDEN_RES_COLS = 'id,status,check_in,check_out,nights,room_ids,room_names,source,total,room_revenue,taxes_fees,balance,booked_at,modified_at,tpi:raw->>thirdPartyIdentifier'
/** Keys that must never appear in a feed row (the tests check every row against this). */
export const PII_KEYS = ['guest_name', 'guestName', 'guest', 'guest_email', 'email', 'guest_phone', 'phone', 'note', 'notes', 'raw', 'card', 'guestID', 'guest_id', 'adults', 'children']

const YMD = /^\d{4}-\d{2}-\d{2}$/
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000)
const addDays = (s: string, n: number) => new Date(Date.parse(s + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

/** from/to, at most 366 days. Default: today → +30. */
export function gardenRange(p: { from?: string | null; to?: string | null }, today: string): { from: string; to: string } | { error: string } {
  const f = String(p.from || ''), t = String(p.to || '')
  const from = YMD.test(f) ? f : today
  const to = YMD.test(t) ? t : addDays(from, 30)
  if (!Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))) return { error: 'from and to are YYYY-MM-DD.' }
  if (days(from, to) < 0) return { error: 'from is after to.' }
  if (days(from, to) + 1 > GARDEN_MAX_DAYS) return { error: `At most ${GARDEN_MAX_DAYS} days per call.` }
  return { from, to }
}

export type GardenScope = 'garden' | 'botanica'
export type RoomInfo = { id: string; name: string; type: string; virtual: boolean; side: GardenScope }
const s = (v: unknown) => (v == null ? '' : String(v))
const n = (v: unknown) => (v == null || v === '' || isNaN(Number(v)) ? null : Math.round(Number(v) * 100) / 100)
export const roomNumber = (name: string) => (s(name).match(/\b(\d{3,4})\b/) || [])[1] || ''

/** A room's side: Botanica when its number is one of Botanica's units, else the Garden. Virtual rooms share their twin's number. */
export function sideOf(name: string, botanica: Set<string>): GardenScope {
  const k = roomNumber(name)
  return k && botanica.has(k) ? 'botanica' : 'garden'
}

/** A reservation's side by its channel: Airbnb (never HotelTonight) is Botanica. Same test as lib/garden/botanica-rule
 *  isBotanicaSource, kept inline because this file has no imports. */
export function sideBySource(source: unknown): GardenScope { const x = s(source); return /airbnb/i.test(x) && !/hotel\s*tonight/i.test(x) ? 'botanica' : 'garden' }

/** One Cloudbeds reservation, as the feed gives it. `clean` is lib/api-v1-text cleanText. */
export function shapeGardenRes(r: any, rooms: Map<string, RoomInfo>, botanica: Set<string>, canMoney: boolean, clean: (x: string) => string) {
  const ids: string[] = Array.isArray(r.room_ids) ? r.room_ids.map(s) : []
  const names: string[] = Array.isArray(r.room_names) ? r.room_names.map(s) : []
  const list = (ids.length ? ids : names).map((id, i) => {
    const info = rooms.get(id)
    const name = info?.name || names[i] || ''
    return { name: clean(name), type: clean(info?.type || ''), virtual: info ? info.virtual : null, side: info?.side || sideOf(name, botanica) }
  })
  const money = (v: unknown) => (canMoney ? n(v) : null)
  return {
    id: s(r.id), status: s(r.status), check_in: s(r.check_in).slice(0, 10), check_out: s(r.check_out).slice(0, 10), nights: n(r.nights),
    room_names: list.map(x => x.name), room_types: list.map(x => x.type), virtual: list.map(x => x.virtual),
    // BY CHANNEL since 2026-12-21 (Jon: "Botanica is Airbnb"; lib/garden/botanica-rule): an Airbnb booking is
    // 'botanica', HotelTonight and every other channel 'garden', whatever room it is in. It was by room number.
    scope: sideBySource(r.source),
    source: clean(s(r.source)), third_party_id: clean(s(r.tpi)) || null,
    total: money(r.total), room_revenue: money(r.room_revenue), taxes_fees: money(r.taxes_fees), balance: money(r.balance),
    booked_at: r.booked_at || null, modified_at: r.modified_at || null,
  }
}

/** Out-of-order rooms per day from garden_room_blocks (kind 'out_of_service'/'blocked' etc.), counted once per room. */
export function oooByDay(blocks: { room_ids?: unknown; room_names?: unknown; kind?: unknown; start_date?: unknown; end_date?: unknown }[], from: string, to: string, virtualIds: Set<string>): Record<string, number> {
  const per: Record<string, Set<string>> = {}
  for (const b of blocks) {
    if (!/out.?of.?(service|order)|maint|ooo|oos/i.test(s(b.kind))) continue
    const ids = (Array.isArray(b.room_ids) ? b.room_ids : []).map(s).filter(x => !virtualIds.has(x))
    const a = s(b.start_date).slice(0, 10), z = s(b.end_date).slice(0, 10)
    if (!YMD.test(a) || !YMD.test(z)) continue
    for (let d = a < from ? from : a; d <= z && d <= to; d = addDays(d, 1)) { const set = per[d] || (per[d] = new Set()); for (const id of ids) set.add(id) }
  }
  const out: Record<string, number> = {}
  for (const [d, set] of Object.entries(per)) out[d] = set.size
  return out
}

/** One day of the nightly report as the feed gives it: rooms, sold, occupancy, ADR, RevPAR, room revenue, OOO.
 *  `unpriced` = room nights whose rate is missing in Cloudbeds: in rooms_sold, never in ADR. `hotelSold` (Botanica rows)
 *  gives Botanica's share of the hotel's room nights. */
export function dailyRow(d: { date: string; inv: number; rns: number; rev: number; cleaning: number; unpriced?: number }, ooo: number, canMoney: boolean, hotelSold?: number) {
  const rev = Math.round(d.rev * 100) / 100
  const priced = Math.max(0, d.rns - (d.unpriced || 0))
  return {
    date: d.date, rooms_available: d.inv, rooms_sold: d.rns, ooo, rate_missing_nights: d.unpriced || 0,
    ...(hotelSold != null ? { share_of_hotel_nights: hotelSold ? Math.round((d.rns / hotelSold) * 1000) / 10 : null } : {}),
    occupancy: d.inv ? Math.round((d.rns / d.inv) * 1000) / 10 : null,
    adr: canMoney && priced ? Math.round((rev / priced) * 100) / 100 : null,
    revpar: canMoney && d.inv ? Math.round((rev / d.inv) * 100) / 100 : null,
    room_revenue: canMoney ? rev : null, cleaning: canMoney ? Math.round(d.cleaning * 100) / 100 : null,
  }
}
