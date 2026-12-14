// /learning > Agents (Learning PR B): scoreboard, work tracker and training record. Read-only, behind the learning gate.
import { NextResponse } from 'next/server'
import { learningGate } from '../_gate'
import { agentsBoard } from '@/lib/learning/agents'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await learningGate()
  if (!g.ok) return g.res
  try { return NextResponse.json({ ok: true, ...(await agentsBoard()) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
