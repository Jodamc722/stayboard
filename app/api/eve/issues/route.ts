// GET /api/eve/issues — every guest issue followed to done: reported → glitch → Breezeway task →
// assigned → started → fixed → guest told, the missing link named, most urgent first.
// lib/eve/issue-chains.ts.
import { NextRequest, NextResponse } from 'next/server'
import { eveGate } from '../../agent/route'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { loadIssueChains } from '@/lib/eve/issue-chains'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  const r = await loadIssueChains()
  // ?count=1 — the number for the tab only. Eve's page asked for all of this (137 KB) on every open
  // just to show a count on a view most visits never look at (audit 2026-11-30).
  if (req.nextUrl.searchParams.get('count') === '1') return NextResponse.json({ ok: true, open: (r.issues || []).filter((i: any) => i.urgency !== 'done').length })
  return NextResponse.json({ ok: true, ...r })
}
