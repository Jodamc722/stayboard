// AGENT OPS QUEUE: runs Jon-approved rows from agent_ops (migration 208) through the same server functions the
// Lighthouse buttons use. Rules in lib/agent-ops-rules.ts. Called by /api/cron/agent-ops every 5 minutes.
//   review_reply      → lib/review-reply postReviewReply (dry: reads the review, posts nothing)
//   agreement_import  → lib/agreement-import fetchAgreement + uploadAgreementBytes (dry: fetches and checks, stores nothing)
//   garden_port       → lib/garden/port portOne (its own dry mode)
//   garden_reconcile  → lib/garden/calendar-link reconcileRoom (its own dry mode)
//   garden_status     → lib/garden/calendar-link readRoom (read-only: nights, reservations and blocks on one room)
//   slack_update / slack_delete → chat.update / chat.delete on a message the Eve bot itself posted (dry: shows the message)
//   slack_join        → Slack conversations.join for the bot, public channels only (dry: conversations.info)
//   guidebook_retag   → lib/guidebook-photo-tags tagPhotos on one book's photos; live replaces sections._photoMeta only (dry: tags, writes nothing)
//   bz_task           → lib/breezeway createBreezewayTask, one task on one home (dry: checks the home, creates nothing)
//   onboard_record_create → one owner-onboarding record for units already in Guesty (dry: checks only); invite to DRAFTS only
//   bz_task_close → finish stale duplicate Breezeway tasks (still open, later task done), comment first; never delete
//   photo_import_push → SwiftPix/Aryeo delivery page → unit-photos bucket → Guesty pictures, delivery order, no captions; only an
//        empty listing with no channel, before its live date or unlisted (dry: the count)
//   guesty_rooms_set → Guesty Spaces API: beds per bedroom (edit/add/remove BEDROOM spaces) + accommodates/bedrooms count, then the mirror row (dry: the plan)
//   bz_task_comment → one plain-text comment on one Breezeway task (links only to Google Docs / Drive)
//   billing_adjust → the Billing desk overlay (billing_adjustments): billed hours / leave off / note on one task, never a final-approved one (dry: before/after)
//   billing_translate → the Billing desk's ES → EN pass for one month, renames Breezeway tasks (dry: how many it would send)
//   bz_task_delete → delete them instead, same guard, only on Jon's per-row yes (Jon 12-15); what was deleted is logged
//   guesty_block_nights → Guesty calendar PUT status unavailable over from..to (block only; refused if any night is booked)
//   guesty_listing_set → Guesty PUT /listings/{id} with isListed / bedrooms / bathrooms / accommodates / address, calendarBlocked (default BLOCKED via /availability-settings), onboarding-tagged only;
//                        or active:false alone (archive a new, unlisted, channel-less, never-booked, unlinked listing) (dry: reads it, writes nothing)
//   staff_invite → a NEW team login (Users page invite): member + staff role, never admin; refused if the email has a row
//   owner_invite → the onboarding page's Invite send (emailMagicLink 'invite') to one owner account; expectEmail pinned, once an hour (dry: who it would go to)
//   onboard_link_listing → owner-onboard-server saveRecord with the listing id on one unit (dry: shows the change)
//   guesty_listing_update → Guesty PUT /listings/{id} (title, description sections, accommodates, terms.minNights) + PUT /properties-api/amenities/{id}; read back after (dry: before/after diff, writes nothing)
//   guesty_listing_photos_reorder → Guesty PUT /listings/{id} { pictures } = the live picture objects, reordered and/or re-captioned or removed by picture id (removal pinned by expectCount; never uploads or swaps one); read back after (dry: first 10 before/after)
//   training_seed → seedStarter: load the role course (new role modules as drafts); dry lists the modules it would add
//   guesty_price_adjust → Guesty POST /price-adjustments/manual-total-amount: move existing lines of one booking by set amounts (dry: before/after lines)
//   guesty_reservation_create → Guesty POST /reservations: one confirmed booking on an existing guest, every night free on the live calendar (dry: checks + body, creates nothing)
//   guesty_listing_create → Guesty POST /listings (active, no channels) + calendar closed to blockUntil (dry: duplicate check + body, creates nothing)
// Each row is claimed (queued → running) before it runs, so two runs can never take the same row, and it is never
// retried: an exception after the call started is recorded as 'unknown' for a person to check.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logAdmin } from '@/lib/activity'
import { cleanArgs, mayRun, actorOf, slackJoinRefusal, replyTextOk, isStuck, bzDateRefusal, dueLine, glBlockRefusal, glArchiveRefusal, glArchiveBody, GL_BLOCKED_BODY, glRulesPrint, glPriceRefusal, glPriceBody, glPricesPrint, glPriceExtras, bnDateRefusal, bnCalendarRefusal, bnHolds, nightsBetween, glBody, glNickKey, linkUnit, glPatchMismatch, luPlan, luMismatch, luSnippet, luFullPub, luUntouchedChanged, LU_SECTIONS, prPlan, prMismatch, prCaptionPlan, prRemovePlan, tsStandingRefusal, tsPrivateTerms, tsPrivateRefusal, spWhereRefusal, spQuietRefusal, SP_DAILY_CAP, rcCalendarRefusal, rcBody, rcNights, paPlan, isBotOwn, spOwnRefusal, spDeleteRepliesRefusal, type PrPic, type LuLive, MAX_PER_RUN, type OpRow, type CleanArgs, type Standing, type Team, teamEntryFor, teamYesRefusal, SLACK_REF, bzCloseDecision, bzCloseNote, bzHasCloseNote, BZ_CLOSE_ROW_MS, type BzCloseTask, ocSteps, spLint, spDetailsRefusal } from '@/lib/agent-ops-rules'
import { isSuperadmin } from '@/lib/access'
import { replyWindowClosed } from '@/lib/review-autopost-rules'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'
import { getSetting } from '@/lib/app-settings'
import { parseRefs, isDoneStatus, applyDoneCheck, type SlackRef, type RefState } from '@/lib/slack-done-check'
import { asksForAName } from '@/lib/eve/still-open-rules'
import { markGuestySkeleton } from '@/lib/owner-onboard'

type Outcome = { status: 'done' | 'failed' | 'unknown' | 'refused'; result: Record<string, any> }

/** Content + private-term checks for any text the bot posts or edits under a standing yes (Vic 12-14). */
async function spContentRefusal(text: string, viaStanding: boolean): Promise<Outcome | null> {
  // 1. CODES: the stored-text scrubber and the code mask must leave it unchanged (they mask door codes only).
  if (!replyTextOk(text, noCodes(cleanText(text) || ''))) return { status: 'refused', result: { error: 'the text contains something the code mask hides (a door code or code-like number); rewrite it and queue again' } }
  // 1b. CONTACT DETAILS AND AMOUNTS (Tess 12-21): phones and emails always; dollar amounts under the standing yes.
  const det = spDetailsRefusal(text, viaStanding)
  if (det) return { status: 'refused', result: { error: det } }
  // 2. PRIVATE NAMES AND TERMS (settings only; refused while the terms are not set).
  const hide = await getSetting<any>('brief_hide_people', null).then(v => (Array.isArray(v?.names) ? v.names : [])).catch(() => null)
  const extra = await getSetting<any>('training_private_terms', null).then(v => (Array.isArray(v?.terms) ? v.terms : [])).catch(() => null)
  if (hide === null || extra === null) return { status: 'failed', result: { error: 'could not read the private-terms settings; nothing posted' } }
  if (!extra.filter((x: any) => String(x || '').trim()).length) return { status: 'refused', result: { error: 'private terms not set (app_settings training_private_terms); nothing posted' } }
  const priv = tsPrivateRefusal([text], tsPrivateTerms(hide.map(String), extra.map(String)))
  if (priv) return { status: 'refused', result: { error: 'the text mentions a private name or term; rewrite it without that and queue again' } }
  return null
}

/** Rule 13 (Jon 2027-01-01): billables wording only in a billables channel. Fails closed: an unreadable list = no channel allowed. */
async function billingPostRefusal(text: string, channel: string): Promise<string | null> {
  const { billingChannelRefusal, billingChannels, BILLING_CHANNELS_KEY } = await import('@/lib/billing-rules')
  const { getSettingFresh } = await import('@/lib/app-settings')
  const allowed = billingChannels(await getSettingFresh<any>(BILLING_CHANNELS_KEY, null).catch(() => null))
  return billingChannelRefusal(text, channel, allowed)
}

async function runOne(row: OpRow, a: CleanArgs, viaStanding = false, team: Team = {}): Promise<Outcome> {
  const by = actorOf(row)
  const db = supabaseAdmin()
  if (a.op === 'training_seed') {
    // The course seed (lib/training-modules seedStarter): creates missing lessons, quizzes and modules (role modules as
    // drafts), adds roles to existing modules, applies exact-match lesson fixes. Never overwrites written text.
    const { seedStarter, listModules, COURSE } = await import('@/lib/training-modules')
    if (row.dry) { const mods = await listModules(true); return { status: 'done', result: { dry: true, wouldCreate: COURSE.filter(c => !mods.some(m => m.id === c.id)).map(c => c.id) } } }
    const r = await seedStarter('agent-ops:' + by)
    return r.ok ? { status: 'done', result: r } : { status: 'failed', result: { error: r.error } }
  }
  if (a.op === 'training_sync') {
    // Second check on every stored line: the shared scrubber and the door-code mask must leave it unchanged.
    const texts = [...a.playbooks.flatMap(p => [p.name, p.job, p.body_md]), ...a.results.flatMap(r => [r.question, r.note]), ...a.misses.flatMap(m => [m.what, m.instead]),
      ...a.rules.flatMap(r => [r.rule, r.source_text]), ...a.log.map(l => l.line), ...(a.report ? [a.report.summary, a.report.body_md] : [])].filter(Boolean)
    const masked = (t: string) => !replyTextOk(t, noCodes(cleanText(t) || ''))
    const bad = texts.find(masked)
    if (bad) return { status: 'refused', result: { error: 'a line contains something the redactors mask (a code, phone or address); fix it and queue again', line: bad.slice(0, 80).replace(/\d/g, '•') } }
    // PRIVATE NAMES AND TERMS (Vic 2026-12-14): /learning is readable by read_all users. Settings only (public repo).
    const hide = await getSetting<any>('brief_hide_people', null).then(v => (Array.isArray(v?.names) ? v.names : [])).catch(() => null)
    const extra = await getSetting<any>('training_private_terms', null).then(v => (Array.isArray(v?.terms) ? v.terms : [])).catch(() => null)
    if (hide === null || extra === null) return { status: 'failed', result: { error: 'could not read the private-terms settings; not written' } }
    // Work rows show to read_all readers too (Vic 2026-12-14): none are stored until the private terms are set.
    if (a.work.length && !extra.filter((x: any) => String(x || '').trim()).length) return { status: 'refused', result: { error: 'private terms not set (app_settings training_private_terms); work rows not stored' } }
    const terms = tsPrivateTerms(hide.map(String), extra.map(String))
    const priv = tsPrivateRefusal(texts, terms)
    if (priv) return { status: 'refused', result: { error: priv } }
    // WORK LINES are one finished item each: a line the redactors would mask, or that names a private term, is left
    // out (never stored, never masked) and counted, so one bad line doesn't hold back the whole day's log.
    const skippedWork: { i: number; why: string }[] = []
    const work = a.work.filter((w, i) => {
      if (masked(w.what)) { skippedWork.push({ i, why: 'redactor would mask it' }); return false }
      if (tsPrivateRefusal([w.what], terms)) { skippedWork.push({ i, why: 'private name or term' }); return false }
      return true
    })
    // A STANDING yes covers low-stakes rows only (Vic 2026-12-14).
    let oldRules: any[] = []
    if (a.rules.length) {
      const { data, error } = await db.from('agent_rules').select('*').in('key', a.rules.map(r => r.key))
      if (error) return { status: 'failed', result: { error: `agent_rules read: ${error.message}` } }
      oldRules = (data || []) as any[]
    }
    if (viaStanding) { const r = tsStandingRefusal(a, oldRules.map(x => x.key)); if (r) return { status: 'refused', result: { error: r } } }
    const counts = { playbooks: a.playbooks.length, results: a.results.length, misses: a.misses.length, rules: a.rules.length, log: a.log.length, report: a.report ? 1 : 0, work: work.length }
    if (row.dry) return { status: 'done', result: { dry: true, wouldWrite: counts, skippedWork } }
    const now = new Date().toISOString()
    const up = async (table: string, rows: any[], onConflict: string) => {
      if (!rows.length) return null
      const { error } = await db.from(table).upsert(rows, { onConflict })
      return error ? `${table}: ${error.message}` : null
    }
    // HISTORY (Vic 2026-12-14): the old playbook or rule is copied before it is replaced, so any change can be undone.
    let oldBooks: any[] = []
    if (a.playbooks.length) {
      const { data, error } = await db.from('agent_playbooks').select('*').in('agent', a.playbooks.map(p => p.agent))
      if (error) return { status: 'failed', result: { error: `agent_playbooks read: ${error.message}` } }
      oldBooks = (data || []) as any[]
    }
    const hist = [...oldBooks.map(p => ({ tbl: 'agent_playbooks', key: p.agent, prev: p })), ...oldRules.map(r => ({ tbl: 'agent_rules', key: r.key, prev: r }))]
      .map(h => ({ ...h, changed_at: now, changed_by: by }))
    if (hist.length) {
      const { error } = await db.from('agent_training_history').insert(hist)
      if (error) return { status: 'failed', result: { error: `history: ${error.message}; nothing written` } }
    }
    const errs = (await Promise.all([
      up('agent_playbooks', a.playbooks.map(p => ({ ...p, updated_at: now, updated_by: by })), 'agent'),
      up('agent_test_results', a.results.map(r => ({ ...r, graded_at: now })), 'week,agent,q_no'),
      up('agent_misses', a.misses.map(m => ({ ...m, updated_at: now })), 'key'),
      up('agent_rules', a.rules.map(r => ({ ...r, updated_at: now })), 'key'),
      up('trainer_log', a.log.map(l => ({ ...l, updated_at: now })), 'day'),
      up('trainer_reports', a.report ? [{ ...a.report, updated_at: now }] : [], 'week'),
      up('agent_work_log', work.map(w => ({ ...w, source: 'work-log', updated_at: now })), 'key'),
    ])).filter(Boolean)
    return errs.length ? { status: 'failed', result: { error: errs.join('; ').slice(0, 500), counts, skippedWork } } : { status: 'done', result: { wrote: counts, skippedWork } }
  }
  if (a.op === 'guesty_price_adjust') {
    // Money on a guest's booking (Jon 12-14, David): never standing, never twice, exact subtotal or nothing.
    const { guestyGet, guestyWrite } = await import('@/lib/guesty')
    const { data: prior } = await db.from('agent_ops').select('id,status').eq('op', 'guesty_price_adjust').eq('dry', false).neq('id', row.id).eq('args->>reservationId', a.reservationId).in('status', ['running', 'done', 'unknown']).limit(5)
    if ((prior || []).length) return { status: 'refused', result: { error: 'this booking was already adjusted by row ' + (prior as any[])[0].id + '; read it back before adjusting again' } }
    const r: any = await guestyGet('/reservations/' + a.reservationId + '?fields=confirmationCode%20status%20money').catch(() => null)
    if (!r?._id) return { status: 'failed', result: { error: 'could not read the booking from Guesty' } }
    if (['canceled', 'cancelled', 'declined', 'expired'].indexOf(String(r.status)) >= 0) return { status: 'refused', result: { error: 'booking is ' + r.status } }
    const m = r.money || {}
    const plan = paPlan(m.invoiceItems || [], Number(m.subTotalPrice) || 0, a.adjustments, a.expectSubTotal)
    if (!plan.ok) return { status: 'refused', result: { error: plan.error, confirmationCode: r.confirmationCode } }
    const was = { subTotal: Number(m.subTotalPrice) || 0, totalTaxes: Number(m.totalTaxes) || 0, balanceDue: Number(m.balanceDue) || 0 }
    if (row.dry) return { status: 'done', result: { dry: true, confirmationCode: r.confirmationCode, lines: plan.lines, was, subTotalAfter: plan.subTotalAfter, expectTaxes: a.expectTaxes } }
    if (a.expectTaxes == null) return { status: 'refused', result: { error: 'a live row needs expectTaxes (the taxes after the change), so the read-back can check them' } }
    for (const x of a.adjustments) if (x.description && noCodes(cleanText(x.description) || "").trim() !== x.description.trim()) return { status: 'refused', result: { error: 'a description has text the guest must not see (a code, phone or email); reword it' } }
    const body = { reservationId: a.reservationId, priceAdjustments: a.adjustments.map(x => ({ normalType: x.normalType, ...(x.secondIdentifier ? { secondIdentifier: x.secondIdentifier } : {}), amount: x.amount, ...(x.description ? { description: x.description } : {}) })) }
    await guestyWrite('/price-adjustments/manual-total-amount', body)
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-price-adjust', target: a.reservationId, detail: { lines: plan.lines, via: by } }).catch(() => {})
    const back: any = await guestyGet('/reservations/' + a.reservationId + '?fields=confirmationCode%20money').catch(() => null)
    const n = back?.money || {}
    const now = { subTotal: Number(n.subTotalPrice) || 0, totalTaxes: Number(n.totalTaxes) || 0, balanceDue: Number(n.balanceDue) || 0 }
    const subOk = Math.abs(now.subTotal - plan.subTotalAfter) < 0.005
    const taxOk = a.expectTaxes == null || Math.abs(now.totalTaxes - a.expectTaxes) < 0.015
    const items = (n.invoiceItems || []).map((i: any) => ({ title: i.title, normalType: i.normalType, amount: i.amount }))
    return { status: subOk && taxOk ? 'done' : 'unknown', result: { confirmationCode: back?.confirmationCode || r.confirmationCode, was, now, lines: plan.lines, items, ...(subOk ? {} : { warning: 'subtotal read back differs from the plan' }), ...(taxOk ? {} : { warning: `taxes read back ${now.totalTaxes.toFixed(2)}, expected ${Number(a.expectTaxes).toFixed(2)}` }) } }
  }
  if (a.op === 'guesty_reservation_create') {
    // New confirmed booking (Jon 12-14 via Carmen). Live calendar must show every night available; never ignoreCalendar.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    if (a.checkIn < today) return { status: 'refused', result: { error: 'checkIn is in the past' } }
    const { guestyGet, guestyWrite, getMultiCalendar } = await import('@/lib/guesty')
    const l: any = await guestyGet('/listings/' + a.listingId + '?fields=nickname%20active').catch(() => null)
    if (!l?._id) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    // The guest: given, or the guest on an earlier booking (by confirmation code, from the mirror).
    let guestId = a.guestId
    if (!guestId && a.guestFromCode) {
      const { data: g } = await db.from('guesty_reservations').select('id,raw').eq('confirmation_code', a.guestFromCode).limit(1)
      guestId = String((g as any)?.[0]?.raw?.guest?._id || '') || null
      if (!guestId || !/^[a-f0-9]{24}$/.test(guestId)) return { status: 'refused', result: { error: 'no guest found on ' + a.guestFromCode } }
    }
    const { data: res, error: rErr } = await db.from('guesty_reservations').select('id,confirmation_code,status,check_in,check_out,raw').eq('listing_id', a.listingId).lt('check_in', a.checkOut).gt('check_out', a.checkIn)
    if (rErr) return { status: 'refused', result: { error: 'could not read the reservation mirror; nothing created' } }
    const held = ((res || []) as any[]).filter(r => bnHolds(r.status))
    // A booking already made for this guest on these dates means this row ran before (never create twice).
    const same = held.find(r => String(r?.raw?.guest?._id || '') === guestId && String(r.check_in).slice(0, 10) === a.checkIn)
    if (same) return { status: 'refused', result: { error: 'this guest already has a booking on these dates: ' + String(same.confirmation_code || same.id), nickname: l.nickname } }
    if (held.length) return { status: 'refused', result: { error: `${held.length} reservation(s) still overlap these nights (${held.map(r => String(r.confirmation_code || r.id)).slice(0, 3).join(', ')}); nothing created`, nickname: l.nickname } }
    const lastNight = new Date(Date.parse(a.checkOut + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
    const days = await getMultiCalendar([a.listingId], a.checkIn, lastNight)
    const cr = rcCalendarRefusal(days, a.checkIn, a.checkOut)
    if (cr) return { status: 'refused', result: { error: cr, nickname: l.nickname } }
    const body = rcBody(a, guestId as string)
    const nights = rcNights(a.checkIn, a.checkOut)
    if (row.dry) return { status: 'done', result: { dry: true, nickname: l.nickname, listingActive: l.active !== false, nights, wouldCreate: body } }
    const made: any = await guestyWrite('/reservations', body)
    const id = String(made?._id || made?.id || '')
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-reservation-create', target: a.listingId, detail: { id, checkIn: a.checkIn, checkOut: a.checkOut, via: by } }).catch(() => {})
    if (!id) return { status: 'unknown', result: { error: 'Guesty answered without a reservation id; check Guesty before queuing again', nickname: l.nickname } }
    const back: any = await guestyGet('/reservations/' + id + '?fields=confirmationCode%20status%20checkInDateLocalized%20checkOutDateLocalized%20money%20guestId%20source').catch(() => null)
    const m = back?.money || {}
    return { status: back?.status === 'confirmed' ? 'done' : 'unknown', result: { id, confirmationCode: back?.confirmationCode || null, status: back?.status || null, nickname: l.nickname, nights, checkIn: back?.checkInDateLocalized || a.checkIn, checkOut: back?.checkOutDateLocalized || a.checkOut, fareAccommodation: m.fareAccommodation ?? null, fareCleaning: m.fareCleaning ?? null, totalTaxes: m.totalTaxes ?? null, hostPayout: m.hostPayout ?? null, totalPaid: m.totalPaid ?? null, guestId: back?.guestId || guestId } }
  }
  if (a.op === 'guesty_block_nights') {
    // Block only (Jon 2026-12-14). Every night must be readable and free of reservations, else nothing is written.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const dr = bnDateRefusal(a.from, a.to, today)
    if (dr) return { status: 'refused', result: { error: dr } }
    const { guestyGet, getMultiCalendar, blockListingNights } = await import('@/lib/guesty')
    const l: any = await guestyGet('/listings/' + a.listingId + '?fields=nickname').catch(() => null)
    if (!l?._id) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    const { data: res, error: rErr } = await db.from('guesty_reservations').select('status,check_in,check_out').eq('listing_id', a.listingId).lte('check_in', a.to).gt('check_out', a.from)
    if (rErr) return { status: 'refused', result: { error: 'could not read the reservation mirror; nothing blocked' } }
    const held = ((res || []) as any[]).filter(r => bnHolds(r.status))
    if (held.length) return { status: 'refused', result: { error: `${held.length} reservation(s) overlap these nights (first check-in ${String(held[0].check_in).slice(0, 10)}); nothing blocked`, nickname: l.nickname } }
    const days = await getMultiCalendar([a.listingId], a.from, a.to)
    const cr = bnCalendarRefusal(days, a.from, a.to)
    if (cr) return { status: 'refused', result: { error: cr, nickname: l.nickname } }
    const nights = nightsBetween(a.from, a.to)
    if (row.dry) return { status: 'done', result: { dry: true, nickname: l.nickname, wouldBlock: [a.from, a.to], nights, note: a.note } }
    // A TEAM YES IS PROVED, NOT TRUSTED (Vic 12-14): the Slack message must exist, be by the named approver and be recent.
    const ref = String(row.approval_ref || '')
    if (SLACK_REF.test(ref)) {
      const entry = teamEntryFor(team, 'guesty_block_nights', String(row.approved_by || ''))
      if (!entry) return { status: 'refused', result: { error: 'approver is not on the team list' } }
      const [, channel, ts] = ref.split(':')
      const { slackGet, emailForSlackUser } = await import('@/lib/slack')
      let msg: any = null
      const h = await slackGet('conversations.history', { channel, latest: ts, oldest: ts, inclusive: 'true', limit: '1' })
      if (h?.ok && Array.isArray(h.messages) && h.messages[0]?.ts === ts) msg = h.messages[0]
      if (!msg) { const r = await slackGet('conversations.replies', { channel, ts, oldest: ts, latest: ts, inclusive: 'true', limit: '200' }); if (r?.ok && Array.isArray(r.messages)) msg = r.messages.find((m: any) => m?.ts === ts) || null }
      const authorEmail = msg && !entry.slack ? await emailForSlackUser(String(msg.user || '')).catch(() => null) : null
      const why = teamYesRefusal(entry, msg, authorEmail, Date.now())
      if (why) return { status: 'refused', result: { error: why, nickname: l.nickname } }
    }
    await blockListingNights(a.listingId, a.from, a.to, a.note + ' (Lighthouse)', 'Maintenance')
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-block-nights', target: a.listingId, detail: { from: a.from, to: a.to, note: a.note, via: by } }).catch(() => {})
    const after = await getMultiCalendar([a.listingId], a.from, a.to)
    const open = after.filter(d => d.date >= a.from && d.date <= a.to && !/unavailable|blocked|booked/.test(d.status)).length
    return { status: after.length && !open ? 'done' : 'unknown', result: { nickname: l.nickname, blocked: [a.from, a.to], nights, ...(open || !after.length ? { stillOpen: after.length ? open : 'calendar not readable' } : {}) } }
  }
  if (a.op === 'review_reply') {
    const { data: rv } = await db.from('guesty_reviews').select('id,has_reply,rating,channel,listing_id,eligible:raw->rawReview->isEligibleForResponse').eq('id', a.reviewId).maybeSingle()
    if (!rv) return { status: 'failed', result: { error: 'no such review' } }
    if ((rv as any).has_reply) return { status: 'done', result: { alreadyReplied: true } }
    if (replyWindowClosed((rv as any).eligible)) return { status: 'refused', result: { error: 'the channel has closed the reply window for this review (isEligibleForResponse false); nothing was posted' } }
    // Public text: it must pass the stored-text scrubber and the door-code mask unchanged (Security 2026-12-11).
    if (!replyTextOk(a.text, noCodes(cleanText(a.text) || ''))) return { status: 'refused', result: { error: 'reply text contains something the redactors mask (a code, phone or address); fix the text and queue again' } }
    if (row.dry) return { status: 'done', result: { dry: true, wouldPost: true, chars: a.text.length, rating: (rv as any).rating, channel: (rv as any).channel } }
    const out = await postReviewReplyLazy(a.reviewId, a.text)
    const ok = out.ok && out.body?.ok !== false
    return { status: ok ? 'done' : 'failed', result: { httpStatus: out.status, ...pick(out.body, ['ok', 'alreadyReplied', 'closed', 'reason', 'error']) } }
  }
  if (a.op === 'garden_member') {
    // Garden Hotel login (Jon 2026-12-11): the same path as the Garden team page (lib/garden/people upsertMember):
    // app_users row on the hotel side only (no VR role can be set here), and Supabase's own invite email for a new login.
    // The invite link is Supabase's; nothing secret lands in the result.
    if (isSuperadmin(a.email)) return { status: 'refused', result: { error: 'the owner email cannot be changed here' } }
    const { data: ex } = await db.from('app_users').select('email,garden_role,businesses,status').eq('email', a.email).maybeSingle()
    // a turned-off login is never quietly re-enabled (upsertMember writes status 'active')
    if (ex && (ex as any).status && (ex as any).status !== 'active') return { status: 'refused', result: { error: 'login is disabled; re-enable by hand' } }
    if (row.dry) return { status: 'done', result: { dry: true, exists: !!ex, currentRole: (ex as any)?.garden_role || null, wouldSet: a.gardenRole, wouldInvite: !ex } }
    const { upsertMember } = await import('@/lib/garden/people')
    const { siteOrigin } = await import('@/lib/site-origin')
    const origin = siteOrigin(null).replace(/\/$/, '') || 'https://lighthouse-stay.vercel.app'
    const actor: any = { email: String(row.approved_by || ''), role: 'admin' }
    const m: any = await upsertMember({ email: a.email, garden_role: a.gardenRole, name: a.name || undefined }, actor, origin)
    await logAdmin({ email: String(row.approved_by || ''), area: 'garden', action: 'member-login', target: a.email, detail: { role: a.gardenRole, via: 'agent-ops#' + row.id, invited: !!m?.login?.invited } }).catch(() => {})
    if (!m.ok) return { status: 'failed', result: { error: String(m.error || 'could not save the member').slice(0, 200) } }
    return { status: 'done', result: { saved: true, role: a.gardenRole, invited: !!m.login?.invited, note: m.login?.note ? String(m.login.note).slice(0, 160) : undefined, existed: !!ex } }
  }
  if (a.op === 'agreement_import') {
    const { readRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const r = await readRecord(a.code)
    if (!r) return { status: 'failed', result: { error: 'no such onboarding code' } }
    if (r.agreement?.path && !a.replace) return { status: 'done', result: { skipped: 'already has an agreement', name: r.agreement.name } }
    const { fetchAgreement } = await import('@/lib/agreement-import')
    const f = await fetchAgreement({ source: 'drive', fileId: a.fileId })
    if (!f.ok) return { status: 'failed', result: { error: f.error } }
    if (row.dry) return { status: 'done', result: { dry: true, name: f.name, size: f.bytes.length } }
    const { uploadAgreementBytes } = await import('@/lib/owner-onboard-files')
    const path = await uploadAgreementBytes(r.code, f.name, f.bytes)
    const previous = r.agreement?.name || null
    r.agreement = { path, name: f.name.slice(0, 160), size: f.bytes.length, at: new Date().toISOString(), by: String(row.approved_by || '') }
    const w = await saveRecord(r, by)
    if (!w.ok) return { status: 'unknown', result: { error: 'stored the file but could not save the record: ' + (w.error || ''), path } }
    // The onboarding index shows the "agreement" tick from oo_index (lib/owner-onboard-server keeps it in step on save).
    await logAdmin({ email: String(row.approved_by || ''), area: 'owner-onboarding', action: 'agreement-import', target: r.code,
      detail: { source: 'drive', file: a.fileId, name: f.name, size: f.bytes.length, replaced: previous, via: by } })
    return { status: 'done', result: { name: f.name, size: f.bytes.length, replaced: previous } }
  }
  if (a.op === 'garden_port') {
    const { portOne, portPlans } = await import('@/lib/garden/port')
    // Jon's rule (2026-12-09): ported reservations go to VIRTUAL rooms only. portOne assigns the virtual room; this
    // refuses up front when the booking has none.
    const plan = (await portPlans(0, a.guestyId)).find(x => x.guestyId === a.guestyId)
    if (!plan) return { status: 'failed', result: { error: 'no such Botanica booking in the port plan' } }
    if (!plan.virtualId || !plan.virtualTypeId) return { status: 'refused', result: { error: 'no virtual room for this booking; ports go to virtual rooms only' } }
    // The mirror can be days old for an inactive listing (6103, 12-23), so ask Guesty now: refuse a booking that is no
    // longer live there or whose dates moved, and show what Guesty says on the dry run too.
    const { guestyGet } = await import('@/lib/guesty')
    const g: any = await guestyGet('/reservations/' + a.guestyId + '?fields=' + encodeURIComponent('status checkInDateLocalized checkOutDateLocalized confirmationCode listingId')).catch(() => null)
    if (!g?._id) return { status: 'failed', result: { error: 'could not read the booking from Guesty just now; try again' } }
    const guesty = { status: String(g.status || ''), checkIn: String(g.checkInDateLocalized || '').slice(0, 10), checkOut: String(g.checkOutDateLocalized || '').slice(0, 10), code: String(g.confirmationCode || '') }
    if (!['confirmed', 'checked_in', 'checked_out', 'reserved'].includes(guesty.status)) return { status: 'refused', result: { error: `Guesty says this booking is ${guesty.status || 'unknown'} now; not ported`, guesty } }
    if (guesty.checkIn !== plan.checkIn || guesty.checkOut !== plan.checkOut) return { status: 'refused', result: { error: `Guesty's dates (${guesty.checkIn} to ${guesty.checkOut}) differ from the mirror (${plan.checkIn} to ${plan.checkOut}); re-sync first`, guesty } }
    const out: any = await portOne(a.guestyId, by, { dry: row.dry, baseFallback: a.baseFallback, fromToday: a.fromToday, paymentType: a.paymentType })
    return { status: out?.ok ? 'done' : 'failed', result: { ...trim(out), guesty } }
  }
  if (a.op === 'garden_reconcile') {
    const L = await import('@/lib/garden/calendar-link')
    const out = await L.reconcileRoom(a.room, a.from, a.to, by, row.dry, undefined, { person: true })
    return { status: out.conflicts.length ? 'failed' : 'done', result: trim({ did: out.did, conflicts: out.conflicts, verified: out.verified, ms: out.ms }) }
  }
  if (a.op === 'garden_status') {
    const L = await import('@/lib/garden/calendar-link')
    const r: any = await L.readRoom(a.room, a.from, a.to)
    return { status: 'done', result: trim({ readOnly: true, room: r.room, nights: r.nights, blocks: r.blocks }) }
  }
  if (a.op === 'guidebook_retag') {
    const { data: gb } = await db.from('guidebooks').select('id,sections').eq('id', a.bookId).maybeSingle()
    if (!gb) return { status: 'failed', result: { error: 'no such guidebook' } }
    const old: any[] = Array.isArray((gb as any).sections?._photoMeta) ? (gb as any).sections._photoMeta : []
    const pool = Array.from(new Set(old.map(p => String(p?.url || '')).filter(u => /^https:\/\//i.test(u)))).slice(0, 20)
    if (!pool.length) return { status: 'failed', result: { error: 'book has no tagged photos to re-tag' } }
    const { tagPhotos } = await import('@/lib/guidebook-photo-tags')
    const { blocksPhoto } = await import('@/lib/guide-stay-rules')
    const fresh = await tagPhotos(pool)
    if (!fresh.some(p => p.category !== 'other' || p.quality !== 3 || p.coverWorthy)) return { status: 'failed', result: { error: 'the tagger returned nothing (no key or the model failed); nothing written' } }
    // keep an appliance label the old pass read when the new one has none
    const oldBy = new Map(old.map(p => [String(p?.url || ''), p]))
    const meta = fresh.map(p => (p.label ? p : { ...p, label: String(oldBy.get(p.url)?.label || '').slice(0, 60) }))
    const summary = { photos: pool.length, blockedBefore: old.filter(p => blocksPhoto(p)).length, blockedAfter: meta.filter(p => blocksPhoto(p)).length, overlayText: meta.filter(p => p.overlayText).length, sceneText: meta.filter(p => p.sceneText).length, showsLock: meta.filter(p => p.showsLock).length, coverWorthy: meta.filter(p => p.coverWorthy && !blocksPhoto(p)).length }
    if (row.dry) return { status: 'done', result: { dry: true, ...summary } }
    // Re-read right before the write so an edit made while the tagger ran is kept; only _photoMeta is replaced.
    const { data: now } = await db.from('guidebooks').select('sections').eq('id', a.bookId).maybeSingle()
    const sections = { ...(((now as any)?.sections) || {}), _photoMeta: meta }
    const { error } = await db.from('guidebooks').update({ sections }).eq('id', a.bookId)
    if (error) return { status: 'failed', result: { error: error.message.slice(0, 200) } }
    return { status: 'done', result: summary }
  }
  if (a.op === 'slack_update' || a.op === 'slack_delete') {
    // ONE CURRENT VERSION (Jon 12-14). Only a message the Eve bot itself posted; never a person's, never Jon's account.
    const { slackGet, slackApi, readMessage, updateMessage, deleteMessage } = await import('@/lib/slack')
    if (a.op === 'slack_update') { const bad = await spContentRefusal(a.text, viaStanding); if (bad) return bad }
    const info = await slackGet('conversations.info', { channel: a.channel })
    if (!info?.ok) return { status: 'failed', result: { error: String(info?.error || 'conversations.info failed') } }
    const ch = info.channel || {}
    const where = spWhereRefusal({ ...ch, id: a.channel }, viaStanding)
    if (where) return { status: 'refused', result: { error: where, name: ch.name } }
    if (a.op === 'slack_update') { const bill = await billingPostRefusal(a.text, a.channel); if (bill) return { status: 'refused', result: { error: bill, name: ch.name } } }
    const auth = await slackApi('auth.test', {}).catch(() => null)
    if (!auth?.ok || !auth.user_id) return { status: 'failed', result: { error: 'could not read the bot identity' } }
    const me = { userId: String(auth.user_id) }
    const msg = await readMessage(a.channel, a.ts, a.threadTs)
    if (!msg) return { status: 'refused', result: { error: 'message not found (give thread_ts for a reply)', name: ch.name } }
    if (!isBotOwn(msg, { userId: me.userId, botId: auth.bot_id ? String(auth.bot_id) : null })) return { status: 'refused', result: { error: 'not a message the Eve bot posted; only the bot\'s own messages can be edited or deleted', name: ch.name } }
    if (viaStanding) {
      // Vic 12-14: only a message from a done slack_post row, and only by the agent that posted it.
      const { data: origRows } = await db.from('agent_ops').select('id,args,result').eq('op', 'slack_post').eq('status', 'done').eq('dry', false).eq('result->>ts', a.ts).limit(5)
      const orig = ((origRows || []) as any[]).find(r => String(r?.args?.channel || r?.result?.channel || '') === a.channel) || null
      const own = spOwnRefusal(orig ? { agent: orig.result?.agent ?? orig.args?.agent ?? null } : null, a.agent)
      if (own) return { status: 'refused', result: { error: own, name: ch.name } }
      if (a.op === 'slack_delete') { const rep = spDeleteRepliesRefusal(msg); if (rep) return { status: 'refused', result: { error: rep, name: ch.name } } }
    }
    if (row.dry) return { status: 'done', result: { dry: true, name: ch.name, would: a.op === 'slack_update' ? 'edit' : 'delete', was: String(msg.text || '').slice(0, 300), ...(a.op === 'slack_update' ? { to: a.text.slice(0, 600) } : {}) } }
    const r = a.op === 'slack_update' ? await updateMessage(a.channel, a.ts, a.text, { agent: a.agent }) : await deleteMessage(a.channel, a.ts)
    return { status: r.ok ? 'done' : 'failed', result: { name: ch.name, ts: a.ts, agent: a.agent, [a.op === 'slack_update' ? 'edited' : 'deleted']: r.ok, ...(r.ok ? {} : { error: String(r.error || 'failed') }) } }
  }
  if (a.op === 'slack_post') {
    // From the Eve bot, never Jon's account (quiet plan, Jon 12-14). A standing yes means no person sees the row first,
    // so every check runs here (Vic 12-14): content, private terms, where, volume, quiet hours.
    const bad = await spContentRefusal(a.text, viaStanding)
    if (bad) return bad
    // 2b. DONE-CHECK (Jon 12-15: "audit every message slack before it goes out, to make sure the work was not completed").
    // Every post names the work it asks about (refs, [] for none); each is read live now, done items come out, and
    // the post is held when nothing is left or a ref can't be read. What came out is logged on the row.
    const pr = parseRefs(a.refs)
    if (!pr.ok) return { status: 'refused', result: { error: pr.error } }
    const states = await refStates(pr.refs)
    const dc = applyDoneCheck(a.text, pr.refs, states)
    const doneLog = dc.dropped.length ? { doneDropped: dc.dropped.map(r => ({ kind: r.kind, id: r.id, line: r.lines[0] })) } : {}
    if (dc.hold) return { status: 'refused', result: { held: true, error: 'done-check: ' + dc.hold, ...doneLog } }
    // 2c. WHAT THE POST SAYS, NOT ONLY WHAT IT DECLARES (Jon 12-27: "verify by Breezeway … and check other outlets"). Of 68
    // things these posts asked for in ten days, 11 were already done: the work wasn't in `refs`, or the room had said so.
    const { postSettled } = await import('@/lib/eve/still-open')
    const settled = await postSettled(a.text, a.channel, pr.refs.filter(r => r.kind === 'bz_task').map(r => r.id)).catch(() => null)
    if (settled) return { status: 'refused', result: { held: true, error: 'done-check: ' + settled + '; take it out and queue it again', ...doneLog } }
    // The shorter post must still pass the post rules (opener, length, items) (Vic 12-15).
    if (dc.dropped.length) {
      const relint = spLint(dc.text)
      if (!relint.ok) return { status: 'refused', result: { held: true, error: 'done-check: after taking out done items the post fails the post rules (' + relint.error + '); queue it again', ...doneLog } }
      a.text = relint.text
    }
    // 3. WHERE: a channel the bot is in; never a DM or #vr-gm; shared channels and #everybody need Jon's own yes.
    const { slackGet } = await import('@/lib/slack')
    const info = await slackGet('conversations.info', { channel: a.channel })
    if (!info?.ok) return { status: 'failed', result: { error: String(info?.error || 'conversations.info failed') } }
    const ch = info.channel || {}
    if (ch.is_im || ch.is_mpim) return { status: 'refused', result: { error: 'DMs are not posted from here' } }
    const where = spWhereRefusal({ ...ch, id: a.channel }, viaStanding)
    if (where) return { status: 'refused', result: { error: where, name: ch.name } }
    { const bill = await billingPostRefusal(a.text, a.channel); if (bill) return { status: 'refused', result: { error: bill, name: ch.name } } }
    if (!ch.is_member) return { status: 'refused', result: { error: 'the Eve bot is not in #' + String(ch.name || a.channel) + '; queue a slack_join first (public) or ask for an invite (private)', name: ch.name } }
    // 4. QUIET HOURS for top-level posts (standing yes only).
    const etHour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date()))
    const quiet = spQuietRefusal(etHour, a.threadTs, a.now, viaStanding)
    if (quiet) return { status: 'refused', result: { error: quiet, name: ch.name } }
    // 5. VOLUME: the same words already in this room or thread (eve_said), and a daily cap on top-level posts.
    const { alreadySaid, markSaid } = await import('@/lib/eve/said')
    const dup = await alreadySaid({ channel: a.channel, threadTs: a.threadTs, text: a.text, subject: null })
    if (dup.dup) return { status: 'refused', result: { error: 'already said: ' + dup.why, name: ch.name } }
    if (viaStanding && !a.threadTs) {
      const etDayOf = (t: string | number | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t))
      const todayEt = etDayOf(Date.now())
      const { data: today } = await db.from('agent_ops').select('id,args,result,ran_at').eq('op', 'slack_post').eq('status', 'done').gte('ran_at', new Date(Date.now() - 30 * 3600_000).toISOString()).limit(1000)
      const n = ((today || []) as any[]).filter(r => r?.ran_at && etDayOf(r.ran_at) === todayEt && String(r?.args?.channel || '') === a.channel && !r?.args?.thread_ts && !r?.args?.threadTs && !r?.result?.dry).length
      if (n >= SP_DAILY_CAP) return { status: 'refused', result: { error: `#${String(ch.name || a.channel)} already had ${n} agent posts today (cap ${SP_DAILY_CAP}); reply in the existing thread instead`, name: ch.name } }
    }
    if (row.dry) return { status: 'done', result: { dry: true, wouldPost: a.text.slice(0, 600), name: ch.name, thread: a.threadTs, agent: a.agent, ...doneLog } }
    const { postToChannel, postThreadReply } = await import('@/lib/slack')
    const p = a.threadTs ? await postThreadReply(a.channel, a.threadTs, a.text, { agent: a.agent }) : await postToChannel(a.channel, a.text, undefined, { agent: a.agent })
    if (!p.ok) return { status: 'failed', result: { error: String(p.error || 'post failed'), name: ch.name } }
    await markSaid({ channel: a.channel, threadTs: a.threadTs, text: a.text, subject: null, by: 'agent-ops:' + by, ts: p.ts ? String(p.ts) : null }).catch(() => null)
    return { status: 'done', result: { ts: p.ts || null, channel: a.channel, name: ch.name, thread: a.threadTs, agent: a.agent, ...doneLog } }
  }
  if (a.op === 'slack_join') {
    const { slackGet, slackApi } = await import('@/lib/slack')
    const info = await slackGet('conversations.info', { channel: a.channel })
    if (!info?.ok) return { status: 'failed', result: { error: String(info?.error || 'conversations.info failed') } }
    const ch = info.channel || {}
    const no = slackJoinRefusal(ch)
    if (no) return { status: 'refused', result: { error: no, name: ch.name } }
    if (ch.is_member) return { status: 'done', result: { alreadyMember: true, name: ch.name } }
    if (row.dry) return { status: 'done', result: { dry: true, wouldJoin: true, name: ch.name } }
    const j = await slackApi('conversations.join', { channel: a.channel })
    return { status: j?.ok ? 'done' : 'failed', result: { name: ch.name, ...(j?.ok ? { joined: true } : { error: String(j?.error || 'join failed') }) } }
  }
  if (a.op === 'bz_task') {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const no = bzDateRefusal(a.scheduledDate, today)
    if (no) return { status: 'refused', result: { error: no } }
    let home: any = null
    if (a.homeId > 0) home = (await db.from('breezeway_properties').select('home_id,name,reference_property_id').eq('home_id', a.homeId).maybeSingle()).data
    else if (a.listingId) {
      // by the Guesty listing: the mirror first, then Breezeway itself (new units arrive there before the mirror refresh)
      home = ((await db.from('breezeway_properties').select('home_id,name,reference_property_id').eq('reference_property_id', a.listingId).limit(1)).data || [])[0] || null
      if (!home) {
        const { bzApi } = await import('@/lib/breezeway')
        for (let page = 1; page <= 10 && !home; page++) {
          const r = await bzApi(`/property?limit=100&page=${page}`)
          if (!r.ok) return { status: 'unknown', result: { error: 'Breezeway did not answer the home lookup (' + r.status + ')' } }
          const arr: any[] = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : Array.isArray(r.data?.data) ? r.data.data : []
          const hit = arr.find(p => String(p?.reference_property_id || '') === a.listingId)
          if (hit) {
            home = { home_id: Number(hit.id), name: hit.name || null, reference_property_id: a.listingId }
            // the mirror learns the new home now, the same row the full sync writes (live rows only: a dry run writes nothing)
            if (!row.dry) await db.from('breezeway_properties').upsert({ home_id: Number(hit.id), reference_property_id: a.listingId, name: hit.name || null, status: hit.status || null, updated_at: new Date().toISOString() }, { onConflict: 'home_id' }).then(() => {}, () => {})
          }
          if (arr.length < 100) break
        }
      }
      if (!home) return { status: 'failed', result: { error: 'Breezeway has no home for this Guesty listing yet (checked live). It usually imports new listings within a day; queue again later.' } }
      a.homeId = Number(home.home_id)
    }
    if (!home) return { status: 'failed', result: { error: 'no such Breezeway home in the mirror' } }
    // THE TASK GUARD (Jon, 2026-12-17: "you don't strip units that have guests in them"): a unit's own home is
    // judged against its bookings that day (lib/task-guard). Building homes (no listing) are not judged.
    if (home.reference_property_id) {
      const { checkTasks } = await import('@/lib/task-guard')
      const v = (await checkTasks([{ listingId: String(home.reference_property_id), name: a.name, date: a.scheduledDate }]))[0]
      if (v && v.level === 'block') return { status: 'refused', result: { error: 'task guard: ' + v.reason + ' on ' + a.scheduledDate } }
    }
    // Door codes never travel into a task through this path (Security): the text must come through the mask unchanged.
    const text = [a.description, a.dueDate ? dueLine(a.dueDate) : '', '— Lighthouse'].filter(Boolean).join('\n\n')
    if (noCodes(a.name) !== a.name || noCodes(a.description) !== a.description) return { status: 'refused', result: { error: 'name or description contains something the code mask hides; fix the text and queue again' } }
    const body: Record<string, any> = { home_id: a.homeId, name: a.name, type_department: a.department, type_priority: a.priority, scheduled_date: a.scheduledDate, description: text, source: 'agent-ops', ...(a.assigneeIds.length ? { assignments: a.assigneeIds } : {}) }
    if (row.dry) return { status: 'done', result: { dry: true, wouldCreate: { home: (home as any).name, homeId: a.homeId, department: a.department, scheduled: a.scheduledDate, priority: a.priority, assignees: a.assigneeIds.length, name: a.name } } }
    const { createBreezewayTask } = await import('@/lib/breezeway')
    const r = await createBreezewayTask(body)
    const id = r.ok && r.data?.id != null ? String(r.data.id) : null
    await logAdmin({ email: String(row.approved_by || ''), area: 'breezeway', action: 'agent-op-task', target: String(a.homeId), detail: { taskId: id, name: a.name, via: by, status: r.status } }).catch(() => {})
    if (!id) return { status: r.status >= 500 || !r.status ? 'unknown' : 'failed', result: { httpStatus: r.status, error: String(r.text || '').slice(0, 200) } }
    return { status: 'done', result: { taskId: id, home: (home as any).name, reused: r.reused ? true : undefined } }
  }
  if (a.op === 'onboard_record_create') {
    // Jon 2026-12-14 (Arya): the owner's record, filled from Guesty, every step done but what the owner still owes.
    const { data: ls } = await db.from('guesty_listings').select('id, nickname, address_full').in('id', a.units.map(u => u.listingId))
    const byId = new Map(((ls || []) as any[]).map(l => [String(l.id), l]))
    const missing = a.units.filter(u => !byId.has(u.listingId)).map(u => u.unit)
    if (missing.length) return { status: 'refused', result: { error: 'not in the Guesty mirror: ' + missing.join(', ') } }
    // never a second record for the same owner or the same listing
    const { listRecords, readRecord, createRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const clash: string[] = []
    for (const row0 of await listRecords().catch(() => [])) {
      if ((row0 as any).archived) continue
      const r0: any = await readRecord(row0.code).catch(() => null)
      if (!r0) continue
      if (String(r0.custom?.ownerEmail || '').toLowerCase() === a.ownerEmail) clash.push(row0.code + ' (same owner email)')
      const linked = [r0.attach?.listingId, r0.home?.listingId, ...((r0.more || []) as any[]).map(h => h?.listingId)].filter(Boolean)
      const hit = a.units.filter(u => linked.includes(u.listingId)).map(u => u.unit)
      if (hit.length) clash.push(row0.code + ' (has ' + hit.join(', ') + ')')
    }
    if (clash.length) return { status: 'refused', result: { error: 'already in onboarding: ' + clash.slice(0, 5).join('; ') } }
    const units = a.units.map(u => ({ unit: u.unit, nickname: String(byId.get(u.listingId)?.nickname || '') }))
    if (row.dry) return { status: 'done', result: { dry: true, owner: a.ownerName, units, stepsDone: a.stepsDone, paperworkOnly: a.paperworkOnly, draftInvite: a.draftInvite } }
    const home = (u: typeof a.units[number]) => ({ address: a.address, unit: u.unit, listingId: u.listingId, bedrooms: u.bedrooms, bathrooms: u.bathrooms, guests: u.guests, sqft: u.sqft })
    const r: any = await createRecord({
      custom: { ownerName: a.ownerName, ownerEmail: a.ownerEmail, ownerPhone: a.ownerPhone, askHome: !a.paperworkOnly, askSupplies: !a.paperworkOnly, askLinen: !a.paperworkOnly, askPayout: true, paperworkOnly: a.paperworkOnly },
      attach: { property: a.property, listingId: a.units[0].listingId, unitLabel: a.units[0].unit },
      home: home(a.units[0]), more: a.units.slice(1).map(home),
      deal: { liveDate: a.liveDate, fee: a.fee, llc: a.llc, address: a.address, terms: a.terms },
      teamNotes: a.teamNotes,
    }, by)
    r.steps = ocSteps(a.stepsDone, new Date().toISOString().slice(0, 10))
    const w = await saveRecord(r, by)
    if (!w.ok) return { status: 'failed', result: { error: 'record made (' + r.code + ') but the steps did not save: ' + (w.error || '') } }
    let draftId = '', draftError = ''
    if (a.draftInvite) {
      const { emailMagicLink } = await import('@/lib/owner-onboard-auth')
      const d = await emailMagicLink(r, process.env.NEXT_PUBLIC_SITE_URL || 'https://lighthouse-stay.vercel.app', 'invite', 'p', undefined, undefined, { draft: true }).catch((e: any) => ({ ok: false, error: String(e?.message || e), draftId: '' }))
      draftId = d.draftId || ''; draftError = d.ok ? '' : String(d.error || 'draft failed')
    }
    await logAdmin({ email: String(row.approved_by || ''), area: 'owner-onboarding', action: 'agent-op-create', target: r.code, detail: { units: units.length, stepsDone: a.stepsDone, draftId, via: by } }).catch(() => {})
    return { status: 'done', result: { code: r.code, units, draftId, ...(draftId ? { draftNote: r.auth?.pass ? 'the draft carries a one-time link that stops working 7 days from now' : 'the draft carries the owner\'s setup link: it works until they set a password; the draft sits in Gmail drafts until a person sends it' } : {}), ...(draftError ? { draftError } : {}) } }
  }
  if (a.op === 'billing_adjust') {
    // Same partial upsert as /api/billing/task action 'adjust': only the keys on the row change. The task must be in the
    // Breezeway mirror; a final-approved line is never changed here (send it back on the desk first).
    const { data: tk } = await db.from('breezeway_tasks_sync').select('id, name').eq('id', a.taskId).limit(1)
    if (!(tk || []).length) return { status: 'refused', result: { error: 'task ' + a.taskId + ' is not in the Breezeway mirror' } }
    const { data: cr, error: ce } = await db.from('billing_adjustments').select('task_id, excluded, note, billed_hours, review_state').eq('task_id', a.taskId).limit(1)
    if (ce) return { status: 'failed', result: { error: 'could not read billing_adjustments: ' + ce.message.slice(0, 120) } }
    const cur: any = (cr || [])[0] || {}
    if (cur.review_state === 'gm_approved') return { status: 'refused', result: { error: 'this line is final-approved: send it back to review on the Billing desk first' } }
    const before = { billedHours: cur.billed_hours ?? null, excluded: !!cur.excluded, note: cur.note ?? null }
    const after = { billedHours: a.billedHours !== undefined ? a.billedHours : before.billedHours, excluded: a.excluded !== undefined ? a.excluded : before.excluded, note: a.note !== undefined ? a.note : before.note }
    const title = noCodes(cleanText(String((tk as any[])[0].name || '')) ?? '').slice(0, 80)
    if (row.dry) return { status: 'done', result: { dry: true, taskId: a.taskId, title, before, after, reviewState: cur.review_state || 'open' } }
    const patch: Record<string, any> = { task_id: a.taskId, updated_by: 'agent-ops:' + by, updated_at: new Date().toISOString() }
    if (a.billedHours !== undefined) patch.billed_hours = a.billedHours
    if (a.excluded !== undefined) patch.excluded = a.excluded
    if (a.note !== undefined) patch.note = a.note
    // Upsert only the keys above: a row that already exists keeps its other columns (line items, overrides, review state).
    const { error } = cr && cr.length
      ? await db.from('billing_adjustments').update(patch).eq('task_id', a.taskId).neq('review_state', 'gm_approved')
      : await db.from('billing_adjustments').insert(patch)
    if (error) return { status: 'failed', result: { error: error.message.slice(0, 160) } }
    await logAdmin({ email: String(row.approved_by || ''), area: 'billing', action: 'agent-op-adjust', target: a.taskId, detail: { via: by, keys: Object.keys(patch).filter(k => !['task_id', 'updated_by', 'updated_at'].includes(k)) } }).catch(() => {})
    const { data: rb } = await db.from('billing_adjustments').select('excluded, note, billed_hours').eq('task_id', a.taskId).limit(1)
    const got: any = (rb || [])[0] || {}
    const readBack = { billedHours: got.billed_hours ?? null, excluded: !!got.excluded, note: got.note ?? null }
    return { status: 'done', result: { taskId: a.taskId, title, before, after: readBack, readBack: JSON.stringify(readBack) === JSON.stringify(after) ? 'matches' : 'differs' } }
  }
  if (a.op === 'billing_translate') {
    const { breezewayConfigured } = await import('@/lib/breezeway')
    if (!breezewayConfigured()) return { status: 'failed', result: { error: 'Breezeway is not configured' } }
    const { translateBillingTasks } = await import('@/lib/billing-translate')
    // A shorter budget than the desk's 240 s: the cron run has other rows. Resumable: queue another row for the rest.
    const r = await translateBillingTasks({ month: a.month, ids: a.ids, budgetMs: 150_000, dry: row.dry }, 'agent-ops:' + by)
    if (!r.ok) return { status: 'failed', result: { error: r.error } }
    if (row.dry) return { status: 'done', result: { dry: true, month: a.month, scanned: r.scanned, wouldSend: r.candidates } }
    await logAdmin({ email: String(row.approved_by || ''), area: 'billing', action: 'agent-op-translate', target: a.month, detail: { via: by, translated: r.translated, failed: r.failed, remaining: r.remaining } }).catch(() => {})
    return { status: r.failed && !r.translated ? 'failed' : 'done', result: { month: a.month, scanned: r.scanned, candidates: r.candidates, translated: r.translated, failed: r.failed, remaining: r.remaining, changedIds: r.changed.map(c => c.id).slice(0, 200) } }
  }
  if (a.op === 'bz_task_comment') {
    // One plain-text comment on one Breezeway task (rules: bzCommentRefusal). The task is read live first; the comment
    // goes once (skipped when the same text is already on the task), and the admin log keeps task id and length only.
    const { retrieveBreezewayTask, createBreezewayComment, listBreezewayComments, breezewayPersonName } = await import('@/lib/breezeway')
    // Breezeway answers 422 without an author (12-18). The author is the exact person id on the row, checked live.
    const postingAs = await breezewayPersonName(a.authorId).catch(() => null)
    if (!postingAs) return { status: 'refused', result: { error: 'no Breezeway person with authorId ' + a.authorId } }
    const t = await retrieveBreezewayTask(a.taskId)
    if (!t.ok) return { status: 'failed', result: { error: 'Breezeway task not found or not readable (HTTP ' + t.status + ')' } }
    const text = a.body
    if (row.dry) return { status: 'done', result: { dry: true, taskId: a.taskId, chars: text.length, postingAs } }
    const prior = await listBreezewayComments(a.taskId).catch(() => ({ ok: false, comments: [] as { body: string }[] }))
    if (prior.comments.some(c => String(c.body || '').trim() === text)) return { status: 'done', result: { taskId: a.taskId, already: true } }
    const r = await createBreezewayComment(a.taskId, text, a.authorId)
    await logAdmin({ email: String(row.approved_by || ''), area: 'breezeway', action: 'agent-op-comment', target: String(a.taskId), detail: { via: by, chars: text.length, ok: r.ok, author: a.authorId } }).catch(() => {})
    return r.ok && r.status >= 200 && r.status < 300 ? { status: 'done', result: { taskId: a.taskId, commented: true, postingAs } } : { status: 'failed', result: { error: ('HTTP ' + r.status).slice(0, 40), postingAs } }
  }
  if (a.op === 'bz_task_close') {
    // Close stale duplicates (Jon via Gus 12-14): finished, never deleted. Each one is re-read live first and skipped
    // unless it is still open and its later task is done. The comment goes on before the close so the crew sees why.
    const { retrieveBreezewayTask, completeBreezewayTask, createBreezewayComment, listBreezewayComments, normalizeTaskStatus, mapBreezewayTask } = await import('@/lib/breezeway')
    const read = async (id: number): Promise<BzCloseTask | null> => {
      const r = await retrieveBreezewayTask(id)
      const t = r.ok ? (r.data?.task || r.data) : null
      if (!t || (t.id == null && !t.type_task_status)) return null
      const m: any = mapBreezewayTask(t)
      const lines = (x: any) => (Array.isArray(x) ? x.length : 0)
      return { status: normalizeTaskStatus(t), homeId: m.home_id != null ? Number(m.home_id) : null, dept: m.type_department, name: m.name,
        createdAt: t.created_at ?? null, finishedAt: m.finished_at, minutes: Number(m.total_minutes) || 0,
        costLines: lines(t.costs) + lines(t.supplies), ratePaid: Number(m.rate_paid) || 0 }
    }
    type Seen = { taskId: number; home: number | null; dept: string | null; name: string | null; laterName: string | null }
    const closed: Seen[] = [], skipped: (Seen & { why: string })[] = [], failed: { taskId: number; error: string }[] = []
    const notReached: number[] = [], stopAt = Date.now() + BZ_CLOSE_ROW_MS  // a run takes up to 10 rows inside 300 s
    for (const it of a.tasks) {
      if (Date.now() > stopAt) { notReached.push(it.taskId); continue }
      try {
        const me = await read(it.taskId), later = await read(it.laterTaskId)
        const seen: Seen = { taskId: it.taskId, home: me?.homeId ?? null, dept: me?.dept ?? null, name: me?.name ?? null, laterName: later?.name ?? null }
        const d = bzCloseDecision(it, me, later)
        if (!d.close) { skipped.push({ ...seen, why: d.why }); continue }
        if (row.dry) { closed.push(seen); continue }
        const prior = await listBreezewayComments(it.taskId).catch(() => ({ ok: false, comments: [] as { body: string }[] }))
        if (!bzHasCloseNote(prior.comments)) await createBreezewayComment(it.taskId, bzCloseNote(it)).catch(() => null)
        const r = await completeBreezewayTask(it.taskId)
        if (r.ok && r.status >= 200 && r.status < 300) closed.push(seen)
        else failed.push({ taskId: it.taskId, error: ('HTTP ' + r.status + ' ' + String(r.text || '')).slice(0, 120) })
      } catch (e: any) { failed.push({ taskId: it.taskId, error: String(e?.message || e).slice(0, 120) }) }
    }
    await logAdmin({ email: String(row.approved_by || ''), area: 'breezeway', action: row.dry ? 'agent-op-close-dry' : 'agent-op-close', target: String(a.tasks.length), detail: { via: by, closed: closed.map(x => x.taskId), skipped: skipped.map(x => [x.taskId, x.why]), failed } }).catch(() => {})
    const res = { ...(row.dry ? { dry: true, wouldClose: closed.length } : { closed: closed.length }), skipped: skipped.length, failed: failed.length, closedList: closed, skippedList: skipped, failedList: failed, ...(notReached.length ? { notReached, note: 'out of time; queue these again' } : {}) }
    return { status: failed.length && !closed.length ? 'failed' : 'done', result: res }
  }
  if (a.op === 'bz_task_delete') {
    // DELETE OLD DUPLICATES (Jon 12-15: "if similar job was done later delete the old task"; card "Delete the 58 clear
    // matches"). The same live guard as bz_task_close (bzCloseDecision): still open, later task done on the same home
    // and department, no time/cost/supply lines. What is deleted is kept in the result and the admin log (name, home,
    // department, later task), since Breezeway keeps nothing after a DELETE.
    const { retrieveBreezewayTask, deleteBreezewayTask, normalizeTaskStatus, mapBreezewayTask } = await import('@/lib/breezeway')
    const read = async (id: number): Promise<BzCloseTask | null> => {
      const r = await retrieveBreezewayTask(id)
      const t = r.ok ? (r.data?.task || r.data) : null
      if (!t || (t.id == null && !t.type_task_status)) return null
      const m: any = mapBreezewayTask(t)
      const lines = (x: any) => (Array.isArray(x) ? x.length : 0)
      return { status: normalizeTaskStatus(t), homeId: m.home_id != null ? Number(m.home_id) : null, dept: m.type_department, name: m.name,
        createdAt: t.created_at ?? null, finishedAt: m.finished_at, minutes: Number(m.total_minutes) || 0,
        costLines: lines(t.costs) + lines(t.supplies), ratePaid: Number(m.rate_paid) || 0 }
    }
    type Seen = { taskId: number; home: number | null; dept: string | null; name: string | null; created: string | null; laterTaskId: number; laterName: string | null; laterDone: string }
    const deleted: Seen[] = [], skipped: (Seen & { why: string })[] = [], failed: { taskId: number; error: string }[] = []
    const notReached: number[] = [], stopAt = Date.now() + BZ_CLOSE_ROW_MS
    for (const it of a.tasks) {
      if (Date.now() > stopAt) { notReached.push(it.taskId); continue }
      try {
        const me = await read(it.taskId), later = await read(it.laterTaskId)
        const seen: Seen = { taskId: it.taskId, home: me?.homeId ?? null, dept: me?.dept ?? null, name: me?.name ?? null, created: me?.createdAt ?? null, laterTaskId: it.laterTaskId, laterName: later?.name ?? null, laterDone: it.laterDone }
        const d = bzCloseDecision(it, me, later)
        if (!d.close) { skipped.push({ ...seen, why: d.why }); continue }
        if (row.dry) { deleted.push(seen); continue }
        const r = await deleteBreezewayTask(it.taskId)
        if (r.ok && r.status >= 200 && r.status < 300) deleted.push(seen)
        else failed.push({ taskId: it.taskId, error: ('HTTP ' + r.status + ' ' + String(r.text || '')).slice(0, 120) })
      } catch (e: any) { failed.push({ taskId: it.taskId, error: String(e?.message || e).slice(0, 120) }) }
    }
    await logAdmin({ email: String(row.approved_by || ''), area: 'breezeway', action: row.dry ? 'agent-op-delete-dry' : 'agent-op-delete', target: String(a.tasks.length), detail: { via: by, deleted, skipped: skipped.map(x => [x.taskId, x.why]), failed } }).catch(() => {})
    const res = { ...(row.dry ? { dry: true, wouldDelete: deleted.length } : { deleted: deleted.length }), skipped: skipped.length, failed: failed.length, deletedList: deleted, skippedList: skipped, failedList: failed, ...(notReached.length ? { notReached, note: 'out of time; queue these again' } : {}) }
    return { status: failed.length && !deleted.length ? 'failed' : 'done', result: res }
  }
  if (a.op === 'photo_import_push') {
    // New-unit photos (Jon 12-23, Gale 2008). The Photo import page's push, server side: same guard (no channel, and before
    // the live date or unlisted), and it never replaces photos a listing already has. Dry: what the delivery page holds.
    const P = await import('@/lib/photo-import-server')
    const { MAX_IMPORT } = await import('@/lib/photo-import-rules')
    const u = await P.unitOf(a.listingId)
    if (!u) return { status: 'failed', result: { error: 'listing not in the Lighthouse mirror' } }
    const block = await P.blockFor(a.listingId, u)
    if (block) return { status: 'refused', result: { error: block, nickname: P.txt(u.row.nickname, 60) } }
    const have = Array.isArray(u.raw.pictures) ? u.raw.pictures.length : 0
    // Building photos borrowed by URL must be live pictures of ANOTHER listing at the same street address (Jon 12-23).
    const borrowed = a.photos.map(p => p.url).filter(x => x.startsWith('https://assets.guesty.com/'))
    if (borrowed.length) {
      // Same street address (the mirror's building column is per unit for some buildings, e.g. Salato).
      const st = String(u.raw?.address?.street || '').trim(), zip = String(u.raw?.address?.zipcode || '').trim()
      const { data: sibs } = st && zip ? await supabaseAdmin().from('guesty_listings').select('id,pics:raw->pictures').filter('raw->address->>street', 'eq', st).filter('raw->address->>zipcode', 'eq', zip).neq('id', a.listingId).limit(200) : { data: [] as any[] }
      const known = new Set<string>()
      for (const l of (sibs || []) as any[]) for (const p of (Array.isArray(l.pics) ? l.pics : [])) known.add(String(p?.original || ''))
      const stray = borrowed.filter(x => !known.has(x))
      if (stray.length) return { status: 'refused', result: { error: `${stray.length} building photo(s) are not pictures of another listing at this address`, stray: stray.slice(0, 5).map(x => x.slice(-36)), nickname: P.txt(u.row.nickname, 60) } }
    }
    // Drive photos (Jon 12-29, W 1406): the dry run proves the server can read every one, so a live run won't stop halfway.
    const { driveFile, driveFileId } = await import('@/lib/agent-ops-rules')
    const drives = a.photos.map((p, i) => ({ i, url: p.url })).filter(p => driveFile(p.url))
    let driveNames: string[] | undefined
    if (row.dry && drives.length) {
      const { fetchDriveImage } = await import('@/lib/agreement-import')
      const { MAX_IMAGE_BYTES } = await import('@/lib/photo-import-rules')
      const bad: string[] = []
      // Vic 12-29: the read grant can see any image in the Drive, so the dry run names every file that would go public.
      const names: string[] = []
      for (const d of drives) { const f = await fetchDriveImage(driveFileId(d.url), 2 * MAX_IMAGE_BYTES); if (!f.ok) bad.push('photo ' + (d.i + 1) + ': ' + f.error); else names.push((d.i + 1) + ': ' + f.name) }
      if (bad.length) return { status: 'refused', result: { error: `${bad.length} Drive photo(s) could not be read`, bad: bad.slice(0, 10), nickname: P.txt(u.row.nickname, 60) } }
      driveNames = names
    }
    if (a.replace) {
      // REPLACE (Ray 12-23, Gale 2008: the first import loaded 525px copies + a logo). Only a set an earlier import put
      // there: every mirrored picture is ours for this listing AND the live count matches it, so no one else's photo goes.
      const { onlyOurPhotos, sameAsImport, pictureSetKey, REPLACE_LONG_EDGE } = await import('@/lib/agent-ops-rules')
      const { guestyGet } = await import('@/lib/guesty')
      const live: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
      if (!live?._id) return { status: 'failed', result: { error: 'could not read the live Guesty listing' } }
      const liveN = Array.isArray(live.pictures) ? live.pictures.length : 0
      // Or the live set is exactly what the last live import for this listing wrote (same captions, same order).
      const ours = onlyOurPhotos(u.raw.pictures, a.listingId) || await (async () => {
        const { data: prev } = await supabaseAdmin().from('agent_ops').select('args').eq('op', 'photo_import_push').eq('dry', false).eq('status', 'done').lt('id', row.id).filter('args->>listingId', 'eq', a.listingId).order('id', { ascending: false }).limit(1)
        const ph: any[] = Array.isArray((prev as any)?.[0]?.args?.photos) ? (prev as any)[0].args.photos : []
        return sameAsImport(live.pictures, ph.map((p: any) => noCodes(cleanText(String(p?.caption || '')) || '')))
      })()
      // replaceAny (Jon 12-24, Bunkhouse) skips "ours" but never the live-count check, and a live run is still pinned by expectSet.
      if ((!ours && !a.replaceAny) || liveN !== have) return { status: 'refused', result: { error: `replace only swaps photos a Lighthouse import loaded (mirror ${have}, live ${liveN}, ours: ${ours}); fix by hand, or a Jon-approved replaceAny row`, nickname: P.txt(u.row.nickname, 60) } }
      const liveSet = await pictureSetKey(live.pictures)
      if (!row.dry && a.expectSet !== liveSet) return { status: 'refused', result: { error: a.expectSet ? 'the live photo set changed since the dry run; dry-run again and check it' : 'a live replace needs expectSet = the liveSet from its dry run', liveSet } }
      const removed = (live.pictures as any[]).map((p: any) => String(p?.original || p?.thumbnail || '').replace(/^https:\/\/[^/]+/, '').slice(-70))
      if (row.dry) return { status: 'done', result: { dry: true, ...(driveNames ? { driveFiles: driveNames } : {}), nickname: P.txt(u.row.nickname, 60), wouldRemove: liveN, liveSet, wouldPush: a.photos.length, first: a.photos.slice(0, 5).map(p => ({ file: p.url.slice(-41), caption: P.txt(p.caption, 80) })) } }
      const out = await P.pushUnitPhotos({ listingId: a.listingId, u, own: a.photos.map(p => p.url), captions: a.photos.map(p => noCodes(cleanText(p.caption) || '')), amenity: [], who: 'agent-ops:' + by, longEdge: REPLACE_LONG_EDGE, strict: true, edits: a.photos.map(p => ({ mirror: !!p.mirror, enhance: !!p.enhance })) })
      await logAdmin({ email: String(row.approved_by || ''), area: 'photos', action: 'agent-op-photo-replace', target: a.listingId, detail: { via: by, ok: out.ok, count: out.ok ? out.count : 0, removed, replaceAny: !!a.replaceAny } }).catch(() => {})
      if (!out.ok) return { status: 'failed', result: { error: out.error, failed: out.failed || [], removed: 0 } }
      const after: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
      const pics: any[] = Array.isArray(after?.pictures) ? after.pictures : []
      return { status: 'done', result: { pushed: out.count, removed: removed.length, removedFiles: removed, guestyPhotos: after ? pics.length : null, first5: pics.slice(0, 5).map((p: any) => P.txt(p?.caption, 80)) } }
    }
    if (have) return { status: 'refused', result: { error: `the listing already has ${have} photos; this op only fills an empty listing`, nickname: P.txt(u.row.nickname, 60) } }
    if (a.photos.length) {
      // EXPLICIT ORIGINALS into an empty listing (Ray 12-23, Salato 306): same all-or-nothing, re-encoded load as replace.
      const { REPLACE_LONG_EDGE } = await import('@/lib/agent-ops-rules')
      if (row.dry) return { status: 'done', result: { dry: true, ...(driveNames ? { driveFiles: driveNames } : {}), nickname: P.txt(u.row.nickname, 60), wouldPush: a.photos.length, mirrored: a.photos.filter(p => p.mirror).length, enhanced: a.photos.filter(p => p.enhance).length, first: a.photos.slice(0, 5).map(p => ({ file: p.url.slice(-41), caption: P.txt(p.caption, 80), ...(p.mirror ? { mirror: true } : {}) })) } }
      const out = await P.pushUnitPhotos({ listingId: a.listingId, u, own: a.photos.map(p => p.url), captions: a.photos.map(p => noCodes(cleanText(p.caption) || '')), amenity: [], who: 'agent-ops:' + by, longEdge: REPLACE_LONG_EDGE, strict: true, edits: a.photos.map(p => ({ mirror: !!p.mirror, enhance: !!p.enhance })) })
      await logAdmin({ email: String(row.approved_by || ''), area: 'photos', action: 'agent-op-photo-import', target: a.listingId, detail: { via: by, ok: out.ok, count: out.ok ? out.count : 0, explicit: true } }).catch(() => {})
      if (!out.ok) return { status: 'failed', result: { error: out.error, failed: out.failed || [] } }
      const after: any = await (await import('@/lib/guesty')).guestyGet('/listings/' + a.listingId).catch(() => null)
      const pics: any[] = Array.isArray(after?.pictures) ? after.pictures : []
      return { status: 'done', result: { pushed: out.count, guestyPhotos: after ? pics.length : null, first5: pics.slice(0, 5).map((p: any) => P.txt(p?.caption, 80)) } }
    }
    const d = await P.deliveryImages(a.deliveryUrl)
    if (!d.ok) return { status: 'failed', result: { error: d.error } }
    const take = d.images.slice(0, Math.min(a.max, MAX_IMPORT))
    if (!take.length) return { status: 'failed', result: { error: 'no photos found on the delivery page (it may need a browser to load)' } }
    if (row.dry) return { status: 'done', result: { dry: true, nickname: P.txt(u.row.nickname, 60), found: d.images.length, wouldPush: take.length, first: take.slice(0, 3).map(x => x.replace(/^https:\/\/[^/]+/, '').slice(-60)) } }
    const out = await P.pushUnitPhotos({ listingId: a.listingId, u, own: take, amenity: [], who: 'agent-ops:' + by })
    await logAdmin({ email: String(row.approved_by || ''), area: 'photos', action: 'agent-op-photo-import', target: a.listingId, detail: { via: by, ok: out.ok, count: out.ok ? out.count : 0 } }).catch(() => {})
    if (!out.ok) return { status: 'failed', result: { error: out.error, failed: out.failed || [] } }
    const after: any = await (await import('@/lib/guesty')).guestyGet('/listings/' + a.listingId).catch(() => null)
    return { status: 'done', result: { pushed: out.count, failed: out.failed, guestyPhotos: Array.isArray(after?.pictures) ? after.pictures.length : null } }
  }
  if (a.op === 'guesty_rooms_set') {
    // Beds per bedroom (Jon 2026-12-18, Amrit 1101). Read live, plan, write, read back, then refresh the Lighthouse row.
    const { guestyGet, guestyWrite, mapListing } = await import('@/lib/guesty')
    const { grPlan, grMatches, grBathPlan } = await import('@/lib/agent-ops-rules')
    const l: any = await guestyGet('/listings/' + a.listingId)
    if (!l?._id) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    if (l.active === false) return { status: 'refused', result: { error: 'listing is archived', nickname: l.nickname } }
    const spacesOf = (r: any): any[] => (Array.isArray(r?.spaces) ? r.spaces : Array.isArray(r?.data?.spaces) ? r.data.spaces : Array.isArray(r) ? r : [])
    const before = spacesOf(await guestyGet('/properties/spaces/unit-type/' + a.listingId))
    const steps = [...grPlan(before, a.bedrooms), ...grBathPlan(before, a.baths)]
    const listPatch: Record<string, number> = {}
    if (a.accommodates != null && l.accommodates !== a.accommodates) listPatch.accommodates = a.accommodates
    if (l.bedrooms !== a.bedrooms.length) listPatch.bedrooms = a.bedrooms.length
    const print = (sp: any[]) => sp.filter(x => x?.type === 'BEDROOM').sort((x, y) => (x.roomNumber ?? 999) - (y.roomNumber ?? 999)).map(x => Object.entries(x.beds || {}).filter(([, n]) => Number(n) > 0).map(([t, n]) => n + ' ' + t).join(' + ') || '(empty)')
    // A bedroom that has beds is removed only when the row says allowRemove:true (Vic, PR 498): a short list must not
    // quietly delete a real bedroom on the channels.
    const blocked = steps.filter(x => x.kind === 'remove' && x.hasBeds)
    if (blocked.length && !a.allowRemove) return { status: 'refused', result: { error: `would remove ${blocked.length} bedroom(s) that have beds; list every bedroom, or set allowRemove:true`, nickname: l.nickname, bedroomsNow: print(before), steps } }
    if (row.dry) return { status: 'done', result: { dry: true, nickname: l.nickname, bedroomsNow: print(before), steps, listPatch } }
    if (!steps.length && !Object.keys(listPatch).length) return { status: 'done', result: { unchanged: true, nickname: l.nickname, bedrooms: print(before) } }
    const errors: string[] = []
    for (const st of steps) {
      try {
        if (st.kind === 'edit') await guestyWrite('/properties/spaces/space/' + st.spaceId + '/edit', { beds: st.beds }, 'POST')
        else if (st.kind === 'addBath') await guestyWrite('/properties/spaces/unit-type/' + a.listingId + '/add', { type: st.type, name: st.name }, 'POST')
        else if (st.kind === 'add') await guestyWrite('/properties/spaces/unit-type/' + a.listingId + '/add', { type: 'BEDROOM', name: st.name, beds: st.beds }, 'POST')
        else await guestyWrite('/properties/spaces/space/' + st.spaceId + '/remove', undefined, 'POST')
      } catch (e: any) { errors.push(st.kind + ': ' + String(e?.message || e).slice(0, 120)) }
    }
    if (Object.keys(listPatch).length) { try { await guestyWrite('/listings/' + a.listingId, listPatch, 'PUT') } catch (e: any) { errors.push('listing: ' + String(e?.message || e).slice(0, 120)) } }
    const after = spacesOf(await guestyGet('/properties/spaces/unit-type/' + a.listingId).catch(() => null))
    const now: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
    if (now?._id) await db.from('guesty_listings').upsert([mapListing(now)], { onConflict: 'id' })
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-rooms-set', target: a.listingId, detail: { steps: steps.length, listPatch, via: by } }).catch(() => {})
    const ok = grMatches(after, a.bedrooms) && !grBathPlan(after, a.baths).length && (a.accommodates == null || now?.accommodates === a.accommodates) && !errors.length
    return { status: ok ? 'done' : 'unknown', result: { nickname: l.nickname, before: print(before), after: print(after), accommodates: now?.accommodates ?? null, bedrooms: now?.bedrooms ?? null, bathrooms: now?.bathrooms ?? null, synced: !!now?._id, ...(errors.length ? { errors } : {}) } }
  }
  if (a.op === 'guesty_listing_set') {
    const { guestyGet, guestyWrite, mapListing } = await import('@/lib/guesty')
    const l: any = await guestyGet('/listings/' + a.listingId)
    if (!l?._id) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    if (a.patch.active === false) {
      // Archive (Jon 2026-12-14): its own guard instead of the onboarding tag; intake-made listings carry no tags.
      let n: number | null = null
      try {
        const f = encodeURIComponent(JSON.stringify([{ field: 'listingId', operator: '$eq', value: a.listingId }]))
        const r: any = await guestyGet(`/reservations?fields=_id&limit=1&filters=${f}`)
        const c = Number(r?.count ?? (Array.isArray(r?.results) ? r.results.length : NaN))
        n = Number.isFinite(c) ? c : null
      } catch { n = null }
      const { count: mirrored, error: mErr } = await db.from('guesty_reservations').select('id', { count: 'exact', head: true }).eq('listing_id', a.listingId)
      if (mErr) return { status: 'refused', result: { error: 'could not read the reservation mirror; archive refused' } }
      if (n !== null && (mirrored || 0) > n) n = mirrored || 0
      const { data: links, error: lErr } = await db.from('app_settings').select('key').like('key', 'oo:%').like('value', `%${a.listingId}%`).limit(5)
      if (lErr || !links) return { status: 'refused', result: { error: 'could not check onboarding links; archive refused' } }
      const why = glArchiveRefusal(l, n, ((links || []) as any[]).map(x => String(x.key)), Date.now())
      if (why) return { status: 'refused', result: { error: why, nickname: l.nickname } }
    } else if (!(Array.isArray(l.tags) && l.tags.includes('onboarding'))) return { status: 'refused', result: { error: 'only listings tagged onboarding can be changed here' } }
    const priceNo = glPriceRefusal(a.patch, l)
    if (priceNo) return { status: 'refused', result: { error: priceNo, nickname: l.nickname, calendarDefault: l.calendarRules?.defaultAvailability ?? null } }
    const todo = glPatchMismatch(a.patch, l)
    if (!todo.length) return { status: 'done', result: { unchanged: true, nickname: l.nickname } }
    if (row.dry) return { status: 'done', result: { dry: true, nickname: l.nickname, wouldChange: todo, patch: a.patch, calendarDefault: l.calendarRules?.defaultAvailability ?? null, ...(todo.includes('basePrice') || todo.includes('cleaningFee') ? { pricesNow: { basePrice: l.prices?.basePrice ?? null, cleaningFee: l.prices?.cleaningFee ?? null }, priceExtras: glPriceExtras(l) } : {}) } }
    const pricesBefore = glPricesPrint(l)
    const { calendarBlocked, basePrice, cleaningFee, ...rest } = a.patch
    const rulesBefore = glRulesPrint(l)
    // Calendar first: a price never lands on a listing that could still open on its own.
    if (calendarBlocked && todo.includes('calendarBlocked')) await guestyWrite('/listings/' + a.listingId + '/availability-settings', GL_BLOCKED_BODY, 'PUT')
    if (Object.keys(rest).length && todo.some(k => !['calendarBlocked', 'basePrice', 'cleaningFee'].includes(k))) await guestyWrite('/listings/' + a.listingId, a.patch.active === false ? glArchiveBody() : rest, 'PUT')
    if (todo.includes('basePrice') || todo.includes('cleaningFee')) {
      if (calendarBlocked) { const mid: any = await guestyGet('/listings/' + a.listingId).catch(() => null); if (mid?.calendarRules?.defaultAvailability !== 'BLOCKED') return { status: 'unknown', result: { nickname: l.nickname, error: 'calendar default did not read back BLOCKED, so prices were NOT written', calendarDefault: mid?.calendarRules?.defaultAvailability ?? null } } }
      await guestyWrite('/listings/' + a.listingId, glPriceBody({ basePrice, cleaningFee }, l), 'PUT')
    }
    const now: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
    const rulesMoved = !!(calendarBlocked && now?._id && glRulesPrint(now) !== rulesBefore)
    const pricesMoved = !!((todo.includes('basePrice') || todo.includes('cleaningFee')) && (!now?._id || glPricesPrint(now) !== pricesBefore))
    if (now?._id) await db.from('guesty_listings').upsert([mapListing(now)], { onConflict: 'id' })
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-listing-set', target: a.listingId, detail: { patch: a.patch.active === false ? glArchiveBody() : a.patch, ...(a.patch.calendarBlocked ? { endpoint: 'availability-settings' } : {}), via: by } }).catch(() => {})
    const still = now?._id ? glPatchMismatch(a.patch, now) : todo
    return { status: still.length || rulesMoved || pricesMoved ? 'unknown' : 'done', result: { nickname: l.nickname, changed: todo.filter(k => !still.includes(k)), ...(still.length ? { notTaken: still } : {}), ...(rulesMoved ? { warning: 'other calendar rules changed after the default was set; check them in Guesty', rulesBefore, rulesAfter: glRulesPrint(now) } : {}), ...(pricesMoved ? { priceWarning: 'other price fields changed (or could not be read back) after the price write; check them in Guesty', pricesBefore, pricesAfter: now?._id ? glPricesPrint(now) : null } : {}), isListed: now?.isListed ?? null, active: now?.active ?? null, bedrooms: now?.bedrooms ?? null, bathrooms: now?.bathrooms ?? null, calendarDefault: now?.calendarRules?.defaultAvailability ?? null, basePrice: now?.prices?.basePrice ?? null, cleaningFee: now?.prices?.cleaningFee ?? null } }
  }
  if (a.op === 'staff_invite') {
    if (!isSuperadmin(String(row.approved_by || ''))) return { status: 'refused', result: { error: 'a staff login needs the owner\'s own approval' } }
    const { isRoot } = await import('@/lib/access')
    if (isRoot(a.email)) return { status: 'refused', result: { error: 'this account is protected' } }
    const { data: role } = await db.from('app_roles').select('key').eq('key', a.accessRole).maybeSingle()
    if (!role) return { status: 'refused', result: { error: 'no such role: ' + a.accessRole } }
    const { data: ex } = await db.from('app_users').select('role, status, access_role').eq('email', a.email).maybeSingle()
    if (ex) return { status: 'refused', result: { error: 'this email already has a Lighthouse row (' + String((ex as any).status || '') + '); change it on the Users page' } }
    if (row.dry) return { status: 'done', result: { dry: true, email: a.email, role: 'member', accessRole: a.accessRole, newRow: true } }
    const sb = db
    const { error: upErr } = await sb.from('app_users').insert([{ email: a.email, role: 'member', status: 'active', access_role: a.accessRole, businesses: ['vr'], invited_by: String(row.approved_by || ''), last_invited_at: new Date().toISOString() }])
    if (upErr) return { status: 'failed', result: { error: 'could not save the user row: ' + String(upErr.message || '').slice(0, 160) } }
    const { siteOrigin } = await import('@/lib/site-origin')
    const origin = siteOrigin(null).replace(/\/$/, '') || 'https://lighthouse-stay.vercel.app'
    let invite: { sent: boolean; note?: string } = { sent: false }
    try {
      const { error: invErr } = await (sb as any).auth.admin.inviteUserByEmail(a.email, { redirectTo: origin + '/auth/callback' })
      invite = invErr ? { sent: false, note: String(invErr.message || '').slice(0, 160) } : { sent: true }
    } catch (e: any) { invite = { sent: false, note: String(e?.message || e).slice(0, 160) } }
    await logAdmin({ email: String(row.approved_by || ''), area: 'users', action: 'invite', target: a.email, detail: { role: 'member', access_role: a.accessRole, withPassword: false, via: by } }).catch(() => {})
    const { data: rb } = await db.from('app_users').select('role, status, access_role').eq('email', a.email).maybeSingle()
    const got: any = rb || {}
    const ok = got.role === 'member' && got.status === 'active' && got.access_role === a.accessRole
    return { status: ok && invite.sent ? 'done' : 'unknown', result: { email: a.email, accessRole: got.access_role ?? null, role: got.role ?? null, invite, readBack: ok ? 'matches' : 'differs' } }
  }
  if (a.op === 'owner_invite') {
    const { readRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const { emailMagicLink, account } = await import('@/lib/owner-onboard-auth')
    const r: any = await readRecord(a.code)
    if (!r) return { status: 'failed', result: { error: 'no such onboarding code' } }
    const who = account(r, a.owner)
    if (!who) return { status: 'refused', result: { error: 'no such owner on this record' } }
    const to = String(who.email || '').trim().toLowerCase()
    if (!to) return { status: 'refused', result: { error: 'this owner has no email on the record' } }
    if (to !== a.expectEmail) return { status: 'refused', result: { error: 'the owner email on the record is not the one approved; check the record and queue again' } }
    // Once per owner per hour, so a requeue or a double tap never sends two invites.
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { data: prior } = await db.from('agent_ops').select('id').eq('op', 'owner_invite').eq('dry', false).neq('id', row.id).eq('args->>code', a.code).eq('args->>owner', a.owner).in('status', ['running', 'done', 'unknown']).gte('ran_at', since).limit(1)
    if ((prior || []).length) return { status: 'refused', result: { error: 'an invite to this owner went in the last hour (row ' + (prior as any[])[0].id + ')' } }
    const first = String(who.name || '').split(' ')[0] || ''
    if (row.dry) return { status: 'done', result: { dry: true, owner: a.owner, first, to, hasPassword: !!who.auth?.pass } }
    const { siteOrigin } = await import('@/lib/site-origin')
    const origin = siteOrigin(null).replace(/\/$/, '') || 'https://lighthouse-stay.vercel.app'
    const s2 = await emailMagicLink(r, origin, 'invite', a.owner).catch((e: any) => ({ ok: false, error: String(e?.message || e) }))
    await saveRecord(r, by)
    await logAdmin({ email: String(row.approved_by || ''), area: 'owner-onboarding', action: 'agent-op-owner-invite', target: a.code, detail: { owner: a.owner, ok: s2.ok, via: by } }).catch(() => {})
    return s2.ok ? { status: 'done', result: { owner: a.owner, first, to, sent: true } } : { status: 'failed', result: { owner: a.owner, error: String(s2.error || 'send failed').slice(0, 200) } }
  }
  if (a.op === 'onboard_link_listing') {
    const { readRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const r: any = await readRecord(a.code)
    if (!r) return { status: 'failed', result: { error: 'no such onboarding code' } }
    const { guestyGet, mapListing } = await import('@/lib/guesty')
    const l: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
    if (!l?._id) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    const m = linkUnit(r, a.unit, a.listingId, a.replace)
    if (!m.ok) return { status: 'refused', result: { error: m.error } }
    if (row.dry) return { status: 'done', result: { dry: true, unit: a.unit, nickname: l.nickname, was: m.was || null } }
    // Pull the listing into the mirror now so the record's links resolve without waiting for the catalog sync.
    await db.from('guesty_listings').upsert([mapListing(l)], { onConflict: 'id' })
    // A listing Lighthouse created itself is a skeleton: mark it on the record (Jon 12-17).
    const { data: made } = await db.from('agent_ops').select('id,ran_at,args').eq('op', 'guesty_listing_create').eq('dry', false).eq('status', 'done').eq('result->>listingId', a.listingId).limit(1)
    const mk = (made || [])[0] as any
    const marked = mk ? markGuestySkeleton(r, { listingId: a.listingId, nickname: String(l.nickname || mk.args?.nickname || ''), at: String(mk.ran_at || new Date().toISOString()), via: 'agent-op', unit: a.unit }) : false
    const w = await saveRecord(r, by)
    if (!w.ok) return { status: 'failed', result: { error: 'could not save the record: ' + (w.error || '') } }
    await logAdmin({ email: String(row.approved_by || ''), area: 'owner-onboarding', action: 'link-listing', target: a.code, detail: { unit: a.unit, listingId: a.listingId, was: m.was || null, via: by } }).catch(() => {})
    return { status: 'done', result: { unit: a.unit, nickname: l.nickname, was: m.was || null, ...(marked ? { skeletonMarked: true } : {}) } }
  }
  if (a.op === 'guesty_listing_update') {
    const { guestyGet, guestyWrite } = await import('@/lib/guesty')
    type Live = LuLive & { nickname: string; pub: Record<string, any>; amenitiesRead: boolean }
    const read = async (): Promise<Live | null> => {
      const l: any = await guestyGet('/listings/' + a.listingId + '?fields=' + encodeURIComponent('nickname title publicDescription accommodates amenities tags address terms')).catch(() => null)
      if (!l?._id) return null
      let am: string[] | null = null
      if (a.amenitiesAdd.length || a.amenitiesRemove.length) {
        const j: any = await guestyGet('/properties-api/amenities/' + a.listingId).catch(() => null)
        const arr = Array.isArray(j) ? j : Array.isArray(j?.amenities) ? j.amenities : Array.isArray(j?.data?.amenities) ? j.data.amenities : null
        am = arr ? arr.map((x: any) => (typeof x === 'string' ? x : String(x?.name || x?.amenity || ''))).filter(Boolean) : null
      }
      const pub = l.publicDescription || {}
      // Amenity writes replace the whole list, so their base is only ever the amenities API itself, never a fallback (Vic).
      return { title: String(l.title || ''), sections: Object.fromEntries(LU_SECTIONS.map(k => [k, String(pub[k] || '')])), amenities: am ?? [], amenitiesRead: am !== null, accommodates: typeof l.accommodates === 'number' ? l.accommodates : null, nickname: String(l.nickname || ''), pub: pub && typeof pub === 'object' ? pub : {}, address: l.address && typeof l.address === 'object' ? l.address : null, terms: l.terms && typeof l.terms === 'object' && !Array.isArray(l.terms) ? l.terms : null }
    }
    const live = await read()
    if (!live) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    if ((a.amenitiesAdd.length || a.amenitiesRemove.length) && !live.amenitiesRead) return { status: 'refused', result: { error: 'amenities could not be read from Guesty, so they are not changed; queue again later', nickname: live.nickname } }
    // Adds go in Guesty's spelling: a name Guesty does not know would be dropped silently (2026-11-01).
    const { resolveAmenity } = await import('@/lib/guesty-amenities')
    const unknown = a.amenitiesAdd.filter(x => !resolveAmenity(x))
    if (unknown.length) return { status: 'refused', result: { error: 'Guesty has no amenity named: ' + unknown.join(', ') } }
    const plan = luPlan({ ...a, amenitiesAdd: a.amenitiesAdd.map(x => resolveAmenity(x) as string) }, live)
    if (!plan.ok) return { status: 'refused', result: { error: plan.error, nickname: live.nickname } }
    if (!plan.changes.length) return { status: 'done', result: { unchanged: true, nickname: live.nickname } }
    // No codes in public copy (Security), and nothing a channel would refuse (the same lint the optimizer push uses).
    for (const [f, v] of Object.entries(plan.text)) if (noCodes(String(v)) !== String(v)) return { status: 'refused', result: { error: `${f} contains something the code mask hides; fix the text and queue again` } }
    const { lintCopy, blocks, warns } = await import('@/lib/channel-lint')
    const lint = lintCopy(plan.text as any)
    if (blocks(lint).length) return { status: 'refused', result: { error: 'channel lint: ' + blocks(lint).map(h => h.message).join(' '), nickname: live.nickname } }
    const diff = plan.changes.map(c => (c.field === 'amenities' || c.field === 'accommodates' || c.field === 'unit' || c.field === 'minNights') ? c : { field: c.field, ...luSnippet(c.before, c.after) })
    const warnings = warns(lint).map(h => h.message)
    if (row.dry) return { status: 'done', result: { dry: true, nickname: live.nickname, diff, ...(warnings.length ? { warnings } : {}) } }
    const body: Record<string, any> = {}
    if (plan.text.title !== undefined) body.title = plan.text.title
    const secs = Object.fromEntries(Object.entries(plan.text).filter(([k]) => k !== 'title'))
    if (Object.keys(secs).length) body.publicDescription = luFullPub(live.pub, secs as Record<string, string>)
    if (plan.accommodates !== null) body.accommodates = plan.accommodates
    // The whole address object as Guesty has it, with only apt and the number in `full` changed (luUnitAddress).
    if (plan.address) body.address = plan.address
    // The whole terms object as Guesty returned it, with only minNights changed (luPlan).
    if (plan.terms) body.terms = plan.terms
    const wrote: string[] = []
    try {
      if (Object.keys(body).length) { await guestyWrite('/listings/' + a.listingId, body, 'PUT'); wrote.push('listing') }
      if (plan.amenities) { await guestyWrite('/properties-api/amenities/' + a.listingId, { amenities: plan.amenities }, 'PUT'); wrote.push('amenities') }
    } catch (e: any) {
      await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-listing-update', target: a.listingId, detail: { fields: plan.changes.map(c => c.field), wrote, error: String(e?.message || e).slice(0, 200), via: by } }).catch(() => {})
      return { status: wrote.length ? 'unknown' : 'failed', result: { nickname: live.nickname, wrote, error: String(e?.message || e).slice(0, 240) } }
    }
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-listing-update', target: a.listingId, detail: { fields: plan.changes.map(c => c.field), via: by } }).catch(() => {})
    // Read back: what Guesty shows now, and the local mirror so Lighthouse reflects it before the next sync.
    const now = await read()
    const still = now ? [...luMismatch(plan, now), ...luUntouchedChanged(live.pub, now.pub, Object.keys(secs))] : plan.changes.map(c => c.field)
    try {
      const { data: m } = await db.from('guesty_listings').select('raw').eq('id', a.listingId).maybeSingle()
      const raw: any = m?.raw && typeof m.raw === 'object' ? m.raw : {}
      const at = new Date().toISOString()
      const upd: Record<string, any> = { last_optimized: at, raw: { ...raw, ...(now ? { title: now.title, publicDescription: { ...(raw.publicDescription || {}), ...now.sections }, accommodates: now.accommodates } : {}), _lastOptimized: at } }
      if (now) { upd.title = now.title; if (now.accommodates !== null) upd.max_occupancy = now.accommodates }
      if (now && plan.address && now.address) { upd.address_full = String(now.address.full || ''); upd.raw.address = now.address }
      if (now && plan.terms && now.terms) upd.raw.terms = now.terms
      if (now && plan.amenities) { upd.amenities = now.amenities; upd.raw.amenities = now.amenities; upd.amenities_pushed_at = at }
      await db.from('guesty_listings').update(upd).eq('id', a.listingId)
    } catch { /* the mirror is best-effort; the next sync fixes it */ }
    return { status: still.length ? 'unknown' : 'done', result: { nickname: live.nickname, diff, ...(still.length ? { notTaken: still } : { readBack: 'matches' }), ...(warnings.length ? { warnings } : {}) } }
  }
  if (a.op === 'guesty_listing_photos_reorder') {
    const { guestyGet, guestyWrite } = await import('@/lib/guesty')
    const read = async (): Promise<{ nickname: string; raw: any[]; pics: PrPic[] } | null> => {
      // The whole listing, no field filter: the picture objects go back to Guesty as read, so none of their keys may be trimmed (Vic).
      const l: any = await guestyGet('/listings/' + a.listingId).catch(() => null)
      if (!l?._id) return null
      const all: any[] = Array.isArray(l.pictures) ? l.pictures : []
      const raw = all.filter((p: any) => p && typeof p === 'object')
      // A photo that is not an object would be dropped by the write below, so its ids are blanked and prPlan refuses.
      if (raw.length !== all.length) return { nickname: String(l.nickname || ''), raw, pics: all.map(() => ({ id: '', caption: '' })) }
      return { nickname: String(l.nickname || ''), raw, pics: raw.map((p: any) => ({ id: String(p._id || p.id || ''), caption: String(p.caption || '') })) }
    }
    const live = await read()
    if (!live) return { status: 'failed', result: { error: 'no such Guesty listing' } }
    // Removals first (by id, pinned to the dry run's count); moves and captions then apply to the photos left.
    const rm = prRemovePlan(a.remove, live.pics, a.expectCount, !!row.dry)
    if (!rm.ok) return { status: 'refused', result: { error: rm.error, nickname: live.nickname } }
    const plan = prPlan(a.moves, rm.left)
    if (!plan.ok) return { status: 'refused', result: { error: plan.error, nickname: live.nickname } }
    const caps = prCaptionPlan(a.captions, rm.left)
    if (!caps.ok) return { status: 'refused', result: { error: caps.error, nickname: live.nickname } }
    if (!plan.changed && !caps.changes.length && !rm.removed.length) return { status: 'done', result: { unchanged: true, nickname: live.nickname, first: plan.before } }
    const newCap = new Map(caps.changes.map(c => [c.id, c.after]))
    // The same write Lighthouse's photo-order route has used since August: PUT the listing's own picture objects,
    // exactly as Guesty just returned them, in the new order. prPlan made `order` a permutation of the ids left after
    // the removals, so the body holds every kept photo once and nothing else. (Guesty's photo-order endpoint uses other ids: 12-13 dry runs.)
    const byId = new Map(live.raw.map((p: any) => [String(p._id || p.id || ''), p]))
    // Captions: the same picture object, only its caption replaced (every other key as Guesty returned it).
    const pictures = plan.order.map(id => { const p = byId.get(id); return p && newCap.has(id) ? { ...p, caption: newCap.get(id) } : p })
    if (pictures.length !== live.raw.length - rm.removed.length || pictures.some(p => !p)) return { status: 'refused', result: { error: 'could not rebuild the photo list from Guesty; not reordered', nickname: live.nickname } }
    // Each removed photo keeps its original URL and full caption in the result, so a wrong removal can be put back by hand (Vic).
    const rawById = new Map(live.raw.map((p: any) => [String(p._id || p.id || ''), p]))
    const removedOut = rm.removed.length ? { removed: rm.removed.map(r => { const p: any = rawById.get(r.id) || {}; return { n: r.n, id: r.id, caption: String(p.caption || ''), original: String(p.original || p.large || p.thumbnail || '') } }), countAfter: rm.left.length } : {}
    if (row.dry) return { status: 'done', result: { dry: true, nickname: live.nickname, count: live.pics.length, before: plan.before, after: plan.after, ...(caps.changes.length ? { captions: caps.changes } : {}), ...removedOut } }
    // A photo added or removed in Guesty since the read would be lost by the PUT: read the ids again right before it (Vic).
    const again = await read()
    if (!again || again.pics.map(p => p.id).join() !== live.pics.map(p => p.id).join()) return { status: 'refused', result: { error: 'the photos changed in Guesty while this row ran; queue it again', nickname: live.nickname } }
    try { await guestyWrite('/listings/' + a.listingId, { pictures }, 'PUT') }
    catch (e: any) {
      await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-photo-order', target: a.listingId, detail: { error: String(e?.message || e).slice(0, 200), via: by } }).catch(() => {})
      return { status: 'unknown', result: { nickname: live.nickname, error: String(e?.message || e).slice(0, 240) } }
    }
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-photo-order', target: a.listingId, detail: { moves: a.moves.length, captions: caps.changes.length, removed: rm.removed.map(r => r.id), via: by } }).catch(() => {})
    const now = await read()
    const capOff = now ? caps.changes.filter(c => now.pics.find(p => p.id === c.id)?.caption !== c.after).map(c => '#' + c.n) : []
    const off = now ? (prMismatch(plan.order, now.pics.map(p => p.id)) || (capOff.length ? 'caption not taken on ' + capOff.join(', ') : null)) : 'could not read the listing back'
    if (now && !off) {
      try {
        const { data: m } = await db.from('guesty_listings').select('raw,pictures').eq('id', a.listingId).maybeSingle()
        const raw: any = m?.raw && typeof m.raw === 'object' ? m.raw : {}
        const { picUrls } = await import('@/lib/pic-url')
        const upd: Record<string, any> = { raw: { ...raw, pictures: now.raw } }
        if (Array.isArray((m as any)?.pictures)) upd.pictures = picUrls(now.raw)
        await db.from('guesty_listings').update(upd).eq('id', a.listingId)
      } catch { /* the mirror is best-effort; the next sync fixes it */ }
    }
    return { status: off ? 'unknown' : 'done', result: { nickname: live.nickname, before: plan.before, after: plan.after, ...(caps.changes.length ? { captions: caps.changes } : {}), ...removedOut, ...(off ? { notTaken: off } : { readBack: 'matches' }) } }
  }
  if (a.op === 'guesty_listing_create') {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const no = glBlockRefusal(a.blockUntil, today)
    if (no) return { status: 'refused', result: { error: no } }
    // Never a second listing with the same nickname: the synced mirror, then earlier live rows (the mirror lags a sync).
    const key = glNickKey(a.nickname)
    const { data: mirror } = await db.from('guesty_listings').select('id,nickname').ilike('nickname', a.nickname.split(/\s+/)[0] + '%').limit(200)
    const hit = (mirror || []).find((x: any) => glNickKey(x.nickname) === key)
    if (hit) return { status: 'refused', result: { error: 'a Guesty listing with this nickname already exists', listingId: (hit as any).id } }
    const { data: prior } = await db.from('agent_ops').select('id,args,status,result').eq('op', 'guesty_listing_create').eq('dry', false).in('status', ['running', 'done', 'unknown']).neq('id', row.id).limit(200)
    const twin = (prior || []).find((x: any) => glNickKey(x.args?.nickname) === key)
    if (twin) return { status: 'refused', result: { error: 'an earlier row already created (or may have created) this listing', row: (twin as any).id, listingId: (twin as any).result?.listingId || null } }
    const body = glBody(a)
    if (row.dry) return { status: 'done', result: { dry: true, wouldCreate: body, closeNights: [today, a.blockUntil] } }
    const { guestyGet, guestyWrite, blockListingNights } = await import('@/lib/guesty')
    const made: any = await guestyWrite('/listings', body)
    const listingId = String(made?._id || made?.id || '')
    if (!listingId) return { status: 'unknown', result: { error: 'Guesty answered without a listing id; check Guesty before queuing again' } }
    // Guesty ignores bedrooms/bathrooms on create (12-12: every new listing came back 1 bed / 0 bath); set them again.
    if (made?.bedrooms !== a.bedrooms || made?.bathrooms !== a.bathrooms) await guestyWrite('/listings/' + listingId, { bedrooms: a.bedrooms, bathrooms: a.bathrooms }, 'PUT').catch(() => null)
    await logAdmin({ email: String(row.approved_by || ''), area: 'guesty', action: 'agent-op-listing', target: listingId, detail: { nickname: a.nickname, via: by } }).catch(() => {})
    try { await blockListingNights(listingId, today, a.blockUntil, 'Onboarding: closed until launch (Lighthouse)', 'Other') }
    catch (e: any) { return { status: 'unknown', result: { listingId, error: 'listing created but the calendar was NOT closed: ' + String(e?.message || e).slice(0, 200) } } }
    // Jon 12-14: new listings stay closed until the team opens them by hand, including nights past blockUntil.
    let calendarDefault: string | null = null
    try { await guestyWrite('/listings/' + listingId + '/availability-settings', GL_BLOCKED_BODY, 'PUT'); const back: any = await guestyGet('/listings/' + listingId).catch(() => null); calendarDefault = back?.calendarRules?.defaultAvailability ?? null }
    catch (e: any) { return { status: 'unknown', result: { listingId, closed: [today, a.blockUntil], error: 'listing created and nights closed, but the calendar default was NOT set to blocked: ' + String(e?.message || e).slice(0, 200) } } }
    if (calendarDefault !== 'BLOCKED') return { status: 'unknown', result: { listingId, closed: [today, a.blockUntil], calendarDefault, error: 'calendar default did not read back as BLOCKED; queue guesty_listing_set calendarBlocked:true' } }
    const onboarding = a.onboardCode ? await linkSkeleton(a.onboardCode, a.onboardUnit || 'main', listingId, a.nickname, by) : null
    return { status: 'done', result: { listingId, nickname: a.nickname, active: made?.active ?? null, closed: [today, a.blockUntil], calendarDefault, ...(onboarding ? { onboarding } : {}) } }
  }
  return { status: 'refused', result: { error: 'unknown op' } }
}

/** After a live create: link the new listing to its onboarding unit and mark it as a Guesty skeleton. Never fails the
 *  create (the listing exists either way); what happened goes in the row's result. */
async function linkSkeleton(code: string, unit: string, listingId: string, nickname: string, by: string): Promise<string> {
  try {
    const { readRecord, saveRecord } = await import('@/lib/owner-onboard-server')
    const r: any = await readRecord(code)
    if (!r) return 'not linked: no such onboarding code'
    const m = linkUnit(r, unit, listingId, false)
    markGuestySkeleton(r, { listingId, nickname, at: new Date().toISOString(), via: 'agent-op', unit })
    const w = await saveRecord(r, by)
    if (!w.ok) return 'not marked: ' + (w.error || 'save failed')
    return m.ok ? 'linked and marked' : 'marked; not linked (' + m.error + ')'
  } catch (e: any) { return 'not marked: ' + String(e?.message || e).slice(0, 120) }
}

async function postReviewReplyLazy(id: string, text: string) {
  const { postReviewReply } = await import('@/lib/review-reply')
  return postReviewReply(id, text)
}
const pick = (o: any, keys: string[]) => { const x: Record<string, any> = {}; for (const k of keys) if (o && o[k] !== undefined) x[k] = o[k]; return x }
/** Results are kept small: a JSON round trip, cut to 8 KB. */
function trim(v: any): any {
  try { const t = JSON.stringify(v ?? null); return t.length <= 8000 ? JSON.parse(t) : { cut: true, head: t.slice(0, 8000) } } catch { return { error: 'unserialisable result' } }
}

export async function runAgentOps(): Promise<{ ok: boolean; taken: number; ran: number; refused: number; errors: string[] }> {
  const db = supabaseAdmin()
  const errors: string[] = []
  // Rows cut off mid-run (the function timed out) are marked unknown, never re-run.
  const { data: stuck } = await db.from('agent_ops').select('id,ran_at').eq('status', 'running').limit(50)
  for (const r of (stuck || []) as any[]) if (isStuck(r.ran_at, Date.now())) await db.from('agent_ops').update({ status: 'unknown', result: { error: 'still running after 15 minutes; not retried, check before queuing again' } }).eq('id', r.id).eq('status', 'running')
  const { data, error } = await db.from('agent_ops').select('id,op,args,dry,approved_by,approval_ref,status').eq('status', 'queued').order('id', { ascending: true }).limit(MAX_PER_RUN)
  if (error) return { ok: false, taken: 0, ran: 0, refused: 0, errors: [error.message] }
  let live = 0, ran = 0, refused = 0
  // Standing yeses (Jon, once, on a card): only STANDING_OPS can use them (lib/agent-ops-rules).
  const standing = await getSetting<Standing>('agent_ops_standing', {}).catch(() => ({} as Standing))
  // Team approvers per op (Jon 12-14: the team checks before a block; Jon can override). Emails in the DB only.
  const team = await getSetting<Team>('agent_ops_team', {}).catch(() => ({} as Team))
  for (const row of (data || []) as OpRow[]) {
    const may = mayRun(row, live, isSuperadmin, standing || {}, team || {})
    if (!may.run) {
      if (may.status) {
        await db.from('agent_ops').update({ status: may.status, result: { error: may.reason }, ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued')
        refused++
      }
      continue
    }
    const c = cleanArgs(row.op, row.args)
    if (!c.ok) {
      await db.from('agent_ops').update({ status: 'refused', result: { error: c.error }, ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued')
      refused++; continue
    }
    // Claim it. If another run took it first, leave it.
    const { data: claimed } = await db.from('agent_ops').update({ status: 'running', ran_at: new Date().toISOString() }).eq('id', row.id).eq('status', 'queued').select('id')
    if (!claimed || !(claimed as any[]).length) continue
    if (!row.dry) live++
    // A standing yes is written onto the row, so the audit trail names who approved it and where.
    const viaStanding = !!may.standing
    const r1 = may.standing ? { ...row, approved_by: may.standing.by, approval_ref: may.standing.ref } : row
    if (may.standing) await db.from('agent_ops').update({ approved_by: may.standing.by, approval_ref: may.standing.ref }).eq('id', row.id)
    let out: Outcome
    try { out = await runOne(r1, c.args, viaStanding, team || {}) }
    catch (e: any) { out = { status: 'unknown', result: { error: String(e?.message || e).slice(0, 500), note: 'not retried; check before queuing again' } } }
    const w = await db.from('agent_ops').update({ status: out.status, result: out.result }).eq('id', row.id)
    if (w.error) errors.push(`#${row.id}: ${w.error.message}`)
    ran++
  }
  return { ok: !errors.length, taken: (data || []).length, ran, refused, errors }
}

/** The live state of each ref a Slack post names (lib/slack-done-check): Breezeway asked directly, the rest from their rows. */
async function refStates(refs: SlackRef[]): Promise<Record<string, RefState>> {
  const out: Record<string, RefState> = {}
  if (!refs.length) return out
  const db = supabaseAdmin()
  await Promise.all(refs.map(async r => {
    const key = r.kind + ':' + r.id
    try {
      if (r.kind === 'bz_task') {
        const { retrieveBreezewayTask, mapBreezewayTask } = await import('@/lib/breezeway')
        const live = await retrieveBreezewayTask(r.id)
        if (live.status === 404) {
          // Gone from Breezeway counts as done only when our mirror agrees: no row, or a deleted one. A mistyped id
          // that matches a live mirror task is unknown and holds the post (Vic 12-15).
          const { data: m } = await db.from('breezeway_tasks_sync').select('status').eq('id', r.id).maybeSingle()
          out[key] = !m || /^(deleted|cancel)/i.test(String((m as any).status || '')) ? 'done' : 'unknown'
          return
        }
        const t: any = live.ok && live.data && live.data.id ? mapBreezewayTask(live.data) : null
        const named = !!t && (Array.isArray(t.assignees) ? t.assignees : []).some((a: any) => String(a?.name || '').trim())
        // "Who can take it?" about a task that has a name on it is answered already (Jon 12-27).
        out[key] = t ? (isDoneStatus('bz_task', t.status, { finishedAt: t.finished_at }) || (named && r.lines.every(asksForAName)) ? 'done' : 'open') : 'unknown'
        return
      }
      if (r.kind === 'reservation') {
        // Agents name a booking by its CONFIRMATION CODE (HM…), not the Guesty object id, so match either (12-22: every
        // post with a code was held as "could not check"). Several rows for one code: done only when all are done.
        const id = String(r.id || '')
        let { data, error } = await db.from('guesty_reservations').select('status').eq('id', id).limit(5)
        if (!error && !(data || []).length && /^[A-Za-z0-9-]{4,40}$/.test(id)) ({ data, error } = await db.from('guesty_reservations').select('status').eq('confirmation_code', id).limit(5))
        if (error || !(data || []).length) { out[key] = 'unknown'; return }
        out[key] = (data as any[]).every(x => isDoneStatus('reservation', x.status)) ? 'done' : 'open'
        return
      }
      const table = r.kind === 'glitch' ? 'glitches' : r.kind === 'claim' ? 'claims' : 'guesty_reservations'
      const col = r.kind === 'claim' ? 'stage' : 'status'
      const { data, error } = await db.from(table).select(col).eq('id', r.id).maybeSingle()
      if (error || !data) { out[key] = 'unknown'; return }
      out[key] = isDoneStatus(r.kind, (data as any)[col]) ? 'done' : 'open'
    } catch { out[key] = 'unknown' }
  }))
  return out
}
