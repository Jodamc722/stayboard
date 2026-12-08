// /api/gm/targets — the GM's own target for each KPI on the dashboard (Jon, 2026-12-07: the GM
// dashboard "should track and manage all important KPIs").
//
//   GET  → { ok, targets: { <kpi key>: number } }
//   PUT  { key, value }   value: a number sets the target; null or '' clears it
//
// Admins only, like /api/gm. Kept in app_settings `gm_targets`. Nothing is seeded: a target is the
// business's own number, typed on the dashboard. A key that is not a KPI in the catalog
// (lib/gm-kpis.ts) is refused, so the setting can only ever hold targets.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { KPIS, isKpiKey, cleanTarget } from '@/lib/gm-kpis'

export const dynamic = 'force-dynamic'
const KEY = 'gm_targets'

function clean(raw: any): Record<string, number> {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') for (const k of KPIS) { const t = cleanTarget(k.fmt, (raw as any)[k.key]); if (t != null) out[k.key] = t }
  return out
}

export async function GET() {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  return NextResponse.json({ ok: true, targets: clean(await getSettingFresh<any>(KEY, {})) })
}

export async function PUT(req: NextRequest) {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  const b = await req.json().catch(() => null)
  const key = b && typeof b.key === 'string' ? b.key : ''
  if (!isKpiKey(key)) return NextResponse.json({ ok: false, error: 'That is not a KPI on the dashboard.' }, { status: 400 })
  const def = KPIS.find(k => k.key === key)!
  const clearing = b.value === null || b.value === '' || b.value === undefined
  const t = clearing ? null : cleanTarget(def.fmt, b.value)
  if (!clearing && t == null) return NextResponse.json({ ok: false, error: 'A target is a number' + (def.fmt === 'pct' ? ' from 0 to 100.' : def.fmt === 'score' ? ' from 0 to 5.' : ' of 0 or more.') }, { status: 400 })
  const cur = clean(await getSettingFresh<any>(KEY, {}))
  if (t == null) delete cur[key]; else cur[key] = t
  const w = await setSetting(KEY, cur, g.access.email || null)
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error || 'Could not save the target.' }, { status: 500 })
  return NextResponse.json({ ok: true, targets: cur })
}
