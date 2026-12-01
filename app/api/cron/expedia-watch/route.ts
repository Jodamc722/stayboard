// THE EXPEDIA WATCH (Jon, 2026-12-01): a jump in Expedia bookings, and whether a promotion is attached.
// For now this route is the look at the live record that the watch needs first: `?probe=<reservation id>`
// as a signed-in admin returns where Guesty mentions a promotion, a rate plan or a discount on that
// booking (paths and short values; never guest or payment details). Posts nothing and changes nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { probeReservation } from '@/lib/expedia-probe'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const ids = (req.nextUrl.searchParams.get('probe') || '').split(',').map(s => s.trim()).filter(s => /^[a-f0-9]{24}$/i.test(s)).slice(0, 4)
  if (!ids.length) return NextResponse.json({ ok: true, note: 'Pass ?probe=<reservation id> to see where Guesty mentions a promotion on that booking.' })
  const out = []
  for (const id of ids) out.push(await probeReservation(id))
  return NextResponse.json({ ok: true, probes: out })
}
