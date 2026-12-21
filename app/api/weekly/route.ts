// /api/weekly — the weekly meeting page's own data (lib/weekly-meeting.ts; rules: lib/weekly-meeting-rules.ts).
//   GET            → the saved page (bills, topics, action items), which week the meeting reviews, and the pending
//                    items no single board lists together: owner onboardings and the decision queues (lib/gm-home).
//   PUT { rev, doc } → save the page. Needs edit on Weekly meeting. 409 with the newer copy when someone else saved first.
// Last week's numbers are NOT here: the page reads them from /api/kpi, /api/reviews/kpi and /api/labor/report, so a
// figure in the meeting is the same figure as on the board that owns it, with that board's own money rule.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { logAdmin } from '@/lib/activity'
import { buildGmHome } from '@/lib/gm-home'
import { loadMeeting, saveMeeting } from '@/lib/weekly-meeting'
import { meetingWeek } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET() {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  try {
    const today = todayET()
    const [doc, gm] = await Promise.all([
      loadMeeting(),
      buildGmHome().then(h => ({ onboarding: h.onboarding, queue: h.queue, degraded: h.degraded }), e => ({ onboarding: null, queue: null, degraded: ['Pending items: ' + String(e?.message || e).slice(0, 120)] })),
    ])
    return NextResponse.json({ ok: true, today, week: meetingWeek(today), doc, pending: gm, canEdit: atLeast(g.access.levels['weekly'], 'edit') }, { headers: NO_STORE })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500, headers: NO_STORE })
  }
}

export async function PUT(req: NextRequest) {
  const g = await requireLevel('weekly', 'edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => null)
  if (!b || typeof b !== 'object' || !Number.isInteger(b.rev) || !b.doc || typeof b.doc !== 'object') return NextResponse.json({ ok: false, error: 'Nothing to save.' }, { status: 400, headers: NO_STORE })
  const by = String(g.access.email || '')
  const r = await saveMeeting(b.doc, b.rev, by)
  if (!r.ok && r.conflict) return NextResponse.json({ ok: false, conflict: true, doc: r.doc, error: 'Someone else changed this page first.' }, { status: 409, headers: NO_STORE })
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 500, headers: NO_STORE })
  await logAdmin({ email: by, area: 'weekly-meeting', action: 'save', req, detail: { rev: r.doc.rev, bills: r.doc.bills.length, topics: r.doc.topics.length, actions: r.doc.actions.length } })
  return NextResponse.json({ ok: true, doc: r.doc }, { headers: NO_STORE })
}
