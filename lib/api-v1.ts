// /api/v1 — THE READ API (Jon, 2026-09-25: "a read API key only, for user, on app").
//
// One gate for every v1 handler: a personal key (lib/api-keys.ts) OR a signed-in session, then
// the same per-feature level the sidebar uses. Every handler here is a GET that returns JSON and
// never writes; a key cannot reach anything else because nothing else looks for one.
import 'server-only'
import { NextResponse } from 'next/server'
import { getAccess, canSeeMoney, type Access } from './access'
import { isVrLogin, hotelOnlyRes } from './vr-gate'
import { atLeast } from './features'
import { keyFromRequest, accessForApiKey, keyIdFor } from './api-keys'
import { keyLogCtx, logKeyRequest, rowsOf, type KeyLogCtx } from './api-key-log'
import { scopeAllows, scopeMoney, rateHit } from './api-key-scope'

// `canMoney`: may this caller read dollar amounts (lib/access canSeeMoney — the owner, or someone Jon
// switched on at /users → Dollar amounts). Every handler drops money fields when it is false.
export type V1Gate = { ok: true; access: Access; viaKey: boolean; canMoney: boolean; features: string[] | null; app: string
  /** Answer 200 with this data, and log it (keyed calls). */
  send: (data: any, extra?: Record<string, any>) => NextResponse
  /** Answer a refusal the handler made (a 400), and log it. */
  refuse: (res: NextResponse) => NextResponse } | { ok: false; res: NextResponse }

export async function v1Gate(req: Request, feature: string): Promise<V1Gate> {
  let access: Access | null = null, viaKey = false, features: string[] | null = null, app = ''
  // THE REQUEST LOG (Security, 2026-12-09): every keyed request, refusals included (lib/api-key-log)
  let log: KeyLogCtx | null = null
  const no = (res: NextResponse) => { logKeyRequest(log, res.status, null); return { ok: false as const, res } }
  const key = keyFromRequest(req)
  if (key) {
    log = keyLogCtx(req, feature)
    const r = await accessForApiKey(key)
    if (!r) {
      // Log only keys we issued (revoked or rejected). A made-up Bearer from anyone on the internet writes no row,
      // so the log can't be flooded.
      const bad = NextResponse.json({ error: 'invalid or revoked API key' }, { status: 401 })
      log.keyId = await keyIdFor(key)
      return log.keyId ? no(bad) : { ok: false, res: bad }
    }
    log.keyId = r.keyId
    // 60 CALLS A MINUTE PER KEY (Security, 2026-12-09), counted per server instance
    const wait = rateHit(r.keyId)
    if (wait) return no(NextResponse.json({ error: 'rate_limited', message: `More than 60 calls a minute on this key. Try again in ${wait}s.` }, { status: 429, headers: { 'Retry-After': String(wait) } }))
    access = r.access; viaKey = true; features = r.features; app = r.kind === 'app' ? r.appName || 'app' : ''
    // A KEY WITH A FEATURE LIST READS ONLY THOSE FEEDS (Security, 2026-12-09)
    if (!scopeAllows(features, feature)) return no(NextResponse.json({ error: 'forbidden', message: `This key is not allowed to read ${feature}.` }, { status: 403 }))
  } else {
    const a = await getAccess()
    if (!a.user) return { ok: false, res: NextResponse.json({ error: 'unauthorized', hint: 'send Authorization: Bearer lh_… or sign in' }, { status: 401 }) }
    if (!a.allowed) return { ok: false, res: NextResponse.json({ error: 'no-access' }, { status: 403 }) }
    access = a
  }
  // Every v1 feed is the vacation-rental side's. A hotel-only login's KEY would skip the level check
  // below ("reads everything"), so its business decides here (lib/vr-gate); 'me' stays answerable.
  if (feature !== 'me' && !isVrLogin(access)) return no(hotelOnlyRes())
  // An approved key reads everything (Jon, 2026-09-25: "they can read whatever they want"); a
  // browser session still answers by its own role.
  if (!viaKey && feature !== 'me' && !atLeast(access.levels[feature], 'view')) {
    return { ok: false, res: NextResponse.json({ error: 'forbidden', message: `This key's owner has no access to ${feature}.` }, { status: 403 }) }
  }
  // DOLLARS FOLLOW THE PERSON (2026-09-28 audit, B-12). "An approved key reads everything" is about
  // features; it never reads more money than its owner could see in the app.
  const send = (data: any, extra: Record<string, any> = {}) => { logKeyRequest(log, 200, rowsOf(data)); return json(data, extra) }
  const refuse = (res: NextResponse) => { logKeyRequest(log, res.status, null); return res }
  return { ok: true, access, viaKey, canMoney: viaKey ? scopeMoney(features, canSeeMoney(access)) : canSeeMoney(access), features, app, send, refuse }
}

export const V1_ENDPOINTS: { path: string; feature: string; what: string; params?: string }[] = [
  { path: '/api/v1/me', feature: 'me', what: 'Who this key acts as, and the features it can read.' },
  { path: '/api/v1/listings', feature: 'listings', what: 'Active listings: id, name, building, city, bedrooms, status.' },
  { path: '/api/v1/reservations', feature: 'reservations', what: 'Reservations by check-in date. Total / paid / balance only when the key’s owner has dollar access.', params: 'from=YYYY-MM-DD&to=YYYY-MM-DD (default: today → +14d), building=' },
  { path: '/api/v1/arrivals', feature: 'reservations', what: 'Arrivals on one day.', params: 'date=YYYY-MM-DD (default today)' },
  { path: '/api/v1/departures', feature: 'reservations', what: 'Departures on one day.', params: 'date=YYYY-MM-DD (default today)' },
  { path: '/api/v1/glitches', feature: 'glitches', what: 'Guest issues.', params: 'status=open|closed|all (default open), since=YYYY-MM-DD' },
  { path: '/api/v1/tasks', feature: 'schedule', what: 'Breezeway tasks: kind (clean, maintenance, inspection), unit, confirmation code, who, start, finish, minutes.', params: 'date=YYYY-MM-DD (default today) or from=&to= (at most 31 days), kind=clean|maintenance|inspection' },
  { path: '/api/v1/inspections', feature: 'schedule', what: 'Scored inspections: pass rate, passed, who inspected, who was audited.', params: 'date= or from=&to= (at most 31 days)' },
  { path: '/api/v1/staffing', feature: 'schedule', what: 'Who the housekeeping KPI applies to, from Homebase shifts and Breezeway assignments: home market, role, kpiApplies + why, start/end, planned hours per day (next 7 days). Rebuilt every 30 min.', params: 'market=Miami|Broward|North' },
  { path: '/api/v1/staff', feature: 'schedule', what: 'The staff roster: name, role, area, agency.', params: 'all=1 to include inactive' },
  { path: '/api/v1/calls', feature: 'welcome-calls', what: 'The calls desk for one day: welcome and follow-up calls with status.', params: 'date=YYYY-MM-DD (default today)' },
  { path: '/api/v1/reviews', feature: 'reviews', what: 'Guest reviews.', params: 'since=YYYY-MM-DD (default 30d), min=, max= (stars)' },
  { path: '/api/v1/garden/reservations', feature: 'garden', what: 'Garden Hotel / Botanica reservations from Cloudbeds: dates, rooms, room type, virtual or physical, side, channel, booking ids; money when the key has dollars. No guest details.', params: 'from=&to= (at most 366 days, default today → +30), by=stay|booked, scope=garden|botanica, page=' },
  { path: '/api/v1/garden/daily', feature: 'garden', what: 'Garden Hotel by day: rooms available, sold, occupancy, ADR, RevPAR, room revenue, rooms out of service.', params: 'from=&to= (at most 366 days), scope=all|garden|botanica' },
  { path: '/api/v1/garden/rooms', feature: 'garden', what: 'Garden Hotel rooms: name, type, virtual or physical, side (garden|botanica).' },
  { path: '/api/v1/projects', feature: 'projects', what: 'Project boards the key owner can see, with open task counts.' },
  { path: '/api/v1/boards', feature: 'boards', what: 'The key owner\'s boards (My board and shared boards they are on) with open cards. POST { action: add | note | done }: add a card (lands in From Claude), put a dated status line on a card, or finish one. Never another person\'s board.', params: 'board=me|<id>, all=1 (adds cards finished in the last 60 days)' },
  { path: '/api/v1/desk', feature: 'desk', what: 'The agent desk (owner\'s keys only): open tasks and the last 200 feed events. POST { action: add | note }: give an agent a task (agent=eve|builder|maintenance|…; lands in next) or leave a note on the feed (kind did|found|ask). Never sends, pays, deletes or approves. Needs the desk scope named on the key.' },
  { path: '/api/v1/rules', feature: 'rules', what: 'Live team rules (approved by a person): text, scope, specialist, the agent it was learned for. Needs a key with the rules scope named on it.', params: 'agent=, specialist=' },
  { path: '/api/v1/rules/propose', feature: 'rules', what: 'POST { agent, text, why?, specialist?, scope? }: propose a rule. It waits for a person on /learning and is never live on arrival. Needs a key with the rules scope named.' },
]

export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
export const ymd = (v: any, d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : d)
export const shift = (ymdStr: string, n: number) => { const d = new Date(ymdStr + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const json = (data: any, extra: Record<string, any> = {}) => NextResponse.json({ ok: true, ...extra, data }, { headers: { 'Cache-Control': 'private, no-store' } })

// One reservation, the way every v1 handler returns it. A factory rather than a plain mapper so it
// can never be handed to .map() without the money decision (.map would pass the index as arg 2).
// Without `canMoney` the dollar fields are absent, not zero.
import { buildingOf } from './segments'
export const RES_SEL = 'id,listing_id,listing_name,guest_name,check_in,check_out,nights,status,source,confirmation_code,money_total,money_paid,money_balance,money_currency'
export const reservationShaper = (canMoney: boolean) => (r: any) => {
  const out: Record<string, any> = { id: r.id, listingId: r.listing_id, listing: r.listing_name, building: buildingOf(null, r.listing_name), guest: r.guest_name, checkIn: r.check_in, checkOut: r.check_out, nights: r.nights, status: r.status, source: r.source, confirmation: r.confirmation_code }
  if (canMoney) { out.total = r.money_total; out.paid = r.money_paid; out.balance = r.money_balance; out.currency = r.money_currency }
  return out
}
