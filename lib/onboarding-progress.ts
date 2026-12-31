// ONBOARDING PROGRESS IN THE ONBOARDING REPORT (Jon, 2026-12-29: "the owner onboarding side where we can see where
// they're at in progress … some of that data gets ported into the owner onboarding reports, and the reports, once
// generated and approved, they should be able to see from their owner onboard portal").
//
// The rules, pure (no reads, no writes), so plain node tests them (lib/__tests__/onboarding-progress.test.mjs). The reads
// and writes are lib/onboarding-reports.ts.
//
// WHAT CROSSES OVER, AND NOTHING ELSE. The onboarding record holds things an owner's report must never repeat: team
// notes, step notes, owner notes and to-dos, Wi-Fi and door access, the W-9 and bank details, the fee, who is assigned.
// So this file takes a short list of plain facts (Facts) and builds the section from those alone; a field that is not in
// Facts cannot reach a report. Wording is ours, never copied from a note.

export type StepStatus = 'todo' | 'doing' | 'done'
export type KV = { k: string; v: string }
export type ProgressRow = {
  key: string; label: string; status: StepStatus; date: string
  /** what the owner reads beside the step; editable in the report */
  line: string
  /** the wording Lighthouse wrote, so an update knows whether somebody has typed over it (never sent to the owner) */
  auto?: string
}
export type ProgressSection = {
  headline: string; subtitle: string; asOf: string; liveDate: string
  done: number; total: number
  rows: ProgressRow[]
  /** the home, as the owner told us */
  home: KV[]
  /** work on the home itself: the walkthrough and the onboarding clean */
  work: { what: string; unit: string; date: string; done: boolean }[]
  note?: string
}

export type Facts = {
  today: string
  paperworkOnly: boolean
  /** steps the link does not ask for ('supplies', 'paperwork') */
  notAsked: string[]
  steps: { key: string; status: string; date: string }[]
  units: { label: string; bedrooms: number; bathrooms: number; guests: number; beds: Record<string, number>; sofaBed: boolean; washer: boolean }[]
  liveDate: string
  callAt: string
  supplies: { total: number; have: number; toGet: number; /** nobody has said yet */ toCheck: number; answered: boolean } | null
  order: '' | 'sent' | 'approved' | 'self' | 'changes'
  walkedOn: string
  work: { what: string; unit: string; date: string; done: boolean }[]
}

const STEP_LABEL: Record<string, string> = { details: 'Your home', supplies: 'Supplies check', paperwork: 'Payouts and tax', photos: 'Photos', listing: 'Listing', guesty: 'Booking system', call: 'Onboarding call', live: 'Live' }
const ORDER = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live']
const isDay = (s: unknown) => /^\d{4}-\d{2}-\d{2}/.test(String(s || ''))
/** "Jan 4", with the year only when it is not this one. */
export function dayText(iso: string, today = ''): string {
  if (!isDay(iso)) return ''
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z')
  const y = String(iso).slice(0, 4) !== String(today || iso).slice(0, 4)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(y ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}
/** The call time for the owner. The booking form saves Miami wall time with no zone ("2026-12-31T10:30"), and new Date()
 *  reads that as UTC on the server, so 10:30 AM printed as 5:30 AM (12-31, an owner's deck). A zone-less time is shown as
 *  written; a time with a zone or Z is shown in Miami time. */
export const callText = (iso: string) => {
  const opts = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } as const
  const wall = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2}(\.\d+)?)?$/.exec(String(iso || ''))
  if (wall) { const d = new Date(wall[1] + ':00Z'); return Number.isFinite(+d) ? d.toLocaleString('en-US', { ...opts, timeZone: 'UTC' }) : '' }
  const d = new Date(iso); return Number.isFinite(+d) ? d.toLocaleString('en-US', { ...opts, timeZone: 'America/New_York' }) : ''
}
const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)

/** One step, in the owner's words. */
function lineFor(key: string, status: StepStatus, f: Facts): string {
  const done = status === 'done', doing = status === 'doing'
  const homes = f.units.length > 1 ? 'homes' : 'home'
  switch (key) {
    case 'details': return done ? `You told us about your ${homes}.` : `We still need the details of your ${homes}: size, beds and kitchen.`
    case 'supplies': {
      const s = f.supplies
      const order = f.order === 'approved' ? ' You approved the order list.' : f.order === 'self' ? ' You are ordering these yourself.' : f.order === 'sent' ? ' The order list is waiting for your review.' : f.order === 'changes' ? ' We are updating the order list with your changes.' : ''
      const left = s ? [s.toGet ? s.toGet + ' still to get' : '', s.toCheck ? s.toCheck + ' to check' : ''].filter(Boolean).join(', ') : ''
      const count = s && s.answered ? (left ? `${s.have} of ${plural(s.total, 'item')} ready, ${left}.` : `All ${plural(s.total, 'item')} are ready.`) : ''
      const walked = f.walkedOn ? ` Counted on our walkthrough on ${dayText(f.walkedOn, f.today)}.` : ''
      if (count) return count + walked + order
      return done ? 'The supplies check is finished.' : 'We still need to know what is already in the ' + homes + '.'
    }
    case 'paperwork': return done ? 'Your W-9 and payout details are in.' : 'We still need your W-9 and payout details. Send them in your owner portal.'
    case 'photos': return done ? 'Your listing photos are finished.' : doing ? 'We are arranging the photo shoot.' : 'The photo shoot comes once the home is ready.'
    case 'listing': return done ? 'Your listing is written and the photos are in.' : doing ? 'We are writing your listing and loading the photos.' : 'We write the listing once the photos are done.'
    case 'guesty': return done ? 'Your home is set up in our booking system.' : doing ? 'We are setting your home up in our booking system.' : 'We set your home up in our booking system next.'
    case 'call': return done ? 'We walked you through the listing and the pricing strategy.' : f.callAt ? 'Scheduled for ' + callText(f.callAt) + '.' : 'We will go through the listing and the pricing strategy together.'
    case 'live': return done ? `Your ${homes === 'homes' ? 'homes are' : 'home is'} live and taking bookings.` : f.liveDate ? `Planned for ${dayText(f.liveDate, f.today)}.` : 'We will confirm the date with you.'
    default: return ''
  }
}

const bedText = (u: Facts['units'][number]) => Object.entries(u.beds || {}).filter(([, n]) => n > 0).map(([b, n]) => n + ' ' + b).concat(u.sofaBed ? ['sofa bed'] : []).join(', ')
const unitText = (u: Facts['units'][number]) => [u.bedrooms === 0 ? 'Studio' : plural(u.bedrooms, 'bedroom'), plural(u.bathrooms, 'bath'), 'sleeps ' + u.guests].join(', ')

export function buildProgress(f: Facts): ProgressSection {
  const skip = new Set(f.notAsked)
  const keys = f.paperworkOnly ? ['paperwork'] : ORDER.filter(k => !skip.has(k))
  const rows: ProgressRow[] = keys.map(key => {
    const s = f.steps.find(x => x.key === key)
    const status: StepStatus = s?.status === 'done' ? 'done' : s?.status === 'doing' ? 'doing' : 'todo'
    const line = lineFor(key, status, f)
    return { key, label: STEP_LABEL[key], status, date: status === 'done' && isDay(s?.date) ? String(s!.date).slice(0, 10) : '', line, auto: line }
  })
  const done = rows.filter(r => r.status === 'done').length
  const home: KV[] = f.units.length === 1
    ? [{ k: 'Size', v: unitText(f.units[0]) }, { k: 'Beds', v: bedText(f.units[0]) }, { k: 'Laundry', v: f.units[0].washer ? 'Washer and dryer in the unit' : '' }].filter(x => x.v)
    : f.units.map(u => ({ k: u.label, v: [unitText(u), bedText(u)].filter(Boolean).join(' · ') }))
  return {
    headline: done === rows.length ? 'Your onboarding is complete' : 'Where your onboarding stands',
    subtitle: `${done} of ${rows.length} ${rows.length === 1 ? 'step' : 'steps'} done as of ${dayText(f.today, f.today)}.`,
    asOf: f.today, liveDate: f.liveDate && isDay(f.liveDate) ? f.liveDate.slice(0, 10) : '',
    done, total: rows.length, rows, home, work: f.work.slice(0, 12),
  }
}

/** What an update compares: the facts on the slide, not the wording and not the date it was read. */
export const progressKey = (s: ProgressSection | null | undefined): string => (!s ? '' : JSON.stringify([
  (s.rows || []).map(r => [r.key, r.status, r.date, r.auto || r.line]), s.liveDate || '', s.home || [], s.work || [],
]))
export const progressChanged = (inReport: ProgressSection | null | undefined, now: ProgressSection): boolean => progressKey(inReport) !== progressKey(now)

/** House checklist lines ("What is still open") that the record proves are finished. */
const PROVES: { re: RegExp; ok: (s: ProgressSection) => boolean }[] = [
  { re: /^w-?9\b/i, ok: s => stepDone(s, 'paperwork') },
  { re: /^ach\b/i, ok: s => stepDone(s, 'paperwork') },
  { re: /^professional photos$/i, ok: s => stepDone(s, 'photos') },
  { re: /^listing written and live/i, ok: s => stepDone(s, 'live') && stepDone(s, 'listing') },
]
const stepDone = (s: ProgressSection, k: string) => (s.rows || []).some(r => r.key === k && r.status === 'done')

/**
 * Put the progress into a report. Used when the report is made, connected, or updated.
 *   · Lines somebody has typed over are kept while the step has not moved; once it has moved, the old words would be
 *     wrong, so the new line replaces them. A typed headline, subtitle or note is kept.
 *   · The go-live date on "What happens next" follows the onboarding while it still says what Lighthouse put there.
 *   · Finished items on "What is still open" are ticked. They stay in the list, because the list can be saved as the house
 *     standard (/api/reports/standard) and the next owner needs all of it.
 */
export function applyProgress<T extends Record<string, any>>(content: T, now: ProgressSection): T {
  const c: any = JSON.parse(JSON.stringify(content || {}))
  const was: ProgressSection | null = c.progress && Array.isArray(c.progress.rows) ? c.progress : null
  const rows = now.rows.map(r => {
    const p = was?.rows.find(x => x.key === r.key)
    const typed = !!p && p.auto != null && p.line !== p.auto
    return typed && p!.status === r.status ? { ...r, line: p!.line } : r
  })
  const typedHead = was && was.headline && !/^(Your onboarding is complete|Where your onboarding stands)$/.test(was.headline)
  const typedSub = was && was.subtitle && !/^\d+ of \d+ steps? done as of /.test(was.subtitle)
  c.progress = { ...now, rows, ...(typedHead ? { headline: was!.headline } : {}), ...(typedSub ? { subtitle: was!.subtitle } : {}), ...(was?.note ? { note: was.note } : {}) }
  if (now.liveDate && Array.isArray(c.nextup?.rows)) {
    const row = c.nextup.rows.find((r: any) => /^target go-live$/i.test(String(r?.k || '')))
    const old = was?.liveDate ? dayText(was.liveDate, '') : ''
    if (row && (!String(row.v || '').trim() || /^to be set on this call$/i.test(row.v) || (old && row.v === old))) row.v = dayText(now.liveDate, '')
  }
  if (Array.isArray(c.checklist?.rows)) c.checklist.rows = c.checklist.rows.map((r: any) => { const { done: _d, ...rest } = r || {}; void _d; return PROVES.some(p => p.re.test(String(rest.item || '').trim()) && p.ok(now)) ? { ...rest, done: true } : rest })
  return c
}

// ── THE OWNER'S COPY ────────────────────────────────────────────────────────
/**
 * The report as the owner's portal shows it, made at the moment of approval. A hidden slide is not just hidden: its
 * content is taken out, because the page sends its content to the browser. The presenter's untidied notes, the amenity
 * working lists and Lighthouse's own markers go too.
 */
export function ownerCopy(content: Record<string, any>): Record<string, any> {
  const c: any = JSON.parse(JSON.stringify(content || {}))
  const KEEP = new Set(['meta', 'hero', 'omit', 'custom'])
  // STATEMENTS ARE NOT IN THE PORTAL AT ALL (Jon's standing rule), so that slide never crosses, sample or not. 'comms' is
  // never drawn, but its answers would travel with the page.
  c.omit = Array.from(new Set([...(Array.isArray(c.omit) ? c.omit.map(String) : []), 'statement', 'comms']))
  const omit: string[] = c.omit
  for (const k of omit) if (!KEEP.has(k)) delete c[k]
  if (c.notes) delete c.notes.recapDraft
  delete c.slideNotes
  delete c.uploads
  if (c.listings) { delete c.listings.catalog; for (const it of c.listings.items || []) { delete it.allPhotos; delete it.cleanPhotos } }
  if (c.progress) for (const r of c.progress.rows || []) delete r.auto
  if (c.meta) delete c.meta.ooCode
  return c
}

// ── DRAFT → WAITING → APPROVED ──────────────────────────────────────────────
export type ReportAction = 'submit' | 'approve' | 'sendback' | 'takedown' | 'refresh'
export type ReportState = 'draft' | 'waiting' | 'changes' | 'approved'
type Row = { approval?: string | null; approved_at?: string | null; updated_at?: string | null }

/** Where a report stands. An approved report that was edited afterwards is a draft again, with the approved copy still live. */
export function reportState(r: Row): { state: ReportState; inPortal: boolean; edited: boolean } {
  const inPortal = !!r.approved_at
  const edited = inPortal && !!r.updated_at && Date.parse(String(r.updated_at)) > Date.parse(String(r.approved_at)) + 1000
  const state: ReportState = r.approval === 'waiting' ? 'waiting' : r.approval === 'changes' ? 'changes' : inPortal && !edited ? 'approved' : 'draft'
  return { state, inPortal, edited }
}
/** Who may do what. Approving, sending back and taking down are Jon's alone; '' = allowed. */
export function actionBlocked(action: ReportAction, r: Row, isOwnerOfApp: boolean): string {
  const s = reportState(r)
  if ((action === 'approve' || action === 'sendback' || action === 'takedown') && !isOwnerOfApp) return 'Only Jon can approve, send back or take down an owner’s report.'
  if (action === 'approve' && s.state === 'approved') return 'This report is already approved.'
  if (action === 'submit' && s.state === 'waiting') return 'This report is already waiting for approval.'
  if (action === 'submit' && s.state === 'approved') return 'This report is already approved.'
  if (action === 'takedown' && !s.inPortal) return 'This report is not in the owner’s portal.'
  return ''
}
