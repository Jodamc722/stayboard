// THE NIGHTLY GUESTY V3 REHEARSAL (Jon, 2026-12-18: "Fix it").
//
// While Lighthouse still runs on Guesty's legacy reservation API (switch `guesty_v3.sync` = 'shadow'), this
// rebuilds EVERY booking checking out from 30 days ago onward through the v3 API and compares it with the row
// the legacy feed wrote: field by field, by channel (Booking.com, direct, owner stays and the rest the 5-minute
// parallel run rarely sees), and the totals the screens show (Revenue by month, arrivals and departures, door-code
// custom fields). It reads Guesty and writes only the summary row app_settings `guesty_v3_rehearsal`.
// It does nothing when the switch is 'off' or 'on'. Scheduled at 08:07 UTC (3:07 AM Eastern), away from the
// 5-minute sync's marks and the 09:35 full resync.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  // The scheduler, or the owner only: a run reads every booking in the window from Guesty.
  const gate = await requireCron(req, { fallback: async () => { const { requireAdmin, isSuperadmin } = await import('@/lib/access'); const g: any = await requireAdmin('owner'); return { ok: !!g.ok && isSuperadmin(g.access?.email), access: g.access || null } } })
  if (!gate.ok) return gate.res
  try {
    // One at a time: never two rehearsals at once, even when a person presses Run now near the scheduled run.
    const skip = await tooSoon('guesty-v3-rehearsal', 30)
    if (skip) return NextResponse.json({ ok: true, ...skip })
    const { getSettingFresh } = await import('@/lib/app-settings')
    const { V3_SWITCHES_KEY, readSwitches } = await import('@/lib/guesty-v3-rules')
    const sw = readSwitches(await getSettingFresh<any>(V3_SWITCHES_KEY, null))
    if (sw.sync !== 'shadow') return NextResponse.json({ ok: true, skipped: 'guesty_v3.sync is ' + sw.sync })
    const { rehearsalV3 } = await import('@/lib/guesty-v3')
    const s = await rehearsalV3({ budgetMs: 250_000 })
    return NextResponse.json({ ok: true, at: s.at, compared: s.compared, clean: s.clean, missingInV3: s.missingInV3.count, extraInV3: s.extraInV3.count, partial: s.partial || s.legacyPartial, errors: s.errors.length, ...(s.saveError ? { saveError: s.saveError } : {}) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

const receipted = withRouteReceipt<NextRequest>('guesty-v3-rehearsal', run, { count: (b) => (typeof b.compared === 'number' ? b.compared : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
