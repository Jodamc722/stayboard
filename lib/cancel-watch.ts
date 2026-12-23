// THE CANCELLATION WATCH, after each reservations sync (rules and words: lib/cancel-watch-rules.ts; Jon, 2026-12-23).
// Each new cancellation goes once to the market's housekeeping room (its clean and arrival tasks are what changes on
// the ground) and is listed on Today → Cancellations.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { getSlackRules, groupForBuilding, channelFor } from './slack-rules'
import { draft } from './slack-queue'
import { rollupBuilding } from './optimize-score'
import { marketOf } from './segments'
import { CANCEL_KEY, cleanCancelState, stampCancellations, unposted, cancelMessage } from './cancel-watch-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null }
const todayEt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export type CancelRow = { id: string; at: string; unit: string; market: string; building: string | null; guest: string; checkIn: string; checkOut: string; nights: number | null; source: string; code: string; total: number | null; cleanTaskDate: string | null; posted: boolean }

async function details(ids: string[]): Promise<CancelRow[]> {
  if (!ids.length) return []
  const db = supabaseAdmin()
  const { data: rs } = await db.from('guesty_reservations').select('id,listing_id,listing_name,guest_name,check_in,check_out,nights,source,confirmation_code,money_total').in('id', ids.slice(0, 300))
  const lids = Array.from(new Set((rs || []).map((r: any) => str(r.listing_id)).filter(Boolean)))
  const { data: ls } = lids.length ? await db.from('guesty_listings').select('id,nickname,title,building,address_city').in('id', lids) : { data: [] as any[] }
  const lmap = new Map<string, any>((ls || []).map((l: any) => [str(l.id), l]))
  // An open departure clean still linked to the cancelled stay.
  const { data: ts } = await db.from('breezeway_tasks_sync').select('linked_reservation_id,scheduled_date,status,name').in('linked_reservation_id', ids.slice(0, 300))
  const clean = new Map<string, string>()
  for (const t of (ts || []) as any[]) if (/departure/i.test(str(t.name)) && !/delet|cancel|finish|complet/i.test(str(t.status))) clean.set(str(t.linked_reservation_id), str(t.scheduled_date).slice(0, 10))
  return (rs || []).map((r: any) => {
    const l = lmap.get(str(r.listing_id))
    const unit = l ? (str(l.nickname) || str(l.title)) : (str(r.listing_name) || 'Unit')
    return {
      id: str(r.id), at: '', unit, market: marketOf(l?.building, l?.address_city, unit), building: l ? rollupBuilding(l.building, unit) : null,
      guest: str(r.guest_name), checkIn: str(r.check_in).slice(0, 10), checkOut: str(r.check_out).slice(0, 10), nights: num(r.nights),
      source: str(r.source), code: str(r.confirmation_code), total: num(r.money_total), cleanTaskDate: clean.get(str(r.id)) || null, posted: false,
    }
  })
}

export async function runCancelWatch(opts: { dry?: boolean } = {}): Promise<{ ok: boolean; fresh: number; posted: number; seeded?: boolean; error?: string }> {
  try {
    const db = supabaseAdmin()
    const today = todayEt()
    const { data } = await db.from('guesty_reservations').select('id,status,check_in,check_out').ilike('status', 'cancel%').gte('check_out', today).limit(3000)
    const before = cleanCancelState(await getSettingFresh<unknown>(CANCEL_KEY, null))
    const nowIso = new Date().toISOString()
    const { fresh, state } = stampCancellations((data || []).map((r: any) => ({ id: str(r.id), status: str(r.status), checkIn: str(r.check_in).slice(0, 10), checkOut: str(r.check_out).slice(0, 10) })), before, nowIso, today)
    let posted = 0
    const todo = unposted(state)
    if (todo.length && !opts.dry) {
      const rules = await getSlackRules()
      for (const r of await details(todo)) {
        const ch = channelFor(rules, groupForBuilding(rules, r.building), 'housekeeping')
        if (!ch) { state.seen[r.id].posted = true; continue }
        const res = await draft({ eventKey: 'reservation_cancel', groupKey: 'cancel:' + r.id, building: r.building, channelId: ch, body: cancelMessage(r), summary: 'Cancellation: ' + r.unit + ' ' + r.checkIn, itemCount: 1 }, rules).catch((e: any) => ({ ok: false, reason: String(e?.message || e) }))
        // Outside the window: keep it for the next run. Anything else (sent, switched off, already said): done.
        if ((res as any).ok) posted++
        if (!(res as any).ok && /window/i.test(String((res as any).reason || ''))) continue
        state.seen[r.id].posted = true
      }
    }
    if (!opts.dry) await setSetting(CANCEL_KEY, state, 'cancel-watch')
    return { ok: true, fresh: fresh.length, posted, seeded: !before.seeded }
  } catch (e: any) {
    return { ok: false, fresh: 0, posted: 0, error: String(e?.message || e).slice(0, 200) }
  }
}

/** Today → Cancellations: the ones the watch caught in the last `days` days, newest first. */
export async function recentCancellations(days = 7): Promise<CancelRow[]> {
  const s = cleanCancelState(await getSettingFresh<unknown>(CANCEL_KEY, null))
  const since = new Date(Date.now() - days * 86400000).toISOString()
  const ids = Object.keys(s.seen).filter(k => s.seen[k].at >= since)
  const rows = await details(ids)
  for (const r of rows) { r.at = s.seen[r.id]?.at || ''; r.posted = !!s.seen[r.id]?.posted }
  return rows.sort((a, b) => b.at.localeCompare(a.at) || a.checkIn.localeCompare(b.checkIn))
}
