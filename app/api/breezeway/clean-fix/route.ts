// What lib/clean-fix would do right now: the cleans it would move or remove, and the ones it would ask about. Reads only.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { runCleanFix } from '@/lib/clean-fix'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const r = await runCleanFix({ dry: true })
  return NextResponse.json(r, { status: r.ok ? 200 : 502 })
}
