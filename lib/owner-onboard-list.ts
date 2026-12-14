// THE LIST, WITH WHAT IT NEEDS TO SAY THE NEXT STEP (Lighthouse revamp PR 4, 2026-12-10). Server only.
// The index rows (lib/owner-onboard-server listRecords) plus, read from each active record and never stored:
//   · remind / remindOff / escalate  the next automatic reminder, worked out by lib/owner-onboard-remind remindState,
//                                    the same rules the cron sends by. Only kind, number and time leave the server.
//   · liveSince                      first check-in on any of the link's Guesty listings once the live date passed
//                                    (moved here from the route, PR 0).
// Used by GET /api/owner-onboarding and the summary route, so both read the same rows.
import 'server-only'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf, type OOIndexRow, type OORecord } from '@/lib/owner-onboard'
import { remindState } from '@/lib/owner-onboard-remind'
import { eventsOf, type OOEvt } from '@/lib/owner-onboard-next'
import { supabaseAdmin } from '@/lib/supabase-admin'

export type OOListRow = OOIndexRow & {
  remind?: { kind: string; n: number; dueAt: string; due: boolean } | null
  remindOff?: string
  escalate?: boolean
  paperworkOnly?: boolean
  /** team notes, trimmed (team-only list; never on the owner's page) */
  notes?: string
  /** what happened, newest first (Jon 12-14 brief) */
  events?: OOEvt[]
}

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function listWithNext(): Promise<OOListRow[]> {
  const rows = await listRecords()
  const active = rows.filter(r => !r.archived).slice(0, 120)
  const recs = new Map<string, OORecord>()
  await Promise.all(active.map(async r => { const rec = await readRecord(r.code).catch(() => null); if (rec) recs.set(r.code, rec) }))
  const now = Date.now()
  const out: OOListRow[] = rows.map(r => {
    const rec = recs.get(r.code)
    if (!rec) return r
    const st = remindState(rec, now)
    const plan = st.plans.slice().sort((a, b) => a.dueAt - b.dueAt)[0] || null
    const told = (rec.remind?.log || []).some(l => l.kind === 'escalate' && (!plan || l.about === plan.kind))
    return {
      ...r,
      remind: plan ? { kind: plan.kind, n: plan.n, dueAt: new Date(plan.dueAt).toISOString(), due: plan.due } : null,
      remindOff: st.on ? '' : st.why,
      escalate: st.escalate.length > 0 || (!!plan && plan.n > 3 && told),
      paperworkOnly: !!rec.custom?.paperworkOnly,
      notes: String(rec.teamNotes || '').replace(/\s+/g, ' ').trim().slice(0, 400),
      events: eventsOf(rec),
    }
  })
  return withLiveSince(out, recs)
}

/**
 * ALREADY TAKING GUESTS (Lighthouse revamp PR 0, 2026-12-10). 2023 Miami Road read "Nov 1, passed 38 days ago" while its six
 * units had 14 stays since Nov 1: the stage only moves when the steps are ticked. A link whose live date has passed and
 * whose Guesty listings (unit 1's attach, plus each unit's own) already have a stay that began gets liveSince, the first
 * check-in, and the list shows "Live since" instead of the late flag. Read-only; nothing on the record changes.
 */
async function withLiveSince<T extends OOIndexRow>(rows: T[], recs: Map<string, OORecord>): Promise<T[]> {
  const today = todayET()
  const late = rows.filter(r => !r.archived && r.stage !== 'Live' && r.liveDate && r.liveDate <= today).slice(0, 40)
  if (!late.length) return rows
  try {
    const idsBy = new Map<string, string[]>()
    await Promise.all(late.map(async r => {
      const rec = recs.get(r.code) || await readRecord(r.code).catch(() => null)
      const ids = [r.listingId, rec?.attach?.listingId, ...(rec ? unitsOf(rec).map(u => u.listingId) : [])].map(x => String(x || '').trim()).filter(Boolean)
      if (ids.length) idsBy.set(r.code, Array.from(new Set(ids)))
    }))
    const all = Array.from(new Set(Array.from(idsBy.values()).flat()))
    if (!all.length) return rows
    const { data } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,status')
      .in('listing_id', all).lte('check_in', today).in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').limit(2000)
    const first = new Map<string, string>()
    for (const x of (data || []) as any[]) { const l = String(x.listing_id), d = String(x.check_in || '').slice(0, 10); if (d && (!first.has(l) || d < first.get(l)!)) first.set(l, d) }
    return rows.map(r => {
      const ids = idsBy.get(r.code)
      if (!ids) return r
      const d = ids.map(i => first.get(i)).filter(Boolean).sort()[0]
      return d ? { ...r, liveSince: d } : r
    })
  } catch { return rows }
}

/** The first check-in on any of one record's Guesty listings, up to today ('' when none). For the talking points. */
export async function liveSinceFor(rec: OORecord, listingId = ''): Promise<string> {
  const ids = Array.from(new Set([listingId, rec.attach?.listingId, ...unitsOf(rec).map(u => u.listingId)].map(x => String(x || '').trim()).filter(Boolean)))
  if (!ids.length) return ''
  try {
    const { data } = await supabaseAdmin().from('guesty_reservations').select('check_in').in('listing_id', ids).lte('check_in', todayET())
      .in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').limit(1)
    return String(((data || []) as any[])[0]?.check_in || '').slice(0, 10)
  } catch { return '' }
}
