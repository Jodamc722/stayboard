// THE GUESTY OWNER, MADE WHEN THE LISTING IS (lib/owner-portal-auto; Jon, 2026-12-09). It rides on the
// listings sync (app/api/cron/guesty-catalog); this route runs it by hand. ?dry=1 shows what it would do.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runOwnerPortalAuto } from '@/lib/owner-portal-auto'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const dry = req.nextUrl.searchParams.get('dry') === '1'
  return NextResponse.json(await runOwnerPortalAuto({ dry, by: 'owner-portal-auto' }))
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
