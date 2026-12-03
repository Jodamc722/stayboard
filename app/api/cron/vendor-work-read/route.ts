// VENDOR WORK, READ OFF THE OWNER STATEMENTS (lib/vendor-work; Jon, 2026-12-02). Each hour, while the
// switch on the Vendors page is on, up to thirty receipts attached to owner charges are read for who
// did the work, and each line is filed under its vendor.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
// By hand (a signed-in admin): ?dry=1 says what a run would do and reads nothing;
// ?force=1&limit=5 reads five now, with the switch off, and shows what was read.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runWorkRead } from '@/lib/vendor-work'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const q = req.nextUrl.searchParams
  return NextResponse.json(await runWorkRead({ dry: q.get('dry') === '1', force: q.get('force') === '1', limit: Number(q.get('limit')) || undefined, by: 'vendor-work-read' }))
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
