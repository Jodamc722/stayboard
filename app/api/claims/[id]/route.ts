// ONE CLAIM — read it, move it, close it.
//   GET    -> the claim + its items
//   PATCH  -> edit fields and/or move stage. Stage moves that matter to the outside world
//             (submitted / decided / paid / closed) write a stamped note onto the reservation.
//   DELETE -> soft delete
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { notify } from '@/lib/notify'
import { appendReservationNote } from '@/lib/claim-note'
import { canDelete, trashRecord } from '@/lib/trash'
import { claimNoteLine, claimTitle, deadlineFor, dueDateFor, policyFor, gatesFor, itemsTotal, num, todayET, type ChannelPolicy, type Claim, type ClaimItem } from '@/lib/claims'
import { getSetting } from '@/lib/app-settings'
import { nextCheckInFor } from '@/lib/claim-turnover'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { requireVrUser } from '@/lib/vr-gate'
import { bustDay } from '@/lib/bust'
import { bustAudit } from '@/lib/owner-audit-cache'
import { claimReviewers } from '@/lib/claim-reviewers'
import { canCloseClaims, CLOSE_DENIED } from '@/lib/claim-closers'
import { csClaimGates, staySignoff, isStayLogin } from '@/lib/cs-review'
import { csHoldFor } from '@/lib/cs-review-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function ymd(v: any): string | null { const s = str(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null }

const STAGES = ['draft', 'review', 'ready', 'submitted', 'decided', 'settle', 'closed']
const OUTCOMES = ['won', 'partial', 'denied', 'withdrawn', 'duplicate']
const WAITING = ['channel', 'guest', 'escalated']

// Plain text fields the client may set directly.
const TEXT_FIELDS = ['property', 'unit_no', 'guest_name', 'channel', 'confirmation_code', 'summary', 'notes', 'channel_case_id', 'breezeway_url', 'assignee_email']
const DATE_FIELDS = ['check_in', 'check_out', 'discovered_on', 'submitted_on', 'decided_on', 'paid_on', 'deadline_on', 'due_on']
const BOOL_FIELDS = ['guest_called', 'police_report', 'payment_verified', 'owner_adjusted']
const MONEY_FIELDS = ['amount_sought', 'amount_paid', 'deposit_held']

async function load(db: any, id: string): Promise<{ claim: any; items: ClaimItem[] } | null> {
  const { data: claim } = await db.from('claims').select('*').eq('id', id).is('deleted_at', null).maybeSingle()
  if (!claim) return null
  const { data: items } = await db.from('claim_items').select('*').eq('claim_id', id).order('position', { ascending: true })
  return { claim, items: (items || []) as ClaimItem[] }
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  // Signed in AND an active Lighthouse member (a session alone let any login in, 2026-09-29).
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const db = supabaseAdmin()
  const found = await load(db, params.id)
  if (!found) return NextResponse.json({ ok: false, error: 'Claim not found.' }, { status: 404 })
  // Ship the channel's rule with the claim so the desk can explain WHY the dates are what they
  // are, rather than showing two dates and leaving the reader to guess. The turnover clock is
  // read fresh here too — never stored, because bookings move.
  const pol = await getSetting<Record<string, ChannelPolicy>>('claims_channel_policy', {})
  const arrival = await nextCheckInFor(db, String(found.claim.listing_id || ''), String(found.claim.check_out || ''))
  return NextResponse.json({
    ok: true, today: todayET(),
    claim: { ...found.claim, items: found.items, next_check_in: arrival },
    policy: policyFor(found.claim.channel, pol),
    canClose: await canCloseClaims(gate.access),
  })
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'claims' is rejected here.
  const __gate = await requireLevel('claims', 'edit')
  if (!__gate.ok) return __gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const me = str(user.email).toLowerCase()
  const db = supabaseAdmin()
  try {
    const found = await load(db, params.id)
    if (!found) return NextResponse.json({ ok: false, error: 'Claim not found.' }, { status: 404 })
    const before = found.claim as Claim
    const items = found.items
    const b = await req.json().catch(() => ({} as any))

    const patch: Record<string, any> = { updated_at: new Date().toISOString() }
    for (const f of TEXT_FIELDS) if (f in b) patch[f] = str((b as any)[f]).trim() || null
    for (const f of DATE_FIELDS) if (f in b) patch[f] = ymd((b as any)[f])
    for (const f of BOOL_FIELDS) if (f in b) patch[f] = (b as any)[f] === true
    for (const f of MONEY_FIELDS) if (f in b) patch[f] = num((b as any)[f])
    if ('outcome' in b) patch.outcome = OUTCOMES.includes(str(b.outcome)) ? str(b.outcome) : null
    if ('waiting_on' in b) patch.waiting_on = WAITING.includes(str(b.waiting_on)) ? str(b.waiting_on) : null

    // ── keeping the two dates honest ─────────────────────────────────────
    // Checkout moving (an extension, a corrected date) or the channel changing both change what
    // the platform will accept. Re-derive rather than leave a stale countdown, because the whole
    // point of the countdown is that it is true.
    //
    // A due date somebody TYPED is never overwritten. Once a human has said "we are filing this on
    // Thursday", the app does not quietly move it on them; `due_source` remembers that forever
    // until they clear it.
    const pol = await getSetting<Record<string, ChannelPolicy>>('claims_channel_policy', {})
    const chNext = 'channel' in b ? String(patch.channel || '') : String(before.channel || '')
    const coNext = 'check_out' in b ? String(patch.check_out || '') : String(before.check_out || '')
    const basisMoved = ('check_out' in b && patch.check_out !== before.check_out)
      || ('channel' in b && patch.channel !== before.channel)

    if (basisMoved && !('deadline_on' in b)) patch.deadline_on = deadlineFor(coNext, chNext, pol)
    if ('due_on' in b) {
      // Clearing the field hands the date back to the policy; setting one pins it.
      patch.due_source = patch.due_on ? 'manual' : 'policy'
      if (!patch.due_on) patch.due_on = dueDateFor(coNext, chNext, pol)
    } else if (basisMoved && String(before.due_source || 'policy') !== 'manual') {
      patch.due_on = dueDateFor(coNext, chNext, pol)
    }
    if ('channel' in b && patch.channel !== before.channel && !('deposit_held' in b)) {
      patch.deposit_held = policyFor(chNext, pol).deposit
    }

    // ── THE CHANNEL'S DECISION MOVES THE CLAIM (Jon, 2026-11-06) ─────────
    // "Submitted means waiting on the channel. Once the channel has determined, we mark it as paid
    // and the amount received should show — tag partial, full, and denied meaning not paid." So the
    // outcome IS the move: Paid in full / Partially paid → Paid (settle), with the amount received
    // and the paid date stamped; Denied / withdrawn / duplicate → Decided, nothing received. Both sit
    // in the close-out section until Accounting, the GM or Admin closes them. An explicit stage
    // in the same request still wins.
    if ('outcome' in b && !b.stage && ['submitted', 'decided', 'settle'].includes(str(before.stage))) {
      const o = patch.outcome
      if (o === 'won' || o === 'partial') {
        b.stage = 'settle'
        if (o === 'won' && !('amount_paid' in b) && before.amount_paid == null) patch.amount_paid = num(before.amount_sought) ?? itemsTotal(items)
        if (!('paid_on' in b) && !before.paid_on) patch.paid_on = todayET()
      } else if (o) {
        b.stage = 'decided'
        if (o === 'denied' && !('amount_paid' in b)) patch.amount_paid = 0
      } else if (!o && str(before.stage) !== 'submitted') {
        b.stage = 'submitted'
      }
      if (o && !before.decided_on && !patch.decided_on) patch.decided_on = todayET()
      if (o) patch.waiting_on = null
    }

    // ── stage move ───────────────────────────────────────────────────────
    const nextStage = STAGES.includes(str(b.stage)) ? str(b.stage) : null
    const moved = nextStage && nextStage !== before.stage ? nextStage : null
    // CLOSING IS THE BOOKS STEP — Accounting, the GM or Admin only. Reopening a closed claim is
    // the same authority (it un-does a close-out).
    if (moved && (moved === 'closed' || str(before.stage) === 'closed') && !(await canCloseClaims(__gate.access))) {
      return NextResponse.json({ ok: false, error: CLOSE_DENIED }, { status: 403 })
    }
    let csOverride: { by: string; note: string } | null = null
    const amountChanged = 'amount_sought' in patch && num(patch.amount_sought) !== num(before.amount_sought)
    if (moved) {
      // The gates are a real gate, not a nag. A claim cannot be filed with a missing photo or a
      // placeholder cost — that is exactly the claim the channel denies. `force` exists because Jon
      // sometimes knows something the checklist does not, and it is recorded when he uses it.
      if ((moved === 'ready' || moved === 'submitted') && b.force !== true) {
        const merged: Claim = { ...before, ...patch } as Claim
        const failing = gatesFor(merged, items).filter(g => !g.ok)
        if (failing.length) {
          return NextResponse.json({ ok: false, error: 'Not ready to file.', gates: failing }, { status: 409 })
        }
      }
      // CUSTOMER SERVICE'S SUGGESTION (lib/cs-review, 2026-12-09). A Flag or Deny, or (with the setting
      // cs_claims_require_receipts on) an item with no receipt, asks for an override before Submitted. A soft gate:
      // any teammate who can edit claims overrides it in the CS review panel with a one-line reason. `force` does
      // not skip it, because the override is the record of who decided against the suggestion and why.
      if (moved === 'submitted' && ['draft', 'review', 'ready'].includes(str(before.stage))) {
        const signed = staySignoff(me, (before as any).history, e => isStayLogin(e) || isSuperadmin(e), amountChanged)
        if (!signed.ok) return NextResponse.json({ ok: false, error: 'A Stay manager must approve this claim before it is filed. Move it to Recommended to file and pick a Stay approver.', gates: [{ key: 'stay-signoff', label: 'Stay manager sign-off', ok: false }] }, { status: 409 })
        const { review } = await csHoldFor('claim', params.id)
        const requireReceipts = (await getSetting<any>('cs_claims_require_receipts', { on: false }))?.on === true
        const cs = csClaimGates(review, items, requireReceipts)
        if (cs.length) return NextResponse.json({ ok: false, error: 'Customer Service suggests a second look before filing.', gates: cs, cs: true }, { status: 409 })
        if (review?.decision === 'overridden') csOverride = { by: String(review.decided_by || ''), note: String(review.decision_note || '') }
      }
      patch.stage = moved
      if (moved === 'submitted' && !patch.submitted_on && !before.submitted_on) patch.submitted_on = todayET()
      if (moved === 'submitted' && !('waiting_on' in b)) patch.waiting_on = 'channel'
      if (moved === 'decided' && !patch.decided_on && !before.decided_on) patch.decided_on = todayET()
      if (moved === 'decided') patch.waiting_on = null
      if (moved === 'settle' && !patch.paid_on && !before.paid_on && (num(patch.amount_paid ?? before.amount_paid) || 0) > 0) patch.paid_on = todayET()
    }

    // The total defaults to the sum of the items, so nobody files a number that does not add up.
    if (!('amount_sought' in b) && (patch.stage === 'ready' || patch.stage === 'submitted') && before.amount_sought == null) {
      patch.amount_sought = itemsTotal(items)
    }

    // THE APPROVER (2026-10-21): "Recommend to file" names who should approve, from a dropdown of the
    // people who can (lib/claim-reviewers). Recorded on the history entry; lib/claims reviewerOf reads it.
    let reviewer: { email: string; name: string } | null = null
    const wantRev = str(b.reviewer_email).trim().toLowerCase()
    if (wantRev && (moved === 'review' || (!moved && before.stage === 'review'))) {
      const list = await claimReviewers(db)
      reviewer = list.find(r => r.email === wantRev) || null
      if (!reviewer) return NextResponse.json({ ok: false, error: 'That person cannot approve claims.' }, { status: 400 })
    }
    const hist = Array.isArray((before as any).history) ? (before as any).history.slice(-99) : []
    const revBits = reviewer ? { reviewer: reviewer.email, reviewer_name: reviewer.name } : {}
    if (moved) hist.push({ at: new Date().toISOString(), by: me, action: 'stage', from: before.stage, to: moved, forced: b.force === true, ...revBits, ...(csOverride ? { cs_override: csOverride } : {}) })
    else if (reviewer) hist.push({ at: new Date().toISOString(), by: me, action: 'reviewer', ...revBits })
    else if (!(before.stage === 'ready' && amountChanged)) hist.push({ at: new Date().toISOString(), by: me, action: 'edit' })
    // An amount change on a Ready claim is always stamped, whatever else the request did (Security 12-11).
    if (before.stage === 'ready' && amountChanged) hist.push({ at: new Date().toISOString(), by: me, action: 'items_changed', what: 'amount' })
    patch.history = hist

    let upd = await db.from('claims').update(patch).eq('id', params.id)
    if (upd.error && /column|schema/i.test(upd.error.message)) {
      // Migration 020 not run yet — save everything else rather than blocking the whole edit.
      delete patch.due_on; delete patch.due_source; delete patch.deposit_held
      upd = await db.from('claims').update(patch).eq('id', params.id)
    }
    if (upd.error) return NextResponse.json({ ok: false, error: upd.error.message }, { status: 500 })
    bustDay()   // stage, deadline and amount feed the Command Center's cached day
    bustAudit() // a claim's amounts and its "owner adjusted" tick are read by the Statement review's kept copy

    const after: Claim = { ...before, ...patch } as Claim

    // ── the note on the reservation ──────────────────────────────────────
    // Only real, outward-facing events. Editing a typo does not deserve a line on the booking.
    let noteEvent: 'submitted' | 'decided' | 'paid' | 'closed' | null = null
    if (moved === 'submitted') noteEvent = 'submitted'
    else if (moved === 'decided' || (moved === 'settle' && 'outcome' in b)) noteEvent = 'decided'
    else if (moved === 'closed') noteEvent = 'closed'
    if (!moved && b.payment_verified === true && before.payment_verified !== true) noteEvent = 'paid'
    let note: { ok: boolean; error?: string } | null = null
    if (noteEvent && b.skipNote !== true) {
      note = await appendReservationNote(db, str(after.reservation_id), claimNoteLine(after, noteEvent, items))
      try {
        await db.from('claims').update({
          note_synced_at: note.ok ? new Date().toISOString() : null,
          note_sync_error: note.ok ? null : str(note.error).slice(0, 300),
        }).eq('id', params.id)
      } catch { /* the note result is reported to the caller either way */ }
    }

    // Somebody has to look at it next. Tell them.
    try {
      if (reviewer) {
        await notify([reviewer.email], { kind: 'claim_review', title: '🚩 Recommended to file — your approval: ' + claimTitle(after), body: 'Sent by ' + me + (after.deadline_on ? ' · file by ' + str(after.deadline_on) : ''), link: '/claims/' + params.id, actor: me, entity: { type: 'claim_review', id: params.id } })
      } else if (moved === 'review') {
        const { data: admins } = await db.from('app_users').select('email').eq('role', 'admin').eq('status', 'active')
        const to = ((admins || []) as any[]).map(a => str(a.email).toLowerCase()).filter(Boolean)
        if (to.length) await notify(to, { kind: 'claim', title: 'Claim needs review: ' + claimTitle(after), body: 'Deadline ' + str(after.deadline_on), link: '/claims/' + params.id, actor: me })
      } else if (moved === 'ready' || moved === 'settle') {
        const owner = str(after.assignee_email).toLowerCase()
        if (owner) await notify([owner], { kind: 'claim', title: (moved === 'ready' ? 'Approved to file: ' : 'Paid — to close out: ') + claimTitle(after), link: '/claims/' + params.id, actor: me })
      }
    } catch { /* notifications never block the move */ }

    const fresh = await load(db, params.id)
    const freshArrival = fresh
      ? await nextCheckInFor(db, String(fresh.claim.listing_id || ''), String(fresh.claim.check_out || ''))
      : null
    return NextResponse.json({
      ok: true,
      claim: fresh ? { ...fresh.claim, items: fresh.items, next_check_in: freshArrival } : null,
      policy: policyFor(after.channel, pol),
      note,
      canClose: await canCloseClaims(__gate.access),
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// Delete the claim AND its items — photographed into the graveyard first, so Recently deleted can
// put the whole thing back. Attachments stay in the bucket, so a restored claim still has its
// photos and receipts.
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  // Roles+levels write gate (2026-08-04): below-full access on 'claims' is rejected here.
  const __gate = await requireLevel('claims', 'full')
  if (!__gate.ok) return __gate.res
  const who = await canDelete()
  if (!who.ok) return NextResponse.json({ ok: false, error: who.reason }, { status: 403 })
  const db = supabaseAdmin()
  const r = await trashRecord(db, 'claim', params.id, who.email)
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: 500 })
  bustDay()
  return NextResponse.json({ ok: true, trashId: r.trashId, label: r.label })
}
