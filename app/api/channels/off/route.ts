// MARK A UNIT OFF A CHANNEL ON PURPOSE (Jon, 2026-12-18) — the checkboxes on each channel's tab
// of /channels. POST { ids: string[], channel: ChannelKey, off: boolean }. Full access on Channels.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { setChannelOff } from '@/lib/channel-off'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const g = await requireLevel('channels', 'full')
  if (!g.ok) return g.res
  let b: any = {}
  try { b = await req.json() } catch { /* empty body */ }
  const ids = Array.isArray(b.ids) ? b.ids.map(String).filter(Boolean).slice(0, 1000) : []
  if (!ids.length) return NextResponse.json({ ok: false, error: 'Pick at least one unit.' }, { status: 400 })
  const r = await setChannelOff(ids, String(b.channel || ''), b.off !== false, String(g.access?.email || 'team'))
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 400 })
  return NextResponse.json({ ok: true, offOnPurpose: r.map })
}
