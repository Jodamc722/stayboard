// THE LISTING DESK, PRELOADED (lib/desk-sync; Jon, 2026-12-19). Rebuilds the desk's saved copy and
// its blocked-units walk at 6 AM, noon and 5 PM Eastern, so opening the desk never waits on a build.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { syncDesk } from '@/lib/desk-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await syncDesk()
  return NextResponse.json({ ok: r.desk.ok && r.blocked.ok, ...r })
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
