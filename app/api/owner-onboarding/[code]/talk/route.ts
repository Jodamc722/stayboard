// TALKING POINTS FOR A CALL (Lighthouse revamp PR 4, 2026-12-10). A short brief from the record for whoever is calling
// a late or quiet owner: what is done, what is missing, the dates and the reminders sent. Rules only
// (lib/owner-onboard-next talkingPoints), no model call. Read-only: it never emails or messages anyone.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { readRecord } from '@/lib/owner-onboard-server'
import { trackOf, unitsOf } from '@/lib/owner-onboard'
import { liveSinceFor } from '@/lib/owner-onboard-list'
import { talkingPoints } from '@/lib/owner-onboard-next'

export const dynamic = 'force-dynamic'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET(_: NextRequest, { params }: { params: { code: string } }) {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  const r = await readRecord(params.code)
  if (!r) return NextResponse.json({ ok: false, error: 'No such onboarding link.' }, { status: 404 })
  const today = todayET()
  const liveDate = r.deal?.liveDate || ''
  const live = r.steps.find(s => s.key === 'live')?.status === 'done'
  const since = !live && liveDate && liveDate <= today ? await liveSinceFor(r) : ''
  const lines = talkingPoints({
    ownerName: r.custom.ownerName, property: [r.attach?.property, r.attach?.unitLabel].filter(Boolean).join(' · '),
    liveDate, liveSince: since, steps: r.steps.map(s => ({ key: s.key, status: s.status, date: s.date })),
    agreement: !!r.agreement, track: trackOf(r), remindLog: (r.remind?.log || []).map(l => ({ at: l.at, kind: l.kind })),
    callAt: r.call?.at || '', walk: r.walk?.doneAt ? 'done' : r.walk?.sentAt ? 'sent' : r.submittedAt || r.stock || Object.values(r.marks || {}).some(Boolean) ? 'needed' : '',  // as the list's index row (owner-onboard-server) units: unitsOf(r).length,
  }, today)
  return NextResponse.json({ ok: true, lines })
}
