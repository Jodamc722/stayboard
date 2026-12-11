// JON'S PRIVATE TAB, data (lib/private-tracker). Owner only: requireAdmin('owner') checks the signed-in owner email.
// Not a feature key, so no role, per-person setting, API key (/api/v1) or partner feed reaches it.
//   GET            → the tracker (or { plan: null } until a plan is loaded)
//   POST { plan }  → load or replace the plan (app_settings 'owner_private_plan'); logged with logAdmin, no values
//   POST { shareRate, shareLabel } → set the share on the loaded plan (kept on loads); logged, no values
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { parsePlan, tracker, withShare, type PlanDoc, type Line } from '@/lib/private-tracker'

export const dynamic = 'force-dynamic'
const KEY = 'owner_private_plan'
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const plan = await getSettingFresh<PlanDoc | null>(KEY, null)
  if (!plan || !Array.isArray(plan.rows) || !plan.rows.length) return NextResponse.json({ ok: true, plan: null }, { headers: NO_STORE })
  const years = Array.from(new Set(plan.rows.map(r => Number(r.ym.slice(0, 4))))).sort()
  const baseYear = years[0]
  const { data, error } = await supabaseAdmin().from('rev_pnl_line').select('month,account,amount').eq('kind', 'actual').gte('month', baseYear + '-01').lte('month', (baseYear + 1) + '-12').limit(5000)
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500, headers: NO_STORE })
  const lines: Line[] = ((data || []) as any[]).map(l => ({ month: String(l.month), account: String(l.account), amount: Number(l.amount) || 0 }))
  return NextResponse.json({ ok: true, plan: { source: plan.source, shareLabel: plan.shareLabel, shareRate: plan.shareRate, loadedAt: plan.loadedAt || null }, t: tracker(plan, lines, baseYear) }, { headers: NO_STORE })
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const b = await req.json().catch(() => null)
  const by = String(g.access.email || '')
  const have = await getSettingFresh<PlanDoc | null>(KEY, null)
  if (b && b.plan == null && b.shareRate != null) {
    if (!have) return NextResponse.json({ ok: false, error: 'Load the plan first.' }, { status: 400, headers: NO_STORE })
    const s2 = withShare(have, b.shareRate, b.shareLabel)
    if (typeof s2 === 'string') return NextResponse.json({ ok: false, error: s2 }, { status: 400, headers: NO_STORE })
    const w2 = await setSetting(KEY, s2, by)
    if (!w2.ok) return NextResponse.json(w2, { status: 500, headers: NO_STORE })
    await logAdmin({ email: by, area: 'private', action: 'share-set', req })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  }
  const parsed = parsePlan(b?.plan, new Date().toISOString(), by)
  // A new plan keeps the share already set on the tab unless the file carries one.
  const p = typeof parsed === 'string' || !have || (b?.plan && b.plan.shareRate != null) ? parsed : { ...parsed, shareRate: have.shareRate, shareLabel: have.shareLabel }
  if (typeof p === 'string') return NextResponse.json({ ok: false, error: p }, { status: 400, headers: NO_STORE })
  const w = await setSetting(KEY, p, by)
  if (!w.ok) return NextResponse.json(w, { status: 500, headers: NO_STORE })
  await logAdmin({ email: by, area: 'private', action: 'plan-load', req, detail: { months: p.rows.length } })
  return NextResponse.json({ ok: true, months: p.rows.length }, { headers: NO_STORE })
}
