// ONE UNIT'S CALENDAR FOR A TASK DATE PICKER (Jon, 2026-12-16: "when we click to assign a date to a task, it
// shows the checkouts (from /calendar) so we know when we can book the next activity. This needs to be
// accurate and exact").
//
//   GET /api/schedule/occupancy?listingId=…&start=YYYY-MM-DD&days=42
//     → { ok, today, start, days[], stays[], blocks[], unsure[] } for that unit only
//
// The SAME loader as the multi-calendar (lib/multical-data loadMultiCal): the same live-stay rule, the same
// Guesty blocks, the same Eastern dates. The picker (components/StayDatePicker) turns it into day states
// with lib/occupancy-rules, which uses the calendar's own dayState. Read-only.
// Gate: anyone who can open the schedule OR add tasks (the Add task sheet lives in the app shell).
import { NextRequest, NextResponse } from 'next/server'
import { requireAnyLevel } from '@/lib/access'
import { loadMultiCal, isYmd, ymdET, plusDays } from '@/lib/multical-data'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: NextRequest) {
  const gate = await requireAnyLevel(['schedule', 'plan'], 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const listingId = String(sp.get('listingId') || '').trim()
  if (!listingId || listingId.startsWith('bz:')) return NextResponse.json({ ok: false, error: 'This unit has no Guesty calendar.' }, { status: 400 })
  const start = isYmd(String(sp.get('start') || '')) ? String(sp.get('start')) : plusDays(ymdET(new Date()), -7)
  const days = Math.min(43, Math.max(7, Number(sp.get('days')) || 42))
  try {
    const mc = await loadMultiCal({ start, days, listingIds: [listingId], maxDays: 43 })
    return NextResponse.json({ ok: true, today: mc.today, start: mc.start, days: mc.days, stays: mc.stays.map(s => ({ id: s.id, guest: s.guest, ci: s.ci, co: s.co, nights: s.nights, source: s.source, owner: s.owner, ciTime: s.ciTime, coTime: s.coTime })), blocks: mc.blocks.map(b => ({ from: b.from, to: b.to, kind: b.kind, label: b.label })), unsure: mc.unsure, onCalendar: mc.units.length > 0 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
