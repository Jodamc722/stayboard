// THE ADMIN DESK — the data behind /admin (Jon, 2026-10-26).
//
// GET  → one row per listing (channels, score, last optimized, photos, reviews) and when it was
//        built. A saved copy, rebuilt three times a day (lib/desk-sync); ?refresh=1 (edit level) is
//        the page's Sync button: it rebuilds the desk and expires the saved blocked-units walk too.
// POST { op: 'snooze', key, days } (edit level) → hides one desk task until `days` from today (0 wakes it).
// POST { op: 'fee-exempt', id, on } (edit level) → marks a listing as having no cleaning fee on purpose
//        (or takes the mark off): it leaves the red "No cleaning fee" list and Eve's Slack message.
// The GET also carries the Expedia watch's last picture (lib/expedia-watch), drawn on the Desk tab.
// Blocked units are read by the page from /api/blocked-units, so the slow Guesty calendar walk
// never holds up the rest of the desk.
import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireLevel } from '@/lib/access'
import { buildAdminDesk, ADMIN_DESK_CACHE_TAG, FEE_EXEMPT_KEY, guidebookQueue, DESK_SNOOZE_KEY, DESK_KPI_KEY } from '@/lib/admin-desk'
import { kpiValues, withToday, type SnoozeMap, type KpiHistory } from '@/lib/admin-desk-shared'
import { expireDesk } from '@/lib/desk-sync'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { expediaDeskView } from '@/lib/expedia-watch'
import { feeDeskView, learnFromDesk } from '@/lib/fee-watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireLevel('admin-desk', 'view')
  if (!g.ok) return g.res
  try {
    if (req.nextUrl.searchParams.get('refresh') === '1') {
      const e = await requireLevel('admin-desk', 'edit')
      if (!e.ok) return e.res
      expireDesk()
    }
    const [desk, expedia, fees, snooze, history] = await Promise.all([buildAdminDesk(), expediaDeskView(), feeDeskView(),
      getSettingFresh<SnoozeMap>(DESK_SNOOZE_KEY, {}).catch(() => ({} as SnoozeMap)),
      getSettingFresh<KpiHistory>(DESK_KPI_KEY, {}).catch(() => ({} as KpiHistory))])
    const guidebooks = await guidebookQueue(desk.rows)
    // THE KPI TREND (Jon, 2026-12-19: "keep tabs on"): today's numbers are written into the daily history
    // whenever the desk is read and they changed, so the Tracking tab can show where each is heading.
    let kpiHistory: KpiHistory = history || {}
    try {
      const v = kpiValues(desk.rows, desk.today, { fees: fees?.study || null, expedia: expedia?.study || null, guidebooks })
      if (JSON.stringify((kpiHistory || {})[desk.today] || null) !== JSON.stringify(v)) {
        kpiHistory = withToday(kpiHistory, desk.today, v)
        await setSetting(DESK_KPI_KEY, kpiHistory, 'admin-desk')
      }
    } catch { /* the trend is a nicety; the desk still loads */ }
    return NextResponse.json({ ok: true, ...desk, expedia, fees, guidebooks, snooze: snooze || {}, kpiHistory })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireLevel('admin-desk', 'edit')
  if (!g.ok) return g.res
  try {
    const b: any = await req.json().catch(() => ({}))
    // The booking audit learns: a verdict on one line, or that it was fixed (lib/fee-watch).
    if (b.op === 'audit-learn') {
      const verdict = b.verdict === null ? null : ['real', 'expected', 'false'].indexOf(b.verdict) >= 0 ? b.verdict : undefined
      const r = await learnFromDesk({ key: String(b.key || ''), verdict, note: String(b.note || ''), fixed: typeof b.fixed === 'boolean' ? b.fixed : undefined }, String((g as any).access?.email || '') || 'admin-desk')
      return NextResponse.json(r, { status: r.ok ? 200 : 400 })
    }
    // SNOOZE (Jon, 2026-12-19: "snooze for a day or 2 days or 3 days"): { op: 'snooze', key, days } — days 0 wakes it now.
    if (b.op === 'snooze') {
      const key = String(b.key || '').slice(0, 300)
      const days = Math.max(0, Math.min(14, Math.round(Number(b.days) || 0)))
      if (!key) return NextResponse.json({ ok: false, error: 'No task.' }, { status: 400 })
      const who = String((g as any).access?.email || '') || 'admin-desk'
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
      const cur = (await getSettingFresh<SnoozeMap>(DESK_SNOOZE_KEY, {})) || {}
      const next: SnoozeMap = {}
      for (const k of Object.keys(cur)) if (String(cur[k]?.until || '') > today) next[k] = cur[k]   // drop the expired ones
      if (days === 0) delete next[key]
      else { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); next[key] = { until: d.toISOString().slice(0, 10), by: who, at: new Date().toISOString() } }
      const r = await setSetting(DESK_SNOOZE_KEY, next, who)
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'That did not save.' }, { status: 500 })
      return NextResponse.json({ ok: true, snooze: next })
    }
    const id = String(b.id || '').trim()
    if (b.op !== 'fee-exempt' || !/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ ok: false, error: 'Unknown request.' }, { status: 400 })
    const who = String((g as any).access?.email || '') || 'admin-desk'
    const cur = (await getSettingFresh<Record<string, any>>(FEE_EXEMPT_KEY, {})) || {}
    const next: Record<string, any> = { ...cur }
    if (b.on === false) delete next[id]; else next[id] = { by: who, at: new Date().toISOString() }
    const r = await setSetting(FEE_EXEMPT_KEY, next, who)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error || 'That did not save.' }, { status: 500 })
    revalidateTag(ADMIN_DESK_CACHE_TAG)
    return NextResponse.json({ ok: true, exempt: Object.keys(next).length })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
