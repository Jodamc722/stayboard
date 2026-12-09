// THE EXPEDIA WATCH, EACH MORNING (lib/expedia-watch; Jon, 2026-12-01). Reads every Expedia booking,
// and tells the leadership room when a promotion is on our bookings or a building's bookings jump: the
// first time each is seen, and on Mondays while one is still live. A quiet week says nothing.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
//
// By hand, as a signed-in admin:
//   ?dry=1               the picture and the message as they would read now. Posts nothing.
//   ?probe=<booking id>  where Guesty mentions a promotion, a rate plan or a discount on that booking
//                        (paths and short values; never guest or payment details).
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { probeReservation } from '@/lib/expedia-probe'
import { runExpediaWatch } from '@/lib/expedia-watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const q = req.nextUrl.searchParams
  const ids = (q.get('probe') || '').split(',').map(s => s.trim()).filter(s => /^[a-f0-9]{24}$/i.test(s)).slice(0, 4)
  if (ids.length) {
    const out = []
    for (const id of ids) out.push(await probeReservation(id))
    return NextResponse.json({ ok: true, probes: out })
  }
  // Hourly since 2026-12-09 (each new promo booking is posted within the hour); the Monday reminder only
  // on the morning run, 9 to 10am Eastern.
  const etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date())) % 24
  const r = await runExpediaWatch({ reminder: etHour === 9, dry: q.get('dry') === '1', by: 'expedia-watch' })
  return NextResponse.json(r)
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
