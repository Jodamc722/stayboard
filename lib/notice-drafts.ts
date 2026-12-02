// ARRIVAL-DAY GMAIL DRAFTS for front-desk notices (Jon, 2026-08-18):
//
//   "Can we auto draft messages for the reservation front desk notices in the inbox the day of
//    arrival to share with the buildings."
//
// Every morning, each of TODAY's arrivals that has a notice on the desk and hasn't been sent gets
// a ready-to-send DRAFT in the configured Gmail mailbox — the same subject and body the desk's
// Draft button builds, addressed to the building. The human job left is: open Drafts, glance,
// send. Drafting rather than sending is deliberate: a building email that goes out wrong is a
// front-desk incident, so a person stays on the trigger.
//
// Exactly-once per notice via reservation_notices.draft_created_at. A notice already SENT (or
// marked sent in Guesty by the pull) never gets a draft. Elser-style PDF attachments cannot ride
// along automatically yet — those drafts get a bold reminder line at the top instead.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { mergeProperties, RESERVATION_EMAILS_KEY, type PropertyEmail } from './reservation-emails'
import { buildDraft, type Notice } from './reservation-draft'
import { draftGmail, draftStatus, deleteDraft, foundInSent, listGmailDrafts, inspectDraft, type GmailAttachment } from './gmail-send'
import { getToken as getGuestyToken } from './guesty'
import { writeCustomFields, readCustomFields, fieldIdOf } from './guesty-custom-fields'
import { getTaskAutomation, type TaskAutomationCfg } from './auto-inspections'
import { formPdfBase64, formKind } from './building-form'
import { cifFetch } from './guest-cif'
import { VERIFY_BUCKET } from './guest-id-check'
// ONE SYSTEM, TWO SESSIONS' PARTS (2026-08-19). A parallel session built the support-draft WATCH:
// every 20 minutes (and on board load) it checks Gmail for drafts that left the Drafts folder and
// marks those notices sent — locally AND in Guesty. This engine therefore only DRAFTS (with the
// generated form + the Slack note) and REGISTERS each draft on that watch; it never marks sent
// itself, so Guesty is written by exactly one code path.
import { watchSupportDraft, checkSupportDrafts, sweepSentInGmail, sweepGuestyFlag, closePastArrivals } from './support-drafts'
import { getSetting as getAppSetting, setSetting as setAppSetting } from './app-settings'

const str = (v: any) => typeof v === 'string' ? v : (v == null ? '' : String(v))
function ymdET(d: Date): string { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// ── jsPDF ON THE SERVER (Jon, 2026-08-19: "please be able to attach the form, it should work").
// The npm package, bundled with the function. A failure carries a real message into the cron's
// errors[] instead of dying silently.
//
// The CDN fallback is gone (2026-09-28 audit): it fetched JavaScript from a third-party host at run
// time and executed it with `new Function` inside a function holding the service-role key — a
// supply-chain door for a problem (the bundle dropping jspdf) that never happened. If the import
// ever fails, the error says so and the draft goes out with its "attach the form yourself" line.
let _srvJsPdf: any = null
async function loadServerJsPdf(): Promise<any> {
  if (_srvJsPdf) return _srvJsPdf
  let m: any
  try { m = await import('jspdf') }
  catch (e: any) { throw new Error('jsPDF unavailable: the npm import failed (' + String(e?.message || e).slice(0, 160) + ')') }
  const ctor = m && (m.jsPDF || m.default?.jsPDF || m.default)
  if (!ctor) throw new Error('jsPDF unavailable: the npm module did not expose a constructor')
  _srvJsPdf = ctor
  return ctor
}

// ── GUESTY, LIVE, AT THE MOMENT OF DRAFTING (Jon, 2026-08-19: "do not draft canceled
// reservations", "if unpaid please mention in red in the body like a warning", "the form is
// missing the ETA field and the # of adults"). The synced copy is hours old and stripped of
// guest counts — drafting is the one moment that must see Guesty's CURRENT truth: a same-day
// cancellation, the open balance, and the fields the building's form wants.
type LiveRes = { status: string; fullyPaid: boolean | null; balanceDue: number | null; eta: string | null; adults: number | null; children: number | null }
const isLiveStatus = (s: string) => /^(confirmed|checked_?in)$/i.test(s)
async function fetchLiveReservation(resId: string): Promise<LiveRes | null> {
  try {
    const token = await getGuestyToken().catch(() => '')
    if (!token || !resId) return null
    const BASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'
    // NO `fields` PARAM (2026-08-20). It was space-separated, Guesty wants commas, and a
    // mis-parsed list came back as a trimmed object with no guest count and no planned arrival —
    // which is exactly why unit 1809's Elser form printed blank ETA and blank guest numbers.
    // Fetch the whole reservation and probe for the fields; a few extra KB beats a blank form
    // that the building will reject.
    const r = await fetch(BASE + '/reservations/' + encodeURIComponent(resId),
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, cache: 'no-store' })
    if (!r.ok) return null
    const j: any = await r.json().catch(() => null)
    if (!j || typeof j !== 'object') return null
    const int = (v: any) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 && n < 100 ? n : null }
    const money = j.money && typeof j.money === 'object' ? j.money : {}
    const due = Number(money.balanceDue)

    // GUEST COUNT lives under a different key depending on channel and Guesty API version, so
    // probe every shape we have actually seen rather than betting on one.
    const G = j.guests && typeof j.guests === 'object' ? j.guests : null
    const NOG = j.numberOfGuests && typeof j.numberOfGuests === 'object' ? j.numberOfGuests : null
    const GD = j.guestsDetails && typeof j.guestsDetails === 'object' ? j.guestsDetails : null
    const adults = int(G?.adults) ?? int(NOG?.numberOfAdults) ?? int(GD?.adults)
      ?? int(j.adults) ?? int(j.guestsCount) ?? int(j.numberOfGuests) ?? int(GD?.numberOfGuests)
    const children = int(G?.children) ?? int(NOG?.numberOfChildren) ?? int(GD?.children) ?? int(j.children)

    // ETA: Guesty's plannedArrival, else the channel's check-in time, else the listing default.
    const etaRaw = j.plannedArrival || j.checkInTime || j.plannedArrivalTime
      || j?.listing?.defaultCheckInTime || j?.integration?.plannedArrival || ''
    const eta = String(etaRaw || '').trim().slice(0, 40) || null

    return {
      status: String(j.status || ''),
      fullyPaid: typeof money.isFullyPaid === 'boolean' ? money.isFullyPaid : null,
      balanceDue: Number.isFinite(due) ? Math.round(due * 100) / 100 : null,
      eta,
      adults,
      children,
    }
  } catch { return null }
}

/**
 * CANCELED-RESERVATION RETIREMENT. A booking canceled after its notice was filed must never reach
 * a building — and its draft must never be resurrected (unit 4418 taught us this live: the desk
 * kept discarding the canceled booking's draft, and the engine kept faithfully recreating it).
 * Every open notice for today is checked against Guesty's live status; a dead one has its Gmail
 * draft deleted, its watch entry dropped, and the notice itself soft-deleted.
 * Returns the live lookups so the drafting pass reuses them instead of asking Guesty twice.
 */
async function retireCanceledNotices(db: any, cfg: TaskAutomationCfg, today: string,
  out: { canceledRetired: number; errors: string[] }): Promise<Map<string, LiveRes>> {
  const seen = new Map<string, LiveRes>()
  const { data: rows } = await db.from('reservation_notices').select('id,unit_no,reservation_id,draft_id')
    .eq('arrival_date', today).is('deleted_at', null).is('sent_at', null).not('reservation_id', 'is', null)
    .limit(60)
  for (const n of (rows || []) as any[]) {
    try {
      const live = await fetchLiveReservation(str(n.reservation_id))
      if (!live) continue
      seen.set(str(n.reservation_id), live)
      if (isLiveStatus(live.status)) continue
      if (str(n.draft_id)) { try { await deleteDraft(cfg.noticeDrafts.fromEmail, str(n.draft_id)) } catch { /* draft may already be gone */ } }
      try {
        const w = await getAppSetting<any[]>('support_draft_watch', [])
        const list = Array.isArray(w) ? w : []
        const kept = list.filter((x: any) => str(x?.nid) !== str(n.id))
        if (kept.length !== list.length) await setAppSetting('support_draft_watch', kept, 'notice-drafts canceled-retire')
      } catch { /* watch cleanup is best effort; the soft-delete below is what stops the loop */ }
      await db.from('reservation_notices').update({ deleted_at: new Date().toISOString() }).eq('id', n.id)
      out.canceledRetired++
    } catch (e: any) { out.errors.push('cancel-check ' + str(n.unit_no) + ': ' + String(e?.message || e).slice(0, 100)) }
  }
  return seen
}

/**
 * DEFECTIVE-DRAFT REPAIR (Jon, 2026-08-19: "delete drafts you generated without them"). A notice
 * whose draft is missing its required registration form (no doc marker on an attachPdf property)
 * is defective — possibly TWICE, because for one morning two auto-drafters ran side by side and
 * each filed its own PDF-less copy. The repair deletes EVERY draft tied to the notice (the one on
 * the notice row and any on the support-draft watch), removes the watch entries IN THE SAME PASS
 * (so "left Drafts" can never be misread as "sent"), and re-arms the notice — the drafting pass
 * below then files exactly one complete draft, form attached, watch registered.
 */
async function repairDefectiveDrafts(db: any, cfg: TaskAutomationCfg, props: PropertyEmail[], out: { rearmed: number; errors: string[] }) {
  const { data: rows } = await db.from('reservation_notices').select('*')
    .not('draft_id', 'is', null).not('draft_created_at', 'is', null).is('sent_at', null).is('deleted_at', null)
    .limit(40)
  const pById: Record<string, PropertyEmail> = {}
  for (const p of props) pById[p.id] = p
  let watch: any[] = []
  try {
    const w = await getAppSetting<any[]>('support_draft_watch', [])
    watch = Array.isArray(w) ? w : []
  } catch { return /* cannot read the watch — deleting anything would risk a false "sent" */ }

  const defective = ((rows || []) as any[]).filter(n => {
    const p0 = pById[str(n.property_id)]
    return p0?.attachPdf && !str(n.doc_name) && !str(n.doc_path)
  })
  if (!defective.length) return
  // UN-WATCH FIRST. The watch reads "left Drafts" as "sent", so the entries must be gone BEFORE
  // any draft is deleted — otherwise a sweep landing between the two steps stamps a building as
  // told when it never was. If this write fails, delete nothing.
  const bad = new Set(defective.map(n => str(n.id)))
  try {
    const res = await setAppSetting('support_draft_watch', watch.filter((w: any) => !bad.has(str(w?.nid))), 'notice-drafts repair')
    if (!res?.ok) return
  } catch { return }

  for (const n of defective) {
    try {
      // Every draft this notice owns, deduped: the row's own + any watch entries it had.
      const ids = Array.from(new Set(
        [str(n.draft_id), ...watch.filter((w: any) => str(w?.nid) === str(n.id)).map((w: any) => str(w?.draftId))].filter(Boolean)
      ))
      let allGone = true
      for (const id of ids) {
        const st = await draftStatus(cfg.noticeDrafts.fromEmail, id)
        if (st === 'exists') { if (!(await deleteDraft(cfg.noticeDrafts.fromEmail, id))) allGone = false }
        else if (st === 'error') allGone = false
      }
      if (!allGone) continue   // couldn't clear everything — unwatched now, retried next run
      await db.from('reservation_notices').update({ draft_id: null, draft_created_at: null }).eq('id', n.id)
      out.rearmed++
    } catch { /* next run retries */ }
  }
}

/**
 * SENT-AUDIT + ORPHAN SWEEP (2026-08-19). The watch reads "draft left Drafts" as "sent" — but a
 * DELETED draft leaves Drafts too, and on the one morning two drafters duplicated every notice,
 * a desk cleaning up the doubles looks exactly like a send. Gmail's Sent folder settles it:
 *   - subject found in Sent   → the building really was told (without the form — reported).
 *   - subject NOT in Sent     → nobody was told: reopen the notice (clear sent + draft columns,
 *     correct the Guesty flag/note) so the pass below drafts it again, complete this time.
 * Then delete every PDF-less draft still in the folder whose subject belongs to one of these
 * notices — those are the untracked duplicate copies, and sending one would hit the building
 * with a form-less second email.
 */
async function auditSentAndOrphans(db: any, cfg: TaskAutomationCfg, props: PropertyEmail[], today: string,
  out: { reopened: number; confirmedSentNoForm: number; orphansDeleted: number; errors: string[] },
  safety: any[]) {
  const { data: rows } = await db.from('reservation_notices').select('*')
    .eq('arrival_date', today).is('deleted_at', null).not('sent_at', 'is', null).eq('sent_by', 'SUPPORT@')
    .limit(40)
  const pById: Record<string, PropertyEmail> = {}
  for (const p of props) pById[p.id] = p
  const since = Math.floor(Date.now() / 1000) - 48 * 3600
  const subjects: string[] = []
  for (const n of (rows || []) as any[]) {
    try {
      const p0 = pById[str(n.property_id)]
      if (!p0?.attachPdf) continue
      if (str(n.doc_name) || str(n.doc_path)) continue // went out complete — nothing to audit
      let subject = str(n.sent_subject)
      if (!subject) { try { subject = str(buildDraft(p0, n as Notice).subject) } catch { /* below */ } }
      if (!subject) continue
      subjects.push(subject)
      const inSent = await foundInSent(cfg.noticeDrafts.fromEmail, subject, since)
      if (inSent === true) { out.confirmedSentNoForm++; continue }
      if (inSent === null || inSent === 'noscope') {
        // Inconclusive (no Gmail read scope yet). Jon, 2026-08-19: "draft it for now, even if
        // sent" — a duplicate the desk discards beats a building never told. Queue a SAFETY draft:
        // the notice keeps its sent status (Guesty untouched), but a complete, form-attached copy
        // lands in Drafts with a discard-if-duplicate banner. Filing it sets doc_name/doc_path,
        // which is exactly the filter above — so each notice gets its safety copy at most once.
        safety.push(n)
        continue
      }
      // Definitely not in Sent: the draft was deleted, not sent. Reopen so it re-drafts complete.
      await db.from('reservation_notices').update({ sent_at: null, sent_by: null, draft_id: null, draft_created_at: null }).eq('id', n.id)
      out.reopened++
      // Correct Guesty — the sweep stamped "email sent" there for a send that never happened.
      try {
        if (str(n.reservation_id)) {
          const token = await getGuestyToken().catch(() => '')
          if (token) {
            const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
            const line = '[' + stamp + '] Correction: the arrival email draft was deleted before sending — a new draft with the registration form is in support@ Drafts.'
            const live = await readCustomFields(str(n.reservation_id), token)
            if (live !== null) {
              const isNotes = (c: any) => String(fieldIdOf(c) || '') === '695f16830cb54c001400b3ff' || /reservation[_ ]?notes/i.test(String(c?.fieldName || ''))
              const existing = (live as any[]).find(isNotes)
              const prior = existing && typeof existing.value === 'string' ? existing.value : ''
              await writeCustomFields(str(n.reservation_id), token, [
                { fieldId: '68dd868bcc0af00010bd8ebe', value: false },
                { fieldId: existing ? (fieldIdOf(existing) || '695f16830cb54c001400b3ff') : '695f16830cb54c001400b3ff', value: prior.includes(line) ? prior : (prior ? prior + '\n' + line : line) },
              ])
            }
          }
        }
      } catch { /* best effort — the local reopen stands */ }
    } catch (e: any) { out.errors.push('sent-audit: ' + String(e?.message || e).slice(0, 120)) }
  }
  if (!subjects.length) return
  // Untracked duplicate copies still in Drafts: PDF-less + one of these subjects = delete.
  try {
    const drafts = await listGmailDrafts(cfg.noticeDrafts.fromEmail, 30)
    for (const d of drafts || []) {
      if (d.hasPdf || !d.subject) continue
      if (!subjects.includes(d.subject)) continue
      if (await deleteDraft(cfg.noticeDrafts.fromEmail, d.id)) out.orphansDeleted++
    }
  } catch (e: any) { out.errors.push('orphan-sweep: ' + String(e?.message || e).slice(0, 120)) }
}

/**
 * TRASHED-DRAFT RECOVERY (2026-08-19). Discovered live: drafts the engine filed were sitting in
 * support@'s TRASH — created fine, then swept there by a hand or a shared-inbox tool. A trashed
 * draft still answers drafts.get, so every "does it exist" check passed while the desk stared at
 * an empty folder. Any watched draft wearing the TRASH label gets permanently deleted, its notice
 * stripped back (draft columns + doc marker), and its watch entry dropped — the passes below then
 * file a fresh, visible copy in the same run.
 */
async function recreateTrashedDrafts(db: any, cfg: TaskAutomationCfg, out: { trashedRecreated: number; errors: string[] }) {
  let watch: any[] = []
  try {
    const w = await getAppSetting<any[]>('support_draft_watch', [])
    watch = Array.isArray(w) ? w : []
  } catch { return }
  if (!watch.length) return
  const keep: any[] = []
  let changed = false
  for (const w of watch) {
    try {
      const info = await inspectDraft(cfg.noticeDrafts.fromEmail, str(w?.draftId))
      if (!info || !info.labelIds.includes('TRASH')) { keep.push(w); continue }
      changed = true
      await deleteDraft(cfg.noticeDrafts.fromEmail, str(w.draftId))
      await db.from('reservation_notices').update({ draft_id: null, draft_created_at: null, doc_name: null, doc_path: null }).eq('id', str(w.nid))
      out.trashedRecreated++
    } catch (e: any) { keep.push(w); out.errors.push('trash-recovery: ' + String(e?.message || e).slice(0, 100)) }
  }
  if (changed) { try { await setAppSetting('support_draft_watch', keep, 'notice-drafts trash-recovery') } catch { /* next run */ } }
}

export async function runNoticeDrafts(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled: boolean; today: string; due: number; drafted: number; skipped: number; failed: number
  sentDetected: number; rearmed: number; reopened: number; confirmedSentNoForm: number; orphansDeleted: number
  safetyDrafted: number; trashedRecreated: number; canceledRetired: number; errors: string[]
}> {
  const cfg = await getTaskAutomation()
  const today = ymdET(new Date())
  const base = { ok: true, enabled: cfg.noticeDrafts.enabled, today, due: 0, drafted: 0, skipped: 0, failed: 0, sentDetected: 0, rearmed: 0, reopened: 0, confirmedSentNoForm: 0, orphansDeleted: 0, safetyDrafted: 0, trashedRecreated: 0, canceledRetired: 0, errors: [] as string[] }
  if (!cfg.noticeDrafts.enabled && !opts.dryRun) return base

  const db = supabaseAdmin()
  const props: PropertyEmail[] = mergeProperties(await getSetting<any>(RESERVATION_EMAILS_KEY, null))

  // First: run the support-draft sweep (marks sent drafts, here + Guesty), then repair any
  // defective PDF-less drafts, then audit today's form-less "sent" notices against Gmail's Sent
  // folder (reopening the ones whose draft was deleted, not sent) — so the pass below re-drafts
  // everything that still owes the building a complete email.
  const safety: any[] = []
  let liveById = new Map<string, LiveRes>()
  if (!opts.dryRun) {
    try { liveById = await retireCanceledNotices(db, cfg, today, base) } catch { /* drafting still runs */ }
    try { await recreateTrashedDrafts(db, cfg, base) } catch { /* drafting still runs */ }
    try { const sw = await checkSupportDrafts(); base.sentDetected = sw.markedSent } catch { /* drafting still runs */ }
    // And the direct question: is it in Sent? This runs BEFORE the drafting pass below, so a
    // notice somebody already sent by hand this morning is closed out rather than drafted again.
    try { const ss = await sweepSentInGmail(); base.sentDetected = (base.sentDetected || 0) + ss.markedSent } catch { /* drafting still runs */ }
    // Guesty's own notified flag, then the arrivals already behind us. Both run BEFORE drafting so
    // this morning's pass never files a letter for a stay that is finished or already told.
    try { const gs = await sweepGuestyFlag(); base.sentDetected = (base.sentDetected || 0) + gs.markedSent } catch { /* drafting still runs */ }
    try { await closePastArrivals() } catch { /* drafting still runs */ }
    try { await repairDefectiveDrafts(db, cfg, props, base) } catch { /* drafting still runs */ }
    try { await auditSentAndOrphans(db, cfg, props, today, base, safety) } catch { /* drafting still runs */ }
  }

  const { data: rows } = await db.from('reservation_notices').select('*')
    .eq('arrival_date', today).is('deleted_at', null).is('sent_at', null).is('draft_created_at', null)
    .limit(100)
  const due = (rows || []) as any[]
  // Safety copies ride the same drafting pass as fresh notices — same form, same filing, same
  // watch registration — just flagged so the draft and the Slack note say "confirm not a dupe".
  for (const s of safety) due.push({ ...s, _safety: true })
  base.due = due.length
  if (!due.length || opts.dryRun) return base

  const pById: Record<string, PropertyEmail> = {}
  for (const p of props) pById[p.id] = p
  const draftedList: { nid: string; unit: string; guest: string; property: string; form: boolean; safety: boolean; missing: string }[] = []

  // jsPDF for the server, loaded lazily on first use (see loadServerJsPdf above — the npm package,
  // and a real error message if it fails).
  let jsPdfCtor: any = null

  for (const n0 of due) {
    const p = pById[str(n0.property_id)]
    if (!p || !p.enabled || !str(p.to).trim()) { base.skipped++; continue }
    try {
      // Live enrichment: fill ETA / adults / children from Guesty when the notice is missing them
      // (Jon: "the form is missing the ETA field and the # of adults") and read the balance for
      // the unpaid flag. Cancellations were already retired above, but a notice created between
      // the sweep and here gets one more status check — a canceled booking must never draft.
      const live = str(n0.reservation_id)
        ? (liveById.get(str(n0.reservation_id)) || (opts.dryRun ? null : await fetchLiveReservation(str(n0.reservation_id))))
        : null
      if (live && !isLiveStatus(live.status)) { base.skipped++; continue }
      // ETA AND GUEST COUNT ARE NOT OPTIONAL ON THE ELSER FORM (Jon, 2026-08-20: "we need to make
      // sure that we include the number of guests and the ETA on those forms, extremely
      // important" — unit 1809 went out with both blank). Order: what the desk already filed →
      // what Guesty says live → 4:00 PM, the arrival hour the desk has always written by hand on
      // these forms. A guest count is never invented: if it is genuinely unknown the draft carries
      // a red line telling the desk to write it in before sending.
      const fKind = p.attachPdf ? formKind(p.id) : null
      const stdEta = p.attachPdf && fKind !== 'eleven' ? '4:00 PM' : ''   // Jon, 2026-08-20: "put 4pm" — the hour the desk writes by hand
      const n: any = {
        ...n0,
        eta: str(n0.eta) || live?.eta || stdEta || null,
        adults: (n0 as any).adults ?? live?.adults ?? null,
        children: (n0 as any).children ?? live?.children ?? null,
      }
      const missingOnForm: string[] = []
      // What a form cannot go out without depends on the form: E11EVEN's Tenant Authorization
      // Form asks for the tenant's phone and has no ETA or guest-count line at all.
      if (fKind === 'eleven') { if (!str(n.guest_phone)) missingOnForm.push('tenant contact phone number') }
      else {
        if (p.attachPdf && n.adults == null) missingOnForm.push('number of guests')
        if (p.attachPdf && !str(n.eta)) missingOnForm.push('ETA')
      }
      const enrich: Record<string, any> = {}
      if (!str(n0.eta) && n.eta && n.eta !== stdEta) enrich.eta = n.eta
      if ((n0 as any).adults == null && n.adults != null) enrich.adults = n.adults
      if ((n0 as any).children == null && n.children != null) enrich.children = n.children
      const unpaidDue = live && live.fullyPaid === false && (live.balanceDue ?? 0) > 0 ? live.balanceDue : null
      const d = buildDraft(p, n as Notice)

      // THE FORM RIDES ALONG (Jon, 2026-08-19: "why are the PDFs not attaching to the email
      // drafts"). For attachPdf properties (Elser), the registration form is generated server-side
      // and attached to the draft — and filed in the document store so the desk shows WHERE the
      // form lives, same as when a human builds it. The red "attach it yourself" line now appears
      // only if generation genuinely failed.
      let attachments: GmailAttachment[] | undefined
      let attachFailed = false
      let docName: string | null = null
      let docPath: string | null = null
      if (d.attach) {
        try {
          if (!jsPdfCtor) jsPdfCtor = await loadServerJsPdf()
          const b64 = await formPdfBase64(p.id, n as Notice, jsPdfCtor)
          const bytes = Buffer.from(b64, 'base64')
          attachments = [{ filename: d.attachName, contentType: 'application/pdf', content: bytes }]
          // doc_name = the PDF made it onto the draft; doc_path additionally = filed in storage.
          docName = d.attachName
          try {
            // Same bucket + key scheme as /api/reservation-notices/document.
            await db.storage.createBucket('reservation-docs', { public: false }).catch(() => {})
            const key = 'reservations/' + str(n.id) + '.pdf'
            const up = await db.storage.from('reservation-docs').upload(key, bytes, { contentType: 'application/pdf', upsert: true })
            if (!up.error) docPath = key
            else if (base.errors.length < 6) base.errors.push('form filing ' + str(n.unit_no) + ': ' + str(up.error.message).slice(0, 100))
          } catch { /* the attachment on the draft is the part that matters */ }
        } catch (e: any) {
          attachFailed = true
          if (base.errors.length < 6) base.errors.push('form for ' + str(n.unit_no) + ': ' + String(e?.message || e).slice(0, 140))
          console.error('notice-drafts: form generation failed for', n.id, e)
        }
      }

      // ── PHOTO IDS (Jon, 2026-12-02, The Crosby). Where the building wants every occupant's photo ID with the
      // notice, look in the two places a guest's ID actually lands, in this order, and attach what is there:
      //   1. the completed Guesty check-in form (lib/guest-cif: the photos inside its PDF)
      //   2. the ID uploaded through our own verification link (guest_checks.id_path)
      // A photo a guest sent in MESSAGES is never attached on its own: it may be a picture of anything, and a
      // building email is the wrong place to find that out. It is counted, so the red line can say "look there".
      // Whatever is still missing is said in red at the top: "need to add". A failure here never stops the draft.
      let idLine = ''
      if (p.attachIds) {
        const ids: GmailAttachment[] = []
        let from = '', inMessages = 0
        const who = str(n.guest_name).replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Guest'
        const rid = str(n.reservation_id)
        if (rid) {
          try {
            const f = await cifFetch(rid)
            if (f && f.jpegs.length) { from = 'the check-in form'; f.jpegs.slice(0, 10).forEach((j, i) => ids.push({ filename: `Photo ID ${i + 1} - ${who}.jpg`, contentType: 'image/jpeg', content: j })) }
          } catch (e: any) { if (base.errors.length < 6) base.errors.push('ids (check-in form) ' + str(n.unit_no) + ': ' + String(e?.message || e).slice(0, 100)) }
          if (!ids.length) {
            try {
              const { data: gc } = await db.from('guest_checks').select('id_path').eq('reservation_id', rid).maybeSingle()
              const path = str((gc as any)?.id_path)
              if (path) {
                const dl = await db.storage.from(VERIFY_BUCKET).download(path)
                if (dl.data) {
                  const ext = (/\.(png|jpe?g|webp|heic|pdf)$/i.exec(path)?.[1] || 'jpg').toLowerCase()
                  const type = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'heic' ? 'image/heic' : 'image/jpeg'
                  ids.push({ filename: `Photo ID - ${who}.${ext}`, contentType: type, content: Buffer.from(await dl.data.arrayBuffer()) })
                  from = 'the ID the guest uploaded'
                }
              }
            } catch { /* nothing uploaded */ }
          }
          try {
            const { data: conv } = await db.from('guesty_conversations').select('id').eq('reservation_id', rid).limit(5)
            const cids = (conv || []).map((c: any) => str(c.id)).filter(Boolean)
            if (cids.length) {
              const { data: ms } = await db.from('guesty_messages').select('attachments').in('conversation_id', cids).eq('sender', 'guest').not('attachments', 'is', null).limit(200)
              for (const m of ms || []) { const a = (m as any).attachments; if (Array.isArray(a)) inMessages += a.filter((x: any) => /jpe?g|png|heic|webp|pdf/i.test(str(x?.type) + ' ' + str(x?.origFileName))).length }
            }
          } catch { /* the count is a hint, never required */ }
        }
        const occupants = (Number(n.adults) || 0) + (Number(n.children) || 0)
        const msgHint = inMessages ? ` The guest sent ${inMessages} photo${inMessages === 1 ? '' : 's'} in messages: check whether ${inMessages === 1 ? 'it is an ID' : 'they are IDs'}.` : ''
        const red = (t: string) => `<p style="color:#b91c1c;font-weight:bold">&#9888; ${t} (Delete this line.)</p>`
        if (ids.length) {
          attachments = [...(attachments || []), ...ids]
          idLine = occupants > ids.length
            ? red(`NEED TO ADD: ${ids.length} ID photo${ids.length === 1 ? '' : 's'} attached from ${esc(from)}, and the booking has ${occupants} occupants. ${esc(p.name)} needs a photo ID for every occupant before check-in.${esc(msgHint)}`)
            : `<p style="color:#b45309;font-weight:bold">&#9888; ${ids.length} ID photo${ids.length === 1 ? '' : 's'} attached from ${esc(from)}. Check ${ids.length === 1 ? 'it is' : 'they are'} readable and cover every occupant. (Delete this line.)</p>`
        } else {
          idLine = red(`NEED TO ADD: photo IDs for all occupants. None were found on the guest's check-in form or ID upload. ${esc(p.name)} requires them before check-in.${esc(msgHint)}`)
        }
      }

      const isSafety = !!(n as any)._safety
      const missingLine = missingOnForm.length
        ? `<p style="color:#b91c1c;font-weight:bold">&#9888; The registration form has no ${esc(missingOnForm.join(' and '))} — Guesty holds no value for it. Write it on the form before sending. (Delete this line.)</p>`
        : ''
      const unpaidLine = unpaidDue != null
        ? `<p style="color:#b91c1c;font-weight:bold">&#9888; UNPAID — Guesty shows a balance due of $${unpaidDue.toFixed(2)} on this reservation. Confirm payment before sending. (Delete this line.)</p>`
        : ''
      const reminder = idLine + missingLine + unpaidLine + (attachFailed
        ? `<p style="color:#b91c1c;font-weight:bold">⚠ The form could not be generated automatically — attach ${esc(d.attachName)} before sending. (Delete this line.)</p>`
        : '')
        + (isSafety
          ? `<p style="color:#b45309;font-weight:bold">⚠ Safety copy — this notice is marked sent but the send could not be confirmed in ${esc(cfg.noticeDrafts.fromEmail)}'s Sent folder. If the building already received it, discard this draft. (Delete this line before sending.)</p>`
          : '')
      // Small "Lighthouse" signature at the foot of every engine-filed draft (Jon, 2026-08-19:
      // "add a small note to bottom of email that just says Lighthouse, small font") — so the desk
      // can tell an engine draft from a hand-written one at a glance.
      const html = reminder + '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;white-space:pre-wrap">' + esc(d.body) + '</div>'
        + '<p style="font-family:Arial,sans-serif;font-size:11px;color:#9aa5b1;margin-top:18px">Lighthouse</p>'
      const r = await draftGmail({
        fromEmail: cfg.noticeDrafts.fromEmail,
        to: d.to.split(',').map(s => s.trim()).filter(Boolean),
        cc: d.cc.split(',').map(s => s.trim()).filter(Boolean),
        subject: d.subject, html, attachments,
      })
      if (!r.ok) throw new Error(r.error || 'draft failed')
      await db.from('reservation_notices').update({
        draft_created_at: new Date().toISOString(), draft_id: r.draftId || null,
        ...(docName ? { doc_name: docName } : {}), ...(docPath ? { doc_path: docPath } : {}),
        ...enrich,   // ETA / adults / children pulled live from Guesty, so the desk sees them too
      }).eq('id', n.id)
      // Register on the support-draft watch: the 20-minute sweep marks it sent (app + Guesty)
      // the moment it leaves Drafts, and the older auto-drafter skips notices it sees here.
      if (r.draftId) {
        try {
          await watchSupportDraft({
            nid: str(n.id), draftId: r.draftId, at: new Date().toISOString(),
            to: d.to, cc: d.cc, subject: d.subject, body: d.body,
          })
        } catch { /* the board-load sweep still covers it */ }
      }
      base.drafted++
      if (isSafety) base.safetyDrafted++
      draftedList.push({ nid: str(n.id), unit: str(n.unit_no), guest: str(n.guest_name), property: str(p.name), form: !!docName, safety: isSafety, missing: missingOnForm.join(' and ') })
    } catch (e: any) {
      base.failed++
      if (base.errors.length < 5) base.errors.push(str(n0.unit_no) + ': ' + String(e?.message || e).slice(0, 140))
    }
  }

  // TELL THE TEAM ONCE PER NOTICE (Jon, 2026-08-19: "draft and then notify in customer care
  // channel"; 2026-08-22: "if you notify ccs about a reservations email we dont keep saying the
  // same one"). A notice re-drafted by the repair/reopen/trash sweeps used to re-announce
  // identically every time (unit 4105 was called out at 6pm and again at 7pm) — CCS read the
  // second message as a new job. Each notice is now announced ONCE per arrival day; the only
  // re-announcement allowed is a SAFETY COPY, because a possible duplicate send genuinely needs
  // eyes. The announced-map lives in app_settings and is pruned after 3 days.
  if (base.drafted > 0 && cfg.noticeDrafts.slackChannel) {
    try {
      const SEEN_KEY = 'notice_drafts_announced'
      const seen = (await getAppSetting<Record<string, string>>(SEEN_KEY, {}).catch(() => null)) || {}
      const announceKey = (x: { nid: string }) => 'n:' + x.nid + ':' + today
      const toAnnounce = draftedList.filter(x => x.safety || !seen[announceKey(x)])
      // Same gate as every other Slack update (2026-08-27). The drafts are still written to Gmail
      // either way — this only decides whether a channel gets told about them.
      const { getSlackRules, broadcastAllowed } = await import('./slack-rules')
      const noticeRules = await getSlackRules()
      if (toAnnounce.length && broadcastAllowed(noticeRules, 'notice_drafts')) {
        const { postToChannel } = await import('./slack')
        const lines = toAnnounce.map(x =>
          `• *${x.unit}* — ${x.guest.split(' ')[0] || 'Guest'} (${x.property}${x.form ? ', registration form attached' : ''})${x.missing ? ` — :warning: *form missing the ${x.missing}* — fill it in before sending` : ''}${x.safety ? ' — _safety copy: marked sent but unconfirmed; discard if the building already got it_' : ''}`)
        const msg = `📬 *Front-desk notice draft${toAnnounce.length === 1 ? '' : 's'} ready* — ${toAnnounce.length} new in ${cfg.noticeDrafts.fromEmail}'s Gmail Drafts for today's arrivals:\n`
          + lines.join('\n')
          + `\nReview and send to the building${toAnnounce.length === 1 ? '' : 's'}.`
        const res = await postToChannel(cfg.noticeDrafts.slackChannel, msg)
        if (!res.ok) base.errors.push('slack notify: ' + (res.error || 'failed') + (res.error === 'not_in_channel' ? ' — invite the Lighthouse bot to the channel' : ''))
        else {
          // Remember only after a successful post, pruning entries older than 3 days.
          const cutoff = new Date(Date.now() - 3 * 86400_000).toISOString()
          const next: Record<string, string> = {}
          for (const [k, at] of Object.entries(seen)) if (String(at) > cutoff) next[k] = String(at)
          const nowIso = new Date().toISOString()
          for (const x of toAnnounce) next[announceKey(x)] = nowIso
          await setAppSetting(SEEN_KEY, next, 'notice-drafts announce').catch(() => null)
        }
      }
    } catch (e: any) { base.errors.push('slack notify: ' + String(e?.message || e).slice(0, 120)) }
  }
  return base
}
