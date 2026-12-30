// CLEAN ORDER PER CLEANER (Jon 12-30, lib/clean-order-rules). Off by default; a schedule editor turns it on for one
// cleaner and one day and saves the order.
//   GET  ?date=YYYY-MM-DD                          → that day's saved orders, for the markets this person runs
//   POST {date, market, cleaner, ids: [listingId]} → save one cleaner's order (ids: null = turn it off)
// Needs schedule:edit; market heads can only touch their own markets (lib/market-heads-rules). Same-site POST only.
// Every write leaves a logAdmin receipt (who, day, market, how many cleans, never names of guests).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { getSettingFresh } from '@/lib/app-settings'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAdmin } from '@/lib/activity'
import { MARKET_HEADS_KEY, cleanHeads, marketsFor } from '@/lib/market-heads-rules'
import { CLEAN_ORDER_KEY, MARKETS, readStore, setEntry, entryKey, okCleaner, okIds } from '@/lib/clean-order-rules'

export const dynamic = 'force-dynamic'

const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
/** Yesterday through 7 days ahead. */
function dayOk(d: unknown): string | null {
  const s = typeof d === 'string' ? d : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const t = todayET()
  return s >= addDays(t, -1) && s <= addDays(t, 7) ? s : null
}
function sameOrigin(req: NextRequest): boolean {
  const o = req.headers.get('origin')
  if (!o) return false
  try { return new URL(o).host === req.headers.get('host') } catch { return false }
}
// One app_settings row holds every day and market, so a write is a compare-and-swap on its updated_at (Vic, PR 691,
// same as the billing credits in PR 669): a read error refuses the write instead of saving over the store, and two
// heads saving at the same moment can't drop each other's order. The loser is told to try again.
async function readRow(): Promise<{ value: unknown; stamp: string | null }> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value, updated_at').eq('key', CLEAN_ORDER_KEY).limit(1)
  if (error) throw new Error('read')
  const row = Array.isArray(data) ? data[0] : null
  if (!row) return { value: null, stamp: null }
  let v: any = row.value
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { throw new Error('read') } }
  return { value: v, stamp: row.updated_at || null }
}
const BUSY = 'Someone else just saved an order. Try again.'
async function writeRow(value: unknown, stamp: string | null, by: string): Promise<{ ok: boolean; busy?: boolean }> {
  const row = { value: JSON.stringify(value), updated_by: by || null, updated_at: new Date().toISOString() }
  const db = supabaseAdmin().from('app_settings')
  if (stamp == null) {
    const { error } = await db.insert({ key: CLEAN_ORDER_KEY, ...row })
    return error ? { ok: false, busy: true } : { ok: true }
  }
  const { data, error } = await db.update(row).eq('key', CLEAN_ORDER_KEY).eq('updated_at', stamp).select('key')
  if (error) return { ok: false }
  return Array.isArray(data) && data.length ? { ok: true } : { ok: false, busy: true }
}

async function gate() {
  const g = await requireLevel('schedule', 'edit').catch(() => null)
  if (!g || !g.ok) return null
  const email = String(g.access.email || '')
  const heads = cleanHeads(await getSettingFresh<any>(MARKET_HEADS_KEY, null).catch(() => null))
  const admin = isSuperadmin(email) || g.access.role === 'admin'
  return { email, markets: marketsFor(email, heads, admin).markets as string[] }
}

export async function GET(req: NextRequest) {
  const g = await gate()
  if (!g) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 401 })
  const date = dayOk(new URL(req.url).searchParams.get('date'))
  if (!date) return NextResponse.json({ ok: false, error: 'pick a day from yesterday to a week ahead' }, { status: 400 })
  const day = readStore(await getSettingFresh<any>(CLEAN_ORDER_KEY, null).catch(() => null))[date] || {}
  const orders: Record<string, string[]> = {}
  for (const [k, e] of Object.entries(day)) if (g.markets.includes(k.split('|')[0])) orders[k] = e.ids
  return NextResponse.json({ ok: true, date, markets: g.markets, orders })
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 403 })
  const g = await gate()
  if (!g) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 401 })
  const b = await req.json().catch(() => ({} as any))
  const date = dayOk(b?.date)
  if (!date) return NextResponse.json({ ok: false, error: 'pick a day from yesterday to a week ahead' }, { status: 400 })
  if (!(MARKETS as readonly string[]).includes(b?.market) || !g.markets.includes(b.market)) return NextResponse.json({ ok: false, error: 'not your market' }, { status: 403 })
  if (!okCleaner(b?.cleaner)) return NextResponse.json({ ok: false, error: 'cleaner name not valid' }, { status: 400 })
  const ids = b?.ids === null ? null : okIds(b?.ids) ? (b.ids as string[]) : undefined
  if (ids === undefined) return NextResponse.json({ ok: false, error: 'order not valid' }, { status: 400 })
  const cur = await readRow().catch(() => null)
  if (!cur) return NextResponse.json({ ok: false, error: 'Could not read the order, try again.' }, { status: 503 })
  const next = setEntry(readStore(cur.value), date, entryKey(b.market, b.cleaner), ids, g.email, new Date().toISOString(), addDays(todayET(), -2))
  const r = await writeRow(next, cur.stamp, g.email)
  if (!r.ok) return NextResponse.json({ ok: false, error: r.busy ? BUSY : 'could not save' }, { status: r.busy ? 409 : 500 })
  await logAdmin({ email: g.email, area: 'clean-order', action: ids ? 'set' : 'off', target: date, detail: { market: b.market, cleans: ids ? ids.length : 0 }, req })
  return NextResponse.json({ ok: true, date, key: entryKey(b.market, b.cleaner), ids })
}
