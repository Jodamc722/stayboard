// The Learning summary card (Learning system PR 1): read-only counts for the last 7 days against the 7 before.
// Same gate as the memory audit (Eve admins, VR logins).
import { NextResponse } from 'next/server'
import { eveGate } from '../../agent/route'
import { isVrLogin, hotelOnlyRes } from '@/lib/vr-gate'
import { learningSummary } from '@/lib/learning/summary'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await eveGate()
  if (!gate.ok) return gate.res
  if (!isVrLogin(gate.access)) return hotelOnlyRes()
  try { return NextResponse.json({ ok: true, ...(await learningSummary()) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
