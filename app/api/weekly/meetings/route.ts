// /api/weekly/meetings — generate a meeting (Jon, 2026-12-21: "like the owner reports, where you generate a new meeting").
//   POST { from? } → the meeting for the Sunday-to-Saturday week starting `from` (default: the last full week).
//                    One meeting a week: a week that already has one returns it. Admins only; everyone with the
//                    page reads the list from GET /api/weekly.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { createMeeting } from '@/lib/weekly-meeting'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function POST(req: NextRequest) {
  const g = await requireAdmin('admin'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const by = String(g.access.email || '')
  const r = await createMeeting({ from: typeof b?.from === 'string' ? b.from : undefined, by, today: todayET() })
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 500, headers: NO_STORE })
  if (!r.existed) await logAdmin({ email: by, area: 'weekly-meeting', action: 'meeting-new', target: r.meeting.id, req })
  return NextResponse.json({ ok: true, meeting: r.meeting, existed: r.existed }, { headers: NO_STORE })
}
