// THE SCREENSAVER'S MONTH READ: JON ONLY (Jon 2026-12-11 5:57 PM ET: "Everyone else should not have that").
// Booked room revenue for the current month vs the 2026 budget. The gate is the owner check on the signed-in email
// (requireAdmin('owner') = lib/access isSuperadmin, the same check as his private tab), so no other login ever gets
// a dollar or a percentage from here. The DRR forecast line stays off until Dana confirms its basis matches.
// Spec: /mnt/project-files/screensaver/screensaver-v2-spec.md, PR A item 2.
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { pctOf } from '@/lib/bulletin-saver'

export const dynamic = 'force-dynamic'

const BUDGET_VERSION = 'pnl-budget-2026'

export async function GET() {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  try {
    const month = etDay().slice(0, 7)
    const sb: any = supabaseAdmin()
    let booked = 0, rows = 0
    for (let from = 0; from < 5000; from += 1000) {
      const { data, error } = await sb.from('rev_unit_month').select('net_accom').eq('month', month).eq('kind', 'live').range(from, from + 999)
      if (error) throw error
      for (const r of (data || []) as any[]) { booked += Number(r.net_accom) || 0; rows++ }
      if (!data || data.length < 1000) break
    }
    const { data: b } = await sb.from('rev_budget_month').select('net_accom').eq('month', month).eq('scope', 'portfolio').eq('version', BUDGET_VERSION).maybeSingle()
    const budget = b && Number.isFinite(Number(b.net_accom)) ? Number(b.net_accom) : null
    if (!rows) return NextResponse.json({ ok: true, month, booked: null, budget, pct: null }, { headers: { 'cache-control': 'private, no-store' } })
    return NextResponse.json({ ok: true, month, booked: Math.round(booked), budget: budget == null ? null : Math.round(budget), pct: budget == null ? null : pctOf(booked, budget) }, { headers: { 'cache-control': 'private, no-store' } })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
