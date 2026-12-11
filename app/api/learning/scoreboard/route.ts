// The Learning scoreboard (Learning PR 2): per agent and week, approval rate and mean edit size. Read-only.
import { NextResponse } from 'next/server'
import { learningGate } from '../_gate'
import { scoreboard } from '@/lib/learning/board'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await learningGate()
  if (!g.ok) return g.res
  try { return NextResponse.json({ ok: true, ...(await scoreboard()) }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
