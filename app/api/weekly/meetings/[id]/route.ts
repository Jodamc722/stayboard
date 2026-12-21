// /api/weekly/meetings/[id] — one meeting.
//   GET                  → the meeting (view on Weekly meeting)
//   PUT { rev, meeting } → save it (edit on Weekly meeting). An admin's save is taken whole. Anyone else changes
//                          only the slides of the sections they are named on (lib/weekly-meeting-rules
//                          mergeMeetingEdit); the rest is kept as saved, whatever was sent. 409 with the newer copy
//                          when someone else saved first.
//   DELETE               → remove the meeting and its added slides (admins). The running lists are not touched.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, requireAdmin, isSuperadmin, type Access } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { getMeeting, saveMeetingDoc, deleteMeeting } from '@/lib/weekly-meeting'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const whoOf = (a: Access) => ({ email: String(a.email || '').trim().toLowerCase(), admin: isSuperadmin(a.email) || a.role === 'admin' })

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  const m = await getMeeting(params.id)
  if (!m) return NextResponse.json({ ok: false, error: 'That meeting does not exist.' }, { status: 404, headers: NO_STORE })
  return NextResponse.json({ ok: true, meeting: m }, { headers: NO_STORE })
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const g = await requireLevel('weekly', 'edit'); if (!g.ok) return g.res
  const b = await req.json().catch(() => null)
  if (!b || typeof b !== 'object' || !Number.isInteger(b.rev) || !b.meeting || typeof b.meeting !== 'object') return NextResponse.json({ ok: false, error: 'Nothing to save.' }, { status: 400, headers: NO_STORE })
  const who = whoOf(g.access)
  const r = await saveMeetingDoc(params.id, b.meeting, b.rev, who)
  if (!r.ok && r.conflict) return NextResponse.json({ ok: false, conflict: true, meeting: r.meeting, error: 'Someone else changed this meeting first.' }, { status: 409, headers: NO_STORE })
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 500, headers: NO_STORE })
  await logAdmin({ email: who.email, area: 'weekly-meeting', action: 'meeting-save', target: r.meeting.id, req, detail: { rev: r.meeting.rev, added: r.meeting.sections.reduce((a, s) => a + s.slides.length, 0) } })
  return NextResponse.json({ ok: true, meeting: r.meeting }, { headers: NO_STORE })
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const g = await requireAdmin('admin'); if (!g.ok) return g.res
  const r = await deleteMeeting(params.id)
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 500, headers: NO_STORE })
  await logAdmin({ email: String(g.access.email || ''), area: 'weekly-meeting', action: 'meeting-delete', target: params.id, req })
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
