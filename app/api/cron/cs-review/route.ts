// CS REVIEW DAILY LIST (lib/cs-review): once a day, one task on the agent desk for Customer Service ('service') naming
// how many claims and glitches it has not reviewed yet, and how many of its Flags and Denies are still standing. Keeps
// a single open row (source 'cs_review'): updates it, closes it when nothing is waiting. Writes only that desk row.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { csQueue } from '@/lib/cs-review-server'
import { APP_URL } from '@/lib/briefs/ui'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const q = await csQueue(500)
  if (!q.ready) return NextResponse.json({ ok: true, skipped: 'migration 198 (cs_reviews) not applied' })
  const open = q.rows.filter((r: any) => r.verdict === 'open').length
  const held = q.rows.length - open
  const db = supabaseAdmin()
  const { data: cur } = await db.from('agent_desk_tasks').select('id').eq('source', 'cs_review').neq('state', 'done').limit(1)
  const id = (cur as any[] | null)?.[0]?.id
  const now = new Date().toISOString()
  if (!q.rows.length) {
    if (id) await db.from('agent_desk_tasks').update({ state: 'done', done_at: now, updated_at: now }).eq('id', id)
    return NextResponse.json({ ok: true, count: 0 })
  }
  const title = `CS review: ${open} not reviewed, ${held} Flag or Deny standing`
  const detail = q.rows.slice(0, 15).map((r: any) => `${r.entity_type} · ${r.title || r.entity_id} · ${r.verdict}`).join('\n')
  const row = { title, detail, agent: 'service', area: 'guests', priority: 'now', link: APP_URL.replace(/\/$/, '') + '/cs-review', updated_at: now }
  const { error } = id
    ? await db.from('agent_desk_tasks').update(row).eq('id', id)
    : await db.from('agent_desk_tasks').insert({ ...row, state: 'needs', source: 'cs_review' })
  return NextResponse.json({ ok: !error, count: q.rows.length, error: error?.message }, { status: error ? 500 : 200 })
}
const receipted = withRouteReceipt('cs-review', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
