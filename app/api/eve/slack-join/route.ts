// Jon-only: add Eve to every Slack channel she should be in (2026-12-10).
// GET  = dry run: the join list, the skip list with a reason each, and private rooms she is not in.
// POST {ids:[...]} = join exactly those ids, and only if the fresh plan still says to join them.
// Settings: app_settings eve_slack_join {exclude, skipCreators, include, allowShared}; see slack-join-rules.ts.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, isSuperadmin } from '@/lib/access'
import { joinPlan, runJoins } from '@/lib/eve/slack-join'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function gate() {
  const g = await requireAdmin('owner')
  if (!g.ok) return { ok: false as const, res: g.res }
  if (!isSuperadmin(g.access.email)) return { ok: false as const, res: NextResponse.json({ error: 'Only Jon can do this.' }, { status: 403 }) }
  return { ok: true as const, email: String(g.access.email || '') }
}

export async function GET() {
  const g = await gate()
  if (!g.ok) return g.res
  const p = await joinPlan()
  if (!p.ok) return NextResponse.json({ ok: false, error: p.error, config: p.config }, { status: 502 })
  return NextResponse.json({ ok: true, dryRun: true, config: p.config, ...p.plan, counts: { join: p.plan!.join.length, skip: p.plan!.skip.length, privateNotIn: p.plan!.privateNotIn.length, alreadyIn: p.plan!.alreadyIn } })
}

export async function POST(req: NextRequest) {
  const g = await gate()
  if (!g.ok) return g.res
  const body = await req.json().catch(() => ({} as any))
  if (body?.dryRun !== false || !Array.isArray(body?.ids) || !body.ids.length) {
    return NextResponse.json({ ok: false, error: 'Send {dryRun:false, ids:[...]} with the ids from the dry run (GET).' }, { status: 400 })
  }
  const r = await runJoins(body.ids, g.email)
  return NextResponse.json(r, { status: r.ok ? 200 : 502 })
}
