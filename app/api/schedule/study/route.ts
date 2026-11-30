// WHO USUALLY WORKS A DAY, for the Suggest-a-schedule pop-up (Jon, 2026-11-30: "show you the schedule
// based on who's working. You can add or subtract people"). The schedule study (twelve weeks of finished
// Breezeway work) with Homebase's clocked days laid over it, cut down to what the pop-up draws:
//   GET ?date=YYYY-MM-DD → { weekday, weeks, gaps, people: [{ name, role, market, share, buildings, cleansPerDay, startsAt }] }
// `share` is how often that person works that weekday (0..1). Read-only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { scheduleStudy } from '@/lib/eve/schedule-study'
import { clockedDays } from '@/lib/eve/schedule-signals'
import { withSignals, DOW } from '@/lib/schedule-study-rules'
import { nameMatches } from '@/lib/person-name'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const date = String(req.nextUrl.searchParams.get('date') || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ ok: false, error: 'date required' }, { status: 400 })
  try {
    const dow = new Date(date + 'T12:00:00Z').getUTCDay()
    const [study, clocked] = await Promise.all([scheduleStudy(), clockedDays().catch(() => null)])
    const { people } = withSignals(study.people, clocked?.people || {}, [], (a, b) => nameMatches(a, b))
    return NextResponse.json({
      ok: true, date, weekday: DOW[dow], weeks: study.weeks, asOf: study.asOf,
      gaps: { same: study.practice.gapSameMin, move: study.practice.gapMoveMin },
      people: people.filter(p => p.active && p.role !== 'vendor').map(p => ({ name: p.name, role: p.role, market: p.market, share: p.weekdays[dow] || 0, buildings: p.buildings.slice(0, 2).map(b => b.name), cleansPerDay: p.cleansPerDay, startsAt: p.startsAt })),
    })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
