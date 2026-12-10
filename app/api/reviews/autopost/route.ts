// AUTO-POST SWITCH AND LOG (Jon via Hospitality, 2026-12-10; lib/review-autopost).
//   GET                         settings, today's count, the last 50 posts/holds   (view on Reviews)
//   POST { action: 'pause' }    stop auto-posting now                               (edit on Reviews: anyone can stop it)
//   POST { action: 'resume' | 'on' | 'off' }                                         (owner only: only Jon turns it on)
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, requireAdmin } from '@/lib/access'
import { setSetting } from '@/lib/app-settings'
import { readAutopost, readAutopostLog, postedTodayCount } from '@/lib/review-autopost'
import { AUTOPOST_KEY } from '@/lib/review-autopost-rules'

export const dynamic = 'force-dynamic'

export async function GET() {
  const gate = await requireLevel('reviews', 'view')
  if (!gate.ok) return gate.res
  const [settings, log, today, owner] = await Promise.all([
    readAutopost(), readAutopostLog(), postedTodayCount().catch(() => 0),
    requireAdmin('owner').then(g => g.ok).catch(() => false),
  ])
  return NextResponse.json({ ok: true, settings, today, log, canSwitch: owner })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  const action = String(b?.action || '')
  if (action === 'pause') {
    const g = await requireLevel('reviews', 'edit'); if (!g.ok) return g.res
    const cur = await readAutopost()
    const r = await setSetting(AUTOPOST_KEY, { ...cur, paused: true, pausedBy: String(g.access.email || ''), pausedAt: new Date().toISOString() }, g.access.email || null)
    return NextResponse.json({ ok: r.ok, error: r.error, settings: await readAutopost() })
  }
  if (action === 'resume' || action === 'on' || action === 'off') {
    const g = await requireAdmin('owner'); if (!g.ok) return g.res
    const cur = await readAutopost()
    const next = action === 'off' ? { ...cur, on: false } : { ...cur, on: action === 'on' ? true : cur.on, paused: false, pausedBy: null, pausedAt: null }
    const r = await setSetting(AUTOPOST_KEY, next, g.access.email || null)
    return NextResponse.json({ ok: r.ok, error: r.error, settings: await readAutopost() })
  }
  return NextResponse.json({ ok: false, error: 'action must be pause, resume, on or off' }, { status: 400 })
}
