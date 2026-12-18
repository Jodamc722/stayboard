// ONBOARDING BY EMAIL (Jon, 2026-12-08). Send, copy or bcc jon+onboarding@stay-hospitality.com on the email that
// brings in a new owner (usually the salesperson's "contract is back" email with the signed agreement attached).
// Every 10 minutes Lighthouse reads it with its attachments and the earlier messages, adds the owner to Owner
// onboarding (or fills in the record already there), attaches the signed agreement, and answers the salesperson
// (Ryan or Nick) in the same conversation with what is still missing. A reply-all with the details is read the same
// way and fills them in. The rules are in lib/onboard-mail-rules.ts.
//
// THE ONLY EMAIL TO THE OWNER is the welcome (intro) email, from Jon, once the owner's name, email and the signed
// agreement are in, copying our staff only: Ryan, Nick, Eric and the area's supervisor (Jon, 2026-12-08). Every other
// answer from here goes to our staff alone, never to the owner, even when the owner is on the email.
import 'server-only'
import { accessTokenFor, forgetToken, sendGmail } from './gmail-send'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { anthropicMessages } from './anthropic-call'
import { textOf } from './anthropic-text'
import { modelPairFor } from './ai-models'
import { readRecord, saveRecord, createRecord, listRecords, cleanOwners } from './owner-onboard-server'
import { sendNewOwnerNote, noteOnce, readOOSettings } from './owner-onboard-mail'
import { draftWelcomeForJon, tellJonHeld } from './owner-onboard-introdraft'
import { reviewIntake, findingLines } from './onboard-intake-review'
import { reviewData } from './onboard-intake-data'
import { uploadAgreementBytes } from './owner-onboard-files'
import { siteOrigin } from './site-origin'
import { introEmail, withPhone } from './owner-onboard'
import { readBooking, INTRO_CALL } from './booking'
import type { MailHeaders, MailPart } from './clean-invoice-mail-rules'
import { mailText, threadText, type ThreadMsg } from './mail-review-rules'
import {
  ONBOARD_ADDRESS, ONBOARD_MAILBOX, MAX_PER_DAY, INTAKE_PROMPT, EMPTY_ONBOARD_STATE, cleanOnboardState, skipReason, parseIntake, missingOf,
  answerRecipients, answerSubject, answerHtml, firstName, addressOf, introCc, readyForIntro, AREA_SUPERVISORS, areaOf, likelyDupes, decideRecord, type DupRow, type Intake, type Handled, type OnboardState,
} from './onboard-mail-rules'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
const STATE = 'onboard_mail'
const LOCK = 'onboard_mail_lock'
const QUERY = `{deliveredto:${ONBOARD_ADDRESS} to:${ONBOARD_ADDRESS} cc:${ONBOARD_ADDRESS} bcc:${ONBOARD_ADDRESS}} newer_than:7d -in:drafts`
const MAX_PDF = 10 * 1024 * 1024
const etDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

// Read fresh, never from the 60-second settings cache: a cached copy let a pass skip the lock or re-read handled mail.
export async function onboardState(): Promise<OnboardState> { return cleanOnboardState(await getSettingFresh<unknown>(STATE, EMPTY_ONBOARD_STATE).catch(() => EMPTY_ONBOARD_STATE)) }
async function save(s: OnboardState, by: string) { await setSetting(STATE, { ...s, handled: s.handled.slice(0, 300) }, by) }
export async function setOnboardOn(on: boolean, by: string) { const s = await onboardState(); s.on = on; await save(s, by); return s }

const hdr = (m: any, name: string): string => String((m?.payload?.headers || []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value || '')
const headersOf = (m: any): MailHeaders => ({ from: hdr(m, 'From'), to: hdr(m, 'To'), cc: hdr(m, 'Cc'), bcc: hdr(m, 'Bcc'), deliveredTo: hdr(m, 'Delivered-To'), subject: hdr(m, 'Subject'), autoSubmitted: hdr(m, 'Auto-Submitted'), precedence: hdr(m, 'Precedence'), messageId: hdr(m, 'Message-ID') || hdr(m, 'Message-Id'), references: hdr(m, 'References'), inReplyTo: hdr(m, 'In-Reply-To') })
const b64 = (s: string) => Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64')
const unhtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
function read(payload: any): { text: string; parts: MailPart[] } {
  let plain = '', html = ''
  const parts: MailPart[] = []
  const walk = (p: any) => {
    if (!p) return
    if (p.filename && p.body?.attachmentId) parts.push({ filename: String(p.filename), mimeType: String(p.mimeType || ''), size: Number(p.body.size) || 0, attachmentId: String(p.body.attachmentId), inline: false })
    else if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = b64(p.body.data).toString('utf8')
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data).toString('utf8')
    for (const c of p.parts || []) walk(c)
  }
  walk(payload)
  return { text: mailText(plain || unhtml(html)), parts }
}
const isPdf = (p: MailPart) => /\.pdf$/i.test(p.filename) || /application\/pdf/i.test(p.mimeType)

async function readIntake(h: MailHeaders, text: string, pdfs: { name: string; bytes: Buffer }[], earlier: string): Promise<Intake> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) throw new Error('AI is not configured')
  const content: any[] = []
  for (const d of pdfs) { content.push({ type: 'text', text: `Attached file "${d.name}":` }); content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.bytes.toString('base64') } }) }
  if (earlier) content.push({ type: 'text', text: `EARLIER IN THIS CONVERSATION (oldest first):\n\n${earlier}` })
  content.push({ type: 'text', text: `THE EMAIL\nFrom: ${h.from}\nTo: ${h.to}${h.cc ? '\nCc: ' + h.cc : ''}\nSubject: ${h.subject}\n\n${text || '(no text in the body)'}\n\nToday is ${etDay()}. Return the JSON.` })
  const { model, fallback } = await modelPairFor('onboard-mail')
  const r = await anthropicMessages(key, { model, max_tokens: 2000, system: INTAKE_PROMPT, messages: [{ role: 'user', content }] }, fallback, 'onboard-mail')
  if (!r.ok) throw new Error(String(r.data?.error?.message || `the reader answered ${r.status}`).slice(0, 200))
  return parseIntake(textOf(r.data))
}

/** The rows to check for the same owner (email, name or street address). */
async function dupRows(): Promise<DupRow[]> {
  return (await listRecords().catch(() => [])).map(r => ({ code: r.code, ownerName: r.ownerName, property: r.property, address: r.address, email: r.email, emails: r.emails, archived: r.archived }))
}

export type OnboardRun = { ok: boolean; ran: boolean; handled: Handled[]; waiting: number; error?: string; note?: string }

export async function scanOnboardMail(opts: { force?: boolean; by?: string; budgetMs?: number; origin?: string } = {}): Promise<OnboardRun> {
  const by = opts.by || 'onboard-mail'
  let state = await onboardState()
  if (!state.on && !opts.force) return { ok: true, ran: false, handled: [], waiting: 0, note: 'off' }
  const started = Date.now(), budget = opts.budgetMs ?? 200_000
  const lock = await getSettingFresh<{ until?: number } | null>(LOCK, null).catch(() => null)
  if (lock?.until && lock.until > Date.now()) return { ok: true, ran: false, handled: [], waiting: 0, note: 'a pass is already running' }
  // CLAIM, THEN CHECK THE CLAIM IS OURS (Vic 12-14: two passes in the same second sent the handoff answer and Jon's
  // hold note twice on 12-11). Both may write; after a pause only the last writer's token reads back, so one runs.
  const token = Math.random().toString(36).slice(2) + Date.now().toString(36)
  await setSetting(LOCK, { until: Date.now() + budget + 90_000, token }, by)
  await new Promise(res => setTimeout(res, 1500))
  const ownsLock = async () => (await getSettingFresh<{ token?: string } | null>(LOCK, null).catch(() => null))?.token === token
  if (!(await ownsLock())) return { ok: true, ran: false, handled: [], waiting: 0, note: 'another pass claimed this run' }
  // Re-read after the claim (Vic 12-14): the copy read before it may miss what another pass saved.
  state = await onboardState()
  const done: Handled[] = []
  let waiting = 0
  const finish = async (error?: string): Promise<OnboardRun> => {
    state.lastRun = new Date().toISOString(); state.lastError = error || done.find(d => d.error)?.error || null
    // Only the owner saves and releases (Vic 12-14): a pass that lost the claim never writes over the winner.
    if (await ownsLock()) { await save(state, by); await setSetting(LOCK, { until: 0 }, by) }
    return { ok: !error, ran: true, handled: done, waiting: Math.max(0, waiting), ...(error ? { error } : {}) }
  }
  try {
    const origin = siteOrigin(opts.origin || '').replace(/\/$/, '')
    let { token, error } = await accessTokenFor(ONBOARD_MAILBOX)
    if (!token) return await finish(`${ONBOARD_MAILBOX} is not connected to Google${error ? ' (' + error + ')' : ''}.`)
    const g = (path: string) => fetch(GMAIL + path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    let list = await g(`/messages?maxResults=25&q=${encodeURIComponent(QUERY)}`)
    if (list.status === 403) { forgetToken(ONBOARD_MAILBOX); const again = await accessTokenFor(ONBOARD_MAILBOX); if (again.token) { token = again.token; list = await g(`/messages?maxResults=25&q=${encodeURIComponent(QUERY)}`) } }
    if (!list.ok) return await finish(`Gmail search failed (${list.status}).`)
    const ids: string[] = ((await list.json().catch(() => ({} as any))).messages || []).map((m: any) => String(m.id))
    const seen = new Set(state.handled.map(h => h.id))
    const fresh = ids.filter(id => !seen.has(id)).reverse()
    waiting = fresh.length
    const today = etDay()
    if (state.day !== today) { state.day = today; state.count = 0 }

    for (const id of fresh) {
      if (Date.now() - started > budget * 0.6) break
      // Still ours? A pass that lost its claim stops before it reads, drafts or sends anything more.
      if (!(await ownsLock())) return { ok: true, ran: true, handled: done, waiting: Math.max(0, waiting), note: 'another pass took over; stopped without saving over it' }
      const r = await g(`/messages/${id}?format=full`)
      if (!r.ok) continue
      const m = await r.json()
      const h = headersOf(m)
      const { text, parts } = read(m.payload)
      const threadId = String(m.threadId || '')
      const rec: Handled = { id, at: new Date().toISOString(), from: addressOf(h.from), subject: h.subject.slice(0, 160), line: '', replied: false }
      const skip = skipReason(h, text)
      if (skip) { rec.line = 'left alone: ' + skip; state.handled.unshift(rec); done.push(rec); waiting--; await save(state, by); continue }
      if (state.count >= MAX_PER_DAY) { state.lastError = `Stopped for today after ${MAX_PER_DAY} emails.`; break }
      state.count++

      let x: Intake | null = null, problem = ''
      const pdfs: { part: MailPart; name: string; bytes: Buffer }[] = []
      try {
        for (const p of parts.filter(isPdf).slice(0, 3)) {
          if (p.size > MAX_PDF) continue
          const a = await g(`/messages/${id}/attachments/${p.attachmentId}`)
          if (a.ok) pdfs.push({ part: p, name: p.filename, bytes: b64((await a.json()).data) })
        }
        let earlier = ''
        try {
          const t = threadId ? await g(`/threads/${threadId}?format=full`) : null
          if (t?.ok) {
            const mine = Number(m.internalDate) || Date.now()
            const msgs: ThreadMsg[] = (((await t.json()).messages || []) as any[])
              .filter(y => String(y.id) !== id && (Number(y.internalDate) || 0) <= mine)
              .sort((a, b) => (Number(a.internalDate) || 0) - (Number(b.internalDate) || 0))
              .map(y => ({ from: hdr(y, 'From'), date: hdr(y, 'Date').replace(/\s*[+-]\d{4}.*$/, ''), subject: hdr(y, 'Subject'), text: read(y.payload).text }))
            earlier = threadText(msgs, 16000)
          }
        } catch { /* the email itself is enough */ }
        x = await readIntake(h, text, pdfs.map(p => ({ name: p.name, bytes: p.bytes })), earlier)
      } catch (e: any) { problem = String(e?.message || e).slice(0, 200) }

      let action: 'created' | 'updated' | 'none' = 'none', code = '', filled: string[] = [], agreementAdded = false, note = ''
      let ownerName = '', property = '', missing: string[] = []
      let askDupes: { ownerName: string; property: string; link: string; why: string }[] | undefined
      let intro: { sent: boolean; drafted?: boolean; to?: string; cc?: string[]; already?: boolean; error?: string; held?: string[] } | undefined
      try {
        if (!x) note = 'I could not read this email' + (problem ? ` (${problem})` : '') + '. Send it again, or add the owner on the Owner onboarding page.'
        else if (!x.isOnboarding && !state.threads[threadId] && !state.pending[threadId]) note = 'This did not look like a new owner or property, so nothing was added.'
        else {
          // NO DUPLICATE OWNERS: an onboarding that may already exist is asked about, never added again.
          const pend = (threadId && state.pending[threadId]) || []
          const dupes = threadId && state.threads[threadId] ? [] : likelyDupes(await dupRows(), x)
          const pick = decideRecord({ threadCode: (threadId && state.threads[threadId]) || '', pending: pend, answer: x.dupAnswer, dupes })
          if (pick.kind === 'use') code = pick.code
          if (pick.kind !== 'ask' && threadId) delete state.pending[threadId]
          if (pick.kind === 'ask') {
            if (threadId) state.pending[threadId] = pick.dupes.map(d => d.code)
            askDupes = pick.dupes.map(d => ({ ownerName: d.ownerName, property: d.property, link: origin ? `${origin}/owner-onboarding/${d.code}` : '', why: d.why }))
            note = 'possible duplicate of ' + pick.dupes.map(d => d.ownerName || d.code).join(', ') + ', asked'
          }
          const first = x.owners[0] || { name: '', email: '', phone: '' }
          const unitLabel = x.unitLabels.length ? x.unitLabels.join(', ') : x.units && x.units > 1 ? `${x.units} units` : ''
          const extra = [x.entity ? 'Owner of record: ' + x.entity + '.' : '', x.address ? 'Address: ' + x.address + '.' : '', x.units ? 'Units: ' + x.units + '.' : '', x.needs, x.notes].filter(Boolean).join(' ')
          const stamp = `From ${x.salesName || addressOf(h.from)}'s email, ${etDay()} ("${h.subject.slice(0, 80)}"): `
          if (!askDupes && !code && (first.name || first.email)) {
            const r0 = await createRecord({
              custom: { ownerName: first.name, ownerEmail: first.email, ownerPhone: first.phone, askHome: true, askSupplies: true, askLinen: true, askPayout: true },
              attach: { property: x.property || x.address, listingId: '', unitLabel },
              owners: x.owners, deal: { liveDate: x.liveDate, fee: x.fee, llc: x.entity || '', address: x.address || '' }, teamNotes: stamp + extra,
            }, x.salesEmail || addressOf(h.from))
            code = r0.code; action = 'created'
          }
          if (code) {
            const r1 = await readRecord(code)
            if (!r1) throw new Error('the onboarding record could not be read back')
            if (action !== 'created') {
              const fill = (label: string, has: any, set: () => void) => { if (!has) { set(); filled.push(label) } }
              if (first.name) fill('owner name', r1.custom.ownerName, () => { r1.custom.ownerName = first.name })
              if (first.email) fill('owner email', r1.custom.ownerEmail, () => { r1.custom.ownerEmail = first.email })
              if (first.phone) fill('owner phone', r1.custom.ownerPhone, () => { r1.custom.ownerPhone = first.phone })
              if (x.property || x.address) fill('property', r1.attach.property, () => { r1.attach.property = x!.property || x!.address })
              if (unitLabel) fill('units', r1.attach.unitLabel, () => { r1.attach.unitLabel = unitLabel })
              r1.deal = r1.deal || { liveDate: '', fee: null }
              if (x.fee != null) fill('management fee', r1.deal.fee != null, () => { r1.deal!.fee = x!.fee })
              if (x.liveDate) fill('live date', r1.deal.liveDate, () => { r1.deal!.liveDate = x!.liveDate })
              const known = new Set([r1.custom.ownerEmail, ...(r1.owners || []).map(o => o.email)].map(e => String(e || '').toLowerCase()).filter(Boolean))
              const add = x.owners.filter(o => o.email && !known.has(o.email))
              if (add.length) { r1.owners = cleanOwners([...(r1.owners || []), ...add], r1.owners || []); filled.push('owner' + (add.length > 1 ? 's' : '') + ' added') }
              if (extra) r1.teamNotes = ((r1.teamNotes ? r1.teamNotes + '\n' : '') + stamp + extra).slice(-4000)
              action = 'updated'
            }
            // The signed agreement: the file the reader named, else the only PDF; only when the record has none.
            if (!r1.agreement && x.agreementSigned) {
              const pick = pdfs.find(p => p.name === x!.agreementFile) || (pdfs.length === 1 ? pdfs[0] : null)
              if (pick) {
                const path = await uploadAgreementBytes(code, pick.name, pick.bytes)
                r1.agreement = { path, name: pick.name.slice(0, 160), size: pick.bytes.length, at: new Date().toISOString(), by: 'onboarding email' }
                agreementAdded = true
              }
            }
            // Bethany hears about every new owner (Jon, 2026-12-09), once, and only after the agreement from this email is
            // attached, so her note does not mark it Missing (12-11). A failed note never stops the intake.
            if (action === 'created') await noteOnce(r1, () => sendNewOwnerNote(r1, origin, x!.salesName || x!.salesEmail || addressOf(h.from))).catch(() => null)
            // THE WELCOME EMAIL TO THE OWNER, FROM JON, ONCE (Jon, 2026-12-08). Staff only on the copy line.
            // NEVER SENT FROM HERE (Jon, 2026-12-10: "the welcome email needs to get approved by me. It could sit in my
            // drafts"): it is drafted in Jon's Gmail and he is told in Lighthouse and by email (lib/owner-onboard-introdraft).
            if (!r1.custom.paperworkOnly && readyForIntro({ ownerName: r1.custom.ownerName, ownerEmail: r1.custom.ownerEmail, agreement: !!r1.agreement, introSent: !!r1.intro || !!r1.introDraft })) {
              const box = ONBOARD_MAILBOX
              const to = r1.custom.ownerEmail.trim().toLowerCase()
              const where = [x.address, r1.home?.address || '', r1.attach.property].filter(Boolean).join(' ')
              const oo = await readOOSettings().catch(() => null)
              const team = oo?.welcomeCc
              const cc = introCc(where, box, to, team).filter(c => !x!.owners.some(o => o.email === c))
              const callOn = (await readBooking().catch(() => null))?.types.some(t => t.slug === INTRO_CALL && t.on) || false
              const e = introEmail(withPhone({ ...r1, custom: { ...r1.custom, from: 'gm' } }, oo?.phone), origin + '/join/' + r1.code, callOn ? origin + '/book/' + INTRO_CALL + '?o=' + r1.code : '', cc.length > 0)
              // THE REVIEW BEFORE ANY DRAFT (Jon, 2026-12-10): check the name, building, address, unit,
              // fee, agreement and copies against Guesty. A mismatch holds the welcome; nothing is corrected silently.
              const data = await reviewData().catch(() => null)
              const rv = reviewIntake({
                ownerName: r1.custom.ownerName, ownerEmail: to, building: r1.attach.property || x.building || x.property, address: x.address || r1.deal?.address || r1.home?.address || '',
                units: String(r1.attach.unitLabel || '').split(/,\s*/).filter(Boolean), fee: r1.deal?.fee ?? x.fee, feeTerms: x.feeTerms, text, agreement: x.agreement || null,
                cc, supervisors: AREA_SUPERVISORS, area: areaOf(where), listings: data?.listings || [], guestyOwners: data?.guestyOwners || [],
              })
              const lines = findingLines(rv)
              if (!data) lines.unshift('Check: Guesty could not be read, so the building, unit and owner were not checked.')
              const held = rv.hold || !data
              // ONE HOLD EMAIL PER INTAKE (Jon, 2026-12-11: "why are we doubling up on the emails"): a later message in
              // the same thread (Jon's own reply, 9 seconds later) found the same things and emailed him again. The
              // same list is said once; only a changed list is news.
              const before = r1.intakeReview
              const sameHold = !!before?.held && held && JSON.stringify(before.lines || []) === JSON.stringify(lines)
              r1.intakeReview = { at: sameHold && before ? before.at : new Date().toISOString(), held, lines }
              if (held) {
                if (!sameHold) await tellJonHeld(r1, lines, origin, box)
                intro = { sent: false, held: lines, ...(sameHold ? { already: true } : {}) }
              } else {
                const dr = await draftWelcomeForJon(r1, { box, to, cc, subject: e.subject, html: e.html, text: e.body }, origin, x.salesName || x.salesEmail || addressOf(h.from), lines)
                intro = dr.ok ? { sent: false, drafted: true, to, cc } : { sent: false, error: 'the welcome email could not be drafted for Jon: ' + String(dr.error || '').slice(0, 140) }
              }
            } else if (r1.intro || r1.introDraft) intro = { sent: false, already: true }
            const w = await saveRecord(r1, 'onboard-mail')
            if (!w.ok) throw new Error(w.error || 'could not save the onboarding')
            if (threadId) state.threads[threadId] = code
            ownerName = r1.custom.ownerName; property = r1.attach.property
            const units = /^(\d+) units$/.exec(r1.attach.unitLabel || '')
            missing = missingOf({ ownerName: r1.custom.ownerName, ownerEmail: r1.custom.ownerEmail, ownerPhone: r1.custom.ownerPhone, address: x.address || r1.home?.address || (/\d/.test(r1.attach.property) ? r1.attach.property : ''), units: units ? Number(units[1]) : r1.attach.unitLabel ? 1 : x.units, fee: r1.deal?.fee ?? null, liveDate: r1.deal?.liveDate || '', agreement: !!r1.agreement })
          } else if (!askDupes) note = 'I could not find the owner in this email, so nothing was added yet.'
        }
        if (!code && !askDupes && x?.isOnboarding) missing = missingOf({ ownerName: '', ownerEmail: '', ownerPhone: '', address: x.address, units: x.units, fee: x.fee, liveDate: x.liveDate, agreement: !!x.agreementSigned })
      } catch (e: any) { problem = String(e?.message || e).slice(0, 200); note = 'Something went wrong adding this owner (' + problem + '). Add them on the Owner onboarding page, or send the email again.' ; action = 'none' }

      rec.code = code || undefined
      rec.line = (intro?.sent ? 'welcome sent · ' : intro?.drafted ? 'welcome drafted for Jon · ' : intro?.held ? `welcome held, ${intro.held.length} to check · ` : '') + (action === 'created' ? `added ${ownerName || 'owner'}${missing.length ? `, ${missing.length} detail${missing.length === 1 ? '' : 's'} asked for` : ''}` : action === 'updated' ? `updated ${ownerName || 'owner'}${filled.length ? ': ' + filled.join(', ') : ''}` : note.slice(0, 120))
      if (problem) rec.error = problem
      state.handled.unshift(rec); await save(state, by)

      // NOTHING NEW, NO ANSWER (Jon, 2026-12-10): Jon's "Is this a Salato unit or a Gail unit?" was answered "Updated ...
      // Everything we need is in". A reply in the thread that changes nothing gets no answer; the question is for people.
      const quiet = action === 'updated' && !filled.length && !agreementAdded && !intro?.drafted && (!intro?.held?.length || !!intro?.already) && !intro?.error && !problem
      if (quiet) rec.line = 'nothing new in this reply, no answer sent'
      if (!quiet) {
        const who = answerRecipients(h.from, x?.salesEmail || '')
        const link = code && origin ? `${origin}/owner-onboarding/${code}` : ''
        const s = await sendGmail({
          fromEmail: ONBOARD_MAILBOX, to: who.to, cc: who.cc, subject: answerSubject(h.subject), source: 'onboard-mail',
          html: answerHtml({ action, ownerName, property, link, missing: action === 'none' && !x?.isOnboarding ? [] : missing, filled, agreementAdded, intro, dupes: askDupes, salesFirst: (x?.salesName || firstName(h.from)).split(/\s+/)[0], note }),
          threadId, inReplyTo: h.messageId, references: (h.references + ' ' + h.messageId).trim(),
        })
        rec.replied = s.ok; if (!s.ok) rec.error = s.error
      }
      await save(state, by)
      done.push(rec); waiting--
    }
    return await finish()
  } catch (e: any) {
    return await finish(String(e?.message || e).slice(0, 300))
  }
}
