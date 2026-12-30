// THE "EXPECTED TIME" BLOCK, BY HAND (Jon 12-30 21:21Z: "the breezeway task ... That should be turned on. But it should
// be a manual ... ask."). A schedule editor presses "Add expected time" in the Scheduler for one day:
//   GET  ?date=YYYY-MM-DD → the plan (how many open departure cleans get the block, how many already have it). Nothing written.
//   POST {date}           → writes the block on that day's open departure cleans (lib/expected-task-line stampDay:
//                           description only, re-read right before each write, the team's own text never cut).
// The automatic paths (the 6:40 PM pass and the Scheduler push hook) stay behind expected_hours.taskLine, which is off.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { stampDay } from '@/lib/expected-task-line'
import { logAdmin } from '@/lib/activity'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const todayET = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
/** Today through 7 days ahead only: a past day's cleans are done, and far-off days will change. */
function dayOk(d: unknown): string | null {
  const s = typeof d === 'string' ? d : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const t = todayET()
  return s >= t && s <= addDays(t, 7) ? s : null
}
/** Same-site POST only (Vic's origin rule): the Origin header must be this host. */
function sameOrigin(req: NextRequest): boolean {
  const o = req.headers.get('origin')
  if (!o) return false
  try { return new URL(o).host === req.headers.get('host') } catch { return false }
}
const summary = (r: Awaited<ReturnType<typeof stampDay>>) =>
  'tasks' in r ? { ok: r.ok, date: r.date, dry: r.dry, planned: r.planned, changed: r.changed, failed: r.failed, already: (r.tasks || []).filter(t => !t.changed && !t.error).length } : r

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'edit').catch(() => null)
  if (!g || !g.ok) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 401 })
  const date = dayOk(new URL(req.url).searchParams.get('date'))
  if (!date) return NextResponse.json({ ok: false, error: 'pick today or a day in the next week' }, { status: 400 })
  return NextResponse.json(summary(await stampDay(date, { dry: true })))
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: 'bad origin' }, { status: 403 })
  const g = await requireLevel('schedule', 'edit').catch(() => null)
  if (!g || !g.ok) return NextResponse.json({ ok: false, error: 'not allowed' }, { status: 401 })
  const body = await req.json().catch(() => null)
  const date = dayOk(body?.date)
  if (!date) return NextResponse.json({ ok: false, error: 'pick today or a day in the next week' }, { status: 400 })
  // Vic 12-30: one run per day at a time (two taps would double the Breezeway calls). Per instance; the envelope is
  // replaced, so a run on another instance can never stack the block.
  if (running.has(date)) return NextResponse.json({ ok: false, error: 'already adding for this day; give it a minute' }, { status: 409 })
  running.add(date)
  try {
    const out = summary(await stampDay(date, { dry: false, max: 150 }))
    // A receipt for every manual Breezeway write: who, the day and the counts. Never task text.
    await logAdmin({ email: g.access.email, area: 'expected-time', action: 'add', target: date, detail: 'tasks' in out || 'planned' in out ? { planned: (out as any).planned, changed: (out as any).changed, failed: (out as any).failed } : { error: (out as any).error }, req }).catch(() => {})
    return NextResponse.json(out)
  } finally { running.delete(date) }
}
const running = new Set<string>()
