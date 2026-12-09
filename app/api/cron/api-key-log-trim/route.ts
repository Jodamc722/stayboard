// API KEY REQUEST LOG RETENTION (Security, 2026-12-09): one year. Daily, deletes older rows of api_key_requests only.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const cutoff = new Date(Date.now() - 365 * 86400_000).toISOString()
  const { error, count } = await supabaseAdmin().from('api_key_requests').delete({ count: 'exact' }).lt('at', cutoff)
  if (error && /api_key_requests|does not exist|schema cache/i.test(error.message)) return NextResponse.json({ ok: true, skipped: 'migration not applied' })
  return NextResponse.json({ ok: !error, count: count || 0, error: error?.message }, { status: error ? 500 : 200 })
}
const receipted = withRouteReceipt('api-key-log-trim', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
