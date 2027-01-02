// EVENING PASS: the "Expected time" block on tomorrow's open departure cleans (lib/expected-task-line).
// 6:40 PM Eastern. Off unless app_settings expected_hours.taskLine is true.
// GET ?dry=1[&date=YYYY-MM-DD] (signed-in schedule editor) → the plan, nothing written, switch or not.
import { NextRequest, NextResponse } from 'next/server'
import { cronAllowed } from '@/lib/cron-auth'
import { atEasternHour } from '@/lib/et-clock'
import { requireLevel } from '@/lib/access'
import { getSettingFresh } from '@/lib/app-settings'
import { EXPECTED_HOURS_KEY, readExpectedCfg } from '@/lib/expected-hours-rules'
import { stampDay } from '@/lib/expected-task-line'
import { recordAssumed } from '@/lib/expected-hours'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const tomorrowET = () => new Date(Date.now() + 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams
  const cron = cronAllowed(req).viaSecret
  if (!cron) {
    const g = await requireLevel('schedule', 'edit').catch(() => null)
    if (!g || !g.ok) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 401 })
    const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.get('date') || '') ? String(sp.get('date')) : tomorrowET()
    // A person only ever gets the dry plan here; the writes are the scheduled run's.
    return NextResponse.json(await stampDay(date, { dry: true }))
  }
  if (!atEasternHour(18)) return NextResponse.json({ ok: true, skipped: 'daylight-saving twin — this job runs at 6 PM Eastern' })
  // Assumed unit times (Jon 1-2 "notify me"): recorded every evening, whatever the task-line switch says. Read by the
  // morning "Needs you" list (units first seen since the last list). Never writes to Breezeway.
  const assumed = await recordAssumed(tomorrowET()).catch((e: any) => ({ ok: false, total: 0, added: [] as string[], error: String(e?.message || e).slice(0, 200) }))
  const cfg = readExpectedCfg(await getSettingFresh<any>(EXPECTED_HOURS_KEY, null).catch(() => null))
  if (!cfg.taskLine) return NextResponse.json({ ok: true, assumed, skipped: 'expected_hours.taskLine is off' })
  return NextResponse.json({ assumed, ...(await stampDay(tomorrowET(), { dry: false })) })
}
