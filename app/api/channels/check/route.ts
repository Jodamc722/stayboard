// RUN THE CHANNEL CHECK NOW (Jon, 2026-09-18: "creates a trigger if a listing is suspended").
//
// POST from the Refresh button on /channels (full access on the tab), or from the listings sync
// (app/api/cron/guesty-catalog chains into runChannelCheck directly — it does not go through HTTP).
// A cron bearer is accepted too so the job can be kicked by hand from a terminal.
//
// A person pressing Refresh gets Guesty's answer, not our copy checked against itself: the listings are re-read first
// (4 requests) unless that happened in the last two minutes (2026-12-30).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { cronAllowed } from '@/lib/cron-auth'
import { runChannelCheck } from '@/lib/channel-check'
import { listingsRefreshedAt, syncListings } from '@/lib/guesty'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: NextRequest) {
  const viaCron = cronAllowed(req).viaSecret
  if (!viaCron) {
    const g = await requireLevel('channels', 'full')
    if (!g.ok) return g.res
  }
  try {
    let pull = ''
    if (!viaCron) {
      try {
        const at = Date.parse((await listingsRefreshedAt()) || '')
        if (!(Date.now() - at < 120_000)) {
          // Guesty slow or short on requests: after 40 seconds, check the last copy rather than nothing.
          await Promise.race([syncListings(), new Promise<never>((_, no) => setTimeout(() => no(new Error('no answer in 40 seconds')), 40_000))])
        }
      } catch (e: any) { pull = 'Guesty could not be re-read, so this is the last copy (' + String(e?.message || e).slice(0, 160) + ')' }
    }
    const r = await runChannelCheck()
    return NextResponse.json(pull ? { ...r, errors: [...r.errors, pull] } : r)
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 })
  }
}
