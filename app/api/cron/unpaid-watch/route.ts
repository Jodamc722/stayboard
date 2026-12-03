// THE UNPAID WATCH, EVERY HOUR (lib/unpaid-watch; Jon, 2026-12-02). Reservations with money owed are
// said in the customer care room, tagging @ccs and Bernadette: the first time one needs collecting,
// the moment one passes its 48 hours, and once each morning while anything is owed.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
// ?dry=1 (a signed-in admin, by hand): the list and the message as they would read now. Posts nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runUnpaidWatch } from '@/lib/unpaid-watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await runUnpaidWatch({ dry: req.nextUrl.searchParams.get('dry') === '1', by: 'unpaid-watch' }))
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
