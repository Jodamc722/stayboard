// RESERVATION DETAIL FROM CLOUDBEDS (Jon, 2026-11-10: "id verification, guest profiles").
//
// The reservation LIST Cloudbeds gives the sync leaves three things out that the desk needs:
//   total       getReservationsWithRateDetails carries it — without it revenue and ADR read $0
//   ID on file  getReservation → guestList[].guestDocumentType / guestDocumentNumber
//   card        getReservation → cardsOnFile
// pullTotals() writes totals onto garden_reservations for a wide check-out window; pullDetails() reads
// each arriving / in-house / departing reservation (yesterday → +7 days) and keeps, per reservation,
// only what the desk needs: whether an ID document is on file and its type, whether a card is on
// file, the guest status. Never the document number or card digits. Stored in app_settings
// (garden_res_detail) so it needs no migration.
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { cbGet } from './cloudbeds'
import { getSettingFresh, setSetting } from '../app-settings'

export const DETAIL_KEY = 'garden_res_detail'
export type ResDetail = { idOnFile: boolean; idType: string | null; idGuests: number; guests: number; cardOnFile: boolean; cards: number; guestStatus: string | null; at: string }

const ymd = (d: Date) => d.toISOString().slice(0, 10)
/** Run `fn` over `items`, `size` at a time — the sync has 120 seconds for everything. */
export async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const x = items[i++]; try { await fn(x) } catch { /* one item never stops the rest */ } } }))
}
const TOTALS_AT = 'garden_totals_at'
const n = (v: any) => { const x = Number(v); return Number.isFinite(x) ? x : null }

/** Room revenue before taxes and fees, as Cloudbeds itemises it: balanceDetailed.subTotal, else the nightly rates added up. */
export function roomRevenueOf(r: any): { room: number | null; taxes: number | null } {
  const bd = r?.balanceDetailed || {}
  let room = n(bd.subTotal)
  if (room == null && Array.isArray(r?.rooms)) {
    let sum = 0, any = false
    for (const rm of r.rooms) { const dr = rm?.detailedRoomRates; if (dr && typeof dr === 'object') for (const v of Object.values(dr)) { const x = n(v); if (x != null) { sum += x; any = true } } }
    if (any) room = Math.round(sum * 100) / 100
  }
  return { room, taxes: n(bd.taxesFees) }
}

const TOTALS_CURSOR = 'garden_totals_cursor', TOTALS_BACKOFF = 'garden_totals_backoff'
const PAGE = 50            // smaller pages: each refused page costs less, and a pass resumes closer to where it stopped
const BUDGET_MS = 70_000   // the sync has 120 seconds for every feed; what is left is picked up next run
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/**
 * Totals (and balances) for every reservation checking out in the window, in pages of 50.
 * ON A RATE LIMIT (Adam, 2026-12-09) it no longer drops everything. Each refused page is retried after 2s and 6s.
 * If Cloudbeds still refuses, what was read so far is written, the page is kept (garden_totals_cursor), and
 * the feed rests for 5, 10, 20, 40 and then 60 minutes (garden_totals_backoff) before it resumes from that page.
 * It still throws, so the sync status shows the limit, and the message says when it will resume.
 */
export async function pullTotals(daysBack = 120, daysAhead = 365, force = false): Promise<number | null> {
  // Hourly (Jon, 2026-11-23: "make sure it syncs to Cloudbeds every hour or so") — it was every six, so a
  // new booking could sit without its amount for hours. `force` is the Refresh button.
  const { isRateLimit, backoffMinutes, resumePage } = await import('./backoff')
  const [last, cursor, rest] = await Promise.all([
    getSettingFresh<string | null>(TOTALS_AT, null).catch(() => null),
    getSettingFresh<any>(TOTALS_CURSOR, null).catch(() => null),
    getSettingFresh<{ until: string; tries: number } | null>(TOTALS_BACKOFF, null).catch(() => null),
  ])
  if (!force && rest?.until && Date.now() < Date.parse(rest.until)) return null
  const from = ymd(new Date(Date.now() - daysBack * 864e5)), to = ymd(new Date(Date.now() + daysAhead * 864e5))
  const first = resumePage(cursor, from, to)
  if (!force && first === 1 && last && Date.now() - Date.parse(last) < 55 * 60e3) return null
  const t0 = Date.now()
  const got: { id: string; total: number | null; balance: number | null; room: number | null; taxes: number | null }[] = []
  let stopAt: number | null = null, limited: unknown = null
  for (let page = first; page <= 120; page++) {
    if (Date.now() - t0 > BUDGET_MS) { stopAt = page; break }
    let rows: any[] | null = null
    for (const wait of [0, 2000, 6000]) {
      if (wait) await sleep(wait)
      try { const { data } = await cbGet<any[]>('getReservationsWithRateDetails', { reservationCheckOutFrom: from, reservationCheckOutTo: to, pageNumber: page, pageSize: PAGE }); rows = Array.isArray(data) ? data : []; limited = null; break }
      catch (e) { if (!isRateLimit(e)) throw e; limited = e }
    }
    if (rows == null) { stopAt = page; break }
    for (const r of rows) if (r?.reservationID) got.push({ id: String(r.reservationID), total: n(r.total), balance: n(r.balance), ...roomRevenueOf(r) })
    if (rows.length < PAGE) break
  }
  const wrote = await writeTotals(got)
  if (stopAt != null) {
    await setSetting(TOTALS_CURSOR, { from, to, page: stopAt, at: new Date().toISOString() }, 'garden-sync')
    if (limited) {
      const tries = (rest?.tries || 0) + 1, until = new Date(Date.now() + backoffMinutes(tries) * 60e3)
      await setSetting(TOTALS_BACKOFF, { until: until.toISOString(), tries }, 'garden-sync')
      throw new Error(`Cloudbeds API rate limit on page ${stopAt}; ${wrote} totals saved before it; resumes from page ${stopAt} after ${until.toISOString().slice(11, 16)} UTC`)
    }
    return wrote   // out of time this run: the next sync carries on from stopAt
  }
  await Promise.all([setSetting(TOTALS_CURSOR, null, 'garden-sync'), rest ? setSetting(TOTALS_BACKOFF, null, 'garden-sync') : null, setSetting(TOTALS_AT, new Date().toISOString(), 'garden-sync')])
  return wrote
}
/** Only rows we hold, only when the total is known: one update per reservation that changed. */
async function writeTotals(got: { id: string; total: number | null; balance: number | null; room: number | null; taxes: number | null }[]): Promise<number> {
  if (!got.length) return 0
  const db = supabaseAdmin()
  const { hasRoomRevenue } = await import('./segments')
  const net = await hasRoomRevenue()
  // Read in chunks: one read answers at most 1,000 rows, so a longer list was silently cut short.
  const cur: Record<string, any> = {}
  const ids = got.map(g => g.id)
  for (let i = 0; i < ids.length; i += 300) {
    const { data: have } = await db.from('garden_reservations').select(net ? 'id,total,balance,room_revenue' : 'id,total,balance').in('id', ids.slice(i, i + 300))
    for (const h of ((have || []) as any[])) cur[h.id] = h
  }
  const same = (a: any, b: number | null) => b == null || (a != null && Number(a) === b)
  const todo = got.filter(g => { const c = cur[g.id]; return c && g.total != null && !(Number(c.total) === g.total && same(c.balance, g.balance) && (!net || same(c.room_revenue, g.room))) })
  await pool(todo, 10, async g => { await db.from('garden_reservations').update({ total: g.total, ...(g.balance != null ? { balance: g.balance } : {}), ...(net && g.room != null ? { room_revenue: g.room, taxes_fees: g.taxes } : {}) }).eq('id', g.id) })
  return todo.length
}

/** ID / card on file for the desk's window: yesterday through a week out. */
export async function pullDetails(): Promise<number> {
  const db = supabaseAdmin()
  const t0 = ymd(new Date(Date.now() - 864e5)), t7 = ymd(new Date(Date.now() + 7 * 864e5))
  const { data: res } = await db.from('garden_reservations').select('id,check_in').lte('check_in', t7).gte('check_out', t0).neq('status', 'canceled').limit(200)
  const prev = await getSettingFresh<Record<string, ResDetail>>(DETAIL_KEY, {}).catch(() => ({} as Record<string, ResDetail>))
  const out: Record<string, ResDetail> = {}
  // Keep anything still recent so a failed read never blanks a reservation the desk is looking at.
  const keepAfter = Date.now() - 14 * 864e5
  for (const [k, v] of Object.entries(prev || {})) if (v && Date.parse(v.at) > keepAfter) out[k] = v
  let n2 = 0
  // Arrivals today and tomorrow every run; everyone else once every two hours.
  const t1 = ymd(new Date(Date.now() + 864e5)), fresh = Date.now() - 2 * 3600e3
  const todo = ((res || []) as any[]).filter(r => r.check_in <= t1 && r.check_in >= ymd(new Date()) || !out[r.id] || Date.parse(out[r.id].at) < fresh)
  await pool(todo, 8, async r => {
    {
      const { data: d } = await cbGet<any>('getReservation', { reservationID: r.id })
      if (!d) return
      const gl = Object.values(d.guestList || {}) as any[]
      // A document number is what counts; the type is often left blank. "N/A" / zeros are not an ID.
      const real = (v: any) => { const t = String(v ?? '').trim(); return !!t && !/^(n\/?a|none|null|0+|-+)$/i.test(t) }
      const withId = gl.filter(g => real(g?.guestDocumentNumber))
      const main = gl.find(g => g?.isMainGuest) || gl[0] || null
      const cards = Array.isArray(d.cardsOnFile) ? d.cardsOnFile.length : d.cardsOnFile && typeof d.cardsOnFile === 'object' ? Object.keys(d.cardsOnFile).length : 0
      out[r.id] = {
        idOnFile: withId.length > 0, idType: withId[0] && real(withId[0].guestDocumentType) ? String(withId[0].guestDocumentType).replace(/_/g, ' ').slice(0, 40) : null,
        idGuests: withId.length, guests: gl.length, cardOnFile: cards > 0, cards, guestStatus: main?.guestStatus ? String(main.guestStatus) : null, at: new Date().toISOString(),
      }
      if (n(d.total) != null) await db.from('garden_reservations').update({ total: n(d.total), ...(n(d.balance) != null ? { balance: n(d.balance) } : {}) }).eq('id', r.id)
      n2++
    }
  })
  await setSetting(DETAIL_KEY, out, 'garden-sync')
  return n2
}

export async function resDetails(): Promise<Record<string, ResDetail>> {
  return getSettingFresh<Record<string, ResDetail>>(DETAIL_KEY, {}).catch(() => ({} as Record<string, ResDetail>))
}
