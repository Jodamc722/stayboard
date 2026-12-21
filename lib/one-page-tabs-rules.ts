// ONE-PAGE DESK, ROUND 2 pieces D + E (Jon 2026-12-18: the desk keeps "their scheduler, their inventory, any new
// properties coming online"). Pure, tested (lib/__tests__/one-page-tabs.test.mjs).
//   Inspections tab   this week's Breezeway inspection tasks for the market, from /api/one-page/week (kind =
//                     'inspections', the scheduler's one classifier). Read-only list; a tap opens the task sheet.
//                     Breezeway's mirror carries no pass / fail, so the tab shows done / due / late only.
//   New properties    homes still onboarding in the market (the owner-onboarding list), with go-live date, stage,
//                     status and next step. Owner = first name only. Rows whose market can't be told show on
//                     every desk, marked, so nobody misses a new home.
import type { WeekCard } from './one-page-move-rules'

export type InspState = 'done' | 'started' | 'late' | 'due'
export type InspRow = WeekCard & { state: InspState }
export type InspDay = { date: string; rows: InspRow[] }
export type InspView = { tiles: { today: number; todayDone: number; week: number; late: number; open: number }; days: InspDay[] }

export function inspState(c: Pick<WeekCard, 'done' | 'started' | 'date'>, today: string): InspState {
  if (c.done) return 'done'
  if (c.started) return 'started'
  return c.date < today ? 'late' : 'due'
}

/** This week's inspections, by day (today first), open ones before done ones inside a day. Unassigned
 *  inspections count as open, so they can be picked up from the sheet. */
export function inspectionsView(cards: WeekCard[], today: string): InspView {
  const rows: InspRow[] = cards.filter(c => c.kind === 'inspections').map(c => ({ ...c, state: inspState(c, today) }))
  const order: Record<InspState, number> = { late: 0, started: 1, due: 2, done: 3 }
  const byDay = new Map<string, InspRow[]>()
  for (const r of rows) { const a = byDay.get(r.date) || []; a.push(r); byDay.set(r.date, a) }
  const days = Array.from(byDay.keys()).sort().map(date => ({ date, rows: byDay.get(date)!.sort((a, b) => order[a.state] - order[b.state] || (a.time || '99').localeCompare(b.time || '99') || a.unit.localeCompare(b.unit)) }))
  const td = rows.filter(r => r.date === today)
  return {
    tiles: { today: td.length, todayDone: td.filter(r => r.state === 'done').length, week: rows.length, late: rows.filter(r => r.state === 'late').length, open: rows.filter(r => !r.assignees.length && r.state !== 'done').length },
    days,
  }
}

// ── NEW PROPERTIES ────────────────────────────────────────────────────────────────────────────────
export type NewProp = { key: string; name: string; liveDate: string | null; stage: string; status: string; late: boolean; next: string; nextWho: 'us' | 'owner' | 'none'; owner: string | null; market: string | null; units: number
  /** Round 2 brief: the onboarding steps as chips, and the Guesty skeleton listing (to stage its first task). */
  steps: { label: string; state: 'done' | 'doing' | 'todo' }[]; listingId: string | null }
export type NewPropIn = { code: string; name: string; liveDate?: string; stage?: string; status: { key: string; label: string }; next: { text: string; who: 'us' | 'owner' | 'none' }; complete: boolean; ownerName?: string; market: string | null; units?: number; steps?: string; listingId?: string
  /** First check-in once the live date passed (lib/owner-onboard-list): already taking guests. */
  liveSince?: string
  /** Eric's DRR unit roster `since` month (YYYY-MM) for this listing: his plan for when it goes live. */
  planSince?: string | null
  /** Eric's DRR unit roster lists this listing as live (status live). */
  planLive?: boolean }

/** First name only: "Ana María López" → "Ana". Nothing that looks like an email. */
export function firstNameOnly(s?: string | null): string | null {
  const w = String(s || '').trim().split(/\s+/)[0] || ''
  if (!w || /[@\d]/.test(w)) return null
  return w.slice(0, 24)
}

/** The onboarding record's step letters (OO_STEPS order; d done, g in progress, t to do) as labelled chips. */
const STEP_CHIP_LABELS = ['Home details', 'Supplies check', 'W-9 + bank', 'Photos', 'Listing', 'Guesty', 'Onboarding call', 'Live']
export function stepChips(steps?: string): { label: string; state: 'done' | 'doing' | 'todo' }[] {
  const s = String(steps || '')
  return STEP_CHIP_LABELS.map((label, i) => ({ label, state: s[i] === 'd' ? 'done' : s[i] === 'g' ? 'doing' : 'todo' }))
}

/** Homes still onboarding for one desk market ('All' = every market). Finished and archived ones leave. Earliest
 *  go-live first (late ones lead), no date last. */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2027-02" → "Feb 2027". */
export const monthWord = (ym: string) => { const [y, m] = ym.split('-').map(Number); return y && m ? MON[m - 1] + ' ' + y : ym }
/** DATA CHECK 12-21 (Dana): a home already taking guests (liveSince) is not "coming online" and leaves the list; a home whose
 *  start Eric's plan moved past this month (NoMad 718: Feb 2027) shows that month as its target, not "N days behind". */
export function planAdjust(rows: NewPropIn[], today: string): NewPropIn[] {
  const month = today.slice(0, 7)
  // Jon 12-21 ("Arya is live, all of them"): a unit that is live is never "coming online". Live = a stay already began, or
  // Eric's roster lists it live from this month or earlier (no later start planned).
  return rows.filter(r => !r.liveSince && !(r.planLive && (!r.planSince || r.planSince <= month))).map(r => r.planSince && /^\d{4}-\d{2}$/.test(r.planSince) && r.planSince > month && (!r.liveDate || r.liveDate.slice(0, 7) < r.planSince)
    ? { ...r, liveDate: r.planSince + '-01', status: { key: 'planned', label: 'Planned ' + monthWord(r.planSince) + " (Eric's plan)" } }
    : r)
}
export function newPropsFor(rows: NewPropIn[], market: string, showOwner = false): NewProp[] {
  // key is an opaque position, never the onboarding code: the code is the path of the owner's own page (Vic, PR 491).
  // The owner's first name only for people who can see owner onboarding (owner PII); everyone else gets null.
  return rows
    .filter(r => !r.complete && r.status.key !== 'archived')
    .filter(r => market === 'All' || !r.market || r.market === market || (market === 'NorthAll' && (r.market === 'Broward' || r.market === 'North')))
    .map(r => ({ key: '', name: r.name || 'New home', liveDate: r.liveDate || null, stage: r.stage || '—', status: r.status.label, late: r.status.key === 'late', next: r.next.text, nextWho: r.next.who, owner: showOwner ? firstNameOnly(r.ownerName) : null, market: r.market, units: Math.max(1, Number(r.units) || 1),
      steps: stepChips(r.steps), listingId: /^[A-Za-z0-9]{6,40}$/.test(String(r.listingId || '')) ? String(r.listingId) : null }))
    .sort((a, b) => (a.liveDate || '9999').localeCompare(b.liveDate || '9999') || a.name.localeCompare(b.name))
    .map((r, i) => ({ ...r, key: 'np' + i }))
}
