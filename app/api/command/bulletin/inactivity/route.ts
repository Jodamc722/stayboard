// The board's inactivity scene (screensaver v2 PR B2): Jon and leaders only (same check as /live), never the TV.
// Shows every flag, the not-clocked-in one included, and the crew roll-up. Reads only; never sends.
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { isSuperadmin } from '@/lib/access'
import { inactivityBoard } from '@/lib/saver-inactivity'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const isLeader = (a: any) => isSuperadmin(a.email) || a.role === 'admin'
// Homebase rate-limits hard: one read per 3 minutes for every open board.
const cached = unstable_cache(async () => inactivityBoard(), ['saver-inactivity-board-v1'], { revalidate: 180 })

export async function GET() {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  if (!isLeader(gate.access)) return NextResponse.json({ ok: false, error: 'For leaders.' }, { status: 403 })
  try { return NextResponse.json({ ok: true, ...(await cached()) }, { headers: { 'cache-control': 'private, no-store' } }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 }) }
}
