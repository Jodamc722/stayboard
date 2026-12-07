// /api/gm — what the GM home adds to the boards it reads: every listing's live state and age, the
// owner onboardings, and the queues waiting on a decision. All of the work is in lib/gm-home.ts.
//
// ADMINS ONLY. The page is the general manager's (Jon, 2026-12-07: "build a full app homepage for
// GM"): it names owners in onboarding and counts money workflows, so it is gated by the one admin
// check, not by a role's level for the tab. Dollar amounts are not in this payload at all; the money
// tiles on the page come from /api/kpi and /api/revenue/sales, which apply the per-person money rule.
import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { requireAdmin } from '@/lib/access'
import { buildGmHome, GM_HOME_TAG } from '@/lib/gm-home'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireAdmin('admin')
  if (!g.ok) return g.res
  try {
    if (req.nextUrl.searchParams.get('fresh') === '1') revalidateTag(GM_HOME_TAG)
    return NextResponse.json(await buildGmHome())
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
